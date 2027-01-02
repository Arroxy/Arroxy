// A downloader that fetches a large file a link leads straight to over several
// connections, by aria2-next, and is another downloader in all else: what a link
// is, every other fetch, and this one too wherever aria2-next can't.
//
// Whoever began a file goes on with it: the one before leaves files of its own
// names (`Downloader.leaves`), aria2-next's is one the core holds
// (`@arroxy/engine/hold`).  So nothing notes which of the two a download is on.
//
// Before the first byte its site is asked once what it says of the file.  Only
// one of a known size, which can be had from the middle and whose version the
// site names, is worth several connections, and only then could a stopped
// download go on, or a mix of two versions be told.
//
// Taking over, the other downloader begins the file again: what several
// connections left has holes, which it can't fill.  A person's own file ends
// `start_over` first, as where its site can't continue it, so the core asks its
// link again before anything kept goes, and a person who was told that it is kept.
// Of any other, what is kept goes with the first byte the other one gets.

import { Effect, FileSystem, Result, Stream } from "effect";
import type {
  Continues,
  Downloader,
  Instance,
  StraightFile,
  StraightFiles,
} from "@arroxy/engine/downloader";
import { type Has, type Held, HoldFailed, type KeptHeld } from "@arroxy/engine/hold";
import {
  type Asked,
  cameWhole,
  continuesIn,
  type NoAnswer,
  type NotServed,
  see,
  type Seen,
} from "@arroxy/engine/sameFile";
import {
  type DownloaderClass,
  type DownloaderError,
  type Fetched,
  type Live,
  Spawner,
} from "@arroxy/engine/values";
import { ofVersion, programFor, Stopped, takesRoute, type Version, versionOf } from "./program.ts";

// Smaller files come over one connection before several would pay.
const LEAST = 16 * 1024 * 1024;
// How long a download waits after its connection broke off, in ms.
const DROPPED = 1000;
// The goes in a row that brought nothing, two to a fetch, after which aria2-next
// is taken not to get on with this site, though the site serves the file: some
// three minutes, by the waits between a download's tries.
const IN_VAIN = 8;

const engineError = (code: string, cls: DownloaderClass, raw?: string): DownloaderError => ({
  _tag: "engine_error",
  code,
  class: cls,
  ...(raw === undefined ? {} : { raw }),
});
const ONE: Live<number> = { get: Effect.succeed(1), changes: Stream.empty };
const backoff = { _tag: "backoff" } as const;
const drive = (e: unknown) => engineError("write", backoff, String(e));
const ofHold = (e: HoldFailed) => drive(e.cause ?? e.why);
const startsOver = (is: Exclude<Continues, "yes">) =>
  engineError(is === "another" ? "another_file" : "cannot_continue", { _tag: "start_over" });
const unanswered = (e: NoAnswer) =>
  engineError("network", e.reached ? backoff : { ...backoff, noAnswer: true }, e.reason);

type FetchArgs = Parameters<Instance["fetch"]>[0];

// What a held file is told apart by in its folder: the format it is of.
const nameOf = (picks: FetchArgs["picks"]): string | undefined => {
  const [pick, ...others] = picks;
  return pick === undefined || others.length > 0 || !("format" in pick)
    ? undefined
    : pick.format.replace(/[^\w-]/g, "_");
};
// A word that names one version: a weak tag says only that two are alike.
const versionSaid = (s: Seen): Version => ({
  at: s.at,
  tag: s.tag?.startsWith('"') === true ? s.tag : "",
  date: s.date ?? "",
});
const seenAs = (has: Has): Seen => {
  const { at, tag, date } = versionOf(has);
  return {
    at,
    size: has.size,
    ...(tag === "" ? {} : { tag }),
    ...(date === "" ? {} : { date }),
  };
};
// Of its link, which stays as its site sends each request on to another server.
const hostOf = (file: StraightFile) => new URL(file.from.url).host;
const stuck = (kept: KeptHeld | undefined, file: StraightFile) =>
  kept?.inVain !== undefined && kept.inVain.at === hostOf(file) && kept.inVain.times >= IN_VAIN;
