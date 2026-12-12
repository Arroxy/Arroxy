// Library: what exists.  `begin` is the one gate before each step that
// makes a task's main output (ARCHITECTURE.md, Library, "`begin` is
// Library's one gate"); `deliver` names the result's files (names.ts),
// moves them into their folder and records the result, and `deliverBeside`
// adds an extra made later beside a result's files; `state`; `judge`, the
// one rule for what a duplicates choice counts as had, which `begin` and
// completeness share; `abandon`; `placeOf`, where a result's files would
// go, for `plan` and a names change; `markGone`; and rework's side: what a
// result records it embeds and cuts, whether its file is still the one
// delivered (`reworkable`), and `replace`, which puts a remade file in its
// place.  For lists: `noteEntries`; the folder each list keeps per library
// type and folder choice, which the first entry to pass `begin` places,
// and each list's `.m3u` per kind, written again whenever a result of that
// kind is recorded or had for one of its entries; and a list's own files,
// which `beginList` gates and `deliverToList` delivers into its folder and
// records with the list.  It hides hashes and sidecars, results, every
// file name and its fitting, list folders, entry numbers and `.m3u` files.
//
// Arroxy records every result per item, and a new result never replaces
// an earlier one: its parts, library type, the formats each output was
// made from as they arrived, read from the finished file and the
// downloader's report rather than from what the fetch asked for, how it
// was fetched, what was embedded or cut, embedded tracks never counting
// among its parts, each file's path, the volume it is on, its size and
// hash, and the offer's files it left out, in the core's database, never
// in a media folder.  Why: a quality upgrade can compare a result with
// what its plan would get now, and a site that switches quality
// mid-download, as SABR may, is recorded as what it served.
//
// Arroxy never touches a result's file after delivering it unless the
// user asks.  A file that isn't where Arroxy delivered it is not found, a
// neutral state, and an offline folder is never read as empty: a file
// whose recorded volume isn't mounted is offline, and one missing from a
// mounted volume is not found.  Why: users organize with their own apps,
// and an offline drive must not erase the library
// (docs/adr/0007-library-indexes-users-own-folders.md).

import { deletesMark } from "./deletes.ts";
import { createHash } from "node:crypto";
import * as path from "node:path";
import { Cause, Duration, Effect, Exit, Fiber, Option, Schema, Semaphore } from "effect";
import type { SqlClient } from "effect/sql";
import type { Catalog, ListKind, PartKind } from "@arroxy/engine/values";
import { NameField } from "@arroxy/contract/values";
import { type FolderState, joinRecorded } from "./host.ts";
import { randomId } from "./ids.ts";
import type { Failed, Hold } from "./model.ts";
import {
  chapterName,
  roomBelow,
  clashKey,
  fit,
  fitFolders,
  type Fitted,
  numbered,
  type Segment,
  SUFFIX_ROOM,
  titleOnly,
} from "./names.ts";
import { fromRfc3339, type Micros, now, rfc3339 } from "./time.ts";
import { type Files, isOffline, Offline } from "./files.ts";
import { type Change, itemKeyOf, itemOfKey } from "./hub.ts";
import type { ResultWhere as ResultWhereSchema } from "@arroxy/contract/refs";
import { Format } from "@arroxy/contract/plan";
import { actions } from "@arroxy/contract/codes";

// What Library needs of Host: the folder `begin` makes, and the volume
// records its files, offline state and learned name limits key by.  A
// file's path is kept from its volume's mount point, so a share mounted
// again elsewhere still holds it.
export interface LibraryHost {
  readonly ensureFolder: (folder: string, at: Micros, need?: number) => Effect.Effect<FolderState>;
  // Where a folder choice is now: followed to its drive's new mount point,
  // otherwise itself.  Every other call takes a path as given.
  readonly follow: (folder: string) => Effect.Effect<string>;
  // `within`: the file's path from the volume's mount point.
  readonly volumeOf: (file: string) => Effect.Effect<{
    readonly key: string;
    readonly mount: string;
    readonly within: string;
    readonly nameLimit?: number;
  }>;
  // Where a volume is mounted now, undefined while it isn't; `fresh` reads
  // the OS's mount table again rather than a recent read of it.
  readonly mountOf: (volume: string, fresh?: boolean) => Effect.Effect<string | undefined>;
  // The path `within` a volume where it is mounted now, or that path under
  // its last mount point, with its offline hold, while it isn't (`Host.at`).
  readonly at: (
    volume: string,
    within: string,
    at: Micros,
    fresh?: boolean,
  ) => Effect.Effect<
    | { readonly _tag: "mounted"; readonly path: string }
    | { readonly _tag: "offline"; readonly path: string; readonly hold: Hold }
  >;
  // How many changes Host has seen, and a wait until it has seen more
  // (a drive answering again, the mount table changing).
  readonly mountsSeen: () => number;
  readonly untilMountsChange: (since: number) => Effect.Effect<void>;
  // Whether a file is there; offline when its share doesn't answer.
  readonly present: (file: string) => Effect.Effect<"present" | "absent" | "offline">;
  // The volume's name limit becomes at most `bytes`.
  readonly lowerNameLimit: (volume: string, bytes: number) => Effect.Effect<void>;
  // Moves a file to the OS's trash: `no_trash`, the file left in place,
  // when its volume has none, so removing it would delete it for good;
  // fails when the trash refuses it.
  readonly trash: (file: string) => Effect.Effect<"trashed" | "no_trash", unknown>;
  // Marks a delivered file as downloaded from the internet at `link`, as
  // browsers do; never fails.
  readonly markDownloaded: (file: string, link: string) => Effect.Effect<void>;
  // Every call Library makes on files and folders (files.ts).
  readonly files: Files;
}

// What `begin` looks at on the drives, which it records in its first pass
// and answers from in its transaction.
type Looks = Pick<LibraryHost, "ensureFolder" | "follow" | "volumeOf" | "mountOf" | "present">;

// The duplicates choice (ARCHITECTURE.md, Library, "Duplicates is a choice").
export type Duplicates = "skip_present" | "skip_ever_had" | "again";
// What a caller that hasn't resolved the choice gets: Arroxy's shipped value.
const SHIPPED_DUPLICATES: Duplicates = "skip_present";

// A result's state, or an item's for one kind (`state`).
export type ResultState = "present" | "offline" | "being_made" | "not_found" | "deleted" | "none";
// A recorded result's: never being made or none.
export type RecordedState = Exclude<ResultState, "being_made" | "none">;
const precedence: ReadonlyArray<ResultState> = [
  "present",
  "offline",
  "being_made",
  "not_found",
  "deleted",
];
// A result's state from whether it was removed and its media files' states.
const stateFrom = (
  deleted: boolean,
  media: ReadonlyArray<"present" | "offline" | "not_found" | "deleted">,
): RecordedState =>
  deleted
    ? "deleted"
    : media.length === 0 || media.includes("not_found")
      ? "not_found"
      : media.includes("offline")
        ? "offline"
        : "present";

export interface Making {
  readonly task: string;
  readonly epoch: number; // the task's attempt
  // The first epoch whose results are the task's own, 1 unless Download
  // again started a later one: a present result of its own is had in any
  // epoch from it, whatever the duplicates choice, so a Retry for one
  // extra never downloads the media again.
  readonly ownFrom?: number;
  readonly item: { readonly site: string; readonly id: string; readonly link: string };
  readonly catalog: Catalog;
  // The concrete kind the parts make (video, audio, …), never as served:
  // what a result has and what having compares (ARCHITECTURE.md, Library).
  readonly kind: string;
  readonly parts: ReadonlyArray<string>;
  readonly libraryType: string;
  readonly folder: string; // the task's fixed folder once it has a work folder
  readonly need: number; // bytes the steps will write, when the offer says
  // The resolved choice; until Tasks passes it, Arroxy's shipped value.
  readonly duplicates?: Duplicates;
  // The planner's rendering of the names choice, which `begin` checks can
  // fit under the folder, its work folder keeping room for engines' names.
  readonly name?: ReadonlyArray<Segment>;
  readonly work?: string;
  // The result is split into chapters, whose files go below its name as a
  // folder: `begin` keeps the room they need (`FitTo.split`).
  readonly split?: true;
  // The codec Convert makes the picture in, when it does: a result whose
  // picture is in another codec isn't had (ARCHITECTURE.md, Library, "A
  // result has a kind").
  readonly codec?: string;
  // A copy of part of the item, such as a section: never had, so `begin`
  // never answers it `had` but for this epoch's own delivery.
  readonly partCopy?: boolean;
  // An entry's task: the lists it came from and where they put it.
  readonly lists?: ListsOf;
  // The step `begin` gates is the delivery, which names the result's files.
  readonly delivers?: boolean;
}

// What an entry's result owes its lists (ARCHITECTURE.md, Lists;
// ARCHITECTURE.md, Library types).  `origin`: every list on its origin, outermost first, each
// of which takes the library type the result is first delivered under.
// `under`: the list whose folder the result goes under and that folder's
// levels rendered, which place it the first time (`begin`); `name` is then
// rendered below it.  `playlist`: the list whose `.m3u` of the result's
// kind the result joins, made beside the result's files' list folder, or in
// the folder choice when no list placed one, named by the list's title.
// A stored row may also hold `title`, which nothing reads.
export interface ListsOf {
  readonly origin: ReadonlyArray<ItemKey>;
  readonly under?: ListUnder;
  readonly playlist?: { readonly list: ItemKey };
  // The task walking `under`'s list, which a delivery waiting on that
  // list's open day names.
  readonly walk?: string;
}
export interface ListUnder {
  readonly list: ItemKey;
  readonly name: ReadonlyArray<Segment>;
}

// What `placeOf` places: a result's files under the folder choice, an
// entry's under the folder its list keeps there (`under`), named `name`,
// its work folder keeping room for engines' names.
export interface PlaceOf {
  readonly folder: string;
  // Where the folder choice is now (`LibraryHost.follow`), else followed here.
  readonly where?: string;
  readonly libraryType: string;
  readonly under?: ListUnder;
  readonly name?: ReadonlyArray<Segment>;
  readonly work?: string;
  // The name is a folder of a split into chapters' files (`FitTo.split`).
  readonly split?: true;
}
// Where a result's files go, as `begin`, delivery, `plan` and a names
// change all see it (ARCHITECTURE.md, Library, "Library owns every file
// name"): `where`, the folder choice where it is now; `dir`, the
// folder its list keeps under it, or before any entry placed one, the
// list's levels fitted now, which `place` holds for `begin` to place;
// `where` itself under no list's folder.  `name`, when
// one was given: it fitted under `dir`.  `shown`: the list folder's part
// of the path as `plan` shows it, a kept folder as one literal segment, its
// levels before then.  `too_long` when even the shortest rendering can't fit.
export type Placed =
  | {
      readonly _tag: "fits";
      readonly where: string;
      readonly dir: string;
      readonly shown: ReadonlyArray<Segment>;
      readonly place?: ReadonlyArray<string>;
      readonly name?: Extract<Fitted, { readonly _tag: "fits" }>;
    }
  | {
      readonly _tag: "too_long";
      readonly where: string;
      readonly shown: ReadonlyArray<Segment>;
    };

// Where a list's own files go (ARCHITECTURE.md, Library types, "A list's
// own files"): the folder the list keeps under this type and folder
// choice, `under` its levels rendered over the list's own fields, which
// place it when no entry has.
export interface ListTarget {
  readonly list: ItemKey;
  // The list's own link, whose files are marked as from it.
  readonly link?: string;
  readonly libraryType: string;
  readonly folder: string;
  readonly under: ReadonlyArray<Segment>;
}

// What a result's media file holds beside its parts, as the pass that
// made it reported, which a rework starts from.
export interface ResultRecord {
  readonly container?: string;
  readonly embedded?: {
    readonly subtitles: ReadonlyArray<{ readonly language: string; readonly automatic: boolean }>;
    readonly chapters: boolean;
    readonly tags: boolean;
    readonly cover: boolean;
    // The cover was cropped square; one embedded as served has none, and
    // neither has a record from before the shape was kept.
    readonly square?: true;
    // Whether the file holds even loudness's ReplayGain tags, from a pass
    // asked for them; a record from before they were kept says nothing.
    readonly loudness?: boolean;
  };
  readonly cut?: {
    readonly section?: { readonly from: number; readonly to?: number; readonly exact: boolean };
    readonly segments?: ReadonlyArray<{
      readonly start: number;
      readonly end: number;
      readonly category: string;
    }>;
    readonly marked?: ReadonlyArray<{
      readonly start: number;
      readonly end: number;
      readonly category: string;
    }>;
    // The stretches of the item the file kept, after the picture's keyframes
    // moved them from `segments`; a record written before this has none.
    readonly kept?: ReadonlyArray<{ readonly from: number; readonly to?: number }>;
  };
  // Split into chapters: each file's chapter, in order, its file's row's
  // part `chapter:<number>`, and whether the whole file was kept beside.
  readonly split?: {
    readonly chapters: ReadonlyArray<{ readonly number: number; readonly title: string }>;
    readonly whole: boolean;
  };
}

// Whether a result's media file can be remade where it is: its file, on
// its volume now, holding what Library recorded; offline while its volume
// isn't mounted; or why not (ARCHITECTURE.md, Library, "Rework remakes").
export type Reworkable =
  | {
      // `offline`: its volume isn't mounted, so its file is unread.
      readonly _tag: "ready" | "offline";
      readonly path: string; // the media file, where it is now
      readonly parts: ReadonlyArray<string>;
      readonly kind: string;
      readonly libraryType: string;
      readonly partCopy: boolean;
      readonly record: ResultRecord;
      // The picture's codec as the file arrived, when it said.
      readonly codec?: string;
    }
  | {
      readonly _tag: "refused";
      readonly why: "not_found" | "deleted" | "changed" | "other_task" | "split";
    };

// How a rework's replace ended: the new file in place, `kept` naming the
// old one when the trash refused it, so it stays beside the new file;
// refused, the delivered file as it was, since it changed, is gone or its
// result was deleted; `offline` while its volume isn't mounted, the journal
// kept for when it is; `lost` when the remade file went before it moved;
// or failed, which leaves the delivered file as it was.  `replace` alone
// answers `unfinished`: an earlier, revoked replace of the result is in
// place but not finished (a failed read of the remade file, say), which
// Library tries again and finishes at the next start at the latest.
export type Replaced =
  | { readonly _tag: "replaced"; readonly path: string; readonly kept?: string }
  | { readonly _tag: "refused"; readonly why: "changed" | "not_found" | "deleted" }
  | { readonly _tag: "offline" }
  | { readonly _tag: "lost" }
  | {
      readonly _tag: "failed";
      readonly failure: Extract<Failed, { readonly code: "path_too_long" | "engine_error" }>;
    };

// `replace`'s answers: also a hold, `replace_unfinished`, while an earlier,
// revoked replace of the result is in place but unfinished (a failed read
// of the remade file, say), which Library tries again at the hold's
// `until`, thirty seconds on, the wait doubling up to an hour, and at each
// start, so the step goes on by itself.
export type ReplaceAnswer = Replaced | { readonly _tag: "hold"; readonly hold: Hold };

const UNFINISHED_RECHECK = 30 * 1_000_000;
const UNFINISHED_RECHECK_MAX = 3600 * 1_000_000;

// How `finishReplace` left a journal: as `Replaced` says, or `revoked`
// when its rework ended before the remade file was in place, which no task
// reads: dropped, its records following only if a crash had already put the
// file there.  A revoked one whose volume isn't mounted is `offline`, left
// for when it is, which a newer replace of its result waits for too.
type Finished = Replaced | { readonly _tag: "revoked" };

const failedBy = (c: Cause.Cause<unknown>): Replaced => ({
  _tag: "failed",
  failure: { code: "engine_error", params: { engine: "arroxy", output: Cause.pretty(c) } },
});
// Even giving up a replace failed: its journal is left for the next start,
// or, its volume not answering, for when it does.
const givingUp = <A>(e: Effect.Effect<A, unknown>): Effect.Effect<A | Replaced> =>
  e.pipe(
    Effect.catchCause((c) =>
      Cause.hasInterrupts(c)
        ? Effect.interrupt
        : Effect.succeed(isOffline(Cause.squash(c)) ? offline : failedBy(c)),
    ),
  );
const offline: Replaced = { _tag: "offline" };

// A replace's journal row: its paths are from the volume's mount point.
// `old_hash` is what the delivered file must still hold for the replace to
// go on, and `revoked`, set once its rework ended, keeps it from going on.
interface Journal {
  readonly result: string;
  readonly task: string;
  readonly volume: string;
  readonly source: string;
  readonly dest: string;
  readonly old: string;
  readonly old_hash: string;
  readonly new_hash: string;
  readonly revoked: number;
  readonly size: number;
  readonly arrived: string | null;
  readonly record: string;
}

export type Begun =
  // `notFound`: a result the task would have had, whose files weren't
  // found, so it downloads with the notice `result_not_found`.
  // `folder`: the folder choice `begin` fixed; `where`: where it is now,
  // followed to its drive's new mount point, which the task's work
  // folder goes in.
  | {
      readonly _tag: "started";
      readonly folder: string;
      readonly where: string;
      readonly volume: string;
      readonly notFound?: string;
    }
  // `own`: the result this same task delivered, before a crash cut it
  // short.  `present`: its files are where Library recorded them, so the
  // task may add extras beside them; otherwise it makes none.
  | {
      readonly _tag: "had";
      readonly result: string;
      readonly own: boolean;
      readonly present: boolean;
    }
  | { readonly _tag: "hold"; readonly hold: Hold }
  | { readonly _tag: "failed"; readonly failure: Failed };

// One file a delivery moves, as a request names it.  Library names it: the
// result's stem, its `suffix` and the extension of its container, or of the
// work file when it has none.
export interface DeliveryFile {
  readonly output: string;
  readonly parts: ReadonlyArray<string>;
  // In the work folder, which the delivery's `work` names: the path from it.
  readonly from: string;
  readonly suffix?: string; // " 2" for a second file
  // A subtitle track's language tag, its suffix (`.en-US`): cut to its
  // primary subtag when the whole tag wouldn't fit the room the stem kept.
  readonly tag?: string;
  readonly ext?: string; // without the dot
  readonly dir?: string; // a folder beside the stem it goes into, such as `subtitles`
  readonly part?: string; // which of the output's parts, such as one subtitle track
  readonly arrived?: { readonly [k: string]: unknown }; // the quality Media read from it
  readonly name?: string; // a list's own file: its name before the extension, such as `tvshow`
  // One file of a split into chapters, named by its chapter in a folder
  // named after the stem (`chapterName`); its row's part is `chapter:<n>`.
  readonly chapter?: { readonly number: number; readonly of: number; readonly title: string };
}

// A remade file of a rework by its volume's key and its path within it,
// which Library resolves where the volume is mounted.
export interface RemadeFile {
  readonly volume: string;
  readonly within: string;
}

// Whether a remade file belongs to a newer replace, which a journal it was
// left at mustn't remove.
type Keeps = (file: RemadeFile) => boolean;

// A request's file once Library resolved it where its work folder's volume
// is mounted: `at` is where it reads now, `within` its place within
// the volume, which keys the journal and survives the drive coming back at
// another mount point.
export interface WorkFile extends Omit<DeliveryFile, "from"> {
  readonly at: string;
  readonly within: string;
  // A chapter's file name, fitted to the volume's limit when delivered.
  readonly chapterAs?: string;
}

// The files a delivery moved, each where it landed.
export interface Moved {
  readonly files: ReadonlyArray<{
    readonly output: string;
    readonly path: string;
    readonly renamed: boolean; // took a numbered name: the name was taken
  }>;
  // The stem, when the name was shortened to fit: `name_shortened`.
  readonly shortened?: string;
  // The files `deliverBeside` couldn't move, each left in the work folder.
  readonly notMade?: ReadonlyArray<NotMade>;
}
export type Delivered =
  | ({ readonly _tag: "delivered"; readonly result: string } & Moved)
  // A work file is gone and no move of it finished: make it again.
  | { readonly _tag: "missing"; readonly from: string }
  // The folder's volume stopped answering: what was moved stays journaled,
  // and the next delivery takes it up.
  | { readonly _tag: "offline"; readonly folder: string };
// A list's own files delivered into its folder, which make no result.
export type DeliveredToList =
  | ({ readonly _tag: "delivered" } & Moved)
  | { readonly _tag: "missing"; readonly from: string };

// A file a delivery beside a result couldn't move, and the failure or
// hold code why, as an extra not made reports it.
export interface NotMade {
  readonly from: string;
  readonly reason: { readonly code: string; readonly params: { readonly [k: string]: unknown } };
}
const offlineReason = (folder: string): NotMade["reason"] => ({
  code: "folder_offline",
  params: { path: folder },
});

// A file system's refusal, as Node reports it, such as a name too long or
// a volume gone read-only: an error with an errno code from a system call.
const refusedByFiles = (c: Cause.Cause<unknown>) => {
  if (Cause.hasInterrupts(c)) return false;
  const e = Cause.squash(c) as NodeJS.ErrnoException | undefined;
  return typeof e?.code === "string" && typeof e.syscall === "string";
};

const extOf = (f: WorkFile) => `.${f.ext ?? path.extname(f.at).slice(1)}`;
// What a clash number adds to a name.
const CLASH = " (99)";
const suffixOf = (f: WorkFile) => {
  if (f.tag === undefined) return f.suffix ?? "";
  const whole = `.${f.tag}`;
  return Buffer.byteLength(`${whole}${extOf(f)}${CLASH}`) <= SUFFIX_ROOM
    ? whole
    : `.${f.tag.split("-")[0]}`;
};
// Where a file of a result with `stem` goes: beside it, in its folder, or,
// a chapter's, in the folder named after it.
const destOf = (stem: string, f: WorkFile) =>
  f.chapterAs !== undefined
    ? path.join(stem, f.chapterAs)
    : path.join(path.dirname(stem), f.dir ?? "", `${path.basename(stem)}${suffixOf(f)}${extOf(f)}`);
// The part a delivered file's row records: a chapter's number, else the
// parts it holds; `chapterOf` reads the number back, undefined for any
// other row.
const CHAPTER = "chapter:";
const partOf = (f: WorkFile) =>
  f.part ?? (f.chapter === undefined ? f.parts.join(",") : `${CHAPTER}${f.chapter.number}`);
const chapterOf = (part: string) =>
  part.startsWith(CHAPTER) ? Number(part.slice(CHAPTER.length)) : undefined;
const byChapter = (a: { part: string }, b: { part: string }) =>
  (chapterOf(a.part) ?? 0) - (chapterOf(b.part) ?? 0);
// Of a result's media files, those that decide its state: a split one's
// chapters alone, in order, since the whole file beside them is a copy.
const decidingOf = <F extends { readonly part: string }>(media: ReadonlyArray<F>) => {
  const chapters = media.filter((f) => chapterOf(f.part) !== undefined).sort(byChapter);
  return chapters.length > 0 ? chapters : media;
};
// What an OS writes into a folder it shows, which never makes the folder
// another item's.
const osOwn = new Set([".ds_store", "thumbs.db", "desktop.ini"]);

// A media file's picture codec, from the quality recorded as it arrived.
const codecOf = (arrived: string | null): string | undefined => {
  try {
    const v = arrived === null ? undefined : (JSON.parse(arrived) as { videoCodec?: unknown });
    return typeof v?.videoCodec === "string" ? v.videoCodec : undefined;
  } catch {
    return undefined;
  }
};

// A media file's picture quality as its height is named: the shorter side,
// so a vertical 1080 by 1920 video is 1080p, from the quality recorded as it arrived.
const heightOf = (arrived: string | null): number | undefined => {
  try {
    const v =
      arrived === null ? undefined : (JSON.parse(arrived) as { height?: unknown; width?: unknown });
    const sides = [v?.height, v?.width].filter((n): n is number => typeof n === "number");
    return sides.length === 0 ? undefined : Math.min(...sides);
  } catch {
    return undefined;
  }
};

const sameParts = (a: ReadonlyArray<string>, b: ReadonlyArray<string>) =>
  a.length === b.length && [...a].sort().every((p, i) => p === [...b].sort()[i]);

// The key a `same_parts` hold waits on: the item whose parts are being made.
export const makingKey = (site: string, id: string) => `making:${site}/${id}`;

// The shortest a learned name limit goes.
const NAME_FLOOR = 64;
// How many times one delivery may choose its stem again before it gives up.
const CHOICES = 32;
// How long a delivery a quiet volume held up waits before it tries again,
// as a folder's offline hold does.
const RETRY_MS = 30_000;

interface Found {
  readonly id: string;
  readonly task: string | null;
  readonly epoch: number | null;
  readonly deleted: boolean;
  readonly parts: ReadonlyArray<string>;
  // Its main output's files, which alone give it its kind and its state.
  readonly media: ReadonlyArray<{ readonly path: string; readonly volume: string }>;
  // Its picture's codec, as its media file was read when delivered.
  readonly codec?: string;
}

// The filters `selectResults` takes (refs.ts, ResultWhere).
export type ResultWhere = typeof ResultWhereSchema.strict.Type;
// One format a result's media was made from, as the delivery recorded it:
// the parts it carried and the offer's format, or its id alone when the
// offer no longer had it.
export interface StoredFormat {
  readonly parts: ReadonlyArray<string>;
  readonly format: { readonly id: string; readonly [k: string]: unknown };
}
export interface ResultFileView {
  readonly output: string;
  readonly path: string; // where its volume is mounted now, or was last seen
  readonly volume: string;
  readonly size: number;
  readonly hash: string;
  readonly mtime: number; // as Library recorded it, in ms
  readonly state: "present" | "offline" | "not_found" | "deleted";
  readonly arrived?: unknown;
}
// A stored format as the contract's `Format` shows it: the offer's fields
// the contract names, carrying the parts the delivery recorded when the
// offer said none.
const FORMAT_FIELDS = Object.keys(Format.strict.fields).filter(
  (k) => k !== "id" && k !== "carries",
);
const formatView = (f: StoredFormat) => ({
  id: f.format.id,
  carries: Array.isArray(f.format["carries"]) ? f.format["carries"] : f.parts,
  ...Object.fromEntries(
    FORMAT_FIELDS.flatMap((k) => (f.format[k] === undefined ? [] : [[k, f.format[k]]])),
  ),
});
// What removing a result did (`removeResult`): a file it couldn't take
// away is named with why; `revision` is the record's after it.
export type RemovedResult =
  | { readonly _tag: "not_found" }
  | { readonly _tag: "changed_since" | "unchanged" | "removed"; readonly revision: string }
  | {
      readonly _tag: "refused";
      readonly revision: string;
      readonly files: ReadonlyArray<{
        readonly path: string;
        readonly why: "offline" | "refused" | "changed";
      }>;
    };
