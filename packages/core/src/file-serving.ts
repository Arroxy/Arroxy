// One file of the disk given to one session to read: an address on the playback
// server that only the session that asked knows, which gives the file by byte
// ranges.  Playing a video and showing a document are both this (file-play.ts),
// each a serving of its own.
//
// What callers rely on:
// - Only the file asked for is served, and only as it was when `serve` looked at
//   it: each read opens it anew and gives nothing of another file put in its
//   place, or of one changed since.  A client then asks for it again.
// - Only a person's own client on the core's computer gets one.
// - A session has one file open of each serving.  Its address ends as it asks for
//   another, stops, or closes (daemon.ts), and as the file leaves (`leaving`).

import type { DownloaderError } from "@arroxy/engine/values";
import { Deferred, Effect, Stream } from "effect";
import type { FileStat } from "./files.ts";
import type { By, Did } from "./owned.ts";
import type { PartDeps } from "./parts.ts";

/** What one read of the disk takes. */
const READ = 256 * 1024;
/** How long a file that leaves waits for a drive to let go of it. */
const LET_GO = "5 seconds";
/**
 * How long a read may take, in ms, before its drive counts as giving no answer:
 * as long as the playback server waits, since a cloud drive gets a file only
 * as it is read.
 */
const ANSWERS_MS = 60_000;

const unread: DownloaderError = {
  _tag: "engine_error",
  code: "file_unread",
  class: { _tag: "downloader", why: "unreadable" },
};
const sameFile = (a: FileStat, b: FileStat) =>
  a.id === b.id && a.size === b.size && a.mtime === b.mtime;

/** A file that isn't given, by the contract's `NotOpened`. */
export const notOpened = (why: string): Did => ({
  _tag: "skipped",
  code: "not_opened",
  params: { why },
});

/** Which file: its ref. */
interface Named {
  readonly _tag: string;
  readonly id: string;
}
interface Open {
  readonly id: string;
  readonly of: Named;
}
/** What is known of a file while an address or a read of it may go on. */
interface Held {
  /** The reads under way, of addresses that ended too, each done once the file is closed. */
  readonly reads: Set<Deferred.Deferred<void>>;
  /** How often it left, so that what began before it left opens nothing after. */
  left: number;
}
const same = (a: Named, b: Named) => a._tag === b._tag && a.id === b.id;

/** A file to give, and how. */
export interface Served {
  readonly of: Named;
  readonly by: By;
  readonly dryRun: boolean;
  /** Where it is now, or why it can't be given. */
  readonly place: Effect.Effect<string | Did, unknown>;
  /** What else is told of it, asked only once it is known to be there. */
  readonly about: Effect.Effect<
    {
      readonly mime: (file: string) => string;
      /** How long it plays, in seconds; 0 for what doesn't. */
      readonly seconds: number;
      /** The report's own, with the address's path and the file's size. */
      readonly more: (address: string, size: number) => { readonly [k: string]: unknown };
    },
    unknown
  >;
}

