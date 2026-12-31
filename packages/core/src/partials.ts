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
// ended, unless a write may have failed.  Before the next fetch in that
// folder, each such file longer than its note is cut back to it, and one
// shorter, or not in the note, goes.  A finished file that isn't as noted goes
// whole, and a downloader's small note is put back as it was.  After an
// ordinary stop the note says what is there and nothing changes, but that a
// stream fetched over several connections goes back to where it is proven whole
// (`Left.beside`).
//
// A drive can keep what a write it failed was given, so that the tool, which
// writes those bytes again as it ends, leaves them twice, and every length
// from there on is wrong (macOS, on a full FAT or exFAT drive).  A save may
// see such a file twice before the run ends: after the failed write and after
// the last one.  So while a fetch runs, the note says of an unfinished file
// the length before the last two its drive took (`sureOf`), and that is where
// the next fetch goes on after a failure that may be the drive's, a crash or a
// power cut: the last seconds are fetched again, and a file with no such
// length goes back to where the run found it.  A stream goes back to its last
// proven piece, so the piece being fetched is fetched again; over several
// connections a join counts only once a save sees a later one, so the last
// joins and every piece fetched ahead of them go too, a pause costs the last
// joins, and a run cut off before a save sees two of them leaves the stream
// where it was.  A flush that fails is a write
// that failed, whose bytes are lost though the next flush may pass: from there
// on nothing more is noted, and the fetch fails, whatever its tool says.
//
// A drive that can't flush, as some shares, has only the OS's word that it took
// a length.  After a pause, a crash or a power cut that counts, with the same
// margin for a whole file and none for a stream, or a crash would cost all that
// a run had fetched.  After a failure that may be the drive's it doesn't: every
// unfinished file starts over, and what earlier runs fetched of it goes too,
// since the drive may tell late of bytes it lost and the tool may have started
// the file over itself.  A drive that goes away counts as such a failure however
// the run ends: the OS may have taken bytes for it that never got there.  Where
// the drive is gone by then, the next fetch does it, by a mark the core keeps in
// its own data folder (`marked`), so also after a restart.
//
// A drive pulled out while a tool writes may be back before the tool ends.  On
// Linux the tool goes on into its open file on the drive as it was, is told of
// no error, and ends by giving its finished name to the shorter file on the
// drive as it is now.  So a run whose work folder is on another mount than it
// began on (`mountingOf`) has failed at the drive, whatever its tool says, and
// the next fetch goes on from the last length noted, or begins a file again that
// its tool may have rewritten.  A file of the right length proves nothing there,
// as its bytes may not have come with it.  A union of folders can give one number
// for all its drives: there only a tool's own count tells (`Wrote`).
//
// Known limit: a download may finish with zeros in its file where a share's
// server lost power meanwhile and no write or flush failed.  Seen on Linux, on
// SMB mounted with `hard` and on NFS from an `async` export, which answers a
// flush before its disk has the bytes; never on SMB's default mount or a `sync`
// export.  Taking a share the saves find gone for long as such a failure is no
// mend: a slow NFS share that is there looks the same, since a `stat` there waits
// for all that was written, so its good files would be fetched again.
//
// A pause may come between a failed write and its tool's end, so one with the
// drive nearly full (`FULL`) counts as such a failure.  Where someone made room
// within that moment it doesn't, and the file is trusted: closing that too
// would make every pause lose its last seconds.  Nor does it on a drive that
// doesn't say how much is free, for the same reason.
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
import {
  dataFolderFiles,
  type Files,
  type FileStat,
  type Flushed,
  isOffline,
  LostBytes,
  refusedByOs,
} from "./files.ts";
import { type Mounting, mountingOf } from "./mounting.ts";

