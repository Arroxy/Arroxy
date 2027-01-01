// A person's own files: the folders they added to the Library with the video
// and music files found in them, and the files they opened by themselves.  Arroxy looks in a folder only when asked: as it is added,
// at Sync, and to finish such a sync a restart cut short.  It never writes,
// moves, renames or deletes anything there.
//
// Its things show as soon as a file was read.  What its own subtitles say is
// read behind the syncs, one file at a time, since those inside a large file
// take a read of all of it: no Sync waits for them.
//
// The documents a sync passes, such as the PDFs beside a course's lessons, are kept
// apart, by their paths alone (beside-files.ts).
//
// A file a person opens by itself is a found file too, in a folder of theirs or
// in none (`opened`).  Nothing syncs one in none: it is looked at as Arroxy
// starts and as it is needed (`look`).  It outlives its folder's removal and
// the forgetting of missing files, and joins the folder it is later found in.
//
// A found file is a record of its own, no result: whatever Arroxy does to
// its own files by itself (checks, searches, a list's trash) never reaches it.
//
// A record is of its file, not of its path: where a path holds another file now,
// by its ID on the drive, the record goes with its own to wherever that lies now,
// as where a recording was renamed and a new one saved under the old name.
//
// What a person may have paid for, the texts made of a file and the chats about
// it, is never let go of here but by what they press, nor shown as another
// recording's.  So a record with such words keeps to its own recording: where
// another lies at its path and its own is found nowhere, it gives up its path
// (`free`) and stays, as any file not found, known by what its own file was.  The
// file there gets a record of its own.  One without words is simply of the file
// that lies there.
//
// Whose a new or changed file is, among the record whose path it has and those that
// have no file, is decided in one place (`settle`), for a Sync and an opening alike.
// A record is so found again by its file's ID on the drive, as it is there now, or by
// the path it was last at, each only with what shows the same recording, since a
// drive may give an ID anew and a name says little.  Sought for so are records with
// words, and those a person opened or a text is being made of (`holds`), which until
// then keep to what their own file was where another took its name.  What one Sync
// couldn't tell, the next looks at again (`recheck`).  A copy under another name or in
// another folder has neither ID nor path, and nothing tells that it is one: the words
// stay with the record that isn't found until the person forgets it.

import * as path from "node:path";
import { Cause, Effect, Fiber, Scope, Semaphore } from "effect";
import type { SqlClient, Statement } from "effect/sql";
import { isOffline } from "./files.ts";
import type { FileStat } from "./files.ts";
import type { Host } from "./host.ts";
import { randomId } from "./ids.ts";
import { type Document, isDocument, makeBesideFiles, MOST_KEPT } from "./beside-files.ts";
import { type Beside, holdsSubtitles, isSubtitle, pairSubtitles } from "./beside.ts";
import { clashKey } from "./names.ts";
import {
  type FoundThing,
  type ItemKey,
  inoOf,
  lastPath,
  type Library,
  OWN_SITE,
  passedOver,
} from "./library.ts";
import { nothingForgotten } from "./library-trash.ts";
import type { FolderCourse, FolderCourses } from "./folder-courses.ts";
import type { Arrived, Media } from "./media.ts";
import { inside } from "./old-arroxy.ts";
import type { Recognized } from "./sites.ts";
import { type Micros, now } from "./time.ts";

// How many files or folders of all syncs are looked at at once: a share that
// hangs holds one of libuv's four threads for each.
const LOOKS = 2;
// How long one listing may take, in ms, since a huge folder's on a share
// does, and so may a person whom macOS asks whether Arroxy may see it.
const LISTING = 5 * 60_000;
// How many files one transaction records, which holds the core's thread and
// every other write.
const BATCH = 200;
// How many files are read at once.
const READS = 2;
// How many parts it couldn't read a trouble names.
const NAMED = 20;
// How much, in seconds, the same recording's length may differ by once it was
// encoded again, as each codec ends on a frame of its own.  One trimmed is another.
const SAME_LENGTH = 0.5;

const VIDEO = "mp4 m4v mkv webm mov avi wmv flv mpg mpeg ts m2ts mts 3gp ogv";
const AUDIO = "mp3 m4a aac flac opus ogg oga wav aif aiff wma alac ape mka";
const kinds = new Map<string, "video" | "audio">([
  ...VIDEO.split(" ").map((e) => [`.${e}`, "video"] as const),
  ...AUDIO.split(" ").map((e) => [`.${e}`, "audio"] as const),
]);

// The subtitle files of each of a folder's videos, then of what else sounds,
// from those no video has.
const subtitlesFor = (media: ReadonlyArray<string>, subtitles: ReadonlyArray<string>) => {
  const video = (m: string) => kinds.get(path.extname(m).toLowerCase()) === "video";
  const videos = pairSubtitles(media.filter(video), subtitles);
  const taken = new Set([...videos.values()].flat().map((b) => b.file));
  const rest = subtitles.filter((s) => !taken.has(s));
  return new Map([
    ...videos,
    ...pairSubtitles(
      media.filter((m) => !video(m)),
      rest,
    ),
  ]);
};

// The endings a video shares with TypeScript's files.
const SHARED = new Set([".ts", ".mts"]);
const HEAD = 1024;
/**
 * Whether what a file starts with is text, as code is, in any encoding: it says
 * it is UTF-16, or has none of the control bytes every video starts with.
 */
export const isText = (head: Uint8Array): boolean =>
  (head[0] === 0xff && head[1] === 0xfe) ||
  (head[0] === 0xfe && head[1] === 0xff) ||
  head.every((b) => b >= 0x20 || (b >= 0x09 && b <= 0x0d));

export interface Counts {
  readonly seen: number;
  readonly new: number;
  readonly changed: number;
  readonly gone: number;
}
const NONE: Counts = { seen: 0, new: 0, changed: 0, gone: 0 };
/** What kept a sync from seeing all of its folder; what it couldn't see is never taken for gone. */
export type Trouble =
  | { readonly code: "drive_away" }
  | { readonly code: "not_there" }
  /** The folder itself couldn't be read, or something went wrong on the way; Sync tries again. */
  | { readonly code: "failed" }
  /** The first of the parts it couldn't read, or that are drives of their own, from the folder. */
  | {
      readonly code: "parts_unseen";
      readonly unread: ReadonlyArray<string>;
      readonly drives: ReadonlyArray<string>;
    };
export interface Folder {
  readonly id: string;
  /** Where it is now, or was last. */
  readonly path: string;
  readonly driveAway: boolean;
  readonly state: "idle" | "syncing" | "stopped";
  /** Whether it still goes through the folder; else it reads the files found. */
  readonly looking: boolean;
  readonly synced: number | undefined;
  readonly counts: Counts;
  readonly files: number;
  readonly toRead: number;
  /** Those whose own subtitles are still to be read, which goes on behind a sync. */
  readonly subtitlesToRead: number;
  readonly notFound: number;
  readonly unreadable: number;
  readonly trouble: Trouble | undefined;
  /** The folders in it that are courses, and those the person said are none. */
  readonly courses: ReadonlyArray<FolderCourse>;
  /** Whether it is offered to be made a course itself (folder-courses.ts, `mayBe`). */
  readonly mayBeCourse: boolean;
  /** What `act` would do something by now. */
  readonly can: ReadonlyArray<Act>;
}
/**
 * What a person does with a folder.  `sync` looks through it; after one they
 * stopped it goes through the whole of it again, but counts what that one
 * found with its own, and reads what it left.  `stopSync` ends that, and the
 * reading of subtitles behind it; what was found stays, and the next Sync goes
 * on from there.  `readAgain` tries the files that couldn't be read once more.
 * `forgetNotFound` forgets those that weren't there when last looked for.
 * `remove` takes the folder out of the Library with all that was found in it,
 * in steps behind its answer; its files stay as they are.
 */
export type Act = "sync" | "stopSync" | "forgetNotFound" | "readAgain" | "remove";
/** What a person's file couldn't be opened for. */
export type NotOpened = "missing" | "other_kind" | "unreadable";
/** A file of the person's own as it is now. */
export interface FileNow {
  /** Where it is, or was last. */
  readonly path: string;
  readonly state: "present" | "not_found" | "offline";
  readonly kind: "video" | "audio";
}
/** A found file a picture can be made of. */
export interface ShownBy {
  readonly id: string;
  readonly kind: "video" | "audio";
  readonly volume: string;
  /** In seconds, where it is known. */
  readonly length: number | null;
  /** Another once the file changed, as the last look at it found. */
  readonly version: string;
  /** Whether the last look found it there. */
  readonly found: boolean;
}
/** What a found file holds, as its record keeps it. */
export interface Holds {
  readonly arrived: Arrived;
  readonly container?: string;
  /** The subtitles inside it. */
  readonly subtitles?: ReadonlyArray<SubtitleStream>;
}
interface SubtitleStream {
  readonly index: number;
  readonly codec?: string;
  readonly language?: string;
}
/** What reading a file found; `later`: nothing can read it yet, as before FFmpeg is set up. */
export type Read =
  | {
      readonly _tag: "read";
      /** Its ending may say otherwise, as a WebM with no picture does. */
      readonly kind: "video" | "audio";
      readonly holds: Holds;
      /** The thing its tags name, by its link; absent where none does, and it is a thing by itself. */
      readonly item?: ItemKey & { readonly link: string };
      /** What its tags say of it. */
      readonly catalog: { readonly [field: string]: unknown };
    }
  | { readonly _tag: "unreadable" }
  | { readonly _tag: "later" };
/**
 * The item a link in a person's file names, as `recognize` reads links, and
 * none for a site's own front page.  `fromComment`: a comment alone names it,
 * which may be the label's or a blog's, so only a site Arroxy knows counts.
 */
export const itemOfTag = (
  recognize: (link: string) => Recognized,
  link: string,
  fromComment: boolean,
): ItemKey | undefined => {
  const r = recognize(link);
  if (r._tag !== "link" || (fromComment && r.unclaimed === true)) return undefined;
  const url = URL.parse(link);
  return url?.pathname === "/" && url.search === "" ? undefined : r.item;
};
/** A found file as its item is made from it. */
export interface ToRead {
  readonly id: string;
  readonly file: string;
  readonly kind: "video" | "audio";
}
interface FolderRow {
  readonly id: string;
  readonly volume: string;
  readonly path: string;
  readonly state: Folder["state"];
  readonly sync: number;
  readonly walked: number;
  readonly synced: number | null;
  readonly counts: string;
  readonly trouble: string | null;
  readonly leaving: 0 | 1;
}
interface Seen {
  readonly path: string;
  readonly kind: "video" | "audio";
  readonly stat: FileStat;
  /** Its subtitle files as the row holds them; absent where they couldn't all be seen. */
  readonly beside?: string;
}
interface FoundRow {
  readonly id: string;
  /** None for one opened by itself, whose path goes from its volume's mount point. */
  readonly folder: string | null;
  /** Its folder's path from there, "" for none. */
  readonly top: string;
  readonly path: string;
  readonly size: number;
  readonly mtime: number;
  readonly file_id: string | null;
  readonly beside: string;
  readonly not_found: number | null;
  readonly opened: number | null;
  readonly item_site: string | null;
  readonly item_id: string | null;
}
// The thing a found file is of, none while it wasn't read.
type Thing = ItemKey | { readonly site: null; readonly id: null };
const thingOf = (r: Pick<FoundRow, "item_site" | "item_id">): ReadonlyArray<ItemKey> =>
  r.item_site === null ? [] : [{ site: r.item_site, id: r.item_id! }];
const isThing = (t: Thing): t is ItemKey => t.site !== null;

/** Which of some records with words a file is of, by what reading it found. */
interface Compared {
  /** None where it is of another recording than each of them. */
  readonly of?: string;
  /** Its sound, where that isn't the one noted of that record. */
  readonly sound?: string;
  /** Nothing can tell yet, or its sound couldn't be read. */
  readonly unheard?: Read;
}

/** A record a file may be of.  `byId`: only its ID says so, not its path. */
interface Asked {
  readonly id: string;
  readonly byId: boolean;
}

interface TextReader {
  folder: string | undefined;
  fiber?: Fiber.Fiber<void>;
}
/** What a found file's row says of its own subtitles. */
interface TextRow {
  readonly beside: string;
  readonly holds: string | null;
}
// The subtitles whose words tell what a file says: the files beside it but
// for those that hold the foreign lines alone, one that says no language,
// which is the file's usual one, first; and the one inside it in the language
// of its sound, else its first, none that is pictures.
const subtitlesOf = (f: TextRow) => {
  const beside = parsed<ReadonlyArray<Beside>>(f.beside, []).filter((b) => b.forced !== true);
  const holds = parsed<Holds | null>(f.holds, null);
  const streams = (holds?.subtitles ?? []).filter((s) => s.codec !== "bitmap");
  const spoken = holds?.arrived?.languages ?? [];
  return {
    beside: beside.toSorted((a, b) => Number(!!a.language) - Number(!!b.language)),
    inside: streams.find((s) => s.language !== undefined && s.language === spoken[0]) ?? streams[0],
    spoken,
  };
};
const saysSomething = (f: TextRow) => {
  const { beside, inside } = subtitlesOf(f);
  return beside.length > 0 || inside !== undefined;
};

