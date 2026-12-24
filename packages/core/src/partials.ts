// What a stopped fetch left, made safe to go on from.
//
// After a power cut, a file being written keeps its length but not its
// bytes: its end reads as zeros, up to megabytes of it on NTFS and most of
// a block on ext4, and a downloader's small note beside it can be zeros
// whole.  A downloader goes on from a file's length, so it would build on
// the zeros and end with a damaged file of the right size.
//
// So a file counts only as far as this module's own note says.  While a
// fetch runs, every few seconds, each file a later fetch would go on from or
// trust (`Downloader.leaves`) is flushed to its drive and its length noted,
// in a small file of the work folder; and once more when the fetch has
// ended, however it did.  Before the next fetch in that folder, each such
// file longer than its note is cut back to it, and one shorter, or not in
// the note, goes.  A finished file that isn't as noted goes whole, and a
// downloader's small note is put back as it was.  After an ordinary stop the
// note says what is there and nothing changes, but that a stream fetched over
// several connections goes back to where it is proven whole (`Left.beside`).
// After a failure that may be the drive's a stream goes back to the last note
// made while it ran, or to the last piece its downloader had gone on past.
// After a crash or a power cut, or on a drive that left alone, the bytes
// since the last note are fetched again: a few seconds of them, and of a
// stream also the piece being fetched.  Over several connections a join
// counts only once a save sees a later one: the last joins and every piece
// fetched ahead of them go too, a pause costs the last joins, and a run cut
// off before a save sees two of them leaves the stream where it was.
//
// A folder with no note is one an older Arroxy left: what can be told
// without one is, from the zeros.
//
// Why not the zeros alone: they don't say which piece a stream had reached
// once the downloader's note of it is wiped.  Why not whether the computer
// has restarted since: a drive can lose power alone, and a clock can move.

import * as path from "node:path";
import { Effect, Exit, Fiber, Option, Schedule } from "effect";
import type { Leaves, Left } from "@arroxy/engine/downloader";
import { type Files, refusedByOs } from "./files.ts";

// How often a running fetch's files are flushed and noted.
const EVERY = "4 seconds";
// How often the folder is listed between saves for a stream over several
// connections: a piece seen there before it was joined proves the
// downloader's note.
const WATCH = "500 millis";
// When a downloader's note can't be told right, the waits before each further
// look, in milliseconds, before what was noted stands.  They grow, since a
// piece is there for milliseconds on a fast site and for seconds on a slow
// one, and one seen before it was joined proves the note.
const LOOKS = [25, 40, 60, 100, 150, 250, 400, 600, 900];
// How long the last note of a stopped fetch may take, since a pause waits
// for it: past that, the one before it stands.
const LAST = "5 seconds";
// The tries again, before a fetch, of a file the OS refuses: another program
// may hold it for a moment, as a virus scanner on Windows does.
const REFUSED = { times: 10, schedule: Schedule.spaced("500 millis") };

// How far a file counts: a length, with the downloader's own note that goes
// with it, or, of a note of its own, what it said.
type Noted =
  | {
      readonly size: number;
      readonly beside?: { readonly file: string; readonly text: string };
    }
  | { readonly text: string };
type Note = { readonly [file: string]: Noted };
// A partial file's length and what its downloader's note said of it.
interface Pair {
  readonly size: number;
  readonly beside: { readonly file: string; readonly text: string };
}

export interface Folder {
  readonly files: Files;
  readonly folder: string;
  // Tells apart the fetches that share the work folder, such as the media's
  // and an extra's.
  readonly name: string;
  readonly leaves: Leaves;
}
/** What the fetch fails with when the folder can't be made safe, and how. */
interface Failures<E> {
  // By the error of the file that couldn't be.
  readonly unsafe: (e: unknown) => E;
  // Whether a failed fetch failed at its site, all it got before written.
  readonly atSite: (e: E) => boolean;
}

const noteOf = (o: Folder) => path.join(o.folder, `.kept.${o.name}.json`);
const readNote = (o: Folder) =>
  Effect.map(o.files.read(noteOf(o)), (b): Note | undefined => {
    if (b === undefined) return undefined;
    try {
      return JSON.parse(b.toString("utf8")) as Note;
    } catch {
      return undefined;
    }
  });

const drop = (o: Folder, l: Left) =>
  Effect.andThen(
    o.files.remove(path.join(o.folder, l.file)),
    l.beside === undefined ? Effect.void : o.files.remove(path.join(o.folder, l.beside.file)),
  );

/** Whether a name in a work folder is this module's own, never a download's. */
export const isNote = (name: string) => name.startsWith(".kept.");

