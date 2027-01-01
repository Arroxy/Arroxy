// Holds half a file that its length says nothing of (engine/src/hold.ts), so
// that no byte its drive lost, and none of a version its tool has left, is
// counted as there.
//
// While the tool runs, every few seconds: what the tool says it has is read
// first, then the file is flushed, then that is noted as safe.  In this order
// the note never counts a byte the drive may not have.  The next run gets the
// note, not what the tool left, whose own notes may be ahead of the drive or,
// after a power cut, behind it.
//
// A tool may empty the file and begin it anew at any moment, as when the site
// has another version, and fill it to the same length.  A note made before that
// counts holes, and nothing in the file's name, length or number says so.  So
// the core writes a mark of random bytes just past the file's end, which goes
// when the file is emptied, and the note names it: a run goes on only from a
// file that has the mark still.  And a note is made only of what the tool says
// once the mark is there: one that emptied the file before that had already
// forgotten what it had, and one that empties it later takes the mark with it.  Why not samples of the file:
// holes slip between them.  Why not the tool's own notes: after a power cut they
// may be an older state, or gone.
//
// The flush goes through one handle held for the whole run, which is then asked
// whether the name still leads to it.  On macOS, once a drive was pulled out and
// put back, a flush through a new handle says "flushed" though megabytes are
// gone; only the held one tells.  On Linux each handle hears of a lost write by
// itself.
//
// A drive that can't flush, or where a handle and its file's name give different
// numbers, can't be told of at all.  There the hold refuses, and the file is
// fetched as any other.

import { randomBytes } from "node:crypto";
import * as path from "node:path";
import { Effect, Exit, Option, Scope } from "effect";
import {
  type Finished,
  type Has,
  type Hold,
  HoldFailed,
  type Holds,
  type InVain,
  type KeptHeld,
} from "@arroxy/engine/hold";
import { type Files, isOffline, type Opened } from "./files.ts";
import { isHeld as heldByAnother, KEPT, REFUSED } from "./partials.ts";

// How often what a running tool has is made safe: what a crash or a power cut
// costs at most, more on a drive slow to flush.
const EVERY = "4 seconds";
// How long the last note of a stopped run may take, since a pause waits for it.
const LAST = "5 seconds";
const MARK = 32; // bytes

interface Safe extends Has {
  readonly mark: string; // in hex
}
interface Note {
  // The held file's name, a new one each time it begins from nothing, so an
  // older note that a power cut brings back finds no newer file.
  readonly file: string;
  readonly safe?: Safe;
  readonly inVain?: InVain; // since `safe` last grew
  // Its tool has ended with the whole of it, on its drive, so nothing empties it
  // any more and it needs no mark: only its name is still to be given.
  readonly ended?: Finished;
}

type Kept =
  | {
      readonly file: string;
      readonly safe: Safe;
      readonly inVain?: InVain;
      readonly ended?: undefined;
    }
  | {
      readonly file: string;
      readonly ended: Finished;
      readonly safe?: undefined;
      readonly inVain?: undefined;
    };
// With the mark or without.
const isWhole = (is: number, size: number) => is === size || is === size + MARK;
// Whether `a` has all that `b` has, of the same version.
const covers = (a: Has, b: Has) =>
  a.of === b.of &&
  b.stretches.every(([from, to]) => a.stretches.some(([x, y]) => x <= from && to <= y));

const countOf = (a: Has | undefined) =>
  (a?.stretches ?? []).reduce((sum, [from, to]) => sum + to - from, 0);

const drive = (cause: unknown) => new HoldFailed({ why: "drive", cause });
const cannot = new HoldFailed({ why: "cannot" });
const isHoldFailed = (e: unknown): e is HoldFailed => e instanceof HoldFailed;
const asFailed = (e: unknown) => (isHoldFailed(e) ? e : drive(e));

const namesOf = (folder: string, name: string) => ({
  note: path.join(folder, `${KEPT}hold.${name}.json`),
  file: `${KEPT}hold.${name}.`,
});
const hasMark = (file: Opened, size: number, mark: string) =>
  Effect.map(file.read(size, MARK), (b) => Buffer.from(b).toString("hex") === mark);

/**
 * What is safely kept of a held file, as the next run would be given it:
 * undefined where that is nothing.  Never by the file's length.
 */
export const heldIn = (
  files: Files,
  folder: string,
  name: string,
): Effect.Effect<KeptHeld | undefined, unknown> =>
  Effect.map(readKept(files, folder, name), (note) =>
    note === undefined
      ? undefined
      : {
          path: path.join(folder, note.file),
          has: keptBy(note),
          ...(note.ended !== undefined || note.inVain === undefined ? {} : { inVain: note.inVain }),
        },
  );