const devOf = (id: string) => id.slice(0, id.indexOf(":"));
/** A file ID's steady part; none where the drive gives none, which every file there would share. */
const steadyOf = (id: string) => {
  const ino = inoOf(id);
  return ino === "0" ? null : ino;
};
/** A record whose file has the path `to` now, and the record that path has. */
interface Move<R> {
  readonly r: R;
  readonly to: string;
  readonly over: R | undefined;
}
// Which of `moves` are made, and the records whose place they take, `displaced`,
// whose own files lie elsewhere or nowhere.  One of the `wordy` gives way only to
// another of them, or where its own file is to be recorded `later`: else it stays,
// as where a smaller copy took the original's name, and what lies there is compared
// with it.
const movesMade = <R extends Told & { readonly id: string }>(
  moves: ReadonlyArray<Move<R>>,
  wordy: ReadonlySet<string>,
  later: (r: Told) => boolean = () => false,
) => {
  const goes = new Set(moves.map((m) => m.r.id));
  const made = moves.filter(
    ({ r, over }) =>
      over === undefined ||
      goes.has(over.id) ||
      later(over) ||
      wordy.has(r.id) ||
      !wordy.has(over.id),
  );
  const going = new Set(made.map((m) => m.r.id));
  const displaced = made.flatMap(({ over }) =>
    over === undefined || going.has(over.id) ? [] : [over],
  );
  return { made, going, displaced };
};
/** What tells a file on its drive, whatever its path. */
type Told = Pick<FoundRow, "file_id" | "size" | "mtime">;
/** Whether it is another file that lies at a record's path now: never one that changed nothing else, as some drives give a file a new ID each time they are mounted. */
const isAnother = (r: Told, at: FileStat) => {
  const steady = steadyOf(at.id);
  return (
    r.file_id !== null &&
    steady !== null &&
    r.file_id !== steady &&
    (r.size !== at.size || r.mtime !== at.mtime)
  );
};
const isSame = (r: Pick<Told, "size" | "mtime">, at: Pick<Told, "size" | "mtime">) =>
  r.size === at.size && r.mtime === at.mtime;
const isIts = (r: Told, at: FileStat) =>
  r.file_id !== null && r.file_id === steadyOf(at.id) && isSame(r, at);
/** Whether a record gave up its path (`free`), and so has no file. */
const gaveUp = (r: { readonly path: string }) => r.path.startsWith("//");
/** One file by all that tells it, as a key. */
const toldAs = (r: Told) => JSON.stringify([r.file_id, r.size, r.mtime]);
/** Whether two recordings are one by their lengths, in seconds; never where one is unknown. */
const isAsLong = (a: number | null | undefined, b: number | null | undefined) =>
  a != null && b != null && Math.abs(a - b) < SAME_LENGTH;
// A record's path in its folder at `top`, as one from the drive's mount point; one
// that gave its path up (`free`) has none there either.
const joined = (top: string, p: string) => {
  const mark = /^\/\/[^/]+\//.exec(p)?.[0] ?? "";
  return mark + path.join(top, p.slice(mark.length));
};
const parsed = <A>(text: string | null, none: A): A => {
  try {
    return text === null ? none : (JSON.parse(text) as A);
  } catch {
    return none; // Damaged on a failing drive.
  }
};

