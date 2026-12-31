// Holds half a file that its length says nothing of (engine/src/hold.ts), so
// that no byte its drive lost is ever counted as there.
//
// While the tool runs, every few seconds: what the tool says it has is read
// first, then the file is flushed, then that is noted as safe.  In this order
// the note never counts a byte the drive may not have.  The next run gets the
// note, not what the tool left, whose own notes may be ahead of the drive or,
// after a power cut, behind it.
//
// The flush goes through one handle held for the whole run, which is then asked
// whether the name still leads to it.  On macOS, once a drive was pulled out and
// put back, a flush through a new handle says "flushed" though megabytes are
// gone; only the held one tells.  On Linux each handle hears of a lost write by
// itself.
//
// A tool may empty the file and begin it anew at any moment, as when the site
// has another version, and fill it to the same length.  The note made before
// that then counts holes, and nothing in the file's name, length or number says
// so.  So with each note goes a sum of samples spread over all it counts, and a
// run goes on only from a file that still gives that sum.  A note made after it
// is right by itself.  Why not the tool's own notes, which would say it too:
// after a power cut they may be an older state, or gone.
//
// A drive that can't flush, or where a handle and its file's name give different
// numbers, can't be told of at all.  There the hold refuses, and the file is
// fetched as any other.

import { createHash, randomBytes } from "node:crypto";
import * as path from "node:path";
import { Effect, Exit, Option, Scope } from "effect";
import { type Finished, type Has, type Hold, HoldFailed, type Stretch } from "@arroxy/engine/hold";
import { type Files, isOffline, type Opened } from "./files.ts";
import { isNote, KEPT } from "./partials.ts";

// How often what a running tool has is made safe: what a crash or a power cut
// costs at most, more on a drive slow to flush.
const EVERY = "4 seconds";
// How long the last note of a stopped run may take, since a pause waits for it.
const LAST = "5 seconds";
// The samples one sum is made of, and the bytes of each: a hole over a
// thirtieth of what is counted is always seen, for 128 KB read.
const SAMPLES = 32;
const SAMPLE = 4096;

interface Safe extends Has {
  readonly samples: ReadonlyArray<Stretch>;
  readonly sum: string;
}
interface Note {
  // The held file's name, a new one each time it begins from nothing, so an
  // older note that a power cut brings back finds no newer file.
  readonly file: string;
  readonly safe?: Safe;
}

const drive = (cause: unknown) => new HoldFailed({ why: "drive", cause });
const cannot = new HoldFailed({ why: "cannot" });

// Evenly over what is counted, its first and last bytes included.
const samplesOf = (stretches: ReadonlyArray<Stretch>): ReadonlyArray<Stretch> => {
  const all = stretches.reduce((n, [from, to]) => n + to - from, 0);
  const samples: Array<Stretch> = [];
  let before = 0;
  for (const [from, to] of stretches) {
    for (let i = samples.length; i < SAMPLES; i++) {
      const at = Math.floor((i * Math.max(0, all - SAMPLE)) / (SAMPLES - 1)) - before;
      if (at >= to - from) break;
      samples.push([from + at, Math.min(to, from + at + SAMPLE)]);
    }
    before += to - from;
  }
  return samples;
};
const sumOf = (file: Opened, samples: ReadonlyArray<Stretch>) =>
  Effect.gen(function* () {
    const h = createHash("sha256");
    for (const [from, to] of samples) h.update(yield* file.read(from, to - from));
    return h.digest("hex");
  });

const same = (a: Has, b: Has) =>
  a.of === b.of && JSON.stringify(a.stretches) === JSON.stringify(b.stretches);
// Whether a tool that had `was` has it all still, of the same version.
const goesOnFrom = (is: Has | undefined, was: Has) =>
  is !== undefined &&
  is.of === was.of &&
  was.stretches.every(([from, to]) => is.stretches.some(([a, b]) => a <= from && to <= b));

