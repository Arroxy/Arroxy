// One file from Arroxy's hosts: fetched, gone on with after a break, and
// checked, for whatever the signed list names, a tool's archive (tools.ts) or a
// model's file (models.ts).
//
// What callers rely on:
// - It ends only once `partial` holds exactly the bytes of `file`.  Hosts are
//   untrusted: bytes that don't check are deleted, never handed on.
// - What was fetched stays in `partial` after any other end, an interruption
//   included, and the next call goes on from there.
// - No byte past the listed size is ever written.

import { Effect } from "effect";
import { dataFolderFiles as files } from "./files.ts";
import type { Agents } from "./http.ts";
import { type Micros, now } from "./time.ts";

/**
 * Why there is no file.  `answered`: any server answered at all; a download no
 * server answered is what being offline looks like, one a server refused isn't.
 */
export type FileFailure =
  | { readonly _tag: "network"; readonly reason: string; readonly answered: boolean }
  | { readonly _tag: "disk"; readonly reason: string } // full, or a scanner holding a file
  | { readonly _tag: "check"; readonly reason: string };

export const diskFailure = (e: unknown): FileFailure => ({ _tag: "disk", reason: String(e) });
/** Whether a failure is a full disk's. */
export const isNoRoom = (f: { readonly _tag: string; readonly reason?: string }) =>
  f._tag === "disk" && /ENOSPC|EDQUOT/.test(f.reason ?? "");

export interface CheckedFile<E> {
  readonly agents: Pick<Agents, "request">;
  /** Where it is served, tried in turn. */
  readonly urls: ReadonlyArray<string>;
  readonly file: { readonly sha256: string; readonly size: number };
  readonly partial: string;
  readonly remove: (p: string) => Effect.Effect<void, FileFailure>;
  /** Run before each chunk is written; its failure ends the fetch. */
  readonly wanted?: Effect.Effect<void, E>;
  /** How many bytes `partial` holds, as each source begins and after each chunk. */
  readonly onBytes: (have: number) => Effect.Effect<void>;
  /** What one source sent, from its answer to its last chunk. */
  readonly onTransfer?: (sent: { readonly bytes: number; readonly micros: Micros }) => void;
}

const io = <A>(call: Effect.Effect<A, unknown>): Effect.Effect<A, FileFailure> =>
  Effect.mapError(call, diskFailure);
export const sizeOf = (file: string) =>
  Effect.map(
    Effect.orElseSucceed(files.stat(file), () => undefined),
    (st) => st?.size ?? 0,
  );

// From one source, going on where `partial` stands, and its check.
const fetchFrom = <E>(url: string, o: CheckedFile<E>): Effect.Effect<void, FileFailure | E> =>
  Effect.gen(function* () {
    const { partial, file } = o;
    let have = yield* sizeOf(partial);
    yield* o.onBytes(Math.min(have, file.size));
    if (have > file.size) {
      yield* o.remove(partial);
      have = 0;
    }
    if (have < file.size)
      yield* Effect.scoped(
        Effect.gen(function* () {
          // Opened before the request, so no byte that arrives before a cut
          // waits on it.
          const open = (append: boolean) =>
            Effect.acquireRelease(io(files.writer(partial, append)), (w) => w.close);
          let out = yield* open(have > 0);
          const res = yield* Effect.mapError(
            o.agents.request(url, have > 0 ? { range: `bytes=${have}-` } : {}),
            (f): FileFailure => ({ _tag: "network", ...f }),
          );
          const range = /^bytes (\d+)-/.exec(res.header("content-range") ?? "");
          if (res.status === 200 && have > 0) {
            have = 0;
            out = yield* open(false);
          } else if (
            res.status !== 200 &&
            (res.status !== 206 || range === null || Number(range[1]) !== have)
          ) {
            yield* res.drop;
            if (res.status === 416) yield* o.remove(partial);
            return yield* Effect.fail<FileFailure>({
              _tag: "network",
              reason: `HTTP ${res.status}`,
              answered: true,
            });
          }
          const from = { at: yield* now, have };
          const measured = Effect.map(now, (at) =>
            o.onTransfer?.({ bytes: have - from.have, micros: at - from.at }),
          );
          yield* res
            .each((chunk): Effect.Effect<void, FileFailure | { readonly stop: E }> =>
              Effect.gen(function* () {
                if (o.wanted !== undefined) yield* Effect.mapError(o.wanted, (stop) => ({ stop }));
                if (have + chunk.length > file.size)
                  return yield* Effect.fail<FileFailure>({ _tag: "check", reason: "too long" });
                // A write can't be called back: one under way ends before
                // the file is closed.
                yield* Effect.uninterruptible(io(out.write(chunk)));
                have += chunk.length;
                yield* o.onBytes(have);
              }),
            )
            .pipe(
              Effect.mapError((f): FileFailure | E =>
                "stop" in f ? f.stop : "_tag" in f ? f : { _tag: "network", ...f },
              ),
              Effect.ensuring(measured),
            );
        }),
      );
    if (have !== file.size)
      return yield* Effect.fail<FileFailure>({
        _tag: "network",
        reason: "cut short",
        answered: true,
      });
    if ((yield* io(files.hash(partial))) !== file.sha256) {
      yield* o.remove(partial);
      return yield* Effect.fail<FileFailure>({ _tag: "check", reason: "sha256" });
    }
  });

/**
 * The file from each of its sources in turn: hosts serve the same checked
 * bytes, so each goes on from what the last one left.  A source that fails or
 * serves other bytes passes it on; one whose going on doesn't check fetches it
 * whole once more, since the bytes it went on from may be another's.  It fails
 * as the sources did, on a check if any served other bytes, else on the
 * network, answered if any source was.
 */
export const fetchChecked = <E extends { readonly _tag: string } = never>(
  o: CheckedFile<E>,
): Effect.Effect<void, FileFailure | E> =>
  Effect.gen(function* () {
    let failed: FileFailure | undefined;
    for (const url of o.urls) {
      const resumed = (yield* sizeOf(o.partial)) > 0;
      let r = yield* Effect.result(fetchFrom(url, o));
      if (r._tag === "Failure" && r.failure._tag === "check") {
        yield* o.remove(o.partial).pipe(Effect.ignore);
        if (resumed) r = yield* Effect.result(fetchFrom(url, o));
      }
      if (r._tag === "Success") return;
      const f = r.failure as FileFailure;
      if (f._tag !== "network" && f._tag !== "check") return yield* Effect.fail(f);
      if (failed?._tag !== "check")
        failed =
          f._tag === "network" && failed?._tag === "network"
            ? { ...f, answered: f.answered || failed.answered }
            : f;
    }
    return yield* Effect.fail(
      failed ?? ({ _tag: "network", reason: "no source", answered: true } as const),
    );
  });