const keptBy = ({ safe, ended }: Kept): Has =>
  ended === undefined
    ? hasOf(safe)
    : { of: ended.of, size: ended.size, stretches: [[0, ended.size]] };
const hasOf = ({ of, size, stretches }: Has): Has => ({ of, size, stretches });
const readKept = (files: Files, folder: string, name: string) =>
  Effect.scoped(
    Effect.gen(function* () {
      const text = yield* files.read(namesOf(folder, name).note);
      if (text === undefined) return undefined;
      let note: Note;
      try {
        note = JSON.parse(text.toString("utf8")) as Note;
      } catch {
        // One that can't be read vouches for nothing.
        return undefined;
      }
      const { file, safe, inVain, ended } = note;
      if (safe === undefined && ended === undefined) return undefined;
      const opened = yield* files.open(path.join(folder, file));
      if (opened === undefined) return undefined;
      if (ended !== undefined)
        return isWhole(yield* opened.size, ended.size) ? { file, ended } : undefined;
      return safe !== undefined && (yield* hasMark(opened, safe.size, safe.mark))
        ? { file, safe, ...(inVain === undefined ? {} : { inVain }) }
        : undefined;
    }),
  );

/**
 * The bytes safely kept of all held files among `names`, a work folder's;
 * undefined where that can't be told now, so there may be any.
 */
export const heldBytes = (
  files: Files,
  folder: string,
  names: ReadonlyArray<string>,
): Effect.Effect<number | undefined> =>
  Effect.gen(function* () {
    let sum = 0;
    for (const n of names) {
      const name = NOTE.exec(n)?.[1];
      if (name === undefined) continue;
      const held = yield* heldIn(files, folder, name);
      for (const [from, to] of held?.has.stretches ?? []) sum += to - from;
    }
    return sum;
  }).pipe(Effect.orElseSucceed(() => undefined));
const NOTE = /^\.kept\.hold\.(.+)\.json$/;

const OWN = /^(json(\.(start|running|last))?|[0-9a-f]{16})$/;
const drop = (files: Files, folder: string, name: string) =>
  Effect.gen(function* () {
    const { file } = namesOf(folder, name);
    for (const n of yield* files.readdir(folder))
      if (n.startsWith(file) && OWN.test(n.slice(file.length)))
        yield* files.remove(path.join(folder, n));
  });