/** The hold on the files of one work folder. */
export const holdsIn = (files: Files, folder: string): Hold => {
  const at = (name: string) => path.join(folder, name);
  return (o, run) => {
    const noteFile = at(`${KEPT}hold.${o.name}.json`);
    const madeFile = `${noteFile}.new`;
    const isHeld = (name: string) =>
      isNote(name) &&
      name.startsWith(`${KEPT}hold.${o.name}.`) &&
      /^[0-9a-f]{16}$/.test(name.slice(`${KEPT}hold.${o.name}.`.length));

    // One that can't be read vouches for nothing.
    const readNote = Effect.map(files.read(noteFile), (b): Note | undefined => {
      try {
        return b === undefined ? undefined : (JSON.parse(b.toString("utf8")) as Note);
      } catch {
        return undefined;
      }
    });
    // Whole or not at all: a cut leaves the one before it.
    const writeNote = (note: Note) =>
      Effect.gen(function* () {
        yield* files.write(madeFile, JSON.stringify(note));
        if ((yield* files.sync(madeFile)) === "unable") return yield* cannot;
        yield* files.rename(madeFile, noteFile);
      });
    const isStill = (file: string, safe: Safe) =>
      Effect.scoped(
        Effect.gen(function* () {
          const opened = yield* files.open(file);
          return opened !== undefined && (yield* sumOf(opened, safe.samples)) === safe.sum;
        }),
      );
    const dropAll = Effect.gen(function* () {
      for (const name of yield* files.readdir(folder))
        if (isHeld(name) || at(name) === madeFile) yield* files.remove(at(name));
      yield* files.remove(noteFile);
    });

    // Leaves in the folder only what the run may go on from.
    const begin = Effect.gen(function* () {
      const note = o.fresh === true ? undefined : yield* readNote;
      if (note?.safe !== undefined && isHeld(note.file))
        if (yield* isStill(at(note.file), note.safe)) return note;
      yield* dropAll;
      const anew: Note = { file: `${KEPT}hold.${o.name}.${randomBytes(8).toString("hex")}` };
      yield* writeNote(anew);
      return anew;
    });

    return Effect.acquireUseRelease(
      Scope.make(),
      (scope) =>
        Effect.uninterruptibleMask((restore) =>
          Effect.gen(function* () {
            let note = yield* Effect.mapError(restore(begin), asFailed);
            const file = at(note.file);
            // Held from the moment the tool has made the file.
            let held: Opened | undefined;
            const opened = Effect.gen(function* () {
              if (held !== undefined) return held;
              const is = yield* Scope.provide(files.open(file), scope);
              if (is !== undefined && !(yield* is.isNamed)) return yield* cannot;
              return (held = is);
            });
            const flush = (h: Opened) =>
              Effect.gen(function* () {
                if ((yield* h.flush) === "unable") return yield* cannot;
                if (!(yield* h.isNamed)) return yield* drive("another file is in its place");
              }).pipe(Effect.mapError((e) => (isOffline(e) ? e : asFailed(e))));
            // Fails `HoldFailed` once the file can't be vouched for any more.  All
            // else, as a full drive that takes no note, costs only this note.
            const save = Effect.gen(function* () {
              const has = yield* o.look;
              if (has === undefined || has.stretches.length === 0) return;
              if (note.safe !== undefined && same(note.safe, has)) return;
              const h = yield* opened;
              if (h === undefined) return;
              const samples = samplesOf(has.stretches);
              const sum = yield* sumOf(h, samples);
              // Begun anew since it was asked: the samples may be the new file's.
              if (!goesOnFrom(yield* o.look, has)) return;
              yield* flush(h);
              const next: Note = { file: note.file, safe: { ...has, samples, sum } };
              yield* writeNote(next);
              note = next;
            }).pipe(Effect.catch((e) => (isHoldFailed(e) ? Effect.fail(e) : Effect.void)));
            const saving = Effect.forever(Effect.andThen(Effect.sleep(EVERY), save));
            const finish = ({ as, size }: Finished) =>
              Effect.gen(function* () {
                const h = yield* restore(opened);
                if (h === undefined) return yield* drive("the finished file is gone");
                // However long a slow drive takes for the last of it.
                yield* restore(Effect.retry(flush(h), { while: files.askAgain(folder) }));
                if ((yield* h.size) !== size)
                  return yield* drive("it isn't as long as was written");
                yield* h.close;
                yield* files.rename(file, at(as));
                yield* files.remove(noteFile);
                return at(as);
              }).pipe(Effect.mapError(asFailed));

            const exit = yield* Effect.exit(
              restore(Effect.raceFirst(run({ path: file, ...keptBy(note) }), saving)),
            );
            if (Exit.isSuccess(exit)) return yield* finish(exit.value);
            const failed = Option.getOrUndefined(Exit.findErrorOption(exit));
            if (Exit.hasInterrupts(exit) || (!isHoldFailed(failed) && o.keeps(failed!)))
              yield* Effect.timeoutOrElse(Effect.interruptible(save), {
                duration: LAST,
                orElse: () => Effect.void,
              });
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
const keptBy = ({ safe }: Note): { readonly has?: Has } =>
  safe === undefined ? {} : { has: { of: safe.of, stretches: safe.stretches } };
const isHoldFailed = (e: unknown): e is HoldFailed => e instanceof HoldFailed;
const asFailed = (e: unknown) => (isHoldFailed(e) ? e : drive(e));