// A downloader's note as text; undefined when a cut wiped it, or it is in
// the middle of being written.
const textOf = (o: Folder, file: string) =>
  Effect.map(o.files.read(path.join(o.folder, file)), (b) =>
    b === undefined || b.length === 0 || b.includes(0) ? undefined : b.toString("utf8"),
  );

/**
 * Leaves in the folder only what a fetch may go on from.  Runs while no
 * tool writes there; does the same again if it was cut short.
 */
const mend = (o: Folder, note: Note | undefined) =>
  Effect.gen(function* () {
    for (const l of o.leaves(yield* o.files.readdir(o.folder))) {
      const file = path.join(o.folder, l.file);
      const size = (yield* o.files.stat(file))?.size;
      if (size === undefined) continue;
      if (note === undefined) {
        if (l.state === "whole" || l.state === "note") continue;
        const end = yield* o.files.dataEnd(file);
        if (l.state === "partial" && l.beside === undefined) {
          if (end < size) yield* o.files.truncate(file, end);
        } else if (
          end < size ||
          (l.beside !== undefined && (yield* textOf(o, l.beside.file)) === undefined)
        )
          yield* drop(o, l);
        continue;
      }
      const n = Object.hasOwn(note, l.file) ? note[l.file] : undefined;
      if (n !== undefined && "text" in n) {
        yield* o.files.write(file, n.text);
        continue;
      }
      if (n === undefined || size < n.size || (size > n.size && l.state === "whole")) {
        yield* drop(o, l);
        continue;
      }
      if (size > n.size) yield* o.files.truncate(file, n.size);
      if (n.beside !== undefined)
        yield* o.files.write(path.join(o.folder, n.beside.file), n.beside.text);
    }
  });

// What a run's saves have learned so far: the names `seen` in the folder, and
// the pairs that hold only once their file is longer, and whether a file
// needs such; and the names there when it began (`first`).
interface Run {
  watch: boolean;
  first: ReadonlySet<string>;
  readonly seen: Set<string>;
  readonly unproven: Map<string, Pair>;
}

// The names in the folder, remembered as seen in this run.
const lookIn = (o: Folder, run: Run) =>
  Effect.tap(o.files.readdir(o.folder), (names) =>
    Effect.sync(() => names.forEach((n) => run.seen.add(n))),
  );

// Flushes what the folder holds and notes it, answering the new note.  A file
// that can't be told of now keeps what `before` said of it, as does one of
// other picks or of another downloader, which a later fetch may go back to.
//
// `when`: `start`, once an older Arroxy's folder is mended, takes everything
// as it is; `running`, while the tool writes, leaves out pieces, too many
// and too short-lived to flush each time; `ended`, once it no longer does;
// `failed`, the same after a failure that may be the drive's.  A full one can
// keep out bytes the downloader's note counts, and ends the run, so while it
// runs or has failed so, a pair holds only once its file is longer or the
// downloader has gone on past it (`Left.beside`, `passed`).
const keep = (o: Folder, before: Note, when: "start" | "running" | "ended" | "failed", run: Run) =>
  Effect.gen(function* () {
    const look = lookIn(o, run);
    // A partial file's length with its downloader's note, once both are read
    // while the folder says they agree.
    const pairOf = (l: Left, beside: { readonly file: string }) =>
      Effect.gen(function* () {
        const agrees = (text: string) =>
          Effect.map(look, (names) =>
            o.leaves(names).some((x) => x.file === l.file && x.beside?.agrees(text, run.seen)),
          );
        for (let i = 0; ; i++) {
          // In this order: a join changes the note before the folder, so one
          // under way shows in the last two.
          const text = yield* textOf(o, beside.file);
          if (text !== undefined && (when === "start" || (yield* agrees(text)))) {
            const size = (yield* o.files.stat(path.join(o.folder, l.file)))?.size;
            if (
              size !== undefined &&
              (when === "start" ||
                ((yield* agrees(text)) && (yield* textOf(o, beside.file)) === text))
            )
              return { size, beside: { file: beside.file, text } };
          }
          const wait = LOOKS[i];
          if (when !== "running" || wait === undefined) return undefined;
          yield* Effect.sleep(wait);
        }
      });
    const names = yield* look;
    const left = o.leaves(names);
    const note: { [file: string]: Noted } = {};
    const unproven = new Map<string, Pair>();
    for (const [file, was] of Object.entries(before)) if (names.includes(file)) note[file] = was;
    for (const l of left) {
      const file = path.join(o.folder, l.file);
      if (l.state === "note") {
        const text = yield* textOf(o, l.file);
        if (text !== undefined) note[l.file] = { text };
        continue;
      }
      if (l.state === "piece" && when === "running") {
        // Nor does what an earlier run said of one: this one may have
        // fetched it again from its start.
        delete note[l.file];
        continue;
      }
      if (l.beside?.onceLonger === true) run.watch = true;
      const onceLonger =
        l.beside !== undefined && when !== "start" && (when !== "ended" || l.beside.onceLonger);
      const pair = l.beside === undefined ? undefined : yield* pairOf(l, l.beside);
      const size = pair?.size ?? (yield* o.files.stat(file))?.size;
      if (size === undefined) continue;
      const earlier = onceLonger ? run.unproven.get(l.file) : undefined;
      if (earlier !== undefined && size > earlier.size) note[l.file] = earlier;
      if (l.beside !== undefined && pair === undefined) continue;
      const was = onceLonger ? earlier : note[l.file];
      // Its downloader's note goes first when it is finished, a moment before
      // it gets its name: it is still a file of pieces.
      if (l.beside === undefined && was !== undefined && "beside" in was) continue;
      if (was === undefined || !("size" in was) || was.size !== size) {
        const flushed = yield* o.files.sync(file);
        if (flushed === "refused" && when === "running") continue;
      }
      if (onceLonger && pair !== undefined) unproven.set(l.file, pair);
      if (!onceLonger || pair === undefined || l.beside!.passed(pair.beside.text, run.first))
        note[l.file] = pair ?? { size };
    }
    // Only once the note is made: until then the pairs before these are what
    // the next save can prove.
    const learned = () => unproven.forEach((pair, file) => run.unproven.set(file, pair));
    if (when !== "start" && JSON.stringify(note) === JSON.stringify(before)) {
      learned();
      return before;
    }
    // Whole or not at all: a cut mid-write leaves the note before it.  Each
    // kind of save has a temporary name of its own, since a stopped one's
    // write may still be on its way.
    const to = noteOf(o);
    const made = `${to}.${when}`;
    yield* o.files.write(made, JSON.stringify(note));
    yield* o.files.sync(made);
    yield* o.files.rename(made, to);
    learned();
    return note as Note;
  });