// How often a running fetch's files are flushed and noted.  A failed write, a
// crash or a power cut costs a whole file up to the last three saves that saw
// it longer: some 12 seconds of download, more on a drive slow to flush, and all
// of a file the run began that hasn't grown as often.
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
// for it: past that, the one before it stands until the drive has the rest
// (`settling`).
const LAST = "5 seconds";
// The room, in bytes, under which a write may have failed: more than yt-dlp
// writes at once (4 MB at most) and holds back between writes.
const FULL = 16 * 1024 * 1024;
// The tries again, before a fetch, of a file the OS refuses: another program
// may hold it for a moment, as a virus scanner on Windows does.
export const REFUSED = { times: 10, schedule: Schedule.spaced("500 millis") };

// How far a file counts: a length, with the downloader's own note that goes
// with it, or, of a note of its own, what it said.
type Noted =
  | {
      readonly size: number;
      readonly beside?: { readonly file: string; readonly text: string };
      // The last length its drive took while its tool wrote, until the file is
      // cut to `size`: one shorter than it was started over since, and `size`
      // says nothing of that one.
      readonly reached?: number;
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
  // Where the marks of failed fetches are kept, a folder of the core's own data
  // folder: the work folder's drive may be gone by then.
  readonly marks: string;
  // Told the bytes cut off after a failure that may be the drive's: room the
  // next try needs again, though the drive now shows it as free.
  readonly cutBack: (bytes: number) => Effect.Effect<void>;
  // Run once the fetch ended well, before the wait for its drive to take the
  // last of it, which can be minutes on a slow one.
  readonly fetched: Effect.Effect<void>;
  // Runs a wait for the drive to take what the last fetch here left
  // (`isSettling`), which can be minutes too.
  readonly waiting: (wait: Effect.Effect<void>) => Effect.Effect<void>;
  // Run once its drive took what an ended fetch left, or lost it.
  readonly settled: Effect.Effect<void>;
}
/** A finished file, and how many bytes its tool says it holds, where it counts them. */
export interface Wrote {
  readonly path: string;
  readonly bytes?: number;
}
/** What the fetch fails with when the folder can't be made safe, and how. */
interface Failures<E> {
  // By the error of the file that couldn't be; `finished`, when the fetch itself
  // had, so its downloader's own notes may be gone.
  readonly unsafe: (e: unknown, finished?: true) => E;
  // Whether a failed fetch failed at its site, all it got before written.
  readonly atSite: (e: E) => boolean;
}

const codeOf = (e: unknown) => (e as { readonly code?: unknown } | undefined)?.code;
const isGone = (e: unknown) => codeOf(e) === "ENOENT";
// As Windows says of a file another program holds.
const isBusy = (e: unknown) => codeOf(e) === "EBUSY";
// Whether a save's error may say that its drive is gone: an OS may tell of it
// in any words for a while.  Not a file another program holds, nor a full drive.
const mayBeGone = (e: unknown) => !isHeld(e) && codeOf(e) !== "ENOSPC" && codeOf(e) !== "EDQUOT";
/** Whether another program may hold the file for a moment. */
export const isHeld = (e: unknown) => refusedByOs(e) || isBusy(e);
const noteOf = (o: Folder) => path.join(o.folder, `${KEPT}${o.name}.json`);
// One that can't be read vouches for nothing.
const readNote = (o: Folder) =>
  Effect.map(o.files.read(noteOf(o)), (b): Note | undefined => {
    if (b === undefined) return undefined;
    try {
      return JSON.parse(b.toString("utf8")) as Note;
    } catch {
      return {};
    }
  });

const drop = (o: Folder, l: Left) =>
  Effect.andThen(
    o.files.remove(path.join(o.folder, l.file)),
    l.beside === undefined ? Effect.void : o.files.remove(path.join(o.folder, l.beside.file)),
  );

/** What the names of the core's own files in a work folder begin with. */
export const KEPT = ".kept.";
/** Whether a name in a work folder is the core's own, never a download's. */
export const isNote = (name: string) => name.startsWith(KEPT);
/**
 * Whether a work folder's file is some of the download, whole or not, rather
 * than what Arroxy or a downloader wrote there for itself: what the site said
 * of the item, which alone can take hundreds of kilobytes, or how far a
 * stream goes.
 */