const isWhole = ({ size, stretches }: Has) =>
  stretches.length === 1 && stretches[0]![0] === 0 && stretches[0]![1] === size;

/** `inner`, whose large `files` straight behind a link come by aria2-next where they can. */
export const overSeveral = (inner: Downloader, files: StraightFiles): Downloader => ({
  ...inner,
  tools: { ...inner.tools, fetchBetter: [...(inner.tools.fetchBetter ?? []), "aria2-next"] },
  open: (key) =>
    Effect.gen(function* () {
      const spawner = yield* Spawner;
      const fs = yield* FileSystem.FileSystem;
      const other = yield* inner.open(key);

      const notServed = (e: NotServed | NoAnswer) =>
        e._tag === "NoAnswer" ? unanswered(e) : files.refusedWith(e.status);
      const readIn =
        (file: string) =>
        (from: number, length: number): Effect.Effect<Uint8Array, DownloaderError> =>
          Stream.runCollect(fs.stream(file, { offset: from, bytesToRead: length })).pipe(
            Effect.map((chunks) => new Uint8Array(Buffer.concat([...chunks]))),
            Effect.mapError(drive),
          );
      // Whether the file at `from` is the one held, by its site's word and, where
      // that isn't the same, its bytes.
      const sameAs = (from: Asked, { path, has }: Required<Held>) =>
        Effect.map(
          continuesIn(from, { stretches: has.stretches, read: readIn(path) }, seenAs(has)),
          (c) => c.is,
        );

      const fetch: Instance["fetch"] = (a) =>
        Effect.gen(function* () {
          const { holds, run } = a;
          const name = nameOf(a.picks);
          if (holds === undefined || name === undefined) return yield* other.fetch(a);
          const own = files.isOwn(a.data) && a.fresh !== true;
          const keptNow = Effect.mapError(holds.kept(name), ofHold);
          // The one way to the other downloader, which begins the file again:
          // once it has a byte, nothing held is left for a later fetch to go on from.
          const toOther = Effect.gen(function* () {
            const kept = a.fresh === true ? undefined : yield* keptNow;
            if (kept !== undefined && own) return yield* Effect.fail(startsOver("cannot"));
            let said = kept === undefined;
            let gone = false;
            const first = Effect.suspend(() => {
              const tell = said ? undefined : a.report.beganAgain?.("cannot");
              said = true;
              const drop = gone
                ? Effect.void
                : // One that another program has open now goes at a later word of it.
                  Effect.ignore(
                    Effect.tap(
                      holds.drop(name),
                      Effect.sync(() => void (gone = true)),
                    ),
                  );
              return Effect.andThen(tell ?? Effect.void, drop);
            });
            const fetched = yield* other.fetch({
              ...a,
              report: {
                ...a.report,
                progress: (p) =>
                  (p.done ?? 0) === 0
                    ? a.report.progress(p)
                    : Effect.andThen(first, a.report.progress(p)),
              },
            });
            yield* first;
            return fetched;
          });

          const file = a.range === undefined ? files.of(a.data, a.picks, run) : undefined;
          const tool = run.tools["aria2-next"];
          if (file === undefined || tool === undefined || !takesRoute(key.route))
            return yield* toOther;

          const here = yield* keptNow;
          if (stuck(here, file)) return yield* toOther;
          const kept = a.fresh === true ? undefined : here;
          let now: Seen & { readonly restarts?: true };
          let of: Version;
          let fresh = kept === undefined;
          if (kept === undefined) {
            const names = yield* Effect.mapError(fs.readDirectory(a.folder), drive);
            const begun = inner.leaves({ data: a.data, picks: a.picks, connections: 1 })(names);
            if (begun.length > 0 || run.several === undefined) return yield* toOther;
            const seen = yield* Effect.result(see(file.from));
            // Whatever it is, the other one's words for it are as good.
            if (Result.isFailure(seen)) return yield* toOther;
            now = seen.success;
            of = versionSaid(now);
            if (
              now.restarts === true ||
              now.page === true ||
              (now.size ?? 0) < LEAST ||
              (of.tag === "" && of.date === "")
            )
              return yield* toOther;
          } else if (isWhole(kept.has)) {
            // Only its end is still to be looked at: nothing more is fetched.
            now = seenAs(kept.has);
            of = versionOf(kept.has);
          } else {
            now = yield* Effect.mapError(see(file.from), notServed);
            if (now.page === true) return yield* Effect.fail(files.refusedWith(403));
            const held = versionOf(kept.has);
            of = versionSaid(now);
            let is: Continues = "yes";
            if (now.restarts === true) is = "cannot";
            else if (now.size !== kept.has.size || held.tag !== of.tag || held.date !== of.date) {
              is = yield* Effect.mapError(sameAs(file.from, kept), (e) =>
                e._tag === "NotServed" || e._tag === "NoAnswer" ? notServed(e) : e,
              );
              // The same file by another tag: one each of its servers makes up.
              // Its date says it for all of them.
              if (held.tag !== of.tag && of.date !== "" && of.date === held.date)
                of = { ...of, tag: "" };
            }
            if (is !== "yes") {
              if (own) return yield* Effect.fail(startsOver(is));
              if (is === "cannot") return yield* toOther;
              yield* a.report.beganAgain?.("another") ?? Effect.void;
              fresh = true;
            }
          }

          let connections = run.several ?? ONE;
          // Once each: what it doesn't get past twice is the other one's to try.
          let broke = false;
          let changed = false;
          let refused = false;
          // Its site's refusal of several, until one brings what they didn't.
          let told = true;
          for (;;) {
            const size = now.size!;
            let began = false;
            let had: number | undefined;
            const program = programFor({
              tool,
              spawner,
              fs,
              run,
              route: key.route,
              url: file.from.url,
              authorities: files.authorities(run),
              at: now.at,
              headers: file.from.headers,
              size,
              connections,
              progress: (done, rate, served) => {
                had ??= done;
                const tell = !told && done > had ? run.several?.refused : undefined;
                if (tell !== undefined) told = true;
                return Effect.andThen(
                  tell ?? Effect.void,
                  a.report.progress({
                    done,
                    total: size,
                    unit: "bytes",
                    rate,
                    ...(served ? { served: size } : {}),
                  }),
                );
              },
              used: a.report.used,
              beganAgain: Effect.suspend(() => {
                if (began) return Effect.void;
                began = true;
                return a.report.beganAgain?.("another") ?? Effect.void;
              }),
            });
            const ended = yield* Effect.result(
              holds.hold<Stopped, never>(
                {
                  name,
                  ...(fresh ? { fresh: true as const } : {}),
                  look: program.look,
                  keeps: (e) => e.why === "refused" || e.why === "no_answer",
                  inVain: {
                    at: hostOf(file),
                    is: (e) => e.why === "refused" || e.why === "no_answer" || e.why === "broken",
                  },
                },
                (held) =>
                  Effect.gen(function* () {
                    if (held.has === undefined) yield* program.run(held);
                    else if (!isWhole(held.has))
                      yield* program.run({ ...held, has: { ...held.has, of: ofVersion(of) } });
                    // An answer with no word of its version passes the program.
                    const read = (from: number, length: number) =>
                      Effect.mapError(
                        readIn(held.path)(from, length),
                        (e) => new Stopped({ why: "drive", raw: String(e), came: true }),
                      );
                    const came = program.version() ?? of;
                    const check = (then: Version) =>
                      cameWhole(
                        file.from,
                        { size, read },
                        seenAs({ of: ofVersion(then), size, stretches: [] }),
                        changed || a.fresh === true,
                      );
                    let is = yield* check(came);
                    // Only its tag is another: a date says it for all its servers.
                    if (is === "unsure" && came.date !== "")
                      is = yield* check({ ...came, tag: "" });
                    if (is !== "one")
                      return yield* new Stopped({
                        why: "changed",
                        raw: "its site has another version at its end",
                        came: true,
                      });
                    return { as: file.as, of: ofVersion(came), size };
                  }),
              ),
            );
            if (Result.isSuccess(ended))
              return [
                {
                  format: file.format,
                  parts: a.picks.flatMap((p) => ("format" in p ? p.parts : [])),
                  path: ended.success,
                  bytes: size,
                } satisfies Fetched,
              ];
            fresh = false;
            const e = ended.failure;
            if (e instanceof HoldFailed)
              return e.why === "drive" ? yield* Effect.fail(ofHold(e)) : yield* toOther;
            let { why } = e;
            if (why === "refused" || (why === "no_answer" && !e.came)) {
              // Its words say too little: the site is asked what it is.
              const again = yield* Effect.mapError(see(file.from), notServed);
              if (again.page === true) return yield* Effect.fail(files.refusedWith(403));
              if (again.size !== size) why = "changed";
            }
            switch (why) {
              case "drive":
                // In the system's words, which are all it says.
                return yield* Effect.fail(
                  /too large/i.test(e.raw)
                    ? engineError("file_too_big", { _tag: "final" }, e.raw)
                    : /denied|not permitted|read-only|write.protected/i.test(e.raw)
                      ? engineError("write_refused", { _tag: "final" }, e.raw)
                      : /no space left|not enough space/i.test(e.raw)
                        ? engineError("no_space", backoff, e.raw)
                        : drive(e.raw),
                );
              case "no_room":
                return yield* Effect.fail(engineError("no_space", backoff, e.raw));
              case "changed":
                if (own) return yield* Effect.fail(startsOver("another"));
                if (changed) return yield* toOther;
                changed = true;
                fresh = true;
                if (!began) yield* a.report.beganAgain?.("another") ?? Effect.void;
                now = yield* Effect.mapError(see(file.from), notServed);
                of = versionSaid(now);
                if (now.size === undefined) return yield* toOther;
                break;
              case "refused":
              case "no_answer": {
                if (e.came && why === "no_answer")
                  return yield* Effect.fail(
                    engineError("network", { ...backoff, after: DROPPED }, e.raw),
                  );
                // Its site serves this, so it may have been out for a moment, or
                // refuse several connections, over all of which aria2-next asks at
                // once as it goes on.  With nothing to lose the other one is asked
                // sooner, as for a certificate that aria2-next can't check.
                const held = (yield* keptNow) !== undefined;
                if (!held && (refused || why === "no_answer")) return yield* toOther;
                if (refused) return yield* Effect.fail(engineError("network", backoff, e.raw));
                refused = true;
                told = why !== "refused" || (yield* connections.get) < 2;
                connections = ONE;
                break;
              }
              case "broken":
                if (broke)
                  return yield* e.came || (yield* keptNow) !== undefined
                    ? Effect.fail(engineError("network", backoff, e.raw))
                    : toOther;
                broke = true;
            }
          }
        });

      const continues: NonNullable<Instance["continues"]> = (a) =>
        Effect.gen(function* () {
          const name = nameOf(a.picks);
          const kept =
            a.holds === undefined || name === undefined
              ? undefined
              : yield* Effect.mapError(a.holds.kept(name), ofHold);
          if (kept === undefined)
            return other.continues === undefined ? "yes" : yield* other.continues(a);
          const file = files.of(a.data, a.picks, a.run);
          if (file === undefined) return "cannot";
          const is = yield* Effect.result(sameAs(file.from, kept));
          if (Result.isSuccess(is))
            return is.success === "yes" &&
              (a.run.tools["aria2-next"] === undefined ||
                !takesRoute(key.route) ||
                stuck(kept, file))
              ? "cannot"
              : is.success;
          const e = is.failure;
          if (e._tag !== "NotServed" && e._tag !== "NoAnswer") return yield* Effect.fail(e);
          const error = notServed(e);
          // A new link its site refuses can't go on with anything.
          return a.newLink && error._tag === "engine_error" && error.class._tag === "reprobe"
            ? "cannot"
            : yield* Effect.fail(error);
        });
      return { ...other, fetch, continues };
    }),
});