// One result, as `resultView` reads it for its record.
export interface ResultView {
  readonly id: string;
  readonly item: ItemKey;
  readonly title?: string; // its item's
  readonly kind: string;
  readonly parts: ReadonlyArray<string>;
  readonly partCopy: boolean;
  readonly libraryType: string;
  readonly state: ResultState;
  readonly gone: boolean;
  readonly files: ReadonlyArray<ResultFileView>; // its media first
  readonly formats: ReadonlyArray<StoredFormat>;
  readonly fetched?: { readonly engine: string; readonly identity: string };
  readonly leftOut: ReadonlyArray<string>;
  readonly made: Micros;
  readonly task?: string;
  readonly revision: number;
}

/**
 * The revision a client is shown for a result: the stored one, and while a
 * file is offline or not found, where each file is. A file's presence changes
 * with no write, so a call made at a revision read while a file was missing
 * is refused once the file is back, never acting on a file its sender
 * hadn't seen.
 */
const shownRevision = (v: Pick<ResultView, "revision" | "files">): string =>
  v.files.every((f) => f.state === "present" || f.state === "deleted")
    ? String(v.revision)
    : `${v.revision}:${v.files.map((f) => f.state).join(",")}`;

// ---- Lists and their entries (ARCHITECTURE.md, Lists, "Library keeps every
// list a task found" and "An entry's numbers are fixed")
//
// Library records every list a task finds and every row its listings
// return, kept or not, apart from any task, so a list outlives its task and
// a trial add's listing still numbers the list for a later add.  An entry is
// one place a list holds an item or a list: an item the list holds twice is
// one entry, at its first place.  Decisions about entries and whether a
// list is complete are Tasks'.
//
// An entry's numbers are fixed the first time Arroxy knows each
// (ARCHITECTURE.md, Lists, "An entry's numbers are fixed"), whatever later
// listings of a changed list show (insertions, removals, reorders):
//   * site: the site's own number, as its listing gives it.
//   * date: the day it was published, with a same-day count.  The count is
//     open (absent) until its day is counted, and then counts that day's
//     open entries oldest first in listing order (on a newest-first list
//     the later listed is the older), after the counts the day already has,
//     so an entry found on a day already counted takes the next count.  A
//     day is counted by `fixDays`, which a walk calls when it ends, and, on
//     a newest-first list, by the listing itself once it lists an older day
//     after that day's last row.
//   * place: on a list not newest first, its place among the list's item
//     entries; list entries and every entry of a newest-first list take
//     none.  The first listing that places an entry numbers from 1 in
//     listing order, or, when it began later than the top (a position
//     range), from the row's position among item entries; the places below
//     stay reserved for rows a later listing finds before that first entry,
//     each taking its position while that place is free.  Every other entry
//     takes the place after the highest, in listing order.
// A number first known later, such as a date from an entry probe, is filled
// in then (`fillEntry`).  Listing order is where each entry's first row in
// its latest listing stands: a row repeating it further down, in the same
// batch or a later one of that listing, never moves it.  A listing is one
// pass over the list from where it began, which `noteEntries`' caller names.

// A site's own key for what it serves.
export interface ItemKey {
  readonly site: string;
  readonly id: string;
}

// `date.count` is absent while its day is open.
export interface EntryNumbers {
  readonly site?: string;
  readonly date?: { readonly day: string; readonly count?: number };
  readonly place?: number;
}

// One listed row, in Arroxy's terms, with what it leads to recognized.
export interface ListedRow {
  readonly leadsTo: ItemKey;
  readonly isList: boolean;
  readonly position: number; // 1-based index in the whole list as listed now
  readonly siteNumber?: string;
  readonly date?: string; // RFC 3339 full-date
  readonly title?: string;
  readonly catalog?: Catalog;
  readonly listKind?: string; // a list entry's kind
  readonly tab?: string; // a tab entry's tab
  readonly duration?: number; // ms
  readonly views?: number;
  readonly live?: string;
  // The part kinds its listing knows its item holds, as a post's video's.
  readonly holds?: ReadonlyArray<PartKind>;
}

// A listing's header: the list's own link and kind, whether its
// downloader reports it newest first, and the total only when the site says.
export interface ListFacts {
  readonly link: string;
  readonly kind: string;
  readonly newestFirst: boolean;
  readonly changes?: boolean; // a Mix: different at each listing
  readonly total?: number;
  readonly title?: string;
  readonly catalog?: Catalog;
}

export interface NotedEntry {
  readonly id: string;
  readonly numbers: EntryNumbers;
  readonly isNew: boolean; // recorded by this call
}

export interface EntryRow {
  readonly id: string;
  readonly list: ItemKey;
  readonly leadsTo: ItemKey;
  readonly isList: boolean;
  // The list's own entry, for its own parts (`selfEntry`): it leads to the
  // list itself and has no numbers.
  readonly self: boolean;
  readonly numbers: EntryNumbers;
  readonly listKind?: string;
  readonly tab?: string;
  readonly title?: string;
  readonly catalog: Catalog;
  readonly duration?: number;
  readonly views?: number;
  readonly live?: string;
  readonly gone: boolean; // what it leads to is gone at its site
  readonly firstListed: Micros;
}

export interface ListRow {
  readonly list: ItemKey;
  readonly link: string;
  readonly kind: string;
  readonly changes: boolean;
  readonly newestFirst: boolean;
  readonly total?: number;
  readonly title?: string;
  readonly catalog: Catalog;
  readonly libraryType?: string; // the type it was first delivered under
  readonly firstListed: Micros;
  readonly entries: number; // its entries, its own entry left out
  readonly nested: ReadonlyArray<ItemKey>; // the lists it holds, in entry order
}

// A range of one of an entry's numbers, both ends included, as the
// contract's `Numbered` gives it: a place as an integer, a date as a day,
// the site's number compared as a number when both sides are numbers.
export interface NumberRange {
  readonly by: "site" | "date" | "place";
  readonly from?: string;
  readonly to?: string;
}

interface EntryDb {
  readonly id: string;
  readonly list_site: string;
  readonly list_id: string;
  readonly leads_site: string;
  readonly leads_id: string;
  readonly is_list: number;
  readonly list_kind: string | null;
  readonly tab: string | null;
  readonly site_number: string | null;
  readonly date_day: string | null;
  readonly date_count: number | null;
  readonly place: number | null;
  readonly title: string | null;
  readonly catalog: string;
  readonly duration: number | null;
  readonly views: number | null;
  readonly live: string | null;
  readonly first_listed: number;
  readonly gone: number | null;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const dayOf = (d: string | undefined) => (d !== undefined && DAY.test(d) ? d : null);
const whole = (n: number | undefined) => (n === undefined ? null : Math.max(0, Math.round(n)));

// Stored catalogs are read leniently: one a newer core wrote may hold
// fields this one doesn't know, and only an object is a catalog.
const catalogOf = (json: string): Catalog => {
  try {
    const v: unknown = JSON.parse(json);
    return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Catalog) : {};
  } catch {
    return {};
  }
};

const numbersOf = (e: {
  readonly site_number: string | null;
  readonly date_day: string | null;
  readonly date_count: number | null;
  readonly place: number | null;
}): EntryNumbers => ({
  ...(e.site_number === null ? {} : { site: e.site_number }),
  ...(e.date_day === null
    ? {}
    : { date: { day: e.date_day, ...(e.date_count === null ? {} : { count: e.date_count }) } }),
  ...(e.place === null ? {} : { place: e.place }),
});

const rowOf = (e: EntryDb): EntryRow => ({
  id: e.id,
  list: { site: e.list_site, id: e.list_id },
  leadsTo: { site: e.leads_site, id: e.leads_id },
  isList: e.is_list === 1,
  self: e.leads_site === e.list_site && e.leads_id === e.list_id,
  numbers: numbersOf(e),
  ...(e.list_kind === null ? {} : { listKind: e.list_kind }),
  ...(e.tab === null ? {} : { tab: e.tab }),
  ...(e.title === null ? {} : { title: e.title }),
  catalog: catalogOf(e.catalog),
  ...(e.duration === null ? {} : { duration: e.duration }),
  ...(e.views === null ? {} : { views: e.views }),
  ...(e.live === null ? {} : { live: e.live }),
  gone: e.gone !== null,
  firstListed: e.first_listed,
});

// Whether one of the entry's numbers lies in the range, both ends included.
export const inRange = (e: EntryRow, r: NumberRange): boolean => {
  const cmp = (a: string, b: string) => {
    const x = Number(a);
    const y = Number(b);
    return a.trim() !== "" && b.trim() !== "" && Number.isFinite(x) && Number.isFinite(y)
      ? x - y
      : a < b
        ? -1
        : a > b
          ? 1
          : 0;
  };
  const v =
    r.by === "place"
      ? e.numbers.place?.toString()
      : r.by === "date"
        ? e.numbers.date?.day
        : e.numbers.site;
  if (v === undefined) return false;
  const c = r.by === "date" ? (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0) : cmp;
  return (r.from === undefined || c(v, r.from) >= 0) && (r.to === undefined || c(v, r.to) <= 0);
};

// Records an item with its own link, its catalog fields gaining
// `catalog`'s, which win, so they grow only by addition (`Catalog`,
// @arroxy/engine/values), and tells the hub once committed.
// `gone: "clears"` drops a gone mark, as getting the item proves it is
// there; "keeps" leaves it.
type RecordItem = (
  item: ItemKey,
  link: string,
  catalog: Catalog,
  gone: "clears" | "keeps",
) => Effect.Effect<void, unknown>;

// A result's `library_files` rows with the columns `cols` (qualified by
// `f.`), in the order a user sees them: media first, then each output's
// rows in the order the parts were fetched (the place of the `formats`
// entry whose parts joined by commas are the row's part, which is how a
// post's images and an attached file keep the post's order, whatever their
// names sort as); a row no entry matches (a chapter, a merged file) after
// those, by the number its part carries (`image:10` after `image:2`), then
// by part and path.  The entries are listed once and joined, not looked up
// per row, so a post of thousands of files costs one pass.
const filesOrdered = <A extends object>(sql: SqlClient.SqlClient, result: string, cols: string) =>
  sql<A>`WITH o AS (
      SELECT min(j.key) AS k,
        (SELECT group_concat(p.value, ',' ORDER BY p.key) FROM json_each(j.value, '$.parts') p) AS part
      FROM library_results r, json_each(r.formats) j WHERE r.id = ${result} GROUP BY 2)
    SELECT ${sql.literal(cols)} FROM library_files f LEFT JOIN o ON o.part = f.part
    WHERE f.result = ${result}
    ORDER BY f.output = 'media' DESC, f.output, o.k NULLS LAST,
      CAST(substr(f.part, instr(f.part, ':') + 1) AS INTEGER), f.part, f.path`;

// The key a `day_open` hold waits on: Library counted some day of the list.
export const daysKey = (list: ItemKey) => `days:${list.site}/${list.id}`;