export const isDownloaded = (name: string) =>
  !isNote(name) && !/\.(json|ytdl|etag)(\.new)?$/.test(name);

// A downloader's note as text; undefined when a cut wiped it, or it is in
// the middle of being written.
const textOf = (o: Folder, file: string) =>
  Effect.map(o.files.read(path.join(o.folder, file)), (b) =>
    b === undefined || b.length === 0 || b.includes(0) ? undefined : b.toString("utf8"),
  );

// A downloader's note as it was noted.  Written only when it differs: on a
// full drive a write would only empty it.
const putBack = (o: Folder, file: string, text: string) =>
  Effect.flatMap(textOf(o, file), (is) =>
    is === text ? Effect.void : o.files.write(path.join(o.folder, file), text),
  );

// Gives a file its unfinished name again where `note` knows it by that alone:
// its tool finished it, but nothing says its drive has it whole.  One its tool
// may have rewritten since (`Left.unfinished`) goes with what the note doesn't
// know: cut and gone on from, it would be of the right length and damaged.
const takeBack = (o: Folder, note: Note) =>
  Effect.gen(function* () {
    const names = yield* o.files.readdir(o.folder);
    for (const l of o.leaves(names)) {
      const was = l.unfinished;
      if (was === undefined || Object.hasOwn(note, l.file) || names.includes(was)) continue;
      if (Object.hasOwn(note, was))
        yield* o.files.rename(path.join(o.folder, l.file), path.join(o.folder, was));
    }
  });

/**
 * Leaves in the folder only what a fetch may go on from, answering how many
 * bytes went.  Runs while no tool writes there; does the same again if it was
 * cut short.
 */
const mend = (o: Folder, note: Note | undefined) =>
  Effect.gen(function* () {
    let cut = 0;
    if (note !== undefined) yield* takeBack(o, note);
    for (const l of o.leaves(yield* o.files.readdir(o.folder))) {
      const file = path.join(o.folder, l.file);
      const size = (yield* o.files.stat(file))?.size;
      if (size === undefined) continue;
      const lost = yield* o.files.isLost(file);
      if (note === undefined) {
        // Which part of it is lost, nothing tells.
        if (lost) yield* drop(o, l);
        if (lost || l.state === "whole" || l.state === "note") continue;
        const end = yield* o.files.dataEnd(file);
        if (l.state === "partial" && l.beside === undefined) {
          yield* o.files.truncate(file, end);
        } else if (
          end < size ||
          (l.beside !== undefined && (yield* textOf(o, l.beside.file)) === undefined)
        )
          yield* drop(o, l);
        continue;
      }
      const n = Object.hasOwn(note, l.file) ? note[l.file] : undefined;
      if (n !== undefined && "text" in n) {
        yield* putBack(o, l.file, n.text);
        continue;
      }
      if (
        n === undefined ||
        (lost && l.state === "whole") ||
        size < n.size ||
        (size > n.size && (l.state === "whole" || size < (n.reached ?? 0)))
      ) {
        yield* drop(o, l);
        cut += size;
        continue;
      }
      cut += size - n.size;
      // Though it is no longer than noted, since a write may have failed in it.
      if (l.state !== "whole") yield* o.files.truncate(file, n.size);
      if (n.beside !== undefined) yield* putBack(o, n.beside.file, n.beside.text);
    }
    return cut;
  });