const holdIn = (files: Files, folder: string): Hold => {
  const at = (name: string) => path.join(folder, name);
  return (o, run) => {
    const names = namesOf(folder, o.name);
    // Whole or not at all: a cut leaves the one before it.  Each kind has a
    // temporary name of its own, since a stopped one's write may still be on its
    // way.
    const writeNote = (note: Note, when: "start" | "running" | "last") =>
      Effect.gen(function* () {
        const made = `${names.note}.${when}`;
        yield* files.write(made, JSON.stringify(note));
        const flushed = yield* files.syncOnceLetGo(made);
        if (flushed === "unable") return yield* cannot;
        if (flushed === "refused") return yield* Effect.fail({ code: "EBUSY" });
        yield* files.rename(made, names.note);
      });
    const dropAll = drop(files, folder, o.name);

    // Leaves in the folder only what the run may go on from.
    const begin = Effect.gen(function* () {
      const kept = o.fresh === true ? undefined : yield* readKept(files, folder, o.name);
      if (kept !== undefined) return kept;
      yield* dropAll;
      const anew: Note = { file: `${names.file}${randomBytes(8).toString("hex")}` };
      yield* writeNote(anew, "start");
      return anew;
    }).pipe(Effect.retry({ while: heldByAnother, ...REFUSED }), Effect.mapError(asFailed));

    return Effect.acquireUseRelease(
      Scope.make(),
      (scope) =>
        Effect.uninterruptibleMask((restore) =>
          Effect.gen(function* () {
            let note: Note = yield* restore(begin);
            const file = at(note.file);
            // What can't be told of on this drive; where it could before, the
            // drive has failed.
            const untold = Effect.suspend(() =>
              Effect.fail(note.safe === undefined ? cannot : drive("it can't be told of any more")),
            );
            // Held from the moment the tool has made the file.
            let held: Opened | undefined;
            const opened = Effect.gen(function* () {
              if (held !== undefined) return held;
              const is = yield* Scope.provide(files.open(file), scope);
              if (is !== undefined && !(yield* is.isNamed)) return yield* untold;
              return (held = is);
            });
            const flush = (h: Opened) =>
              Effect.gen(function* () {
                if ((yield* h.flush) === "unable") return yield* untold;
                if (!(yield* h.isNamed)) return yield* drive("another file is in its place");
              }).pipe(Effect.mapError((e) => (isOffline(e) ? e : asFailed(e))));
            // The file's mark, written anew where the tool emptied it since.
            const marked = (h: Opened, size: number) =>
              Effect.gen(function* () {
                const { safe } = note;
                if (safe?.size === size && (yield* hasMark(h, size, safe.mark))) return safe.mark;
                const mark = randomBytes(MARK);
                yield* h.write(size, mark);
                return mark.toString("hex");
              });
            // Fails `HoldFailed` once the file can't be vouched for any more.  All
            // else, as a full drive that takes no note, costs only this note.
            const save = (when: "running" | "last") =>
              Effect.gen(function* () {
                const size = (yield* o.look)?.size;
                if (size === undefined) return;
                const h = yield* opened;
                // A mark past a file still being given its length would keep it
                // from getting it.
                if (h === undefined || (yield* h.size) < size) return;
                const mark = yield* marked(h, size);
                const has = yield* o.look;
                if (has === undefined || has.size !== size || has.stretches.length === 0) return;
                // The mark went, yet the tool says it has all it had: it couldn't
                // delete its notes before it emptied the file.
                const { safe } = note;
                if (safe !== undefined && safe.mark !== mark && covers(has, safe)) return;
                const next: Note = {
                  file: note.file,
                  safe: { ...hasOf(has), mark },
                  // A site that names another version or address gave no byte by it.
                  ...(note.inVain === undefined ||
                  safe?.mark !== mark ||
                  countOf(has) > countOf(safe)
                    ? {}
                    : { inVain: note.inVain }),
                };
                if (JSON.stringify(next.safe) === JSON.stringify(safe)) return;
                yield* flush(h);
                yield* writeNote(next, when);
                note = next;
              }).pipe(Effect.catch((e) => (isHoldFailed(e) ? Effect.fail(e) : Effect.void)));
            const saving = Effect.forever(Effect.andThen(Effect.sleep(EVERY), save("running")));
            const finish = (ended: Finished) =>
              Effect.gen(function* () {
                const h = yield* opened;
                if (h === undefined) return yield* drive("the finished file is gone");
                // However long a slow drive takes for the last of it.
                yield* Effect.retry(flush(h), { while: files.askAgain(folder) });
                if (!isWhole(yield* h.size, ended.size))
                  return yield* drive("it isn't as long as was written");
                // Before the mark goes: what comes next may be cut short.
                yield* Effect.ignore(writeNote({ file: note.file, ended }, "last"));
                yield* h.truncate(ended.size);
                yield* h.close;
                yield* files.finish(file, at(ended.as));
                // One left behind names a file that is gone.
                yield* Effect.ignore(files.remove(names.note));
                return at(ended.as);
              }).pipe(Effect.mapError(asFailed), restore);

            if (note.ended !== undefined) return yield* finish(note.ended);
            const before = note.safe;
            const given = note.safe === undefined ? {} : { has: hasOf(note.safe) };
            const exit = yield* Effect.exit(
              restore(Effect.raceFirst(run({ path: file, ...given }), saving)),
            );
            if (Exit.isSuccess(exit)) return yield* finish(exit.value);
            const mayCount = Option.exists(
              Exit.findErrorOption(exit),
              (e) => !isHoldFailed(e) && o.keeps(e),
            );
            if (Exit.hasInterrupts(exit) || mayCount)
              yield* Effect.timeoutOrElse(Effect.interruptible(save("last")), {
                duration: LAST,
                orElse: () => Effect.void,
              });
            const vain = Option.exists(
              Exit.findErrorOption(exit),
              (e) => !isHoldFailed(e) && o.inVain?.is(e) === true,
            );
            if (vain && o.inVain !== undefined && note.safe !== undefined) {
              const { at: where } = o.inVain;
              const times = note.inVain?.at === where ? note.inVain.times : 0;
              // Another mark: it began the file anew, and got something of it.
              if (note.safe.mark === before?.mark && countOf(note.safe) <= countOf(before))
                yield* Effect.ignore(
                  writeNote({ ...note, inVain: { at: where, times: times + 1 } }, "last"),
                );
            }
            return yield* Effect.failCause(exit.cause);
          }),
        ),
      Scope.close,
    ).pipe(
      // Nothing goes on from it here, and it may be large.
      Effect.tapError((e) =>
        isHoldFailed(e) && e.why === "cannot" ? Effect.ignore(dropAll) : Effect.void,
      ),
    );
  };
};

/** The files held in one work folder. */
export const holdsIn = (files: Files, folder: string): Holds => ({
  hold: holdIn(files, folder),
  kept: (name) => Effect.mapError(heldIn(files, folder, name), asFailed),
  drop: (name) => Effect.mapError(drop(files, folder, name), asFailed),
});