// `onKey` wakes the deliveries held on a list's open day once Library counts
// one of its days; Library passes it a wake that comes once the change commits.
// `recordItem` records a list's item, as Library records every item.
// `entryChanged` tells the hub of an entry's row once committed.
const makeLists = (
  sql: SqlClient.SqlClient,
  onKey: (key: string) => Effect.Effect<void>,
  recordItem: RecordItem,
  entryChanged: (id: string) => Effect.Effect<void>,
) => {
  const entryCols = sql.literal(`e.id, e.list_site, e.list_id, e.leads_site, e.leads_id,
    e.is_list, e.list_kind, e.tab, e.site_number, e.date_day, e.date_count, e.place, e.title,
    e.catalog, e.duration, e.views, e.live, e.first_listed, i.gone`);

  const listRow = (list: ItemKey) =>
    Effect.map(
      sql<{ newest_first: number; first_place: number | null; first_listed: number }>`
        SELECT newest_first, first_place, first_listed FROM library_lists
        WHERE site = ${list.site} AND id = ${list.id}`,
      (r) => r[0],
    );

  const mustList = (list: ItemKey) =>
    Effect.flatMap(listRow(list), (l) =>
      l === undefined
        ? Effect.die(new Error(`list ${list.site}/${list.id} recorded before noteList`))
        : Effect.succeed(l),
    );

  const nextRecorded = (list: ItemKey) =>
    Effect.map(
      sql<{ n: number }>`SELECT COALESCE(MAX(recorded), 0) + 1 AS n FROM library_entries
        WHERE list_site = ${list.site} AND list_id = ${list.id}`,
      (r) => r[0]!.n,
    );

  // Counts `day`'s open entries oldest first in listing order, after the
  // counts the day already has.
  const countDay = (list: ItemKey, day: string, newestFirst: boolean) =>
    Effect.gen(function* () {
      const max = (yield* sql<{ m: number }>`
        SELECT COALESCE(MAX(date_count), 0) AS m FROM library_entries
        WHERE list_site = ${list.site} AND list_id = ${list.id} AND date_day = ${day}`)[0]!.m;
      const open = yield* sql<{ id: string; last_position: number | null; recorded: number }>`
        SELECT id, last_position, recorded FROM library_entries
        WHERE list_site = ${list.site} AND list_id = ${list.id} AND date_day = ${day}
          AND date_count IS NULL`;
      const pos = (e: { last_position: number | null; recorded: number }) =>
        e.last_position ?? Number.MAX_SAFE_INTEGER;
      const order = [...open].sort(
        (a, b) => (newestFirst ? pos(b) - pos(a) : pos(a) - pos(b)) || a.recorded - b.recorded,
      );
      for (const [i, e] of order.entries()) {
        yield* sql`UPDATE library_entries SET date_count = ${max + i + 1} WHERE id = ${e.id}`;
        yield* entryChanged(e.id);
      }
    });

  const openDays = (list: ItemKey, through?: string) =>
    Effect.map(
      sql<{ date_day: string }>`
        SELECT DISTINCT date_day FROM library_entries
        WHERE list_site = ${list.site} AND list_id = ${list.id}
          AND date_day IS NOT NULL AND date_count IS NULL
          AND (${through ?? null} IS NULL OR date_day >= ${through ?? null})`,
      (r) => r.map((d) => d.date_day),
    );

  const fixDays = (list: ItemKey, through?: string): Effect.Effect<void, unknown> =>
    sql.withTransaction(
      Effect.gen(function* () {
        const l = yield* listRow(list);
        if (l === undefined) return;
        for (const day of yield* openDays(list, through))
          yield* countDay(list, day, l.newest_first === 1);
      }),
    );

  // A row's position among the list's item entries: its position less the
  // list entries this or an earlier listing put before it.
  const itemPosition = (list: ItemKey, position: number) =>
    Effect.map(
      sql<{ n: number }>`SELECT COUNT(*) AS n FROM library_entries
        WHERE list_site = ${list.site} AND list_id = ${list.id} AND is_list = 1
          AND last_position < ${position}`,
      (r) => Math.max(1, position - r[0]!.n),
    );

  const highestPlace = (list: ItemKey) =>
    Effect.map(
      sql<{ m: number }>`SELECT COALESCE(MAX(place), 0) AS m FROM library_entries
        WHERE list_site = ${list.site} AND list_id = ${list.id}`,
      (r) => r[0]!.m,
    );

  // The place a new item entry takes on a list not newest first (see the
  // section's comment).  `firstPlace` is the list's, undefined until an
  // entry is placed, which this call then records.
  const placeFor = (
    list: ItemKey,
    row: ListedRow,
    firstPlace: number | null,
    fromTop: boolean,
  ): Effect.Effect<number, unknown> =>
    Effect.gen(function* () {
      const q = yield* itemPosition(list, row.position);
      if (firstPlace === null) {
        const p = fromTop ? 1 : q;
        yield* sql`UPDATE library_lists SET first_place = ${p}
          WHERE site = ${list.site} AND id = ${list.id}`;
        return p;
      }
      if (q < firstPlace) {
        const first = (yield* sql<{ last_position: number | null }>`
          SELECT last_position FROM library_entries
          WHERE list_site = ${list.site} AND list_id = ${list.id} AND place = ${firstPlace}`)[0];
        const before = first?.last_position != null && row.position < first.last_position;
        const taken = yield* sql`SELECT 1 FROM library_entries
          WHERE list_site = ${list.site} AND list_id = ${list.id} AND place = ${q}`;
        if (before && taken.length === 0) return q;
      }
      return (yield* highestPlace(list)) + 1;
    });

  const byLeads = (list: ItemKey, to: ItemKey) =>
    Effect.map(
      sql<EntryDb>`SELECT ${entryCols} FROM library_entries e
        LEFT JOIN library_items i ON i.site = e.leads_site AND i.id = e.leads_id
        WHERE e.list_site = ${list.site} AND e.list_id = ${list.id}
          AND e.leads_site = ${to.site} AND e.leads_id = ${to.id}`,
      (r) => r[0],
    );

  const byId = (id: string) =>
    Effect.map(
      sql<EntryDb>`SELECT ${entryCols} FROM library_entries e
        LEFT JOIN library_items i ON i.site = e.leads_site AND i.id = e.leads_id
        WHERE e.id = ${id}`,
      (r) => r[0],
    );

  // Fills in what an entry lacks; views and whether it is live follow the
  // latest word, since they change at the site.  Never a number it has.
  const fill = (
    id: string,
    f: {
      readonly siteNumber?: string;
      readonly date?: string;
      readonly title?: string;
      readonly catalog?: Catalog;
      readonly duration?: number;
      readonly listKind?: string;
      readonly tab?: string;
      readonly views?: number;
      readonly live?: string;
    },
  ) =>
    sql`UPDATE library_entries SET
      site_number = COALESCE(site_number, ${f.siteNumber ?? null}),
      date_day = COALESCE(date_day, ${dayOf(f.date)}),
      title = COALESCE(title, ${f.title ?? null}),
      catalog = json_patch(${JSON.stringify(f.catalog ?? {})}, catalog),
      duration = COALESCE(duration, ${whole(f.duration)}),
      list_kind = COALESCE(list_kind, ${f.listKind ?? null}),
      tab = COALESCE(tab, ${f.tab ?? null}),
      views = COALESCE(${whole(f.views)}, views),
      live = COALESCE(${f.live ?? null}, live)
      WHERE id = ${id}`;

  return {
    // Records a list as its latest listing describes it: its header's facts
    // follow that listing, while the type it was first delivered under, its
    // places and when it was first listed stay.  Its catalog fields gain
    // the listing's, which win.  Before `noteEntries` and `selfEntry`.
    noteList: (list: ItemKey, facts: ListFacts, at: Micros): Effect.Effect<void, unknown> =>
      sql.withTransaction(
        Effect.gen(function* () {
          // A listing tells nothing of whether the list is gone at its site.
          yield* recordItem(list, facts.link, facts.catalog ?? {}, "keeps");
          yield* sql`
            INSERT INTO library_lists (site, id, kind, changes, newest_first, total, title, first_listed)
            VALUES (${list.site}, ${list.id}, ${facts.kind}, ${facts.changes === true ? 1 : 0},
              ${facts.newestFirst ? 1 : 0}, ${whole(facts.total)}, ${facts.title ?? null}, ${at})
            ON CONFLICT (site, id) DO UPDATE SET kind = excluded.kind, changes = excluded.changes,
              newest_first = excluded.newest_first, total = excluded.total,
              title = COALESCE(excluded.title, library_lists.title)`;
        }),
      ),

    // Records one batch of a listing, its rows in listing order: each row
    // not recorded yet becomes an entry with its numbers, a known one gets
    // what it lacked filled in, and on a newest-first list each day the
    // batch lists past is counted.  Returns every row's entry in the rows'
    // order, a row that repeats an entry (an item listed twice) answering
    // that entry.  `listing` describes the listing the batch belongs to:
    // `id`, the same for every batch of one listing of this list, a
    // listing resumed from its cursor included, and for no other listing,
    // so an entry's position in the listing is that of its first row in it,
    // whichever batch holds that row; `fromTop`, whether the listing began
    // at the list's first row with no position range applied at the site.  Idempotent: a batch listed again records
    // nothing new.  One transaction.
    noteEntries: (
      list: ItemKey,
      rows: ReadonlyArray<ListedRow>,
      at: Micros,
      listing: { readonly id: string; readonly fromTop: boolean },
    ): Effect.Effect<ReadonlyArray<NotedEntry>, unknown> =>
      Effect.tap(
        sql.withTransaction(
          Effect.gen(function* () {
            const l = yield* mustList(list);
            let firstPlace = l.first_place;
            // Where this listing puts each entry it shows again, at its first
            // row in the listing, before any new row is placed against it.
            for (const r of rows)
              yield* sql`UPDATE library_entries
              SET last_position = ${r.position}, last_listing = ${listing.id}
              WHERE list_site = ${list.site} AND list_id = ${list.id}
                AND leads_site = ${r.leadsTo.site} AND leads_id = ${r.leadsTo.id}
                AND last_listing IS NOT ${listing.id}`;
            const noted: Array<{ readonly id: string; readonly isNew: boolean }> = [];
            for (const r of rows) {
              const known = yield* byLeads(list, r.leadsTo);
              if (known !== undefined) {
                yield* fill(known.id, r);
                noted.push({ id: known.id, isNew: false });
                continue;
              }
              const place =
                !r.isList && l.newest_first === 0
                  ? yield* placeFor(list, r, firstPlace, listing.fromTop)
                  : null;
              if (place !== null && firstPlace === null) firstPlace = place;
              const id = randomId("e");
              yield* sql`
              INSERT INTO library_entries (id, list_site, list_id, leads_site, leads_id, is_list,
                recorded, list_kind, tab, site_number, date_day, place, first_position,
                last_position, last_listing, title, catalog, duration, views, live, first_listed)
              VALUES (${id}, ${list.site}, ${list.id}, ${r.leadsTo.site}, ${r.leadsTo.id},
                ${r.isList ? 1 : 0}, ${yield* nextRecorded(list)}, ${r.listKind ?? null},
                ${r.tab ?? null}, ${r.siteNumber ?? null}, ${dayOf(r.date)}, ${place},
                ${r.position}, ${r.position}, ${listing.id}, ${r.title ?? null},
                ${JSON.stringify(r.catalog ?? {})},
                ${whole(r.duration)}, ${whole(r.views)}, ${r.live ?? null}, ${at})`;
              noted.push({ id, isNew: true });
            }
            if (l.newest_first === 1) {
              // A day is past once an older day is listed after its last row
              // in this batch, so a pinned old row at the top passes no day.
              const days: Array<string | null> = [];
              for (const n of noted) days.push((yield* byId(n.id))?.date_day ?? null);
              for (const day of yield* openDays(list)) {
                const last = days.lastIndexOf(day);
                if (days.some((d, i) => i > last && d !== null && d < day))
                  yield* countDay(list, day, true);
              }
            }
            const out: Array<NotedEntry> = [];
            for (const n of noted) {
              out.push({ ...n, numbers: numbersOf((yield* byId(n.id))!) });
              yield* entryChanged(n.id);
            }
            return out as ReadonlyArray<NotedEntry>;
          }),
        ),
        () => onKey(daysKey(list)),
      ),

    // Fills in what an entry lacked, as its entry probe learned it: a date
    // it had none of becomes its date, its count open until its day is
    // counted.  Never changes a number it has.  Answers its numbers, or
    // undefined for an entry Library never recorded.
    fillEntry: (
      id: string,
      facts: {
        readonly date?: string;
        readonly title?: string;
        readonly catalog?: Catalog;
        readonly duration?: number;
      },
    ): Effect.Effect<EntryNumbers | undefined, unknown> =>
      sql.withTransaction(
        Effect.gen(function* () {
          yield* fill(id, facts);
          const e = yield* byId(id);
          if (e === undefined) return undefined;
          yield* entryChanged(id);
          return numbersOf(e);
        }),
      ),

    // Counts the list's open days (see the section's comment): every one,
    // as when a walk ends, or with `through`, that day and every later one,
    // as when a name needs that day's count.  A list Library doesn't keep
    // has none.
    fixDays: (list: ItemKey, through?: string) =>
      Effect.tap(fixDays(list, through), () => onKey(daysKey(list))),

    // The list's own entry, for the parts of an item that also has entries
    // (a post with images and an embedded video): the same entry at every
    // call.  It has no numbers and isn't among the list's counted entries.
    selfEntry: (list: ItemKey): Effect.Effect<string, unknown> =>
      sql.withTransaction(
        Effect.gen(function* () {
          const l = yield* mustList(list);
          const known = yield* byLeads(list, list);
          if (known !== undefined) return known.id;
          const id = randomId("e");
          yield* sql`
            INSERT INTO library_entries (id, list_site, list_id, leads_site, leads_id, is_list,
              recorded, first_listed)
            VALUES (${id}, ${list.site}, ${list.id}, ${list.site}, ${list.id}, 0,
              ${yield* nextRecorded(list)}, ${l.first_listed})`;
          yield* entryChanged(id);
          return id;
        }),
      ),

    entry: (id: string): Effect.Effect<EntryRow | undefined, unknown> =>
      Effect.map(byId(id), (e) => (e === undefined ? undefined : rowOf(e))),

    // Whether every entry `ids` names has a date among its numbers; one
    // the library doesn't have has none.
    allDated: (ids: ReadonlyArray<string>) =>
      Effect.map(
        sql<{ none: number }>`SELECT NOT EXISTS (
            SELECT 1 FROM json_each(${JSON.stringify(ids)}) j
            LEFT JOIN library_entries e ON e.id = j.value
            WHERE e.date_day IS NULL) AS none`,
        (r) => r[0]!.none === 1,
      ),

    // The list's entries in entry-number order: its own entry first, then
    // by place, then newest first by date and count, then in the order
    // recorded.  `leadsTo` keeps the one leading to that item or list,
    // `isList` list entries or item entries, `number` those whose number
    // lies in the range.
    entriesOf: (
      list: ItemKey,
      where: {
        readonly leadsTo?: ItemKey;
        readonly isList?: boolean;
        readonly number?: NumberRange;
      } = {},
    ): Effect.Effect<ReadonlyArray<EntryRow>, unknown> =>
      Effect.gen(function* () {
        const rows = yield* sql<EntryDb>`SELECT ${entryCols} FROM library_entries e
          LEFT JOIN library_items i ON i.site = e.leads_site AND i.id = e.leads_id
          WHERE e.list_site = ${list.site} AND e.list_id = ${list.id}
            AND (${where.leadsTo?.site ?? null} IS NULL
              OR (e.leads_site = ${where.leadsTo?.site ?? null} AND e.leads_id = ${where.leadsTo?.id ?? null}))
            AND (${where.isList === undefined ? null : where.isList ? 1 : 0} IS NULL
              OR e.is_list = ${where.isList === undefined ? null : where.isList ? 1 : 0})
          ORDER BY (e.leads_site = e.list_site AND e.leads_id = e.list_id) DESC,
            e.place IS NULL, e.place, e.date_day IS NULL, e.date_day DESC,
            e.date_count IS NULL, e.date_count DESC, e.recorded`;
        const all = rows.map(rowOf);
        const range = where.number;
        return range === undefined ? all : all.filter((e) => inRange(e, range));
      }),

    // Every entry, in any list, that leads to `item`, oldest recorded first;
    // with `own`, a list's own entry too when `item` is that list.
    entriesLeadingTo: (
      item: ItemKey,
      own = false,
    ): Effect.Effect<ReadonlyArray<EntryRow>, unknown> =>
      Effect.map(
        sql<EntryDb>`SELECT ${entryCols} FROM library_entries e
          LEFT JOIN library_items i ON i.site = e.leads_site AND i.id = e.leads_id
          WHERE e.leads_site = ${item.site} AND e.leads_id = ${item.id}
            AND (${own ? 1 : 0} = 1 OR NOT (e.list_site = e.leads_site AND e.list_id = e.leads_id))
          ORDER BY e.first_listed, e.recorded`,
        (rows) => rows.map(rowOf),
      ),

    // A list Library keeps, with how many entries it has and the lists it
    // holds; undefined for one it doesn't.
    listOf: (list: ItemKey): Effect.Effect<ListRow | undefined, unknown> =>
      Effect.gen(function* () {
        const l = (yield* sql<{
          kind: string;
          changes: number;
          newest_first: number;
          total: number | null;
          title: string | null;
          library_type: string | null;
          first_listed: number;
          link: string;
          catalog: string;
        }>`SELECT l.kind, l.changes, l.newest_first, l.total, l.title, l.library_type,
            l.first_listed, i.link, i.catalog
          FROM library_lists l JOIN library_items i ON i.site = l.site AND i.id = l.id
          WHERE l.site = ${list.site} AND l.id = ${list.id}`)[0];
        if (l === undefined) return undefined;
        const n = (yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM library_entries
          WHERE list_site = ${list.site} AND list_id = ${list.id}
            AND NOT (leads_site = list_site AND leads_id = list_id)`)[0]!.n;
        const nested = yield* sql<{ leads_site: string; leads_id: string }>`
          SELECT leads_site, leads_id FROM library_entries
          WHERE list_site = ${list.site} AND list_id = ${list.id} AND is_list = 1
          ORDER BY recorded`;
        return {
          list,
          link: l.link,
          kind: l.kind,
          changes: l.changes === 1,
          newestFirst: l.newest_first === 1,
          ...(l.total === null ? {} : { total: l.total }),
          ...(l.title === null ? {} : { title: l.title }),
          catalog: catalogOf(l.catalog),
          ...(l.library_type === null ? {} : { libraryType: l.library_type }),
          firstListed: l.first_listed,
          entries: n,
          nested: nested.map((e) => ({ site: e.leads_site, id: e.leads_id })),
        } satisfies ListRow;
      }),

    // The library type the list was first delivered under, which every
    // later task of the list takes (ARCHITECTURE.md, Library types).
    listType: (list: ItemKey): Effect.Effect<string | undefined, unknown> =>
      Effect.map(
        sql<{ library_type: string | null }>`SELECT library_type FROM library_lists
          WHERE site = ${list.site} AND id = ${list.id}`,
        (r) => r[0]?.library_type ?? undefined,
      ),

    // Records that something of the list was delivered under `libraryType`;
    // only the first such call sets the list's type, and says so.
    setType: (list: ItemKey, libraryType: string): Effect.Effect<boolean, unknown> =>
      Effect.map(
        sql`UPDATE library_lists SET library_type = ${libraryType}
          WHERE site = ${list.site} AND id = ${list.id} AND library_type IS NULL RETURNING site`,
        (r) => r.length > 0,
      ),
  };
};

// `onKey` emits an event key, which wakes the steps held on it; Library calls
// it once the change it tells of commits.
// `platform`: the OS whose whole-path limit names fit, the core's own.
// `publish` logs Library's changes on the hub; Library calls it once what
// it tells is committed.  `siteKeys`: the site keys a site filter's words
// pick (sites.ts, `siteKeysOf`).
export const makeLibrary = (
  sql: SqlClient.SqlClient,
  host: LibraryHost,
  onKey: (key: string) => Effect.Effect<void>,
  publish: (c: Change) => Effect.Effect<void>,
  siteKeys: (words: ReadonlyArray<string>) => ReadonlySet<string>,
  platform: NodeJS.Platform = process.platform,
) => {
  const disk = host.files;
  const wake = (key: string) => sql.afterCommit(onKey(key));
  // Counts what the library has changed, so an answer read from it (`hadIn`)
  // is kept until the next change.
  let version = 0;
  const hadMemo = new Map<string, { readonly version: number; readonly had: number }>();
  const changed = (c: Change) =>
    sql.afterCommit(
      Effect.suspend(() => {
        version += 1;
        return publish(c);
      }),
    );
  const itemChanged = (item: ItemKey) => changed({ type: "item", key: itemKeyOf(item) });
  const recordItem: RecordItem = (item, link, catalog, gone) =>
    Effect.andThen(
      sql`INSERT INTO library_items (site, id, link, catalog)
        VALUES (${item.site}, ${item.id}, ${link}, ${JSON.stringify(catalog)})
        ON CONFLICT (site, id) DO UPDATE SET link = excluded.link,
          catalog = json_patch(library_items.catalog, excluded.catalog),
          gone = CASE WHEN ${gone === "clears" ? 1 : 0} THEN NULL ELSE library_items.gone END`,
      itemChanged(item),
    );
  // A file's modification time as library_files records it; fails when
  // nothing is there.
  const mtimeOf = (file: string) =>
    Effect.flatMap(disk.stat(file), (s) =>
      s === undefined ? Effect.fail(new Error(`no file at ${file}`)) : Effect.succeed(s.mtime),
    );

  // A result's main output's files, which alone give it its state.
  // A result's media files, which give it its state: a split one's
  // chapters alone, in order, since the whole file beside them is a copy.
  const mediaOf = (result: string) =>
    Effect.map(
      sql<{
        path: string;
        volume: string;
        part: string;
      }>`SELECT path, volume, part FROM library_files WHERE result = ${result} AND output = 'media'`,
      (rows) => {
        return decidingOf(rows).map((r) => ({
          path: r.path,
          volume: r.volume,
        }));
      },
    );
  // Every result of the kind, deleted ones included, newest first; part
  // copies only with `copies`.
  const resultsOf = (site: string, id: string, kind: string, copies = false) =>
    Effect.gen(function* () {
      const rows = yield* sql<{
        id: string;
        task: string | null;
        epoch: number | null;
        deleted: number | null;
      }>`
        SELECT id, task, epoch, deleted FROM library_results
        WHERE item_site = ${site} AND item_id = ${id} AND kind = ${kind}
          AND (part_copy = 0 OR ${copies ? 1 : 0} = 1)
        ORDER BY made DESC`;
      return yield* Effect.forEach(rows, (r) =>
        Effect.gen(function* () {
          const parts = yield* sql<{
            part: string;
          }>`SELECT part FROM library_result_parts WHERE result = ${r.id}`;
          const media = yield* mediaOf(r.id);
          const arrived = yield* sql<{ arrived: string | null }>`
            SELECT arrived FROM library_files WHERE result = ${r.id} AND output = 'media'
            LIMIT 1`;
          const codec = codecOf(arrived[0]?.arrived ?? null);
          return {
            id: r.id,
            task: r.task,
            epoch: r.epoch,
            deleted: r.deleted !== null,
            parts: parts.map((p) => p.part),
            media,
            ...(codec === undefined ? {} : { codec }),
          } satisfies Found;
        }),
      );
    });

  // One result as its record shows it (ARCHITECTURE.md, Library, "Arroxy
  // records every result per item"): its state by `stateOf`'s rule, each
  // file where its volume is mounted now or was last seen, with its own
  // state, and the item's title and gone mark.
  const resultView = (id: string) =>
    Effect.gen(function* () {
      const r = (yield* sql<{
        item_site: string;
        item_id: string;
        kind: string;
        part_copy: number;
        library_type: string;
        task: string | null;
        made: number;
        deleted: number | null;
        engine: string | null;
        identity: string | null;
        formats: string;
        left_out: string;
        revision: number;
        catalog: string;
        gone: number | null;
      }>`
        SELECT r.item_site, r.item_id, r.kind, r.part_copy, r.library_type, r.task, r.made,
          r.deleted, r.engine, r.identity, r.formats, r.left_out, r.revision, i.catalog, i.gone
        FROM library_results r
        JOIN library_items i ON i.site = r.item_site AND i.id = r.item_id
        WHERE r.id = ${id}`)[0];
      if (r === undefined) return undefined;
      const parts = (yield* sql<{ part: string }>`
        SELECT part FROM library_result_parts WHERE result = ${id} ORDER BY part`).map(
        (p) => p.part,
      );
      const rows = yield* filesOrdered<{
        output: string;
        path: string;
        volume: string;
        size: number;
        hash: string;
        mtime: number;
        arrived: string | null;
        part: string;
      }>(sql, id, "f.output, f.path, f.volume, f.size, f.hash, f.mtime, f.arrived, f.part");
      const deleted = r.deleted !== null;
      const files: Array<ResultFileView> = [];
      for (const f of rows) {
        files.push({
          output: f.output,
          path: (yield* host.at(f.volume, f.path, 0, false)).path,
          volume: f.volume,
          size: f.size,
          hash: f.hash,
          mtime: f.mtime,
          state: deleted ? "deleted" : yield* fileState(f),
          ...(f.arrived === null ? {} : { arrived: JSON.parse(f.arrived) as unknown }),
        });
      }
      const media = rows.flatMap((r, i) =>
        r.output === "media" ? [{ part: r.part, state: files[i]!.state }] : [],
      );
      const state = stateFrom(
        deleted,
        decidingOf(media).map((f) => f.state),
      );
      const catalog = catalogOf(r.catalog);
      return {
        id,
        item: { site: r.item_site, id: r.item_id },
        ...(typeof catalog.title === "string" ? { title: catalog.title } : {}),
        kind: r.kind,
        parts,
        partCopy: r.part_copy === 1,
        libraryType: r.library_type,
        state,
        gone: r.gone !== null,
        files,
        formats: JSON.parse(r.formats) as ReadonlyArray<StoredFormat>,
        ...(r.engine === null || r.identity === null
          ? {}
          : { fetched: { engine: r.engine, identity: r.identity } }),
        leftOut: JSON.parse(r.left_out) as ReadonlyArray<string>,
        made: r.made,
        ...(r.task === null ? {} : { task: r.task }),
        revision: r.revision,
      } satisfies ResultView;
    });

  const best = (states: ReadonlyArray<ResultState>): ResultState =>
    precedence.find((s) => states.includes(s)) ?? "none";

  // A journal's paths are kept from their volume's mount point, as
  // `library_files` keeps its own, so a drive that comes back at another one
  // is found again: `source`, the work file, on its own volume; `dest`
  // and `was` on the row's `volume`.
  const keyed = (file: string) =>
    Effect.map(host.volumeOf(path.dirname(file)), (v) => ({
      volume: v.key,
      within: path.join(v.within, path.basename(file)),
    }));
  const withinOf = (file: string) => Effect.map(keyed(file), (k) => k.within);
  // A work file's key in the journal: its place within its volume, which the
  // request's work folder gave (`within`; a playlist's temporary file takes
  // it from `volumeOf`), never where the file reads now,
  // which names the root volume while its drive is away and the old mount
  // point just after it came back.
  type Src = Pick<WorkFile, "within">;
  // A path within a volume, where it is mounted now; `Offline` while the
  // volume isn't, so what is journaled on it is kept for when it is.
  const mountOrOffline = (volume: string, within: string) =>
    Effect.gen(function* () {
      const r = yield* host.at(volume, within, 0, true);
      if (r._tag === "mounted") return r.path;
      return yield* Effect.fail(new Offline({ path: r.path }));
    });

  const markMoved = (task: string, f: Src) =>
    Effect.gen(function* () {
      const source = f.within;
      yield* sql`UPDATE library_making_files SET moved = 1, was = NULL
        WHERE task = ${task} AND source = ${source}`;
    });
  // A reservation that won't be moved to: a fresh one goes; a placed file's
  // move to a new stem goes back to the name it is at.
  const unreserve = (task: string, f: Src, was: string | null) =>
    Effect.gen(function* () {
      const source = f.within;
      if (was === null) {
        yield* sql`DELETE FROM library_making_files WHERE task = ${task} AND source = ${source}`;
        return;
      }
      const back = yield* withinOf(was);
      yield* sql`UPDATE library_making_files SET dest = ${back}, was = NULL, moved = 1, placeholder = 0
        WHERE task = ${task} AND source = ${source}`;
    });

  // The names in `dir` a delivery may not take, as clashes compare them:
  // what is there and what deliveries reserved there, under any spelling of
  // `dir` a clash takes for the same (`C:\Videos`, `c:\videos`).
  const takenIn = (dir: string) =>
    Effect.gen(function* () {
      const there = yield* disk.readdir(dir);
      const v = yield* host.volumeOf(dir);
      const key = clashKey(path.join(v.within));
      const reserved = (yield* sql<{
        dest: string;
      }>`SELECT dest FROM library_making_files WHERE volume = ${v.key}`)
        .map((r) => r.dest)
        .filter((d) => clashKey(path.dirname(d)) === key)
        .map((d) => path.basename(d));
      return new Set([...there, ...reserved].map(clashKey));
    });

  // The link whose files are marked as downloaded from the internet
  // (`markDownloaded`): any but a file on the user's own disk.
  const markedFrom = (link: string | undefined) =>
    link !== undefined && !/^file:/i.test(link) ? link : undefined;
  const itemLinkOf = (key: ItemKey) =>
    Effect.map(
      sql<{
        link: string;
      }>`SELECT link FROM library_items WHERE site = ${key.site} AND id = ${key.id}`,
      (r) => markedFrom(r[0]?.link),
    );

  // One change at a time per result: removing it, replacing its media, or
  // delivering an extra beside it, so none reads files another moves.
  const resultLocks = new Map<string, Semaphore.Semaphore>();
  const inResult =
    (result: string) =>
    <A, E, R>(e: Effect.Effect<A, E, R>) => {
      let lock = resultLocks.get(result);
      if (lock === undefined) {
        lock = Semaphore.makeUnsafe(1);
        resultLocks.set(result, lock);
      }
      return lock.withPermits(1)(e);
    };

  // One stem is chosen at a time per folder: its names are checked free and
  // reserved for every file of the group before another delivery looks.
  // A folder is the volume and the path within it, wherever it is mounted.
  const dirLocks = new Map<string, Semaphore.Semaphore>();
  const inDir =
    (dir: string) =>
    <A, E, R>(e: Effect.Effect<A, E, R>) =>
      Effect.flatMap(host.volumeOf(dir), (v) => {
        const key = `${v.key}\0${clashKey(path.join(v.within))}`;
        let lock = dirLocks.get(key);
        if (lock === undefined) {
          lock = Semaphore.makeUnsafe(1);
          dirLocks.set(key, lock);
        }
        return lock.withPermits(1)(e);
      });

  // Where a file of a delivery is, as its journal row and the disk say.
  interface Row {
    readonly dest: string;
    readonly hash: string;
    readonly size: number;
    readonly placeholder: number;
    readonly moved: number;
    readonly was: string | null;
  }
  // Its paths where their volume is mounted now; `Offline` while it isn't.
  const rowOf = (task: string, f: Src) =>
    Effect.gen(function* () {
      const source = f.within;
      const r = (yield* sql<Row & { volume: string }>`
        SELECT volume, dest, hash, size, placeholder, moved, was FROM library_making_files
        WHERE task = ${task} AND source = ${source}`)[0];
      if (r === undefined) return undefined;
      return {
        ...r,
        dest: yield* mountOrOffline(r.volume, r.dest),
        was: r.was === null ? null : yield* mountOrOffline(r.volume, r.was),
      } satisfies Row & { volume: string };
    });
  // A file of the group: `at`, the name it is placed at, or its work file
  // while it is placed nowhere; its hash, taken once per delivery.
  interface Member {
    readonly f: WorkFile;
    at: string;
    placed: boolean;
    readonly hash: string;
    readonly size: number;
  }

  // Finishes the move a journal row records, as a crash may have left it,
  // and answers where the file is: placed at its name, or loose at its
  // work file (or at the name it was moving from); `missing` when it is
  // nowhere.
  const settleMove = (task: string, f: WorkFile) =>
    Effect.gen(function* () {
      const r = yield* rowOf(task, f);
      if (r !== undefined) {
        const from = r.was ?? f.at;
        const st = yield* disk.stat(r.dest);
        const holds =
          st !== undefined &&
          (r.moved === 1 || (st.size === r.size && (yield* disk.hash(r.dest)) === r.hash));
        if (holds) {
          // The source of a finished link goes; a rename left none.
          yield* disk.remove(from);
          if (r.moved === 0 || r.was !== null) yield* markMoved(task, f);
          return { at: r.dest, placed: true, hash: r.hash, size: r.size } as const;
        }
        if (
          r.placeholder === 1 &&
          st !== undefined &&
          st.size === 0 &&
          (yield* disk.exists(from))
        ) {
          yield* disk.rename(from, r.dest);
          yield* markMoved(task, f);
          return { at: r.dest, placed: true, hash: r.hash, size: r.size } as const;
        }
        // The name now holds something else: the reservation goes.
        yield* unreserve(task, f, r.was);
        if (r.was !== null) return { at: r.was, placed: true, hash: r.hash, size: r.size } as const;
      }
      const s = yield* disk.stat(f.at);
      if (s === undefined) return undefined;
      // On the drive before any link or rename makes it the library's.
      yield* disk.sync(f.at);
      return { at: f.at, placed: false, hash: yield* disk.hash(f.at), size: s.size } as const;
    });

  // Reserves `stem`'s names for every member not placed at them yet, or
  // answers false when one is taken; under the folder's lock, with the
  // stem recorded in the same transaction.
  const reserve = (
    task: string,
    group: ReadonlyArray<Member>,
    stem: string,
    number: number,
    shortened: boolean,
  ) =>
    inDir(path.dirname(stem))(
      Effect.gen(function* () {
        const want = group.filter((g) => !(g.placed && g.at === destOf(stem, g.f)));
        const chapters = group.some((g) => g.f.chapterAs !== undefined);
        // Members whose name already holds this very file, which no result
        // records, as a delivery given up after its move left it: adopted
        // there, never copied beside it (`deliver`, "Delivery never replaces
        // a file it didn't write").
        const adopted = new Set<Member>();
        const dirs = new Set(want.map((g) => path.dirname(destOf(stem, g.f))));
        if (chapters) dirs.add(path.dirname(stem));
        for (const dir of dirs) {
          const taken = yield* takenIn(dir);
          const ours = new Set(group.map((g) => clashKey(path.basename(destOf(stem, g.f)))));
          const base = clashKey(path.basename(stem));
          // A chapters' folder is the result's own: one holding any other
          // name is another's, as two items of one title would share it;
          // beside it, the stem's names are too, so no other item's files
          // pair with its extras.  And a stem with no chapters never takes
          // the name of a folder beside it.
          if (dir === stem) {
            if ([...taken].some((k) => !ours.has(k) && !osOwn.has(k))) return false;
          } else if (chapters && [...taken].some((k) => k.startsWith(`${base}.`) && !ours.has(k)))
            return false;
          else if (!chapters && dir === path.dirname(stem) && taken.has(base)) return false;
          for (const g of want) {
            const dest = destOf(stem, g.f);
            if (path.dirname(dest) !== dir || !taken.has(clashKey(path.basename(dest)))) continue;
            if (!g.placed && dest !== g.at && (yield* holdsUnrecorded(dest, g))) adopted.add(g);
            else return false;
          }
        }
        // Keyed before the transaction, which makes no file call.
        const stemAt = yield* keyed(stem);
        const keys = new Map<
          Member,
          { source: string; volume: string; dest: string; was: string }
        >();
        for (const g of want) {
          const dest = yield* keyed(destOf(stem, g.f));
          keys.set(g, {
            source: g.f.within,
            volume: dest.volume,
            dest: dest.within,
            was: g.placed ? yield* withinOf(g.at) : "",
          });
        }
        yield* sql.withTransaction(
          Effect.gen(function* () {
            yield* sql`UPDATE library_making SET stem = ${stemAt.within}, stem_volume = ${stemAt.volume},
              stem_number = ${number}, stem_shortened = ${shortened ? 1 : 0} WHERE task = ${task}`;
            for (const g of want) {
              const k = keys.get(g)!;
              if (adopted.has(g))
                yield* sql`
                  INSERT INTO library_making_files (task, source, volume, dest, hash, size, placeholder, moved)
                  VALUES (${task}, ${k.source}, ${k.volume}, ${k.dest}, ${g.hash}, ${g.size}, 0, 1)`;
              else if (g.placed)
                yield* sql`UPDATE library_making_files SET was = ${k.was}, dest = ${k.dest},
                  volume = ${k.volume}, moved = 0, placeholder = 0
                  WHERE task = ${task} AND source = ${k.source}`;
              else
                yield* sql`
                  INSERT INTO library_making_files (task, source, volume, dest, hash, size, placeholder)
                  VALUES (${task}, ${k.source}, ${k.volume}, ${k.dest}, ${g.hash}, ${g.size}, 0)`;
            }
          }),
        );
        // Its own copy goes; a crash before that leaves a row its next try
        // settles the same way.
        for (const g of adopted) {
          yield* disk.remove(g.at);
          g.at = destOf(stem, g.f);
          g.placed = true;
        }
        return true;
      }),
    );
  // Whether `dest`, spelled exactly so, holds the member's very file and no
  // result or journal claims it.
  const holdsUnrecorded = (dest: string, g: Member) =>
    Effect.gen(function* () {
      // Its name as the folder lists it, never another spelling that a
      // case-blind drive answers for.
      if (!(yield* disk.readdir(path.dirname(dest))).includes(path.basename(dest))) return false;
      const st = yield* disk.stat(dest);
      if (st === undefined || st.dir || st.size !== g.size) return false;
      // No journal and no result claims it under any spelling.
      const v = yield* host.volumeOf(path.dirname(dest));
      const rel = path.join(v.within, path.basename(dest));
      if (
        (yield* sql`SELECT 1 FROM library_making_files
          WHERE volume = ${v.key} AND dest = ${rel} COLLATE NOCASE`).length > 0
      )
        return false;
      if (
        (yield* sql`SELECT 1 FROM library_files
          WHERE volume = ${v.key} AND path = ${rel} COLLATE NOCASE`).length > 0
      )
        return false;
      return (yield* disk.hash(dest)) === g.hash;
    });

  // Moves one member to the name reserved for it, never replacing a file.
  // `taken` when something else got the name since, `too_long` when the
  // volume refused it; either way its reservation is undone.
  const move = (task: string, g: Member) =>
    Effect.gen(function* () {
      const r = (yield* rowOf(task, g.f))!;
      const undo = Effect.andThen(unreserve(task, g.f, r.was), Effect.void);
      if ((yield* disk.mkdir(path.dirname(r.dest))) === "too_long")
        return yield* Effect.as(undo, "too_long" as const);
      const linked = yield* disk.link(g.at, r.dest);
      if (linked === "taken" || linked === "too_long") return yield* Effect.as(undo, linked);
      if (linked === "linked") yield* disk.remove(g.at);
      else {
        // No hard links on this drive: hold the name with an empty file of
        // our own, which only our rename replaces.  The intent is written
        // first, so a crash right after making the placeholder leaves one
        // the next try recognises as ours.  Any error keeps the
        // reservation, which the next try settles.
        const source = g.f.within;
        yield* sql`UPDATE library_making_files SET placeholder = 1
          WHERE task = ${task} AND source = ${source}`;
        const made = yield* disk.createNew(r.dest);
        if (made !== "made") return yield* Effect.as(undo, made);
        yield* disk.rename(g.at, r.dest);
      }
      yield* markMoved(task, g.f);
      g.at = r.dest;
      g.placed = true;
      return "moved" as const;
    });

  // The moves a task that gave up left behind: a file that reached its
  // name stays, as delivered files do, and only our own empty placeholder
  // is taken back; the journal rows go, but a replace's still journaled,
  // which it settles once its volume is back.
  const settle = (task: string) =>
    Effect.gen(function* () {
      // A delivery Library has taken on settles its own moves.
      if ((yield* sql`SELECT 1 FROM library_delivering WHERE task = ${task}`).length > 0) return;
      const rows = yield* sql<{ volume: string; dest: string; placeholder: number; moved: number }>`
        SELECT volume, dest, placeholder, moved FROM library_making_files WHERE task = ${task}
          AND (result IS NULL OR result NOT IN (SELECT result FROM library_replacing WHERE task = ${task}))`;
      // A volume that doesn't answer may still land what it was asked:
      // the rows stay, for the next start to settle.
      // A volume that isn't mounted keeps its rows, for when it is.
      for (const r of rows)
        if (r.moved === 0 && r.placeholder === 1) {
          const mount = yield* host.mountOf(r.volume, true);
          if (mount === undefined) return;
          const gone = yield* Effect.result(disk.removeIfEmpty(path.join(mount, r.dest)));
          if (gone._tag === "Failure") return;
        }
      yield* sql`DELETE FROM library_making_files WHERE task = ${task}
        AND (result IS NULL OR result NOT IN (SELECT result FROM library_replacing WHERE task = ${task}))`;
    });

  // One reservation given up after a move that failed midway: our own
  // empty placeholder goes with it.
  const release = (task: string, f: Src) =>
    Effect.gen(function* () {
      const r = yield* rowOf(task, f);
      if (r === undefined) return;
      if (r.moved === 0 && r.placeholder === 1) yield* disk.removeIfEmpty(r.dest);
      const source = f.within;
      yield* sql`DELETE FROM library_making_files WHERE task = ${task} AND source = ${source}`;
    });

  // The stem a later file of `result` takes: its media file's current name
  // less its extension, so a renamed video keeps its pairs (ARCHITECTURE.md,
  // Library, "Rework remakes"); fitted again, `shortened`, when it can't
  // keep the room suffixes need, and `recorded` when it can't fit at all,
  // or when the media is subtitle tracks, whose names carry their tags.
  const stemNow = (result: string, kind: string, recorded: string) =>
    Effect.gen(function* () {
      const same = { stem: recorded } as { readonly stem: string; readonly shortened?: string };
      if (kind === "subtitles") return same;
      // A split result's chapters take names of their own.
      const media = (yield* sql<{ path: string; volume: string }>`
        SELECT path, volume FROM library_files WHERE result = ${result} AND output = 'media'
          AND NOT EXISTS (SELECT 1 FROM library_files c WHERE c.result = ${result}
            AND c.part GLOB 'chapter:*')
        ORDER BY length(path), path`)[0];
      if (media === undefined) return same;
      const mount = yield* host.mountOf(media.volume);
      if (mount === undefined) return same;
      const file = path.join(mount, media.path);
      const dir = path.dirname(file);
      const base = path.basename(file, path.extname(file));
      if (path.join(dir, base) === recorded) return same;
      const fitted = yield* fitUnder(titleOnly(base), dir);
      if (fitted._tag === "too_long") return same;
      return fitted.shortened
        ? { stem: path.join(dir, fitted.stem), shortened: fitted.stem }
        : { stem: path.join(dir, base) };
    });

  const makingParts = (task: string) =>
    Effect.map(
      sql<{ part: string }>`SELECT part FROM library_making_parts WHERE task = ${task}`,
      (rows) => rows.map((r) => r.part),
    );

  // The state of an item's results of one kind, judged against `parts`
  // when given, else any result of the kind; being made counts a making
  // record of the kind (and parts), never a part copy's, which can't make
  // the item had; whether the item is gone at its site; and, under
  // `duplicates`, the state of the result that choice counts as had.
  const judgeOf = (
    item: { readonly site: string; readonly id: string },
    kind: string,
    parts: ReadonlyArray<string> | undefined,
    duplicates: Duplicates,
    codec?: string,
  ): Effect.Effect<
    { readonly state: ResultState; readonly gone: boolean; readonly had?: ResultState },
    unknown
  > =>
    Effect.gen(function* () {
      const h = yield* hadOf(item, kind, parts, duplicates, codec);
      const states = h.found.map((f) => f.state);
      const making = yield* sql<{ task: string }>`
        SELECT task FROM library_making
        WHERE item_site = ${item.site} AND item_id = ${item.id} AND kind = ${kind}
          AND part_copy = 0`;
      for (const m of making)
        if (parts === undefined || sameParts(yield* makingParts(m.task), parts))
          states.push("being_made");
      const gone = yield* sql<{ gone: number | null }>`
        SELECT gone FROM library_items WHERE site = ${item.site} AND id = ${item.id}`;
      return {
        state: best(states),
        gone: gone[0]?.gone != null,
        ...(h.had === undefined ? {} : { had: h.had.state }),
      };
    });
  const state = (
    item: { readonly site: string; readonly id: string },
    kind: string,
    parts?: ReadonlyArray<string>,
  ): Effect.Effect<{ readonly state: ResultState; readonly gone: boolean }, unknown> =>
    Effect.map(judgeOf(item, kind, parts, SHIPPED_DUPLICATES), (j) => ({
      state: j.state,
      gone: j.gone,
    }));

  const judgeEntry = (
    item: { readonly site: string; readonly id: string },
    kind: string,
    duplicates: Duplicates | undefined,
    parts?: ReadonlyArray<string>,
    codec?: string,
  ): Effect.Effect<{ readonly state: ResultState; readonly had: boolean }, unknown> =>
    Effect.gen(function* () {
      const kinds = kind === "as_served" ? (yield* kindsOf(item)).map((k) => k.kind) : [kind];
      const perKind = yield* Effect.forEach(kinds, (k) =>
        judgeOf(item, k, parts, duplicates ?? SHIPPED_DUPLICATES, codec),
      );
      return {
        state: best(perKind.map((j) => j.state)),
        had: perKind.some((j) => j.had !== undefined),
      };
    });
  // Every kind the library has a result of, or is making, of the item,
  // part copies left out.
  const kindsOf = (item: { readonly site: string; readonly id: string }) =>
    sql<{ kind: string }>`
      SELECT kind FROM library_results WHERE item_site = ${item.site} AND item_id = ${item.id} AND part_copy = 0
      UNION SELECT kind FROM library_making
        WHERE item_site = ${item.site} AND item_id = ${item.id} AND part_copy = 0`;

  // A file's path from its volume's mount point, as library_files keeps it.
  const relOf = (file: string) =>
    Effect.map(host.volumeOf(path.dirname(file)), (v) => path.join(v.within, path.basename(file)));

  // Puts a remade file in another container beside the old one, through
  // `move`: a free name reserved, then a hard link, or a placeholder renamed
  // over where the drive has none, never replacing a file.  The journal
  // follows the name, so a crash after the move finds the file there.
  const placeNew = (j: Journal, mount: string) =>
    Effect.gen(function* () {
      const f: WorkFile = {
        output: "media",
        parts: [],
        at: path.join(mount, j.source),
        within: j.source,
      };
      const s0 = yield* settleMove(j.task, f);
      if (s0 === undefined) return { _tag: "lost" } as const;
      if (s0.placed) return { _tag: "placed", dest: s0.at } as const;
      const g: Member = { f, ...s0 };
      const old = path.join(mount, j.old);
      const dir = path.dirname(old);
      const base = path.join(dir, path.basename(old, path.extname(old)));
      const ext = path.extname(j.dest);
      for (let n = 1; n <= CHOICES; n++) {
        const dest = `${numbered(base, n)}${ext}`;
        const free = yield* inDir(dir)(
          Effect.gen(function* () {
            if ((yield* takenIn(dir)).has(clashKey(path.basename(dest)))) return false;
            const k = yield* keyed(dest);
            yield* sql`
              INSERT INTO library_making_files (task, source, volume, dest, hash, size, placeholder, result)
              VALUES (${j.task}, ${f.within}, ${k.volume}, ${k.within}, ${g.hash}, ${g.size}, 0, ${j.result})`;
            yield* sql`UPDATE library_replacing SET dest = ${path.relative(mount, dest)}
              WHERE result = ${j.result}`;
            return true;
          }),
        );
        if (!free) continue;
        const moved = yield* move(j.task, g);
        if (moved === "moved") return { _tag: "placed", dest } as const;
        if (moved === "too_long")
          return {
            _tag: "failed",
            failure: { code: "path_too_long", params: { path: dir } },
          } as const;
      }
      return yield* Effect.die(`no name stays free beside ${old}`);
    });

  // Carries a journaled replace through from wherever it stopped
  // (`replace`), never failing: while the new file isn't at its place, the
  // delivered file must still hold the hash Library recorded and its result
  // not be deleted, or the replace is refused; then the new file goes in its
  // place, renamed over the old one, or put beside it with the old one sent
  // to the trash, which, refusing, leaves it there as `kept`; then the
  // records follow.  A refused or failed replace drops the journal and the
  // remade file, leaving the delivered file as it was; one whose volume
  // isn't mounted is left for when it is.  A revoked one goes no further
  // than a crash had taken it.  `keeps`: whether a remade file, at this
  // journal's source, belongs to a newer replace, which may sit where this
  // one's did, and is never removed.
  const carry = (j: Journal, keeps?: Keeps): Effect.Effect<Finished, unknown> =>
    Effect.gen(function* () {
      const isKept = keeps?.({ volume: j.volume, within: j.source }) === true;
      const result = j.result;
      const mount = yield* host.mountOf(j.volume, true);
      if (mount === undefined) return { _tag: "offline" } as const;
      const source = path.join(mount, j.source);
      const src: Src = { within: j.source };
      const old = path.join(mount, j.old);
      let dest = path.join(mount, j.dest);
      // Set once the remade file is in place: from then on a failure keeps
      // both files and the journal, and the next carry finishes from there,
      // so only a failure before the move takes the remade file back.  The
      // replace then ends `replaced`, as that carry will end it: its rework
      // is done, whatever the records still wait for.
      let inPlace = false;
      let kept: string | undefined;
      const hashIf = (file: string, size?: number) =>
        Effect.flatMap(disk.stat(file), (st) =>
          st !== undefined && (size === undefined || st.size === size)
            ? disk.hash(file)
            : Effect.succeed(undefined),
        );
      const drop = <R extends Finished>(r: R) =>
        Effect.gen(function* () {
          const row = yield* rowOf(j.task, src);
          // The remade file, at a new name of ours before the records
          // followed, goes back out of the user's folder while it is still
          // the one Arroxy made: one the user changed since stays.
          if (
            row !== undefined &&
            row.moved === 1 &&
            row.dest !== old &&
            (yield* hashIf(row.dest, j.size)) === j.new_hash
          )
            yield* disk.remove(row.dest);
          yield* release(j.task, src);
          if (!isKept) yield* disk.remove(source);
          yield* sql`DELETE FROM library_replacing WHERE result = ${result}`;
          return r as Finished;
        });
      const run = Effect.gen(function* () {
        const atDest = yield* hashIf(dest, dest === old ? undefined : j.size);
        // A move keeps a file's time, so it is read before the move: a
        // volume gone right after it can't fail the records of a file
        // already in place.
        let mtime: number | undefined;
        if (atDest !== j.new_hash) {
          if (j.revoked === 1) return yield* drop({ _tag: "revoked" } as const);
          const r = (yield* sql<{ deleted: number | null }>`
            SELECT deleted FROM library_results WHERE id = ${result}`)[0];
          if (r === undefined || r.deleted !== null)
            return yield* drop({ _tag: "refused", why: "deleted" } as const);
          const was = dest === old ? atDest : yield* hashIf(old);
          if (was === undefined) return yield* drop({ _tag: "refused", why: "not_found" } as const);
          if (was !== j.old_hash) return yield* drop({ _tag: "refused", why: "changed" } as const);
          if (j.dest === j.old) {
            const st = yield* disk.stat(source);
            if (st === undefined) return yield* drop({ _tag: "lost" } as const);
            mtime = st.mtime;
            yield* disk.rename(source, old);
            inPlace = true;
          } else {
            mtime = (yield* disk.stat(source))?.mtime;
            const placed = yield* placeNew(j, mount);
            if (placed._tag !== "placed") return yield* drop(placed);
            dest = placed.dest;
            inPlace = true;
          }
        } else {
          inPlace = true;
          if (dest !== source && !isKept) yield* disk.remove(source);
        }
        // The old file goes to the trash once the new one is in place; one
        // the trash refuses stays where it was.  Where its volume has no
        // trash, it is deleted for good only while it still holds what
        // Library wrote.
        if (dest !== old && (yield* disk.exists(old))) {
          const trashed = yield* Effect.exit(host.trash(old));
          if (
            trashed._tag === "Success" &&
            trashed.value === "no_trash" &&
            (yield* hashIf(old)) === j.old_hash
          )
            yield* disk.remove(old);
          if (
            (trashed._tag === "Failure" || trashed.value === "no_trash") &&
            (yield* disk.exists(old))
          )
            kept = old;
        }
        const rel = path.relative(mount, dest);
        const at = mtime ?? (yield* mtimeOf(dest));
        yield* sql.withTransaction(
          Effect.gen(function* () {
            yield* sql`
              UPDATE library_files SET path = ${rel}, size = ${j.size}, hash = ${j.new_hash},
                mtime = ${at}, arrived = coalesce(${j.arrived}, arrived)
              WHERE result = ${result} AND output = 'media' AND path = ${j.old}`;
            yield* sql`UPDATE library_results SET record = ${j.record}, revision = revision + 1
              WHERE id = ${result}`;
            yield* changed({ type: "result", key: result });
            yield* sql`DELETE FROM library_replacing WHERE result = ${result}`;
            yield* sql`DELETE FROM library_making_files WHERE task = ${j.task} AND source = ${src.within}`;
          }),
        );
        return { _tag: "replaced", path: dest, ...(kept === undefined ? {} : { kept }) } as const;
      });
      return yield* run.pipe(
        // A volume that stopped answering may still do what it was asked:
        // the journal stays, for when it answers.
        Effect.catchCause((c) =>
          Cause.hasInterrupts(c)
            ? Effect.interrupt
            : isOffline(Cause.squash(c))
              ? Effect.succeed(offline)
              : inPlace
                ? Effect.as(Effect.logWarning(`replace of ${result} left for the next start`, c), {
                    _tag: "replaced",
                    path: dest,
                    ...(kept === undefined ? {} : { kept }),
                  } as const)
                : drop(failedBy(c)),
        ),
      );
    });
  // `carry` for `result`'s journal, never failing; a revoked one's outcome
  // is `revoked` however it ended, but `offline`.  Undefined when there is
  // no journal.  `finishJournal` is the same for a caller that already
  // holds the result's lock.
  // Rechecks made of each result's unfinished replace, which set how long the
  // next waits.
  const unfinished = new Map<string, number>();
  const finishReplace = (result: string, keeps?: Keeps): Effect.Effect<Finished | undefined> =>
    finishJournal(result, keeps).pipe(inResult(result));
  const finishJournal = (result: string, keeps?: Keeps): Effect.Effect<Finished | undefined> =>
    Effect.gen(function* () {
      const j = (yield* sql<Journal>`
        SELECT result, task, volume, source, dest, old, old_hash, new_hash, size, arrived, record,
          revoked
        FROM library_replacing WHERE result = ${result}`)[0];
      if (j === undefined) return undefined;
      const ended = yield* givingUp(carry(j, keeps));
      return j.revoked === 1 && ended._tag !== "offline" ? ({ _tag: "revoked" } as const) : ended;
    }).pipe(givingUp);

  // At start: finishes or drops each replace a crash cut short, with how
  // each ended for its task, but a revoked one's, whose rework ended;
  // one whose volume isn't mounted is left for when it is.  Never fails.
  // `reworking`: the results an unended task reworks, whose remade file
  // may sit at a revoked journal's source and is kept.
  const settleReplacing = (reworking: ReadonlySet<string> = new Set()) =>
    Effect.gen(function* () {
      const rows = yield* sql<{ result: string; task: string; revoked: number }>`
        SELECT result, task, revoked FROM library_replacing`;
      const out: Array<{
        readonly task: string;
        readonly result: string;
        readonly replaced: Replaced;
      }> = [];
      for (const r of rows) {
        const replaced = yield* finishReplace(
          r.result,
          r.revoked === 1 && reworking.has(r.result) ? () => true : undefined,
        );
        if (replaced !== undefined && replaced._tag !== "revoked" && r.revoked === 0)
          out.push({ task: r.task, result: r.result, replaced });
      }
      return out as ReadonlyArray<{
        readonly task: string;
        readonly result: string;
        readonly replaced: Replaced;
      }>;
    }).pipe(Effect.orElseSucceed(() => []));

  const abandonWrites = (task: string) =>
    Effect.gen(function* () {
      // The making record stays while Library delivers the result: another
      // task for the item waits for it, and the delivery records it.
      const rows = yield* sql<{ item_site: string; item_id: string }>`
        DELETE FROM library_making WHERE task = ${task}
          AND task NOT IN (SELECT task FROM library_delivering)
        RETURNING item_site, item_id`;
      // Its item's entries read it as being made no longer.
      for (const r of rows) yield* itemChanged({ site: r.item_site, id: r.item_id });
      const revoked = yield* sql<{ result: string }>`
        UPDATE library_replacing SET revoked = 1 WHERE task = ${task}
        RETURNING result`;
      return Effect.gen(function* () {
        for (const r of revoked) yield* finishReplace(r.result);
        yield* settle(task);
        for (const r of rows) yield* wake(makingKey(r.item_site, r.item_id));
      });
    });

  // ---- A list's folder, its own files and its `.m3u` (ARCHITECTURE.md,
  // Library types, "A list's own files"; ARCHITECTURE.md, Lists, "Library
  // keeps every list a task found").
  //
  // A list's folder is kept per library type and folder choice: the list's
  // and its entries' deliveries go to it while their folder choice is the
  // one it was placed under, and otherwise place the list anew under
  // theirs (`placeListFolder`).
  //
  // A list's `.m3u` is a view over the library, one per list and kind: once
  // a task of the list delivers it as an extra, Library keeps it until its
  // record is removed and rewrites it whenever the library records a result
  // of that kind for one of its entries.  The result marks it in the
  // transaction that records the result (`markPlaylists`), and its delivery
  // waits for its own lists' rewrite (`writeDue`), which writes every mark
  // that piled up for the list, under a lock of the list's own; a mark a
  // crash, an offline drive or a refused write left is written at the next
  // start or the list's next result.  It lists each entry's file of that
  // kind in entry-number order wherever it is, a duplicate's included, and
  // is delivered like a list's own files; a list's second kind's playlist
  // takes its kind in its name.  Why: clearing the history or a later check
  // never shrinks a playlist, and a channel's video and audio-only
  // subscriptions never rewrite each other's.

  const entryChanged = (id: string) => changed({ type: "entry", key: id });
  const listsPart = makeLists(sql, wake, recordItem, entryChanged);

  // A folder choice is one with another that differs only in case where the
  // drive ignores case, so the list keeps one row for both: the key a row of
  // the list under this type already holds for it, else its own.  On a
  // drive that tells the cases apart they are two folders and two rows.
  const listFolderKey = (list: ItemKey, type: string, folder: string) =>
    Effect.gen(function* () {
      const key = path.resolve(folder);
      const rows = yield* sql<{ folder: string }>`SELECT folder FROM library_list_folders
        WHERE list_site = ${list.site} AND list_id = ${list.id} AND library_type = ${type}`;
      if (rows.some((r) => r.folder === key)) return key;
      const same = rows.find((r) => clashKey(r.folder) === clashKey(key));
      return same !== undefined && (yield* disk.foldsCase(key, same.folder)) === true
        ? same.folder
        : key;
    });
  // The folders under `folder` Library keeps for `list` under this type
  // and folder choice, undefined while none was placed.
  const listFolderOf = (list: ItemKey, type: string, folder: string) =>
    Effect.gen(function* () {
      const key = yield* listFolderKey(list, type, folder);
      const r = yield* sql<{ names: string }>`SELECT names FROM library_list_folders
        WHERE list_site = ${list.site} AND list_id = ${list.id}
          AND library_type = ${type} AND folder = ${key}`;
      return r[0] === undefined ? undefined : (JSON.parse(r[0].names) as ReadonlyArray<string>);
    });
  // Places the list's folder at `names` unless one was placed first, and
  // answers the folders kept.
  const placeListFolder = (
    list: ItemKey,
    type: string,
    folder: string,
    names: ReadonlyArray<string>,
    at: Micros,
  ) =>
    Effect.gen(function* () {
      yield* sql`INSERT OR IGNORE INTO library_list_folders
        (list_site, list_id, library_type, folder, names, placed)
        VALUES (${list.site}, ${list.id}, ${type}, ${yield* listFolderKey(list, type, folder)},
          ${JSON.stringify(names)}, ${at})`;
      return (yield* listFolderOf(list, type, folder)) ?? names;
    });

  // The list's own folders, one per library type and folder choice it was
  // placed under, oldest first: each folder choice where its drive is now
  // (`follow`), as deliveries take it, with the names kept under it.
  const listFolders = (
    list: ItemKey,
  ): Effect.Effect<
    ReadonlyArray<{ readonly libraryType: string; readonly folder: string }>,
    unknown
  > =>
    Effect.flatMap(
      sql<{ library_type: string; folder: string; names: string }>`
        SELECT library_type, folder, names FROM library_list_folders
        WHERE list_site = ${list.site} AND list_id = ${list.id}
        ORDER BY placed, library_type, folder`,
      (rows) =>
        Effect.forEach(rows, (r) =>
          Effect.map(host.follow(r.folder), (where) => ({
            libraryType: r.library_type,
            folder: joinRecorded(where, ...(JSON.parse(r.names) as ReadonlyArray<string>)),
          })),
        ),
    );

  // The rules that read the drives (a result's state, what a duplicates
  // choice counts as had, where a name fits), over the `looks` they ask,
  // which `begin` answers from a record in its transaction.
  const onDrives = (looks: Looks) => {
    // Where a recorded file is: offline while its volume isn't mounted, which
    // is asked before its path is read, or while its share doesn't answer or
    // its drive has left (Host's `present` says so); not found when it isn't
    // where Library recorded it on a mounted volume (the header, "Arroxy
    // never touches a result's file").
    const fileState = (f: {
      readonly path: string;
      readonly volume: string;
    }): Effect.Effect<"present" | "offline" | "not_found"> =>
      Effect.gen(function* () {
        const mount = yield* looks.mountOf(f.volume);
        const there =
          mount === undefined ? "offline" : yield* looks.present(path.join(mount, f.path));
        if (there === "present") return "present";
        return there === "offline" ? "offline" : "not_found";
      });

    // A result's state from its main output's files alone: a missing extra
    // is one the result lacks, never a reason to make its media again.
    const stateOf = (r: Pick<Found, "deleted" | "media">): Effect.Effect<RecordedState> =>
      r.deleted
        ? Effect.succeed("deleted")
        : Effect.map(Effect.forEach(r.media, fileState), (states) => stateFrom(false, states));

    // The one rule for what a duplicates choice counts as had
    // (ARCHITECTURE.md, Library, "Duplicates is a choice"): the item's result
    // of the kind, made from exactly `parts` (any parts when absent), its
    // picture in `codec` when Convert makes one, part copies left out, in a
    // state the choice skips: present or offline, or, for "ever had", not
    // found and deleted too; the best such result first.  Never one for
    // "again".  `begin` and completeness both ask it.
    const hadOf = (
      item: { readonly site: string; readonly id: string },
      kind: string,
      parts: ReadonlyArray<string> | undefined,
      duplicates: Duplicates,
      codec?: string,
    ) =>
      Effect.gen(function* () {
        const found: Array<{ readonly r: Found; readonly state: ResultState }> = [];
        for (const r of yield* resultsOf(item.site, item.id, kind))
          if (
            (parts === undefined || sameParts(r.parts, parts)) &&
            (codec === undefined || r.codec === codec)
          )
            found.push({ r, state: yield* stateOf(r) });
        const skips: ReadonlyArray<ResultState> =
          duplicates === "again"
            ? []
            : duplicates === "skip_ever_had"
              ? ["present", "offline", "not_found", "deleted"]
              : ["present", "offline"];
        const top = best(found.map((f) => f.state).filter((s) => skips.includes(s)));
        return { had: found.find((f) => f.state === top), found };
      });

    // Fits a rendered name under `folder`, on the volume it would be on.
    const fitUnder = (name: ReadonlyArray<Segment>, folder: string, work?: string, split?: true) =>
      Effect.map(looks.volumeOf(folder), (v) =>
        fit(name, {
          folder,
          platform,
          ...(split === undefined ? {} : { split }),
          ...(v.nameLimit === undefined ? {} : { nameLimit: v.nameLimit }),
          ...(work === undefined ? {} : { work }),
        }),
      );

    const placeOf = (m: PlaceOf): Effect.Effect<Placed, unknown> =>
      Effect.gen(function* () {
        const where = m.where ?? (yield* looks.follow(m.folder));
        let dir = where;
        let shown: ReadonlyArray<Segment> = [];
        let place: ReadonlyArray<string> | undefined;
        if (m.under !== undefined) {
          const kept = yield* listFolderOf(m.under.list, m.libraryType, m.folder);
          if (kept !== undefined) {
            dir = joinRecorded(where, ...kept);
            shown = kept.length === 0 ? [] : [{ text: kept.join("/") }];
          } else {
            shown = m.under.name;
            const v = yield* looks.volumeOf(where);
            const f = fitFolders(m.under.name, {
              folder: where,
              platform,
              ...(v.nameLimit === undefined ? {} : { nameLimit: v.nameLimit }),
            });
            if (f._tag === "too_long") return { _tag: "too_long", where, shown } as const;
            dir = joinRecorded(where, ...f.dirs);
            place = f.dirs;
          }
        }
        const out: Placed = {
          _tag: "fits",
          where,
          dir,
          shown,
          ...(place === undefined ? {} : { place }),
        };
        if (m.name === undefined) return out;
        const fitted = yield* fitUnder(m.name, dir, m.work, m.split);
        return fitted._tag === "too_long"
          ? { _tag: "too_long", where, shown }
          : { ...out, name: fitted };
      });

    return {
      fileState,
      stateOf,
      hadOf,
      fitUnder,
      placeOf,
    };
  };
  const { fileState, stateOf, hadOf, fitUnder, placeOf } = onDrives(host);

  // The folder a result's files go into, its list's placed now when none
  // was, and where the folder choice is now; undefined when even the
  // list's shortest folder can't fit.
  const placedDir = (
    m: {
      readonly folder: string;
      readonly where?: string;
      readonly libraryType: string;
      readonly under?: ListUnder;
    },
    at: Micros,
  ) =>
    Effect.gen(function* () {
      const p = yield* placeOf(m);
      if (p._tag === "too_long") return undefined;
      if (p.place === undefined || m.under === undefined) return { dir: p.dir, where: p.where };
      const kept = yield* placeListFolder(m.under.list, m.libraryType, m.folder, p.place, at);
      return { dir: joinRecorded(p.where, ...kept), where: p.where };
    });

  // A list task's `begin` for its own files: the folder choice made, then
  // the folder the list keeps there, placed now if no entry placed it, and
  // `where` the folder choice is now.  The folder choice's hold or
  // failure as `begin` answers them; `path_too_long` when even the list's
  // shortest folder can't fit.
  const beginList = (l: ListTarget, at: Micros) =>
    Effect.gen(function* () {
      const where = yield* host.follow(l.folder);
      const ready = yield* host.ensureFolder(where, at);
      if (ready._tag === "hold") return { _tag: "hold", hold: ready.hold } as const;
      if (ready._tag === "failed")
        return {
          _tag: "failed",
          failure: { code: ready.code, params: { path: l.folder } },
        } as const;
      const placed = yield* placedDir(
        {
          folder: l.folder,
          where,
          libraryType: l.libraryType,
          under: { list: l.list, name: l.under },
        },
        at,
      );
      if (placed === undefined)
        return {
          _tag: "failed",
          failure: { code: "path_too_long", params: { path: l.folder } },
        } as const;
      return { _tag: "ready", dir: placed.dir, where, volume: ready.volume } as const;
    });

  // Places one file at the first free name `destAt` numbers (1, 2, …),
  // journaled under `task` as a result's files are, so a crash finishes
  // the move rather than leave a second copy.  `as` names what the journal
  // row is for, which keeps the start's sweep of orphaned moves off it.  It
  // never replaces a file but `ours`, the one Library wrote there, rewritten
  // in place while it still holds the hash Library wrote.  Failed with the
  // reason, as an extra not made reports it, when the name can't fit, the
  // folder went offline, or the move failed otherwise.
  const placeFile = (
    task: string,
    g: Member,
    destAt: (n: number) => string,
    as: { readonly result?: string; readonly list?: string },
    ours?: { readonly path: string; readonly hash: string },
  ) =>
    Effect.gen(function* () {
      if (g.placed) return { _tag: "placed", renamed: false } as const;
      const journal = (dest: string) =>
        Effect.gen(function* () {
          const source = g.f.within;
          const k = yield* keyed(dest);
          yield* sql`
            INSERT INTO library_making_files (task, source, volume, dest, hash, size, placeholder, result, list)
            VALUES (${task}, ${source}, ${k.volume}, ${k.within}, ${g.hash}, ${g.size}, 0,
              ${as.result ?? null}, ${as.list ?? null})`;
        });
      if (ours !== undefined && (yield* disk.exists(ours.path))) {
        const replaced = yield* inDir(path.dirname(ours.path))(
          Effect.gen(function* () {
            if ((yield* disk.hash(ours.path)) !== ours.hash) return false;
            yield* journal(ours.path);
            yield* disk.rename(g.at, ours.path);
            yield* markMoved(task, g.f);
            return true;
          }),
        );
        if (replaced) {
          g.at = ours.path;
          g.placed = true;
          return { _tag: "placed", renamed: false } as const;
        }
      }
      for (let n = 1; ; n++) {
        if (n > CHOICES) return yield* Effect.die(`no name stays free for ${destAt(1)}`);
        const dest = destAt(n);
        const dir = path.dirname(dest);
        const free = yield* inDir(dir)(
          Effect.gen(function* () {
            if ((yield* takenIn(dir)).has(clashKey(path.basename(dest)))) return false;
            yield* journal(dest);
            return true;
          }),
        );
        if (!free) continue;
        const moved = yield* move(task, g).pipe(
          Effect.catchCause((c) =>
            Cause.hasInterrupts(c)
              ? Effect.interrupt
              : Effect.succeed({ error: Cause.squash(c) } as const),
          ),
        );
        if (moved === "moved") return { _tag: "placed", renamed: n > 1 } as const;
        if (moved === "taken") continue;
        if (moved === "too_long")
          return {
            _tag: "failed",
            reason: { code: "path_too_long", params: { path: dir } },
          } as const;
        // A volume that stopped answering may still finish the move: its
        // journal stays, for the next delivery to settle.
        if (isOffline(moved.error)) return { _tag: "failed", reason: offlineReason(dir) } as const;
        yield* release(task, g.f);
        // A drive unplugged as it moved fails with an error of its own.
        return {
          _tag: "failed",
          reason:
            (yield* host.present(dir)) === "offline"
              ? offlineReason(dir)
              : { code: "engine_error", params: { engine: "arroxy", output: String(moved.error) } },
        } as const;
      }
    });

  // Where `deliverBeside` puts each file and how it records it: beside a
  // result's files, or in a list's folder; or why none can go there now.
  interface Beside {
    readonly _tag: "ready";
    readonly result?: string;
    readonly as: { readonly result?: string; readonly list?: string };
    readonly shortened?: string;
    // Where its files came from on the internet (`markedFrom`).
    readonly link?: string;
    readonly destAt: (f: WorkFile, n: number) => string;
    readonly ours: (f: WorkFile) => { readonly path: string; readonly hash: string } | undefined;
    // Inside the transaction that records the delivery, so no file call:
    // `at`, the file's path from its volume's mount point, and its time.
    readonly record: (
      g: Member,
      at: { readonly rel: string; readonly mtime: number },
    ) => Effect.Effect<unknown, unknown>;
    readonly recorded: Effect.Effect<unknown, unknown>;
  }
  type BesideOr = Beside | { readonly _tag: "unready"; readonly reason: NotMade["reason"] };

  // Beside a result: each file takes the stem its media file has now.
  // Beside a deleted one nothing goes: its extras are not made.
  const besideResult = (result: string): Effect.Effect<BesideOr, unknown> =>
    Effect.gen(function* () {
      const r = (yield* sql<{
        stem: string;
        volume: string;
        kind: string;
        deleted: number | null;
        item_site: string;
        item_id: string;
      }>`
        SELECT stem, volume, kind, deleted, item_site, item_id FROM library_results
        WHERE id = ${result}`)[0];
      if (r === undefined) return yield* Effect.die(`no result ${result}`);
      if (r.deleted !== null)
        return { _tag: "unready", reason: { code: "deleted", params: {} } } as const;
      const at = yield* host.at(r.volume, r.stem, 0, true);
      if (at._tag === "offline")
        return { _tag: "unready", reason: offlineReason(path.dirname(at.path)) } as const;
      const now_ = yield* stemNow(result, r.kind, at.path);
      const link = yield* itemLinkOf({ site: r.item_site, id: r.item_id });
      return {
        _tag: "ready",
        result,
        as: { result },
        ...(link === undefined ? {} : { link }),
        ...(now_.shortened === undefined ? {} : { shortened: now_.shortened }),
        destAt: (f, n) => {
          const base = destOf(now_.stem, f);
          const ext = path.extname(base);
          return path.join(path.dirname(base), `${numbered(path.basename(base, ext), n)}${ext}`);
        },
        ours: () => undefined,
        record: (g, at) => sql`
          INSERT OR REPLACE INTO library_files (result, output, part, path, volume, size, hash, mtime, arrived)
          VALUES (${result}, ${g.f.output}, ${partOf(g.f)},
            ${at.rel}, ${r.volume}, ${g.size}, ${g.hash}, ${at.mtime},
            ${g.f.arrived === undefined ? null : JSON.stringify(g.f.arrived)})`,
        recorded: Effect.andThen(
          sql`UPDATE library_results SET revision = revision + 1 WHERE id = ${result}`,
          changed({ type: "result", key: result }),
        ),
      };
    });

  // In the folder a list keeps for its own files: each under its own name,
  // recorded with the list rather than as a result, rewriting in place the
  // one Library wrote there while it still holds what Library wrote.
  const besideList = (l: ListTarget): Effect.Effect<BesideOr, unknown> =>
    Effect.gen(function* () {
      const p = yield* placeOf({
        folder: l.folder,
        libraryType: l.libraryType,
        under: { list: l.list, name: l.under },
      });
      const tooLong_ = (at: string) =>
        ({ _tag: "unready", reason: { code: "path_too_long", params: { path: at } } }) as const;
      if (p._tag === "too_long") return tooLong_(l.folder);
      if ((yield* host.present(p.where)) === "offline")
        return { _tag: "unready", reason: offlineReason(p.dir) } as const;
      if ((yield* disk.mkdir(p.dir)) === "too_long") return tooLong_(p.dir);
      const v = yield* host.volumeOf(p.dir);
      const folderKey = yield* listFolderKey(l.list, l.libraryType, l.folder);
      const recs = yield* sql<{ name: string; volume: string; path: string; hash: string }>`
        SELECT name, volume, path, hash FROM library_list_files
        WHERE list_site = ${l.list.site} AND list_id = ${l.list.id}
          AND library_type = ${l.libraryType} AND folder = ${folderKey}`;
      const stemOf = (f: WorkFile) => f.name ?? f.output;
      const nameOf = (f: WorkFile) => `${stemOf(f)}${extOf(f)}`;
      const link = markedFrom(l.link);
      return {
        _tag: "ready",
        as: { list: `${l.list.site}/${l.list.id}` },
        ...(link === undefined ? {} : { link }),
        destAt: (f, n) => path.join(p.dir, `${numbered(stemOf(f), n)}${extOf(f)}`),
        // Its earlier file, while it is in this folder: compared as Host
        // records it, on the volume and within it, since the folder's own
        // spelling may differ from the mount's (a drive letter's case).
        ours: (f) => {
          const rec = recs.find((r) => r.name === nameOf(f));
          return rec === undefined ||
            rec.volume !== v.key ||
            rec.path !== path.join(v.within, path.basename(rec.path))
            ? undefined
            : { path: path.join(v.mount, rec.path), hash: rec.hash };
        },
        record: (g) => sql`INSERT OR REPLACE INTO library_list_files
          (list_site, list_id, library_type, folder, name, volume, path, hash)
          VALUES (${l.list.site}, ${l.list.id}, ${l.libraryType}, ${folderKey}, ${nameOf(g.f)},
            ${v.key}, ${path.join(v.within, path.basename(g.at))}, ${g.hash})`,
        recorded: Effect.void,
      };
    });

  // The entries of a list in number order: by place, then by date and its
  // count, then as recorded.
  const inNumberOrder = (list: ItemKey) =>
    sql<{ leads_site: string; leads_id: string; title: string | null; duration: number | null }>`
      SELECT leads_site, leads_id, title, duration FROM library_entries
      WHERE list_site = ${list.site} AND list_id = ${list.id} AND is_list = 0
        AND NOT (leads_site = list_site AND leads_id = list_id)
      ORDER BY place IS NULL, place, date_day IS NULL, date_day, date_count IS NULL, date_count,
        recorded`;

  // An item's files of `kind` a playlist lists: its newest result's media
  // file that is present, else one that is offline, wherever it is now; a
  // split result's chapters in order, each with its title and length.
  const filesOfKind = (item: ItemKey, kind: string) =>
    Effect.gen(function* () {
      type Listed = { readonly file: string; readonly title?: string; readonly ms?: number };
      let offline: ReadonlyArray<Listed> | undefined;
      for (const r of yield* resultsOf(item.site, item.id, kind)) {
        const state = yield* stateOf(r);
        if (state !== "present" && state !== "offline") continue;
        const rows = yield* sql<{
          path: string;
          volume: string;
          part: string;
          arrived: string | null;
        }>`
          SELECT path, volume, part, arrived FROM library_files
          WHERE result = ${r.id} AND output = 'media' AND part GLOB 'chapter:*'`;
        const record = JSON.parse(
          (yield* sql<{ record: string }>`SELECT record FROM library_results WHERE id = ${r.id}`)[0]
            ?.record ?? "{}",
        ) as ResultRecord;
        const listed: ReadonlyArray<Listed> =
          rows.length > 0
            ? yield* Effect.forEach(rows.toSorted(byChapter), (c) =>
                Effect.gen(function* () {
                  const n = chapterOf(c.part);
                  const title = record.split?.chapters.find((x) => x.number === n)?.title;
                  const seconds =
                    c.arrived === null
                      ? undefined
                      : (JSON.parse(c.arrived) as { duration?: number }).duration;
                  return {
                    file: (yield* host.at(c.volume, c.path, 0, false)).path,
                    ...(title === undefined || title === "" ? {} : { title }),
                    ...(seconds === undefined ? {} : { ms: seconds * 1000 }),
                  };
                }),
              )
            : yield* Effect.map(
                (() => {
                  const f = [...r.media].sort((a, b) => a.path.length - b.path.length)[0]!;
                  return host.at(f.volume, f.path, 0, false);
                })(),
                (at) => [{ file: at.path }],
              );
        if (state === "present") return listed;
        offline ??= listed;
      }
      return offline;
    });

  // The playlist's text: extended M3U, an `#EXTINF` of each entry's length
  // in whole seconds (-1 unknown) and title, then its file's path from the
  // playlist's folder with `/` between folders, as players on every OS
  // read it.  UTF-8, which media servers assume for `.m3u`.
  const playlistText = (list: ItemKey, kind: string, dir: string) =>
    Effect.gen(function* () {
      const lines = ["#EXTM3U"];
      for (const e of yield* inNumberOrder(list)) {
        const listed = yield* filesOfKind({ site: e.leads_site, id: e.leads_id }, kind);
        for (const l of listed ?? []) {
          const ms = listed!.length > 1 ? l.ms : (e.duration ?? undefined);
          const seconds = ms === undefined ? -1 : Math.round(ms / 1000);
          const title = (
            listed!.length > 1
              ? (l.title ?? path.basename(l.file, path.extname(l.file)))
              : (e.title ?? path.basename(l.file, path.extname(l.file)))
          ).replace(/[\r\n]+/g, " ");
          lines.push(`#EXTINF:${seconds},${title}`);
          lines.push(path.relative(dir, l.file).split(path.sep).join("/"));
        }
      }
      return `${lines.join("\n")}\n`;
    });

  // A list's playlists are written one at a time: each write reads what
  // Library last wrote there, which another write mustn't change meanwhile.
  // Each list has its own lock, so no list waits on another's.
  const listLocks = new Map<string, Semaphore.Semaphore>();
  const listLock = (list: ItemKey) => {
    const key = `${list.site}/${list.id}`;
    let s = listLocks.get(key);
    if (s === undefined) listLocks.set(key, (s = Semaphore.makeUnsafe(1)));
    return s;
  };

  const hashText = (text: string) => createHash("sha256").update(text).digest("hex");

  const recordPlaylist = (list: ItemKey, kind: string, at: string, stem: string, hash: string) =>
    Effect.gen(function* () {
      const v = yield* host.volumeOf(path.dirname(at));
      yield* sql`INSERT OR REPLACE INTO library_playlists (list_site, list_id, kind, volume, path, stem, hash)
        VALUES (${list.site}, ${list.id}, ${kind}, ${v.key},
          ${path.join(v.within, path.basename(at))}, ${stem}, ${hash})`;
    });

  // Writes the list's playlist of `kind` again from what the library holds
  // now: where it was written, while that file still holds what Library
  // wrote, or written there again when it is gone; a file the user changed
  // stays, and the playlist takes a free numbered name beside it.  A
  // playlist with no record is made only with `create`, in its folder,
  // named after the list, the list's second kind's (`second`, decided when
  // it was first marked) taking its kind in the name.  Its
  // move is journaled as a delivery's, under the playlist's own key, so a
  // write a crash cut short is recorded where it reached by the next.
  // Answers whether its mark is settled: written, unchanged, or
  // never to be written, as a name that can't fit in its folder or a first
  // playlist whose folder is gone; not while its folder's volume isn't
  // mounted or is offline, or a file system refuses the write, which leave
  // the mark for the next rewrite.  Under its list's lock (`listLock`).
  const writePlaylist = (
    list: ItemKey,
    kind: string,
    create?: { readonly dir: string; readonly base: string; readonly second: boolean },
  ): Effect.Effect<boolean, unknown> =>
    Effect.gen(function* () {
      const owner = `playlist:${list.site}/${list.id}/${kind}`;
      const rec = (yield* sql<{ volume: string; path: string; stem: string; hash: string }>`
            SELECT volume, path, stem, hash FROM library_playlists
            WHERE list_site = ${list.site} AND list_id = ${list.id} AND kind = ${kind}`)[0];
      let ours: { path: string; hash: string } | undefined;
      let stem: string;
      let dir: string;
      if (rec !== undefined) {
        const mount = yield* host.mountOf(rec.volume, true);
        if (mount === undefined) return false;
        ours = { path: path.join(mount, rec.path), hash: rec.hash };
        stem = rec.stem;
        dir = path.dirname(ours.path);
      } else if (create !== undefined && (yield* disk.exists(create.base))) {
        const title =
          (yield* sql<{ title: string | null }>`
                SELECT title FROM library_lists WHERE site = ${list.site} AND id = ${list.id}`)[0]
            ?.title ?? list.id;
        const fitted = yield* fitUnder(
          titleOnly(create.second ? `${title} (${kind})` : title),
          create.dir,
        );
        stem = fitted._tag === "fits" ? fitted.stem : list.id;
        dir = create.dir;
      } else if (create !== undefined)
        // Its folder gone, which a drive unplugged keeps for when it is back.
        return (yield* host.present(create.base)) !== "offline";
      else return true;
      if ((yield* host.present(dir)) === "offline") return false;
      // A write a crash cut short: recorded where it reached, else let go.
      for (const row of yield* sql<{ source: string; volume: string }>`
            SELECT source, volume FROM library_making_files WHERE task = ${owner}`) {
        // The temporary file is beside the playlist, on its volume.
        const mount = yield* host.mountOf(row.volume, true);
        if (mount === undefined) return false;
        const from = path.join(mount, row.source);
        const s = yield* settleMove(owner, {
          output: "playlist",
          parts: [],
          at: from,
          within: row.source,
        });
        if (s?.placed === true) {
          yield* recordPlaylist(list, kind, s.at, stem, s.hash);
          ours = { path: s.at, hash: s.hash };
        } else yield* disk.remove(from);
        yield* sql`DELETE FROM library_making_files WHERE task = ${owner} AND source = ${row.source}`;
      }
      if ((yield* disk.mkdir(dir)) === "too_long") return true;
      const text = yield* playlistText(list, kind, dir);
      const hash = hashText(text);
      if (ours !== undefined && ours.hash === hash && (yield* disk.exists(ours.path))) return true;
      const tmp = path.join(dir, `.arroxy-${randomId("m")}.m3u`);
      const made = yield* disk.createNew(tmp, text);
      if (made !== "made") return made === "too_long";
      const tmpAt = yield* withinOf(tmp);
      const g: Member = {
        f: { output: "playlist", parts: [], at: tmp, within: tmpAt },
        at: tmp,
        placed: false,
        hash,
        size: Buffer.byteLength(text),
      };
      // No numbered name staying free, as when a player saves its own copy
      // over each one, it can't be written: settled.
      const placed = yield* placeFile(
        owner,
        g,
        (n) => path.join(dir, `${numbered(stem, n)}.m3u`),
        { list: owner },
        ours,
      ).pipe(
        Effect.ensuring(Effect.ignore(disk.remove(tmp))),
        Effect.catchDefect(() => Effect.succeed(undefined)),
      );
      if (placed === undefined) return true;
      if (placed._tag !== "placed") {
        if (placed.reason.code !== "path_too_long") return false;
        // A name the volume refuses as too long: its limit is learned, as a
        // delivery's is, so the next rewrite fits a shorter one, until no
        // shorter one is left.
        const name = `${numbered(stem, 1)}.m3u`;
        const bytes = Buffer.byteLength(name);
        const v = yield* host.volumeOf(dir);
        if (bytes <= NAME_FLOOR || !(yield* disk.refuses(v.mount, name))) return true;
        yield* host.lowerNameLimit(
          v.key,
          Math.max(NAME_FLOOR, bytes - Math.max(1, Math.ceil(bytes / 16))),
        );
        return false;
      }
      yield* sql.withTransaction(
        Effect.gen(function* () {
          yield* recordPlaylist(list, kind, g.at, stem, hash);
          yield* sql`DELETE FROM library_making_files WHERE task = ${owner} AND source = ${tmpAt}`;
        }),
      );
      return true;
    }).pipe(
      Effect.catchCause((c) =>
        refusedByFiles(c) || isOffline(Cause.squash(c))
          ? Effect.succeed(false)
          : Effect.failCause(c),
      ),
    );

  // A result of `kind` was recorded for `item`, or an entry of a list was
  // had by one: every playlist of that kind of a list with an entry leading
  // to it is marked to be written again, and the entry's own list's (`made`),
  // made where it has none.  In the caller's transaction, beside what
  // it records; answers the lists marked, which `writeDue` then writes.
  const markPlaylists = (
    item: ItemKey,
    kind: string,
    made?: { readonly lists: ListsOf; readonly dir: string; readonly base: string },
  ) =>
    Effect.gen(function* () {
      const own = made?.lists.playlist;
      if (own !== undefined) {
        // The list's second kind when another kind has its playlist or was
        // marked for its first already, which a first mark decides for good.
        const others = yield* sql<{ kind: string }>`
          SELECT kind FROM library_playlists
            WHERE list_site = ${own.list.site} AND list_id = ${own.list.id} AND kind <> ${kind}
          UNION SELECT kind FROM library_playlists_due
            WHERE list_site = ${own.list.site} AND list_id = ${own.list.id} AND kind <> ${kind}
              AND dir IS NOT NULL`;
        yield* sql`INSERT INTO library_playlists_due
            (list_site, list_id, kind, marks, dir, base, second)
          VALUES (${own.list.site}, ${own.list.id}, ${kind}, 1, ${made!.dir}, ${made!.base},
            ${others.length > 0 ? 1 : 0})
          ON CONFLICT (list_site, list_id, kind) DO UPDATE SET marks = marks + 1,
            dir = excluded.dir, base = excluded.base, second = coalesce(second, excluded.second)`;
      }
      const lists = yield* sql<{ list_site: string; list_id: string }>`
        SELECT DISTINCT p.list_site, p.list_id FROM library_playlists p
        JOIN library_entries e ON e.list_site = p.list_site AND e.list_id = p.list_id
        WHERE p.kind = ${kind} AND e.leads_site = ${item.site} AND e.leads_id = ${item.id}`;
      for (const l of lists)
        yield* sql`INSERT INTO library_playlists_due (list_site, list_id, kind, marks)
          VALUES (${l.list_site}, ${l.list_id}, ${kind}, 1)
          ON CONFLICT (list_site, list_id, kind) DO UPDATE SET marks = marks + 1`;
      const marked = lists.map((l) => ({ site: l.list_site, id: l.list_id }));
      return own === undefined ||
        marked.some((l) => l.site === own.list.site && l.id === own.list.id)
        ? marked
        : [own.list, ...marked];
    });

  // Writes every playlist marked for each of `lists`, under its
  // list's lock, clearing each mark it settled
  // unless a newer one came meanwhile, which the next write takes: marks
  // that piled up while a write ran are one write.  A list whose write
  // fails otherwise, as the database refusing, keeps its marks, logged, and
  // fails no delivery; a defect still dies.
  const writeDue = (lists: ReadonlyArray<ItemKey>) =>
    Effect.forEach(
      lists,
      (list) =>
        listLock(list)
          .withPermits(1)(
            Effect.gen(function* () {
              const due = yield* sql<{
                kind: string;
                marks: number;
                dir: string | null;
                base: string | null;
                second: number | null;
              }>`SELECT kind, marks, dir, base, second FROM library_playlists_due
                WHERE list_site = ${list.site} AND list_id = ${list.id}`;
              for (const d of due) {
                const create =
                  d.dir === null || d.base === null
                    ? undefined
                    : {
                        dir: yield* host.follow(d.dir),
                        base: yield* host.follow(d.base),
                        second: d.second === 1,
                      };
                if (yield* writePlaylist(list, d.kind, create))
                  yield* sql`DELETE FROM library_playlists_due
                    WHERE list_site = ${list.site} AND list_id = ${list.id} AND kind = ${d.kind}
                      AND marks = ${d.marks}`;
              }
            }),
          )
          .pipe(
            Effect.catch((e) =>
              Effect.logWarning(`playlist of ${list.site}/${list.id} not written`, e),
            ),
          ),
      { discard: true },
    );

  // The day a delivery's name waits on: its entry's, when the name reads
  // its place on a newest-first list before its list counted that day,
  // which the planner leaves unknown rather than render it as a first
  // count it might lose.  The delivery holds until Library has counted the
  // day, once a walk lists the day whole, or the list's task ends or goes.
  // Why: a name fixed at delivery never takes a same-day count a later
  // listing of that day would change.  `counted` when Library counted it
  // since the plan was made, so the delivery is offered again at once,
  // named anew.
  const openDay = (m: Making) =>
    Effect.gen(function* () {
      const under = m.lists?.under;
      const uncounted = (segs: ReadonlyArray<Segment>) =>
        segs.some((g) => g.field === "place" && g.state === "unknown");
      if (under === undefined || !(uncounted(m.name ?? []) || uncounted(under.name))) return;
      const e = (yield* sql<{ date_day: string | null; date_count: number | null }>`
        SELECT date_day, date_count FROM library_entries
        WHERE list_site = ${under.list.site} AND list_id = ${under.list.id}
          AND leads_site = ${m.item.site} AND leads_id = ${m.item.id}`)[0];
      if (e === undefined || e.date_day === null) return;
      const walk = m.lists?.walk;
      if (walk === undefined)
        return yield* Effect.die(`${m.task}'s list ${under.list.id} has no walk`);
      return { day: e.date_day, counted: e.date_count !== null, walk };
    });

  // What `begin` decides, and the writes it makes once it is `started`,
  // kept apart: deciding reads the database and the drives and writes
  // nothing of Library's (Host's `ensureFolder` makes the task's folder,
  // and may record a volume it came across), so it can run outside the
  // write transaction that applies its answer.
  interface Decided {
    readonly begun: Begun;
    readonly apply: Effect.Effect<void, unknown>;
  }
  const decide = (m: Making, at: Micros, looks: Looks): Effect.Effect<Decided, unknown> => {
    const j = onDrives(looks);
    const answer = (begun: Begun): Decided => ({ begun, apply: Effect.void });
    return Effect.gen(function* () {
      const duplicates = m.duplicates ?? SHIPPED_DUPLICATES;
      const mine = yield* sql<{
        folder: string;
        kind: string;
        library_type: string;
        epoch: number;
        part_copy: number;
      }>`SELECT folder, kind, library_type, epoch, part_copy FROM library_making WHERE task = ${m.task}`;
      // Duplicates are judged while the task holds no making record of
      // this epoch: at its first `begin`, and again after it let the
      // record go holding no complete file (`abandon`).  While it holds
      // one, another task's result or making record never turns its
      // download away.
      const begun = mine[0]?.epoch === m.epoch;
      // A restart while its earlier epoch's delivery still lands waits
      // for it, then finds what it delivered had.
      const landing = (yield* sql<{ epoch: number }>`
          SELECT epoch FROM library_delivering WHERE task = ${m.task}`)[0];
      if (landing !== undefined && landing.epoch < m.epoch)
        return answer({
          _tag: "hold",
          hold: {
            code: "earlier_delivery",
            params: {},
            since: at,
            keys: [makingKey(m.item.site, m.item.id)],
            startNow: false,
            tryNow: false,
          },
        });
      // What the task itself delivered is had, whatever the duplicates
      // choice: in this epoch, before a crash cut it short, and, while it
      // holds no making record of this epoch, in an earlier one, since a
      // restart makes only what is missing.
      const ownFrom = Math.min(m.ownFrom ?? 1, m.epoch);
      for (const r of yield* resultsOf(m.item.site, m.item.id, m.kind, true))
        if (
          r.task === m.task &&
          (r.epoch === m.epoch || (!begun && (r.epoch ?? 0) >= ownFrom)) &&
          sameParts(r.parts, m.parts)
        ) {
          const state = yield* j.stateOf(r);
          if (state === "present" || state === "offline")
            return answer({
              _tag: "had",
              result: r.id,
              own: true,
              present: state === "present",
            });
        }
      let notFound: string | undefined;
      if (duplicates !== "again" && !begun && m.partCopy !== true) {
        const { had, found } = yield* j.hadOf(m.item, m.kind, m.parts, duplicates, m.codec);
        if (had !== undefined)
          return answer({
            _tag: "had",
            result: had.r.id,
            own: had.r.task === m.task && (had.r.epoch ?? 0) >= ownFrom,
            present: had.state === "present",
          });
        notFound = found.find((f) => f.state === "not_found")?.r.id;
        const others = yield* sql<{ task: string; kind: string }>`
              SELECT task, kind FROM library_making
              WHERE item_site = ${m.item.site} AND item_id = ${m.item.id} AND task <> ${m.task}
                AND part_copy = 0`;
        for (const o of others)
          if (o.kind === m.kind && sameParts(yield* makingParts(o.task), m.parts))
            return answer({
              _tag: "hold",
              hold: {
                code: "same_parts",
                params: { task: o.task },
                since: at,
                keys: [makingKey(m.item.site, m.item.id)],
                startNow: false,
                tryNow: false,
              },
            });
      }
      const day = m.delivers === true ? yield* openDay(m) : undefined;
      if (day !== undefined)
        return answer({
          _tag: "hold",
          hold: {
            code: "day_open",
            params: { day: day.day, task: day.walk },
            since: at,
            ...(day.counted ? { until: at } : {}),
            keys: [daysKey(m.lists!.under!.list)],
            startNow: false,
            tryNow: false,
          },
        });
      // The folder is fixed from `begin` (ARCHITECTURE.md, Tasks).
      const folder = mine[0]?.folder ?? m.folder;
      // Where it is now: its drive may be mounted elsewhere.
      const where = yield* looks.follow(folder);
      const under = m.lists?.under;
      const placed = yield* j.placeOf({
        folder,
        where,
        libraryType: m.libraryType,
        ...(under === undefined ? {} : { under }),
        ...(m.name === undefined ? {} : { name: m.name }),
        ...(m.work === undefined ? {} : { work: m.work }),
        ...(m.split === undefined ? {} : { split: m.split }),
      });
      if (placed._tag === "too_long")
        return answer({
          _tag: "failed",
          failure: { code: "path_too_long", params: { path: folder } },
        });
      const lists = m.lists === undefined ? null : JSON.stringify(m.lists);
      const ready = yield* looks.ensureFolder(where, at, m.need);
      if (ready._tag === "hold") return answer({ _tag: "hold", hold: ready.hold });
      if (ready._tag === "failed")
        return answer({
          _tag: "failed",
          failure: { code: ready.code, params: { path: folder } },
        });
      const apply = Effect.gen(function* () {
        if (placed.place !== undefined && under !== undefined)
          yield* placeListFolder(under.list, m.libraryType, folder, placed.place, at);
        if (mine.length === 0) {
          // Which tells of the item's change, the making record included.
          yield* recordItem(m.item, m.item.link, m.catalog, "keeps");
          yield* sql`
              INSERT INTO library_making (task, epoch, item_site, item_id, kind, part_copy, library_type, folder, since, lists)
              VALUES (${m.task}, ${m.epoch}, ${m.item.site}, ${m.item.id}, ${m.kind},
                ${m.partCopy === true ? 1 : 0}, ${m.libraryType}, ${folder}, ${at}, ${lists})`;
          for (const p of m.parts)
            yield* sql`INSERT INTO library_making_parts (task, part) VALUES (${m.task}, ${p})`;
        } else {
          const was = mine[0]!;
          yield* sql`UPDATE library_making SET lists = ${lists} WHERE task = ${m.task}`;
          if (
            was.kind !== m.kind ||
            was.part_copy !== (m.partCopy === true ? 1 : 0) ||
            was.library_type !== m.libraryType ||
            was.epoch !== m.epoch ||
            !sameParts(yield* makingParts(m.task), m.parts)
          ) {
            yield* sql`UPDATE library_making SET kind = ${m.kind}, library_type = ${m.libraryType},
                epoch = ${m.epoch}, part_copy = ${m.partCopy === true ? 1 : 0} WHERE task = ${m.task}`;
            yield* sql`DELETE FROM library_making_parts WHERE task = ${m.task}`;
            for (const p of m.parts)
              yield* sql`INSERT INTO library_making_parts (task, part) VALUES (${m.task}, ${p})`;
            // A task held on what this one made before may go now.
            yield* wake(makingKey(m.item.site, m.item.id));
            yield* itemChanged(m.item);
          }
        }
      });
      return {
        begun: {
          _tag: "started",
          folder,
          where,
          volume: ready.volume,
          ...(notFound === undefined ? {} : { notFound }),
        },
        apply,
      } satisfies Decided;
    });
  };

  // The answers `looks` gave, by what was asked: the look's name and all its
  // arguments (both passes share `at`).  A look is `record`ed as it is
  // made, or `reuse`d, which answers from the record and looks live for
  // what it doesn't hold.
  const memoed = (live: Looks, seen: Map<string, unknown>, mode: "record" | "reuse"): Looks => {
    const via =
      <A extends ReadonlyArray<unknown>, B>(name: string, ask: (...a: A) => Effect.Effect<B>) =>
      (...a: A): Effect.Effect<B> => {
        const key = `${name}\0${JSON.stringify(a)}`;
        if (mode === "reuse" && seen.has(key)) return Effect.succeed(seen.get(key) as B);
        return Effect.tap(ask(...a), (b) => Effect.sync(() => void seen.set(key, b)));
      };
    return {
      follow: via("follow", live.follow),
      volumeOf: via("volumeOf", live.volumeOf),
      mountOf: via("mountOf", live.mountOf),
      present: via("present", live.present),
      ensureFolder: via("ensureFolder", live.ensureFolder),
    };
  };

  // `begin`'s two passes.  The first decides outside any transaction,
  // looking live and recording each answer, so a slow drive never holds
  // SQLite's write lock (and with it every write in the core).  The second
  // decides again inside the transaction, from the database as it is
  // there, answering each look from the record, and applies the writes.
  // Races therefore land as they would have in one transaction: a task
  // that committed in between makes this one hold or find its result had.
  // The known limit: a look the second pass has no answer for, which only
  // a commit in the gap brings (a result delivered meanwhile, whose file
  // nobody looked at; a hold that lifted, as another task abandoning, an
  // earlier delivery landing or a list's day closing, so the decision now
  // reaches `ensureFolder`, its make included), looks live inside the
  // transaction, bounded by Host's 5 s guard.  The first pass's folder make
  // is harmless: it makes only the task's folder, which the second pass may
  // refuse only after such a commit, and then at worst an empty folder the
  // task would have used stays.  Both passes share `at`.
  const beginIn = (m: Making, at: Micros): Effect.Effect<Begun, unknown> =>
    Effect.gen(function* () {
      const seen = new Map<string, unknown>();
      yield* decide(m, at, memoed(host, seen, "record"));
      return yield* sql.withTransaction(
        Effect.gen(function* () {
          const { begun, apply } = yield* decide(m, at, memoed(host, seen, "reuse"));
          yield* apply;
          return begun;
        }),
      );
    });

  // Moves outputs made later from the work folder: beside `result`'s
  // files, under the stem of the media file's current name, so a renamed
  // video keeps its pairs (refitted, with `shortened`, when it can't keep
  // the room suffixes need, the recorded stem when it can't fit at all),
  // and recorded with it; or into the folder a list keeps for its own
  // files, each under its own name, recorded with the list.  A taken name
  // gets the next free number after its suffix (`.en (2).srt`), never
  // replacing a file but a list's own that Library wrote and that still
  // holds what it wrote, which is rewritten in place.  Journaled like
  // `deliver`, so a retry after a crash finishes the move.  A file that
  // can't be moved, its name too long or its folder offline, is `notMade`
  // with why, and the rest still go: an extra never fails its task
  // (ARCHITECTURE.md, Failures, "A task's main output is required").
  const deliverMore = (
    task: string,
    to: { readonly result: string } | { readonly list: ListTarget },
    files: ReadonlyArray<WorkFile>,
    own: Effect.Effect<void, unknown> = Effect.void,
  ) =>
    Effect.gen(function* () {
      const b = "result" in to ? yield* besideResult(to.result) : yield* besideList(to.list);
      const result = "result" in to ? { result: to.result } : {};
      if (b._tag === "unready")
        return {
          _tag: "delivered",
          ...result,
          files: [],
          notMade: files.map((f) => ({ from: f.at, reason: b.reason })),
        } as const;
      return yield* Effect.gen(function* () {
        const notMade: Array<NotMade> = [];
        const delivered: Array<{ output: string; path: string; renamed: boolean }> = [];
        const placed: Array<Member> = [];
        // Every file settled from what an earlier try left, and hashed,
        // before Library takes the delivery on.
        const group: Array<Member> = [];
        for (const f of files) {
          const s0 = yield* settleMove(task, f);
          if (s0 === undefined) return { _tag: "missing", from: f.at } as const;
          group.push({ f, ...s0 });
        }
        yield* own;
        for (const g of group) {
          const f = g.f;
          const r = yield* placeFile(task, g, (n) => b.destAt(f, n), b.as, b.ours(f));
          if (r._tag === "failed") {
            notMade.push({ from: f.at, reason: r.reason });
            continue;
          }
          placed.push(g);
          delivered.push({ output: f.output, path: g.at, renamed: r.renamed });
          if (b.link !== undefined) yield* host.markDownloaded(g.at, b.link);
        }
        const ats = new Map<Member, { rel: string; mtime: number; source: string }>();
        for (const g of placed)
          ats.set(g, {
            rel: yield* relOf(g.at),
            mtime: yield* mtimeOf(g.at),
            source: g.f.within,
          });
        yield* sql.withTransaction(
          Effect.gen(function* () {
            for (const g of placed) {
              yield* b.record(g, ats.get(g)!);
              yield* sql`DELETE FROM library_making_files WHERE task = ${task} AND source = ${ats.get(g)!.source}`;
            }
            yield* b.recorded;
            yield* sql`DELETE FROM library_delivering WHERE task = ${task}`;
          }),
        );
        return {
          _tag: "delivered",
          ...result,
          files: delivered,
          ...(b.shortened === undefined || placed.length === 0 ? {} : { shortened: b.shortened }),
          ...(notMade.length === 0 ? {} : { notMade }),
        } as const;
      }).pipe(
        // A volume that stopped answering before the files were recorded:
        // none is made now, and what moved stays journaled for the next
        // try.  Each reads as its folder offline, never the hidden work
        // folder a call on its source met.
        Effect.catchIf(isOffline, () =>
          Effect.succeed({
            _tag: "delivered",
            ...result,
            files: [],
            notMade: files.map((f) => ({
              from: f.at,
              reason: offlineReason(path.dirname(b.destAt(f, 0))),
            })),
          } as const),
        ),
      );
    }).pipe(
      // Where the files go, unread while its volume doesn't answer.
      Effect.catchIf(isOffline, (e) =>
        Effect.succeed({
          _tag: "delivered",
          ...("result" in to ? { result: to.result } : {}),
          files: [],
          notMade: files.map((f) => ({
            from: f.at,
            reason: offlineReason(path.dirname(e.path)),
          })),
        } as const),
      ),
      (e) => ("result" in to ? inResult(to.result)(e) : e),
    );

  // The folder a task's `begin` fixed, while it is being made.
  const folderOf = (task: string) =>
    Effect.map(
      sql<{ folder: string }>`SELECT folder FROM library_making WHERE task = ${task}`,
      (r) => r[0]?.folder,
    );

  // ---- Deliveries Library carries out on its own: from the moment
  // every file is hashed, its record holds the request, and Library's own
  // fiber moves the files and records them (ARCHITECTURE.md, Tasks, "Each
  // output is delivered").  Its outcome goes to `landed`, whether its task is
  // running, ended or gone.  Before it moves a file it reserves the file's
  // destination, a name no file or other delivery holds, with the hash it
  // must end up holding, and it moves it without ever replacing a file: a
  // hard link, or on a drive without them a rename over an empty
  // placeholder it made exclusively.  A start after a crash finishes it,
  // whatever the task's state, instead of delivering a second copy, and one
  // whose volume is offline waits for it.
  interface Run {
    fiber?: Fiber.Fiber<void>;
    owned: boolean;
    stopped: boolean;
    // The epoch it delivers for, and whether it delivers the result.
    readonly epoch: number;
    readonly result: boolean;
  }
  // The request as it reads where its work folder's volume is mounted now,
  // each work file resolved; `offline` while the volume isn't mounted, which
  // keeps the record for when it is.
  const resolveRequest = (
    request: DeliveryRequest,
  ): Effect.Effect<{ readonly request: RequestOf<WorkFile> } | { readonly offline: string }> =>
    Effect.gen(function* () {
      const root = yield* host.at(request.work.volume, request.work.within, 0, true);
      if (root._tag === "offline") return { offline: root.path };
      const files = request.files.map(({ from, ...f }): WorkFile => ({
        ...f,
        at: path.join(root.path, from),
        within: path.join(request.work.within, from),
      }));
      return { request: { ...request, files } as RequestOf<WorkFile> };
    });
  const runs = new Map<string, Run>();
  let landed: (l: Landed) => Effect.Effect<void> = () => Effect.void;
  const run = (
    task: string,
    epoch: number,
    request: DeliveryRequest,
    owned: boolean,
  ): Effect.Effect<void> =>
    Effect.gen(function* () {
      const state: Run = { owned, stopped: false, epoch, result: request.to === "result" };
      runs.set(task, state);
      // Before the attempt looks at any volume: a drive that answers again
      // while it runs ends the wait to try it again (`retryLater`).
      const since = host.mountsSeen();
      // The hand-off, which no interrupt splits: once it began, the
      // delivery is Library's; a stop that came first ends it here.
      const own = Effect.uninterruptible(
        Effect.suspend(() => {
          if (state.owned) return Effect.void;
          if (state.stopped) return Effect.interrupt;
          state.owned = true;
          return Effect.asVoid(sql`INSERT OR REPLACE INTO library_delivering (task, epoch, request)
            VALUES (${task}, ${epoch}, ${JSON.stringify(request)})`);
        }),
      );
      const at = yield* resolveRequest(request);
      const r = "request" in at ? at.request : undefined;
      const body: Effect.Effect<Delivered | DeliveredToList, unknown> =
        r === undefined
          ? Effect.as(own, {
              _tag: "offline",
              folder: (at as { offline: string }).offline,
            } as const)
          : r.to === "result"
            ? lib.deliver(task, r.files, r.fetched, r.at, r.name, r.record, own)
            : deliverMore(
                task,
                r.to === "beside" ? { result: r.result } : { list: r.list },
                r.files,
                own,
              );
      state.fiber = yield* Effect.forkDetach(
        Effect.gen(function* () {
          // A drain that came before this fiber was recorded stopped nothing.
          if (drained) {
            if (runs.get(task) === state) runs.delete(task);
            return;
          }
          const exit = yield* Effect.exit(body);
          // Stopped before it was Library's, or by a drain: its record, if
          // any, finishes it at the next start.
          if (Exit.hasInterrupts(exit)) {
            if (runs.get(task) === state) runs.delete(task);
            return;
          }
          const offline = Exit.isSuccess(exit) && exit.value._tag === "offline";
          // Its own outcome's place, never a later run's the landing started.
          const settle = () => void (concluding.get(task) === state && concluding.delete(task));
          yield* Effect.uninterruptible(
            Effect.gen(function* () {
              // Until its record goes, no resume takes it up again.
              concluding.set(task, state);
              if (runs.get(task) === state) runs.delete(task);
              if (!offline) {
                yield* sql`DELETE FROM library_delivering WHERE task = ${task} AND epoch = ${epoch}`;
                // Whatever waits on what this task makes looks again.
                for (const m of yield* sql<{ item_site: string; item_id: string }>`
                  SELECT item_site, item_id FROM library_making WHERE task = ${task}`)
                  yield* wake(makingKey(m.item_site, m.item_id));
              }
              // An outcome that holds no result for the epoch, a missing file
              // or a failure, leaves nothing in hand: a start its landing
              // causes, as the task makes the file again, runs.  A delivered
              // or held-up one stays in hand until Tasks has heard it, so a
              // start meanwhile runs no second delivery (`startDelivery`).
              const holds =
                Exit.isSuccess(exit) &&
                (exit.value._tag === "delivered" || exit.value._tag === "offline");
              if (!holds) settle();
              yield* landed({ task, epoch, request, exit });
            }).pipe(Effect.ignore, Effect.ensuring(Effect.sync(settle))),
          );
          // A volume that stopped answering: the record stays, and Library
          // tries again after a while, whatever became of its task.
          if (offline) yield* retryLater(task, since);
        }),
      );
    });
  // The deliveries a quiet volume held up, each waiting in a fiber of its
  // own (`retryLater`), which a drain interrupts.
  const parked = new Map<string, { fiber?: Fiber.Fiber<void> }>();
  let drained = false;
  // The deliveries whose outcome is landing.
  const concluding = new Map<string, Run>();
  // Whether a delivery is in hand: running, or its outcome landing.
  const inHand = (task: string) => runs.has(task) || concluding.has(task);
  // Whether the delivery in hand is the one of the task's result for `epoch`.
  const resultInHand = (task: string, epoch: number) => {
    const r = runs.get(task) ?? concluding.get(task);
    return r !== undefined && r.result && r.epoch === epoch;
  };
  // Tries a delivery a quiet volume held up again after a while, or as
  // soon as Host has seen a change since `since`, as a drive answering
  // again, unless its task delivered it meanwhile.
  const retryLater = (task: string, since: number): Effect.Effect<void> =>
    Effect.gen(function* () {
      if (parked.has(task) || drained) return;
      const wait: { fiber?: Fiber.Fiber<void> } = {};
      parked.set(task, wait);
      const done = Effect.sync(() => void (parked.get(task) === wait && parked.delete(task)));
      wait.fiber = yield* Effect.forkDetach(
        Effect.gen(function* () {
          yield* Effect.raceFirst(
            Effect.sleep(Duration.millis(RETRY_MS)),
            host.untilMountsChange(since),
          );
          yield* done;
          const again = host.mountsSeen();
          const r = (yield* sql<{ epoch: number; request: string }>`
            SELECT epoch, request FROM library_delivering WHERE task = ${task}`)[0];
          const request = r === undefined ? undefined : requestOf(r.request);
          if (r === undefined || request === undefined || drained || inHand(task)) return;
          if ("offline" in (yield* resolveRequest(request))) return yield* retryLater(task, again);
          yield* run(task, r.epoch, request, true);
        }).pipe(Effect.ignore, Effect.ensuring(done)),
      );
    });

  // Records that something of the list was delivered under `libraryType`;
  // only the first such call sets the list's type, which its record shows,
  // so a watch of the list hears it then.
  const deliveredUnder = (list: ItemKey, libraryType: string): Effect.Effect<void, unknown> =>
    Effect.flatMap(listsPart.setType(list, libraryType), (set) =>
      set ? itemChanged(list) : Effect.void,
    );
  const { setType: _setType, ...listsOwn } = listsPart;
  // The results a `where` names, newest first, part copies included,
  // and only those of `within` when it is given.  Each field narrows;
  // `text` looks in the result's id and the item's title, id and link.
  // Only `state` reads the files, and only when it is asked.  Each comes
  // with its place in that order, `[-made, -rowid]`, which holds as
  // results are made: none is ever deleted from the table.
  const selectResultsPlaced = (
    w: ResultWhere,
    within?: ReadonlyArray<string>,
  ): Effect.Effect<
    ReadonlyArray<{ readonly key: string; readonly at: readonly [number, number] }>,
    unknown
  > =>
    Effect.gen(function* () {
      const ids: ReadonlyArray<string> | undefined =
        within === undefined
          ? w.ids
          : within.filter((k) => w.ids === undefined || w.ids.includes(k as never));
      const rows = yield* sql<{
        rowid: number;
        id: string;
        item_site: string;
        item_id: string;
        kind: string;
        library_type: string;
        made: number;
        link: string;
        catalog: string;
        gone: number | null;
        deleted: number | null;
      }>`
        SELECT r.rowid, r.id, r.item_site, r.item_id, r.kind, r.library_type, r.made,
          i.link, i.catalog, i.gone, r.deleted
        FROM library_results r
        JOIN library_items i ON i.site = r.item_site AND i.id = r.item_id
        WHERE ${ids === undefined ? null : JSON.stringify(ids)} IS NULL
          OR r.id IN (SELECT value FROM json_each(${ids === undefined ? "[]" : JSON.stringify(ids)}))
        ORDER BY r.made DESC, r.rowid DESC`;
      const after = w.made?.after === undefined ? undefined : fromRfc3339(w.made.after);
      const before = w.made?.before === undefined ? undefined : fromRfc3339(w.made.before);
      const out: Array<{ readonly key: string; readonly at: readonly [number, number] }> = [];
      const sites = w.site === undefined ? undefined : siteKeys(w.site);
      for (const r of rows) {
        if (
          w.item !== undefined &&
          !w.item.some((k) => k.site === r.item_site && k.id === r.item_id)
        )
          continue;
        if (sites !== undefined && !sites.has(r.item_site)) continue;
        if (w.kind !== undefined && !w.kind.includes(r.kind as never)) continue;
        if (w.libraryType !== undefined && !w.libraryType.includes(r.library_type as never))
          continue;
        if (after !== undefined && r.made < after) continue;
        if (before !== undefined && r.made >= before) continue;
        if (w.gone !== undefined && (r.gone !== null) !== w.gone) continue;
        const catalog = catalogOf(r.catalog) as { readonly [k: string]: unknown };
        if (
          w.catalog !== undefined &&
          !Object.entries(w.catalog).every(([k, v]) => catalog[k] === v)
        )
          continue;
        if (w.text !== undefined) {
          const t = w.text.toLowerCase();
          const title = typeof catalog["title"] === "string" ? catalog["title"] : undefined;
          if (![r.id, title, r.item_id, r.link].some((h) => h?.toLowerCase().includes(t))) continue;
        }
        if (w.state !== undefined) {
          const state =
            r.deleted !== null
              ? "deleted"
              : stateFrom(false, yield* Effect.forEach(yield* mediaOf(r.id), fileState));
          if (!w.state.includes(state as never)) continue;
        }
        out.push({ key: r.id, at: [-r.made, -r.rowid] });
      }
      return out;
    });
  const selectResults = (w: ResultWhere, within?: ReadonlyArray<string>) =>
    Effect.map(selectResultsPlaced(w, within), (rs) => rs.map((r) => r.key));

  const lib = {
    // Lists and their entries (see that section).
    ...listsOwn,
    deliveredUnder,
    listFolders,
    // Tells the hub, once committed, that something an entry's record
    // reads beside its row changed, as a decision about it.
    entryChanged,

    // The gate before each step that makes the main output (ARCHITECTURE.md,
    // Library, "`begin` is Library's one gate"), idempotent.  `had` when
    // this epoch already delivered the result.  While the task has no making
    // record of this epoch, unless the duplicates choice is to download
    // again, `had` when a result of the kind, made from exactly these parts,
    // is in a state the choice skips, looking for its files first, and a
    // hold naming the other task while that task's making record could make
    // this task had (the same kind and parts, never a part copy's).
    // Otherwise it checks the name fits, makes the folder through Host's
    // `ensureFolder`, which checks its room, and records what is being made:
    // the task's own record takes the kind, parts, library type and epoch its
    // plan gives now, so a plan changed since its last `begin` is what others
    // hold on.  Why: nothing is fetched twice at once, an audio task never
    // waits on the video being made of the same item, and a recorded state
    // can be older than the user's last trip to Finder.  An entry's task
    // under a list's folder places that folder here, in the write
    // transaction, when no entry placed it under this type and folder choice,
    // and its name fits under it; one had places it too, and its result joins
    // its list's playlist.
    begin: (m: Making, at: Micros): Effect.Effect<Begun, unknown> =>
      Effect.tap(beginIn(m, at), (b) =>
        b._tag !== "had" || m.lists?.playlist === undefined || m.partCopy === true
          ? Effect.void
          : Effect.gen(function* () {
              const folder = (yield* folderOf(m.task)) ?? m.folder;
              const under = m.lists?.under;
              const placed = yield* placedDir(
                { folder, libraryType: m.libraryType, ...(under === undefined ? {} : { under }) },
                at,
              );
              if (placed === undefined) return;
              const marked = yield* sql.withTransaction(
                markPlaylists(m.item, m.kind, {
                  lists: m.lists!,
                  dir: placed.dir,
                  base: placed.where,
                }),
              );
              yield* writeDue(marked);
            }),
      ),

    // Names the main output's files and moves them from the work folder
    // into the folder `begin` fixed, then records the result, finishing
    // whatever an earlier call left half done.  `name`: the planner's
    // rendering of the names choice, which every file takes as its stem
    // with its own suffix; the stem is fixed once chosen and recorded with
    // the result.  A name the volume refuses as too long lowers that
    // volume's learned limit and is fitted again: a finished download never
    // fails on its name.  Its own transactions only: callers run it outside
    // their locks, since hashing a large file takes a while.
    // **Delivery never replaces a file it didn't write:** a taken name,
    // compared case-insensitively after Unicode normalization, gets a free,
    // numbered name with a notice, unless it holds a file of this item that
    // no result records, which is adopted, or a file this same result or
    // list recorded there with the hash it wrote, which is rewritten in
    // place, as a restart's re-delivery or a list's `.m3u` or NFO is.  Why:
    // no file the user has or edited is overwritten, and two items with one
    // title never share a record.
    deliver: (
      task: string,
      files: ReadonlyArray<WorkFile>,
      fetched: {
        readonly engine: string;
        readonly identity: string;
        readonly formats: ReadonlyArray<StoredFormat>;
      },
      at: Micros,
      name: ReadonlyArray<Segment>,
      record: ResultRecord = {},
      // Runs once every file is hashed, before the first journal row.
      own: Effect.Effect<void, unknown> = Effect.void,
    ): Effect.Effect<Delivered, unknown> =>
      Effect.gen(function* () {
        const rows = yield* sql<{
          epoch: number;
          item_site: string;
          item_id: string;
          kind: string;
          part_copy: number;
          library_type: string;
          folder: string;
          stem: string | null;
          stem_volume: string | null;
          stem_number: number | null;
          stem_shortened: number | null;
          lists: string | null;
        }>`SELECT epoch, item_site, item_id, kind, part_copy, library_type, folder, stem,
            stem_volume, stem_number, stem_shortened, lists
          FROM library_making WHERE task = ${task}`;
        const m0 = rows[0];
        if (m0 === undefined) return yield* Effect.die(`deliver without begin: ${task}`);
        const lists = m0.lists === null ? undefined : (JSON.parse(m0.lists) as ListsOf);
        const under = lists?.under;
        // Under its list's folder, which `begin` placed.
        const placed = yield* placeOf({
          folder: m0.folder,
          libraryType: m0.library_type,
          ...(under === undefined ? {} : { under }),
        });
        const m = { ...m0, folder: placed._tag === "fits" ? placed.dir : m0.folder };
        const base = placed.where;
        const parts = yield* makingParts(task);
        // Every file settled from what an earlier try left, and hashed once.
        const group: Array<Member> = [];
        for (const f of files) {
          const s = yield* settleMove(task, f);
          if (s === undefined) return { _tag: "missing", from: f.at } as const;
          group.push({ f, ...s });
        }
        yield* own;
        // Each chapter's name, fitted to the volume's limit as it stands,
        // again whenever a refusal lowers it.
        // `under`: the folder of the stem chosen, whose whole path then
        // bounds each name too.
        const nameChapters = (under?: string) =>
          Effect.gen(function* () {
            const limit = (yield* host.volumeOf(m.folder)).nameLimit ?? 255;
            const room = under === undefined ? limit : roomBelow(under, platform) - SUFFIX_ROOM;
            for (const [i, g] of group.entries())
              if (g.f.chapter !== undefined)
                group[i] = {
                  ...g,
                  f: {
                    ...g.f,
                    chapterAs: chapterName(g.f.chapter, extOf(g.f), Math.min(limit, room)),
                  },
                };
          });
        yield* nameChapters();
        const at_ = (stem: string, g: Member) => destOf(stem, g.f);
        // Where the volume it was chosen on is mounted now.
        let stem = m.stem === null ? undefined : yield* mountOrOffline(m.stem_volume!, m.stem);
        let number = m.stem_number ?? 1;
        let shortened = m.stem_shortened === 1;
        // The whole path was refused, though its names fit: the shortest name.
        let pathRefused = false;

        // A stem for the whole group under `m.folder`: the name fitted, its
        // folders made, numbered past any clash with any of its names, and
        // reserved for every file.  `too_long` when the volume refused a
        // folder's name.
        const choose = Effect.gen(function* () {
          const split = record.split === undefined ? undefined : (true as const);
          let fitted = pathRefused
            ? yield* fitUnder(titleOnly(m.item_id), m.folder, undefined, split)
            : yield* fitUnder(name, m.folder, undefined, split);
          if (fitted._tag === "too_long")
            fitted = yield* fitUnder(titleOnly(m.item_id), m.folder, undefined, split);
          const f =
            fitted._tag === "fits"
              ? fitted
              : {
                  dirs: [],
                  stem: m.item_id.replace(/[^\p{L}\p{N}._ -]/gu, "_").slice(0, NAME_FLOOR),
                  shortened: true,
                };
          const dir = path.join(m.folder, ...f.dirs);
          if ((yield* disk.mkdir(dir)) === "too_long")
            return { _tag: "too_long", dest: path.join(dir, f.stem) } as const;
          yield* nameChapters(path.join(dir, f.stem));
          for (let n = 1; ; n++) {
            const s = path.join(dir, numbered(f.stem, n));
            if (yield* reserve(task, group, s, n, f.shortened))
              return { _tag: "chosen", stem: s, number: n, shortened: f.shortened } as const;
          }
        });

        // A name the volume refused as too long.  When a name of its longest
        // component's length is refused on the volume itself, the volume's
        // limit goes below it, unless the name was fitted under a limit
        // learned higher than the one in force now; when it isn't, the whole
        // path was too long, which lowers nothing, and the shortest name is
        // taken.
        const refused = (dest: string) =>
          Effect.gen(function* () {
            const longest = path
              .relative(m.folder, dest)
              .split(path.sep)
              .reduce((a, b) => (Buffer.byteLength(b) > Buffer.byteLength(a) ? b : a));
            const bytes = Buffer.byteLength(longest);
            const v = yield* host.volumeOf(m.folder);
            if (bytes > (v.nameLimit ?? 255)) return;
            if (yield* disk.refuses(v.mount, longest)) {
              if (bytes <= NAME_FLOOR) return yield* Effect.die(`no name fits under ${m.folder}`);
              yield* host.lowerNameLimit(
                v.key,
                Math.max(NAME_FLOOR, bytes - Math.max(1, Math.ceil(bytes / 16))),
              );
            } else if (pathRefused) return yield* Effect.die(`no path fits under ${m.folder}`);
            else pathRefused = true;
          });

        for (let tries = 0; ; tries++) {
          if (tries >= CHOICES) return yield* Effect.die(`no name stays free under ${m.folder}`);
          // The stem chosen before holds while its names are ours or free;
          // otherwise the whole group takes a stem chosen anew, numbered.
          if (stem !== undefined) yield* nameChapters(stem);
          if (stem === undefined || !(yield* reserve(task, group, stem, number, shortened))) {
            const c = yield* choose;
            if (c._tag === "too_long") {
              yield* refused(c.dest);
              yield* nameChapters();
              stem = undefined;
              continue;
            }
            ({ stem, number, shortened } = c);
          }
          let failed: { readonly why: "taken" | "too_long"; readonly dest: string } | undefined;
          for (const g of group) {
            if (g.placed && g.at === at_(stem, g)) continue;
            const r = yield* move(task, g);
            if (r === "moved") continue;
            failed = { why: r, dest: at_(stem, g) };
            break;
          }
          if (failed === undefined) break;
          // The group moves on together: every name it reserved and didn't
          // reach goes back, and files already placed move to the next stem.
          for (const g of group) {
            if (g.placed && g.at === at_(stem, g)) continue;
            const r = yield* rowOf(task, g.f);
            if (r !== undefined && r.moved === 0) yield* unreserve(task, g.f, r.was);
          }
          if (failed.why === "too_long") {
            yield* refused(failed.dest);
            yield* nameChapters();
          }
          stem = undefined;
        }
        // Marked before their times are read, as a mark may move them.
        const link = yield* itemLinkOf({ site: m0.item_site, id: m0.item_id });
        if (link !== undefined) for (const g of group) yield* host.markDownloaded(g.at, link);
        const id = randomId("r");
        // Every file sits beside the stem, or in a folder beside it, on its volume.
        const v = yield* host.volumeOf(path.dirname(stem));
        const rel = (p: string) => path.join(v.within, path.relative(path.dirname(stem!), p));
        const mtimes = new Map<string, number>();
        for (const g of group) mtimes.set(g.at, yield* mtimeOf(g.at));
        const marked = yield* sql.withTransaction(
          Effect.gen(function* () {
            yield* sql`
              INSERT INTO library_results
                (id, item_site, item_id, kind, part_copy, library_type, task, epoch, made, engine, identity, formats, volume, stem, record)
              VALUES (${id}, ${m.item_site}, ${m.item_id}, ${m.kind}, ${m.part_copy}, ${m.library_type}, ${task}, ${m.epoch}, ${at},
                ${fetched.engine}, ${fetched.identity}, ${JSON.stringify(fetched.formats)},
                ${v.key}, ${rel(stem!)}, ${JSON.stringify(record)})`;
            for (const p of parts)
              yield* sql`INSERT INTO library_result_parts (result, part) VALUES (${id}, ${p})`;
            for (const g of group)
              yield* sql`
                INSERT INTO library_files (result, output, part, path, volume, size, hash, mtime, arrived)
                VALUES (${id}, ${g.f.output}, ${partOf(g.f)}, ${rel(g.at)},
                  ${v.key}, ${g.size}, ${g.hash}, ${mtimes.get(g.at)!},
                  ${g.f.arrived === undefined ? null : JSON.stringify(g.f.arrived)})`;
            yield* sql`DELETE FROM library_making WHERE task = ${task}`;
            yield* sql`DELETE FROM library_making_files WHERE task = ${task}`;
            yield* sql`DELETE FROM library_delivering WHERE task = ${task}`;
            yield* changed({ type: "result", key: id });
            // Each list it came from takes the type it was first delivered under.
            for (const l of lists?.origin ?? []) yield* deliveredUnder(l, m.library_type);
            // Its lists' playlists, marked with the result.
            return m.part_copy !== 0
              ? []
              : yield* markPlaylists(
                  { site: m.item_site, id: m.item_id },
                  m.kind,
                  lists === undefined ? undefined : { lists, dir: m.folder, base },
                );
          }),
        );
        yield* wake(makingKey(m.item_site, m.item_id));
        yield* writeDue(marked);
        return {
          _tag: "delivered",
          result: id,
          files: group.map((g) => ({ output: g.f.output, path: g.at, renamed: number > 1 })),
          ...(shortened ? { shortened: path.basename(stem!) } : {}),
        } as const;
      }).pipe(
        Effect.catchIf(isOffline, (e) =>
          Effect.map(
            folderOf(task),
            (folder) => ({ _tag: "offline", folder: folder ?? path.dirname(e.path) }) as const,
          ),
        ),
      ),

    // When a task ends without its main output, or holds no complete file
    // of its picks any more: no other task waits on it, and a delivery it
    // gave up mid-way is settled.  A rework's replace not yet in place is
    // revoked, never landing on the user's file after its task ended: it is
    // dropped now, or once its volume is back, finished only if a crash
    // had already put the remade file in place.
    abandon: (task: string) => Effect.flatten(abandonWrites(task)),
    // `abandon` for a caller that ends the task in a transaction of its
    // own: inside it, only the database writes, which give up the making
    // record and revoke the replace; the effect it returns does the rest
    // once the transaction has committed, the files and the wakes.  A crash
    // between the two is settled at the next start (`settleOrphans`,
    // `settleReplacing`).
    abandonWrites,

    // Whether a delivery of the task's was cut short with files still
    // journaled: its next delivery of the same files finishes the move
    // rather than make a second copy, and `abandon` settles it, which keeps
    // a file that reached its name without recording it.
    moving: (task: string) =>
      Effect.map(
        sql`SELECT 1 FROM library_making_files WHERE task = ${task}
          AND (result IS NULL OR result NOT IN (SELECT result FROM library_replacing WHERE task = ${task}))
          LIMIT 1`,
        (rows) => rows.length > 0,
      ),

    // At start, before any task resumes: settles the moves of every task
    // that no longer makes anything, as a crash may have left them.
    settleOrphans: Effect.gen(function* () {
      const rows = yield* sql<{ task: string }>`
        SELECT DISTINCT task FROM library_making_files
        WHERE task NOT IN (SELECT task FROM library_making) AND result IS NULL AND list IS NULL
          AND task NOT IN (SELECT task FROM library_delivering)`;
      for (const r of rows) yield* settle(r.task);
    }),

    // A pass found the item's file holds fewer parts than the plan expected,
    // as a direct link with unknown codecs may: what is being made becomes
    // what the file holds, and a task held on what it made before may go.
    narrow: (task: string, kind: string, parts: ReadonlyArray<string>) =>
      Effect.gen(function* () {
        const items = yield* sql.withTransaction(
          Effect.gen(function* () {
            const rows = yield* sql<{ item_site: string; item_id: string }>`
              UPDATE library_making SET kind = ${kind} WHERE task = ${task}
              RETURNING item_site, item_id`;
            yield* sql`DELETE FROM library_making_parts WHERE task = ${task}`;
            for (const p of parts)
              yield* sql`INSERT INTO library_making_parts (task, part) VALUES (${task}, ${p})`;
            for (const r of rows) yield* itemChanged({ site: r.item_site, id: r.item_id });
            return rows;
          }),
        );
        for (const r of items) yield* wake(makingKey(r.item_site, r.item_id));
      }),

    // The folder a task's `begin` fixed, while it is being made.
    folderOf,

    beginList,

    // Where a result's files would go now, placing nothing: for `plan`,
    // whose path it shows, and a names change on a task past `begin`.
    placeOf,

    // A result's media file as recorded, its path within its volume (the
    // shortest, as `reworkable` takes it): for a caller that puts it where
    // the volume is mounted (`Host.at`).  Reads the database alone.
    mediaFileOf: (
      result: string,
    ): Effect.Effect<{ volume: string; path: string } | undefined, unknown> =>
      Effect.map(
        sql<{ volume: string; path: string }>`
          SELECT volume, path FROM library_files WHERE result = ${result} AND output = 'media'
          ORDER BY length(path), path`,
        (rows) => rows[0],
      ),

    // A result's files, each path where its volume is mounted now, or was
    // last seen, in `filesOrdered`'s order.
    filesOf: (result: string) =>
      Effect.gen(function* () {
        const rows = yield* filesOrdered<{
          output: string;
          part: string;
          path: string;
          volume: string;
          arrived: string | null;
        }>(sql, result, "f.output, f.part, f.path, f.volume, f.arrived");
        return yield* Effect.forEach(rows, ({ volume, ...r }) =>
          Effect.map(host.at(volume, r.path, 0, false), (at) => ({ ...r, path: at.path })),
        );
      }),

    // The items of the results `ids` names, each once.
    itemsOfResults: (ids: ReadonlyArray<string>) =>
      ids.length === 0
        ? Effect.succeed([] as ReadonlyArray<ItemKey>)
        : Effect.map(
            sql<{ site: string; id: string }>`SELECT DISTINCT item_site AS site, item_id AS id
              FROM library_results WHERE id IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`,
            (rows): ReadonlyArray<ItemKey> => rows.map((r) => ({ site: r.site, id: r.id })),
          ),

    // The results whose record a change Library published may have
    // changed: a result's, that result; an item's (its title, catalog
    // fields or gone mark), the item's results, deleted ones and part
    // copies included; undefined for any other change.
    resultsTouchedBy: (c: Change): Effect.Effect<ReadonlyArray<string> | undefined, unknown> => {
      if (c.type === "result") return Effect.succeed([c.key]);
      if (c.type !== "item") return Effect.succeed(undefined);
      const item = itemOfKey(c.key);
      return Effect.map(
        sql<{ id: string }>`SELECT id FROM library_results
          WHERE item_site = ${item.site} AND item_id = ${item.id}`,
        (rs) => rs.map((r) => r.id),
      );
    },

    // The item a result holds a copy of; undefined for an id never recorded.
    itemOfResult: (id: string): Effect.Effect<ItemKey | undefined, unknown> =>
      Effect.map(
        sql<{ item_site: string; item_id: string }>`SELECT item_site, item_id
          FROM library_results WHERE id = ${id}`,
        (r) => (r[0] === undefined ? undefined : { site: r[0].item_site, id: r[0].item_id }),
      ),

    // How many changes Host has seen to the drives and shares, and a wait
    // until it has seen more (Host's `mountsSeen`, `untilMountsChange`):
    // after one, any file's state may read otherwise.
    volumesSeen: (): number => host.mountsSeen(),
    untilVolumesChange: (since: number): Effect.Effect<void> => host.untilMountsChange(since),

    // Of `results`, the newest that `task` made, with its state by
    // `stateOf`'s rule, its files' recorded bytes and, from two up, how
    // many of its media files are each one image (an `image:<n>` part
    // alone, `partId`'s form); undefined when it made none of them.  A task's
    // record names it (records.ts, TaskRecord's `result`).  It takes the
    // results the task's outputs name rather than looking up the task's,
    // as `library_results.task` has no index.
    newestMadeBy: (
      task: string,
      results: ReadonlyArray<string>,
    ): Effect.Effect<
      | {
          readonly id: string;
          readonly state: RecordedState;
          readonly size?: number;
          readonly images?: number;
          // The bytes of those images, when `images` is given.
          readonly imagesSize?: number;
          // The one media file it holds, as it arrived; none for a result
          // of several (a post's images, a split's chapters).
          readonly media?: {
            readonly size: number;
            readonly height?: number;
            readonly codec?: string;
          };
        }
      | undefined,
      unknown
    > =>
      Effect.gen(function* () {
        if (results.length === 0) return undefined;
        const r = (yield* sql<{
          id: string;
          deleted: number | null;
          size: number | null;
          images: number;
          images_size: number | null;
        }>`
          SELECT id, deleted,
            (SELECT sum(size) FROM library_files f WHERE f.result = r.id) AS size,
            (SELECT count(*) FROM library_files f WHERE f.result = r.id AND f.output = 'media'
              AND f.part GLOB 'image:*' AND f.part NOT GLOB '*,*') AS images,
            (SELECT sum(size) FROM library_files f WHERE f.result = r.id AND f.output = 'media'
              AND f.part GLOB 'image:*' AND f.part NOT GLOB '*,*') AS images_size
          FROM library_results r
          WHERE id IN (SELECT value FROM json_each(${JSON.stringify(results)})) AND task = ${task}
          ORDER BY made DESC LIMIT 1`)[0];
        if (r === undefined) return undefined;
        const state = yield* stateOf({ deleted: r.deleted !== null, media: yield* mediaOf(r.id) });
        const files = yield* sql<{ size: number; arrived: string | null }>`
          SELECT size, arrived FROM library_files WHERE result = ${r.id} AND output = 'media'`;
        const one = files.length === 1 ? files[0] : undefined;
        const height = one === undefined ? undefined : heightOf(one.arrived);
        const codec = one === undefined ? undefined : codecOf(one.arrived);
        return {
          id: r.id,
          state,
          ...(one === undefined
            ? {}
            : {
                media: {
                  size: one.size,
                  ...(height === undefined ? {} : { height }),
                  ...(codec === undefined ? {} : { codec }),
                },
              }),
          ...(r.size === null ? {} : { size: r.size }),
          ...(r.images < 2 ? {} : { images: r.images }),
          ...(r.images < 2 || r.images_size === null ? {} : { imagesSize: r.images_size }),
        };
      }),

    // The task that made a result; undefined for one a removed task made
    // or an id never recorded.
    taskOfResult: (id: string): Effect.Effect<string | undefined, unknown> =>
      Effect.map(
        sql<{ task: string | null }>`SELECT task FROM library_results WHERE id = ${id}`,
        (r) => r[0]?.task ?? undefined,
      ),

    // While the core runs: each time a volume holding a recorded file
    // comes, goes or moves to another mount point, a `result` change for
    // every result with a file on it, so whatever shows a result's state
    // or paths, a task's record included, and a watch resumed from its
    // cursor, reads it again.  A
    // file deleted outside Arroxy sends none: it shows at the next read.
    followVolumes: Effect.gen(function* () {
      const where = Effect.gen(function* () {
        const at = new Map<string, string | undefined>();
        for (const { volume } of yield* sql<{
          volume: string;
        }>`SELECT DISTINCT volume FROM library_files`)
          at.set(volume, yield* host.mountOf(volume));
        return at;
      });
      // Counted before the first look, so a change during it is seen; a
      // look that fails is taken again at the next change.
      let seen = host.mountsSeen();
      let before: ReadonlyMap<string, string | undefined> = yield* Effect.orElseSucceed(
        where,
        () => new Map(),
      );
      for (;;) {
        yield* host.untilMountsChange(seen);
        seen = host.mountsSeen();
        yield* Effect.gen(function* () {
          const now_ = yield* where;
          // A volume first seen since the last look may have moved too.
          const moved = [...now_.keys()].filter(
            (v) => !before.has(v) || before.get(v) !== now_.get(v),
          );
          if (moved.length > 0)
            for (const { result } of yield* sql<{ result: string }>`
              SELECT DISTINCT result FROM library_files
              WHERE volume IN (SELECT value FROM json_each(${JSON.stringify(moved)}))`)
              yield* publish({ type: "result", key: result });
          before = now_;
        }).pipe(Effect.ignore);
      }
    }) as Effect.Effect<never>,

    // One result's record (records.ts, ResultRecord), undefined for an id
    // never recorded.
    resultRecord: (id: string) =>
      Effect.map(resultView(id), (v) => {
        if (v === undefined) return undefined;
        const ref = { _tag: "result", id };
        const revision = shownRevision(v);
        return {
          _tag: "result",
          ref,
          revision,
          message: v.title ?? v.item.id,
          notices: [],
          actions:
            v.state === "deleted"
              ? []
              : [
                  (() => {
                    const call = { _tag: "remove", batch: [{ ref, revision }] };
                    return {
                      code: "remove",
                      message: actions.remove.message,
                      ...deletesMark(call),
                      call,
                    };
                  })(),
                ],
          item: v.item,
          kind: v.kind,
          parts: v.parts,
          partCopy: v.partCopy,
          libraryType: v.libraryType,
          state: v.state,
          gone: v.gone,
          files: v.files.map((f) => ({
            output: f.output,
            path: f.path,
            volume: f.volume,
            size: f.size,
            hash: f.hash,
            state: f.state,
            ...(f.arrived === undefined ? {} : { arrived: f.arrived }),
          })),
          formats:
            v.formats.length === 0 ? [] : [{ output: "media", formats: v.formats.map(formatView) }],
          ...(v.fetched === undefined ? {} : { fetched: v.fetched }),
          leftOut: v.leftOut,
          made: rfc3339(v.made),
          ...(v.task === undefined ? {} : { task: { _tag: "task", id: v.task } }),
        };
      }),

    // Removes a result: moves its files to the OS's trash, each to its own
    // volume's trash (`trashFile`), or, where there is none, deletes them
    // for good only while every one's size and modified time are still what
    // Library recorded, one it can't read counting as changed, else deletes
    // none of them; and keeps its record as deleted once every file is gone,
    // a file not found counting as gone, so "ever had" still sees it.  While
    // any file's volume isn't mounted it touches nothing; a file the trash
    // refuses, or whose volume goes away meanwhile, stays where it is, the
    // others already in the trash, so removing again finishes, once the user
    // has moved or deleted any that changed.  Each file left where it was is
    // named with why, which the report shows as `not_trashed`: `offline`, its
    // volume not mounted or gone away meanwhile; `refused` by the trash;
    // `changed` since Library recorded it, on a volume with no trash.
    // `revision`, when given, must be the record's.  A dry run only reads; a
    // removal holds the result's lock, so no replace or extra lands in its
    // folder meanwhile, and once the check passed, first finishes a replace
    // a drive cut short, so the file it put in place is the one trashed.
    removeResult: (
      id: string,
      revision: string | undefined,
      dryRun: boolean,
      at: Micros,
    ): Effect.Effect<RemovedResult, unknown> => {
      const check = (revision: string | undefined) =>
        Effect.gen(function* () {
          const v = yield* resultView(id);
          if (v === undefined) return { _tag: "not_found" } as const;
          const now = shownRevision(v);
          if (revision !== undefined && revision !== now)
            return { _tag: "changed_since", revision: now } as const;
          if (v.state === "deleted") return { _tag: "unchanged", revision: now } as const;
          const offline = v.files.filter((f) => f.state === "offline");
          if (offline.length > 0)
            return {
              _tag: "refused",
              revision: now,
              files: offline.map((f) => ({ path: f.path, why: "offline" as const })),
            } as const;
          return { _tag: "removed", revision: now, view: v } as const;
        });
      if (dryRun)
        return Effect.map(check(revision), (c) =>
          c._tag === "removed" ? ({ _tag: "removed", revision: c.revision } as const) : c,
        );
      return Effect.gen(function* () {
        let c = yield* check(revision);
        if (c._tag !== "removed") return c;
        if ((yield* finishJournal(id)) !== undefined) c = yield* check(undefined);
        if (c._tag !== "removed") return c;
        const v = c.view;
        const left: Array<{ path: string; why: "offline" | "refused" | "changed" }> = [];
        // Each file is read again after it went: one still there was
        // refused, and one whose volume went away meanwhile is offline
        // (Host's `present`), never counted gone.
        const gone = (f: ResultFileView) =>
          Effect.gen(function* () {
            const there = yield* host.present(f.path);
            if (there !== "absent")
              left.push({ path: f.path, why: there === "offline" ? "offline" : "refused" });
          });
        const bare: Array<ResultFileView> = [];
        for (const f of v.files) {
          if (f.state !== "present") continue;
          const trashed = yield* Effect.result(host.trash(f.path));
          if (trashed._tag === "Success" && trashed.success === "no_trash") bare.push(f);
          else yield* gone(f);
        }
        // A file whose size and time can't be read counts as changed, or
        // offline when its volume stopped answering, so a check that didn't
        // run never lets a deletion through.
        const unsure: Array<{ readonly path: string; readonly why: "changed" | "offline" }> = [];
        for (const f of bare) {
          const st = yield* Effect.result(disk.stat(f.path));
          if (st._tag === "Failure")
            unsure.push({ path: f.path, why: isOffline(st.failure) ? "offline" : "changed" });
          else if (
            st.success !== undefined &&
            (st.success.size !== f.size || st.success.mtime !== f.mtime)
          )
            unsure.push({ path: f.path, why: "changed" });
        }
        left.push(...unsure);
        if (unsure.length === 0)
          for (const f of bare) {
            yield* Effect.result(disk.remove(f.path));
            yield* gone(f);
          }
        if (left.length > 0) {
          // Files that did go changed what the record shows, which clients read again.
          const after = yield* resultView(id);
          if (after !== undefined && shownRevision(after) !== c.revision)
            yield* changed({ type: "result", key: id });
          return {
            _tag: "refused",
            revision: after === undefined ? c.revision : shownRevision(after),
            files: left,
          } as const;
        }
        const marked = yield* sql.withTransaction(
          Effect.gen(function* () {
            const rows = yield* sql<{ revision: number }>`
              UPDATE library_results SET deleted = max(${at}, made), revision = revision + 1
              WHERE id = ${id} AND deleted IS NULL AND revision = ${v.revision}
              RETURNING revision`;
            if (rows[0] !== undefined) yield* changed({ type: "result", key: id });
            return rows[0];
          }),
        );
        if (marked !== undefined)
          return { _tag: "removed", revision: String(marked.revision) } as const;
        const again = yield* resultView(id);
        return { _tag: "changed_since", revision: shownRevision(again ?? v) } as const;
      }).pipe(inResult(id));
    },

    selectResults,
    selectResultsPlaced,

    // `state(item, kind, parts?)`: an item's state for one kind, judged
    // against the given parts, such as a plan's, or any result of the kind
    // when none are given: present, offline, not found, deleted, being made
    // or none, and whether it is gone at its site.  Across several results of
    // the kind it is the first in `precedence`.
    state,

    // `state` and `had` in one look at the item's results: the state of its
    // results of the kind (and parts), whether it is gone, and the state of
    // the result the duplicates choice counts as had, if one is: the rule
    // `begin` skips by, which completeness counts by too.  `duplicates`
    // absent: Arroxy's shipped value, as `begin` takes it.
    judge: (
      item: { readonly site: string; readonly id: string },
      kind: string,
      parts: ReadonlyArray<string> | undefined,
      duplicates: Duplicates | undefined,
      // The codec Convert makes, when it does.
      codec?: string,
    ) => judgeOf(item, kind, parts, duplicates ?? SHIPPED_DUPLICATES, codec),

    // `judge` for a list's entry under the task's kind, whatever the
    // parts: under "as served" over each kind the library has or makes of
    // the item, its best state, had when any of them is.
    judgeEntry,
    // How many of a list's item entries, and of the lists it holds, lead to
    // an item the library has as `duplicates` counts it, for a result of
    // `kind` made from any parts, over every entry ever recorded for them,
    // kept until the library next changes.
    // Only entries whose item has a result are judged, so a list the
    // library mostly lacks costs little however long it is.
    hadIn: (
      list: { readonly site: string; readonly id: string },
      kind: string,
      duplicates: Duplicates | undefined,
      // Only the list's own item entries, none of those of the lists it
      // holds; none at all for a list that holds lists, whose entries are
      // not items.
      own?: true,
    ): Effect.Effect<number, unknown> =>
      Effect.gen(function* () {
        const memoKey = `${list.site}\u0000${list.id}\u0000${kind}\u0000${duplicates ?? ""}\u0000${own ?? ""}`;
        const kept = hadMemo.get(memoKey);
        if (kept?.version === version) return kept.had;
        const seen = version;
        const holdsLists =
          own === true &&
          (yield* sql`SELECT 1 FROM library_entries
            WHERE list_site = ${list.site} AND list_id = ${list.id} AND is_list = 1 LIMIT 1`)
            .length > 0;
        const rows = holdsLists
          ? []
          : yield* sql<{ leads_site: string; leads_id: string }>`
          SELECT e.leads_site, e.leads_id FROM library_entries e
          WHERE e.is_list = 0
            AND ((e.list_site = ${list.site} AND e.list_id = ${list.id})
              OR (${own === true ? 0 : 1} = 1 AND EXISTS (SELECT 1 FROM library_entries t
                WHERE t.list_site = ${list.site} AND t.list_id = ${list.id} AND t.is_list = 1
                  AND t.leads_site = e.list_site AND t.leads_id = e.list_id)))
            AND EXISTS (SELECT 1 FROM library_results r
              WHERE r.item_site = e.leads_site AND r.item_id = e.leads_id AND r.part_copy = 0)`;
        // An item with no picture or sound is taken as served, as a document
        // or images, whatever media kind the choices ask for.
        const kinds =
          kind === "video" || kind === "audio" || kind === "picture"
            ? [kind, "documents", "images"]
            : [kind];
        const judged = new Map<string, boolean>();
        let had = 0;
        for (const r of rows) {
          const k = `${r.leads_site}\u0000${r.leads_id}`;
          let h = judged.get(k);
          if (h === undefined) {
            h = false;
            for (const k of kinds) {
              const j = yield* judgeEntry({ site: r.leads_site, id: r.leads_id }, k, duplicates);
              if (j.had) {
                h = true;
                break;
              }
            }
            judged.set(k, h);
          }
          if (h) had += 1;
        }
        if (hadMemo.size >= 1_000) hadMemo.clear();
        hadMemo.set(memoKey, { version: seen, had });
        return had;
      }),

    // Every kind the item has a result or a making record of, with its
    // state, for `plan`'s `InputPlan.item`.
    itemState: (item: { readonly site: string; readonly id: string }) =>
      Effect.gen(function* () {
        const kinds = yield* kindsOf(item);
        let gone = false;
        const results: Array<{ readonly kind: string; readonly state: ResultState }> = [];
        for (const k of kinds) {
          const s = yield* state(item, k.kind);
          gone = s.gone;
          results.push({ kind: k.kind, state: s.state });
        }
        return { results, gone };
      }),

    // What the library knows of an item, read alone: its own link and
    // catalog fields, a list's title among them, and for a list its kind
    // and its total when its listing said one.  Undefined for one it never
    // recorded.
    known: (item: ItemKey) =>
      Effect.gen(function* () {
        const row = (yield* sql<{
          link: string;
          catalog: string;
          list: number;
          total: number | null;
          title: string | null;
          kind: string | null;
        }>`
          SELECT i.link, i.catalog, l.site IS NOT NULL AS list, l.total, l.title, l.kind
          FROM library_items i LEFT JOIN library_lists l ON l.site = i.site AND l.id = i.id
          WHERE i.site = ${item.site} AND i.id = ${item.id}`)[0];
        if (row === undefined) return undefined;
        const catalog = catalogOf(row.catalog);
        return {
          link: row.link,
          catalog:
            row.title === null || catalog.title !== undefined
              ? catalog
              : { ...catalog, title: row.title },
          ...(row.list === 1
            ? {
                list: {
                  ...(row.total === null ? {} : { total: row.total }),
                  ...(row.kind === null ? {} : { kind: row.kind as ListKind }),
                },
              }
            : {}),
        };
      }),

    // An item the library knows, for its record: its own link, catalog
    // fields, whether it is gone at its site and whether it is a list, and
    // per kind it has results of (part copies left out) their state and
    // ids, newest first, deleted ones included.  Undefined for one it never
    // recorded.
    item: (item: { readonly site: string; readonly id: string }) =>
      Effect.gen(function* () {
        const row = (yield* sql<{
          link: string;
          catalog: string;
          gone: number | null;
          list: number;
        }>`
          SELECT i.link, i.catalog, i.gone,
            EXISTS (SELECT 1 FROM library_lists l WHERE l.site = i.site AND l.id = i.id) AS list
          FROM library_items i WHERE i.site = ${item.site} AND i.id = ${item.id}`)[0];
        if (row === undefined) return undefined;
        const kinds = yield* sql<{ kind: string }>`
          SELECT DISTINCT kind FROM library_results
          WHERE item_site = ${item.site} AND item_id = ${item.id} AND part_copy = 0 ORDER BY kind`;
        const results: Array<{
          readonly kind: string;
          readonly state: ResultState;
          readonly ids: ReadonlyArray<string>;
        }> = [];
        for (const k of kinds)
          results.push({
            kind: k.kind,
            state: (yield* state(item, k.kind)).state,
            ids: (yield* resultsOf(item.site, item.id, k.kind)).map((r) => r.id),
          });
        return {
          link: row.link,
          catalog: catalogOf(row.catalog),
          gone: row.gone !== null,
          isList: row.list === 1,
          results,
        };
      }),

    // Marks the item gone at its site (`at`), as a task ended `gone` for it
    // learned, recording it with `link` when the library didn't know it
    // (ARCHITECTURE.md, Library, "`gone` ends the task").
    markGone: (item: ItemKey, link: string, at: Micros): Effect.Effect<void, unknown> =>
      Effect.andThen(
        sql`INSERT INTO library_items (site, id, link, gone) VALUES (${item.site}, ${item.id}, ${link}, ${at})
          ON CONFLICT (site, id) DO UPDATE SET gone = excluded.gone`,
        itemChanged(item),
      ),

    // **Library records an item when a probe first identifies it,** with
    // its own link and catalog fields, whether or not a download of it ever
    // begins; it is no longer gone.  Its catalog fields gain the probe's,
    // which win.  Having is judged by results alone, so item `find` with
    // result `none` lists items never downloaded.  Why: a task probed again
    // keeps its item's title meanwhile, however its last attempt ended.
    noteItem: (item: ItemKey, link: string, catalog: Catalog): Effect.Effect<void, unknown> =>
      recordItem(item, link, catalog, "clears"),

    // Every item the library knows, lists included, in the order recorded.
    items: (): Effect.Effect<ReadonlyArray<ItemKey>, unknown> =>
      Effect.map(sql<ItemKey>`SELECT site, id FROM library_items ORDER BY rowid`, (r) => r),

    // Every list the library keeps, oldest listed first.
    lists: (): Effect.Effect<ReadonlyArray<ItemKey>, unknown> =>
      Effect.map(
        sql<ItemKey>`SELECT site, id FROM library_lists ORDER BY first_listed, rowid`,
        (r) => r,
      ),

    // Moves extras made after the main output's delivery beside `result`'s
    // files and records them with it (`deliverMore`).
    deliverBeside: (
      task: string,
      result: string,
      files: ReadonlyArray<WorkFile>,
    ): Effect.Effect<Delivered, unknown> =>
      deliverMore(task, { result }, files) as Effect.Effect<Delivered, unknown>,
    // Moves a list's own files into the folder it keeps and records them
    // with the list (`deliverMore`).
    deliverToList: (
      task: string,
      list: ListTarget,
      files: ReadonlyArray<WorkFile>,
    ): Effect.Effect<DeliveredToList, unknown> => deliverMore(task, { list }, files),

    // The outputs `result` holds, by output and part, for what a task had
    // still makes beside it: those whose files are present or offline, so
    // one the user deleted is made again.
    outputsOf: (result: string) =>
      Effect.gen(function* () {
        const rows = yield* sql<{ output: string; part: string; path: string; volume: string }>`
          SELECT output, part, path, volume FROM library_files WHERE result = ${result}`;
        const held: Array<{ readonly output: string; readonly part: string }> = [];
        for (const r of rows)
          if ((yield* fileState(r)) !== "not_found") held.push({ output: r.output, part: r.part });
        return held as ReadonlyArray<{ readonly output: string; readonly part: string }>;
      }),

    // Whether `result`'s media file can be remade where it is now, for
    // `task`: made by that task, present, and by a look at its size and
    // modification time unchanged since Library recorded it (ARCHITECTURE.md,
    // Library, "Rework remakes").  Cheap enough for a dry run: `replace`
    // compares the whole hash before it touches the file.
    reworkable: (result: string, task: string): Effect.Effect<Reworkable, unknown> =>
      Effect.gen(function* () {
        const r = (yield* sql<{
          kind: string;
          part_copy: number;
          library_type: string;
          deleted: number | null;
          record: string;
          task: string | null;
        }>`SELECT kind, part_copy, library_type, deleted, record, task FROM library_results
          WHERE id = ${result}`)[0];
        if (r === undefined || r.deleted !== null)
          return { _tag: "refused", why: "deleted" } as const;
        if (r.task !== task) return { _tag: "refused", why: "other_task" } as const;
        // Several files of its chapters, none of which is the one remade.
        if ((JSON.parse(r.record) as ResultRecord).split !== undefined)
          return { _tag: "refused", why: "split" } as const;
        const f = (yield* sql<{
          path: string;
          volume: string;
          size: number;
          mtime: number;
          arrived: string | null;
        }>`
          SELECT path, volume, size, mtime, arrived FROM library_files
          WHERE result = ${result} AND output = 'media' ORDER BY length(path), path`)[0];
        if (f === undefined) return { _tag: "refused", why: "not_found" } as const;
        const at = yield* host.at(f.volume, f.path, 0, true);
        const file = at.path;
        let there = at._tag === "offline" ? "offline" : yield* host.present(file);
        if (there === "absent") return { _tag: "refused", why: "not_found" } as const;
        if (there === "present") {
          const st = yield* disk
            .stat(file)
            .pipe(Effect.catchIf(isOffline, () => Effect.succeed(null)));
          if (st === undefined) return { _tag: "refused", why: "not_found" } as const;
          if (st === null) there = "offline";
          else if (st.size !== f.size || st.mtime !== f.mtime)
            return { _tag: "refused", why: "changed" } as const;
        }
        const parts = (yield* sql<{ part: string }>`
          SELECT part FROM library_result_parts WHERE result = ${result}`).map((p) => p.part);
        return {
          _tag: there === "present" ? "ready" : "offline",
          path: file,
          parts,
          kind: r.kind,
          libraryType: r.library_type,
          partCopy: r.part_copy === 1,
          record: JSON.parse(r.record) as ResultRecord,
          ...(codecOf(f.arrived) === undefined ? {} : { codec: codecOf(f.arrived)! }),
        } as const;
      }),

    // The task that made `result`, which alone may remake it.
    madeBy: (result: string) =>
      Effect.map(
        sql<{ task: string | null }>`SELECT task FROM library_results WHERE id = ${result}`,
        (r) => r[0]?.task ?? undefined,
      ),

    // Puts a remade media file in place of `result`'s: renamed over it when
    // its extension is the same (a hard link elsewhere, such as a seeding
    // copy, keeps the old file), or, for another container, moved to a free
    // name under the file's stem with the old file going to the trash; then
    // records the new hash and what the file now embeds and cuts.  Journaled
    // with both hashes first, and carried through by `finishReplace`, which
    // checks the delivered file's whole hash before it touches it, so a
    // crash, or a failure once the remade file is in place, is finished at
    // the next start or once the volume is back, never losing both files; a
    // journal left from before, as by a volume unplugged, is finished first,
    // and stands for this replace's outcome unless its rework had ended; one
    // whose rework ended that is still unfinished answers a hold
    // (`ReplaceAnswer`).
    replace: (
      task: string,
      result: string,
      // It lies on the result's own volume: the journal keys it there.
      made: RemadeFile & { readonly ext: string; readonly arrived?: unknown },
      record: ResultRecord,
    ): Effect.Effect<ReplaceAnswer, unknown> =>
      Effect.gen(function* () {
        const revoked =
          (yield* sql<{ revoked: number }>`
            SELECT revoked FROM library_replacing WHERE result = ${result}`)[0]?.revoked === 1;
        const left = yield* finishReplace(
          result,
          revoked ? (f) => f.volume === made.volume && f.within === made.within : undefined,
        );
        if (left === undefined) unfinished.delete(result);
        if (left !== undefined && left._tag !== "revoked") return left;
        // A revoked replace in place but unfinished still holds the records
        // it will write: this one waits for it rather than journal over it.
        if (
          left !== undefined &&
          (yield* sql`SELECT 1 FROM library_replacing WHERE result = ${result}`).length > 0
        ) {
          const at = yield* now;
          const tries = unfinished.get(result) ?? 0;
          unfinished.set(result, tries + 1);
          return {
            _tag: "hold",
            hold: {
              code: "replace_unfinished",
              params: {},
              since: at,
              until: at + Math.min(UNFINISHED_RECHECK * 2 ** tries, UNFINISHED_RECHECK_MAX),
              keys: [],
              startNow: false,
              tryNow: false,
            },
          } as const;
        }
        const r = (yield* sql<{ deleted: number | null }>`
          SELECT deleted FROM library_results WHERE id = ${result}`)[0];
        if (r === undefined || r.deleted !== null)
          return { _tag: "refused", why: "deleted" } as const;
        const f = (yield* sql<{ path: string; volume: string; hash: string }>`
          SELECT path, volume, hash FROM library_files
          WHERE result = ${result} AND output = 'media' ORDER BY length(path), path`)[0];
        if (f === undefined) return { _tag: "refused", why: "not_found" } as const;
        if (made.volume !== f.volume)
          return yield* Effect.die("a remade file lies on another volume than its result");
        const mount = yield* host.mountOf(f.volume, true);
        if (mount === undefined) return { _tag: "offline" } as const;
        const madeAt = path.join(mount, made.within);
        const ext = path.extname(f.path);
        const dest =
          ext.slice(1).toLowerCase() === made.ext.toLowerCase()
            ? f.path
            : path.join(path.dirname(f.path), `${path.basename(f.path, ext)}.${made.ext}`);
        const hash = yield* disk.hash(madeAt);
        const size = (yield* disk.stat(madeAt))?.size;
        if (size === undefined) return { _tag: "lost" } as const;
        yield* sql`
          INSERT OR REPLACE INTO library_replacing
            (result, task, volume, source, dest, old, old_hash, new_hash, size, arrived, record)
          VALUES (${result}, ${task}, ${f.volume}, ${made.within}, ${dest},
            ${f.path}, ${f.hash}, ${hash}, ${size},
            ${made.arrived === undefined ? null : JSON.stringify(made.arrived)}, ${JSON.stringify(record)})`;
        const ended = (yield* finishReplace(result))!;
        // Only a task's end revokes, and it waits for the task's delivery.
        if (ended._tag === "revoked") return yield* Effect.die("a replace revoked while it ran");
        return ended;
      }).pipe(Effect.catchIf(isOffline, () => Effect.succeed(offline))),

    settleReplacing,

    // Starts a delivery Library carries out on its own, its outcome
    // going to `onLanded`.  Before every file is hashed, `stopDelivery`
    // still stops it.  A result's delivery for an epoch whose own Library
    // has in hand, as its retry of one a quiet drive held up, starts
    // nothing: that one's outcome lands for the epoch as any would, and a
    // second run could find the result it recorded and nothing left being
    // made.  Any other start runs, as its task needs it.
    startDelivery: (task: string, epoch: number, request: DeliveryRequest): Effect.Effect<void> =>
      Effect.gen(function* () {
        // One of this epoch a quiet volume held up is Library's already; an
        // older epoch's record is not, and this start's takes its place.
        const held = yield* sql`
          SELECT 1 FROM library_delivering WHERE task = ${task} AND epoch = ${epoch}`;
        // Looked at with no wait before `run` takes the task's place.
        if (request.to === "result" && resultInHand(task, epoch)) return;
        yield* run(task, epoch, request, held.length > 0);
      }).pipe(Effect.orDie),
    // Where outcomes go; the one listener is Tasks.
    onLanded: (f: (l: Landed) => Effect.Effect<void>): void => void (landed = f),
    // Stops the task's delivery while its files are still being hashed;
    // one Library is moving goes on.
    stopDelivery: (task: string): Effect.Effect<void> =>
      Effect.suspend(() => {
        const r = runs.get(task);
        if (r === undefined || r.owned) return Effect.void;
        r.stopped = true;
        runs.delete(task);
        return r.fiber === undefined ? Effect.void : Fiber.interrupt(r.fiber);
      }),
    // Whether Library is carrying out a delivery of the task's now.
    carrying: (task: string): boolean => runs.has(task),
    // Whether the task's main output is being delivered, its result to be
    // recorded whatever happens to the task.
    deliveringResult: (task: string): Effect.Effect<boolean, unknown> =>
      Effect.map(
        sql<{ request: string }>`SELECT request FROM library_delivering WHERE task = ${task}`,
        (r) => r.some((x) => requestOf(x.request)?.to === "result"),
      ),
    // Whether Library records a result this task made in this epoch.
    madeIn: (task: string, epoch: number): Effect.Effect<boolean, unknown> =>
      Effect.map(
        sql`SELECT 1 FROM library_results WHERE task = ${task} AND epoch = ${epoch}`,
        (r) => r.length > 0,
      ),
    // Whether a delivery Library holds moves files out of the task's work
    // folder, which must stay until it lands.
    delivering: (task: string): Effect.Effect<boolean, unknown> =>
      Effect.map(
        sql`SELECT 1 FROM library_delivering WHERE task = ${task}`,
        (rows) => rows.length > 0,
      ),
    // At start, before work folders are swept: takes up every delivery a
    // stop or a crash left.
    resumeDeliveries: Effect.gen(function* () {
      drained = false;
      for (const r of yield* sql<{ task: string; epoch: number; request: string }>`
        SELECT task, epoch, request FROM library_delivering`) {
        const request = requestOf(r.request);
        if (request === undefined || inHand(r.task)) continue;
        const since = host.mountsSeen();
        // A delivery whose drive isn't mounted waits for it, its record kept.
        if ("offline" in (yield* resolveRequest(request))) yield* retryLater(r.task, since);
        else yield* run(r.task, r.epoch, request, true);
      }
    }),
    // At start, beside the tasks' resume: writes every playlist a crash, an
    // offline drive or a refused write left marked.
    writeDuePlaylists: Effect.gen(function* () {
      const due = yield* sql<{ list_site: string; list_id: string }>`
        SELECT DISTINCT list_site, list_id FROM library_playlists_due`;
      yield* writeDue(due.map((d) => ({ site: d.list_site, id: d.list_id })));
    }).pipe(Effect.catch((e) => Effect.logWarning("playlists not written at start", e))),
    // On a drain: stops every delivery, and no wait to try one again starts
    // it, until deliveries resume; each record finishes it at the next start.
    drain: Effect.suspend(() => {
      drained = true;
      const fibers = [...runs.values(), ...parked.values()].flatMap((r) =>
        r.fiber === undefined ? [] : [r.fiber],
      );
      runs.clear();
      parked.clear();
      return Fiber.interruptAll(fibers);
    }),
  };
  return lib;
};
export type Library = ReturnType<typeof makeLibrary>;

// The task's work folder as its volume's key and its path within the
// volume, which Library resolves where the volume is mounted when it moves
// the files; a request's `from` is the path from it.
export interface WorkFolder {
  readonly volume: string;
  readonly within: string;
}
// What a delivery Library carries out on its own delivers, and where.
type RequestOf<F> =
  | {
      readonly to: "result";
      readonly work: WorkFolder;
      readonly files: ReadonlyArray<F>;
      readonly fetched: {
        readonly engine: string;
        readonly identity: string;
        readonly formats: ReadonlyArray<StoredFormat>;
      };
      readonly at: Micros;
      readonly name: ReadonlyArray<Segment>;
      readonly record: ResultRecord;
    }
  | {
      readonly to: "beside";
      readonly work: WorkFolder;
      readonly result: string;
      readonly files: ReadonlyArray<F>;
    }
  | {
      readonly to: "list";
      readonly work: WorkFolder;
      readonly list: ListTarget;
      readonly files: ReadonlyArray<F>;
    };
export type DeliveryRequest = RequestOf<DeliveryFile>;
// A stored request (`library_delivering.request`), decoded in one place
// with a storage schema of its own: what it lists is all a delivery reads,
// so a change to `DeliveryFile`, `ResultRecord`, `ListTarget` or a name's
// segments changes what is stored only by changing this.  Its unknown
// fields are ignored and its name fields only ever grow, so a newer core
// reads what an older one wrote.  One that doesn't decode is none.
const optional = Schema.optionalKey;
const Num = Schema.Number;
const Str = Schema.String;
const Bool = Schema.Boolean;
const Obj = Schema.Record(Str, Schema.Unknown);
const StoredSegment = Schema.Union([
  Schema.Struct({
    text: Str,
    field: NameField.strict,
    state: Schema.Literals(["present", "missing", "unknown"]),
  }),
  Schema.Struct({ text: Str, field: optional(Schema.Undefined) }),
]);
const StoredWork = Schema.Struct({ volume: Str, within: Str });
const StoredFile = Schema.Struct({
  output: Str,
  parts: Schema.Array(Str),
  from: Str,
  suffix: optional(Str),
  tag: optional(Str),
  ext: optional(Str),
  dir: optional(Str),
  part: optional(Str),
  arrived: optional(Obj),
  name: optional(Str),
  chapter: optional(Schema.Struct({ number: Num, of: Num, title: Str })),
});
const Span = Schema.Struct({ start: Num, end: Num, category: Str });
const StoredRecord = Schema.Struct({
  container: optional(Str),
  embedded: optional(
    Schema.Struct({
      subtitles: Schema.Array(Schema.Struct({ language: Str, automatic: Bool })),
      chapters: Bool,
      tags: Bool,
      cover: Bool,
      square: optional(Schema.Literal(true)),
      loudness: optional(Bool),
    }),
  ),
  cut: optional(
    Schema.Struct({
      section: optional(Schema.Struct({ from: Num, to: optional(Num), exact: Bool })),
      segments: optional(Schema.Array(Span)),
      marked: optional(Schema.Array(Span)),
      kept: optional(Schema.Array(Schema.Struct({ from: Num, to: optional(Num) }))),
    }),
  ),
  split: optional(
    Schema.Struct({
      chapters: Schema.Array(Schema.Struct({ number: Num, title: Str })),
      whole: Bool,
    }),
  ),
});
const StoredRequest = Schema.Union([
  Schema.Struct({
    to: Schema.Literal("result"),
    work: StoredWork,
    files: Schema.Array(StoredFile),
    fetched: Schema.Struct({
      engine: Str,
      identity: Str,
      formats: Schema.Array(
        Schema.Struct({
          parts: Schema.Array(Str),
          format: Schema.StructWithRest(Schema.Struct({ id: Str }), [Obj]),
        }),
      ),
    }),
    at: Num,
    name: Schema.Array(StoredSegment),
    record: StoredRecord,
  }),
  Schema.Struct({
    to: Schema.Literal("beside"),
    work: StoredWork,
    result: Str,
    files: Schema.Array(StoredFile),
  }),
  Schema.Struct({
    to: Schema.Literal("list"),
    work: StoredWork,
    list: Schema.Struct({
      list: Schema.Struct({ site: Str, id: Str }),
      link: optional(Str),
      libraryType: Str,
      folder: Str,
      under: Schema.Array(StoredSegment),
    }),
    files: Schema.Array(StoredFile),
  }),
]);
// The schema and the type are one shape: a field added to either alone
// fails to compile.
type Same<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
const sameShape: Same<typeof StoredRequest.Type, RequestOf<DeliveryFile>> = true;
void sameShape;
const decodeStored = Schema.decodeUnknownOption(StoredRequest);
const requestOf = (stored: string): DeliveryRequest | undefined => {
  try {
    return Option.getOrUndefined(decodeStored(JSON.parse(stored)));
  } catch {
    return undefined;
  }
};

// A delivery's outcome, for its task, which may have ended or gone.
export interface Landed {
  readonly task: string;
  readonly epoch: number;
  readonly request: DeliveryRequest;
  readonly exit: Exit.Exit<Delivered | DeliveredToList, unknown>;
}