// What a run's saves have learned so far: the names `seen` in the folder, and
// the pairs that hold only once their file is longer, and whether a file
// needs such; the `flushed` lengths of each unfinished file, a new one only
// when it differs, and whether the drive is `unable` to flush, which makes them
// only what the OS took, absent until one flush is answered; each finished file
// as it was flushed (`whole`), since one fetched again may have the same size, and
// flushing thousands at each save would take too long; the last flush
// asked for, which goes on when its save is stopped; what the first one that
// failed said; and the names there when the run began (`first`).
// `mount`: the one the run began on, and `moved` once the folder is on another.
interface Run {
  watch: boolean;
  mount?: Mounting;
  moved?: boolean;
  first: ReadonlySet<string>;
  flushing?: Fiber.Fiber<unknown, unknown>;
  readonly flushed: Map<string, ReadonlyArray<number>>;
  readonly whole: Map<string, string>;
  lost?: { readonly error: unknown };
  unable?: boolean;
  readonly seen: Set<string>;
  readonly unproven: Map<string, Pair>;
}

// Which file this is, and as it was last written.
const stampOf = (st: FileStat) => `${st.id} ${st.changed} ${st.mtime}`;

// What a flush said of the drive: once unable, unable for the whole run.
const answered = (run: Run, flushed: Flushed) => {
  if (flushed !== "refused") run.unable = run.unable === true || flushed === "unable";
};

// Whether the folder is on another mount than the run began on, which loses the
// run.  One that gives no answer isn't another.
const isMoved = (run: Run) =>
  Effect.map(run.mount?.another ?? Effect.succeed(false), (another) => {
    if (!another) return false;
    run.moved = true;
    run.lost ??= { error: new Error("the drive left while a download wrote to it") };
    return true;
  });

// How far an unfinished file is sure while its tool still writes: the length
// before the last two.
const sureOf = (run: Run, file: string) => run.flushed.get(file)?.at(-3);

// The note once its files are cut to it.
const cutNote = (note: Note): Note =>
  Object.fromEntries(
    Object.entries(note).map(([file, n]) =>
      "size" in n && n.reached !== undefined ? [file, { size: n.size }] : [file, n],
    ),
  );

// What a note says of the finished files and the downloader's own notes in
// `left`.  What it says of files not listed there, as other picks', goes too.
const finishedIn = (note: Note, left: ReadonlyArray<Left>): Note =>
  Object.fromEntries(
    Object.entries(note).filter(([file]) =>
      left.some((l) => l.file === file && (l.state === "whole" || l.state === "note")),
    ),
  );

// The fetches that may have failed at a drive that can't flush, or that hadn't
// answered a flush yet, each until the drive is known to flush or a note is made
// that vouches for no unfinished file (`finishedIn`).  By the work folder's own
// name, which is its task's: a drive may come back at another path.  Each is in
// a small file too, for the next core; here as well, since the data folder's
// drive may be the full one.  The file of a task removed meanwhile stays.
type Mark = "unable" | "unknown";
const marked = new Map<string, Mark>();
const markOf = (o: Folder) => path.join(o.marks, `${path.basename(o.folder)}.${o.name}`);
const mark = (o: Folder, run: Run) =>
  Effect.suspend(() => {
    const file = markOf(o);
    const was = marked.get(file);
    if (run.unable === false || was === "unable") return Effect.void;
    const as = run.unable ? "unable" : "unknown";
    if (was === as) return Effect.void;
    marked.set(file, as);
    return Effect.gen(function* () {
      yield* dataFolderFiles.mkdir(o.marks);
      yield* dataFolderFiles.write(file, as);
      yield* dataFolderFiles.sync(file);
    }).pipe(Effect.ignore, Effect.uninterruptible);
  });
// The ended fetches whose files their drive still takes, by where (`placeOf`).
// It takes them though the fetch is stopped, and the next fetch there waits for
// it: else a pause on a slow drive would cost a finished file whole, which only
// its flush vouches for, as a quit or a crash then mostly does, and two fetches
// would write one note.
const settling = new Map<string, Fiber.Fiber<void>>();
type Place = Pick<Folder, "files" | "folder" | "name">;
// By the folder's real path, since one behind a link is reached by two, and not
// by the task as the marks are: a download begun again on another drive waits
// for nothing.
const placeOf = (o: Place) =>
  Effect.map(
    Effect.orElseSucceed(o.files.realpath(o.folder), () => path.resolve(o.folder)),
    (at) => path.join(at, o.name),
  );