/**
 * Runs `fetch`, which writes into the folder, going on only from what the
 * last one is known to have left there, and noting what this one leaves.
 * `fetch` has ended its tools when it ends.  Fails `unsafe`, starting
 * nothing, when the folder's drive won't let what is there be made safe; a
 * note that can't be made costs nothing but the bytes it would have saved.
 */
export const fetchInto = <A, E, R>(o: Folder & Failures<E>, fetch: Effect.Effect<A, E, R>) =>
  Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      let note: Note = {};
      const run: Run = { watch: false, first: new Set(), seen: new Set(), unproven: new Map() };
      const save = (when: "start" | "running" | "ended" | "failed") =>
        Effect.suspend(() => Effect.map(keep(o, note, when, run), (n) => void (note = n)));
      yield* Effect.mapError(
        restore(
          Effect.gen(function* () {
            const was = yield* readNote(o);
            yield* mend(o, was);
            // A note from the start, so what a cut in the first seconds
            // leaves is never taken for an older Arroxy's.
            if (was === undefined) yield* save("start");
            else note = was;
            run.first = new Set(yield* o.files.readdir(o.folder));
          }).pipe(Effect.retry({ while: refusedByOs, ...REFUSED })),
        ),
        o.unsafe,
      );
      const failedAtSite = (exit: Exit.Exit<A, E>) =>
        Option.exists(Exit.findErrorOption(exit), o.atSite);
      const saving = yield* Effect.forkChild(
        Effect.interruptible(
          Effect.all(
            [
              Effect.forever(Effect.andThen(Effect.sleep(EVERY), Effect.ignore(save("running")))),
              Effect.forever(
                Effect.andThen(
                  Effect.sleep(WATCH),
                  Effect.suspend(() => (run.watch ? Effect.ignore(lookIn(o, run)) : Effect.void)),
                ),
              ),
            ],
            { concurrency: "unbounded", discard: true },
          ),
        ),
      );
      const exit = yield* Effect.exit(restore(fetch));
      yield* Fiber.interrupt(saving);
      // A finished fetch's files are recorded as whole next, so it waits
      // for their flush as a delivery does, unless it is stopped.
      yield* Exit.isSuccess(exit)
        ? restore(Effect.ignore(save("ended")))
        : Effect.timeoutOption(
            Effect.interruptible(
              Effect.ignore(
                save(failedAtSite(exit) || Exit.hasInterrupts(exit) ? "ended" : "failed"),
              ),
            ),
            LAST,
          );
      return yield* exit;
    }),
  );