/** `field`: the edit's, which the report says changed. */
export const makeServing = (
  { host, playback }: Pick<PartDeps, "host" | "playback">,
  field: string,
) => {
  /** What each session has open. */
  const open = new Map<string, Open>();
  /** What each session waits for, until it is answered: a newer one or a stop takes its place. */
  const asked = new Map<string, { readonly of: Named }>();
  /** Each file given since the core began: a few bytes each. */
  const held = new Map<string, Held>();
  const heldOf = (of: Named): Held => {
    const key = `${of._tag}:${of.id}`;
    const now = held.get(key) ?? { reads: new Set(), left: 0 };
    held.set(key, now);
    return now;
  };

  // The file open to be read, which `leaving` waits for until its scope has closed it.
  const reading = (file: string, { reads }: Held) =>
    Effect.gen(function* () {
      const closed = yield* Deferred.make<void>();
      reads.add(closed);
      // Registered before the file is opened, so it runs once that is closed.
      yield* Effect.addFinalizer(() => {
        reads.delete(closed);
        return Deferred.succeed(closed, undefined);
      });
      return yield* host.files.openRead(file, ANSWERS_MS);
    });
  // The file's bytes `from` to `to`, while it is the one `serve` looked at and hasn't left since.
  const bytesOf =
    (file: string, was: FileStat, its: Held, left: number) =>
    ({ from, to }: { readonly from: number; readonly to: number }) =>
      Stream.unwrap(
        Effect.gen(function* () {
          if (its.left !== left) return yield* Effect.fail(unread);
          const f = yield* reading(file, its);
          if (f === undefined || !sameFile(f.stat, was)) return yield* Effect.fail(unread);
          return Stream.unfold(from, (at) =>
            at > to
              ? Effect.succeed(undefined)
              : Effect.flatMap(f.read(at, Math.min(READ, to - at + 1)), (b) =>
                  b.length === 0
                    ? Effect.fail(unread)
                    : Effect.succeed([b, at + b.length] as const),
                ),
          );
        }),
      ).pipe(Stream.mapError(() => unread));

  // `ask`: the session's ask this is; none for a dry run, which opens nothing.
  const opened = (
    { of, by, place, about }: Served,
    ask: { readonly of: Named } | undefined,
  ): Effect.Effect<Did, unknown> =>
    Effect.gen(function* () {
      const mine = heldOf(of);
      const { left: leftBefore } = mine;
      const file = yield* place;
      if (typeof file !== "string") return file;
      if (mine.left !== leftBefore) return notOpened("no_file");
      const looked = yield* Effect.result(
        Effect.scoped(Effect.map(reading(file, mine), (f) => f?.stat)),
      );
      if (looked._tag === "Failure") return notOpened("refused");
      const stat = looked.success;
      if (stat === undefined) return notOpened("no_file");
      if (ask === undefined) return { _tag: "changed", fields: [field] };
      const { mime, seconds, more } = yield* about;
      const ready = Effect.succeed([
        {
          _tag: "file" as const,
          format: "file",
          parts: [],
          mime: mime(file),
          codecs: "",
          bandwidth: 0,
          duration: seconds,
          size: stat.size,
          index: { _tag: "whole" as const },
          read: bytesOf(file, stat, mine, leftBefore),
        },
      ]);
      // At once, so a session that ends meanwhile leaves none behind.
      return yield* Effect.sync((): Did => {
        if (mine.left !== leftBefore) return notOpened("no_file");
        // Stopped, or another asked for, while the drive took its time.
        if (asked.get(by.session) !== ask) return { _tag: "unchanged" };
        const before = open.get(by.session);
        if (before !== undefined) playback.end(before.id);
        const { id } = playback.open(by.session, {
          kind: "dash",
          ready,
          duration: seconds,
          captions: [],
          refresh: Effect.fail(unread),
          closed: Effect.sync(() => {
            if (open.get(by.session)?.id === id) open.delete(by.session);
          }),
        });
        open.set(by.session, { id, of });
        return {
          _tag: "changed",
          fields: [field],
          more: more(`/play/${id}/media/0`, stat.size),
        };
      });
    });

  return {
    /** Gives the session the file, its report's `more` with where; or says why not. */
    serve: (s: Served): Effect.Effect<Did, unknown> => {
      const { of, by, dryRun } = s;
      if (by.agent) return Effect.succeed({ _tag: "skipped", code: "person_only", params: {} });
      if (!by.here) return Effect.succeed(notOpened("not_here"));
      if (dryRun) return opened(s, undefined);
      return Effect.suspend(() => {
        const ask = { of };
        asked.set(by.session, ask);
        return Effect.ensuring(
          opened(s, ask),
          Effect.sync(() => {
            if (asked.get(by.session) === ask) asked.delete(by.session);
          }),
        );
      });
    },
    /** Ends the session's address of it. */
    stop: (of: Named, by: By): Effect.Effect<Did> =>
      Effect.sync((): Did => {
        const waited = asked.get(by.session);
        if (waited !== undefined && same(waited.of, of)) asked.delete(by.session);
        const it = open.get(by.session);
        if (it === undefined || !same(it.of, of)) return { _tag: "unchanged" };
        playback.end(it.id);
        return { _tag: "changed", fields: [field] };
      }),
    /**
     * Ends every address of it, and then once nothing here holds the file open.
     * One asked for after, while its record still has the file, opens it again.
     */
    leaving: (of: Named): Effect.Effect<void> =>
      Effect.suspend(() => {
        const mine = heldOf(of);
        mine.left++;
        for (const o of open.values()) if (same(o.of, of)) playback.end(o.id);
        return Effect.forEach([...mine.reads], (r) => Deferred.await(r), { discard: true }).pipe(
          Effect.timeoutOption(LET_GO),
          Effect.asVoid,
        );
      }),
  };
};