/**
 * Whether a drive still takes what a fetch of this name left in the folder.
 * The next one there would only wait for that, so it is best not begun.
 */
export const isSettling = (o: Place) =>
  settling.size === 0
    ? Effect.succeed(false)
    : Effect.map(placeOf(o), (at) => {
        const fiber = settling.get(at);
        return fiber !== undefined && fiber.pollUnsafe() === undefined;
      });
/** Whether a drive still takes what any fetch left in a folder of this name, asking no drive. */
export const settlesIn = (name: string) =>
  [...settling.keys()].some((at) => path.basename(path.dirname(at)) === name);
/** Gives every file a drive still takes as long as a stopped fetch gives its last note. */
export const settleAll = Effect.suspend(() =>
  Effect.timeoutOption(
    Effect.forEach([...settling.values()], (f) => Fiber.await(f), {
      concurrency: "unbounded",
      discard: true,
    }),
    LAST,
  ),
);
const unmark = (o: Folder) =>
  Effect.suspend(() =>
    marked.delete(markOf(o))
      ? Effect.uninterruptible(Effect.ignore(dataFolderFiles.remove(markOf(o))))
      : Effect.void,
  );
// Whether the note may vouch for bytes its drive lost, asking a drive that
// hadn't answered, or whose mark's file was cut short.
const isUnsure = (o: Folder) =>
  Effect.gen(function* () {
    if (!marked.has(markOf(o))) {
      const kept = yield* dataFolderFiles.read(markOf(o));
      if (kept === undefined) return false;
      marked.set(markOf(o), kept.toString("utf8") === "unable" ? "unable" : "unknown");
    }
    if (marked.get(markOf(o)) === "unable") return true;
    const flushed = yield* Effect.catchIf(
      o.files.sync(noteOf(o)),
      (e) => isGone(e) || e instanceof LostBytes,
      () => Effect.succeed("unable" as const),
    );
    // As one another program holds for a moment: asked again.
    if (flushed === "refused") return yield* Effect.fail({ code: "EBUSY" });
    return flushed === "unable";
  });