export const makeOwnFolders = (o: {
  readonly sql: SqlClient.SqlClient;
  readonly host: Pick<
    Host,
    "files" | "folderAt" | "volumeOf" | "at" | "barred" | "ownPaths" | "freshMounts"
  >;
  readonly platform: NodeJS.Platform;
  /** Reads one file, which only a sync asks for. */
  readonly read: (file: ToRead) => Effect.Effect<Read>;
  /** Reads what one file's own subtitles say (`Media.ownText`). */
  readonly readText: Media["ownText"];
  /**
   * A checksum of a file's sound, whatever its tags, or a word of its own for a
   * file read whole that has none.  Undefined only while nothing can read files,
   * as `later`: a sync waits for the answer.  Fails where the file couldn't be
   * read through, with `Offline` once its drive is away.
   */
  readonly soundOf?: (file: string) => Effect.Effect<string | undefined, unknown>;
  readonly library: Pick<
    Library,
    "foundMoved" | "foundSays" | "foundOther" | "foundLeaving" | "foundHolds" | "forgets"
  >;
  /** Whether the person's folders are looked in; else files opened by themselves alone. */
  readonly folders?: boolean;
  /** Which of its folders are courses; none for a test of the files alone. */
  readonly courses?: FolderCourses;
  /** Files were forgotten: what was kept of them elsewhere goes too. */
  readonly forgot?: Effect.Effect<void>;
  /** Tells clients that the folder's record changed, once for each step. */
  readonly told: (folder: string) => Effect.Effect<void>;
  /** Tells them that other documents lie beside these things now. */
  readonly besideMoved: (items: ReadonlyArray<ItemKey>) => Effect.Effect<void>;
}) =>
  Effect.gen(function* () {
    const { sql, host } = o;
    const scope = yield* Scope.Scope;
    const forgot = o.forgot ?? Effect.void;
    const besides = makeBesideFiles(sql);
    const looking = Semaphore.makeUnsafe(LOOKS);
    const going = new Map<string, Fiber.Fiber<void>>();
    // One press at a time, so two never start one folder's sync twice.
    const presses = Semaphore.makeUnsafe(1);

    const rowOf = (id: string) =>
      Effect.map(
        sql<FolderRow>`SELECT * FROM library_folders WHERE id = ${id}`,
        (r): FolderRow | undefined => r[0],
      );
    const listing = (dir: string) =>
      host.files.entries(dir, LISTING).pipe(looking.withPermits(1), Effect.result);
    const looked = (file: string) =>
      host.files.stat(file).pipe(looking.withPermits(1), Effect.result);

    // Whether a file named as a video is code; undefined for one that is gone.
    const isCode = (file: string) =>
      !SHARED.has(path.extname(file).toLowerCase())
        ? Effect.succeed(false)
        : Effect.map(host.files.read(file, HEAD).pipe(looking.withPermits(1)), (head) =>
            head === undefined ? undefined : isText(head),
          );

    // One records files at a time, a sync's batch or an opened file, so none
    // gets two records.
    const recording = Semaphore.makeUnsafe(1);

    // Of these found files, those that have `words`: texts made here, or chats; and
    // those their own file is to be told of wherever it goes, `sought`: these, those a
    // person opened, and those a text is being made of.
    const holds = (rs: ReadonlyArray<{ readonly id: string; readonly opened: number | null }>) =>
      Effect.map(
        rs.length === 0
          ? Effect.succeed({ words: new Set<string>(), work: new Set<string>() })
          : o.library.foundHolds(rs.map((r) => r.id)),
        ({ words, work }) => ({
          words,
          sought: new Set(
            rs.flatMap((r) =>
              words.has(r.id) || work.has(r.id) || r.opened !== null ? [r.id] : [],
            ),
          ) as ReadonlySet<string>,
        }),
      );
    const withWords = (ids: ReadonlyArray<string>) =>
      Effect.map(holds(ids.map((id) => ({ id, opened: null }))), (h) => h.words);
    // Has these records give up their paths, not found from now on, in the caller's
    // transaction: one whose file has another path is given that in it, or later.
    // The rest stay by where they were (library.ts, `lastPath`), at a path no file
    // has, and by what their files were.
    const free = (ids: ReadonlyArray<string>) =>
      Effect.flatMap(
        now,
        (at) => sql`UPDATE library_found SET path = '//' || id || '/' || path,
            not_found = coalesce(not_found, ${at})
          WHERE id IN (SELECT value FROM json_each(${JSON.stringify(ids)}))
            AND path NOT GLOB '//*'`,
      );

    // Records `all`, files the sync `f.sync` saw, and answers what of it was new
    // or changed.  Those at a path whose record is of another file go to `aside`
    // instead: whether that one lies elsewhere now is known once the whole folder
    // was seen, and then they are recorded, with no `aside`.  `later`: the files
    // (`toldAs`) still to be recorded so, whose records wait for them.
    const record = (
      f: FolderRow,
      all: ReadonlyArray<Seen>,
      counts: Counts,
      aside?: Array<Seen>,
      later: ReadonlySet<string> = new Set(),
    ) =>
      recording.withPermits(1)(
        Effect.gen(function* () {
          const at = yield* now;
          const within = JSON.stringify(all.map((s) => path.join(f.path, s.path)));
          const paths = JSON.stringify(all.map((s) => s.path));
          const had = new Map(
            (yield* sql<FoundRow>`SELECT id, folder, ${f.path} AS top, path, size, mtime, file_id,
              beside, not_found, opened, item_site, item_id
            FROM library_found WHERE folder = ${f.id}
              AND path IN (SELECT value FROM json_each(${paths}))`).map((r) => [r.path, r]),
          );
          // One opened by itself before is this folder's from now on.
          const opened = new Map(
            (yield* sql<FoundRow>`SELECT id, folder, '' AS top, path, size, mtime, file_id,
              beside, not_found, opened, item_site, item_id
            FROM library_found WHERE folder IS NULL AND volume = ${f.volume}
              AND path IN (SELECT value FROM json_each(${within}))`).map((r) => [r.path, r]),
          );
          for (const s of all) {
            const r = opened.get(path.join(f.path, s.path));
            if (r !== undefined && !had.has(s.path)) had.set(s.path, r);
          }
          const others = new Set(
            all.filter((s) => had.has(s.path) && isAnother(had.get(s.path)!, s.stat)),
          );
          aside?.push(...others);
          const batch = aside === undefined ? all : all.filter((s) => !others.has(s));
          const mount = (yield* host.at(f.volume, "", at, false)).path;
          // Arroxy's own downloads that lie there, or are on their way there,
          // stay its results alone.
          const own = new Set(
            (yield* sql<{ readonly path: string }>`
            SELECT f.path FROM library_files f JOIN library_results r ON r.id = f.result
              WHERE f.volume = ${f.volume} AND r.deleted IS NULL
                AND f.path IN (SELECT value FROM json_each(${within}))
            UNION SELECT dest FROM library_making_files
              WHERE volume = ${f.volume} AND dest IN (SELECT value FROM json_each(${within}))`).map(
              (r) => r.path,
            ),
          );
          // One at a new path, or at another's, may be one renamed: the same file,
          // which its old path holds no more, since two names of one file share its
          // ID, or only by the new one but for its case, which a case-blind drive
          // answers for.
          const moves: Array<Move<FoundRow>> = [];
          const taken = new Set<string>();
          for (const s of batch) {
            const steady = steadyOf(s.stat.id);
            if (had.has(s.path) && !others.has(s)) continue;
            if (steady === null || own.has(path.join(f.path, s.path))) continue;
            // From another folder of theirs on this drive too.
            const same = yield* sql<FoundRow>`SELECT id, folder,
              coalesce((SELECT d.path FROM library_folders d WHERE d.id = folder), '') AS top,
              path, size, mtime, file_id, beside, not_found, opened, item_site, item_id
            FROM library_found WHERE ((folder IN (SELECT id FROM library_folders
                  WHERE volume = ${f.volume} AND leaving = 0) AND file_id = ${steady})
                OR (folder IS NULL AND volume = ${f.volume} AND file_id = ${steady}))
              AND size = ${s.stat.size} AND mtime = ${s.stat.mtime}`;
            for (const r of same) {
              if (taken.has(r.id)) continue;
              const there = yield* looked(path.join(mount, r.top, r.path));
              const was = clashKey(path.join(r.top, r.path));
              if (
                there._tag === "Success" &&
                there.success !== undefined &&
                steadyOf(there.success.id) === steady &&
                was !== clashKey(path.join(f.path, s.path))
              )
                continue;
              moves.push({ r, to: s.path, over: had.get(s.path) });
              taken.add(r.id);
              break;
            }
          }
          const next = { ...counts };
          const from = new Set<string>(); // the other folders some were moved from
          yield* sql.withTransaction(
            Effect.gen(function* () {
              // Told here, since a text may have come until now.
              const { words: wordy, sought } = yield* holds([
                ...moves.flatMap(({ r, over }) => (over ? [r, over] : [r])),
                ...batch.flatMap((s) => {
                  const r = had.get(s.path);
                  return r !== undefined &&
                    (!isSame(r, s.stat) || own.has(path.join(f.path, s.path)))
                    ? [r]
                    : [];
                }),
              ]);
              const waits = (r: Told) => later.has(toldAs(r));
              const { made, going, displaced } = movesMade(moves, wordy, waits);
              const renamed = new Map(made.map((m) => [m.to, m.r]));
              const left: Array<string> = [];
              const lost = [...displaced];
              const seen: Array<string> = [];
              const moved: Array<ItemKey> = [];
              const writes: Array<Effect.Effect<unknown, unknown>> = [];
              const contents: Array<string> = []; // those of another content now
              for (const s of batch) {
                let mine = had.get(s.path);
                if (mine !== undefined && going.has(mine.id)) mine = undefined;
                const mover = renamed.get(s.path);
                // Its own file is elsewhere, and recorded later.
                if (mine !== undefined && mover === undefined && others.has(s) && waits(mine)) {
                  lost.push(mine);
                  mine = undefined;
                }
                const r = mover ?? mine;
                const same = r !== undefined && isSame(r, s.stat);
                if (own.has(path.join(f.path, s.path))) {
                  if (r === undefined) continue;
                  if (!wordy.has(r.id)) left.push(r.id);
                  else if (same) seen.push(r.id);
                  else lost.push(r);
                  continue;
                }
                next.seen++;
                if (r === undefined) {
                  next.new++;
                  writes.push(sql`INSERT INTO library_found
                  (id, folder, path, size, mtime, file_id, kind, beside, since, seen_in)
                  VALUES (${randomId("f")}, ${f.id}, ${s.path}, ${s.stat.size}, ${s.stat.mtime},
                    ${steadyOf(s.stat.id)}, ${s.kind}, ${s.beside ?? "[]"}, ${at}, ${f.sync})`);
                  continue;
                }
                // Another content of one with words, or another file where that of one
                // sought for lay: known by its own file until this one is read, which
                // tells whose it is.
                const asIs = !same && (wordy.has(r.id) || (others.has(s) && sought.has(r.id)));
                if (!same && !asIs) contents.push(r.id);
                const is = asIs
                  ? r
                  : {
                      size: s.stat.size,
                      mtime: s.stat.mtime,
                      file_id: steadyOf(s.stat.id),
                      beside: s.beside ?? r.beside,
                    };
                // One that is a thing by itself goes by its name.
                const read =
                  same &&
                  (r.item_site !== OWN_SITE || path.basename(r.path) === path.basename(s.path));
                const here = r.folder === f.id && r.path === s.path;
                if (same && r.beside === is.beside && here && r.not_found === null) {
                  seen.push(r.id);
                  continue;
                }
                if (!(same && r.beside === is.beside)) next.changed++;
                moved.push(...thingOf(r));
                if (r.folder !== null && r.folder !== f.id) from.add(r.folder);
                writes.push(sql`UPDATE library_found SET folder = ${f.id}, volume = NULL,
                  path = ${s.path}, size = ${is.size}, mtime = ${is.mtime},
                  file_id = ${is.file_id},
                  kind = CASE WHEN ${same || asIs ? 1 : 0} = 1 THEN kind ELSE ${s.kind} END,
                  beside = ${is.beside}, seen_in = ${f.sync}, not_found = NULL,
                  inspect = CASE WHEN ${read ? 1 : 0} = 1
                    AND (inspect <> 'failed' OR ${here ? 1 : 0} = 1) THEN inspect ELSE 'due' END,
                  text = CASE WHEN ${asIs || (same && r.beside === is.beside) ? 1 : 0} = 1
                    THEN text ELSE 'due' END
                WHERE id = ${r.id}`);
              }
              next.gone += lost.filter((r) => r.not_found === null && !waits(r)).length;
              moved.push(...lost.flatMap(thingOf));
              yield* sql`UPDATE library_found SET seen_in = ${f.sync}
              WHERE id IN (SELECT value FROM json_each(${JSON.stringify(seen)}))`;
              yield* free([...going, ...lost.map((r) => r.id)]);
              yield* Effect.forEach(writes, (w) => w, { discard: true });
              yield* changedContent(contents);
              yield* drop(left, sql`f.folder = ${f.id}`);
              if (moved.length > 0) yield* o.library.foundMoved(moved);
              yield* sql`UPDATE library_folders SET counts = ${JSON.stringify(next)}
              WHERE id = ${f.id}`;
            }),
          );
          // The folder one was moved from has a file less.
          for (const id of from) yield* o.told(id);
          yield* o.told(f.id);
          return next;
        }),
      );
    // Has the work on the texts of those `drop` would forget end.
    const leaving = (ids: ReadonlyArray<string>) =>
      Effect.flatMap(
        sql<{ readonly id: string }>`SELECT id FROM library_found WHERE opened IS NULL
          AND id IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`,
        (gone) => o.library.foundLeaving(gone.map((g) => g.id)),
      );
    // Takes those of these found files, `f`, that are `still` as they were picked
    // out of their folder: one a person opened stays, in none; the rest are
    // forgotten, and their things what they held of them.
    const drop = (ids: ReadonlyArray<string>, still: Statement.Fragment) =>
      Effect.gen(function* () {
        if (ids.length === 0) return;
        const those = JSON.stringify(ids);
        const stay = yield* sql<
          Thing & {
            readonly found: string;
            readonly path: string;
            readonly beside: string;
            readonly volume: string;
            readonly top: string;
          }
        >`SELECT f.id AS found, f.item_site AS site, f.item_id AS id, f.path, f.beside, d.volume,
            d.path AS top
          FROM library_found f JOIN library_folders d ON d.id = f.folder
          WHERE f.opened IS NOT NULL AND ${still}
            AND f.id IN (SELECT value FROM json_each(${those}))`;
        for (const s of stay) {
          const beside = parsed<ReadonlyArray<Beside>>(s.beside, []).map((b) => ({
            ...b,
            file: path.join(s.top, b.file),
          }));
          yield* sql`UPDATE OR IGNORE library_found SET folder = NULL, volume = ${s.volume},
            path = ${joined(s.top, s.path)}, beside = ${JSON.stringify(beside)}
            WHERE id = ${s.found}`;
        }
        const gone = yield* sql<Thing>`DELETE FROM library_found AS f
          WHERE ${still} AND f.id IN (SELECT value FROM json_each(${those}))
          RETURNING item_site AS site, item_id AS id`;
        yield* o.library.foundMoved(
          [...stay, ...gone].filter(isThing).map(({ site, id }) => ({ site, id })),
        );
      });
    // Whose recording the file at `file` is, which reading found to last `lasts`, of
    // these records with words: the one whose sound it has or, as where it was encoded
    // again, the first as long.  One that has only the file's ID is as long only where
    // no sound was noted of it: a drive may give the ID of a file that is gone to
    // another, and no file encoded again keeps its own.
    const compared = (
      records: ReadonlyArray<Asked>,
      file: string,
      lasts: number | undefined,
    ): Effect.Effect<Compared, unknown> =>
      Effect.gen(function* () {
        const known = new Map(
          (yield* sql<{
            readonly id: string;
            readonly sound: string | null;
            readonly lasts: number | null;
          }>`SELECT id, sound, holds ->> '$.arrived.duration' AS lasts FROM library_found
            WHERE id IN (SELECT value FROM json_each(${JSON.stringify(records.map((x) => x.id))}))`).map(
            (k) => [k.id, k],
          ),
        );
        const those = records.flatMap((x) => {
          const k = known.get(x.id);
          return k === undefined ? [] : [{ ...x, ...k }];
        });
        let sound: string | undefined;
        let unheard: Read | undefined;
        if (o.soundOf !== undefined && those.some((k) => k.sound !== null)) {
          const heard = yield* Effect.result(o.soundOf(file));
          if (heard._tag === "Failure") {
            if (isOffline(heard.failure)) return yield* Effect.fail(heard.failure);
            unheard = { _tag: "unreadable" };
          } else if (heard.success === undefined) return { unheard: { _tag: "later" } };
          else sound = heard.success;
          const its = those.find((k) => k.sound !== null && k.sound === sound);
          if (its !== undefined) return { of: its.id };
        }
        const its = those.find((k) => isAsLong(k.lasts, lasts) && !(k.byId && k.sound !== null));
        if (its !== undefined) return { of: its.id, ...(sound === undefined ? {} : { sound }) };
        return unheard === undefined ? {} : { unheard };
      });
    // Of these records without words, whose content is another now: what was noted of
    // them by their recording goes with that, where its length can't tell it (`keepRead`).
    const changedContent = (ids: ReadonlyArray<string>) =>
      Effect.gen(function* () {
        if (ids.length === 0) return;
        const those = yield* sql<{ readonly id: string }>`SELECT id FROM library_found
          WHERE id IN (SELECT value FROM json_each(${JSON.stringify(ids)}))
            AND item_site IS NOT NULL AND holds ->> '$.arrived.duration' IS NULL`;
        for (const { id } of those) yield* o.library.foundOther(id);
      });
    // Keeps what reading these files found, in the caller's transaction.
    const keepRead = (
      read: ReadonlyArray<{
        readonly id: string;
        readonly name: string;
        readonly r: Read;
        /** The folder and path it was looked for at and is no longer. */
        readonly went?: { readonly folder: string; readonly path: string } | undefined;
      }>,
    ) =>
      Effect.gen(function* () {
        const left: Array<ItemKey> = [];
        const came: Array<FoundThing> = [];
        const wordy = yield* withWords(read.map((x) => x.id));
        for (const { id, name, r, went } of read) {
          const [was] = yield* sql<Thing & { readonly lasts: number | null }>`
            SELECT item_site AS site, item_id AS id, holds ->> '$.arrived.duration' AS lasts
            FROM library_found WHERE id = ${id}`;
          if (was !== undefined && isThing(was)) left.push({ site: was.site, id: was.id });
          if (went !== undefined) {
            yield* sql`UPDATE library_found SET not_found = ${yield* now}
              WHERE id = ${id} AND folder = ${went.folder} AND path = ${went.path}`;
            continue;
          }
          const known = was !== undefined && isThing(was);
          const said = r._tag === "read" ? r : undefined;
          // What was noted of it by its recording goes with that; one with words was
          // compared with it (`compared`), and one of unknown length told as it changed
          // (`changedContent`).
          if (
            known &&
            said !== undefined &&
            was.lasts !== null &&
            !isAsLong(was.lasts, said.holds.arrived.duration)
          )
            if (!wordy.has(id)) yield* o.library.foundOther(id);
          // Also one that can't be read is a thing by itself, by its name.
          const item: ItemKey = said?.item ?? { site: OWN_SITE, id };
          const inspect = { read: "done", unreadable: "failed", later: "due" }[r._tag];
          // One nothing can read yet stays as it was, and so does one with words that
          // can't be read, such as one still being written: its length tells its
          // recording once it can.  A new one goes by its name.
          if (known && (r._tag === "later" || (r._tag === "unreadable" && wordy.has(id)))) {
            yield* sql`UPDATE library_found SET inspect = ${inspect} WHERE id = ${id}`;
            continue;
          }
          came.push({
            item,
            link: said?.item?.link ?? "",
            catalog: { title: name, ...said?.catalog },
          });
          const holds = said === undefined ? null : JSON.stringify(said.holds);
          yield* sql`UPDATE library_found SET item_site = ${item.site}, item_id = ${item.id},
              kind = coalesce(${said?.kind ?? null}, kind), holds = ${holds},
              inspect = ${inspect} WHERE id = ${id}`;
          const [f] = yield* sql<TextRow>`SELECT beside, holds FROM library_found
            WHERE id = ${id} AND text = 'due'`;
          // With no subtitles of its own there is nothing to wait for.
          if (r._tag === "later" || f === undefined || saysSomething(f)) continue;
          yield* o.library.foundSays(id, []);
          yield* sql`UPDATE library_found SET text = 'done' WHERE id = ${id}`;
        }
        yield* o.library.foundMoved(left, came);
      });

    // Goes through the folder once, and answers what it couldn't see; fails
    // when its drive leaves or gives no answer.
    const walk = (id: string, top: string) =>
      Effect.gen(function* () {
        const looks = yield* looked(top);
        if (looks._tag === "Failure")
          return isOffline(looks.failure)
            ? yield* Effect.fail(looks.failure)
            : ({ code: "failed" } as const);
        const root = looks.success;
        if (root?.dir !== true) return { code: "not_there" } as const;
        // Each walk has a number of its own, one that starts again too: what
        // went since the last, which didn't end, is gone all the same.
        const [f] = yield* sql<FolderRow>`UPDATE library_folders
          SET sync = sync + 1, counts = json_set(counts, '$.seen', 0) WHERE id = ${id} RETURNING *`;
        if (f === undefined) return undefined;
        const home = yield* host.folderAt("~");
        const arroxys = new Set(yield* host.ownPaths);
        const dev = devOf(root.id);
        const unread: Array<string> = [];
        const drives: Array<string> = [];
        const from = (at: string) => path.relative(top, at);
        let counts: Counts = { ...NONE, ...parsed<Partial<Counts>>(f.counts, {}) };
        let batch: Array<Seen> = [];
        const aside: Array<Seen> = [];
        let documents: Array<Document> = [];
        let kept = 0; // how many of them
        let leftOut = 0; // and how many more there are than one folder keeps
        const keepDocuments = Effect.suspend(() => {
          const some = documents;
          documents = [];
          return sql.withTransaction(besides.note(f.id, f.sync, some));
        });
        // `into`: what couldn't be read, as nothing said it is gone.
        const orUnread = <A>(
          at: string,
          r:
            | { readonly _tag: "Success"; readonly success: A }
            | { readonly _tag: "Failure"; readonly failure: unknown },
        ): Effect.Effect<A | undefined, unknown> => {
          if (r._tag === "Success") return Effect.succeed(r.success);
          if (isOffline(r.failure)) return Effect.fail(r.failure);
          unread.push(from(at));
          return Effect.succeed(undefined);
        };
        const dirs = [top];
        for (let dir = dirs.pop(); dir !== undefined; dir = dirs.pop()) {
          yield* Effect.yieldNow;
          const names = yield* orUnread(dir, yield* listing(dir));
          if (names === undefined) {
            if (dir === top) return { code: "failed" } as const;
            continue;
          }
          const named: Array<string> = [];
          const subtitles: Array<string> = [];
          let subtitlesSeen = true; // but for a folder of them that couldn't be read
          for (const e of names) {
            const at = path.join(dir, e.name);
            if (e.dir) {
              if (passedOver(dir, e.name, home) || arroxys.has(at)) continue;
              const st = yield* orUnread(at, yield* looked(at));
              if (st === undefined) {
                if (holdsSubtitles(e.name)) subtitlesSeen = false;
                continue;
              }
              if (devOf(st.id) !== dev) {
                drives.push(from(at));
                continue;
              }
              dirs.push(at);
              if (!holdsSubtitles(e.name)) continue;
              const inIt = yield* orUnread(at, yield* listing(at));
              if (inIt === undefined) subtitlesSeen = false;
              for (const s of inIt ?? [])
                if (s.file && !s.name.startsWith(".") && isSubtitle(s.name))
                  subtitles.push(path.join(e.name, s.name));
            } else if (e.file && !e.name.startsWith(".")) {
              if (kinds.has(path.extname(e.name).toLowerCase())) named.push(e.name);
              else if (isSubtitle(e.name)) subtitles.push(e.name);
              else if (!isDocument(e.name)) continue;
              else if (kept >= MOST_KEPT) leftOut++;
              else {
                const at = path.join(dir, e.name);
                const stat = yield* orUnread(at, yield* looked(at));
                if (stat?.file !== true) continue;
                kept++;
                documents.push({ path: from(at), size: stat.size, mtime: stat.mtime });
                if (documents.length >= BATCH) yield* keepDocuments;
              }
            }
          }
          // Code is none of it, before subtitles are shared out among the rest.
          const media: Array<string> = [];
          for (const name of named) {
            const code = yield* orUnread(
              path.join(dir, name),
              yield* Effect.result(isCode(path.join(dir, name))),
            );
            if (code === false) media.push(name);
          }
          const pairs = subtitlesFor(media, subtitles);
          const lookAt = (name: string) =>
            Effect.gen(function* () {
              const at = path.join(dir, name);
              const stat = yield* orUnread(at, yield* looked(at));
              // No path names one whose name isn't text; any other just went.
              if (stat === undefined && name.includes("\uFFFD")) unread.push(from(at));
              if (stat?.file !== true) return undefined;

              const beside: Array<object> = [];
              let seen = subtitlesSeen;
              for (const b of pairs.get(name) ?? ([] as ReadonlyArray<Beside>)) {
                const look = yield* looked(path.join(dir, b.file));
                if (look._tag === "Failure") seen = false;
                const s = yield* orUnread(path.join(dir, b.file), look);
                if (s?.file === true)
                  beside.push({
                    ...b,
                    file: from(path.join(dir, b.file)),
                    size: s.size,
                    mtime: s.mtime,
                  });
              }
              return {
                path: from(at),
                kind: kinds.get(path.extname(name).toLowerCase())!,
                stat,
                ...(seen ? { beside: JSON.stringify(beside) } : {}),
              } satisfies Seen;
            });
          for (let i = 0; i < media.length; i += BATCH) {
            const some = yield* Effect.forEach(media.slice(i, i + BATCH), lookAt, {
              concurrency: LOOKS,
            });
            batch.push(...some.filter((s) => s !== undefined));
            if (batch.length < BATCH) continue;
            counts = yield* record(f, batch, counts, aside);
            batch = [];
          }
        }
        if (batch.length > 0) counts = yield* record(f, batch, counts, aside);
        const later = new Set(
          aside.map(({ stat }) => toldAs({ ...stat, file_id: steadyOf(stat.id) })),
        );
        for (let i = 0; i < aside.length; i += BATCH) {
          yield* Effect.yieldNow;
          counts = yield* record(f, aside.slice(i, i + BATCH), counts, undefined, later);
        }
        yield* keepDocuments;
        yield* besides.forget(f.id, f.sync, [...unread, ...drives]);
        if (leftOut > 0)
          yield* Effect.logWarning(
            `A person's folder holds ${kept + leftOut} documents; ${leftOut} of them are left out`,
          );
        const unseen = JSON.stringify([...unread, ...drives]);
        const at = yield* now;
        const trouble: Trouble | undefined =
          unread.length + drives.length === 0
            ? undefined
            : {
                code: "parts_unseen",
                unread: unread.slice(0, NAMED),
                drives: drives.slice(0, NAMED),
              };
        for (let more = true; more;) {
          yield* Effect.yieldNow;
          more = yield* sql.withTransaction(
            Effect.gen(function* () {
              const gone = yield* sql<Thing>`UPDATE library_found SET not_found = ${at}
                WHERE id IN (SELECT id FROM library_found f
                  WHERE folder = ${f.id} AND seen_in <> ${f.sync} AND not_found IS NULL
                    AND NOT EXISTS (SELECT 1 FROM json_each(${unseen}) u WHERE f.path = u.value
                      OR substr(f.path, 1, length(u.value) + 1) = u.value || ${path.sep})
                  LIMIT ${BATCH})
                RETURNING item_site AS site, item_id AS id`;
              counts = { ...counts, gone: counts.gone + gone.length };
              const last = gone.length < BATCH;
              yield* sql`UPDATE library_folders SET counts = ${JSON.stringify(counts)},
                  walked = CASE WHEN ${last ? 1 : 0} = 1 THEN sync ELSE walked END,
                  synced = CASE WHEN ${last ? 1 : 0} = 1 THEN ${at} ELSE synced END
                WHERE id = ${f.id}`;
              yield* o.library.foundMoved(gone.filter(isThing));
              return !last;
            }),
          );
          yield* o.told(f.id);
        }
        yield* sweep(f.id);
        yield* recheck(f);
        return trouble;
      });

    // Has those files of a folder read again that may be of a record with words that
    // is not found, having its ID and being as long, which an earlier sync couldn't
    // tell: `settle` then decides, as of any new file.  Lengths alone are asked here,
    // so that a file another recording was written into isn't read at every sync.
    const recheck = (f: FolderRow) =>
      Effect.gen(function* () {
        const pairs = yield* sql<{ readonly id: string; readonly lost: string }>`
          SELECT n.id, r.id AS lost FROM library_found r
            CROSS JOIN library_found n ON n.folder = ${f.id} AND n.file_id = r.file_id
          WHERE r.not_found IS NOT NULL AND r.file_id IS NOT NULL
            AND coalesce(r.volume, (SELECT d.volume FROM library_folders d
              WHERE d.id = r.folder AND d.leaving = 0)) = ${f.volume}
            AND n.not_found IS NULL AND n.inspect = 'done'
            AND abs((n.holds ->> '$.arrived.duration') - (r.holds ->> '$.arrived.duration'))
              < ${SAME_LENGTH}`;
        const words = yield* withWords([...new Set(pairs.flatMap((p) => [p.id, p.lost]))]);
        const again = pairs.flatMap((p) => (words.has(p.lost) && !words.has(p.id) ? [p.id] : []));
        if (again.length > 0)
          yield* sql`UPDATE library_found SET inspect = 'due'
            WHERE id IN (SELECT value FROM json_each(${JSON.stringify(again)}))`;
      });

    // Forgets those of a folder that gave up their path and have no words, nor get
    // some now: nothing of theirs is missed, and the file that was there shows already.
    // One a person opened stays under Your files.
    const sweep = (folder: string) =>
      Effect.gen(function* () {
        const freed = yield* sql<{ readonly id: string }>`SELECT id FROM library_found
          WHERE folder = ${folder} AND path GLOB '//*' AND opened IS NULL`;
        yield* letGo(
          folder,
          freed.map((r) => r.id),
        );
      });
    // The same of these of them alone.
    const letGo = (folder: string, freed: ReadonlyArray<string>) =>
      Effect.gen(function* () {
        const without = (ids: ReadonlyArray<string>) =>
          Effect.map(holds(ids.map((id) => ({ id, opened: null }))), ({ sought }) =>
            ids.filter((id) => !sought.has(id)),
          );
        for (let i = 0; i < freed.length; i += BATCH) {
          const none = yield* without(freed.slice(i, i + BATCH));
          yield* leaving(none);
          yield* sql.withTransaction(
            Effect.flatMap(without(none), (ids) =>
              drop(ids, sql`f.folder = ${folder} AND f.opened IS NULL AND f.path GLOB '//*'`),
            ),
          );
          yield* Effect.yieldNow;
        }
      });

    // Reads the files a sync found new or changed, until none is left or
    // nothing can read them yet; answers whether it got to the end.
    const readAll = (f: FolderRow, top: string, began: Micros) =>
      Effect.gen(function* () {
        const sync: Syncing = { pairs: new Map(), began };
        let lost: Effect.Success<ReturnType<typeof lostAt>> | undefined;
        for (;;) {
          const due = yield* sql<{
            readonly id: string;
            readonly path: string;
            readonly kind: ToRead["kind"];
            readonly size: number;
            readonly mtime: number;
            readonly file_id: string | null;
            readonly item_site: string | null;
          }>`SELECT id, path, kind, size, mtime, file_id, item_site FROM library_found
            WHERE folder = ${f.id} AND inspect = 'due' AND not_found IS NULL LIMIT ${8 * READS}`;
          if (due.length === 0) return true;
          // By what lies there now: a record may be known by another file still.
          const stats = yield* Effect.forEach(due, (d) => looked(path.join(top, d.path)), {
            concurrency: LOOKS,
          });
          lost ??= yield* lostAt(f.volume);
          const mayBe = yield* mayBeOf(
            f.volume,
            due.map((d) => path.join(f.path, d.path)),
            [
              ...due.map((d) => d.file_id),
              ...stats.map((x) =>
                x._tag === "Success" && x.success ? steadyOf(x.success.id) : null,
              ),
            ],
            lost,
          );
          const read = yield* Effect.forEach(
            due,
            (d, n) =>
              Effect.gen(function* () {
                const file = path.join(top, d.path);
                const at = { file, volume: f.volume, within: path.join(f.path, d.path) };
                const before = stats[n]!;
                const stat = before._tag === "Success" ? before.success : undefined;
                const others =
                  stat !== undefined &&
                  mayBe.some((r) => r.id !== d.id && mayBeIts(r, at.within, steadyOf(stat.id)));
                const kind = kinds.get(path.extname(d.path).toLowerCase()) ?? d.kind;
                let later = false;
                // It may be of a record with words: another content than its own, which has
                // some or changed since the walk, or one that has no file.
                if (stat?.file === true && (!isSame(d, stat) || others)) {
                  const [had] = yield* placedWhere(sql`f.id = ${d.id}`);
                  // Followed elsewhere meanwhile, or forgotten.
                  if (had?.folder !== f.id || had.path !== at.within) return {};
                  const did = yield* settle(had, at, kind, stat, mayBe, { into: f, sync });
                  if (did._tag !== "kept") return {};
                  if (did.id !== d.id) return { gaveWay: { ...did, id: d.id } };
                  if (!did.later) return {};
                  later = true;
                }
                const r: Read = later
                  ? { _tag: "later" }
                  : yield* o.read({ id: d.id, kind: d.kind, file });
                // Nothing reads one whose drive left, nor one that went.
                const st = r._tag === "read" ? undefined : yield* looked(file);
                if (st?._tag === "Failure" && isOffline(st.failure))
                  return yield* Effect.fail(st.failure);
                const went =
                  st?._tag === "Success" && st.success === undefined
                    ? { folder: f.id, path: d.path }
                    : undefined;
                const name = path.basename(d.path, path.extname(d.path));
                return { done: { id: d.id, name, r, went } };
              }),
            { concurrency: READS },
          );
          const all = read.flatMap(({ done }) => done ?? []);
          const done = all.filter(({ r, went }) => went !== undefined || r._tag !== "later");
          yield* sql.withTransaction(keepRead(done));
          const gaveWay = read.flatMap(({ gaveWay: x }) => x ?? []);
          yield* letGo(
            f.id,
            gaveWay.flatMap((x) => (x.lost ? [] : [x.id])),
          );
          const sum = (of: (x: (typeof gaveWay)[number]) => number) =>
            gaveWay.reduce((n, x) => n + of(x), 0);
          const more = { new: sum((x) => x.counts.new), gone: sum((x) => x.counts.gone) };
          const row = more.new === 0 && more.gone === 0 ? undefined : yield* rowOf(f.id);
          if (row !== undefined) {
            const was: Counts = { ...NONE, ...parsed<Partial<Counts>>(row.counts, {}) };
            yield* sql`UPDATE library_folders SET counts = ${JSON.stringify({
              ...was,
              new: Math.max(0, was.new + more.new),
              changed: Math.max(0, was.changed - more.new),
              gone: Math.max(0, was.gone + more.gone),
            })} WHERE id = ${f.id}`;
          }
          yield* o.told(f.id);
          if (done.length < all.length) return false;
        }
      });

    const inFolders = o.folders === false ? sql`0` : sql`1`;
    // The folder whose file's subtitles are being read, and what reads them.
    let texts: TextReader | undefined;
    let waits = false; // some of them for a drive
    // Reads what the files found say by their own subtitles, those beside a
    // file first, until none is left that can be read now.
    const readTexts = Effect.gen(function* () {
      const passed = new Set<string>(); // what can't be read now
      const away = new Set<string>();
      for (;;) {
        yield* Effect.yieldNow;
        const [f] = yield* sql<
          TextRow & {
            readonly id: string;
            readonly folder: string; // its volume, for one in none
            readonly path: string;
            readonly size: number;
            readonly mtime: number;
            readonly volume: string;
            readonly top: string;
          }
        >`SELECT f.id, coalesce(f.folder, f.volume) AS folder, f.path, f.size, f.mtime, f.beside,
            f.holds, coalesce(d.volume, f.volume) AS volume, coalesce(d.path, '') AS top
          FROM library_found f LEFT JOIN library_folders d ON d.id = f.folder
          WHERE f.text = 'due' AND f.inspect <> 'due' AND f.not_found IS NULL
            AND (f.folder IS NULL OR (d.leaving = 0 AND d.state <> 'stopped' AND ${inFolders}))
            AND f.id NOT IN (SELECT value FROM json_each(${JSON.stringify([...passed])}))
            AND coalesce(f.folder, f.volume) NOT IN (SELECT value FROM json_each(${JSON.stringify([...away])}))
          ORDER BY f.beside = '[]', f.rowid LIMIT 1`;
        waits = away.size > 0;
        if (f === undefined) return;
        texts!.folder = f.folder;
        const at = yield* host.at(f.volume, f.top, yield* now, false);
        if (at._tag === "offline") {
          away.add(f.folder);
          continue;
        }
        const { beside, inside, spoken } = subtitlesOf(f);
        const said = yield* Effect.result(
          o.readText({
            file: path.join(at.path, f.path),
            beside: beside.map((b) => ({ ...b, file: path.join(at.path, b.file) })),
            inside,
            spoken,
          }),
        );
        if (said._tag === "Failure") {
          if (!isOffline(said.failure)) yield* Effect.logWarning("own subtitles", said.failure);
          (isOffline(said.failure) ? away : passed).add(isOffline(said.failure) ? f.folder : f.id);
          continue;
        }
        if (said.success._tag === "later") {
          passed.add(f.id);
          continue;
        }
        const { success } = said;
        yield* sql.withTransaction(
          Effect.gen(function* () {
            // Not of one a sync found changed, or that went, meanwhile.
            const done = yield* sql`UPDATE library_found SET text = 'done'
              WHERE id = ${f.id} AND size = ${f.size} AND mtime = ${f.mtime}
                AND beside = ${f.beside} RETURNING id`;
            if (done.length === 0) return;
            yield* o.library.foundSays(f.id, success.texts);
          }),
        );
        yield* o.told(f.folder);
      }
    });
    // Has the reader go through what is due, once more where it goes on.
    let again = false;
    const startTexts: Effect.Effect<void> = Effect.gen(function* () {
      again = true;
      if (texts !== undefined) return;
      const mine: TextReader = { folder: undefined };
      texts = mine;
      const work = Effect.gen(function* () {
        while (again) {
          again = false;
          yield* readTexts;
        }
      }).pipe(
        Effect.ignoreCause({ log: true }),
        Effect.ensuring(Effect.sync(() => void (texts === mine && (texts = undefined)))),
      );
      mine.fiber = yield* Effect.forkIn(work, scope);
    });
    // Stops a read of a file of this folder's, and goes on with the others'.
    const haltTexts = (folder: string) =>
      Effect.gen(function* () {
        const now = texts;
        if (now?.folder !== folder || now.fiber === undefined) return;
        yield* Fiber.interrupt(now.fiber);
        yield* startTexts;
      });

    // Where the folder is now: the drive its path leads to and its path there;
    // undefined while its own is away, or lies beneath another mounted over it.
    // One with no file of its drive yet may have been added while its share
    // wasn't mounted, when it was recorded on the disk beneath, which would
    // answer, empty, whenever the share is away: it is the share's, unless
    // a folder listed there holds that place or lies in it.  One whose path was
    // made a link since is still read through it.
    const placeOf = (f: FolderRow) =>
      Effect.gen(function* () {
        const own = { volume: f.volume, path: f.path };
        yield* host.freshMounts;
        const at = yield* host.at(f.volume, f.path, yield* now);
        if (at._tag === "offline") return undefined;
        const v = yield* host.volumeOf(at.path);
        if (v.key === "" || v.key === f.volume) return own;
        const real = yield* Effect.result(host.files.realpath(at.path));
        if (real._tag === "Success" && clashKey(real.success) !== clashKey(at.path)) return own;
        const [some] = yield* sql`SELECT 1 FROM library_found WHERE folder = ${f.id} LIMIT 1`;
        const top = path.resolve(path.sep, v.within);
        const others = yield* sql<FolderRow>`SELECT * FROM library_folders
          WHERE volume = ${v.key} AND id <> ${f.id}`;
        const listed = others.some((x) => {
          const other = path.resolve(path.sep, x.path);
          return inside(top, other, o.platform) || inside(other, top, o.platform);
        });
        if (some === undefined && !listed) return { volume: v.key, path: v.within };
        // A path under a drive's mount point counts as that drive's while it is away too.
        const over = yield* host.at(v.key, v.within, yield* now);
        return over._tag === "offline" ? own : undefined;
      });
    const nameOf = (f: { readonly path: string }, at: string) => path.basename(f.path || at) || at;
    // Which of a folder's folders are courses, once its files were seen and again once
    // all were read, each of which then has its thing.
    const coursesOf = (f: FolderRow, at: string) =>
      o.courses === undefined
        ? Effect.void
        : sql.withTransaction(o.courses.settle(f.id, nameOf(f, at)));
    // One folder's sync, to its end; what stops it leaves it to go on later.
    const run = (id: string) =>
      Effect.gen(function* () {
        const began = yield* now;
        const known = yield* rowOf(id);
        if (known === undefined || known.state !== "syncing") return;
        const place = yield* placeOf(known);
        const f = { ...known, ...place };
        if (f.volume !== known.volume)
          yield* sql`UPDATE library_folders SET volume = ${f.volume}, path = ${f.path}
            WHERE id = ${id}`;
        const at = yield* host.at(f.volume, f.path, yield* now);
        const ended = (trouble: Trouble | undefined) =>
          sql`UPDATE library_folders SET state = 'idle',
            trouble = ${trouble === undefined ? null : JSON.stringify(trouble)} WHERE id = ${id}`;
        const whole = Effect.gen(function* () {
          if (place === undefined || at._tag === "offline")
            return yield* ended({ code: "drive_away" });
          if (f.walked !== f.sync) {
            const were = yield* besides.lessons(id);
            const trouble = yield* walk(id, at.path);
            yield* sql`UPDATE library_folders
              SET trouble = ${trouble === undefined ? null : JSON.stringify(trouble)}
              WHERE id = ${id}`;
            if (trouble !== undefined && trouble.code !== "parts_unseen")
              return yield* ended(trouble);
            yield* coursesOf(f, at.path);
            const are = yield* besides.lessons(id);
            yield* o.besideMoved(
              [...new Map([...were, ...are])].flatMap(([key, { item }]) =>
                were.get(key)?.word === are.get(key)?.word ? [] : [item],
              ),
            );
          }
          // What a sync before this one stopped at is over; what a walk couldn't see holds.
          const all = yield* readAll(f, at.path, began);
          yield* coursesOf(f, at.path);
          if (all)
            yield* sql`UPDATE library_folders SET state = 'idle',
              trouble = CASE trouble ->> '$.code' WHEN 'parts_unseen' THEN trouble END
              WHERE id = ${id}`;
        });
        yield* Effect.catchIf(whole, isOffline, () => ended({ code: "drive_away" })).pipe(
          Effect.catchCause((c) =>
            Cause.hasInterruptsOnly(c)
              ? Effect.failCause(c)
              : Effect.andThen(
                  Effect.logError("A sync of a person's folder failed", c),
                  ended({ code: "failed" }),
                ),
          ),
        );
        yield* forgot;
        yield* startTexts;
      }).pipe(
        Effect.catchCause((c) =>
          Cause.hasInterruptsOnly(c)
            ? Effect.failCause(c)
            : Effect.logError("A sync of a person's folder couldn't be ended", c),
        ),
        Effect.ensuring(Effect.sync(() => void going.delete(id))),
        Effect.andThen(o.told(id)),
        Effect.andThen(Effect.suspend(() => (wanted.delete(id) ? start(id) : Effect.void))),
      ) as Effect.Effect<void>;
    // Folders to go on with once what goes on with them ends: what it waited for may have come.
    const wanted = new Set<string>();
    const start = (id: string, work = run(id)): Effect.Effect<void> =>
      Effect.gen(function* () {
        if (going.has(id)) return void wanted.add(id);
        going.set(id, yield* Effect.forkIn(work, scope));
      });
    const halt = (id: string) =>
      Effect.suspend(() => {
        const fiber = going.get(id);
        going.delete(id);
        wanted.delete(id);
        return fiber === undefined ? Effect.void : Effect.asVoid(Fiber.interrupt(fiber));
      });

    // Takes a folder's records out step by step, and the folder last.
    const leave = (id: string) =>
      Effect.gen(function* () {
        if (o.courses !== undefined) yield* sql.withTransaction(o.courses.leave(id));
        for (;;) {
          const some = yield* sql<{ readonly id: string }>`
            SELECT id FROM library_found WHERE folder = ${id} LIMIT ${BATCH}`;
          if (some.length === 0) break;
          yield* leaving(some.map((s) => s.id));
          yield* sql.withTransaction(
            drop(
              some.map((s) => s.id),
              sql`f.folder = ${id}`,
            ),
          );
          yield* o.told(id);
          yield* Effect.yieldNow;
        }
        yield* sql.withTransaction(
          Effect.andThen(besides.leave(id), sql`DELETE FROM library_folders WHERE id = ${id}`),
        );
        yield* forgot;
        yield* o.told(id);
      }).pipe(
        Effect.ignoreCause({ log: true }),
        Effect.ensuring(Effect.sync(() => void going.delete(id))),
      );

    // ---- Files opened by themselves.

    // The subtitle files of each video and sound in a folder, by name; undefined
    // where they couldn't all be seen.
    const pairsIn = (dir: string) =>
      Effect.gen(function* () {
        const listed = yield* listing(dir);
        if (listed._tag === "Failure") return undefined;
        const media: Array<string> = [];
        const subtitles: Array<string> = [];
        for (const e of listed.success) {
          if (e.dir && holdsSubtitles(e.name)) {
            const inIt = yield* listing(path.join(dir, e.name));
            if (inIt._tag === "Failure") return undefined;
            for (const s of inIt.success)
              if (s.file && !s.name.startsWith(".") && isSubtitle(s.name))
                subtitles.push(path.join(e.name, s.name));
          } else if (e.file && !e.name.startsWith(".")) {
            if (isSubtitle(e.name)) subtitles.push(e.name);
            else if (kinds.has(path.extname(e.name).toLowerCase())) media.push(e.name);
          }
        }
        if (subtitles.length === 0) return new Map<string, ReadonlyArray<Beside>>();
        const shown: Array<string> = [];
        for (const m of media)
          if ((yield* Effect.orElseSucceed(isCode(path.join(dir, m)), () => false)) === false)
            shown.push(m);
        return subtitlesFor(shown, subtitles);
      });
    // What `pairsIn` found in each folder a sync asked about, each listed once.
    type Pairs = Map<string, ReturnType<typeof pairsIn>>;
    // The subtitle files beside the file at `file`, as its row holds them, their
    // paths from `base`; undefined where they couldn't all be seen.
    const besideOf = (file: string, base: string, known: Pairs = new Map()) =>
      Effect.gen(function* () {
        const dir = path.dirname(file);
        const its = known.get(dir) ?? (yield* Effect.cached(pairsIn(dir)));
        known.set(dir, its);
        const pairs = yield* its;
        if (pairs === undefined) return undefined;
        const beside: Array<object> = [];
        for (const b of pairs.get(path.basename(file)) ?? []) {
          const at = path.join(dir, b.file);
          const look = yield* looked(at);
          if (look._tag === "Failure") return undefined;
          if (look.success?.file !== true) continue;
          const { size, mtime } = look.success;
          beside.push({ ...b, file: path.relative(base, at), size, mtime });
        }
        return JSON.stringify(beside);
      });
    interface Placed {
      readonly id: string;
      readonly folder: string | null;
      readonly volume: string;
      readonly path: string; // from its volume's mount point
      readonly top: string; // its folder's
      readonly size: number;
      readonly mtime: number;
      readonly file_id: string | null;
      readonly kind: "video" | "audio";
      readonly beside: string;
      readonly inspect: "due" | "done" | "failed";
      readonly not_found: number | null;
      readonly opened: number | null;
      readonly item_site: string | null;
      readonly item_id: string | null;
    }
    const placedWhere = (cond: Statement.Fragment) =>
      Effect.map(
        sql<Placed>`SELECT f.id, f.folder, coalesce(d.volume, f.volume) AS volume, f.path,
            coalesce(d.path, '') AS top, f.size, f.mtime, f.file_id, f.kind, f.beside, f.inspect, f.not_found,
            f.opened, f.item_site, f.item_id
          FROM library_found f LEFT JOIN library_folders d ON d.id = f.folder WHERE ${cond}`,
        (rows) => rows.map((r) => ({ ...r, path: joined(r.top, r.path) })),
      );
    const relTo = (top: string, within: string) =>
      path.relative(path.resolve(path.sep, top), path.resolve(path.sep, within));
    // The folder of theirs whose sync sees what is at `within` of a volume.
    const folderAround = (volume: string, within: string) =>
      Effect.gen(function* () {
        const fs = yield* sql<FolderRow>`SELECT * FROM library_folders
          WHERE volume = ${volume} AND leaving = 0`;
        const f = fs.find((x) =>
          inside(path.resolve(path.sep, within), path.resolve(path.sep, x.path), o.platform),
        );
        if (f === undefined) return undefined;
        const home = yield* host.folderAt("~");
        const arroxys = new Set(yield* host.ownPaths);
        let dir = (yield* host.at(volume, f.path, yield* now, false)).path;
        for (const name of relTo(f.path, within).split(path.sep)) {
          if (passedOver(dir, name, home)) return undefined;
          dir = path.join(dir, name);
          if (arroxys.has(dir)) return undefined;
        }
        return f;
      });
    // The record of the file at `within` of a volume, in a folder of theirs or in none.
    const recordAt = (volume: string, within: string) =>
      Effect.gen(function* () {
        const f = yield* folderAround(volume, within);
        const theirs =
          f === undefined
            ? []
            : yield* placedWhere(sql`f.folder = ${f.id} AND f.path = ${relTo(f.path, within)}`);
        return theirs.length > 0
          ? theirs
          : yield* placedWhere(
              sql`f.folder IS NULL AND f.volume = ${volume} AND f.path = ${within}`,
            );
      });
    // The records of a volume that aren't found, by where each was last.
    const lostAt = (volume: string) =>
      Effect.map(
        sql<{ readonly id: string; readonly top: string; readonly path: string }>`
          SELECT x.id, l.path AS top, x.path FROM library_folders l
            CROSS JOIN library_found x ON x.folder = l.id
            WHERE l.volume = ${volume} AND l.leaving = 0 AND x.not_found IS NOT NULL
          UNION ALL SELECT x.id, '', x.path FROM library_found x
            WHERE x.folder IS NULL AND x.volume = ${volume} AND x.not_found IS NOT NULL`,
        (rows) =>
          Map.groupBy(
            rows.map((x) => ({ id: x.id, at: clashKey(lastPath(joined(x.top, x.path))) })),
            (x) => x.at,
          ),
      );
    // The records that files, at these paths on a volume and with these IDs, may be of
    // though their paths have another or none: those with the ID of one, and those of
    // the `lost` that were last at one, in letters of either case and of any Unicode
    // form.  `mayBeIts` tells which is whose.
    const mayBeOf = (
      volume: string,
      within: ReadonlyArray<string>,
      ids: ReadonlyArray<string | null>,
      lost: Effect.Success<ReturnType<typeof lostAt>>,
    ) => {
      const known = JSON.stringify(ids.flatMap((id) => id ?? []));
      const were = within.flatMap((w) => lost.get(clashKey(w)) ?? []).map((x) => x.id);
      // By index each, since a sync asks for every few files it reads.
      return placedWhere(sql`coalesce(d.leaving, 0) = 0 AND f.id IN (
        SELECT x.id FROM library_folders l CROSS JOIN library_found x ON x.folder = l.id
          WHERE l.volume = ${volume} AND x.file_id IN (SELECT value FROM json_each(${known}))
        UNION ALL SELECT x.id FROM library_found x WHERE x.folder IS NULL AND x.volume = ${volume}
            AND x.file_id IN (SELECT value FROM json_each(${known}))
        UNION ALL SELECT value FROM json_each(${JSON.stringify(were)}))`);
    };
    const hasId = (r: Placed, id: string | null) => r.file_id !== null && r.file_id === id;
    const wasAt = (r: Placed, within: string) =>
      r.not_found !== null && clashKey(lastPath(r.path)) === clashKey(within);
    const mayBeIts = (r: Placed, within: string, id: string | null) =>
      hasId(r, id) || wasAt(r, within);
    // Those of them whose own file lies at their paths no more, each with what lies
    // there instead.
    const homeless = (records: ReadonlyArray<Placed>, within: string, stat: FileStat) =>
      Effect.gen(function* () {
        const out: Array<{ readonly r: Placed; readonly there?: FileStat | undefined }> = [];
        for (const r of records) {
          if (gaveUp(r)) {
            out.push({ r });
            continue;
          }
          const look = yield* looked((yield* host.at(r.volume, r.path, yield* now, false)).path);
          const there = look._tag === "Success" ? look.success : undefined;
          // Two names of one file share its ID, and so does one name by another case.  A
          // drive that gives its files new IDs leaves them as they are.
          const byId = there !== undefined && steadyOf(there.id) === steadyOf(stat.id);
          if (byId && clashKey(r.path) === clashKey(within)) out.push({ r });
          else if (!byId && !(there !== undefined && isSame(r, there))) out.push({ r, there });
        }
        return out;
      });
    // Has the records of the files in one directory go with them to the names
    // they have there now.  A file moved elsewhere is its next sync's to find, or
    // its next opening's.
    const follow = (volume: string, within: string) =>
      Effect.gen(function* () {
        const dir = path.dirname(within);
        const at = (yield* host.at(volume, dir, yield* now, false)).path;
        const listed = yield* listing(at);
        if (listed._tag === "Failure") return;
        const there = new Map<string, FileStat>();
        const named = new Map<string, string>(); // by a file's ID
        for (const e of listed.success) {
          if (!e.file || !kinds.has(path.extname(e.name).toLowerCase())) continue;
          const st = yield* looked(path.join(at, e.name));
          if (st._tag !== "Success" || st.success?.file !== true) continue;
          there.set(e.name, st.success);
          named.set(steadyOf(st.success.id) ?? "", e.name);
        }
        const moved = yield* recording.withPermits(1)(
          Effect.gen(function* () {
            const rows = (yield* placedWhere(
              sql`coalesce(d.volume, f.volume) = ${volume} AND coalesce(d.leaving, 0) = 0`,
            )).filter((r) => path.dirname(r.path) === dir);
            const at = new Map(rows.map((r) => [path.basename(r.path), r]));
            const isHere = (r: Placed) => {
              const st = there.get(path.basename(r.path));
              return st !== undefined && !isAnother(r, st);
            };
            const moves = rows.flatMap((r): ReadonlyArray<Move<Placed>> => {
              const to = named.get(r.file_id ?? "");
              if (to === undefined || isHere(r) || !isIts(r, there.get(to)!)) return [];
              const over = at.get(to);
              return over !== undefined && isHere(over) ? [] : [{ r, to, over }];
            });
            if (moves.length === 0) return [];
            return yield* sql.withTransaction(
              Effect.gen(function* () {
                const wordy = yield* withWords(
                  moves.flatMap(({ r, over }) => [r, over].flatMap((x) => x?.id ?? [])),
                );
                const { made, going, displaced } = movesMade(moves, wordy);
                yield* free([...going, ...displaced.map((r) => r.id)]);
                // One that is a thing by itself goes by its name.
                for (const { r, to } of made)
                  yield* sql`UPDATE library_found SET not_found = NULL,
                      path = ${relTo(r.top, path.join(dir, to))},
                      inspect = CASE WHEN item_site = ${OWN_SITE} THEN 'due' ELSE inspect END
                    WHERE id = ${r.id}`;
                yield* o.library.foundMoved(
                  [...made.map((m) => m.r), ...displaced].flatMap(thingOf),
                );
                return made.map((m) => m.r);
              }),
            );
          }),
        );
        for (const id of new Set(moved.map((r) => r.folder))) if (id !== null) yield* o.told(id);
        for (const r of moved) yield* look(r.id);
      });
    interface Settling {
      /** The folder of theirs one that was in a folder lies in now. */
      readonly into?: { readonly id: string; readonly path: string } | undefined;
      /** When the person opened it, else as it was. */
      readonly opened?: number;
      /** A sync of `into`, in which every file it sees is. */
      readonly sync?: Syncing;
    }
    interface Syncing {
      readonly pairs: Pairs;
      readonly began: Micros;
    }
    // Has the file at `file`, now `stat`, be of the record whose it is, and that say
    // what lies there, read again where that is another content or its subtitles are
    // others.  `had`: the record at its path; `mayBe`: others it may be of (`mayBeOf`).
    // It is, first to last, of:
    // - one with words that has no file now, known by its size and time beside its ID
    //   or its path;
    // - one whose recording it is (`compared`): of those sought for that have no file
    //   now (`holds`), one with its ID, then `had` where that has words, then the rest;
    // - one without words known as the first;
    // - `had`, unless it has words, or is sought for and its own file is still to be read.
    // `had` gives up its path where it is none of these.  With none at all, a sync makes
    // one in its folder, and a person's opening one in no folder, which joins one by its
    // next sync, unless that can't be read (`unreadable`).
    //
    // Nothing is kept where a record `changed` meanwhile.  `id`: that of the record it
    // is of now.  `lost`: `had` stays with no file, to be found.  `later`: nothing could
    // read it yet.  `counts`: what that adds to the sync's, for which `had` was new or
    // changed and a record it found no file for was gone; one not new is changed.
    const settle = (
      had: Placed | undefined,
      at: { readonly file: string; readonly volume: string; readonly within: string },
      kind: "video" | "audio",
      stat: FileStat,
      mayBe: ReadonlyArray<Placed>,
      as: Settling,
    ) =>
      Effect.gen(function* () {
        const steady = steadyOf(stat.id);
        const same = had !== undefined && isSame(had, stat);
        const { words, sought } = yield* holds(had === undefined ? mayBe : [had, ...mayBe]);
        const wordy = had !== undefined && words.has(had.id);
        // Known by its own file still, which another lies in the place of.
        const apart = had !== undefined && !wordy && sought.has(had.id) && isAnother(had, stat);
        const itsOwn = same && (wordy || had.inspect === "done");
        const others = itsOwn
          ? []
          : yield* homeless(
              mayBe.filter((r) => r.id !== had?.id && mayBeIts(r, at.within, steady)),
              at.within,
              stat,
            );
        const known = others.filter(({ r }) => isSame(r, stat)).map(({ r }) => r);
        const asked = others.flatMap(({ r }) => (sought.has(r.id) ? [r] : []));
        const asks = (byId: boolean): ReadonlyArray<Asked> =>
          asked
            .filter((r) => hasId(r, steady) === byId)
            .map((r) => ({ id: r.id, byId: !wasAt(r, at.within) }));
        const perhaps = [
          ...asks(true),
          ...(wordy ? [{ id: had.id, byId: false }] : []),
          ...asks(false),
        ];
        // What tells whose it is before it is read.
        const told = itsOwn
          ? had
          : (known.find((r) => words.has(r.id)) ??
            (perhaps.some((x) => words.has(x.id)) ? undefined : known[0]));
        const name = path.basename(at.file, path.extname(at.file));
        const id = told?.id ?? had?.id ?? randomId("f");
        // One that is a thing by itself goes by its name.
        const read =
          told !== undefined &&
          told.inspect === "done" &&
          (told.item_site !== OWN_SITE || path.basename(told.path) === path.basename(at.file))
            ? undefined
            : yield* Effect.catchIf(o.read({ id, kind, file: at.file }), isOffline, () =>
                Effect.succeed<Read>({ _tag: "later" }),
              );
        const heard: Compared =
          told !== undefined || read?._tag !== "read" || perhaps.length === 0
            ? {}
            : yield* Effect.catchIf(
                compared(perhaps, at.file, read.holds.arrived.duration),
                isOffline,
                () => Effect.succeed<Compared>({ unheard: { _tag: "later" } }),
              );
        const r =
          heard.unheard !== undefined && (wordy || heard.unheard._tag === "later")
            ? heard.unheard
            : read;
        // Until it is read nobody knows whose it is, so one that may not be its stays by its own.
        const unsure =
          told === undefined && ((wordy && r?._tag !== "read") || (apart && r?._tag === "later"));
        // Its own file has another name, whose record is still to be read and finds it.
        const waits =
          apart &&
          mayBe.some(
            (x) =>
              x.id !== had.id &&
              hasId(x, had.file_id) &&
              x.not_found === null &&
              x.inspect === "due",
          );
        const mine =
          told ??
          [had, ...others.map((x) => x.r)].find((x) => x !== undefined && x.id === heard.of) ??
          (unsure ? had : (known[0] ?? (wordy || waits ? undefined : had)));
        const makes = as.sync !== undefined || as.opened !== undefined;
        if (mine === undefined && as.sync === undefined && r?._tag === "unreadable")
          return { _tag: "unreadable" } as const;

        const mount = (yield* host.at(at.volume, "", yield* now, false)).path;
        const folder =
          as.sync === undefined && (mine?.folder ?? null) === null ? undefined : as.into;
        const top = folder?.path ?? "";
        const base = path.join(mount, top);
        const beside = (yield* besideOf(at.file, base, as.sync?.pairs)) ?? mine?.beside ?? "[]";
        const is =
          unsure && mine !== undefined
            ? { ...mine, kept: 1 }
            : {
                size: stat.size,
                mtime: stat.mtime,
                file_id: steady,
                beside,
                kept: mine !== undefined && isSame(mine, stat) && mine.beside === beside ? 1 : 0,
              };
        // What lies where its record comes from, whose file the sync saw there.
        const there =
          as.sync !== undefined && mine?.folder === folder?.id && mine?.not_found === null
            ? others.find((x) => x.r === mine)?.there
            : undefined;
        const left =
          mine === undefined || there?.file !== true
            ? undefined
            : {
                within: mine.path,
                stat: there,
                kind: mine.kind,
                beside:
                  (yield* besideOf(path.join(mount, mine.path), base, as.sync?.pairs)) ?? "[]",
              };
        const add = (x: {
          readonly id: string;
          readonly within: string;
          readonly stat: FileStat;
          readonly kind: "video" | "audio";
          readonly beside: string;
        }) =>
          Effect.flatMap(
            now,
            (since) => sql`INSERT INTO library_found
              (id, folder, volume, path, size, mtime, file_id, kind, beside, since, seen_in, opened)
              VALUES (${x.id}, ${folder?.id ?? null}, ${folder === undefined ? at.volume : null},
                ${relTo(top, x.within)}, ${x.stat.size}, ${x.stat.mtime}, ${steadyOf(x.stat.id)},
                ${x.kind}, ${x.beside}, ${since},
                coalesce((SELECT d.sync FROM library_folders d WHERE d.id = ${folder?.id ?? null}), 0),
                ${as.opened ?? null})`,
          );
        const its = mine?.id ?? randomId("f");
        const kept = yield* recording.withPermits(1)(
          sql.withTransaction(
            Effect.gen(function* () {
              const isStill = (was: Placed | undefined, is: Placed | undefined) =>
                was?.path === is?.path && was?.folder === is?.folder;
              const [still] =
                had === undefined
                  ? yield* recordAt(at.volume, at.within)
                  : yield* placedWhere(sql`f.id = ${had.id}`);
              if (!isStill(had, still)) return false;
              if (mine !== undefined && mine !== had) {
                const [now] = yield* placedWhere(sql`f.id = ${mine.id}`);
                if (now === undefined || !isStill(mine, now) || !isSame(mine, now)) return false;
              }
              const folderStays =
                folder === undefined ||
                (yield* sql`SELECT 1 FROM library_folders WHERE id = ${folder.id} AND leaving = 0`)
                  .length > 0;
              if (!folderStays) return false;
              if (had !== undefined && !itsOwn && !wordy && (yield* withWords([had.id])).size > 0)
                return false;
              if (had !== undefined && mine !== had) {
                yield* free([had.id]);
                yield* o.library.foundMoved(thingOf(had));
              }
              if (mine === undefined) {
                if (!makes) return true;
                yield* add({ id: its, within: at.within, stat, kind, beside });
              } else {
                yield* sql`UPDATE library_found SET folder = ${folder?.id ?? null},
                  volume = ${folder === undefined ? at.volume : null},
                  seen_in = CASE WHEN ${folder !== undefined && mine.folder === folder.id && mine.path === at.within ? 1 : 0} = 1
                    THEN seen_in ELSE coalesce((SELECT d.sync FROM library_folders d
                      WHERE d.id = ${folder?.id ?? null}), 0) END,
                  path = ${relTo(top, at.within)},
                  size = ${is.size}, mtime = ${is.mtime}, file_id = ${is.file_id},
                  sound = coalesce(${heard.sound ?? null}, sound),
                  text = CASE WHEN ${is.kept} = 1 THEN text ELSE 'due' END,
                  beside = ${is.beside}, not_found = NULL,
                  opened = ${as.opened ?? mine.opened ?? (folder === undefined ? (had?.opened ?? null) : null)}
                WHERE id = ${its}`;
                if (mine === had && !same && !wordy) yield* changedContent([its]);
              }
              if (left !== undefined) yield* add({ ...left, id: randomId("f") });
              if (r === undefined) yield* o.library.foundMoved(thingOf(mine!));
              else yield* keepRead([{ id: its, name, r }]);
              return true;
            }),
          ),
        );
        if (!kept) return { _tag: "changed" } as const;
        for (const f of new Set([had?.folder, mine?.folder, folder?.id]))
          if (f != null) yield* o.told(f);
        yield* startTexts;
        const lost = (wordy || apart) && mine !== had;
        return {
          _tag: "kept",
          id: mine !== undefined || makes ? its : undefined,
          later: r?._tag === "later",
          lost,
          counts: {
            new:
              Number(mine === undefined && makes) +
              Number(left !== undefined) -
              Number(had !== undefined && mine !== had && !lost && had.item_site === null),
            gone:
              Number(lost) -
              Number(mine !== had && (mine?.not_found ?? -1) >= (as.sync?.began ?? Infinity)),
          },
        } as const;
      });
    // One file at a time, so two presses never make two records of it.
    const opens = Semaphore.makeUnsafe(1);
    type Opened =
      | { readonly _tag: "opened"; readonly id: string | undefined }
      | { readonly _tag: "result"; readonly id: string }
      | { readonly _tag: "not"; readonly why: NotOpened };
    const open = (file: string, dry: boolean): Effect.Effect<Opened, unknown> =>
      Effect.gen(function* () {
        const not = (why: NotOpened) => ({ _tag: "not", why }) as const;
        const given = yield* host.folderAt(file);
        if (!path.isAbsolute(given)) return not("missing");
        const real = yield* Effect.result(host.files.realpath(given));
        const at = real._tag === "Success" ? real.success : given;
        const looks = yield* looked(at);
        if (looks._tag === "Failure") return not("unreadable");
        const stat = looks.success;
        if (stat === undefined) return not("missing");
        const kind = kinds.get(path.extname(at).toLowerCase());
        if (!stat.file || kind === undefined) return not("other_kind");
        const code = yield* Effect.result(isCode(at));
        if (code._tag === "Failure" || code.success === undefined) return not("unreadable");
        if (code.success) return not("other_kind");
        yield* host.freshMounts;
        const v = yield* host.volumeOf(path.dirname(at));
        const within = path.join(v.within, path.basename(at));
        const [own] = yield* sql<{ readonly id: string }>`
          SELECT r.id FROM library_files f JOIN library_results r ON r.id = f.result
          WHERE f.volume = ${v.key} AND f.path = ${within} AND f.output = 'media'
            AND r.deleted IS NULL LIMIT 1`;
        if (own !== undefined) return { _tag: "result", id: own.id } as const;
        let [had] = yield* recordAt(v.key, within);
        if (!dry && had !== undefined && isAnother(had, stat)) {
          yield* follow(v.key, within);
          [had] = yield* recordAt(v.key, within);
        }
        const mayBe = yield* mayBeOf(
          v.key,
          [within],
          [steadyOf(stat.id), had?.file_id ?? null],
          yield* lostAt(v.key),
        );
        if (dry) {
          // Whether it is another's file is known for sure only once it is read.
          const its =
            had !== undefined && !isAnother(had, stat)
              ? had
              : (yield* homeless(mayBe, within, stat)).find(({ r }) => isSame(r, stat))?.r;
          return { _tag: "opened", id: its?.id } as const;
        }
        const did = yield* settle(had, { file: at, volume: v.key, within }, kind, stat, mayBe, {
          into: yield* folderAround(v.key, within),
          opened: yield* now,
        });
        if (did._tag === "changed") return yield* open(file, dry);
        return did._tag === "unreadable" ? not("unreadable") : { _tag: "opened", id: did.id };
      });
    const look = (id: string): Effect.Effect<FileNow | undefined, unknown> =>
      Effect.gen(function* () {
        const [f] = yield* placedWhere(sql`f.id = ${id}`);
        if (f === undefined) return undefined;
        const at = yield* host.at(f.volume, lastPath(f.path), yield* now, false);
        const as = (state: FileNow["state"]) => ({ path: at.path, state, kind: f.kind }) as const;
        if (at._tag === "offline") return as("offline");
        if (gaveUp(f)) return as("not_found");
        const st = yield* looked(at.path);
        if (st._tag === "Failure") return as(f.not_found === null ? "present" : "not_found");
        const gone = Effect.gen(function* () {
          if (f.not_found === null)
            yield* sql.withTransaction(
              Effect.andThen(
                sql`UPDATE library_found SET not_found = ${yield* now} WHERE id = ${id}`,
                o.library.foundMoved(thingOf(f)),
              ),
            );
          return as("not_found");
        });
        if (st.success?.file !== true) return yield* gone;
        if (isAnother(f, st.success)) {
          yield* follow(f.volume, f.path);
          const [now] = yield* placedWhere(sql`f.id = ${id}`);
          if (now?.path !== f.path) return yield* look(id);
        }
        const { size, mtime } = st.success;
        // One that couldn't be read is tried again: a drive may have failed once.
        if (f.not_found !== null || f.size !== size || f.mtime !== mtime || f.inspect !== "done") {
          const did = yield* settle(
            f,
            { file: at.path, volume: f.volume, within: f.path },
            f.kind,
            st.success,
            yield* mayBeOf(
              f.volume,
              [f.path],
              [steadyOf(st.success.id), f.file_id],
              yield* lostAt(f.volume),
            ),
            { into: f.folder === null ? undefined : yield* rowOf(f.folder) },
          );
          if (did._tag === "kept" && did.id !== id) return as("not_found");
        }
        return as("present");
      });
    // Looks at each file opened by itself, for what went or changed meanwhile.
    const lookAtOpened = Effect.gen(function* () {
      for (const { id } of yield* sql<{ readonly id: string }>`
        SELECT id FROM library_found WHERE folder IS NULL ORDER BY opened DESC`) {
        yield* opens.withPermits(1)(look(id));
        yield* Effect.yieldNow;
      }
    }).pipe(Effect.ignoreCause({ log: true }));

    const viewOf = (f: FolderRow) =>
      Effect.gen(function* () {
        const at = yield* host.at(f.volume, f.path, yield* now, false);
        const [n] = yield* sql<{
          readonly files: number;
          readonly toRead: number;
          readonly subtitlesToRead: number;
          readonly notFound: number;
          readonly unreadable: number;
        }>`SELECT count(*) AS files,
            count(*) FILTER (WHERE inspect = 'due' AND not_found IS NULL) AS toRead,
            count(*) FILTER (WHERE text = 'due' AND inspect <> 'due' AND not_found IS NULL)
              AS subtitlesToRead,
            count(*) FILTER (WHERE not_found IS NOT NULL) AS notFound,
            count(*) FILTER (WHERE inspect = 'failed' AND not_found IS NULL) AS unreadable
          FROM library_found WHERE folder = ${f.id}`;
        const syncing = f.state === "syncing";
        const can: Readonly<Record<Act, boolean>> = {
          sync: !syncing,
          stopSync: syncing || (f.state === "idle" && n!.subtitlesToRead > 0),
          readAgain: !syncing && n!.unreadable > 0,
          // Never beside a sync, which may be finding one of them again.
          forgetNotFound: !syncing && n!.notFound > 0,
          remove: true,
        };
        return {
          id: f.id,
          path: at.path,
          driveAway: at._tag === "offline",
          state: f.state,
          looking: f.state === "syncing" && f.walked !== f.sync,
          synced: f.synced ?? undefined,
          counts: { ...NONE, ...parsed<Partial<Counts>>(f.counts, {}) },
          ...n!,
          trouble: parsed<Trouble | undefined>(f.trouble, undefined),
          courses: yield* o.courses?.of(f.id) ?? Effect.succeed([]),
          mayBeCourse: !syncing && (yield* o.courses?.mayBe(f.id) ?? Effect.succeed(false)),
          can: (Object.keys(can) as Array<Act>).filter((a) => can[a]),
        } satisfies Folder;
      });

    // Each of `Act`, on a folder that can take it, one press at a time.
    const acts: Readonly<Record<Act, (id: string) => Effect.Effect<void, unknown>>> = {
      sync: (id) =>
        Effect.gen(function* () {
          yield* sql`UPDATE library_folders SET sync = sync + 1,
              counts = CASE WHEN state = 'stopped' AND (walked <> sync OR EXISTS (
                SELECT 1 FROM library_found WHERE folder = ${id} AND inspect = 'due'
                  AND not_found IS NULL)) THEN counts ELSE '{}' END,
              state = 'syncing'
            WHERE id = ${id}`;
          yield* o.told(id);
          yield* start(id);
        }),
      stopSync: (id) =>
        Effect.gen(function* () {
          yield* halt(id);
          yield* sql`UPDATE library_folders SET state = 'stopped' WHERE id = ${id}`;
          yield* haltTexts(id);
          yield* o.told(id);
        }),
      readAgain: (id) =>
        Effect.gen(function* () {
          yield* sql.withTransaction(
            Effect.andThen(
              sql`UPDATE library_found SET inspect = 'due', text = 'due'
                WHERE folder = ${id} AND inspect = 'failed' AND not_found IS NULL`,
              sql`UPDATE library_folders SET state = 'syncing' WHERE id = ${id}`,
            ),
          );
          yield* o.told(id);
          yield* start(id);
        }),
      forgetNotFound: (id) =>
        Effect.gen(function* () {
          for (;;) {
            const some = yield* sql<{ readonly id: string }>`SELECT id FROM library_found
              WHERE folder = ${id} AND not_found IS NOT NULL LIMIT ${BATCH}`;
            if (some.length === 0) {
              const f = yield* rowOf(id);
              if (f !== undefined)
                yield* coursesOf(f, (yield* host.at(f.volume, f.path, yield* now, false)).path);
              return yield* forgot;
            }
            yield* leaving(some.map((s) => s.id));
            yield* sql.withTransaction(
              drop(
                some.map((s) => s.id),
                sql`f.folder = ${id} AND f.not_found IS NOT NULL`,
              ),
            );
            yield* o.told(id);
          }
        }),
      remove: (id) =>
        Effect.gen(function* () {
          yield* halt(id);
          yield* sql`UPDATE library_folders SET leaving = 1, state = 'idle' WHERE id = ${id}`;
          yield* haltTexts(id);
          yield* o.told(id);
          yield* start(id, leave(id));
        }),
    };

    return {
      /**
       * Adds the folder at `dir`, whole or from `~`, and starts its first
       * sync, or says why not; `dry` adds none.  It may wait as long as the
       * person takes to answer whether Arroxy may see the folder.
       */
      add: (dir: string, dry = false) =>
        Effect.gen(function* () {
          const given = yield* host.folderAt(dir);
          if (!path.isAbsolute(given)) return { _tag: "absent" } as const;
          const there = yield* looked(given);
          if (there._tag === "Success" && there.success?.dir !== true)
            return { _tag: "absent" } as const;
          const real = yield* Effect.result(host.files.realpath(given));
          if (real._tag === "Failure") return { _tag: "unreadable" } as const;
          if ((yield* host.barred(real.success)) === "arroxys_own")
            return { _tag: "of_arroxys" } as const;
          const listed = yield* listing(real.success);
          const st = yield* looked(real.success);
          if (listed._tag === "Failure" || st._tag === "Failure" || st.success?.dir !== true)
            return { _tag: "unreadable" } as const;
          yield* host.freshMounts;
          const v = yield* host.volumeOf(real.success);
          // One just taken out may be added again once its records are gone.
          for (const f of yield* sql<FolderRow>`SELECT * FROM library_folders WHERE leaving = 1`) {
            const leaves = going.get(f.id);
            if (leaves !== undefined) yield* Fiber.await(leaves);
          }
          return yield* presses.withPermits(1)(
            Effect.gen(function* () {
              for (const known of yield* sql<FolderRow>`SELECT * FROM library_folders`) {
                // One added while this share was away is this share's from now on.
                const place = known.volume === v.key ? undefined : yield* placeOf(known);
                const f = { ...known, ...place };
                if (f.volume !== known.volume && !dry && !going.has(f.id))
                  yield* sql`UPDATE library_folders SET volume = ${f.volume}, path = ${f.path}
                    WHERE id = ${f.id}`;
                // One of another drive, which may be the disk beneath this one, by where
                // it is now: the same place is listed, while a drive in or around it is apart.
                const at =
                  f.volume === v.key ? undefined : yield* host.at(f.volume, f.path, yield* now);
                if (at?._tag === "offline") continue;
                const other = at === undefined ? path.resolve(path.sep, f.path) : at.path;
                const top = at === undefined ? path.resolve(path.sep, v.within) : real.success;
                const within = inside(top, other, o.platform);
                const holds = inside(other, top, o.platform);
                if (within && holds) return { _tag: "listed", folder: f.id } as const;
                if (at !== undefined) continue;
                if (within) return { _tag: "inside", folder: f.id } as const;
                if (holds) return { _tag: "holds", folder: f.id } as const;
              }
              if (dry) return { _tag: "added", folder: "" } as const;
              const id = randomId("d");
              yield* sql`INSERT INTO library_folders (id, volume, path, added, state)
              VALUES (${id}, ${v.key}, ${v.within}, ${yield* now}, 'syncing')`;
              yield* o.told(id);
              yield* start(id);
              return { _tag: "added", folder: id } as const;
            }),
          );
        }),
      /**
       * Does `act` to the folder where it `can`, and says whether it did;
       * undefined for no such folder.  `dry` only says.
       */
      act: (id: string, act: Act, dry = false) =>
        presses.withPermits(1)(
          Effect.gen(function* () {
            const f = yield* rowOf(id);
            if (f === undefined || f.leaving === 1) return undefined;
            const can = (yield* viewOf(f)).can.includes(act);
            if (!can || dry) return can;
            yield* acts[act](id);
            // One stopped or taken out waits for no drive.
            if (waits) yield* startTexts;
            return can;
          }),
        ),
      /**
       * The person says whether the folder at `dir`, its path from the added one,
       * is a course; undefined for no such folder, and false where that is so
       * already.  `dry` only says.
       */
      course: (id: string, dir: string, is: boolean, dry = false) =>
        presses.withPermits(1)(
          Effect.gen(function* () {
            const f = yield* rowOf(id);
            if (f === undefined || f.leaving === 1 || o.courses === undefined) return undefined;
            if (!(yield* o.courses.holds(id, dir))) return undefined;
            const now = (yield* o.courses.of(id)).find((c) => c.path === dir);
            if (is ? now?.item !== undefined : now !== undefined && now.item === undefined)
              return false;
            if (dry) return true;
            const at = yield* host.at(f.volume, f.path, 0 as Micros, false);
            yield* sql.withTransaction(o.courses.say(id, nameOf(f, at.path), dir, is));
            yield* o.told(id);
            return true;
          }),
        ),
      /**
       * Opens a video or sound of the person's own by its path, whole or from
       * `~`: it is read, never changed, and stays under Your files until taken
       * out.  Answers what it is opened as, a found file, the same one each
       * time and where it is moved to on its drive, or the result Arroxy
       * downloaded there; or why it can't be.  `dry` keeps nothing, and answers
       * no `id` for one not known yet.
       */
      open: (file: string, dry = false) => opens.withPermits(1)(open(file, dry)),
      /**
       * Looks whether a found file is where it was, and keeps what it finds: one
       * whose content changed is read again, before its folder's Sync too.  So
       * whoever works on its text looks before that work begins, not only before it
       * is kept.  Where another file took its name, it is followed to the one it has
       * beside it; else, if that other is another recording than its words are of,
       * it is not found, and keeps them until a Sync or the next opening tells where
       * it went.  Undefined for one that is forgotten.
       */
      look: (file: string) => opens.withPermits(1)(look(file)),
      /**
       * Takes a file the person opened out of Your files, and says what goes
       * for good with it: nothing for one in a folder of theirs, which stays
       * there.  Undefined for one they didn't open; `dry` only says.
       */
      takeOut: (file: string, dry = false) =>
        Effect.gen(function* () {
          // Before `opens`, which the work may wait for as it ends.
          const [alone] = yield* placedWhere(
            sql`f.id = ${file} AND f.opened IS NOT NULL AND f.folder IS NULL`,
          );
          if (alone !== undefined && !dry) yield* o.library.foundLeaving([file]);
          return yield* opens.withPermits(1)(
            Effect.gen(function* () {
              const [f] = yield* placedWhere(sql`f.id = ${file} AND f.opened IS NOT NULL`);
              if (f === undefined) return undefined;
              const forgets =
                f.folder === null ? yield* o.library.forgets([file]) : nothingForgotten;
              if (dry) return forgets;
              yield* sql.withTransaction(
                Effect.andThen(
                  f.folder === null
                    ? sql`DELETE FROM library_found WHERE id = ${file}`
                    : sql`UPDATE library_found SET opened = NULL WHERE id = ${file}`,
                  o.library.foundMoved(thingOf(f)),
                ),
              );
              yield* forgot;
              return forgets;
            }),
          );
        }),
      /** What goes for good with the files `act` forgets, but for those the person opened, which stay. */
      forgets: (id: string, act: "forgetNotFound" | "remove") =>
        Effect.flatMap(
          sql<{ readonly id: string }>`SELECT id FROM library_found WHERE folder = ${id}
            AND opened IS NULL ${act === "remove" ? sql`` : sql`AND not_found IS NOT NULL`}`,
          (rows) => o.library.forgets(rows.map((r) => r.id)),
        ),
      /** Where a found file lies, or was last; none for one that is forgotten. */
      fileAt: (file: string) =>
        Effect.gen(function* () {
          const [f] = yield* sql<{ readonly volume: string; readonly path: string }>`
            SELECT volume, path FROM library_readable_files WHERE id = ${file}`;
          if (f === undefined) return undefined;
          const at = yield* host.at(f.volume, path.normalize(lastPath(f.path)), yield* now);
          return { path: at.path, driveAway: at._tag === "offline" };
        }),
      /** Where a document beside the person's videos lies, as the last sync saw it; none for one that is forgotten. */
      besideAt: (id: string) =>
        Effect.gen(function* () {
          const b = yield* besides.at(id);
          if (b === undefined) return undefined;
          const at = yield* host.at(b.volume, b.path, yield* now);
          return { path: at.path, driveAway: at._tag === "offline" };
        }),
      /** What the files of a thing, or of the first lesson of a course made of a folder, show can be made of, those found before those that aren't, a video before its sound, the newest first. */
      shownBy: (item: ItemKey): Effect.Effect<ReadonlyArray<ShownBy>, unknown> =>
        Effect.map(
          sql<Omit<ShownBy, "version" | "found"> & Told & { readonly not_found: number | null }>`
            WITH RECURSIVE its (site, id) AS (
              SELECT ${item.site}, ${item.id}
              UNION ALL SELECT e.leads_site, e.leads_id FROM its
                JOIN library_entries e ON its.site = ${OWN_SITE} AND e.list_site = its.site
                  AND e.list_id = its.id AND e.last_position = 1)
            SELECT f.id, f.kind, f.size, f.mtime, f.file_id, f.not_found,
              coalesce(d.volume, f.volume) AS volume, f.holds ->> '$.arrived.duration' AS length
            FROM its CROSS JOIN library_found f ON f.item_site = its.site AND f.item_id = its.id
            LEFT JOIN library_folders d ON d.id = f.folder
            WHERE f.inspect = 'done'
            ORDER BY f.not_found IS NOT NULL, f.kind = 'audio', f.since DESC, f.id`,
          (rows) =>
            rows.map(({ id, kind, volume, length, not_found, ...told }) => ({
              id,
              kind,
              volume,
              length,
              version: toldAs(told),
              found: not_found === null,
            })),
        ),
      /**
       * Looks whether the thing's files are still where the last sync found
       * them, as Arroxy is about to download it, and unless `dry` marks each
       * as it is.  One that can't be asked, as on a drive that is away, stays
       * as that sync left it.  Answers those that aren't there, by their IDs.
       */
      lookAgain: (item: ItemKey, dry: boolean) =>
        Effect.gen(function* () {
          const gone = new Set<string>();
          const moved = new Map<string, boolean>();
          const files = yield* sql<{
            readonly id: string;
            readonly folder: string;
            readonly volume: string;
            readonly path: string;
            readonly not_found: number | null;
          }>`SELECT id, folder, volume, path, not_found FROM library_found_files
            WHERE item_site = ${item.site} AND item_id = ${item.id}`;
          for (const f of files) {
            const at = yield* host.at(f.volume, f.path, yield* now, false);
            const st = at._tag === "offline" ? undefined : yield* looked(at.path);
            const there = st?._tag === "Success" ? st.success?.file === true : f.not_found === null;
            if (!there) gone.add(f.id);
            if (there !== (f.not_found === null)) moved.set(f.id, there);
          }
          if (dry || moved.size === 0) return gone;
          const at = yield* now;
          yield* sql.withTransaction(
            Effect.gen(function* () {
              for (const [id, there] of moved)
                yield* sql`UPDATE library_found SET not_found = ${there ? null : at} WHERE id = ${id}`;
              yield* o.library.foundMoved([item]);
            }),
          );
          for (const id of new Set(files.filter((f) => moved.has(f.id)).map((f) => f.folder)))
            yield* o.told(id);
          return gone;
        }),
      /** Goes on with what a restart cut short, or what waited for a file to be readable. */
      goOn: presses.withPermits(1)(
        Effect.gen(function* () {
          yield* Effect.forkIn(lookAtOpened, scope);
          if (o.folders === false) return yield* startTexts;
          for (const f of yield* sql<FolderRow>`SELECT * FROM library_folders WHERE leaving = 1`)
            yield* start(f.id, leave(f.id));
          for (const f of yield* sql<FolderRow>`
            SELECT * FROM library_folders WHERE state = 'syncing'`)
            yield* start(f.id);
          yield* startTexts;
        }),
      ),
      /** A drive came or went: says it of the folders, and reads the subtitles that waited for one. */
      drivesMoved: Effect.gen(function* () {
        for (const { id } of yield* sql<{ readonly id: string }>`
          SELECT id FROM library_folders WHERE leaving = 0`)
          yield* o.told(id);
        if (waits) yield* startTexts;
      }),
      /** Whether subtitles wait for a drive to come back, as the last look for them found. */
      waitsForDrive: () => waits,
      folder: (id: string) =>
        Effect.flatMap(rowOf(id), (f) =>
          f === undefined || f.leaving === 1 ? Effect.succeed(undefined) : viewOf(f),
        ),
      folders: Effect.flatMap(
        sql<FolderRow>`SELECT * FROM library_folders WHERE leaving = 0 ORDER BY added, id`,
        (fs) => Effect.forEach(fs, viewOf),
      ),
      /** Waits until no sync, removal or reading of subtitles goes on; a test's. */
      settled: Effect.gen(function* () {
        yield* Effect.forEach([...going.values()], Fiber.await);
        if (texts?.fiber !== undefined) yield* Fiber.await(texts.fiber);
      }),
    };
  });
export type OwnFolders = Effect.Success<ReturnType<typeof makeOwnFolders>>;