// Makes the note, whole or not at all: a cut mid-write leaves the one before
// it.  Each kind of save has a temporary name of its own, since a stopped one's
// write may still be on its way.
const writeNote = (o: Folder, note: Note, when: string, run: Run) =>
  Effect.gen(function* () {
    const made = `${noteOf(o)}.${when}`;
    yield* o.files.write(made, JSON.stringify(note));
    answered(run, yield* o.files.sync(made));
    yield* o.files.rename(made, noteOf(o));
    const sure = finishedIn(note, o.leaves(Object.keys(note)));
    // One that a later note of the run follows may only not name a file yet.
    const lastOne = when !== "running" && when !== "flushed";
    if (run.unable === false || (lastOne && Object.keys(sure).length === Object.keys(note).length))
      yield* unmark(o);
  });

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
// runs a pair holds only once its file is longer or the downloader has gone on
// past it (`Left.beside`, `passed`).  After a failure the note of the running
// fetch stands, but for the files finished since and a pair its downloader had
// gone on past, or, on a drive that can't flush, only the finished files' does;
// and the folder is cut back to it at once: a full drive takes no note until
// there is room.
const keep = (o: Folder, before: Note, when: "start" | "running" | "ended" | "failed", run: Run) =>
  Effect.gen(function* () {
    if (when === "running" && run.lost !== undefined) return before;
    // Before a finished name is taken for a proof.
    if (when === "failed" && ((yield* isMoved(run)) || run.lost !== undefined))
      yield* takeBack(o, before);
    const look = lookIn(o, run);
    // A flush of its own fiber: an OS may tell of lost bytes once, so its
    // answer is heard though its save is stopped.
    const flush = (file: string) =>
      Effect.gen(function* () {
        const flushing = yield* Effect.forkDetach(
          o.files.sync(file).pipe(
            Effect.tap((flushed) => Effect.sync(() => answered(run, flushed))),
            Effect.tapError((error) =>
              Effect.sync(() => {
                if (!isOffline(error) && !isGone(error)) run.lost ??= { error };
              }),
            ),
          ),
        );
        run.flushing = flushing;
        return yield* Fiber.join(flushing);
      }).pipe(
        // Its tool gave it its finished name since it was listed.
        Effect.catchIf(isGone, () => Effect.succeed("refused" as const)),
      );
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
      const st = l.state === "whole" ? yield* o.files.stat(file) : undefined;
      const stamp = st === undefined ? undefined : stampOf(st);
      // The note tells of the file that was flushed, not of one fetched since.
      // Another mount may tell of the same file in other words.
      if (
        stamp !== undefined &&
        when !== "start" &&
        run.moved !== true &&
        run.whole.get(l.file) !== stamp
      )
        delete note[l.file];
      // Its tool may have written it since on the drive as it was.
      if (l.state === "note" && run.moved === true) continue;
      if (l.state === "note") {
        const text = yield* textOf(o, l.file);
        if (text !== undefined) note[l.file] = { text };
        continue;
      }
      if (l.state === "piece" && (when === "running" || when === "failed")) {
        // Nor does what an earlier run said of one: this one may have
        // fetched it again from its start.
        delete note[l.file];
        continue;
      }
      if (when === "failed") {
        // yt-dlp and gallery-dl give a file its finished name only once every
        // write has passed, and yt-dlp begins a piece only once the one before it
        // is written, unless it fetches several at once.
        const pair = l.beside === undefined ? undefined : yield* pairOf(l, l.beside);
        const passed = pair !== undefined && l.beside!.passed(pair.beside.text, run.first);
        if ((l.state !== "whole" && !passed) || run.lost !== undefined) continue;
        const size = pair?.size ?? (yield* o.files.stat(file))?.size;
        const flushed = yield* Effect.orElseSucceed(flush(file), () => "refused" as const);
        // Lost by this flush or by one still under way before it.
        if (run.lost !== undefined) continue;
        if (size !== undefined && flushed !== "refused") note[l.file] = pair ?? { size };
        continue;
      }
      if (l.state === "partial" && l.beside === undefined && when === "running") {
        const size = (yield* o.files.stat(file))?.size;
        if (size === undefined) continue;
        const was = note[l.file];
        // A stream whose downloader's note went first, as below.
        if (was !== undefined && "beside" in was) continue;
        let lengths = run.flushed.get(l.file) ?? [];
        // Its tool started it over: no earlier length says anything of it.
        if (size < (lengths.at(-1) ?? (was !== undefined && "size" in was ? was.size : 0))) {
          run.flushed.set(l.file, (lengths = []));
          delete note[l.file];
        }
        if (size !== lengths.at(-1)) {
          const flushed = yield* flush(file);
          if (flushed !== "refused") run.flushed.set(l.file, [...lengths, size].slice(-3));
        }
        const sure = sureOf(run, l.file);
        if (sure !== undefined)
          note[l.file] = { size: sure, reached: run.flushed.get(l.file)!.at(-1)! };
        continue;
      }
      if (l.beside?.onceLonger === true) run.watch = true;
      const onceLonger =
        l.beside !== undefined && when !== "start" && (when !== "ended" || l.beside.onceLonger);
      const pair = l.beside === undefined ? undefined : yield* pairOf(l, l.beside);
      const size = pair?.size ?? st?.size ?? (yield* o.files.stat(file))?.size;
      if (size === undefined) continue;
      const earlier = onceLonger ? run.unproven.get(l.file) : undefined;
      if (earlier !== undefined && size > earlier.size) note[l.file] = earlier;
      if (l.beside !== undefined && pair === undefined) continue;
      const was = onceLonger ? earlier : note[l.file];
      // Its downloader's note goes first when it is finished, a moment before
      // it gets its name: it is still a file of pieces.
      if (l.beside === undefined && was !== undefined && "beside" in was) continue;
      if (was === undefined || !("size" in was) || was.size !== size) {
        const flushed = yield* flush(file);
        if (flushed === "refused" && when === "running") continue;
        if (flushed !== "refused" && stamp !== undefined) run.whole.set(l.file, stamp);
      }
      if (onceLonger && pair !== undefined) unproven.set(l.file, pair);
      if (!onceLonger || pair === undefined || l.beside!.passed(pair.beside.text, run.first))
        note[l.file] = pair ?? { size };
    }
    // Only once the note is made: until then the pairs before these are what
    // the next save can prove.
    const learned = () => unproven.forEach((pair, file) => run.unproven.set(file, pair));
    if ((when === "running" || when === "ended") && (yield* isMoved(run))) return before;
    if (when === "failed") {
      let cut = 0;
      // Once more when only the note's own flush told that the drive can't.
      for (;;) {
        const known = run.unable === true;
        const sure = known ? finishedIn(note, left) : note;
        cut += yield* mend(o, sure);
        yield* o.cutBack(cut);
        yield* writeNote(o, cutNote(sure), when, run);
        if ((run.unable === true) === known) return cutNote(sure);
      }
    }
    if (when === "running" && JSON.stringify(note) === JSON.stringify(before)) {
      learned();
      return before;
    }
    yield* writeNote(o, note, when, run);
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
export const fetchInto = <A, E, R>(
  o: Folder & Failures<E> & { readonly wrote?: (a: A) => ReadonlyArray<Wrote> },
  fetch: Effect.Effect<A, E, R>,
) =>
  Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      const place = yield* restore(placeOf(o));
      const before = settling.get(place);
      if (before !== undefined) yield* restore(o.waiting(Effect.asVoid(Fiber.await(before))));
      let note: Note = {};
      const run: Run = {
        watch: false,
        first: new Set(),
        flushed: new Map(),
        whole: new Map(),
        seen: new Set(),
        unproven: new Map(),
      };
      const unwatch = Effect.suspend(() => run.mount?.end ?? Effect.void);
      const save = (when: "start" | "running" | "ended" | "failed") =>
        Effect.suspend(() =>
          Effect.map(keep(o, note, when, run), (n) => {
            note = n;
          }),
        );
      yield* Effect.mapError(
        restore(
          Effect.gen(function* () {
            const read = yield* readNote(o);
            const unsure = yield* isUnsure(o);
            const was = unsure
              ? finishedIn(read ?? {}, o.leaves(yield* o.files.readdir(o.folder)))
              : read;
            yield* mend(o, was);
            // A note from the start, so what a cut in the first seconds
            // leaves is never taken for an older Arroxy's.
            if (was === undefined) yield* save("start");
            else {
              const names = yield* o.files.readdir(o.folder);
              note = Object.fromEntries(
                Object.entries(cutNote(was)).filter(([file]) => names.includes(file)),
              );
              // A full drive takes none yet, and the old one says the same of
              // the files as they are now, or stays marked.
              if (unsure || JSON.stringify(note) !== JSON.stringify(read))
                yield* Effect.ignore(writeNote(o, note, "start", run));
              // What the note calls whole counts as flushed.
              for (const l of o.leaves(Object.keys(note))) {
                if (l.state !== "whole") continue;
                const st = yield* o.files.stat(path.join(o.folder, l.file));
                if (st !== undefined) run.whole.set(l.file, stampOf(st));
              }
            }
            run.first = new Set(yield* o.files.readdir(o.folder));
            run.mount ??= yield* mountingOf(o.files, o.folder);
          }).pipe(Effect.retry({ while: isHeld, ...REFUSED })),
        ),
        (e) => o.unsafe(e),
      );
      const failedAtSite = (exit: Exit.Exit<A, E>) =>
        Option.exists(Exit.findErrorOption(exit), o.atSite);
      const saving = yield* Effect.forkChild(
        Effect.interruptible(
          Effect.all(
            [
              Effect.forever(
                Effect.andThen(
                  Effect.sleep(EVERY),
                  save("running").pipe(
                    Effect.tapError((e) => (mayBeGone(e) ? mark(o, run) : Effect.void)),
                    Effect.ignore,
                  ),
                ),
              ),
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
      const stopped = Exit.hasInterrupts(exit);
      const room = stopped
        ? yield* Effect.orElseSucceed(o.files.room(o.folder), () => undefined)
        : undefined;
      const full = typeof room === "number" && room < FULL;
      const written = Exit.isSuccess(exit) || failedAtSite(exit) || (stopped && !full);
      // Marked when the drive is gone, but not when it is only slow.
      const last = (saves: Effect.Effect<void, unknown>) =>
        Effect.timeoutOrElse(Effect.interruptible(saves), {
          duration: LAST,
          orElse: () => Effect.asVoid(o.files.readdir(o.folder)),
        }).pipe(
          Effect.tapError((e) => (mayBeGone(e) ? mark(o, run) : Effect.void)),
          Effect.ignore,
        );
      const failed = Effect.andThen(mark(o, run), last(save("failed")));
      // Once `first` is made: flushes what the fetch left and notes it, however
      // long a slow drive takes, in a fiber no stop ends.  `gone`: what an error
      // of its drive makes of it.
      const settle = (
        first: Effect.Effect<void, unknown>,
        gone: (e: unknown) => Effect.Effect<void>,
      ) =>
        Effect.gen(function* () {
          const fiber = yield* Effect.forkDetach(
            Effect.gen(function* () {
              yield* first;
              if (run.flushing !== undefined) yield* Fiber.await(run.flushing);
              if (run.lost === undefined) yield* save("ended");
            }).pipe(
              Effect.retry({ while: o.files.askAgain(o.folder) }),
              Effect.catch(gone),
              Effect.andThen(Effect.suspend(() => (run.lost === undefined ? Effect.void : failed))),
              Effect.ensuring(
                Effect.suspend(() => {
                  settling.delete(place);
                  return Effect.andThen(unwatch, o.settled);
                }),
              ),
            ),
          );
          settling.set(place, fiber);
          return fiber;
        });
      if (Exit.isSuccess(exit)) {
        yield* o.fetched;
        const settled = yield* settle(
          Effect.gen(function* () {
            for (const f of o.wrote?.(exit.value) ?? [])
              if (f.bytes !== undefined && ((yield* o.files.stat(f.path))?.size ?? 0) < f.bytes) {
                // A save may have noted it as whole.
                run.whole.delete(path.basename(f.path));
                run.lost ??= { error: new Error("a file is shorter than its tool wrote it") };
              }
          }),
          // Gone with the last of it: what its drive has isn't known.
          (e) =>
            Effect.sync(() => {
              if (isOffline(e)) run.lost ??= { error: e };
            }),
        );
        // Its files are recorded as whole next, so it waits for all of that.
        yield* restore(Fiber.join(settled));
        if (run.lost !== undefined) return yield* Effect.fail(o.unsafe(run.lost.error, true));
      } else if (written && run.lost === undefined) {
        // First the lengths of the last save: the flush of the rest may take
        // longer than Arroxy runs, and no write failed.
        const settled = yield* settle(
          Effect.suspend(() => {
            const flushed: { [file: string]: Noted } = { ...note };
            for (const [file, lengths] of run.flushed) {
              const size = lengths.at(-1);
              if (size !== undefined) flushed[file] = { size };
            }
            return writeNote(o, flushed, "flushed", run);
          }),
          (e) => (mayBeGone(e) ? mark(o, run) : Effect.void),
        );
        yield* last(Effect.asVoid(Fiber.await(settled)));
      } else yield* Effect.ensuring(failed, unwatch);
      return yield* exit;
    }),
  );
