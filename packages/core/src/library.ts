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

import { deletesMark, deletesMarkOver } from "./deletes.ts";
import { createHash } from "node:crypto";
import * as path from "node:path";
import {
  Cause,
  Duration,
  Effect,
  Exit,
  Fiber,
  Latch,
  Option,
  Queue,
  Schema,
  Semaphore,
} from "effect";
import type { SqlClient, Statement } from "effect/sql";
import { endingAmongTools, isHarmless, savedEnding } from "@arroxy/engine/files";
import { languageKey } from "@arroxy/engine/media";
import type { SongTags } from "@arroxy/engine/processor";
import { type Catalog, counted, type ListKind, type PartKind } from "@arroxy/engine/values";
import { folderHolding } from "@arroxy/contract/order";
import { catalogFields, NameField } from "@arroxy/contract/values";
import {
  DRIVE_WAITS,
  folderFailure,
  type FolderState,
  joinRecorded,
  type Marked,
  type TrashTakes,
} from "./host.ts";
import { barredCode, type FolderBar } from "./start-places.ts";
import type { Holds } from "./own-folders.ts";
import { type GroupLevel, groupLevelsOf, type LibraryType, libraryTypes } from "./shipped.ts";
import { makeBesideFiles } from "./beside-files.ts";
import type { Beside as SubtitleFile } from "./beside.ts";
import { meant, randomId } from "./ids.ts";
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
import {
  type Held,
  makeTranscripts,
  transcribed,
  type Outcome,
  type Which,
  type TranscriptMissing,
  type HeardLine,
  onItemsClock,
  type Owner,
} from "./transcripts.ts";
import {
  savedAs,
  sourceLine,
  type Transcribed,
  type TranscriptFormat,
} from "./media-transcript.ts";
import {
  type Files,
  type FileStat,
  isDriveError,
  isOffline,
  LostBytes,
  Offline,
  saysNothing,
} from "./files.ts";
import { english } from "./english.ts";
import { type Change, itemKeyOf, itemOfKey } from "./hub.ts";
import type { ResultWhere as ResultWhereSchema } from "@arroxy/contract/refs";
import { Format } from "@arroxy/contract/plan";
import { actions } from "@arroxy/contract/codes";
import { audioContainers, videoContainers } from "./containers.ts";
import { resultActs, timed } from "./kindUses.ts";
import { hasWords, type LyricsRecord } from "./lyrics.ts";
import { holdsWhole, keptOf, through } from "./media-cuts.ts";
import { saidIn } from "./migrations/damaged-words.ts";
import { decodeText } from "./media-subtitles.ts";
import { type CopyFile, copyThrough, type Made, same, subtitleAsks } from "./planner.ts";
import { pictureSize } from "./ranking.ts";
import { makeGoOn } from "./go-on.ts";
import { makeLibraryPage } from "./library-page.ts";
import type { FileOwner } from "./owned.ts";
import { makeShown, type Own, type ShownView } from "./shown.ts";
import {
  type Downloads,
  makeTrash,
  type OwnFiles,
  type OwnLeft,
  type OwnRow,
} from "./library-trash.ts";

// What Library needs of Host: the folder `begin` makes, and the volume
// records its files, offline state and learned name limits key by.  A
// file's path is kept from its volume's mount point, so a share mounted
// again elsewhere still holds it.
export interface LibraryHost {
  readonly ensureFolder: (
    folder: string,
    at: Micros,
    need?: number,
    largest?: number,
  ) => Effect.Effect<FolderState>;
  // The same look, which makes nothing.
  readonly folderState: (folder: string, at: Micros, need?: number) => Effect.Effect<FolderState>;
  // Why no download goes to a folder (start-places.ts), if none does, which
  // the two calls above fail for: asked of the folders a name puts under one.
  readonly barred: (folder: string) => Effect.Effect<FolderBar | undefined>;
  // Whether the computer runs programs from a folder by their name, as far as
  // Host knows: one it looks for tools in, or one with a tool of the user's own.
  readonly holdsTools: (folder: string) => Effect.Effect<boolean>;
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
  // The same for a file an earlier Arroxy recorded, whose drive may never
  // have been seen: its key is never "".
  readonly volumeNamed: (
    file: string,
  ) => Effect.Effect<{ readonly key: string; readonly within: string }>;
  // Where a volume is mounted now, undefined while it isn't; `fresh` reads
  // the OS's mount table again rather than a recent read of it.
  readonly mountOf: (volume: string, fresh?: boolean) => Effect.Effect<string | undefined>;
  // The volumes that aren't mounted and that Host may not know again when they
  // are, so only a person can say where what is on one is now (`Host.forgotten`).
  readonly forgotten: Effect.Effect<ReadonlyArray<string>>;
  // The path `within` a volume where it is mounted now, or that path under
  // its last mount point, with its offline hold and the name a person knows
  // its drive by, while it isn't (`Host.at`).
  readonly at: (
    volume: string,
    within: string,
    at: Micros,
    fresh?: boolean,
  ) => Effect.Effect<
    | { readonly _tag: "mounted"; readonly path: string }
    | {
        readonly _tag: "offline";
        readonly path: string;
        readonly hold: Hold;
        readonly drive?: string;
      }
  >;
  // How many changes Host has seen, and a wait until it has seen more
  // (a drive answering again, the mount table changing).
  readonly mountsSeen: () => number;
  readonly untilMountsChange: (since: number) => Effect.Effect<void>;
  // The volumes a record's read was told wrongly of since last asked (`Host.misread`).
  readonly misread: () => ReadonlyArray<string>;
  // Whether `p`, no link followed, lies on a network share, by the OS's
  // mount table alone, so it wakes no drive.
  readonly onShare: (p: string) => Effect.Effect<boolean>;
  // Watches `folders` and every folder under them until closed, telling
  // `changed` the paths that changed, or a whole folder when the OS may have
  // dropped some; it answers the folders it watches, leaving the others,
  // as on a share, to the other checks (host.ts, `watchFolders`).
  // Undefined where Host watches no folder.
  readonly watchFolders:
    | ((
        folders: ReadonlyArray<string>,
        changed: (paths: ReadonlyArray<string>) => void,
      ) => Effect.Effect<{ readonly watched: ReadonlyArray<string>; close(): void }>)
    | undefined;
  // Whether a file is there; offline when its share doesn't answer.
  readonly present: (file: string) => Effect.Effect<"present" | "absent" | "offline">;
  // The volume's name limit becomes at most `bytes`.
  readonly lowerNameLimit: (volume: string, bytes: number) => Effect.Effect<void>;
  // Moves a file to the OS's trash: `no_trash`, the file left in place,
  // where that can't take it, for which `trashLook` has the reason; fails
  // when the trash refuses it.
  readonly trash: (file: string) => Effect.Effect<"trashed" | "no_trash", unknown>;
  // Whether `trash` would take a file of that size, for one removal's files.
  readonly trashLook: () => (file: string, size: number) => Effect.Effect<TrashTakes>;
  // Marks files as downloaded from the internet at `link`, as browsers do,
  // and answers for each in turn; never fails.
  readonly markDownloaded: (
    paths: ReadonlyArray<string>,
    link: string,
  ) => Effect.Effect<ReadonlyArray<Marked>>;
  // Every call Library makes on files and folders (files.ts).
  readonly files: Files;
  // A folder as the user gives one, as a path on this computer (`Host.folderAt`).
  readonly folderAt: (folder: string) => Effect.Effect<string>;
  // The item a file's tags say it holds (Media's `keyOf`, no network);
  // undefined where none says or they can't be read now.  Undefined where
  // nothing reads tags.
  readonly keyOf?: (file: string) => Effect.Effect<ItemKey | undefined>;
  // Looks whether the item's files in the person's own folders are still
  // where their folder's last sync found them, and records what it saw but
  // under `dry`; answers those that aren't, by their IDs (own-folders.ts).
  readonly lookAgain?: (item: ItemKey, dry: boolean) => Effect.Effect<ReadonlySet<string>>;
}

// What `begin` looks at on the drives, which it records in its first pass
// and answers from in its transaction.
type Looks = Pick<LibraryHost, "ensureFolder" | "follow" | "volumeOf" | "mountOf" | "barred">;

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

// A recorded file's state, given whether its volume is mounted now
// (`fileState`).
const stateAt = (
  mounted: boolean,
  f: { readonly not_found: number | null },
): "present" | "offline" | "not_found" =>
  !mounted ? "offline" : f.not_found !== null ? "not_found" : "present";

// What a copy was made from: its source results, an array so that a merge of
// several needs no second migration, the choices the action set, and `made`,
// what its file holds, by which the same copy is told from another and which
// a remake in place rewrites (`remadeFrom`).  Records up to 1.1.0 have none.
export interface MadeFrom {
  readonly results: ReadonlyArray<string>;
  readonly set: Readonly<Record<string, unknown>>;
  readonly made?: CopyFile;
  // A remake in place encoded a stream of the copy again or cut it, so it is
  // no action's copy any more (`sameCopyAs`).
  readonly altered?: true;
}
// What a copy records of its source once it is remade in place into what
// `record` says; `encoded`, with a stream of it encoded again.
const remadeFrom = (
  madeFrom: string | null,
  record: ResultRecord,
  encoded: boolean,
): string | null => {
  if (madeFrom === null) return null;
  const from = JSON.parse(madeFrom) as MadeFrom;
  const { made } = from;
  const { container, embedded, cut } = record;
  return JSON.stringify({
    ...from,
    ...(encoded || (cut?.segments?.length ?? 0) > 0 ? { altered: true as const } : {}),
    ...(made === undefined
      ? {}
      : {
          made: {
            ...made,
            container: container ?? made.container,
            tags: embedded?.tags ?? made.tags,
            loudness:
              made.loudness === "adjust"
                ? ("adjust" as const)
                : embedded?.loudness === true
                  ? ("tags" as const)
                  : ("off" as const),
          },
        }),
  } satisfies MadeFrom);
};

// Whose own file is asked for, of which item, and what it must hold.
type OwnAsk = Pick<Making, "task" | "kind" | "parts"> & { readonly item: ItemKey };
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
  // Its files go to another folder, which `folder` is, or went there: it
  // takes the place of the one `begin` fixed.
  readonly moves?: true;
  readonly need: number; // bytes the steps will write, when the offer says
  readonly largest?: number; // `Plan.largest`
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
  // How long the item is, in ms, where its look-up says.
  readonly length?: number;
  // The results an action made this from, and the choices it set: recorded
  // on the result it delivers (`ResultView.from`).  With it, the task has
  // only a copy the same choices made from the same results
  // (ARCHITECTURE.md, Library, "An action on a finished download").
  readonly from?: MadeFrom;
  // `made` for a copy recorded without it, as far as the choices its add
  // `set` and its file's `container` tell.  Reads no drive: `begin` asks it
  // inside its transaction.
  readonly madeBefore?: (
    set: MadeFrom["set"],
    container: string | undefined,
  ) => Effect.Effect<CopyFile | undefined, unknown>;
  // An entry's task: the lists it came from and where they put it.
  readonly lists?: ListsOf;
  // Who this download is for, which decides what a list's trash may take
  // (shown.ts): `own`, the person asked for the thing itself, at `at`;
  // `entry`, a list's add kept that entry, or the person added it from
  // there, so its list holds what it makes.  Neither for a download brought
  // from old Arroxy, whose own say nobody recorded.  Absent for one that only
  // adds to a result (`addsTo`), which leaves how its thing came as it is.
  readonly by?: { readonly at: Micros; readonly own?: Own; readonly entry?: string };
  // The step `begin` gates is the delivery, which names the result's files.
  readonly delivers?: boolean;
  // The result the task adds what its link has to: it is what the task had,
  // whatever its parts or its duplicates choice, while it isn't removed, so
  // the task makes only what that result lacks.
  readonly addsTo?: string;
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
  // The task walking the nearest list on the origin, whose place the name
  // reads, which a delivery waiting on that list's open day names.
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
  readonly sort?: string; // what sort of file its link led straight to (contract `FileSort`)
  readonly embedded?: {
    // `site`: from the site's file; a record from before that was kept has
    // none, nor has a track the video came with.
    readonly subtitles: ReadonlyArray<{
      readonly language: string;
      readonly automatic: boolean;
      readonly site?: true;
    }>;
    // Whether a player shows some of them by itself as the video starts; a
    // record from before that was kept says nothing.
    readonly showsSubtitles?: boolean;
    readonly chapters: boolean;
    readonly tags: boolean;
    readonly cover: boolean;
    // The cover was cropped square; one embedded as served has none, and
    // neither has a record from before the shape was kept.
    readonly square?: true;
    // Whether the file holds even loudness's ReplayGain tags, from a pass
    // asked for them; a record from before they were kept says nothing.
    readonly loudness?: boolean;
    // Its pass was asked for them and wrote none; one whose sound was
    // adjusted has no such mark (Media's `Embedded`).
    readonly loudnessNotTagged?: true;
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
  // An action's copy: the stretches of the item it holds, through every file
  // it was made from, whose own cuts `cut` doesn't tell; `[{from: 0}]` for
  // the whole.  Absent in one made before this was kept.
  readonly holds?: ReadonlyArray<{ readonly from: number; readonly to?: number }>;
  // The choices a rework remakes a file by, as they were when this one was made
  // or last remade by its download, those set to nothing left out; absent in a
  // record from before they were kept, and in an action's copy.
  readonly made?: { readonly [choice: string]: unknown };
  // Which of the choices a rework goes by were the download's own then.
  readonly madeOwn?: ReadonlyArray<string>;
  // What the file's own tags said over its page's (Media's `Passed.own`);
  // absent in a record from before it was kept.
  readonly own?: SongTags;
  // How the song's lyrics were last looked up; absent for one never looked
  // up, or whose lyrics the person took out.  The words are in its `lyrics`
  // file, and in its tags where its container holds them.
  readonly lyrics?: LyricsRecord;
  // The item's chapters as the file spans them, in ms of its own time: the
  // site's, shifted and trimmed to what its cut kept, which Trim offers as
  // parts.  None for an item with none, or a record from before they were
  // kept.
  readonly chapters?: ReadonlyArray<{
    readonly start: number;
    readonly end?: number;
    readonly title: string;
  }>;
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
      // What the file holds (`inFile`).
      readonly parts: ReadonlyArray<string>;
      readonly kind: string;
      readonly libraryType: string;
      readonly partCopy: boolean;
      readonly record: ResultRecord;
      // The picture's and the sound's codec, and the picture's frame rate, as
      // the file arrived, when it said.
      readonly codec?: string;
      readonly frameRate?: number;
      readonly soundCodec?: string;
      // The file's hash as Library recorded it, which a remake of it is
      // made from (`replace`'s `from`).
      readonly hash: string;
    }
  | {
      readonly _tag: "refused";
      readonly why: "not_found" | "deleted" | "changed" | "unread" | "other_task" | "split";
    };

// How a rework's replace ended: the new file in place, `kept` naming the
// old one when it stays beside the new file: the trash refused it, or the
// drive failed as the new file got its name, which may be lost;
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

// `replace`'s answers: also a hold, `replace_unfinished`, while the
// result's journal is still there, woken when it goes (`replacingKey`):
// an earlier, revoked replace in place but unfinished (a failed read of the
// remade file, say), which Library tries again at the hold's `until`,
// thirty seconds on, the wait doubling up to an hour, and at each start;
// or another unended task's replace, which that task's own call finishes.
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
  // Where the old file was moved aside to, within the volume, while the
  // remade one takes its name; absent otherwise.
  readonly aside: string | null;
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
  // The person has it in a folder of their own, at `path`, or had it there
  // at its last sync while its drive is away.  No result: Arroxy makes
  // nothing, and puts nothing beside it.
  | { readonly _tag: "in_folder"; readonly path: string }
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
  // Goes to a folder with tools, where it may be a program (`amongTools`).
  readonly amongTools?: boolean;
}

/**
 * Whether Open is offered for a file of `sort`: never for an app, a disk
 * image, an archive or any other file but a document, which the opener only
 * shows in its folder (`@arroxy/os/opening`), so Show in folder leads.
 */
export const mayOpen = (sort: string | undefined): boolean =>
  sort === undefined || sort === "document";

/** Open and Open with…, as a record offers them for the file of `ref`, a task, a result, a found file or a document beside one. */
export const openActions = (ref: {
  readonly _tag: "task" | "result" | "found_file" | "beside_file";
  readonly id: string;
}) =>
  (
    [
      ["open_file", true],
      ["open_with", { _tag: "ask" }],
    ] as const
  ).map(([code, open]) => ({
    code,
    message: actions[code].message,
    call: { _tag: "edit", batch: [{ ref, patch: { open } }] },
  }));

// The files a delivery moved, each where it landed.
export interface Moved {
  readonly files: ReadonlyArray<{
    readonly output: string;
    readonly path: string;
    readonly renamed: boolean; // took a numbered name: the name was taken
    // Saved with `.download` after its ending, since its folder holds tools.
    readonly amongTools?: boolean;
  }>;
  // The stem, when the name was shortened to fit: `name_shortened`.
  readonly shortened?: string;
  // Its drive has no place for the mark of a download, so a file of the
  // result is without it (`markDownloaded`).
  readonly unmarked?: true;
  // The files `deliverBeside` couldn't move, each left in the work folder.
  readonly notMade?: ReadonlyArray<NotMade>;
}
export type Delivered =
  | ({ readonly _tag: "delivered"; readonly result: string } & Moved)
  // A work file is gone and no move of it finished: make it again.
  | { readonly _tag: "missing"; readonly from: string }
  // The folder's volume stopped answering: what was moved stays journaled,
  // and the next delivery takes it up.
  | { readonly _tag: "offline"; readonly folder: string }
  // The drive reported an error: the files go back to the work folder where
  // it lets them, and the delivery is tried again at `until`, or, without it,
  // was given up after `DRIVE_WAITS`.  `output`: the error's own words; `lost`: the work files,
  // once given up, that the drive may not have whole, to be made again.
  | {
      readonly _tag: "drive_error";
      readonly until?: Micros;
      readonly output: string;
      readonly lost?: ReadonlyArray<string>;
    };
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

// A result's media file's container: its extension, which says what
// packaging an action on the result can change.
const containerOf = (files: ReadonlyArray<{ readonly output: string; readonly path: string }>) => {
  const media = files.find((f) => f.output === "media");
  return media === undefined ? undefined : path.extname(media.path).slice(1).toLowerCase();
};

const endingOf = (f: WorkFile) => f.ext ?? path.extname(f.at).slice(1);
// Every delivered file's name ends as this says.
const extOf = (f: WorkFile) =>
  `.${(f.amongTools === true ? endingAmongTools : savedEnding)(endingOf(f))}`;
// Whether `f`, delivered at `at`, got `.download` for the tools in its folder:
// read from its name, as a delivery cut short keeps the name it chose.
const gotDownload = (f: WorkFile, at: string) =>
  at.endsWith(".download") && !savedEnding(endingOf(f)).endsWith("download");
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
// How old a result's last check may be before a record read asks again.
const CHECK_AGAIN: Micros = 60_000_000;
// How old a file's stored `seen` may grow while checks keep finding it.
const SEEN_EVERY: Micros = 3_600_000_000;
// How many results Library's fiber checks before it looks at the drives again.
const CHECK_CHUNK = 64;
// How many entries of a playlist are read at a time, other work going on
// between.
const PLAYLIST_CHUNK = 128;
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

// A media file's sound codec, from the quality recorded as it arrived.
const soundCodecOf = (arrived: string | null): string | undefined => {
  try {
    const v = arrived === null ? undefined : (JSON.parse(arrived) as { audioCodec?: unknown });
    return typeof v?.audioCodec === "string" ? v.audioCodec : undefined;
  } catch {
    return undefined;
  }
};

// `parts` with the sound tracks in the order their file holds them, by the
// languages it said as it arrived (`languages`), the rest where they were: a
// copy, or a remake in place, starts with the track the file starts with.  A
// file says no region, so two of one language are in the order of `formats`,
// what it was made from, which the pass puts into it one after the other.
const asOrdered = (
  parts: ReadonlyArray<string>,
  formats: ReadonlyArray<StoredFormat>,
  languages: unknown,
): ReadonlyArray<string> => {
  const sounds = parts.filter((p) => p.startsWith("sound"));
  if (sounds.length < 2) return parts;
  const spoken = (l: string) => languageKey(l).split("-")[0];
  const made = formats.flatMap((f) => f.parts).filter((p) => sounds.includes(p));
  const left = [...new Set([...made, ...sounds])];
  const said = Array.isArray(languages) ? (languages as ReadonlyArray<string>) : [];
  // Fewer than its tracks don't say which has none.
  const heard = (said.length < sounds.length ? [] : said).flatMap((l) => {
    const at = left.findIndex((p) => spoken(p.split(":")[1] ?? "und") === spoken(l));
    return at < 0 ? [] : left.splice(at, 1);
  });
  const next = [...heard, ...left];
  return parts.map((p) => (p.startsWith("sound") ? next.shift()! : p));
};

// The kind and parts a result's media file holds, for work on that file:
// those the result was made for, without the picture or the sound that
// `arrived`, read from the file, shows it lacks.  A site may offer a sound its
// clip doesn't have; the result keeps it on record, since having compares
// parts with what the site offers.  A file nothing was read of, one changed
// since it was read, or one whose parts nobody recorded, is as recorded.
const inFile = (
  r: {
    readonly kind: string;
    readonly parts: ReadonlyArray<string>;
    readonly formats: ReadonlyArray<StoredFormat>;
  },
  file: { readonly arrived?: unknown; readonly changed?: boolean } | undefined,
): { readonly kind: string; readonly parts: ReadonlyArray<string> } => {
  const { kind } = r;
  if (file?.changed === true) return { kind, parts: asOrdered(r.parts, r.formats, undefined) };
  const read = (file?.arrived ?? {}) as { readonly [k: string]: unknown };
  const parts = asOrdered(r.parts, r.formats, read["languages"]);
  const says = (...keys: ReadonlyArray<string>) => keys.some((k) => read[k] !== undefined);
  const picture = says("videoCodec", "width", "height", "frameRate");
  const sound = says("audioCodec", "audioBitrate", "channels");
  if (kind !== "video" || parts.length === 0 || picture === sound) return { kind, parts };
  return picture
    ? { kind: "picture", parts: parts.filter((p) => !p.startsWith("sound")) }
    : { kind: "audio", parts: parts.filter((p) => p !== "picture") };
};

// Whether the result's media file was delivered as it was fetched, though a
// pass makes its kind: what it holds beside its parts, such as another sound
// track or its own subtitles, is on no record, and remaking it would drop them
// unseen.  Not an old download's, which names no parts and is refused as such.
const asFetched = (
  r: { readonly kind: string; readonly parts: ReadonlyArray<string> },
  container: string | undefined,
): boolean => container === undefined && r.parts.length > 0 && timed(r.kind as Made);

// The picture's frame rate as the file arrived.
const frameRateOf = (arrived: string | null): { readonly frameRate?: number } => {
  try {
    const v = arrived === null ? undefined : (JSON.parse(arrived) as { frameRate?: unknown });
    return typeof v?.frameRate === "number" ? { frameRate: v.frameRate } : {};
  } catch {
    return {};
  }
};

// The picture recorded as the file arrived: its size (`pictureSize`), and
// its own width and height.
const pictureOf = (
  arrived: string | null,
): { readonly height?: number; readonly width?: number; readonly lines?: number } => {
  try {
    const v =
      arrived === null ? undefined : (JSON.parse(arrived) as { height?: unknown; width?: unknown });
    const side = (n: unknown) => (typeof n === "number" ? n : undefined);
    const [width, lines] = [side(v?.width), side(v?.height)];
    const height = pictureSize({ width, height: lines });
    return {
      ...(height === undefined ? {} : { height }),
      ...(width === undefined ? {} : { width }),
      ...(lines === undefined ? {} : { lines }),
    };
  } catch {
    return {};
  }
};

// The sound recorded as the file arrived: its bitrate, in bits a second.  A
// file with no picture that names none for its sound is all sound, so its own.
const soundOf = (arrived: string | null): { readonly audioBitrate?: number } => {
  try {
    const v = (arrived === null ? {} : JSON.parse(arrived)) as { readonly [k: string]: unknown };
    const alone = v["height"] === undefined && v["videoCodec"] === undefined;
    const rate = v["audioBitrate"] ?? (alone ? v["bitrate"] : undefined);
    return typeof rate === "number" ? { audioBitrate: rate } : {};
  } catch {
    return {};
  }
};

// Whether a result's recorded `parts` are those asked for, or those and other
// sound of a language asked for: a choice of one region (`pt-BR`) took all its
// language's tracks before, and what it downloaded is not downloaded again.  A
// result with none was downloaded by an earlier Arroxy, which never said which
// it took (`recordEarlier`): it is had by its kind alone, since a link its
// record calls had must not then download again.  Not subtitles, whose parts
// are their languages: another language is another download.
const holdsParts = (kind: string, recorded: ReadonlyArray<string>, asked: ReadonlyArray<string>) =>
  (recorded.length === 0 && kind !== "subtitles") || coversParts(recorded, asked);
const coversParts = (recorded: ReadonlyArray<string>, asked: ReadonlyArray<string>) => {
  const languageOf = (part: string) =>
    part.startsWith("sound:") ? languageKey(part.slice(6)).split("-")[0] : undefined;
  const spoken = new Set(asked.flatMap((p) => languageOf(p) ?? []));
  const besides = recorded.filter((p) => !asked.includes(p));
  return (
    asked.every((p) => recorded.includes(p)) &&
    besides.every((p) => spoken.has(languageOf(p) ?? ""))
  );
};
const sameParts = (a: ReadonlyArray<string>, b: ReadonlyArray<string>) =>
  a.length === b.length && [...a].sort().every((p, i) => p === [...b].sort()[i]);

// The one file of an item, such as a `.zip`, is a file where a person's own
// link led to it, and a document where a list did or before there were files.
const alsoKept: { readonly [kind: string]: string } = { files: "documents", documents: "files" };
// Whether a result recorded as `recorded`, of `parts` parts, is one of `kind`.
const isOfKind = (kind: string, recorded: string, parts: number) =>
  recorded === kind || (recorded === alsoKept[kind] && parts <= 1);
// The kinds under which what a task of `kind` makes may be recorded.
const kindsAs = (kind: string): ReadonlyArray<string> => [kind, alsoKept[kind] ?? kind];
// Whether a task that makes `theirs` under the kind `as` makes what one of
// `kind` and `parts` (any when absent) asks for; `hadOf`, of a file not made yet.
const makes = (
  kind: string,
  parts: ReadonlyArray<string> | undefined,
  as: string,
  theirs: ReadonlyArray<string>,
) =>
  as === kind
    ? parts === undefined || coversParts(theirs, parts)
    : isOfKind(kind, as, theirs.length) && (parts?.length ?? 1) === 1;
/**
 * In SQL, whether a file in a person's own folder, the row `f` of
 * library_found_files, holds enough of its item to be had for it: at least
 * half, since a clip's tags name the whole item too.  `length`: the item's, in
 * ms, where the caller knows it; else what the last list that listed it says.
 * One nobody knows the length of is enough.
 */
export const heldWhole = (f: string, length?: number) =>
  `coalesce(${f}.lasts * 2 >= ${
    length ??
    `(SELECT e.duration FROM library_entries e
      WHERE e.leads_site = ${f}.item_site AND e.leads_id = ${f}.item_id
        AND e.duration IS NOT NULL AND e.live IS NOT 'live'
      ORDER BY e.first_listed DESC, e.recorded DESC LIMIT 1)`
  }, 1)`;
/** `isOfKind` in SQL, of the result row `r` and the kind `kind` gives. */
export const isOfKindSql = (r: string, kind: string) =>
  `(${r}.kind = ${kind} OR ((SELECT count(*) FROM library_result_parts p
    WHERE p.result = ${r}.id) <= 1 AND ${r}.kind = CASE ${kind} ${Object.entries(alsoKept)
      .map(([k, other]) => `WHEN '${k}' THEN '${other}'`)
      .join(" ")} END))`;
// The states a duplicates choice counts as had (`hadOf`).
const skippedBy = (duplicates: Duplicates): ReadonlyArray<ResultState> =>
  duplicates === "again"
    ? []
    : duplicates === "skip_ever_had"
      ? ["present", "offline", "not_found", "deleted"]
      : ["present", "offline"];

// The key a `same_parts` hold waits on: the item whose parts are being made.
export const makingKey = (site: string, id: string) => `making:${site}/${id}`;
// The keys of a hold that waits for `task` to make them.  The second is never
// woken: it tells those who wait for one task from those who wait for another,
// else the first of them held again would stand for them all (dispatcher.ts).
const madeBy = (item: { readonly site: string; readonly id: string }, task: string) => [
  makingKey(item.site, item.id),
  `${makingKey(item.site, item.id)} by ${task}`,
];
// The key a `replace_unfinished` hold waits on: the result whose journaled
// replace is still there, woken once it is gone or revoked.
export const replacingKey = (result: string) => `replacing:${result}`;

/** The site of a thing known only by a file in a person's own folder; a link's own has a dot. */
export const OWN_SITE = "folder";

/**
 * Where a found file was last, from the path its record has: one whose place
 * another file took has it after a mark of its own (own-folders.ts, `free`).
 */
export const lastPath = (p: string) => p.replace(/(^|\/)\/\/[^/]+\//, "$1");

/**
 * Whether a walk of a person's folders never enters the folder `name` in
 * `dir`: a hidden one, as Arroxy's work folders and the trash on macOS and
 * Linux are; Windows' Recycle Bin; and in the home folder
 * (`LibraryHost.folderAt`'s `~`) where programs keep their own files, macOS's
 * Library and Windows' AppData.
 */
export const passedOver = (dir: string, name: string, home: string) =>
  name.startsWith(".") ||
  name.toLowerCase() === "$recycle.bin" ||
  ((name === "Library" || name.toLowerCase() === "appdata") && path.relative(home, dir) === "");

// The shortest a learned name limit goes.
const NAME_FLOOR = 64;
// How many times one delivery may choose its stem again before it gives up.
const CHOICES = 32;
// How many numbers a plan tries before it says no name it would get.
const FORECAST_NUMBERS = 20;
// How long a delivery a quiet volume held up waits before it tries again,
// as a folder's offline hold does.
const RETRY_MS = 30_000;

/**
 * What a look at a file an earlier Arroxy made found (`recordEarlier`): the
 * file, one with nothing in it, none on a drive that is there, or nothing it
 * can tell by, as with its drive away or a folder this user may not read.
 */
export type EarlierFile = "there" | "empty" | "gone" | "unseen";

interface Found {
  readonly id: string;
  readonly task: string | null;
  readonly epoch: number | null;
  readonly deleted: boolean;
  readonly parts: ReadonlyArray<string>;
  // Its main output's files, which alone give it its kind and its state,
  // each with when its last check found it missing (`check`).
  readonly media: ReadonlyArray<{
    readonly path: string;
    readonly volume: string;
    readonly not_found: number | null;
  }>;
  // Its picture's codec, as its media file was read when delivered.
  readonly codec?: string;
  // What an action made it from, and its media file's container.
  readonly from?: MadeFrom;
  readonly container?: string;
  readonly sort?: string; // what sort of file its link led straight to (contract `FileSort`)
}

// A thing found files are of, as `foundMoved` records it: by its link or,
// with none, by itself, and what the file says of it.
export interface FoundThing {
  readonly item: ItemKey;
  readonly link: string;
  readonly catalog: { readonly [field: string]: unknown };
}
// The person's own file an item is had by where no result has it, and its folder.
export type InFolder = {
  readonly folder: string;
  readonly file: { readonly _tag: "found_file"; readonly id: string };
};
/**
 * An item, with how long it lasts, in ms, where the caller knows it: what
 * tells a whole file of it in the person's folders from a clip (`heldWhole`).
 */
export type Lasting = ItemKey & { readonly length?: number };
// What an item is had by, the result or, with no such result, the file in a
// folder of the person's own, and the title its item goes by.
export type Had = { readonly title?: string } & (
  | { readonly result: string; readonly inFolder?: undefined }
  | { readonly result?: undefined; readonly inFolder: InFolder & { readonly path: string } }
);

// What an entry is had by, as `Had` tells them apart, its files there when it
// was judged: where its main file is recorded, so a verdict kept differs once
// the file goes elsewhere, and whether Open starts it (`mayOpen`).
export type HadBy = {
  readonly result?: string;
  readonly inFolder?: InFolder;
  readonly volume: string;
  readonly path: string;
  readonly opens: boolean;
};

// The filters `selectResults` takes (refs.ts, ResultWhere).
export type ResultWhere = typeof ResultWhereSchema.strict.Type;
// The items the lists hold, nested lists included, each once.
export type ListHolds = (
  lists: ReadonlyArray<ItemKey>,
) => Effect.Effect<ReadonlyArray<ItemKey>, unknown>;
// A group's values as clients read them: its `key` entries, and the level
// its results are browsed by (contract `Group`).
interface KeyRead {
  readonly key?: { readonly [k: string]: unknown };
  readonly levels?: {
    readonly libraryType: LibraryType;
    readonly levels: ReadonlyArray<{
      readonly level: string;
      readonly value: string | number | null;
    }>;
  };
}
// The keys a result set is counted by (contract `ResultGroupKey`): each is
// a `ResultWhere` field or, `levels`, a few of them, so a group's set is its
// own narrowed to the group's values.
const resultKeys = ["state", "kind", "libraryType", "site", "gone", "levels"] as const;
export type ResultKey = (typeof resultKeys)[number] | `catalog.${keyof typeof catalogFields}`;
export const isResultKey = (k: unknown): k is ResultKey =>
  (resultKeys as ReadonlyArray<unknown>).includes(k) ||
  (typeof k === "string" && k.startsWith("catalog.") && Object.hasOwn(catalogFields, k.slice(8)));
// A result's place in the order results are listed in, which a page token
// names (`pageResults`): newest first, `[-made, -rowid]`; for a `where`
// with `text`, `[0, 0, -made, -rowid]` for those whose key, link or a
// catalog field that is text holds it, then `[1, rank, -made, -rowid]` for those whose transcript
// says it, most relevant first.
export type ResultPlace = ReadonlyArray<number>;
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
  // When its last check saw it at its path, and since when checks have
  // missed it there (`check`); neither for a file never checked.
  readonly seen?: Micros;
  readonly notFoundSince?: Micros;
  // The drive it waits for while offline (records.ts, ResultRecord).
  readonly drive?: string;
  // When Arroxy relocated it to its path, and whether it was relocated as
  // changed since Arroxy made it (records.ts, ResultRecord).
  readonly relocated?: Micros;
  readonly changed?: true;
}
// A stored format as the contract's `Format` shows it: the offer's fields
// the contract names, carrying the parts the delivery recorded when the
// offer said none.  A number the contract refuses is left out: one record
// it refuses stops the whole list a client watches.
const FORMAT_FIELDS = Object.keys(Format.strict.fields).filter(
  (k) => k !== "id" && k !== "carries",
);
const formatField = (k: string, v: unknown) =>
  typeof v !== "number" || (k === "frameRate" && Number.isFinite(v)) ? v : counted(v);
const formatView = (f: StoredFormat) => ({
  id: f.format.id,
  carries: Array.isArray(f.format["carries"]) ? f.format["carries"] : f.parts,
  ...Object.fromEntries(
    FORMAT_FIELDS.flatMap((k) => {
      const v = formatField(k, f.format[k]);
      return v === undefined ? [] : [[k, v]];
    }),
  ),
});
// What removing a result did (`removeResult`): a file it couldn't take
// away is named with why; `revision` is the record's after it.
// Find it's answer for a result (`locate`): `not_found` for one never
// recorded or removed; else each file it dealt with, the result's own and
// any other result's it relocated beside a pick, and `lookIn`, the picked
// file's folder when no look-in folder held it.
export type Located =
  | { readonly _tag: "not_found" }
  | {
      readonly _tag: "located";
      readonly files: ReadonlyArray<LocatedFile>;
      readonly lookIn?: string;
    };
// A file Find it dealt with: `from`, where its result's record showed it.
export type LocatedFile = {
  readonly result: string;
  readonly output: string;
  readonly from: string;
} & (
  | {
      readonly _tag: "relocated";
      readonly to: string;
      readonly by: RelocatedBy;
      // It differs from the file Arroxy delivered.
      readonly changed: boolean;
    }
  | {
      readonly _tag: "not_located";
      readonly why: "not_found" | "offline" | "folder_offline" | "unreadable" | "missing" | "taken";
      // The picked file, for a why about it.
      readonly file?: string;
      readonly candidates?: ReadonlyArray<string>;
    }
);
// How a file was known to be the one Arroxy made: its file ID, its hash,
// Arroxy's key for its item in its tags, or the user's pick that matched
// none of them.
export type RelocatedBy = "id" | "hash" | "key" | "pick";

export type RemovedResult =
  | { readonly _tag: "not_found" }
  | { readonly _tag: "changed_since" | "unchanged" | "removed"; readonly revision: string }
  | { readonly _tag: "stays"; readonly revision: string } // `still` said no
  | {
      readonly _tag: "refused";
      readonly revision: string;
      readonly files: ReadonlyArray<LeftFile>;
    };
/**
 * A file a removal left where it is, and why.  One of `trashWont`: the trash
 * won't take it, so it goes for good only on the person's yes.
 * `unseen`: a media file neither found nor gone from a folder that is there;
 * `folder_gone` where its folder's drive answers that the folder isn't there.
 */
export interface LeftFile {
  readonly path: string;
  readonly why:
    | "offline"
    | "refused"
    | "changed"
    | "not_deleted"
    | "unseen"
    | "folder_gone"
    | Exclude<TrashTakes, "takes">;
}
/** What the removals of one call share (`removing`). */
export interface Removing {
  /** The results it removes, whose `goesToo` this is. */
  readonly together: Set<string>;
  /** Those removed so far, for `forget` once the call is through them. */
  readonly gone: Array<string>;
  readonly trashTakes: ReturnType<LibraryHost["trashLook"]>;
}
/** `removeResult`, whose comment says what each part does. */
export type RemoveResult = (
  id: string,
  revision: string | undefined,
  how: "judge" | "look" | "remove",
  at: Micros,
  options?: {
    readonly agreed?: ReadonlyArray<string>;
    readonly goesToo?: (result: string) => Effect.Effect<boolean, unknown>;
    readonly trashTakes?: Removing["trashTakes"];
    readonly still?: Effect.Effect<boolean, unknown>;
    readonly checked?: boolean;
  },
) => Effect.Effect<RemovedResult, unknown>;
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
  readonly from?: MadeFrom;
  readonly revision: number;
  readonly loudnessTags: boolean; // the file holds loudness tags Arroxy wrote
  readonly loudnessNotTagged: boolean; // its pass was asked for them and wrote none
  readonly subtitlesInside: ReadonlyArray<string>; // the languages of those in its file
  readonly container?: string; // that its pass made
  readonly sort?: string; // what sort of file its link led straight to
  readonly link: string; // its item's
  readonly chapters: ResultRecord["chapters"];
  readonly lyrics: ResultRecord["lyrics"];
}

/**
 * The revision a client is shown for a result: the stored one, which moves
 * when a file is found at another place, and while a file is offline or not
 * found, where each file is. A file's presence changes with no write, so a
 * call made at a revision read while a file was missing is refused once the
 * file is back, never acting on a file its sender hadn't seen.
 */
const shownRevision = (v: Pick<ResultView, "revision" | "files">): string =>
  v.files.every((f) => f.state === "present" || f.state === "deleted")
    ? String(v.revision)
    : `${v.revision}:${v.files.map((f) => f.state).join(",")}`;
// Whether a result is as `seen`, a revision it showed, but for files gone missing since.
const onlyLostSince = (seen: string, v: Pick<ResultView, "revision" | "files">): boolean => {
  const [revision, states] = seen.split(":");
  const then = states?.split(",");
  return (
    revision === String(v.revision) &&
    v.files.every(
      (f, i) =>
        f.state === "not_found" ||
        (then === undefined ? f.state === "present" || f.state === "deleted" : f.state === then[i]),
    )
  );
};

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
//     day is counted by `fixDays`, which a walk calls when it ends; on a
//     newest-first list, by the listing itself once it lists an older day
//     after that day's last row, or, where entry probes date the rows, by
//     `fixPassedDays` once they have; and by `fixDay` once an entry its listing
//     gave no date is dated by its own task's look-up (lists.ts,
//     `entryLookedUp`), so on a listing that dates no row a day counts in
//     the order its look-ups end.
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
  readonly englishTitle?: string; // as the engine's `Entry`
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
  readonly title?: string; // as its list shows it, in the language the list was last listed for
  readonly translated?: true; // `title` is a translation of the one the list gives
  readonly catalog: Catalog;
  readonly duration?: number;
  readonly views?: number;
  readonly live?: string;
  readonly gone: boolean; // what it leads to is gone at its site
  readonly firstListed: Micros;
}

/** The title to show for an entry: a translation, else its own as looked up, else its list's. */
export const titleOfEntry = (e: EntryRow): string | undefined =>
  e.translated === true ? e.title : (e.catalog.title ?? e.title);

// What Library keeps of a list, its entries aside.
export interface KeptList {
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
}

export interface ListRow extends KeptList {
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
  readonly english_title: string | null;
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

/** What a file's own record wrote as JSON; `none` where a failing drive damaged it. */
const jsonOr = <A>(json: string | null, none: A): A => {
  try {
    return json === null ? none : (JSON.parse(json) as A);
  } catch {
    return none;
  }
};
// Stored catalogs are read leniently: one a newer core wrote may hold
// fields this one doesn't know, and only an object is a catalog.
export const catalogOf = (json: string): Catalog => {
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
  ...(e.english_title === null ? {} : { translated: true }),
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
    e.english_title, e.catalog, e.duration, e.views, e.live, e.first_listed, i.gone`);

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

  const keptList = (list: ItemKey): Effect.Effect<KeptList | undefined, unknown> =>
    Effect.map(
      sql<{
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
        WHERE l.site = ${list.site} AND l.id = ${list.id}`,
      ([l]) =>
        l === undefined
          ? undefined
          : {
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
            },
    );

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
                // Its title follows the language the list is listed for, and
                // the one the list first gave it comes back with English.
                const own = known.english_title ?? known.title ?? r.englishTitle ?? null;
                if (r.englishTitle !== undefined)
                  yield* sql`UPDATE library_entries
                    SET title = ${r.title ?? own}, english_title = ${own} WHERE id = ${known.id}`;
                else if (known.english_title !== null)
                  yield* sql`UPDATE library_entries
                    SET title = ${own}, english_title = NULL WHERE id = ${known.id}`;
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
                last_position, last_listing, title, english_title, catalog, duration, views, live,
                first_listed)
              VALUES (${id}, ${list.site}, ${list.id}, ${r.leadsTo.site}, ${r.leadsTo.id},
                ${r.isList ? 1 : 0}, ${yield* nextRecorded(list)}, ${r.listKind ?? null},
                ${r.tab ?? null}, ${r.siteNumber ?? null}, ${dayOf(r.date)}, ${place},
                ${r.position}, ${r.position}, ${listing.id}, ${r.title ?? null},
                ${r.englishTitle ?? null}, ${JSON.stringify(r.catalog ?? {})},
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
    // Counts a newest-first list's open days that its look-ups have passed,
    // so no entry's delivery waits for the rest of the list's.  `listing` is
    // its latest listing, and `known` says which of that one's positions
    // no entry probe is still to date: every one before `before`, or every
    // one after `after`.  Such a day is past once an older day stands after
    // its last entry there, or a newer one before its first.  A pinned old
    // entry at the top passes no day, nor does an entry only an earlier
    // listing placed: rows this one is still to list may stand before it.
    fixPassedDays: (
      list: ItemKey,
      listing: string,
      known: { readonly before: number } | { readonly after: number },
    ) =>
      Effect.gen(function* () {
        const beyond =
          "before" in known
            ? sql`d.last < ${known.before} AND o.date_day < d.day AND o.last_position > d.last AND o.last_position < ${known.before}`
            : sql`d.first > ${known.after} AND o.date_day > d.day AND o.last_position < d.first AND o.last_position > ${known.after}`;
        const past = yield* sql.withTransaction(
          Effect.gen(function* () {
            const l = yield* listRow(list);
            if (l?.newest_first !== 1) return 0;
            const days = yield* sql<{ day: string }>`SELECT d.day FROM (
                SELECT date_day AS day, min(last_position) AS first, max(last_position) AS last
                FROM library_entries e
                WHERE list_site = ${list.site} AND list_id = ${list.id} AND date_day IN (
                  SELECT date_day FROM library_entries
                  WHERE list_site = ${list.site} AND list_id = ${list.id} AND date_count IS NULL)
                GROUP BY date_day) d
              WHERE EXISTS (SELECT 1 FROM library_entries o
                WHERE o.list_site = ${list.site} AND o.list_id = ${list.id}
                  AND o.last_listing = ${listing} AND ${beyond})`;
            for (const { day } of days) yield* countDay(list, day, true);
            return days.length;
          }),
        );
        if (past > 0) yield* onKey(daysKey(list));
      }),
    // Counts that one day of the list, if open, as `fixDays` counts each.
    fixDay: (list: ItemKey, day: string) =>
      Effect.tap(
        sql.withTransaction(
          Effect.gen(function* () {
            const l = yield* listRow(list);
            if (l !== undefined) yield* countDay(list, day, l.newest_first === 1);
          }),
        ),
        () => onKey(daysKey(list)),
      ),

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
    // `entry` of each of `ids` the library has, in one read.
    entriesById: (ids: ReadonlyArray<string>): Effect.Effect<ReadonlyArray<EntryRow>, unknown> =>
      ids.length === 0
        ? Effect.succeed([])
        : Effect.map(
            sql<EntryDb>`SELECT ${entryCols} FROM library_entries e
              LEFT JOIN library_items i ON i.site = e.leads_site AND i.id = e.leads_id
              WHERE e.id IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`,
            (rows) => rows.map(rowOf),
          ),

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
    // holds; undefined for one it doesn't.  It counts every entry, so what
    // reads a list once per entry reads `keptList`.
    listOf: (list: ItemKey): Effect.Effect<ListRow | undefined, unknown> =>
      Effect.gen(function* () {
        const kept = yield* keptList(list);
        if (kept === undefined) return undefined;
        const n = (yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM library_entries
          WHERE list_site = ${list.site} AND list_id = ${list.id}
            AND NOT (leads_site = list_site AND leads_id = list_id)`)[0]!.n;
        const nested = yield* sql<{ leads_site: string; leads_id: string }>`
          SELECT leads_site, leads_id FROM library_entries
          WHERE list_site = ${list.site} AND list_id = ${list.id} AND is_list = 1
          ORDER BY recorded`;
        return {
          ...kept,
          entries: n,
          nested: nested.map((e) => ({ site: e.leads_site, id: e.leads_id })),
        } satisfies ListRow;
      }),
    // A list Library keeps, its entries uncounted; undefined for one it
    // doesn't.
    keptList,

    // The library type the list was first delivered under, which every
    // later task of the list takes (ARCHITECTURE.md, Library types).
    listType: (list: ItemKey): Effect.Effect<string | undefined, unknown> =>
      Effect.map(
        sql<{ library_type: string | null }>`SELECT library_type FROM library_lists
          WHERE site = ${list.site} AND id = ${list.id}`,
        (r) => r[0]?.library_type ?? undefined,
      ),

    // The links of the lists that hold the list as an entry.
    holdersOf: (list: ItemKey): Effect.Effect<ReadonlyArray<string>, unknown> =>
      Effect.map(
        sql<{ link: string }>`SELECT DISTINCT i.link FROM library_entries e
          JOIN library_items i ON i.site = e.list_site AND i.id = e.list_id
          WHERE e.leads_site = ${list.site} AND e.leads_id = ${list.id} AND e.is_list = 1`,
        (rows) => rows.map((r) => r.link),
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

// The part of a file's ID that stays with it on its volume, since macOS gives a
// drive another device number at each mount.
export const inoOf = (id: string) => id.slice(id.indexOf(":") + 1);
/**
 * Whether Library recorded the file at `within` on `volume`, of `size` and
 * with the identity `id`, there or before a rename.  Reads the database alone,
 * so Host, which is made before Library, can ask.
 */
export const madeByArroxy = (
  sql: SqlClient.SqlClient,
  file: {
    readonly volume: string;
    readonly within: string;
    readonly size: number;
    readonly id: string;
  },
): Effect.Effect<boolean, unknown> =>
  Effect.map(
    sql`SELECT 1 FROM library_files WHERE volume = ${file.volume} AND size = ${file.size}
      AND (path = ${file.within} COLLATE NOCASE
        OR (substr(file_id, instr(file_id, ':') + 1) = ${inoOf(file.id)} AND ${inoOf(file.id)} != '0'))
      LIMIT 1`,
    (r) => r.length > 0,
  );

/**
 * Whether Library recorded a file that may be a program (`isHarmless`) in or
 * under the folder `within` on `volume`, still there or not.  Reads the
 * database alone, as `madeByArroxy` does.
 */
export const mayHaveMadeProgramIn = (
  sql: SqlClient.SqlClient,
  { volume, within }: { readonly volume: string; readonly within: string },
): Effect.Effect<boolean, unknown> => {
  // Any case and either form of its accents, as some disks open a name.
  const fold = (at: string) => at.normalize("NFC").toLowerCase();
  const under = within === "" ? "" : fold(`${within}${path.sep}`);
  return Effect.map(
    sql<{ path: string }>`SELECT path FROM library_files WHERE volume = ${volume}`,
    (rows) =>
      rows.some((r) => {
        const ending = path.extname(r.path).slice(1);
        return endingAmongTools(ending) !== ending && fold(r.path).startsWith(under);
      }),
  );
};

/** What the work on a file's text goes by. */
export interface TextFacts {
  readonly item: ItemKey;
  readonly title: string;
  readonly kind: string;
  readonly length?: number; // ms
  /** The language of its first sound, as its site said; never of a person's own file, whose tags are often wrong. */
  readonly spoken?: string;
  /** A person's own file, whose own subtitles are still to be read. */
  readonly reading: boolean;
  /** Kept as its chapters alone, so no one file holds its sound. */
  readonly split: boolean;
  readonly texts: ReadonlyArray<{
    readonly source: string;
    readonly language?: string;
    /** Whether it is the one read where none is named. */
    readonly current: boolean;
    /** A translation of the current text that has lines without one; asked for again, those alone are done. */
    readonly lacks: boolean;
  }>;
}
/** What the Library asks the modules of texts and answers (texts/texts.ts), which stand on it. */
export interface TextsOfLibrary {
  /** Whether the database has what texts made here and answers are kept in (db.ts, `migrations`): without it there is none of either. */
  readonly kept: boolean;
  /** The things with a file whose text stands so (`ItemWhere.makingText`), or counted as left without one. */
  readonly standing: (states: ReadonlyArray<string>) => ReadonlyArray<ItemKey>;
  readonly unwritten: () => ReadonlyArray<ItemKey>;
  /** Whether a text of this file is still to come. */
  readonly going: (of: FileOwner) => boolean;
  /** Before a file goes to the trash (`gone`) or is remade: ends once nothing of theirs holds it open. */
  readonly leaving: (of: FileOwner, gone: boolean) => Effect.Effect<void, unknown>;
  /** A file's record goes for good: ends what is being asked about it, which a change of the file in its place never does. */
  readonly forgotten: (of: FileOwner) => Effect.Effect<void, unknown>;
}
const noTextsOfLibrary: TextsOfLibrary = {
  kept: true,
  standing: () => [],
  unwritten: () => [],
  going: () => false,
  leaving: () => Effect.void,
  forgotten: () => Effect.void,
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
  // The folders the user added for a moved file's search, as the setting
  // `library.look_in` holds them now.
  lookIn: Effect.Effect<ReadonlyArray<string>, unknown> = Effect.succeed([]),
  holds?: () => ListHolds,
  // Whether SponsorBlock covers a site (Sites' rules), which a result's
  // SponsorBlock action needs.
  sponsorBlockCovers: (site: string) => boolean = () => false,
  // Whether the manifest refuses lrclib.net now (Sites' `lyricsRefused`), so
  // that a song offers no look-up that would send nothing.
  lyricsRefused: (site: string) => boolean = () => false,
  // Whether a search over results looks in what they say too: not while the
  // area that shows where they say it is off, so none is found unexplained.
  searchesSaid = true,
  // The results whose text is being got now (`where.gettingText`), which Tasks knows.
  gettingText: () => ReadonlyArray<string> = () => [],
  texts: TextsOfLibrary = noTextsOfLibrary,
  // Where torrents lie: their folders, and the files that are all of one
  // (torrents/places.ts, `tops`).
  torrents: Effect.Effect<ReadonlyArray<string>, unknown> = Effect.succeed([]),
) => {
  // The items the lists hold, nested lists included (`where.list`), which
  // sit above Library; the daemon wires them in.
  const holding = (): ListHolds => holds?.() ?? (() => Effect.die("no resolver of lists' items"));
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
  const shown = makeShown(sql, itemChanged);
  // The item's catalog rows (`library_item_catalog`) are written again from
  // its merged catalog in the same transaction, so they never disagree.
  const recordItem: RecordItem = (item, link, catalog, gone) =>
    Effect.andThen(
      sql.withTransaction(
        Effect.all([
          sql`INSERT INTO library_items (site, id, link, catalog)
            VALUES (${item.site}, ${item.id}, ${link}, ${JSON.stringify(catalog)})
            ON CONFLICT (site, id) DO UPDATE SET link = excluded.link,
              catalog = json_patch(library_items.catalog, excluded.catalog),
              gone = CASE WHEN ${gone === "clears" ? 1 : 0} THEN NULL ELSE library_items.gone END`,
          sql`DELETE FROM library_item_catalog WHERE site = ${item.site} AND id = ${item.id}`,
          sql`INSERT INTO library_item_catalog (site, id, field, value)
            SELECT i.site, i.id, j.key, j.value FROM library_items i, json_each(i.catalog) j
            WHERE i.site = ${item.site} AND i.id = ${item.id}
              AND j.type IN ('text', 'integer', 'real')`,
        ]),
      ),
      itemChanged(item),
    );
  // The service's `knownOf`.
  const knownOf = (items: ReadonlyArray<ItemKey>) =>
    Effect.map(
      items.length === 0
        ? Effect.succeed([])
        : sql<{
            site: string;
            id: string;
            link: string;
            catalog: string;
            list: number;
            total: number | null;
            title: string | null;
            kind: string | null;
            duration: number | null;
          }>`
          SELECT i.site, i.id, i.link, i.catalog, l.site IS NOT NULL AS list, l.total, l.title, l.kind,
            (SELECT e.duration FROM library_entries e
              WHERE e.leads_site = i.site AND e.leads_id = i.id AND e.duration IS NOT NULL
                AND e.live IS NOT 'live'
              ORDER BY e.first_listed DESC, e.recorded DESC LIMIT 1) AS duration
          FROM (SELECT DISTINCT value ->> '$[0]' AS site, value ->> '$[1]' AS id
              FROM json_each(${JSON.stringify(items.map((x) => [x.site, x.id]))})) w
            CROSS JOIN library_items i ON i.site = w.site AND i.id = w.id
            LEFT JOIN library_lists l ON l.site = i.site AND l.id = i.id`,
      (rows) =>
        rows.map((row) => {
          const catalog = catalogOf(row.catalog);
          return {
            item: { site: row.site, id: row.id } as ItemKey,
            known: {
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
              ...(row.list === 1 || row.duration === null ? {} : { duration: row.duration }),
            },
          };
        }),
    );
  // Records an item no probe or listing gave yet; a known one stays as it is.
  const recordNew = (item: ItemKey, link: string, title?: string) =>
    Effect.gen(function* () {
      const known = yield* sql`
        SELECT 1 FROM library_items WHERE site = ${item.site} AND id = ${item.id}`;
      if (known.length === 0)
        yield* recordItem(item, link, title === undefined ? {} : { title }, "keeps");
    });
  const personWrote = (item: ItemKey) =>
    sql`UPDATE library_items SET revision = revision + 1
      WHERE site = ${item.site} AND id = ${item.id}`;
  // A placed file's modification time and identity on its volume, as
  // library_files records them; fails when nothing is there.
  const placedOf = (file: string) =>
    Effect.flatMap(disk.stat(file), (s) =>
      s === undefined
        ? Effect.fail(new Error(`no file at ${file}`))
        : Effect.succeed({ mtime: s.mtime, id: s.id }),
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
        not_found: number | null;
      }>`SELECT path, volume, part, not_found FROM library_files
        WHERE result = ${result} AND output = 'media'`,
      (rows) => {
        return decidingOf(rows).map((r) => ({
          path: r.path,
          volume: r.volume,
          not_found: r.not_found,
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
        made_from: string | null;
        container: string | null;
        sort: string | null;
      }>`
        SELECT id, task, epoch, deleted, made_from,
          json_extract(record, '$.container') AS container,
          json_extract(record, '$.sort') AS sort
        FROM library_results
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
            ...(r.made_from === null ? {} : { from: JSON.parse(r.made_from) as MadeFrom }),
            ...(r.container === null ? {} : { container: r.container }),
            ...(r.sort === null ? {} : { sort: r.sort }),
          } satisfies Found;
        }),
      );
    });

  // One result as its record shows it (ARCHITECTURE.md, Library, "Arroxy
  // records every result per item"): its state by `stateOf`'s rule, each
  // file where its volume is mounted now or was last seen, with its own
  // state, and the item's title and gone mark.
  const transcripts = makeTranscripts(sql, texts.kept);
  const lyricsFile = (result: string) =>
    Effect.gen(function* () {
      const f = (yield* sql<{ volume: string; path: string }>`
        SELECT volume, path FROM library_files WHERE result = ${result} AND output = 'lyrics'
        ORDER BY path LIMIT 1`)[0];
      return f === undefined ? undefined : (yield* host.at(f.volume, f.path, 0, true)).path;
    });
  // More than any song's words, so a file the person put there is never read whole.
  const LYRICS_MOST = 1024 * 1024;
  const lyricsText = (result: string) =>
    Effect.gen(function* () {
      const file = yield* lyricsFile(result);
      const size = file === undefined ? undefined : (yield* disk.stat(file))?.size;
      if (file === undefined || size === undefined || size > LYRICS_MOST) return undefined;
      const bytes = yield* disk.read(file);
      return bytes === undefined ? undefined : decodeText(bytes);
    }).pipe(Effect.catch(() => Effect.succeed(undefined)));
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
        link: string;
        catalog: string;
        gone: number | null;
        made_from: string | null;
        loudness_tags: number | null;
        loudness_not_tagged: number | null;
        inside: string | null;
        chapters: string | null;
        lyrics: string | null;
        container: string | null;
        sort: string | null;
      }>`
        SELECT r.item_site, r.item_id, r.kind, r.part_copy, r.library_type, r.task, r.made,
          r.deleted, r.engine, r.identity, r.formats, r.left_out, r.revision, i.link, i.catalog, i.gone,
          r.made_from, json_extract(r.record, '$.embedded.loudness') AS loudness_tags,
          json_extract(r.record, '$.embedded.loudnessNotTagged') AS loudness_not_tagged,
          json_extract(r.record, '$.embedded.subtitles') AS inside,
          json_extract(r.record, '$.chapters') AS chapters,
          json_extract(r.record, '$.lyrics') AS lyrics,
          json_extract(r.record, '$.container') AS container,
          json_extract(r.record, '$.sort') AS sort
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
        seen: number | null;
        not_found: number | null;
        relocated: number | null;
        changed: number;
        part: string;
      }>(
        sql,
        id,
        "f.output, f.path, f.volume, f.size, f.hash, f.mtime, f.arrived, f.seen, f.not_found, f.relocated, f.changed, f.part",
      );
      const deleted = r.deleted !== null;
      const files: Array<ResultFileView> = [];
      for (const f of rows) {
        // One read of its volume decides both its state and its drive.
        const at = yield* host.at(f.volume, f.path, 0, false);
        const is = deleted ? "deleted" : stateAt(at._tag === "mounted", f);
        files.push({
          output: f.output,
          path: at.path,
          volume: f.volume,
          size: f.size,
          hash: f.hash,
          mtime: f.mtime,
          state: is,
          ...(f.arrived === null ? {} : { arrived: JSON.parse(f.arrived) as unknown }),
          ...(f.seen === null ? {} : { seen: f.seen }),
          ...(f.not_found === null ? {} : { notFoundSince: f.not_found }),
          ...(!deleted && at._tag === "offline" && at.drive !== undefined
            ? { drive: at.drive }
            : {}),
          ...(f.relocated === null ? {} : { relocated: f.relocated }),
          ...(f.changed === 1 ? { changed: true as const } : {}),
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
        ...(r.made_from === null ? {} : { from: JSON.parse(r.made_from) as MadeFrom }),
        revision: r.revision,
        loudnessTags: r.loudness_tags === 1,
        loudnessNotTagged: r.loudness_not_tagged === 1,
        subtitlesInside:
          r.inside === null
            ? []
            : (JSON.parse(r.inside) as ReadonlyArray<{ readonly language: string }>).map(
                (s) => s.language,
              ),
        ...(r.container === null ? {} : { container: r.container }),
        ...(r.sort === null ? {} : { sort: r.sort }),
        link: r.link,
        chapters:
          r.chapters === null ? undefined : (JSON.parse(r.chapters) as ResultRecord["chapters"]),
        lyrics: r.lyrics === null ? undefined : (JSON.parse(r.lyrics) as LyricsRecord),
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

  // The members of each task's delivery that this run of the core moved out of
  // the work folder itself, by work file, while their rows stand.  Only these
  // are ever moved back (`takeBack`): a row says that a file is at its name,
  // not whether it was there before, so any other may be the person's own.
  const movedNow = new Map<string, Set<string>>();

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
        movedNow.get(task)?.delete(source);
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

  // The number a file `stem` + `ending` would get in `dir` were it delivered
  // now, 1 while its name is free: a forecast for `plan`, since a delivery
  // that comes first takes the name.  It looks only at the names it would
  // use, never lists the folder: a long listing on a slow drive passes the
  // guard, which marks the drive offline.  So a name that differs only in
  // case on a volume that tells them apart, or an extra's name taken, is
  // missed.  None when the folder gives no answer, or every number tried is
  // taken.  `task`: the one the file is of, for which a name its delivery or
  // its result has is its own.
  const numberFor = (dir: string, stem: string, ending: string, task?: string) =>
    Effect.gen(function* () {
      const v = yield* host.volumeOf(dir);
      const key = clashKey(path.join(v.within));
      const own = new Set(
        task === undefined
          ? []
          : (yield* sql<{ stem: string }>`
              SELECT stem FROM library_making
                WHERE task = ${task} AND stem IS NOT NULL AND stem_volume = ${v.key}
              UNION SELECT stem FROM library_results
                WHERE task = ${task} AND deleted IS NULL AND volume = ${v.key}`).map((r) =>
              clashKey(r.stem),
            ),
      );
      const held = new Set(
        (yield* sql<{ dest: string; task: string }>`
          SELECT dest, task FROM library_making_files WHERE volume = ${v.key}`)
          .filter((r) => r.task !== task && clashKey(path.dirname(r.dest)) === key)
          .map((r) => clashKey(path.basename(r.dest))),
      );
      for (let n = 1; n <= FORECAST_NUMBERS; n++) {
        const s = numbered(stem, n);
        if (own.has(clashKey(path.join(v.within, s)))) return n;
        let free = true;
        for (const name of [`${s}${ending}`, s])
          free &&= !held.has(clashKey(name)) && !(yield* disk.exists(path.join(dir, name)));
        if (free) return n;
      }
      return undefined;
    }).pipe(Effect.catch(() => Effect.succeed(undefined)));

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

  // The results whose files a removal is taking, and those it took some of
  // and had to leave the rest: no search gives one a file in place of what
  // went to the trash, a copy the user keeps say, which removing it again
  // would then take too.  One left so stays here until it is removed or the
  // user asks to find its files, and only while the core runs: after a
  // restart a search may give it such a copy.
  const goingAway = new Set<string>();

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

  // Puts a finished file on its drive, before any link or rename makes it the
  // library's, and answers what came of it: `lost` where the drive lost some of
  // it, so that it goes and is made again as one gone, and `unsure` where
  // another program holds it all along, as Windows lets one.  Asked though the
  // step that made the file flushed it, since one may have held it then.
  const putOnDrive = (file: string): Effect.Effect<"whole" | "lost" | "unsure", unknown> =>
    disk.syncOnceLetGo(file).pipe(
      Effect.map((flushed) => (flushed === "refused" ? "unsure" : "whole")),
      Effect.catchIf(
        (e) => e instanceof LostBytes,
        (e) =>
          Effect.as(Effect.logWarning("a drive lost some of a finished file", e), "lost" as const),
      ),
    );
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
        // As FAT leaves a file renamed right before its drive went.
        const emptied = (x: FileStat | undefined) => x?.size === 0 && r.size > 0;
        const holds =
          st !== undefined &&
          (r.moved === 1
            ? !emptied(st)
            : st.size === r.size && (yield* disk.hash(r.dest)) === r.hash);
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
        // Emptied, where it was moved or back at its work file (`takeBack`),
        // it goes, to be made again: judged while the row still says so.
        if (r.moved === 1 && emptied(st)) yield* disk.removeIfEmpty(r.dest);
        if (r.was === null && emptied(yield* disk.stat(f.at))) yield* disk.remove(f.at);
        // The name now holds something else: the reservation goes.
        yield* unreserve(task, f, r.was);
        if (r.was !== null) return { at: r.was, placed: true, hash: r.hash, size: r.size } as const;
      }
      const s = yield* disk.stat(f.at);
      if (s === undefined) return undefined;
      if ((yield* putOnDrive(f.at)) === "lost") {
        yield* disk.remove(f.at);
        return undefined;
      }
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
        const found = new Set<Member>();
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
            if (!g.placed && dest !== g.at && (yield* holdsUnrecorded(dest, g))) found.add(g);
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
              if (found.has(g))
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
        for (const g of found) {
          movedNow.get(task)?.delete(g.f.within);
          yield* disk.remove(g.at);
          g.at = destOf(stem, g.f);
          g.placed = true;
        }
        return true;
      }),
    );
  // Whether a path on a volume lies in a folder of the person's own.
  const inOwnFolders = Effect.map(
    sql<{ volume: string; path: string }>`SELECT volume, path FROM library_folders`,
    (own) => {
      const folders = own.map((o) => ({ volume: o.volume, path: clashKey(o.path) }));
      return (volume: string, within: string) =>
        folders.some(
          (o) => o.volume === volume && (o.path === "" || isWithin(clashKey(within), o.path)),
        );
    },
  );
  // Whether a place is a torrent's.  Nothing there is ever a result's, not even by a
  // person's pick: removing that result would trash what is being shared, from where
  // it lies.
  const inTorrents = Effect.gen(function* () {
    const tops = new Set<string>();
    const folders = new Map<string, { readonly key: string; readonly within: string }>();
    for (const top of yield* torrents) {
      const dir = path.dirname(top);
      const at = folders.get(dir) ?? (yield* host.volumeOf(dir));
      folders.set(dir, at);
      tops.add(`${at.key}\0${clashKey(path.join(at.within, path.basename(top)))}`);
    }
    return (volume: string, within: string) => {
      if (tops.size === 0) return false;
      for (let p = clashKey(within); ; p = path.dirname(p)) {
        if (tops.has(`${volume}\0${p}`)) return true;
        if (path.dirname(p) === p) return false;
      }
    };
  });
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
          WHERE volume = ${v.key} AND path = ${rel} COLLATE NOCASE`).length > 0 ||
        (yield* spelledAt(v.key, [{ within: rel, at: dest }]))(rel).length > 1
      )
        return false;
      // Nor is it in a folder of the person's own, where it may be theirs.
      if ((yield* inOwnFolders)(v.key, rel) || (yield* inTorrents)(v.key, rel)) return false;
      // Nor one that may be of this file by a way round no check could put
      // right (`putRight`).
      const name = path.sep + path.basename(dest);
      const named = yield* sql<{ stem: string; path: string }>`
        SELECT r.stem, f.path FROM library_files f JOIN library_results r ON r.id = f.result
        WHERE f.volume = ${v.key} AND substr(f.path, ${-[...name].length}) = ${name}
          AND f.relocated IS NULL AND r.deleted IS NULL`;
      if (named.some((r) => tailsIn(r.stem, r.path).includes(rel))) return false;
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
      // Before anything here can fail; one moved on from another name keeps
      // what it was.
      if (r.was === null) movedNow.set(task, (movedNow.get(task) ?? new Set()).add(g.f.within));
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

  // The tasks whose drive failed as their files' names were put on it.
  const unsureNames = new Set<string>();
  // Moves the members it placed back to their work files, to be named anew:
  // the drive may have lost the names they have, though a later flush of them
  // succeeds (`syncNames`).  Any it can't tell it moved stays (`movedNow`).
  const takeBack = (task: string, group: ReadonlyArray<Member>) =>
    Effect.gen(function* () {
      const back = group.filter((g) => g.placed && movedNow.get(task)?.has(g.f.within));
      // All of them first: once one can't go back, or a crash comes, each name
      // is trusted only as far as its file's hash says (`settleMove`).
      const sources = JSON.stringify(back.map((g) => g.f.within));
      yield* sql`UPDATE library_making_files SET moved = 0, placeholder = 0
        WHERE task = ${task} AND source IN (SELECT value FROM json_each(${sources}))`;
      for (const g of back) {
        yield* disk.rename(g.at, g.f.at);
        // Whatever is at that name from here on isn't the file it moved.
        movedNow.get(task)?.delete(g.f.within);
        yield* disk.syncRenamed(g.f.at);
        yield* sql`DELETE FROM library_making_files
          WHERE task = ${task} AND source = ${g.f.within}`;
        g.at = g.f.at;
        g.placed = false;
      }
      unsureNames.delete(task);
    });

  // The work files whose move back `takeBack` couldn't put on the drive,
  // which are removed: once the task gives up, no row is left to tell a whole
  // one from one the drive left empty.  All of them where the rows can't be read.
  const unsureWork = (task: string, files: ReadonlyArray<WorkFile>) =>
    Effect.gen(function* () {
      const rows = yield* sql<{ source: string }>`
        SELECT source FROM library_making_files WHERE task = ${task} AND moved = 0`;
      const unsure = files.filter((f) => rows.some((r) => r.source === f.within));
      for (const f of unsure) yield* Effect.ignore(disk.remove(f.at));
      return unsure.map((f) => f.at);
    }).pipe(Effect.orElseSucceed(() => files.map((f) => f.at)));

  // The moves a task that gave up left behind: a file that reached its
  // name stays, as delivered files do, and only our own empty placeholder
  // is taken back; the journal rows go, but a replace's still journaled,
  // which it settles once its volume is back.
  const settle = (task: string) =>
    Effect.gen(function* () {
      // A delivery Library has taken on settles its own moves.
      if ((yield* sql`SELECT 1 FROM library_delivering WHERE task = ${task}`).length > 0) return;
      movedNow.delete(task);
      unsureNames.delete(task);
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

  // Whether a making record gives the item one of `kind`, and of `parts` where
  // given; a part copy's doesn't.
  const beingMade = (
    item: { readonly site: string; readonly id: string },
    kind: string,
    parts: ReadonlyArray<string> | undefined,
  ) =>
    Effect.gen(function* () {
      const making = yield* sql<{ task: string; kind: string }>`
        SELECT task, kind FROM library_making
        WHERE item_site = ${item.site} AND item_id = ${item.id} AND kind IN ${sql.in(kindsAs(kind))}
          AND part_copy = 0`;
      for (const m of making)
        if (makes(kind, parts, m.kind, yield* makingParts(m.task))) return true;
      return false;
    });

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
    {
      readonly state: ResultState;
      readonly gone: boolean;
      readonly had?: ResultState;
      readonly by?: HadBy;
    },
    unknown
  > =>
    Effect.gen(function* () {
      const h = yield* hadOf(item, kind, parts, duplicates, codec);
      const states = h.found.map((f) => f.state);
      if (yield* beingMade(item, kind, parts)) states.push("being_made");
      const gone = yield* sql<{ gone: number | null }>`
        SELECT gone FROM library_items WHERE site = ${item.site} AND id = ${item.id}`;
      const { had } = h;
      const main =
        had?.state !== "present" ? undefined : had._tag === "result" ? had.r.media[0] : had.file;
      return {
        state: best(states),
        gone: gone[0]?.gone != null,
        ...(had === undefined ? {} : { had: had.state }),
        ...(main === undefined
          ? {}
          : {
              by: {
                ...(had!._tag === "result"
                  ? { result: had!.r.id }
                  : {
                      inFolder: {
                        folder: had!.file.folder,
                        file: { _tag: "found_file" as const, id: had!.file.id },
                      },
                    }),
                volume: main.volume,
                path: main.path,
                opens: had!._tag === "in_folder" || mayOpen(had!.r.sort),
              },
            }),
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

  const besides = makeBesideFiles(sql);
  // The person's own files of `items`, in a folder of theirs or opened by
  // themselves, each with where it is and its state, as it was last looked at,
  // but for its drive.
  const foundOfItems = (items: ReadonlyArray<ItemKey>) =>
    Effect.gen(function* () {
      const rows = yield* sql<{
        site: string;
        item: string;
        id: string;
        folder: string | null;
        opened: number | null;
        kind: "video" | "audio";
        volume: string;
        path: string;
        size: number;
        not_found: number | null;
        holds: string | null;
        beside: string;
        inspect: "due" | "done" | "failed";
      }>`SELECT f.item_site AS site, f.item_id AS item, f.id, f.folder, f.opened, f.kind, f.volume,
          f.path, f.size, f.not_found, f.holds, f.beside, f.inspect
        FROM json_each(${JSON.stringify(items)}) k CROSS JOIN library_readable_files f
          ON f.item_site = k.value ->> 'site' AND f.item_id = k.value ->> 'id'
        ORDER BY f.since DESC, f.path`;
      const volumes = new Map<string, Effect.Success<ReturnType<typeof host.at>>>();
      const out = [];
      for (const r of rows) {
        const top = volumes.get(r.volume) ?? (yield* host.at(r.volume, "", 0, false));
        volumes.set(r.volume, top);
        const state: ResultState =
          top._tag === "offline" ? "offline" : r.not_found !== null ? "not_found" : "present";
        out.push({
          item: { site: r.site, id: r.item },
          id: r.id,
          folder: r.folder ?? undefined,
          opened: r.opened ?? undefined,
          kind: r.kind,
          path: path.join(top.path, lastPath(r.path)),
          size: r.size,
          state,
          holds: jsonOr<Holds>(r.holds, { arrived: {} }),
          beside: jsonOr<ReadonlyArray<SubtitleFile>>(r.beside, []),
          readable: r.inspect !== "failed",
        });
      }
      return out;
    });

  // `state` of each kind each of `items` has results of, by `itemKeyOf`, in
  // two reads whatever their number: a filter by state asks it of every item
  // the library has.
  const statesOfItems = (items: ReadonlyArray<ItemKey>) =>
    Effect.gen(function* () {
      const asked = sql`(SELECT value ->> '$[0]' AS site, value ->> '$[1]' AS id
        FROM json_each(${JSON.stringify(items.map((i) => [i.site, i.id]))}))`;
      interface Of extends ItemKey {
        readonly kind: string;
      }
      const results = new Map<
        string,
        {
          readonly of: Of;
          readonly deleted: boolean;
          readonly parts: number;
          readonly media: Array<{ part: string; volume: string; not_found: number | null }>;
        }
      >();
      // CROSS JOIN: from the items asked for, each by its index.
      for (const r of yield* sql<
        Of & {
          readonly result: string;
          readonly deleted: number | null;
          readonly parts: number;
          readonly part: string | null;
          readonly volume: string;
          readonly not_found: number | null;
        }
      >`SELECT a.site, a.id, r.kind, r.id AS result, r.deleted,
          (SELECT count(*) FROM library_result_parts p WHERE p.result = r.id) AS parts,
          f.part, f.volume, f.not_found
        FROM ${asked} a
        CROSS JOIN library_results r
          ON r.item_site = a.site AND r.item_id = a.id AND r.part_copy = 0
        LEFT JOIN library_files f ON f.result = r.id AND f.output = 'media'`) {
        const one = results.get(r.result) ?? {
          of: { site: r.site, id: r.id, kind: r.kind },
          deleted: r.deleted !== null,
          parts: r.parts,
          media: [],
        };
        results.set(r.result, one);
        if (r.part !== null)
          one.media.push({ part: r.part, volume: r.volume, not_found: r.not_found });
      }
      const of = new Map<string, Map<string, Array<ResultState>>>();
      // `first`: as a kind of the item's own, else only beside one it has.
      const add = (item: ItemKey, kind: string, s: ResultState, first: boolean) => {
        const key = itemKeyOf(item);
        const kinds = of.get(key) ?? new Map<string, Array<ResultState>>();
        const states = kinds.get(kind);
        if (states !== undefined) states.push(s);
        else if (first) of.set(key, kinds.set(kind, [s]));
      };
      const judged: Array<readonly [Of, number, ResultState]> = [];
      for (const r of results.values()) {
        const s = yield* stateOf({ deleted: r.deleted, media: decidingOf(r.media) });
        judged.push([r.of, r.parts, s]);
        add(r.of, r.of.kind, s, true);
      }
      // A result, or one being made, counts for its kind and the other it may
      // be recorded as, where the item has results of that kind.
      const alike = (item: Of, parts: number, s: ResultState) => {
        const other = alsoKept[item.kind];
        if (other !== undefined && isOfKind(other, item.kind, parts)) add(item, other, s, false);
      };
      for (const [item, parts, s] of judged) alike(item, parts, s);
      for (const m of yield* sql<Of & { readonly parts: number }>`
        SELECT a.site, a.id, m.kind,
          (SELECT count(*) FROM library_making_parts p WHERE p.task = m.task) AS parts
        FROM ${asked} a
        CROSS JOIN library_making m
          ON m.item_site = a.site AND m.item_id = a.id AND m.part_copy = 0`) {
        add(m, m.kind, "being_made", false);
        alike(m, m.parts, "being_made");
      }
      return new Map(
        [...of].map(([key, kinds]) => [key, [...kinds.values()].map(best)] as const),
      ) as ReadonlyMap<string, ReadonlyArray<ResultState>>;
    });

  const judgeEntry = (
    item: { readonly site: string; readonly id: string },
    kind: string,
    duplicates: Duplicates | undefined,
    parts?: ReadonlyArray<string>,
    codec?: string,
  ): Effect.Effect<
    { readonly state: ResultState; readonly had: boolean; readonly by?: HadBy },
    unknown
  > =>
    Effect.gen(function* () {
      const kinds = kind === "as_served" ? (yield* kindsOf(item)).map((k) => k.kind) : [kind];
      const perKind = yield* Effect.forEach(kinds, (k) =>
        judgeOf(item, k, parts, duplicates ?? SHIPPED_DUPLICATES, codec),
      );
      const had = perKind.filter((j) => j.had !== undefined);
      const top = best(had.map((j) => j.had!));
      const by = had.find((j) => j.had === top)?.by;
      return {
        state: best(perKind.map((j) => j.state)),
        had: had.length > 0,
        ...(by === undefined ? {} : { by }),
      };
    });
  // What makes `judgeEntry` say an item is had under "as served" and Arroxy's
  // shipped duplicates choice, one whose files are there before one on a
  // drive that is away, the newest of those, a result before a file in the
  // person's own folders, with its item's title when it has one.
  const hadResultOf = (item: Lasting) =>
    Effect.gen(function* () {
      const each = yield* Effect.forEach(yield* kindsOf(item), ({ kind }) =>
        hadOf(item, kind, undefined, SHIPPED_DUPLICATES, undefined, undefined, item.length),
      );
      const had = each.flatMap((h) => (h.had === undefined ? [] : [h.had]));
      const top = best(had.map((h) => h.state));
      const tops = had.filter((h) => h.state === top);
      const ids = tops.flatMap((h) => (h._tag === "result" ? [h.r.id] : []));
      const [one] = yield* sql<{ id: string }>`
        SELECT id FROM library_results WHERE id IN (SELECT value FROM json_each(${JSON.stringify(ids)}))
        ORDER BY made DESC LIMIT 1`;
      const own = tops.find((h) => h._tag === "in_folder")?.file;
      if (one === undefined && own === undefined) return undefined;
      const [i] = yield* sql<{ title: string | null }>`
        SELECT catalog ->> '$.title' AS title FROM library_items
        WHERE site = ${item.site} AND id = ${item.id}`;
      return {
        ...(i?.title == null ? {} : { title: i.title }),
        ...(one !== undefined
          ? { result: one.id }
          : {
              inFolder: {
                folder: own!.folder,
                file: { _tag: "found_file", id: own!.id },
                path: path.join((yield* host.at(own!.volume, "", 0, false)).path, own!.path),
              },
            }),
      } satisfies Had;
    });
  // Every kind the library has a result of, or is making, of the item, part
  // copies left out, or the person has in a folder of their own.
  const kindsOf = (item: { readonly site: string; readonly id: string }) =>
    sql<{ kind: string }>`
      SELECT kind FROM library_results WHERE item_site = ${item.site} AND item_id = ${item.id} AND part_copy = 0
      UNION SELECT kind FROM library_making
        WHERE item_site = ${item.site} AND item_id = ${item.id} AND part_copy = 0
      UNION SELECT kind FROM library_found_files
        WHERE item_site = ${item.site} AND item_id = ${item.id}`;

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
      // One a crash left at its name counts only while it holds what was made.
      if (s0.placed)
        return (yield* disk.hash(s0.at)) === j.new_hash
          ? ({ _tag: "placed", dest: s0.at } as const)
          : ({ _tag: "lost" } as const);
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

  // The results whose replace met a drive that failed as it was given the
  // remade file's name.
  const unnamed = new Set<string>();
  // Carries a journaled replace through from wherever it stopped
  // (`replace`), never failing: while the new file isn't at its place, the
  // delivered file must still hold the hash Library recorded and its result
  // not be deleted, or the replace is refused; then the new file goes in its
  // place, renamed over the old one, or put beside it with the old one sent
  // to the trash, which, refusing, leaves it there as `kept`, as does a drive
  // that fails as the new file gets its name; then the
  // records follow.  A refused or failed replace drops the journal and the
  // remade file, leaving the delivered file as it was; one whose volume
  // isn't mounted is left for when it is.  A revoked one goes no further
  // than a crash had taken it.  `keeps`: whether a remade file, at this
  // journal's source, belongs to a newer replace, which may sit where this
  // one's did, and is never removed.  `fresh`: the journal was written just now,
  // so the remade file still holds what it says; after a crash or a power cut it
  // may not, and is looked at first.  The old file goes only once the drive has
  // the new one: where another program keeps Arroxy from asking, it is `kept`.
  const carry = (
    j: Journal,
    keeps: Keeps | undefined,
    fresh: boolean,
  ): Effect.Effect<Finished, unknown> =>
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
      // Where the old file waits while the remade one takes its name.
      let aside: string | undefined;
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
          unnamed.delete(result);
          return r as Finished;
        });
      const run = Effect.gen(function* () {
        aside = j.aside === null ? undefined : path.join(mount, j.aside);
        let mtime: number | undefined;
        // The remade file, undefined once it left its work folder.  Before the
        // old file is checked, as a flush can take minutes in which a person
        // may change that one.
        const remade =
          j.revoked === 1 || !(yield* disk.exists(source))
            ? undefined
            : !fresh && (yield* disk.hash(source)) !== j.new_hash
              ? "lost"
              : yield* putOnDrive(source);
        // The old file as it is checked, so that one changed since never goes.
        const checked = yield* disk.stat(old);
        // Cut short while the old file was aside and its name free: it goes
        // back when the replace was revoked or the remade file is gone or not
        // whole, else the remade file takes the name.
        if (aside !== undefined && !(yield* disk.exists(old)) && (yield* disk.exists(aside))) {
          if (remade === undefined || remade === "lost") {
            yield* disk.rename(aside, old);
            yield* disk.syncRenamed(old);
            return yield* drop(
              j.revoked === 1 ? ({ _tag: "revoked" } as const) : ({ _tag: "lost" } as const),
            );
          }
          mtime = (yield* disk.stat(source))?.mtime;
          yield* disk.rename(source, old);
          inPlace = true;
        }
        const atDest = yield* hashIf(dest, dest === old ? undefined : j.size);
        // A move keeps a file's time, so it is read before the move: a
        // volume gone right after it can't fail the records of a file
        // already in place.
        if (atDest !== j.new_hash) {
          if (j.revoked === 1) return yield* drop({ _tag: "revoked" } as const);
          const r = (yield* sql<{ deleted: number | null }>`
            SELECT deleted FROM library_results WHERE id = ${result}`)[0];
          if (r === undefined || r.deleted !== null)
            return yield* drop({ _tag: "refused", why: "deleted" } as const);
          const was = dest === old ? atDest : yield* hashIf(old);
          if (was === undefined) return yield* drop({ _tag: "refused", why: "not_found" } as const);
          if (was !== j.old_hash) return yield* drop({ _tag: "refused", why: "changed" } as const);
          if (remade === "lost") return yield* drop({ _tag: "lost" } as const);
          yield* texts.leaving({ _tag: "result", id: result }, false);
          if (j.dest === j.old) {
            const st = yield* disk.stat(source);
            if (st === undefined) return yield* drop({ _tag: "lost" } as const);
            mtime = st.mtime;
            // The new file takes the old one's name, so the old one moves
            // aside under a free name first, journaled, and goes to the
            // trash once the new one is in place.  Taken under the folder's
            // lock, so no delivery reserves the name meanwhile.
            const dir = path.dirname(old);
            const base = path.join(dir, path.basename(old, path.extname(old)));
            aside = yield* inDir(dir)(
              Effect.gen(function* () {
                const taken = yield* takenIn(dir);
                let n = 2;
                while (
                  taken.has(clashKey(path.basename(`${numbered(base, n)}${path.extname(old)}`)))
                )
                  n++;
                const to = `${numbered(base, n)}${path.extname(old)}`;
                yield* sql`UPDATE library_replacing SET aside = ${path.relative(mount, to)}
                  WHERE result = ${result}`;
                yield* disk.rename(old, to);
                return to;
              }),
            );
            // On the drive before the new file takes its name, or a drive
            // pulled out between them has neither.
            yield* disk.syncRenamed(aside);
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
        // On the drive before the old file goes, which stays for good where
        // the drive didn't take the new one's name: a later flush of it says
        // nothing of what this one lost.
        const named = yield* Effect.result(disk.syncNames([dest]));
        if (named._tag === "Failure") {
          unnamed.add(result);
          if (isOffline(named.failure)) return yield* Effect.fail(named.failure);
        }
        const rel = path.relative(mount, dest);
        // Its identity is left to the next check: the time comes from the
        // made file, never its place, which a drive leaving may have taken.
        const at = mtime ?? (yield* placedOf(dest)).mtime;
        const seen = yield* now;
        const places = (yield* spelledAt(j.volume, [{ within: rel, at: dest }]))(rel);
        const lists = yield* sql.withTransaction(
          Effect.gen(function* () {
            const was = (yield* sql<{ made_from: string | null; arrived: string | null }>`
              SELECT r.made_from, f.arrived FROM library_results r
              LEFT JOIN library_files f
                ON f.result = r.id AND f.output = 'media' AND f.path = ${j.old}
              WHERE r.id = ${result}`)[0];
            // A stream encoded again comes out in another codec: a remake
            // encodes one only where its own doesn't do.
            const encoded = [codecOf, soundCodecOf].some((of) => {
              const [before, after] = [of(was?.arrived ?? null), of(j.arrived)];
              return before !== undefined && after !== undefined && before !== after;
            });
            const madeFrom = remadeFrom(
              was?.made_from ?? null,
              JSON.parse(j.record) as ResultRecord,
              encoded,
            );
            yield* sql`
              UPDATE library_files SET path = ${rel}, size = ${j.size}, hash = ${j.new_hash},
                mtime = ${at}, arrived = coalesce(${j.arrived}, arrived),
                seen = ${seen}, not_found = NULL, file_id = NULL
              WHERE result = ${result} AND output = 'media' AND path = ${j.old}`;
            yield* takePlace(result, j.volume, places, seen);
            yield* sql`UPDATE library_results SET record = ${j.record}, made_from = ${madeFrom},
                revision = revision + 1
              WHERE id = ${result}`;
            yield* changed({ type: "result", key: result });
            yield* sql`DELETE FROM library_making_files WHERE task = ${j.task} AND source = ${src.within}`;
            return rel === j.old ? [] : yield* markPlaylistsOf(result);
          }),
        );
        yield* searchDisplaced;
        yield* writeDue(lists);
        // The records follow the remade file first, so a drive going now can't
        // leave them on the old one; then the old file goes to the trash; one
        // the trash refuses, or takes none like it, one changed since it was
        // checked, or one whose new file may not be on the drive yet, stays
        // beside the new one: Library never deletes a file of the user's for good.
        const old2 = aside ?? (dest !== old ? old : undefined);
        if (old2 !== undefined && (yield* disk.exists(old2))) {
          const onDrive =
            !unnamed.has(result) && (remade === "whole" || (yield* putOnDrive(dest)) === "whole");
          // After that flush, which can take minutes too.
          const still = yield* disk.stat(old2);
          const edited =
            atDest !== j.new_hash &&
            (still?.size !== checked?.size || still?.mtime !== checked?.mtime);
          const trashed =
            !onDrive || edited
              ? Exit.succeed("no_trash" as const)
              : yield* Effect.exit(host.trash(old2));
          if (
            (trashed._tag === "Failure" || trashed.value === "no_trash") &&
            (yield* disk.exists(old2))
          )
            kept = old2;
        }
        yield* sql`DELETE FROM library_replacing WHERE result = ${result}`;
        unnamed.delete(result);
        return { _tag: "replaced", path: dest, ...(kept === undefined ? {} : { kept }) } as const;
      });
      return yield* run.pipe(
        // A volume that stopped answering may still do what it was asked:
        // the journal stays, for when it answers.
        Effect.catchCause((c) =>
          Cause.hasInterrupts(c)
            ? Effect.interrupt
            : inPlace
              ? Effect.as(Effect.logWarning(`replace of ${result} left for the next start`, c), {
                  _tag: "replaced",
                  path: dest,
                  ...(kept === undefined ? {} : { kept }),
                } as const)
              : isOffline(Cause.squash(c))
                ? Effect.succeed(offline)
                : // The old file lying aside, its name free, goes back first.
                  Effect.gen(function* () {
                    if (
                      aside !== undefined &&
                      !(yield* Effect.orElseSucceed(disk.exists(old), () => true)) &&
                      (yield* Effect.orElseSucceed(disk.exists(aside), () => false))
                    )
                      yield* Effect.ignore(
                        Effect.andThen(disk.rename(aside, old), disk.syncRenamed(old)),
                      );
                    return yield* drop(failedBy(c));
                  }),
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
  const finishJournal = (
    result: string,
    keeps?: Keeps,
    fresh = false,
  ): Effect.Effect<Finished | undefined> =>
    Effect.gen(function* () {
      const j = (yield* sql<Journal>`
        SELECT result, task, volume, source, dest, old, old_hash, new_hash, size, arrived, record,
          revoked, aside
        FROM library_replacing WHERE result = ${result}`)[0];
      if (j === undefined) return undefined;
      const ended = yield* givingUp(carry(j, keeps, fresh));
      if ((yield* sql`SELECT 1 FROM library_replacing WHERE result = ${result}`).length === 0)
        yield* wake(replacingKey(result));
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
      // The record of one that ended goes first, where it couldn't before.
      if (undropped.has(task)) yield* sql`DELETE FROM library_delivering WHERE task = ${task}`;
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
        for (const r of revoked) {
          yield* finishReplace(r.result);
          yield* wake(replacingKey(r.result));
        }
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
  // of that kind for one of its entries, or a new path for one's file.  The
  // result marks it in the transaction that records either
  // (`markPlaylists`), and its delivery waits for its own lists' rewrite
  // (`writeDue`), one begun since the mark, which writes every mark
  // that piled up for the list, under a lock of the list's own; a mark a
  // crash, an offline drive or a refused write left is written at the next
  // start or the list's next result.  It lists each entry's file of that
  // kind in entry-number order wherever it is, a duplicate's included, and
  // is delivered like a list's own files; a list's second kind's playlist
  // takes its kind in its name.  Why: clearing the history or a later check
  // never shrinks a playlist, and a channel's video and audio-only
  // subscriptions never rewrite each other's.

  const entryChanged = (id: string) => changed({ type: "entry", key: id });
  const nextRecordedIn = (list: ItemKey) =>
    Effect.map(
      sql<{ n: number }>`SELECT COALESCE(MAX(recorded), 0) + 1 AS n FROM library_entries
        WHERE list_site = ${list.site} AND list_id = ${list.id}`,
      (r) => r[0]!.n,
    );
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

  // The item's files of `kind` in the person's own folders that count as had
  // (`heldWhole`), newest first.
  interface InPlace {
    readonly id: string;
    readonly folder: string;
    readonly volume: string;
    readonly path: string;
    readonly not_found: number | null;
  }
  const inPlaceOf = (
    item: { readonly site: string; readonly id: string },
    kind: string,
    length: number | undefined,
  ) =>
    sql<InPlace>`SELECT id, folder, volume, path, not_found FROM library_found_files f
      WHERE item_site = ${item.site} AND item_id = ${item.id} AND kind = ${kind}
        AND ${sql.literal(heldWhole("f", length))}
      ORDER BY since DESC, path`;

  // The rules that read the drives (a result's state, what a duplicates
  // choice counts as had, where a name fits), over the `looks` they ask,
  // which `begin` answers from a record in its transaction.
  const onDrives = (looks: Looks) => {
    // Where a recorded file is, as its last check found it (`check`):
    // offline while its volume isn't mounted, read live from the mount
    // table; not found when the check last missed it where Library recorded
    // it on a mounted volume (the header, "Arroxy never touches a result's
    // file"); else present, a file never checked included.
    const fileState = (f: {
      readonly volume: string;
      readonly not_found: number | null;
    }): Effect.Effect<"present" | "offline" | "not_found"> =>
      Effect.map(looks.mountOf(f.volume), (mount) => stateAt(mount !== undefined, f));

    // A result's state from its main output's files alone: a missing extra
    // is one the result lacks, never a reason to make its media again.
    const stateOf = (r: {
      readonly deleted: boolean;
      readonly media: ReadonlyArray<Pick<Found["media"][number], "volume" | "not_found">>;
    }): Effect.Effect<RecordedState> =>
      r.deleted
        ? Effect.succeed("deleted")
        : Effect.map(Effect.forEach(r.media, fileState), (states) => stateFrom(false, states));

    // The one rule for what a duplicates choice counts as had
    // (ARCHITECTURE.md, Library, "Duplicates is a choice"): the item's result
    // of the kind that holds `parts` (`holdsParts`; any when absent), its
    // picture in `codec` when Convert makes one, part copies left out, in a
    // state the choice skips: present or offline, or, for "ever had", not
    // found and deleted too; the best such result first.  Never one for
    // "again".  `begin` and completeness both ask it.  A link's one file is
    // had whichever of `alsoKept`'s kinds it was recorded as.  `counts`:
    // which results count at all, for an action's copy (`sameCopyAs`), which
    // compares what converted it, so a copy whose codec wasn't read counts;
    // a copy of one region's sound is never one that holds another's too.
    //
    // With no such result, the person's own files in their folders count by
    // the same states, by their kind alone as `holdsParts` takes a result that
    // doesn't say its parts, where they hold enough of the item (`heldWhole`,
    // its `length`), but never for an action's copy.
    const hadOf = (
      item: { readonly site: string; readonly id: string },
      kind: string,
      parts: ReadonlyArray<string> | undefined,
      duplicates: Duplicates,
      codec?: string,
      counts?: (r: Found) => Effect.Effect<boolean, unknown>,
      length?: number,
    ) =>
      Effect.gen(function* () {
        const found: Array<
          | { readonly _tag: "result"; readonly r: Found; readonly state: ResultState }
          | { readonly _tag: "in_folder"; readonly file: InPlace; readonly state: ResultState }
        > = [];
        for (const r of yield* resultsOf(item.site, item.id, kind))
          if (
            (parts === undefined ||
              (holdsParts(kind, r.parts, parts) &&
                (counts === undefined || r.parts.length <= parts.length))) &&
            (codec === undefined ||
              r.codec === codec ||
              (counts !== undefined && r.codec === undefined) ||
              r.parts.length === 0) &&
            (counts === undefined || (yield* counts(r)))
          )
            found.push({ _tag: "result", r, state: yield* stateOf(r) });
        const other = alsoKept[kind];
        if (other !== undefined && (parts?.length ?? 1) === 1)
          for (const r of yield* resultsOf(item.site, item.id, other))
            if (
              isOfKind(kind, other, r.parts.length) &&
              (counts === undefined || (yield* counts(r)))
            )
              found.push({ _tag: "result", r, state: yield* stateOf(r) });
        const skips = skippedBy(duplicates);
        const had = () => {
          const top = best(found.map((f) => f.state).filter((s) => skips.includes(s)));
          return found.find((f) => f.state === top);
        };
        const result = had();
        if (result !== undefined || counts !== undefined) return { had: result, found };
        for (const file of yield* inPlaceOf(item, kind, length))
          found.push({ _tag: "in_folder", file, state: yield* fileState(file) });
        return { had: had(), found };
      });

    // The file a task's own epochs of `own` made that holds what it asks for
    // now, with its state, present or offline; none, so it makes one.
    const ownOf = (m: OwnAsk, own: (epoch: number | null) => boolean) =>
      Effect.gen(function* () {
        for (const r of yield* resultsOf(m.item.site, m.item.id, m.kind, true))
          if (r.task === m.task && own(r.epoch) && coversParts(r.parts, m.parts)) {
            const state = yield* stateOf(r);
            if (state === "present" || state === "offline") return { r, state };
          }
        return undefined;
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
          // A list whose folder would be one no download goes to has none: its
          // files go to the folder chosen.
          if (dir !== where && (yield* looks.barred(dir)) !== undefined) {
            dir = where;
            shown = [];
            place = undefined;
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
      ownOf,
      fitUnder,
      placeOf,
    };
  };
  const { fileState, stateOf, hadOf, ownOf, fitUnder, placeOf } = onDrives(host);

  // **A place two results record is one result's alone** (`ownerAt`;
  // ARCHITECTURE.md, Library, "Library stores each recorded file's last
  // check").  The other's file was deleted or moved outside Arroxy and left
  // its name, and its row has lost the place: not found, with no file ID
  // though it was seen once.  Such a row keeps no other file from its place,
  // and holds it again once its own file is back.  Nothing else stores that,
  // but 1.0 did for a remade file gone before its first check, which so
  // comes back unless it was edited meanwhile.
  type Placing = {
    readonly not_found: number | null;
    readonly seen: number | null;
    readonly file_id: string | null;
  };
  const lostPlace = (r: Placing) => r.not_found !== null && r.seen !== null && r.file_id === null;
  const keepsPlace = sql.literal(
    "NOT (f.not_found IS NOT NULL AND f.seen IS NOT NULL AND f.file_id IS NULL)",
  );
  interface AtPlace extends Placing {
    readonly size: number;
    readonly mtime: number;
    readonly hash: string;
    readonly made: number;
    readonly row: number; // its result's, in the order they were recorded
  }
  // Whose the file `st` at `file` is, of the rows that record the place: the
  // one's with its size and time, else the one's with its contents, as a
  // copy or a file put back from the trash has a new time, else, as an
  // edited file is neither's, the one's found there last.  An old download
  // whose hash nobody read is known by its size alone, so a file any other
  // result is known to hold is never taken for it.  Among equals a row that
  // has the place comes before one that lost it, then the result recorded
  // last.  Undefined when it is none's; `unread` when its contents can't be
  // read.
  const ownerAt = <R extends AtPlace>(
    rows: ReadonlyArray<R>,
    volume: string,
    file: string,
    st: FileStat,
  ): Effect.Effect<R | "unread" | undefined, unknown> =>
    Effect.gen(function* () {
      const has = (r: R) => (lostPlace(r) ? 0 : r.not_found !== null ? 1 : 2);
      const byRight = rows.toSorted((a, b) => has(b) - has(a) || b.made - a.made || b.row - a.row);
      const recorded = byRight.find((r) => r.size === st.size && r.mtime === st.mtime);
      if (recorded !== undefined) return recorded;
      const alike = byRight.filter((r) => r.size === st.size);
      if (alike.length > 0) {
        const { size, mtime } = st;
        const ino = inoOf(st.id);
        const hash = yield* hasher().hashOf({ volume, ino, at: file, size, mtime });
        if (hash === undefined) return "unread" as const;
        const same = alike.find((r) => r.hash === hash);
        if (same !== undefined) return same;
        const unhashed = alike.find((r) => r.hash === "");
        if (
          unhashed !== undefined &&
          (yield* sql`SELECT 1 FROM library_files f JOIN library_results r ON r.id = f.result
            WHERE r.deleted IS NULL AND r.rowid <> ${unhashed.row} AND (f.hash = ${hash}
              OR (f.volume = ${volume} AND substr(f.file_id, instr(f.file_id, ':') + 1) = ${ino}))
            LIMIT 1`).length === 0
        )
          return unhashed;
      }
      return byRight.find((r) => !lostPlace(r));
    });
  // A path on the volume mounted at `mount`, a way out of the volume and back
  // into it walked: a core before this one recorded a file behind a link to
  // its drive so, as `../../Volumes/X/One.mp4` for `One.mp4`.
  const outOf = `..${path.sep}`;
  const walked = (mount: string, within: string) =>
    within.startsWith(outOf) ? path.relative(mount, path.join(mount, within)) : within;
  // Where a file recorded by such a way may lie: each end of its recorded
  // path that is in the folder of its result's `stem`, which that core
  // recorded rightly, or on the volume's root any end, the shortest first;
  // none for a path that doesn't look like such a way.  The way went up from
  // that folder by as many folders as the link's path has, then down from the
  // root, so it may lead to nothing, or never leave the volume
  // (`Talks/Volumes/X/Talks/2026/One.mp4`), as on Windows, where it holds a
  // whole path (`.\Talks\D:\Talks\One.mp4`).  One way isn't seen and stays as
  // recorded: from a link on a drive mounted inside a folder that its target
  // lies under too, it lacks the stem's folder.
  const tailsIn = (stem: string, recorded: string): ReadonlyArray<string> => {
    if (recorded.startsWith(stem)) return [];
    const folder = path.dirname(stem);
    if (folder !== ".") {
      const inIt = path.sep + folder + path.sep;
      const ends: Array<string> = [];
      for (let i = recorded.length; i > 0 && (i = recorded.lastIndexOf(inIt, i - 1)) >= 0;)
        ends.push(recorded.slice(i + 1));
      return ends;
    }
    if (!recorded.startsWith(outOf) && !path.isAbsolute(recorded)) return [];
    const names = recorded.split(path.sep);
    const down = names.slice(names.lastIndexOf("..") + 1);
    return down.map((_, i) => down.slice(-1 - i).join(path.sep)).filter((t) => t !== recorded);
  };
  // What two spellings of one place there share.
  const placeKey = (mount: string, within: string) => clashKey(walked(mount, within));
  // Each of `files` on `volume`, by its path there (`within`), with that
  // path's other spellings other results record (`placeKey`), as `song.mp4`
  // for `Song.mp4` or an accent written apart from its letter, where the
  // drive finds the file by both.  Asked before the transaction that records the
  // files, once for them all, since it reads every path recorded on the
  // volume.
  const spelledAt = (
    volume: string,
    files: ReadonlyArray<{ readonly within: string; readonly at: string }>,
  ) =>
    Effect.gen(function* () {
      const out = new Map<string, Array<string>>();
      const byKey = new Map<string, { readonly within: string; readonly at: string }>();
      const mount = yield* host.mountOf(volume);
      for (const f of files) {
        out.set(f.within, [f.within]);
        if (mount !== undefined) byKey.set(placeKey(mount, f.within), f);
      }
      const lengths = [...new Set(files.map((f) => [...f.within].length))];
      // Of one length in every spelling only while each is plain ASCII.
      for (const r of yield* sql<{ path: string }>`SELECT DISTINCT path FROM library_files
        WHERE volume = ${volume}
          AND (length(path) IN (SELECT value FROM json_each(${JSON.stringify(lengths)}))
            OR path GLOB '*[^ -~]*' OR path LIKE ${`${outOf}%`})`) {
        const f = mount === undefined ? undefined : byKey.get(placeKey(mount, r.path));
        if (f === undefined || mount === undefined || out.has(r.path)) continue;
        const other = path.join(mount, r.path);
        const [a, b] = yield* Effect.all([disk.stat(f.at), disk.stat(other)]).pipe(
          Effect.orElseSucceed(() => [undefined, undefined] as const),
        );
        if (a !== undefined && b?.id === a.id && b.size === a.size && b.mtime === a.mtime)
          out.get(f.within)!.push(r.path);
      }
      return (within: string): ReadonlyArray<string> => out.get(within) ?? [within];
    });
  // Files of the contents `hash`; of any, where they were never read.
  const ofContents = (hash: string) => (hash === "" ? sql`1 = 1` : sql`f.hash = ${hash}`);
  // The other results' files of the size and time of `st`, the file at `f`,
  // and of `f`'s contents, that keep its place under another spelling the
  // drive takes for it.  (`+` keeps SQLite on the index by contents.)
  const spelledThere = (
    result: string,
    f: { readonly volume: string; readonly path: string; readonly hash: string },
    mount: string,
    st: FileStat,
  ) =>
    Effect.gen(function* () {
      const out: Array<AtPlace> = [];
      for (const o of yield* sql<AtPlace & { readonly path: string }>`
        SELECT f.path, f.size, f.mtime, f.hash, f.not_found, f.seen, f.file_id, r.made,
          r.rowid AS row
        FROM library_files f JOIN library_results r ON r.id = f.result
        WHERE ${ofContents(f.hash)} AND +f.volume = ${f.volume} AND f.path <> ${f.path}
          AND f.result <> ${result} AND f.size = ${st.size} AND f.mtime = ${st.mtime}
          AND r.deleted IS NULL AND ${keepsPlace}`) {
        if (placeKey(mount, o.path) !== placeKey(mount, f.path)) continue;
        const it = yield* Effect.orElseSucceed(
          disk.stat(path.join(mount, o.path)),
          () => undefined,
        );
        if (it?.id === st.id) out.push(o);
      }
      return out;
    });
  // The other result whose file `st`, now where `result`'s of the same
  // contents, size and time was, is by its ID, its own place holding it no
  // more: the same video downloaded twice, one copy deleted and the other
  // given its name.
  const twinMoved = (
    result: string,
    f: { readonly volume: string; readonly hash: string },
    mount: string,
    st: FileStat,
  ) =>
    Effect.gen(function* () {
      for (const o of yield* sql<{ result: string; path: string }>`
        SELECT f.result, f.path FROM library_files f JOIN library_results r ON r.id = f.result
        WHERE ${ofContents(f.hash)} AND +f.volume = ${f.volume} AND f.result <> ${result}
          AND f.size = ${st.size} AND f.mtime = ${st.mtime} AND r.deleted IS NULL
          AND substr(f.file_id, instr(f.file_id, ':') + 1) = ${inoOf(st.id)}`) {
        const its = yield* Effect.result(disk.stat(path.join(mount, o.path)));
        if (its._tag === "Success" && its.success?.id !== st.id) return o.result;
      }
      return undefined;
    });
  // Every other result's row at one of `places` on `volume`, spellings of the
  // one where `result`'s file now is, loses the place.  In the transaction
  // that records that file; `searchDisplaced` follows it, since a file whose
  // name was taken may lie elsewhere.
  const displaced = new Set<string>();
  const takePlace = (result: string, volume: string, places: ReadonlyArray<string>, when: Micros) =>
    Effect.gen(function* () {
      for (const at of places)
        for (const r of yield* sql<{ result: string; deleted: number | null }>`
          SELECT f.result, r.deleted FROM library_files f JOIN library_results r ON r.id = f.result
          WHERE f.volume = ${volume} AND f.path = ${at} AND f.result <> ${result}
            AND ${keepsPlace}`) {
          yield* sql`UPDATE library_files SET not_found = coalesce(not_found, ${when}),
              seen = coalesce(seen, ${when}), file_id = NULL
            WHERE result = ${r.result} AND volume = ${volume} AND path = ${at}`;
          if (r.deleted !== null) continue;
          yield* changed({ type: "result", key: r.result });
          displaced.add(r.result);
        }
    });
  const searchDisplaced = Effect.sync(() => {
    queueSearch(displaced);
    displaced.clear();
  });

  // The other results whose file `st`, now at `file` and not as `f` was
  // recorded, is, wherever they record theirs, as after a move from another
  // drive to the name a deleted file left: those of its size and time, else
  // of its contents.  One that may have `f`'s own contents, as of a video
  // downloaded twice or, of `f`'s size, one whose hash nobody read, is told
  // by the time alone, and only once its own place is seen to be empty.  A
  // hard link to a file still at its own place is `f`'s.  `unread` when the
  // contents can't be read, which it does only where another result records
  // the size.  None for a small file, since many share contents (`MIN_MATCH`).
  const recordedElsewhere = (
    f: Pick<Missing, "result" | "volume" | "hash" | "size" | "mtime">,
    file: string,
    st: Pick<FileStat, "id" | "size" | "mtime">,
  ) =>
    Effect.gen(function* () {
      const { id, size, mtime } = st;
      const mayBeOwn = neverRead(f) && f.size === size;
      // Recorded while its drive was away, it has no time yet to tell by.
      if (size < MIN_MATCH || (mayBeOwn && f.mtime === 0)) return [];
      type Other = Pick<Missing, "result" | "volume" | "path" | "hash" | "mtime">;
      const alike = yield* sql<Other>`
        SELECT f.result, f.volume, f.path, f.hash, f.mtime FROM library_files f
        JOIN library_results r ON r.id = f.result
        WHERE f.size = ${size} AND f.result <> ${f.result} AND r.deleted IS NULL`;
      const differs = (o: Other) =>
        f.size !== size || (!neverRead(o) && !neverRead(f) && o.hash !== f.hash);
      const owns = (o: Other) =>
        Effect.gen(function* () {
          const mount = yield* host.mountOf(o.volume);
          const its =
            mount === undefined
              ? undefined
              : yield* Effect.result(disk.stat(path.join(mount, o.path)));
          if (its === undefined || its._tag === "Failure") return differs(o);
          if (its.success === undefined) return true;
          return differs(o) && !(o.volume === f.volume && its.success.id === id);
        });
      const owners: Array<string> = [];
      for (const o of alike) if (o.mtime === mtime && (yield* owns(o))) owners.push(o.result);
      const others = alike.filter((o) => !neverRead(o) && o.hash !== f.hash);
      if (owners.length > 0 || others.length === 0 || mayBeOwn) return owners;
      const ino = inoOf(id);
      const hash = yield* hasher().hashOf({ volume: f.volume, ino, at: file, size, mtime });
      if (hash === undefined) return "unread" as const;
      for (const o of others) if (o.hash === hash && (yield* owns(o))) owners.push(o.result);
      return owners;
    });

  // A LIKE pattern that matches each spelling of `within` a case-blind drive
  // takes for it (`clashKey`), and some other paths.  LIKE folds ASCII
  // letters only, so a run of other characters, with the letter its first
  // may be a mark on, matches anything, and so does each of the three ASCII
  // characters another one is a spelling of (such as K, the Kelvin sign).
  const spelledLike = (within: string) =>
    within
      .normalize("NFC")
      .split(/[A-Za-z<>=]?[^\0-\x7f]+/)
      .map((ascii) => ascii.replace(/[\\%_]/g, "\\$&").replace(/[kK;`]/g, "_"))
      .join("%");
  // The paths of result `id`'s files that may hold another's file, which
  // removing `id` leaves: a file deleted outside Arroxy leaves its name to a
  // later download, and a check takes whatever lies at a path for its own
  // (`check`).  `others`: a delivery is placing one there; or another live
  // result keeps the place too, and the file has the size and time it
  // recorded, or not those `id` did; or the file isn't as `id` recorded it,
  // but has the size and time another result recorded, or the ID, edited
  // since or not, and that result's own place holds it no more, as after
  // files were renumbered, or is another's by its time or contents
  // (`recordedElsewhere`).  One that lost the place (`lostPlace`) has only a
  // file of the size and time it recorded, so it keeps no edited file of
  // `id`'s.  At one place size and time tell alone, since a check writes the
  // ID of whatever file took a result's name.  `unread`: one another
  // may own that can't be read now.  `goesToo`: whether a result is about to
  // be removed as well.  A file of its that left its own place goes with this
  // one where it is too small for a search to find it (`MIN_MATCH`), or was
  // edited since and only its ID tells it; at a place both record, the
  // last of them takes it, so it is there still should that one stay, and a
  // look (`looking`), which can't tell the last, has each of them say how it
  // would go.  For a file as `id` recorded it, nearly every one, it asks by
  // the indexes alone:
  // a list's removal asks this for each of thousands of results.
  const othersFiles = (
    id: string,
    goesToo: (result: string) => Effect.Effect<boolean, unknown>,
    looking = false,
  ) =>
    Effect.gen(function* () {
      interface Row extends Placing {
        readonly result: string;
        readonly path: string;
        readonly volume: string;
        readonly size: number;
        readonly mtime: number;
        readonly hash: string;
      }
      const cols = sql.literal(
        "f.result, f.path, f.volume, f.size, f.mtime, f.hash, f.file_id, f.seen, f.not_found",
      );
      const own = yield* sql<Row>`SELECT ${cols} FROM library_files f WHERE f.result = ${id}`;
      const add = <V>(to: Map<string, Array<V>>, key: string, v: V) => {
        const there = to.get(key);
        if (there === undefined) to.set(key, [v]);
        else there.push(v);
      };
      // Read before the records: a delivery's files go from one to the other
      // in one transaction, so one of the two reads finds them.
      const placing = new Map<string, Array<string>>();
      for (const p of yield* sql<Pick<Row, "volume" | "path">>`
        SELECT volume, dest AS path FROM library_making_files WHERE result IS NOT ${id}`)
        add(placing, pathKey(p.volume, p.path), p.path);
      // Every other file recorded on `f`'s volume at its place, however
      // spelled, or, once read, of the size and time or the file ID of `st`,
      // the file there now.  SQL picks the rows, since a removal asks this
      // for each of thousands of results, and takes in some too many.
      const near = (f: Row, mount: string, st?: FileStat) =>
        sql<Row>`SELECT ${cols} FROM library_files f JOIN library_results r ON r.id = f.result
            WHERE f.volume = ${f.volume} AND f.result <> ${id} AND r.deleted IS NULL AND
              (f.path LIKE ${spelledLike(walked(mount, f.path))} ESCAPE '\\'
                OR f.path LIKE ${`${outOf}%`} ${
                  st === undefined
                    ? sql``
                    : sql`OR (f.size = ${st.size} AND f.mtime = ${st.mtime})
                      OR substr(f.file_id, instr(f.file_id, ':') + 1) = ${inoOf(st.id)}`
                })`;
      const samePlace = (f: Row, mount: string) => {
        const key = placeKey(mount, f.path);
        return (o: Row) => placeKey(mount, o.path) === key;
      };
      const out = new Map<string, "others" | "unread">();
      for (const f of own) {
        const mount = yield* host.mountOf(f.volume);
        if (mount === undefined) continue;
        const file = path.join(mount, f.path);
        const key = `${f.volume}\0${placeKey(mount, f.path)}`;
        const makes = placing.get(key) ?? [];
        const looked = yield* Effect.result(disk.stat(file));
        if (looked._tag === "Failure") {
          if (makes.length > 0 || (yield* near(f, mount)).some(samePlace(f, mount)))
            out.set(file, "unread");
          continue;
        }
        const st = looked.success;
        if (st === undefined) continue;
        const asRecorded = (r: Row) => r.size === st.size && r.mtime === st.mtime;
        // Whether `at`, the place or another spelling of it, is this file:
        // one place only where the drive finds the same file by both; a
        // drive with no file IDs gives them all one.
        const here = (at: string) =>
          at === f.path
            ? Effect.succeed(true)
            : Effect.map(
                Effect.orElseSucceed(disk.stat(path.join(mount, at)), () => st),
                (it) => it?.id === st.id && it.size === st.size && it.mtime === st.mtime,
              );
        for (const at of makes) if (yield* here(at)) out.set(file, "others");
        if (out.has(file)) continue;
        if (asRecorded(f)) {
          // At this very path, then, under another spelling, by its contents.
          const its = sql`f.result <> ${id} AND f.size = ${st.size} AND f.mtime = ${st.mtime}
            AND r.deleted IS NULL AND ${keepsPlace}`;
          for (const o of [
            ...(yield* sql<Pick<Row, "result" | "path">>`
              SELECT f.result, f.path FROM library_files f
              JOIN library_results r ON r.id = f.result
              WHERE f.volume = ${f.volume} AND f.path = ${f.path} AND ${its}`),
            ...(yield* sql<Pick<Row, "result" | "path">>`
              SELECT f.result, f.path FROM library_files f
              JOIN library_results r ON r.id = f.result
              WHERE ${ofContents(f.hash)} AND +f.volume = ${f.volume} AND ${its}`),
          ])
            if (
              placeKey(mount, o.path) === placeKey(mount, f.path) &&
              (yield* here(o.path)) &&
              !(looking && (yield* goesToo(o.result)))
            )
              out.set(file, "others");
          continue;
        }
        const others = yield* near(f, mount, st);
        for (const o of others.filter(samePlace(f, mount)))
          if ((!lostPlace(o) || asRecorded(o)) && (yield* here(o.path))) out.set(file, "others");
        if (out.has(file)) continue;
        const elsewhere = yield* recordedElsewhere(f, file, st);
        if (elsewhere === "unread") out.set(file, "unread");
        // It stays for its owner, whose search records it here; an owner
        // removed before that leaves it on the disk.
        else if (elsewhere.length > 0) out.set(file, "others");
        if (out.has(file)) continue;
        const alike = others.filter(
          (o) => asRecorded(o) || (o.file_id !== null && inoOf(o.file_id) === inoOf(st.id)),
        );
        if (alike.length === 0) continue;
        // A drive with no file IDs gives its folders that one too: there only
        // the size and time tell.
        const folder = yield* Effect.orElseSucceed(disk.stat(path.dirname(file)), () => undefined);
        const idTells = folder !== undefined && inoOf(folder.id) !== inoOf(st.id);
        for (const o of alike) {
          // A file made after the other was last seen only got its ID.
          const reused = st.birth !== undefined && o.seen !== null && st.birth * 1000 > o.seen;
          if (!asRecorded(o) && (!idTells || reused)) continue;
          const its = yield* Effect.orElseSucceed(
            disk.stat(path.join(mount, o.path)),
            () => undefined,
          );
          // Still at its own place too, this is a hard link to it.
          if (its?.id === st.id && its.size === st.size && its.mtime === st.mtime) continue;
          // Its own file is at its place, so the ID on record is one a check
          // wrote while another file lay there.
          if (!asRecorded(o) && its?.size === o.size && its.mtime === o.mtime) continue;
          if (!(yield* goesToo(o.result))) out.set(file, "others");
        }
      }
      return out;
    });

  interface Checked extends Placing {
    readonly path: string;
    readonly volume: string;
    readonly size: number;
    readonly mtime: number;
    readonly hash: string;
    readonly made: number;
    readonly row: number;
    readonly output: string;
    readonly part: string;
    readonly relocated: number | null;
    readonly stem: string;
    readonly home: string; // its result's volume, which `stem` is on
  }
  // Records each of `rows`, `result`'s files, at its right place where a
  // core before 1.2.0 recorded it by a way round (`tailsIn`), and answers
  // whether it did.  Only once that place is certain: the recorded way leads
  // there; or the file there has the size and time recorded, and none where
  // the way leads has.  A media file's place, which begins with its result's
  // stem, is certain too once the way leads to nothing and nothing is there,
  // or only what another result records: the file is gone, and reads so from
  // then on.  Any other file there may be it, edited, or the person's own,
  // so the record stays until the search or the person finds the file, and
  // Remove says until then that it can't see it (`goneFrom`).  Whose the file
  // at the place is, the check that follows judges as for any other.
  const putRight = (result: string, rows: ReadonlyArray<Checked>) =>
    Effect.gen(function* () {
      let put = false;
      for (const f of rows) {
        // Relocated since, or on another drive, its stem says nothing of it.
        if (f.relocated !== null || f.volume !== f.home) continue;
        const places = tailsIn(f.stem, f.path);
        if (places.length === 0) continue;
        const mount = yield* host.mountOf(f.volume);
        if (mount === undefined) continue;
        const lies = (p: string) => path.join(mount, p);
        const same = places.find((p) => lies(p) === lies(f.path));
        let right = same;
        let ifAnothers = false;
        if (right === undefined) {
          const looked = yield* Effect.result(
            Effect.forEach([f.path, ...places], (p) => disk.stat(lies(p))),
          );
          if (looked._tag === "Failure") continue;
          const [at, ...there] = looked.success;
          const isIt = (st: FileStat | undefined) => st?.size === f.size && st.mtime === f.mtime;
          if (isIt(at)) continue;
          right = places[there.findIndex(isIt)];
          if (right === undefined && at === undefined && f.output === "media") {
            // A chapter's is in the folder named after the stem (`destOf`).
            const begins = chapterOf(f.part) === undefined ? f.stem : f.stem + path.sep;
            const i = places.findIndex((p) => p.startsWith(begins));
            right = places[i];
            ifAnothers = there[i] !== undefined;
          }
        }
        if (right === undefined) continue;
        const to = right;
        const lists = yield* sql.withTransaction(
          Effect.gen(function* () {
            const written = yield* sql`UPDATE library_files SET path = ${to}
              WHERE result = ${result} AND volume = ${f.volume} AND path = ${f.path}
                AND relocated IS NULL
                AND EXISTS (SELECT 1 FROM library_results r
                  WHERE r.id = library_files.result AND r.deleted IS NULL)
                AND NOT EXISTS (SELECT 1 FROM library_files o
                  WHERE o.result = ${result} AND o.path = ${to})
                AND NOT EXISTS (SELECT 1 FROM library_replacing x WHERE x.result = ${result})
                AND NOT EXISTS (SELECT 1 FROM library_making_files k WHERE k.volume = ${f.volume}
                  AND k.was = ${f.path})
                AND ${
                  ifAnothers
                    ? sql`EXISTS (SELECT 1 FROM library_files f
                        JOIN library_results r ON r.id = f.result
                        WHERE f.volume = ${f.volume} AND f.path = ${to} AND f.result <> ${result}
                          AND r.deleted IS NULL AND ${keepsPlace})`
                    : sql`1 = 1`
                }
              RETURNING 1`;
            if (written.length === 0) return undefined;
            // It showed at that place already.
            if (same !== undefined) return [];
            yield* sql`UPDATE library_results SET revision = revision + 1 WHERE id = ${result}`;
            yield* changed({ type: "result", key: result });
            return yield* markPlaylistsOf(result);
          }),
        );
        if (lists === undefined) continue;
        put = true;
        if (lists.length > 0) askSearch({ _tag: "playlists", lists });
      }
      return put;
    });

  // The one reader of the disk for a recorded file's state (ARCHITECTURE.md,
  // Library, "Library stores each recorded file's last check"): stats each
  // file of each of `results` not removed, on a volume mounted now, and
  // stores what it found in one transaction: a file at its recorded path
  // seen whatever its size, with its identity on its volume, `seen` kept to
  // within `SEEN_EVERY`; one missing marked not found since now unless it
  // already was; and a `result` change for each result a file of which went
  // missing or came back.  A file that is another result's (`ownerAt`,
  // `recordedElsewhere`) is not found for this one, which loses the place.  A
  // file it can't read, as on a share that doesn't answer, keeps what was
  // stored.  A file an older core recorded by a way round is first recorded
  // at its right place (`putRight`).  A result with
  // a file newly missing is searched for by Library's search fiber
  // (`queueSearch`).  `dry` stores nothing and hands nothing on.  Answers the
  // files it found newly missing, as `result\0path`.
  const check = (
    results: ReadonlyArray<string>,
    dry = false,
  ): Effect.Effect<ReadonlySet<string>, unknown> =>
    Effect.gen(function* () {
      const gone = new Set<string>();
      const at = yield* now;
      // Each write applies only while the row is as the check read it and
      // its result isn't removed, so a delivery, replace or Remove that
      // landed meanwhile keeps what it wrote.
      const writes: Array<{
        readonly result: string;
        readonly moves: boolean;
        readonly missing?: true;
        readonly write: Effect.Effect<ReadonlyArray<unknown>, unknown>;
      }> = [];
      // Those whose files lie at another's place, checked next, so each reads
      // missing and is searched for.
      const movers = new Set<string>();
      // Those of them that may read missing already, which no check hands to a
      // search: searched for once the place is free for them.
      const owners = new Set<string>();
      // An old download recorded while its drive was away has no time yet: the
      // first check that finds it stores its file's, and no later one, by when
      // another's file may have its name.
      const timeless = (f: Placing & Pick<Missing, "hash" | "size" | "mtime">, st: FileStat) =>
        neverRead(f) &&
        f.mtime === 0 &&
        f.seen === null &&
        f.not_found === null &&
        f.size === st.size;
      const loses = (result: string, f: Placing, as: Statement.Fragment) =>
        writes.push({
          result,
          moves: f.not_found === null,
          missing: true,
          write: sql`UPDATE library_files SET not_found = coalesce(not_found, ${at}),
              seen = coalesce(seen, ${at}), file_id = NULL
            WHERE ${as} RETURNING 1`,
        });
      for (const result of results) {
        const read = sql<Checked>`
          SELECT f.path, f.volume, f.size, f.mtime, f.hash, f.not_found, f.seen, f.file_id,
            f.output, f.part, f.relocated, r.stem, r.volume AS home, r.made, r.rowid AS row
          FROM library_files f
          JOIN library_results r ON r.id = f.result
          WHERE f.result = ${result} AND r.deleted IS NULL`;
        let rows = yield* read;
        if (!dry && (yield* putRight(result, rows))) rows = yield* read;
        for (const f of rows) {
          const mount = yield* host.mountOf(f.volume);
          if (mount === undefined) continue;
          const st = yield* Effect.result(disk.stat(path.join(mount, f.path)));
          if (st._tag === "Failure") continue;
          const as = sql`result = ${result} AND path = ${f.path} AND not_found IS ${f.not_found}
            AND seen IS ${f.seen} AND file_id IS ${f.file_id}
            AND EXISTS (SELECT 1 FROM library_results r
              WHERE r.id = library_files.result AND r.deleted IS NULL)`;
          if (st.success === undefined) {
            if (f.not_found === null) gone.add(`${result}\0${f.path}`);
            // Two rows a core before `takePlace` gave the one file there both
            // keep its ID: whose it was can't be read any more, and the ID
            // keeps the search from giving it to the wrong one (`recordedNow`).
            if (f.not_found === null)
              writes.push({
                result,
                moves: true,
                missing: true,
                // Gone before its identity was read: never read as `lostPlace`.
                write: sql`UPDATE library_files SET not_found = ${at},
                    seen = CASE WHEN file_id IS NULL THEN NULL ELSE seen END
                  WHERE ${as} RETURNING 1`,
              });
            continue;
          }
          const { id } = st.success;
          const lost = lostPlace(f);
          // Of the size and time of its own, only the ID tells it from another
          // result's copy given its name; asked each time, since one that lost
          // the place to such a copy would else take it back.
          const mover =
            f.size === st.success.size &&
            f.mtime === st.success.mtime &&
            (lost || (f.file_id !== null && inoOf(f.file_id) !== inoOf(id)))
              ? yield* twinMoved(result, f, mount, st.success)
              : undefined;
          if (mover !== undefined) {
            movers.add(mover);
            if (lost) continue;
            if (f.not_found === null) gone.add(`${result}\0${f.path}`);
            loses(result, f, as);
            continue;
          }
          if (lost || f.size !== st.success.size || f.mtime !== st.success.mtime) {
            const others = yield* sql<AtPlace>`
              SELECT f.size, f.mtime, f.hash, f.not_found, f.seen, f.file_id, r.made,
                r.rowid AS row
              FROM library_files f JOIN library_results r ON r.id = f.result
              WHERE f.volume = ${f.volume} AND f.path = ${f.path} AND f.result <> ${result}
                AND r.deleted IS NULL`;
            // One that lost the place may have lost it to another spelling,
            // whose file would pass for its own.
            const spelled =
              lost && f.size === st.success.size
                ? yield* spelledThere(result, f, mount, st.success)
                : [];
            const owner =
              lost || others.length > 0
                ? yield* ownerAt(
                    [f, ...others, ...spelled],
                    f.volume,
                    path.join(mount, f.path),
                    st.success,
                  )
                : f;
            if (owner === "unread") continue;
            const elsewhere =
              owner === f
                ? yield* recordedElsewhere({ ...f, result }, path.join(mount, f.path), st.success)
                : [];
            if (elsewhere === "unread") continue;
            for (const o of elsewhere) {
              movers.add(o);
              owners.add(o);
            }
            if (owner !== f || elsewhere.length > 0) {
              if (lost) continue;
              if (f.not_found === null) gone.add(`${result}\0${f.path}`);
              loses(result, f, as);
              continue;
            }
          }
          if (
            f.not_found !== null ||
            f.file_id !== id ||
            f.seen === null ||
            at - f.seen >= SEEN_EVERY ||
            timeless(f, st.success)
          )
            writes.push({
              result,
              moves: f.not_found !== null,
              write: sql`UPDATE library_files SET seen = ${at}, not_found = NULL, file_id = ${id},
                  mtime = ${timeless(f, st.success) ? sql`${st.success.mtime}` : sql`mtime`}
                WHERE ${as} RETURNING 1`,
            });
        }
        if (!dry) checkedAt.set(result, at);
      }
      if (!dry) queueCheck([...movers], at);
      if (dry || writes.length === 0) return gone;
      const missing = yield* sql.withTransaction(
        Effect.gen(function* () {
          const moved = new Set<string>();
          const missing = new Set<string>();
          for (const w of writes)
            if ((yield* w.write).length > 0 && w.moves) {
              moved.add(w.result);
              if (w.missing) missing.add(w.result);
            }
          for (const r of moved) yield* changed({ type: "result", key: r });
          return missing;
        }),
      );
      queueSearch(new Set([...missing, ...owners]));
      return gone;
    });
  // When each result was last checked while the core runs, and the checks
  // record reads ask for, which Library's own fiber runs (`runChecks`),
  // so a read never waits on a disk.
  const checkedAt = new Map<string, Micros>();
  let asked: Queue.Queue<string> | undefined;
  // A record read of `result`: checked again once its last check is a
  // minute old (ARCHITECTURE.md, Library, "Library stores each recorded
  // file's last check").
  const askCheck = (result: string): Effect.Effect<void> =>
    Effect.map(now, (at) => {
      const last = checkedAt.get(result);
      if (last === undefined || at - last >= CHECK_AGAIN) queueCheck([result], at);
    });
  // Hands `results` to Library's fiber, which checks them in turn
  // (`runChecks`), counting each as checked from now; none while it doesn't
  // run.  One already waiting for its check waits once.
  const waiting = new Set<string>();
  const queueCheck = (results: ReadonlyArray<string>, at: Micros) => {
    if (asked === undefined) return;
    for (const r of results) {
      checkedAt.set(r, at);
      if (waiting.has(r)) continue;
      waiting.add(r);
      Queue.offerUnsafe(asked, r);
    }
  };
  // The folders tasks began in while the core runs, each also where it lies
  // (`lyingAt`), which `runChecks` watches beside its results' folders;
  // `rewatch` asks it to watch again when one isn't under a folder it
  // watches.
  const begunIn = new Map<string, string>(); // folder → its volume
  let rewatch: ((folder: string) => void) | undefined;
  // Asks it to watch the look-in folders again, as when the user's change.
  let lookAgain: (() => void) | undefined;
  const begunInFolder = (folder: string, volume: string) =>
    Effect.gen(function* () {
      if (begunIn.has(folder)) return;
      for (const f of [folder, yield* lyingAt(folder)]) {
        begunIn.set(f, volume);
        rewatch?.(f);
      }
    });
  // Where a folder lies on its volume, as a record names it: itself, unless a
  // link leads out of the volume its path is on.
  const lyingAt = (folder: string) =>
    Effect.map(host.volumeOf(folder), (v) => path.join(v.mount, v.within));
  // The results not removed with a file at one of `paths` or under it, on
  // the volume mounted deepest above it where `at` says.
  const resultsAt = (at: ReadonlyMap<string, string | undefined>, paths: ReadonlyArray<string>) =>
    Effect.gen(function* () {
      const out = new Set<string>();
      // Every path under `within` sorts from `within/` to just before
      // `within0` (the character after the separator), so the index seeks,
      // as it doesn't for the two asked with an OR.
      const after = String.fromCharCode(path.sep.charCodeAt(0) + 1);
      for (const p of paths) {
        let on: { readonly volume: string; readonly mount: string } | undefined;
        for (const [volume, mount] of at)
          if (
            mount !== undefined &&
            isWithin(p, mount) &&
            (on === undefined || mount.length > on.mount.length)
          )
            on = { volume, mount };
        if (on === undefined) continue;
        const within = path.relative(on.mount, p);
        const files = sql`SELECT result FROM library_files WHERE volume = ${on.volume}`;
        const rows = yield* sql<{ result: string }>`
          SELECT DISTINCT f.result FROM (${
            within === ""
              ? files
              : sql`${files} AND path = ${within} UNION ALL
                  ${files} AND path >= ${within + path.sep} AND path < ${within + after}`
          }) f JOIN library_results r ON r.id = f.result WHERE r.deleted IS NULL`;
        for (const r of rows) out.add(r.result);
      }
      return [...out];
    });
  // The outermost of `folders`: each folder under none of the others.
  // Sorted with the separator first, a folder's own folders follow it
  // before any other, so each is compared with the last one kept.
  const outermost = (folders: Iterable<string>): ReadonlyArray<string> => {
    const out: Array<string> = [];
    const key = (f: string) => f.replaceAll(path.sep, "\0");
    for (const f of [...new Set(folders)].toSorted((a, b) => (key(a) < key(b) ? -1 : 1))) {
      const last = out.at(-1);
      if (last === undefined || !isWithin(f, last)) out.push(f);
    }
    return out;
  };
  const isWithin = (p: string, folder: string) => {
    const r = path.relative(folder, p);
    return r === "" || (r !== ".." && !r.startsWith(`..${path.sep}`) && !path.isAbsolute(r));
  };

  // ---- Relocating a file the user's own apps moved (ARCHITECTURE.md,
  // Library, "A missing media file is searched for").

  // The look-in folders, outermost, each where it is now: every live
  // result's folder choice, or its own folder where none was recorded; each
  // list's folders; and those the user added (`lookIn`), resolved as a
  // folder choice is (`LibraryHost.folderAt`).  A result's on a volume not
  // mounted is left out; a list's or the user's folder that isn't there
  // walks as empty.  The home folder, one above it and a drive's root are left
  // out where only a result with no task names them: nobody chose them for this
  // Arroxy's downloads, and a walk or a watch there takes in all a person has.
  const lookInFolders = Effect.gen(function* () {
    const mounts = new Map<string, string | undefined>();
    const folders: Array<string> = [];
    const home = yield* host.folderAt("~");
    for (const r of yield* sql<{
      volume: string;
      within: string;
      own: number;
      untasked: number;
    }>`
      SELECT DISTINCT root_volume AS volume, root AS within, 0 AS own, 0 AS untasked
        FROM library_results WHERE deleted IS NULL AND root IS NOT NULL
      UNION SELECT DISTINCT volume, stem, 1, task IS NULL FROM library_results
        WHERE deleted IS NULL AND root IS NULL`) {
      if (!mounts.has(r.volume)) mounts.set(r.volume, yield* host.mountOf(r.volume));
      const mount = mounts.get(r.volume);
      if (mount === undefined) continue;
      const within = r.own === 1 ? path.dirname(r.within) : r.within;
      const folder = path.join(mount, within);
      if (r.untasked === 1 && (within === "." || isWithin(home, folder))) continue;
      folders.push(folder);
    }
    for (const l of yield* sql<{ folder: string; names: string }>`
      SELECT DISTINCT folder, names FROM library_list_folders`)
      folders.push(
        joinRecorded(yield* host.follow(l.folder), ...(JSON.parse(l.names) as Array<string>)),
      );
    for (const f of yield* lookIn) {
      const at = yield* host.folderAt(f);
      if (path.isAbsolute(at)) folders.push(path.resolve(at));
    }
    return outermost(folders);
  });

  // A file under a look-in folder, where it lies and what its stat says:
  // `ino`, the part of its file ID that stays with it on its volume, since
  // macOS gives a drive another device number at each mount; `birth`, when
  // it was made, where the drive keeps that.
  interface Spotted {
    readonly at: string;
    readonly volume: string;
    readonly within: string;
    readonly size: number;
    readonly mtime: number;
    readonly id: string;
    readonly ino: string;
    readonly birth?: number;
  }
  // Whether a recorded file's last known ID is that of the file at `f`.
  const sameId = (
    m: { readonly volume: string; readonly file_id: string | null },
    f: { readonly volume: string; readonly ino: string },
  ) => m.file_id !== null && m.volume === f.volume && inoOf(m.file_id) === f.ino;
  // Whether the file at `f` is a recorded file as it was: its last known ID,
  // size and time.
  const unchangedAt = (
    m: Parameters<typeof sameId>[0] & { readonly size: number; readonly mtime: number },
    f: Parameters<typeof sameId>[1] & { readonly size: number; readonly mtime: number },
  ) => sameId(m, f) && m.size === f.size && m.mtime === f.mtime;
  // The same of one that has no ID on record, as once it lost its place
  // (`lostPlace`): its size and time.
  const asItWas = (...[m, f]: Parameters<typeof unchangedAt>) =>
    unchangedAt(m, f) ||
    (m.file_id === null && m.volume === f.volume && m.size === f.size && m.mtime === f.mtime);
  const inoKey = (volume: string, ino: string) => `${volume}\0${ino}`;
  // A path on a volume as a case-blind drive compares it.
  const pathKey = (volume: string, within: string) => `${volume}\0${clashKey(within)}`;

  // Every file under the look-in folders walked since their volume last
  // mounted, by path, size, file ID and name, kept while the core runs and
  // brought up to date at each path a watch tells of (`reindex`) and, where
  // no watch does, by a look (`readNames`); `indexed`, each folder walked,
  // with its volume and when it was last read.  Why: a search then reads no
  // folder again, and a file found missing later is matched at once.
  const indexed = new Map<string, { readonly volume: string; readonly read: Micros }>();
  // The files a look saw the names of alone, by name, each with the folder
  // it was read under: one becomes the index's once its stat is read
  // (`takeNamed`).  Why: over a share a stat costs several round trips, and
  // a renamed folder brings thousands of new names at once.
  const named = new Map<string, Map<string, WalkedFrom>>();
  const index = (() => {
    const byAt = new Map<string, Spotted>();
    const bySize = new Map<number, Set<Spotted>>();
    const byIno = new Map<string, Set<Spotted>>();
    const byName = new Map<string, Set<Spotted>>();
    const nameOf = (at: string) => clashKey(path.basename(at));
    // The files in each folder and the folders in each, as paths compare on
    // this OS, so forgetting a folder reads only what is under it.
    const dirKey = (dir: string) => (path.sep === "\\" ? dir.toLowerCase() : dir);
    const byDir = new Map<string, Set<Spotted>>();
    const kids = new Map<string, Set<string>>();
    const linkDirs = (dir: string) => {
      for (let d = dir, up = path.dirname(d); up !== d; d = up, up = path.dirname(d)) {
        const k = kids.get(dirKey(up));
        if (k?.has(d) === true) break;
        if (k === undefined) kids.set(dirKey(up), new Set([d]));
        else k.add(d);
      }
    };
    const put = <K>(m: Map<K, Set<Spotted>>, k: K, f: Spotted) => {
      const set = m.get(k);
      if (set === undefined) m.set(k, new Set([f]));
      else set.add(f);
    };
    const drop = <K>(m: Map<K, Set<Spotted>>, k: K, f: Spotted) => {
      const set = m.get(k);
      set?.delete(f);
      if (set?.size === 0) m.delete(k);
    };
    const remove = (f: Spotted) => {
      version++;
      byAt.delete(f.at);
      const dir = dirKey(path.dirname(f.at));
      const here = byDir.get(dir);
      here?.delete(f);
      if (here?.size === 0) byDir.delete(dir);
      drop(bySize, f.size, f);
      drop(byIno, inoKey(f.volume, f.ino), f);
      drop(byName, nameOf(f.at), f);
    };
    const all = <K>(m: Map<K, Set<Spotted>>, k: K) => [...(m.get(k) ?? [])];
    // Moves at each change, so a copy of what it held can tell it is stale.
    let version = 0;
    return {
      version: () => version,
      add: (f: Spotted) => {
        version++;
        const was = byAt.get(f.at);
        if (was !== undefined) remove(was);
        byAt.set(f.at, f);
        put(byDir, dirKey(path.dirname(f.at)), f);
        linkDirs(path.dirname(f.at));
        put(bySize, f.size, f);
        put(byIno, inoKey(f.volume, f.ino), f);
        put(byName, nameOf(f.at), f);
      },
      has: (at: string) => byAt.has(at),
      // The files held in the folder `dir`, and the folders in it that hold any.
      within: (dir: string) => [
        ...[...(byDir.get(dirKey(dir)) ?? [])].map((f) => f.at),
        ...(kids.get(dirKey(dir)) ?? []),
      ],
      // Forgets every file at or under `p`, or on one of `volumes`.
      forget: (p: string | undefined, volumes: ReadonlyArray<string> = []) => {
        if (volumes.length > 0)
          for (const f of byAt.values())
            if (volumes.includes(f.volume) || (p !== undefined && isWithin(f.at, p))) remove(f);
        if (volumes.length > 0 || p === undefined) return;
        const top = path.resolve(p);
        const own = byAt.get(top);
        if (own !== undefined) remove(own);
        kids.get(dirKey(path.dirname(top)))?.delete(top);
        for (const dirs = [top]; dirs.length > 0;) {
          const dir = dirKey(dirs.pop()!);
          for (const f of byDir.get(dir) ?? []) remove(f);
          dirs.push(...(kids.get(dir) ?? []));
          kids.delete(dir);
        }
      },
      files: () => byAt.values(),
      bySize: (size: number) => all(bySize, size),
      byIno: (volume: string, ino: string) => all(byIno, inoKey(volume, ino)),
      byName: (file: string) => all(byName, nameOf(file)),
    };
  })();

  // Whether `p`, under the look-in folder `folder`, is a path no walk
  // indexes: one in a folder passed over, or a file of the OS's own.
  const unindexed = (folder: string, p: string, home: string) => {
    let dir = folder;
    for (const name of path
      .relative(folder, p)
      .split(path.sep)
      .filter((n) => n !== "")) {
      if (passedOver(dir, name, home)) return true;
      dir = path.join(dir, name);
    }
    return osOwn.has(path.basename(p).toLowerCase());
  };
  // The files a look found to be no file of its folder's volume, as those of
  // one mounted under it, whose stat no later look reads again.
  const foreign = new Set<string>();
  // The paths a walk or a look last got an error for that says nothing of what
  // is there (`saysNothing`), but for a folder in `silentFolders`: a missing
  // file on their drive may be there still.
  const unreadAt = new Set<string>();
  // Forgets the names (`named`) under `folder`, or on one of `volumes`.
  // `index.forget` leaves them: one that is gone is dropped at its stat.
  const forgetNames = (folder: string | undefined, volumes: ReadonlyArray<string> = []) => {
    foreign.clear();
    for (const [name, files] of named) {
      for (const [at, { v }] of files)
        if (volumes.includes(v.key) || (folder !== undefined && isWithin(at, folder)))
          files.delete(at);
      if (files.size === 0) named.delete(name);
    }
  };
  // The folder a walk began in: its volume, and its device.
  interface WalkedFrom {
    readonly top: string;
    readonly v: { readonly key: string; readonly within: string };
    readonly dev: FileStat["dev"];
  }
  // Indexes the file at `at` a walk from `from` read `s` of.
  const indexAt = ({ top, v }: WalkedFrom, at: string, s: FileStat) => {
    const within = path.join(v.within, path.relative(top, at));
    const f = spottedAt(at, { key: v.key, within }, s);
    index.add(f);
    return f;
  };
  // Notes that reading `at` failed with `e`, where that leaves it unknown.
  const noteUnread = (at: string, e: unknown) =>
    Effect.sync(() => {
      if (saysNothing(e) && !isOffline(e)) unreadAt.add(at);
    });
  // Indexes `top` and every file under it on its volume: names and one stat
  // per file, never its contents.  It yields between folders, so a long
  // walk lets other work run; Host has no slot to pace it by.  Answers the
  // files it indexed, undefined when nothing is at `top`.  Fails `Offline`
  // when the volume stops answering; a folder it can't list is passed over.
  // What an error leaves unknown joins `unreadAt`.
  // `names`: of a folder it reads the names alone, forgets each file the
  // index holds that is there no more, keeps each new name for later
  // (`named`), and answers no files.
  const walkInto = (top: string, names = false) =>
    Effect.gen(function* () {
      // Those of an earlier walk that this one reads, known once it is through.
      const had = new Set([...unreadAt].filter((p) => isWithin(p, top)));
      const readAll = () => {
        for (const p of had) unreadAt.delete(p);
      };
      const st = yield* Effect.tapError(disk.stat(top), (e) => noteUnread(top, e));
      if (st === undefined) return void readAll();
      const home = yield* host.folderAt("~");
      const from: WalkedFrom = { top, v: yield* host.volumeOf(top), dev: st.dev };
      const added: Array<Spotted> = [];
      if (!st.dir) {
        if (st.file) added.push(indexAt(from, top, st));
        readAll();
        return added;
      }
      const dirs = [top];
      for (let dir = dirs.pop(); dir !== undefined; dir = dirs.pop()) {
        yield* Effect.yieldNow;
        const listed = yield* Effect.result(disk.entries(dir));
        if (listed._tag === "Failure") {
          if (isOffline(listed.failure)) return yield* Effect.fail(listed.failure);
          yield* noteUnread(dir, listed.failure);
          had.delete(dir);
          continue;
        }
        if (names) {
          const there = new Set(listed.success.map((e) => path.join(dir, e.name)));
          for (const at of index.within(dir)) if (!there.has(at)) index.forget(at);
        }
        for (const e of listed.success) {
          const at = path.join(dir, e.name);
          if (e.dir) {
            if (!passedOver(dir, e.name, home)) dirs.push(at);
            continue;
          }
          if (!e.file || osOwn.has(e.name.toLowerCase())) continue;
          if (names) {
            if (index.has(at) || foreign.has(at)) continue;
            const key = clashKey(e.name);
            const alike = named.get(key);
            if (alike === undefined) named.set(key, new Map([[at, from]]));
            else alike.set(at, from);
            continue;
          }
          const f = yield* statInto(from, at);
          if (f !== undefined) added.push(f);
          had.delete(at);
        }
      }
      readAll();
      return added;
    });
  // Indexes the file at `at`, seen by a walk from `from`, by its stat;
  // undefined for none, one it can't read, or one of a volume mounted under
  // the folder, which is that volume's.  Fails `Offline`.
  const statInto = (from: WalkedFrom, at: string) =>
    Effect.gen(function* () {
      const s = yield* Effect.result(disk.stat(at));
      if (s._tag === "Failure") {
        if (isOffline(s.failure)) return yield* Effect.fail(s.failure);
        yield* noteUnread(at, s.failure);
        return undefined;
      }
      unreadAt.delete(at);
      if (s.success === undefined || !s.success.file) return undefined;
      if (s.success.dev === from.dev) return indexAt(from, at, s.success);
      foreign.add(at);
      return undefined;
    });
  // Indexes the files on `volumes` known by name alone (`named`): those with
  // the name of one of `missing`, or every one without.  A volume that stops
  // answering joins `silent`, and the files on one of those are left as they
  // are.
  const takeNamed = (
    volumes: ReadonlySet<string>,
    missing?: ReadonlyArray<Missing>,
    silent = new Set<string>(),
  ) =>
    Effect.gen(function* () {
      const keys =
        missing === undefined
          ? [...named.keys()]
          : new Set(missing.map((m) => clashKey(path.basename(m.path))));
      for (const key of keys)
        for (const [at, from] of named.get(key) ?? []) {
          if (!volumes.has(from.v.key) || silent.has(from.v.key)) continue;
          if ((yield* Effect.result(statInto(from, at)))._tag === "Failure") {
            silent.add(from.v.key);
            continue;
          }
          const alike = named.get(key);
          alike?.delete(at);
          if (alike?.size === 0) named.delete(key);
        }
    });
  // Whether a file on one of `volumes` is known by name alone.
  const namesLeft = (volumes: ReadonlySet<string>) =>
    [...named.values()].some((files) => [...files.values()].some((f) => volumes.has(f.v.key)));
  // The folders a search walks first: those not indexed yet, every one, or
  // none.
  type Walks = "unread" | "all" | "none";
  // The look-in folders whose volume stopped answering as they were last
  // walked, left unindexed.
  let silentFolders: ReadonlyArray<string> = [];
  // Indexes each look-in folder not indexed yet, or every one when
  // `fresh`, and forgets those that are look-in folders no more.  A folder
  // that isn't there stays unindexed.  Answers the folders whose volume
  // stopped answering, left unindexed.
  const indexFolders = (fresh: boolean) =>
    Effect.gen(function* () {
      const folders = yield* lookInFolders;
      for (const f of indexed.keys())
        if (!folders.includes(f)) {
          indexed.delete(f);
          index.forget(f);
          forgetNames(f);
        }
      // Nor does one under no such folder, as of a share since unmounted, say
      // anything of a drive.
      for (const p of unreadAt) if (!folders.some((f) => isWithin(p, f))) unreadAt.delete(p);
      const away: Array<string> = [];
      for (const f of folders) {
        if (!fresh && indexed.has(f)) continue;
        index.forget(f);
        forgetNames(f);
        indexed.delete(f);
        walking = f;
        const read = yield* now;
        yield* Effect.gen(function* () {
          const r = yield* Effect.result(walkInto(f));
          if (r._tag === "Success") {
            if (r.success !== undefined)
              indexed.set(f, { volume: (yield* host.volumeOf(f)).key, read });
          } else {
            index.forget(f);
            if (isOffline(r.failure)) away.push(f);
          }
        }).pipe(Effect.ensuring(Effect.sync(() => (walking = undefined))));
      }
      silentFolders = away;
      return away;
    });
  // The look-in folder being walked now (`indexFolders`), which may have
  // passed by the place a file moves to meanwhile.
  let walking: string | undefined;
  // The paths of `paths` a walk would index: under an indexed folder or the
  // one being walked, or above one, and in no folder passed over.
  const indexable = (paths: ReadonlyArray<string>) =>
    Effect.map(host.folderAt("~"), (home) => {
      const folders = [...indexed.keys(), ...(walking === undefined ? [] : [walking])];
      return paths.filter((p) => {
        const under = folders.find((f) => isWithin(p, f));
        return under !== undefined
          ? !unindexed(under, p, home)
          : folders.some((f) => isWithin(f, p));
      });
    });
  // Brings the index up to date at each of `paths` a watch told of
  // (`indexable`): what was there is forgotten and what is there now
  // walked, that path alone.  Answers the files it indexed.
  const reindex = (paths: ReadonlyArray<string>) =>
    Effect.gen(function* () {
      const added: Array<Spotted> = [];
      for (const p of yield* indexable(paths)) {
        const under = [...indexed.keys()].find((f) => isWithin(p, f));
        const tops = under !== undefined ? [p] : [...indexed.keys()].filter((f) => isWithin(f, p));
        for (const top of tops) {
          index.forget(top);
          const r = yield* Effect.result(walkInto(top));
          if (r._tag === "Success") added.push(...(r.success ?? []));
          else {
            const f = under ?? top;
            indexed.delete(f);
            index.forget(f);
          }
        }
      }
      return added;
    });

  // A recorded file as whose a found one is is judged by.
  type Holder = Pick<
    Missing,
    "result" | "volume" | "path" | "file_id" | "not_found" | "size" | "mtime" | "hash"
  >;
  const holderCols = sql.literal(
    "f.result, f.volume, f.path, f.file_id, f.not_found, f.size, f.mtime, f.hash",
  );
  // Whether `o`, recorded at the place of the file at `f`, gives that place
  // up to `own`, whose file as it was that is (`asItWas`), as after the user
  // gave a file the name of one they deleted, or numbered files anew.
  // Another spelling is the same place where a check found this very file by
  // it, or none there.  One of `o`'s size and time is `o`'s own unless its ID says
  // otherwise; and where no ID proves it `own`'s, so is one that may have
  // `o`'s contents.
  const yieldsTo = (own: Holder | undefined, o: Holder, f: Spotted): boolean => {
    if (own === undefined || o.result === own.result) return false;
    if (
      o.path !== f.within &&
      !(
        pathKey(o.volume, o.path) === pathKey(f.volume, f.within) &&
        (sameId(o, f) || o.not_found !== null)
      )
    )
      return false;
    const stamped = o.size === f.size && o.mtime === f.mtime;
    if (unchangedAt(own, f)) return !stamped || (o.file_id !== null && !sameId(o, f));
    return (
      asItWas(own, f) && !stamped && !(o.size === f.size && (o.hash === "" || o.hash === own.hash))
    );
  };
  // Whether `o`, which has the ID of the file at `f` on record, keeps it from
  // `own`.  Two can have one ID, since Linux gives a deleted file's ID to the
  // next one made, and a check reads whatever lies at a result's path: the
  // file is then only `own`'s if it is as it was, or `hash`, its contents, are
  // `own`'s and not `o`'s, as after a move to another volume, and `o` isn't
  // found or gives the place up.
  const keepsFile = (own: Holder | undefined, o: Holder, f: Spotted, hash?: string): boolean =>
    !(o.result === own?.result && o.path === own.path) &&
    !(
      own !== undefined &&
      o.not_found !== null &&
      !unchangedAt(o, f) &&
      (asItWas(own, f) ||
        (own.hash !== "" && hash === own.hash && o.hash !== "" && o.hash !== hash))
    ) &&
    !yieldsTo(own, o, f);
  // Every live row that keeps its place, and every place a delivery is
  // putting a file: `at` a file's place, `withId` its file ID.  `moved`
  // keeps them as the database is once `own`'s file is the one at `f`, whose
  // place `lost` gave up, so one read serves a pass over thousands.
  const holdersNow = Effect.gen(function* () {
    const arriving = new Set<string>();
    const places = new Map<string, Array<Holder>>();
    const inos = new Map<string, Array<Holder>>();
    const placeOf = (h: Holder) => pathKey(h.volume, h.path);
    const keysOf = (h: Holder) =>
      [
        [places, placeOf(h)],
        ...(h.file_id === null ? [] : [[inos, inoKey(h.volume, inoOf(h.file_id))] as const]),
      ] as const;
    const add = (h: Holder) => {
      for (const [to, key] of keysOf(h)) {
        const there = to.get(key);
        if (there === undefined) to.set(key, [h]);
        else there.push(h);
      }
    };
    const drop = (h: Holder) => {
      for (const [from, key] of keysOf(h))
        from.set(
          key,
          from.get(key)!.filter((o) => o !== h),
        );
    };
    for (const h of yield* sql<Holder>`SELECT ${holderCols} FROM library_files f
      JOIN library_results r ON r.id = f.result WHERE r.deleted IS NULL AND ${keepsPlace}`)
      add(h);
    for (const r of yield* sql<{ volume: string; dest: string; was: string | null }>`
      SELECT volume, dest, was FROM library_making_files`) {
      arriving.add(pathKey(r.volume, r.dest));
      if (r.was !== null) arriving.add(pathKey(r.volume, r.was));
    }
    const at = (f: Spotted) => places.get(pathKey(f.volume, f.within)) ?? [];
    const withId = (f: Spotted) => inos.get(inoKey(f.volume, f.ino)) ?? [];
    const ofTorrent = yield* inTorrents;
    // Or a torrent's: neither is anybody's to take.
    const making = (f: Spotted) =>
      arriving.has(pathKey(f.volume, f.within)) || ofTorrent(f.volume, f.within);
    // Whether a file in a folder of the person's own may be theirs: any but
    // `own` itself, moved there or renamed, which its ID on the volume tells.
    const owned = yield* inOwnFolders;
    const ofPerson = (f: Spotted, own: Missing) =>
      owned(f.volume, f.within) &&
      (own.file_id === null ||
        f.ino === "0" ||
        own.volume !== f.volume ||
        inoOf(own.file_id) !== f.ino);
    return {
      at,
      withId,
      making,
      ofPerson,
      keeps: (f: Spotted, own?: Missing, hash?: string, picked?: true) =>
        making(f) ||
        (own !== undefined && picked !== true && ofPerson(f, own)) ||
        at(f).some((o) => !yieldsTo(own, o, f)) ||
        withId(f).some((o) => keepsFile(own, o, f, hash)),
      moved: (own: Missing, f: Spotted, lost: ReadonlyArray<Holder>) => {
        const was = places.get(placeOf(own))?.find((o) => isSame(o, own));
        for (const h of was === undefined ? lost : [was, ...lost]) drop(h);
        const { volume, within, size, mtime, id } = f;
        add({ ...own, volume, path: within, size, mtime, file_id: id, not_found: null });
      },
    };
  });
  // What no search takes: every place a file a result records lies, unless
  // it lost the place (`lostPlace`) or gives it up (`yieldsTo`), and its file
  // ID there (`keepsFile`); and every place a delivery is putting a file
  // before it records it.  A file's own ID never keeps it from itself, and a
  // removed result keeps nothing.  Nor what may be the person's in a folder of
  // their own, unless they `picked` it.  Without proof whose a file is nobody takes
  // it, since removing a result that took another's file would trash it.  A
  // caller that takes the file only once it has read `own`'s contents in it
  // asks with their hash.
  const recordedNow = Effect.map(holdersNow, (h) => h.keeps);
  // Whether two are one row.
  const isSame = (a: Holder, b: Holder) =>
    a.result === b.result && a.volume === b.volume && a.path === b.path;

  // A recorded file as an act on it reads its row, and where it was: `at`,
  // under its volume's mount now, undefined while it isn't mounted;
  // `shown`, as its result's record shows it; `forgot`, whether that volume is
  // one Host may not know again (`forgotten`).
  interface Missing {
    readonly result: string;
    readonly output: string;
    readonly part: string;
    readonly path: string;
    readonly volume: string;
    readonly size: number;
    readonly hash: string;
    readonly mtime: number;
    readonly not_found: number | null;
    readonly seen: number | null;
    readonly file_id: string | null;
    readonly changed: number;
    readonly relocated: number | null;
    readonly at: string | undefined;
    readonly forgot?: true;
    readonly shown: string;
    readonly item_site: string;
    readonly item_id: string;
  }
  // The files of each of `results` not removed, or of every result not
  // removed: those not found, or each file when `every`.  `gone`, files a
  // dry check found newly missing, as `result\0path`, read as not found.
  const rowsOf = (
    results: ReadonlyArray<string> | undefined,
    o: { readonly every?: true; readonly gone?: ReadonlySet<string> } = {},
  ) =>
    Effect.gen(function* () {
      // The files a dry check found newly missing, as the pairs SQL reads.
      const dry = [...(o.gone ?? [])].map((g) => {
        const [result, ...rest] = g.split("\0");
        return { result, path: rest.join("\0") };
      });
      const forgotten = yield* host.forgotten;
      const rows = yield* sql<Omit<Missing, "at" | "shown">>`
        SELECT f.result, f.output, f.part, f.path, f.volume, f.size, f.hash, f.mtime,
          f.not_found, f.seen, f.file_id, f.changed, f.relocated, r.item_site, r.item_id
        FROM library_files f JOIN library_results r ON r.id = f.result
        WHERE r.deleted IS NULL AND ${
          results === undefined
            ? sql`1=1`
            : sql`f.result IN (SELECT value FROM json_each(${JSON.stringify(results)}))`
        } AND ${
          o.every === true
            ? sql`1=1`
            : dry.length === 0
              ? sql`f.not_found IS NOT NULL`
              : sql`(f.not_found IS NOT NULL OR (f.result, f.path) IN
                (SELECT j.value ->> 'result', j.value ->> 'path' FROM json_each(${JSON.stringify(dry)}) j))`
        }
        ORDER BY f.result, f.path`;
      const mounts = new Map<string, string | undefined>();
      const out: Array<Missing> = [];
      for (const r0 of rows) {
        const r =
          r0.not_found === null && o.gone?.has(`${r0.result}\0${r0.path}`) === true
            ? { ...r0, not_found: 0 }
            : r0;
        if (o.every !== true && r.not_found === null) continue;
        if (!mounts.has(r.volume)) mounts.set(r.volume, yield* host.mountOf(r.volume));
        const mount = mounts.get(r.volume);
        const at = mount === undefined ? undefined : path.join(mount, r.path);
        out.push({
          ...r,
          at,
          shown: at ?? (yield* host.at(r.volume, r.path, 0, false)).path,
          ...(at === undefined && forgotten.includes(r.volume) ? { forgot: true } : {}),
        });
      }
      return out;
    });
  const isMedia = (m: Missing) => m.output === "media";

  // A file's sha256, kept while the file has the same file ID, size and
  // modified time, undefined when it can't be read; `offline` set when its
  // volume stopped answering, `failed` when it answered with an error that
  // says nothing of the file (`saysNothing`).  A kept hash only picks a
  // match: the file is read again before it is taken (`writeRelocations`),
  // and that read's hash is kept in its place, since a file edited in place
  // keeps its file ID, size and time.
  const hashes = new Map<string, string>();
  type Hashed = Pick<Spotted, "volume" | "ino" | "at" | "size" | "mtime">;
  const keepHash = (c: Hashed, h: string) => {
    if (hashes.size >= HASHES_KEPT) hashes.clear();
    hashes.set(`${c.volume}\0${c.ino}\0${c.at}\0${c.size}\0${c.mtime}`, h);
  };
  const hasher = () => {
    const state = { offline: false, failed: false };
    const hashOf = (c: Hashed) => {
      const known = hashes.get(`${c.volume}\0${c.ino}\0${c.at}\0${c.size}\0${c.mtime}`);
      return known !== undefined
        ? Effect.succeed<string | undefined>(known)
        : Effect.map(Effect.result(disk.hash(c.at)), (r) => {
            if (r._tag === "Failure") {
              if (isOffline(r.failure)) state.offline = true;
              else if (saysNothing(r.failure)) state.failed = true;
              return undefined;
            }
            keepHash(c, r.success);
            return r.success;
          });
    };
    // The item a file's tags say it holds, each file read once a search
    // while it is the same file, as `hashOf` keeps a hash.
    const keys = new Map<string, ItemKey | undefined>();
    const keyOf = (c: Pick<Spotted, "volume" | "ino" | "at" | "size" | "mtime">) => {
      const key = `${c.volume}\0${c.ino}\0${c.at}\0${c.size}\0${c.mtime}`;
      return keys.has(key) || host.keyOf === undefined
        ? Effect.succeed(keys.get(key))
        : Effect.tap(host.keyOf(c.at), (k) => Effect.sync(() => keys.set(key, k)));
    };
    return { hashOf, keyOf, state };
  };
  const HASHES_KEPT = 10_000;
  // The files the index holds of each kind (`groupOf`) that nobody records
  // (`recorded`), read again only once the index changed, as a file read
  // again before it is taken does.  A recorded one is given up to another
  // file only by its size or its file ID (`yieldsTo`, `keepsFile`).
  const loose = (recorded: Effect.Success<typeof recordedNow>) => {
    const groups = new Map<
      string,
      { readonly version: number; readonly files: ReadonlyArray<Spotted> }
    >();
    return (group: string) => {
      const kept = groups.get(group);
      if (kept?.version === index.version()) return kept.files;
      const files = [...index.files()].filter((c) => groupOf(c.at) === group && !recorded(c));
      groups.set(group, { version: index.version(), files });
      return files;
    };
  };
  // The kind of media a file holds by its extension, so a file converted
  // by another app (FLAC to MP3) is still its kind; another extension is
  // only itself.
  const groupOf = (file: string) => {
    const ext = path.extname(file).slice(1).toLowerCase();
    return (videoContainers as ReadonlyArray<string>).includes(ext)
      ? "video"
      : (audioContainers as ReadonlyArray<string>).includes(ext)
        ? "audio"
        : ext;
  };
  // Whether a found file's tags may name `m`'s item: one of its kind
  // modified since Arroxy last saw `m` at its place, where tags are read.
  const mayHoldKey = (m: Missing, c: Pick<Spotted, "at" | "mtime">) =>
    host.keyOf !== undefined &&
    c.mtime * 1000 > (m.seen ?? m.mtime * 1000) &&
    groupOf(c.at) === groupOf(m.path);
  // Those of `added` that no result records as they are, which no search takes
  // (`recordedNow`): a watch tells of each file as it is delivered.
  const notOnRecord = (added: ReadonlyArray<Spotted>) =>
    Effect.gen(function* () {
      const places = JSON.stringify(added.map((f) => [f.volume, f.within]));
      const byPlace = new Map(added.map((f) => [`${f.volume}\0${f.within}`, f]));
      const there = new Set<Spotted>();
      for (const r of yield* sql<Pick<Missing, "volume" | "path" | "file_id" | "size" | "mtime">>`
        SELECT f.volume, f.path, f.file_id, f.size, f.mtime
        FROM json_each(${places}) j CROSS JOIN library_files f
          ON f.volume = j.value ->> 0 AND f.path = j.value ->> 1
        JOIN library_results r ON r.id = f.result WHERE r.deleted IS NULL`) {
        const f = byPlace.get(`${r.volume}\0${r.path}`);
        if (f !== undefined && unchangedAt(r, f)) there.add(f);
      }
      return added.filter((f) => !there.has(f));
    });
  // Whether one of `added` has a missing file's size, file ID or name, or may
  // hold its key.
  const mayBeAmong = (added: ReadonlyArray<Spotted>) => {
    const sizes = new Set(added.map((c) => c.size));
    const inos = new Set(added.map((c) => inoKey(c.volume, c.ino)));
    const names = new Set(added.map((c) => clashKey(path.basename(c.at))));
    const latest = new Map<string, Spotted>(); // of each kind (`groupOf`)
    for (const c of added) {
      const group = groupOf(c.at);
      if (c.mtime > (latest.get(group)?.mtime ?? -Infinity)) latest.set(group, c);
    }
    return (m: Missing) => {
      const last = latest.get(groupOf(m.path));
      return (
        sizes.has(m.size) ||
        (m.file_id !== null && inos.has(inoKey(m.volume, inoOf(m.file_id)))) ||
        names.has(clashKey(path.basename(m.path))) ||
        (last !== undefined && mayHoldKey(m, last))
      );
    };
  };
  // Whether another media file of `m`'s kind, of any result of its item,
  // may carry the same key: a split's parts, or Download again's copy.
  const keyShared = (m: Missing) =>
    Effect.map(
      sql<{ path: string }>`SELECT f.path FROM library_files f
        JOIN library_results r ON r.id = f.result
        WHERE r.item_site = ${m.item_site} AND r.item_id = ${m.item_id}
          AND r.deleted IS NULL AND f.output = 'media'`,
      (rows) => rows.filter((f) => groupOf(f.path) === groupOf(m.path)).length > 1,
    );
  // Whether a result that wasn't removed has a file with these contents on record.
  const onRecord = (hash: string) =>
    Effect.map(
      sql`SELECT 1 FROM library_files f JOIN library_results r ON r.id = f.result
        WHERE f.hash = ${hash} AND r.deleted IS NULL LIMIT 1`,
      (rows) => rows.length > 0,
    );
  // How many folders apart two files lie: up from one to the folder both
  // are under, then down to the other.
  const apart = (a: string, b: string) => {
    const x = path.dirname(a).split(path.sep);
    const y = path.dirname(b).split(path.sep);
    let i = 0;
    while (i < x.length && i < y.length && x[i] === y[i]) i++;
    return x.length + y.length - 2 * i;
  };
  // An old download's file, whose hash nobody read (`recordEarlier`): it
  // can't be told from a changed one, so where a person picks it, it is it.
  const neverRead = (m: Pick<Missing, "hash">) => m.hash === "";
  // Tells, for one pass over many files, whether the file at `to`, which `m`,
  // never read, would take by its size alone, is another result's: one with
  // its contents, whose own place holds no such file any more, or may be,
  // when it can't be read or that place can't be looked at.  Every recorded
  // file's hash is read once, when first asked, and a found file only where
  // another recorded one has its size.
  const anothersFile = () => {
    type Known = Pick<Missing, "result" | "volume" | "path" | "hash">;
    let known: Map<number, Array<Known>> | undefined;
    return (m: Missing, to: Spotted) =>
      Effect.gen(function* () {
        if (known === undefined) {
          const bySize = new Map<number, Array<Known>>();
          for (const { size, ...k } of yield* sql<Known & { readonly size: number }>`
            SELECT f.result, f.volume, f.path, f.hash, f.size FROM library_files f
            JOIN library_results r ON r.id = f.result
            WHERE f.hash <> '' AND r.deleted IS NULL`) {
            const there = bySize.get(size);
            if (there === undefined) bySize.set(size, [k]);
            else there.push(k);
          }
          known = bySize;
        }
        const alike = (known.get(to.size) ?? []).filter((o) => o.result !== m.result);
        if (alike.length === 0) return false;
        const h = yield* Effect.result(disk.hash(to.at));
        if (h._tag === "Failure") return true;
        for (const o of alike) {
          if (o.hash !== h.success) continue;
          // Back at that one's own place, as one that lost it may be.
          if (o.volume === to.volume && o.path === to.within) return true;
          const mount = yield* host.mountOf(o.volume);
          const there =
            mount === undefined
              ? undefined
              : yield* Effect.orElseSucceed(disk.stat(path.join(mount, o.path)), () => undefined);
          if (there?.size !== to.size) return true;
        }
        return false;
      });
  };
  // One whose drive was away as it was recorded and hasn't come back under
  // the name its path gives, which a drive renamed, or given another letter,
  // never does: its place is known (`shown`), and only a person's pick
  // says where it is now.
  const neverHere = (m: Missing) =>
    m.at === undefined && m.not_found === null && m.seen === null && neverRead(m);
  // One that only a person's pick says where it is now: its drive never came
  // back, or may not be known when it does.  No search of Arroxy's own looks for
  // it, since that drive may only be out for a moment, and a copy of the
  // person's elsewhere must not take its place.
  const pickAlone = (m: Missing) => m.forgot === true || neverHere(m);
  // Whether a pick may say where `m` is.
  const isLost = (m: Missing) => m.not_found !== null || pickAlone(m);
  // Where `m` is recorded: its place, or the one its drive's old name gives.
  const recordedAt = (m: Missing) => m.at ?? m.shown;
  // The folder a pick moved from `m`'s place, and to where, each from its
  // volume's mount point: the file's own, or, for one only a pick says of
  // (`pickAlone`), the outermost whose path from there on is the same on both
  // drives, up to the drive itself, so one pick brings back all of a
  // renamed drive, or one whose old name another took.
  const movedBy = (m: Missing, to: Spotted) => {
    let [from, into] = [path.dirname(m.path), path.dirname(to.within)];
    const alike = (a: string, b: string) =>
      clashKey(path.basename(a)) === clashKey(path.basename(b));
    if ((m.forgot === true || (m.seen === null && neverRead(m))) && alike(m.path, to.within))
      while (from !== "." && into !== "." && alike(from, into))
        [from, into] = [path.dirname(from), path.dirname(into)];
    return { from, into };
  };
  // A file found matches nothing below this size: small files share
  // contents too often to tell apart.
  const MIN_MATCH = 1024;
  // How many found files one transaction relocates.
  const WRITTEN_AT_ONCE = 100;

  // A missing file's relocation to a file found, and whether it then
  // differs from what Arroxy delivered.
  interface Relocation {
    readonly m: Missing;
    readonly to: Spotted;
    readonly by: RelocatedBy;
    readonly changed: boolean;
    // Written only where this one landed, whose result's file it is.
    readonly beside?: Relocation;
    readonly picked?: true; // by the person
  }
  // A way a found file is known to be a missing one: its relocation, or a
  // file that may be it, offered as a candidate; `unread` where its ID names
  // that file and its contents can't be read, as while another app holds it,
  // so it is likelier the missing one than any copy.
  type Matcher = (
    m: Missing,
    // `hash`: what the matcher takes the file by alone (`recordedNow`).
    free: (c: Spotted, hash?: string) => boolean,
    read: Pick<ReturnType<typeof hasher>, "hashOf" | "keyOf"> & {
      readonly looseOf: ReturnType<typeof loose>;
    },
  ) => Effect.Effect<
    Relocation | { readonly candidate: string; readonly unread?: Spotted } | undefined
  >;
  // The matchers, strongest first, each tried over every missing file
  // before the next (ARCHITECTURE.md, Library, "A missing media file
  // is searched for").
  const matchers: ReadonlyArray<Matcher> = [
    // Its file ID on its volume, confirmed by the same size and time, else
    // by its hash.  Another hash is a retag in place, then a move, only for
    // a file of its extension made no later than Arroxy last saw this one
    // at its place, a file never seen there included: the OS gives a deleted
    // file's ID to the next file made, so a later one, or one whose drive keeps
    // no time it was made, is only a candidate, and one with contents on record
    // is the file they are on record for.  On a network share any such file is
    // only a candidate: the server gives such IDs out again, and a file moved
    // there keeps the time it was made.
    (m, free, { hashOf }) =>
      Effect.gen(function* () {
        if (m.file_id === null) return undefined;
        const c = index.byIno(m.volume, inoOf(m.file_id)).find((c) => free(c));
        if (c === undefined) return undefined;
        if (c.size === m.size && c.mtime === m.mtime)
          return { m, to: c, by: "id", changed: m.changed === 1 } as const;
        const h = yield* hashOf(c);
        if (h === m.hash) return { m, to: c, by: "id", changed: false } as const;
        // Whether it was made by then, where both times are known.
        const inTime =
          c.birth === undefined || m.seen === null ? undefined : c.birth * 1000 <= m.seen;
        if (h === undefined)
          return inTime === false ? { candidate: c.at } : { candidate: c.at, unread: c };
        // A database that can't say leaves it alone.
        if (yield* Effect.orElseSucceed(onRecord(h), () => true)) return undefined;
        // By its volume, as its path may lead there through a link.
        const mount = yield* host.mountOf(c.volume);
        return inTime === true &&
          path.extname(c.at).toLowerCase() === path.extname(m.path).toLowerCase() &&
          mount !== undefined &&
          !(yield* host.onShare(mount))
          ? ({ m, to: c, by: "id", changed: true } as const)
          : { candidate: c.at };
      }),
    // Its size and hash, the copy nearest its old place first; only files
    // of its exact size are read, and none for one whose own was never read.
    (m, free, { hashOf }) =>
      Effect.gen(function* () {
        if (neverRead(m)) return undefined;
        const from = m.at ?? m.shown;
        const near = index
          .bySize(m.size)
          .filter((c) => free(c, m.hash))
          .toSorted((a, b) => apart(from, a.at) - apart(from, b.at) || (a.at < b.at ? -1 : 1));
        // Another copy's that was moved, by its time; a database that can't
        // say leaves it alone.
        const anothers = (c: Spotted) =>
          Effect.orElseSucceed(
            Effect.map(
              recordedElsewhere({ ...m, volume: c.volume }, c.at, c),
              (o) => o === "unread" || o.length > 0,
            ),
            () => true,
          );
        for (const c of near)
          if ((yield* hashOf(c)) === m.hash && (c.mtime === m.mtime || !(yield* anothers(c))))
            return { m, to: c, by: "hash", changed: false } as const;
        return undefined;
      }),
    // The item named in the tags of a file that may hold its key
    // (`mayHoldKey`), the nearest first: a retag, then a move, so it is
    // relocated as changed.  Only those files' tags are read, and none where
    // nothing reads tags.  The key names the item, not the file, so where
    // another of its item's media files of its kind may carry it, the file
    // is only a candidate.
    (m, free, { keyOf, looseOf }) =>
      Effect.gen(function* () {
        if (host.keyOf === undefined) return undefined;
        const from = m.at ?? m.shown;
        const near = [
          ...new Set([
            ...looseOf(groupOf(m.path)).filter((c) => mayHoldKey(m, c)),
            ...index.bySize(m.size),
            ...(m.file_id === null ? [] : index.byIno(m.volume, inoOf(m.file_id))),
          ]),
        ]
          .filter((c) => mayHoldKey(m, c) && free(c))
          .toSorted((a, b) => apart(from, a.at) - apart(from, b.at) || (a.at < b.at ? -1 : 1));
        for (const c of near) {
          const k = yield* keyOf(c);
          if (k?.site !== m.item_site || k.id !== m.item_id) continue;
          // A database that can't say leaves it a candidate.
          return (yield* Effect.orElseSucceed(keyShared(m), () => true))
            ? { candidate: c.at }
            : ({ m, to: c, by: "key", changed: true } as const);
        }
        return undefined;
      }),
  ];

  // Searches the index for each of `missing`, media files each on a
  // mounted volume, indexing the look-in folders first (`indexFolders`).
  // Answers each relocation the matchers found, a file found serving one
  // missing file at most; each one's candidates, the files only its file ID
  // or its name matched, never relocated; and whether a look-in folder's
  // volume or a file's stopped answering, which leaves what wasn't found
  // unknown rather than not there.  A file found is read again before it is
  // taken: one the index holds but that is now another file, or none, is
  // indexed again and the match tried again.  Under `searchLock`.
  // `byId`: those only their own file ID finds, since what is known may hold
  // a copy and not yet the file; or `asked`, a person's Find it, which goes on
  // past a file whose contents can't be read, but for the one its ID names.
  const search = (
    missing: ReadonlyArray<Missing>,
    walks: Walks,
    byId: ReadonlySet<Missing> | "asked" = new Set(),
  ) =>
    Effect.gen(function* () {
      const away = walks === "none" ? [] : yield* indexFolders(walks === "all");
      const recorded = yield* recordedNow;
      const read = { ...hasher(), looseOf: loose(recorded) };
      const { state } = read;
      const taken = new Set<string>();
      const found = new Map<Missing, Relocation>();
      // Those whose match gave no answer: another may be a copy.
      const unsure = new Set<Missing>();
      const candidates = new Map<Missing, Array<string>>();
      const offer = (m: Missing, at: string) => {
        const c = candidates.get(m) ?? [];
        if (!c.includes(at)) candidates.set(m, [...c, at]);
      };
      for (const match of matchers)
        for (const m of missing) {
          if (found.has(m) || unsure.has(m)) continue;
          if (byId !== "asked" && byId.has(m) && match !== matchers[0]) continue;
          const free = (c: Spotted, hash?: string) =>
            c.size >= MIN_MATCH && !taken.has(inoKey(c.volume, c.ino)) && !recorded(c, m, hash);
          // Its match, none where a file that may be it gave no answer.
          const matched = Effect.gen(function* () {
            const before = { ...state };
            state.offline = false;
            state.failed = false;
            const r = yield* match(m, free, read);
            const silent = state.offline || (state.failed && byId !== "asked");
            if (silent) unsure.add(m);
            state.offline ||= before.offline;
            state.failed ||= before.failed;
            return silent ? undefined : r;
          });
          let r = yield* matched;
          for (let tries = 0; r !== undefined; tries++) {
            const c = "candidate" in r ? r.unread : r.to;
            if (c === undefined) break;
            const there = yield* thereNow(c);
            const last = tries === 2;
            // No copy is taken for one its ID names that stays unread, as while
            // an app writes to it, not even by a person's Find it.
            if ("candidate" in r && (there === "ok" || (there === "stale" && last))) {
              unsure.add(m);
              break;
            }
            if (there === "ok") break;
            if (there === "offline") {
              state.offline = true;
              unsure.add(m);
            }
            r = there === "stale" && !last ? yield* matched : undefined;
          }
          if (r === undefined) continue;
          if ("candidate" in r) offer(m, r.candidate);
          else {
            taken.add(inoKey(r.to.volume, r.to.ino));
            found.set(m, r);
          }
        }
      for (const m of missing)
        if (!found.has(m))
          for (const c of index.byName(m.path))
            if (!taken.has(inoKey(c.volume, c.ino)) && !recorded(c, m)) offer(m, c.at);
      for (const m of found.keys()) candidates.delete(m);
      return {
        found,
        candidates,
        away: away.length > 0 || state.offline,
        unread: state.offline || state.failed,
      };
    });
  // Whether the file the index holds at `c.at` is still there as it
  // holds it, with its file ID, size and time (`ok`); else the index takes
  // what is there now, and `stale` says that another file or none is there;
  // `offline`, that its volume gave no answer or an error, a refusal too, so
  // the file may still be there.
  const thereNow = (c: Spotted) =>
    Effect.gen(function* () {
      const st = yield* Effect.result(disk.stat(c.at));
      if (
        st._tag === "Success" &&
        st.success !== undefined &&
        st.success.file &&
        inoOf(st.success.id) === c.ino &&
        st.success.size === c.size &&
        st.success.mtime === c.mtime
      )
        return "ok" as const;
      if (st._tag === "Failure") return "offline" as const;
      index.forget(c.at);
      yield* Effect.ignore(walkInto(c.at));
      return "stale" as const;
    });
  // One search at a time, and the index changes only under it.
  const searchLock = Semaphore.makeUnsafe(1);
  // A look: brings the index up to date for `missing`, each on a mounted
  // volume, with the names in those of `folders` walked before, and the
  // stats those that are new need.  The folders on the volumes of `missing`
  // go first, and the others are read only for one not on them.  A new
  // name's stat is read first where a missing file had that name, and there
  // only the file's own ID ends the look, since a copy may have its name;
  // else every new one's, so the matchers choose among all of them.  A
  // volume that stops answering is passed over, and the look ends once only
  // files on such are left; answers those volumes.  Under `searchLock`.
  const readNames = (missing: ReadonlyArray<Missing>, folders: ReadonlyArray<string>) =>
    Effect.gen(function* () {
      let left = missing;
      const silent = new Set<string>();
      const none = () => left.every((m) => silent.has(m.volume));
      const own = new Set(missing.map((m) => m.volume));
      const volumeOf = (f: string) => indexed.get(f)?.volume ?? "";
      const near = (f: string) => own.has(volumeOf(f));
      const volumes = new Set([...own, ...folders.map(volumeOf)]);
      for (const some of [folders.filter(near), folders.filter((f) => !near(f))]) {
        for (const f of some) {
          const was = indexed.get(f);
          if (was === undefined || silent.has(was.volume)) continue;
          const read = yield* now;
          const r = yield* Effect.result(walkInto(f, true));
          if (r._tag === "Failure") {
            if (isOffline(r.failure)) silent.add(was.volume);
          } else if (r.success === undefined) {
            index.forget(f);
            forgetNames(f);
            indexed.delete(f);
          } else indexed.set(f, { ...was, read });
          if (none()) return silent;
        }
        yield* takeNamed(volumes, left, silent);
        if (none()) return silent;
        const { found } = yield* search(left, "unread", new Set(left));
        left = left.filter((m) => !found.has(m));
        if (left.length === 0) return silent;
      }
      yield* takeNamed(volumes, undefined, silent);
      return silent;
    });
  // How many of a person's asks are at a search now (`pressing`); `calm`
  // open while none is, `pressed` while one is.
  let presses = 0;
  const calm = Latch.makeUnsafe(true);
  const pressed = Latch.makeUnsafe(false);
  // A person's ask, `ask`, under `searchLock`, which waits for no search of
  // the search fiber's: that one stops, and is taken up again after
  // (`givingWay`).
  const pressing = <A, E, R>(ask: Effect.Effect<A, E, R>) =>
    Effect.acquireUseRelease(
      Effect.sync(() => {
        presses++;
        calm.closeUnsafe();
        pressed.openUnsafe();
      }),
      () => searchLock.withPermits(1)(ask),
      () =>
        Effect.sync(() => {
          if (--presses > 0) return;
          pressed.closeUnsafe();
          calm.openUnsafe();
        }),
    );
  // Runs the search fiber's `work`, from the start again for each person's
  // ask that comes meanwhile (`pressing`), after it.
  const givingWay = <E, R>(work: Effect.Effect<void, E, R>): Effect.Effect<void, E, R> =>
    Effect.gen(function* () {
      for (;;) {
        yield* calm.await;
        const done = yield* Effect.raceFirst(
          Effect.as(work, true),
          Effect.as(pressed.await, false),
        );
        if (done) return;
      }
    });

  // Where a file recorded beside `media` goes with it, from the folder of
  // `media`'s new place: the same name with the media's stem changed, or
  // `undefined` for a name that doesn't follow the media's.
  const besideAt = (media: Relocation, e: Missing) => {
    const was = path.basename(media.m.path, path.extname(media.m.path));
    const now_ = path.basename(media.to.at, path.extname(media.to.at));
    const rel = path.relative(path.dirname(media.m.path), e.path);
    return path.basename(rel).startsWith(was)
      ? path.join(path.dirname(rel), now_ + path.basename(rel).slice(was.length))
      : undefined;
  };
  // The extras recorded beside a media file relocated: each missing one
  // found with the same name beside its new place as beside its old, the
  // media's stem changed, confirmed by its size, and its hash where it was
  // read (`neverRead`), else by being no other result's (`anothers`).
  const besideOf = (
    media: Relocation,
    recorded: typeof recordedNow,
    anothers: ReturnType<typeof anothersFile>,
  ) =>
    Effect.gen(function* () {
      if (chapterOf(media.m.part) !== undefined) return [];
      const out: Array<Relocation> = [];
      for (const e of yield* rowsOf([media.m.result])) {
        if (isMedia(e) || e.volume !== media.m.volume) continue;
        const rel = besideAt(media, e);
        if (rel === undefined) continue;
        const at = path.join(path.dirname(media.to.at), rel);
        const st = yield* Effect.result(disk.stat(at));
        if (st._tag === "Failure" || st.success === undefined || st.success.size !== e.size)
          continue;
        const v = yield* host.volumeOf(at);
        const to = spottedAt(at, v, st.success);
        if ((yield* recorded)(to, e, e.hash)) continue;
        // Its name follows the media's, and its size is all that is known.
        if (neverRead(e)) {
          if (!(yield* anothers(e, to))) out.push({ m: e, to, by: "pick", changed: false });
        } else {
          const h = yield* Effect.result(disk.hash(at));
          if (h._tag === "Success" && h.success === e.hash)
            out.push({ m: e, to, by: "hash", changed: false });
        }
      }
      return out;
    });
  const spottedAt = (
    at: string,
    v: { readonly key: string; readonly within: string },
    s: FileStat,
  ): Spotted => ({
    at,
    volume: v.key,
    within: v.within,
    size: s.size,
    mtime: s.mtime,
    id: s.id,
    ino: inoOf(s.id),
    ...(s.birth === undefined ? {} : { birth: s.birth }),
  });

  // Whether a relocation's file is still the one it matched, read now,
  // just before the write: the same file ID, size and time, and, where its
  // hash matched it, that hash read afresh; a user's pick and a match by
  // key need only the first.  A hash match costs a second read of the file, which a wrong
  // relocation would cost the user more than.  `stale` when the file is
  // another one now or none; `offline` or `failed` when its volume stopped
  // answering or answered with an error, which says nothing of the file.  The
  // hash it reads is kept (`hashes`).
  const stillMatches = (r: Relocation) =>
    Effect.gen(function* () {
      const there = yield* thereNow(r.to);
      if (there !== "ok") return there;
      const byHash =
        r.by === "hash" ||
        (r.by === "id" && !r.changed && (r.to.size !== r.m.size || r.to.mtime !== r.m.mtime));
      if (!byHash) return "ok" as const;
      const h = yield* Effect.result(disk.hash(r.to.at));
      if (h._tag === "Failure")
        return isOffline(h.failure)
          ? ("offline" as const)
          : saysNothing(h.failure)
            ? ("failed" as const)
            : ("stale" as const);
      keepHash(r.to, h.success);
      return h.success === r.m.hash ? ("ok" as const) : ("stale" as const);
    });
  // Writes each relocation in one transaction, each guarded on its row as
  // read, its result not removed, being removed (`goingAway`) nor being
  // reworked, and no other row or delivery keeping the place (`lostPlace`),
  // as a case-blind drive compares it (folded as
  // the search folds names, `clashKey`), or the file it goes to, both as
  // `recordedNow` holds them, which closes a delivery's race and another
  // search's; a row there that gives the place up loses it (`takePlace`)
  // and is searched for:
  // the file's volume and path, size and time, when it
  // was relocated and whether it changed, seen now with its identity, its
  // delivered hash kept.  A media file that isn't a chapter moves its
  // result's stem with it.  A `result` change and a new revision for each
  // result (`shownRevision`), and its lists' `.m3u` written again.  Answers
  // those that landed, and, apart, those whose file is no longer the one
  // matched (`stale`) and those whose volume stopped answering, or answered
  // with an error, as it was read again (`offline`), both from `stillMatches`.
  const writeRelocations = (all: ReadonlyArray<Relocation>) =>
    Effect.gen(function* () {
      const seen = yield* Effect.forEach(all, (r) =>
        Effect.map(stillMatches(r), (v) => [r, v] as const),
      );
      const rs = seen.filter(([, v]) => v === "ok").map(([r]) => r);
      const stale = seen.filter(([, v]) => v === "stale").map(([r]) => r);
      const offline = seen.filter(([, v]) => v === "offline" || v === "failed").map(([r]) => r);
      if (rs.length === 0) return { landed: [], stale, offline };
      const at = yield* now;
      // In one step with noting what is still to do for them, so a press
      // meanwhile leaves none of it undone.
      const { landed, lists } = yield* sql
        .withTransaction(
          Effect.gen(function* () {
            const landed = new Set<Relocation>();
            const holders = yield* holdersNow;
            for (const r of rs) {
              const { m, to } = r;
              if (goingAway.has(m.result)) continue;
              if (r.beside !== undefined && !landed.has(r.beside)) continue;
              const there = holders.at(to).filter((o) => !isSame(o, m));
              if (holders.making(to) || there.some((o) => !yieldsTo(m, o, to))) continue;
              if (r.picked !== true && holders.ofPerson(to, m)) continue;
              // `stillMatches` has just read these contents again.
              const hash = r.by === "hash" ? m.hash : undefined;
              if (holders.withId(to).some((o) => keepsFile(m, o, to, hash))) continue;
              const rows = yield* sql`UPDATE library_files SET volume = ${to.volume},
                path = ${to.within}, size = ${to.size}, mtime = ${to.mtime}, relocated = ${at},
                changed = ${r.changed ? 1 : 0}, seen = ${at}, file_id = ${to.id}, not_found = NULL
              WHERE result = ${m.result} AND volume = ${m.volume} AND path = ${m.path}
                AND size = ${m.size} AND mtime = ${m.mtime} AND not_found IS ${m.not_found}
                AND file_id IS ${m.file_id} AND changed = ${m.changed}
                AND EXISTS (SELECT 1 FROM library_results r
                  WHERE r.id = library_files.result AND r.deleted IS NULL)
                AND NOT EXISTS (SELECT 1 FROM library_files o WHERE o.result = ${m.result}
                  AND o.path = ${to.within} AND o.path <> ${m.path})
                AND NOT EXISTS (SELECT 1 FROM library_replacing x WHERE x.result = ${m.result})
                AND NOT EXISTS (SELECT 1 FROM library_making_files k WHERE k.volume = ${m.volume}
                  AND k.was = ${m.path})
              RETURNING 1`;
              if (rows.length === 0) continue;
              landed.add(r);
              yield* takePlace(m.result, to.volume, [to.within, ...there.map((o) => o.path)], at);
              holders.moved(m, to, there);
              if (isMedia(m) && chapterOf(m.part) === undefined)
                yield* sql`UPDATE library_results SET volume = ${to.volume},
                  stem = ${path.join(path.dirname(to.within), path.basename(to.within, path.extname(to.within)))}
                WHERE id = ${m.result} AND volume = ${m.volume}
                  AND stem = ${path.join(path.dirname(m.path), path.basename(m.path, path.extname(m.path)))}`;
            }
            // What a result brought back leaves on the drive only a pick speaks
            // for has lost its place (`lostPlace`), on the new one: it would
            // read offline for good, and Remove refuses such a result, but a
            // file there now that isn't known to be it is the user's.  Where
            // that drive may only be out for a moment, not before every media
            // file has left it: the others stay offline there, with their extras.
            for (const { m, to } of landed)
              if (isMedia(m) && pickAlone(m)) {
                yield* sql`UPDATE library_files
                  SET volume = ${to.volume}, not_found = ifnull(not_found, ${at}),
                    seen = ifnull(seen, ${at}), file_id = NULL
                  WHERE result = ${m.result} AND volume = ${m.volume}
                    AND ${
                      m.forgot === true
                        ? sql`NOT EXISTS (SELECT 1 FROM library_files k WHERE k.result = ${m.result}
                        AND k.volume = ${m.volume} AND k.output = 'media')`
                        : sql`seen IS NULL AND not_found IS NULL`
                    }`;
                // The result's own place goes with it, whichever of its media
                // files the pick was.
                yield* sql`UPDATE library_results SET volume = ${to.volume},
                  stem = ${to.within.slice(0, to.within.length - path.extname(to.within).length)}
                WHERE id = ${m.result} AND volume = ${m.volume}`;
              }
            const lists = new Map<string, ItemKey>();
            for (const result of new Set([...landed].map((r) => r.m.result))) {
              yield* sql`UPDATE library_results SET revision = revision + 1 WHERE id = ${result}`;
              yield* changed({ type: "result", key: result });
              for (const l of yield* markPlaylistsOf(result)) lists.set(`${l.site}/${l.id}`, l);
            }
            return { landed: [...landed], lists: [...lists.values()] };
          }),
        )
        .pipe(
          Effect.tap(({ landed, lists }) =>
            Effect.sync(() => {
              for (const r of landed) {
                checkedAt.set(r.m.result, at);
                if (isMedia(r.m)) besideDue.add(r);
              }
              for (const l of lists) listsDue.set(itemKeyOf(l), l);
            }),
          ),
          Effect.andThen((done) => Effect.as(searchDisplaced, done)),
          Effect.uninterruptible,
        );
      yield* writeDue(lists);
      for (const l of lists) listsDue.delete(itemKeyOf(l));
      return { landed, stale, offline };
    });
  // What a search a press stopped (`givingWay`) had yet to do for the files
  // it relocated, which its next pass does first: the media files whose
  // extras are to be found beside them, and the lists to write again.
  const besideDue = new Set<Relocation>();
  const listsDue = new Map<string, ItemKey>();
  // The other files of the result `media` brings back from a drive only a
  // pick speaks for (`pickAlone`), each where it would be beside it, taken
  // only at its own size and hash, or its size alone where its hash was never
  // read, then never one that may be another result's (`anothers`); none in
  // `rs`.
  const companionsOf = (
    media: Relocation,
    rs: ReadonlyArray<Relocation>,
    recorded: typeof recordedNow,
    anothers: ReturnType<typeof anothersFile>,
  ) =>
    Effect.gen(function* () {
      const out: Array<Relocation> = [];
      for (const e of yield* rowsOf([media.m.result], { every: true })) {
        if (!pickAlone(e) || e.volume !== media.m.volume) continue;
        if (rs.some((r) => r.m.result === e.result && r.m.path === e.path)) continue;
        const rel =
          (isMedia(e) ? undefined : besideAt(media, e)) ??
          path.relative(path.dirname(media.m.path), e.path);
        const at = path.join(path.dirname(media.to.at), rel);
        const st = yield* Effect.result(disk.stat(at));
        if (st._tag === "Failure" || st.success?.file !== true || st.success.size !== e.size)
          continue;
        const to = spottedAt(at, yield* host.volumeOf(at), st.success);
        if (to.volume !== media.to.volume || (yield* recorded)(to, e, e.hash)) continue;
        if (neverRead(e) && (yield* anothers(e, to))) continue;
        if (!neverRead(e) && Option.getOrUndefined(yield* Effect.option(disk.hash(at))) !== e.hash)
          continue;
        const by = neverRead(e) ? "pick" : "hash";
        out.push({ m: e, to, by, changed: false, beside: media });
      }
      return out;
    });
  // Writes the extras found beside each media file of `landed` (`besideOf`).
  const writeBeside = (landed: ReadonlyArray<Relocation>) =>
    Effect.gen(function* () {
      const anothers = anothersFile();
      const after = yield* Effect.cached(recordedNow);
      const beside = yield* Effect.forEach(landed, (r) =>
        isMedia(r.m) ? besideOf(r, after, anothers) : Effect.succeed([]),
      );
      const then = yield* writeRelocations(beside.flat());
      for (const r of landed) besideDue.delete(r);
      return then;
    });
  // Writes each relocation, then the extras found beside each media
  // file's that landed (`writeBeside`); one only a pick speaks for (`pickAlone`)
  // is written with the rest of its result's files (`companionsOf`).
  // Answers as `writeRelocations`.
  const writeWithBeside = (rs: ReadonlyArray<Relocation>) =>
    Effect.gen(function* () {
      const anothers = anothersFile();
      // Read once a pass, and only by one that finds a file beside.
      const before = yield* Effect.cached(recordedNow);
      const along = yield* Effect.forEach(rs, (r) =>
        isMedia(r.m) && pickAlone(r.m) ? companionsOf(r, rs, before, anothers) : Effect.succeed([]),
      );
      const first = yield* writeRelocations([...rs, ...along.flat()]);
      const then = yield* writeBeside(first.landed);
      return {
        landed: [...first.landed, ...then.landed],
        stale: [...first.stale, ...then.stale],
        offline: [...first.offline, ...then.offline],
      };
    });
  // As `writeWithBeside`, a few to a transaction, so no other write, no press
  // and no quit waits for a renamed folder's thousands.
  const writeInTurn = (rs: ReadonlyArray<Relocation>) =>
    Effect.gen(function* () {
      const all = {
        landed: [] as Array<Relocation>,
        stale: [] as Array<Relocation>,
        offline: [] as Array<Relocation>,
      };
      for (let i = 0; i < rs.length; i += WRITTEN_AT_ONCE) {
        const w = yield* writeWithBeside(rs.slice(i, i + WRITTEN_AT_ONCE));
        all.landed.push(...w.landed);
        all.stale.push(...w.stale);
        all.offline.push(...w.offline);
      }
      return all;
    });
  // Searches for `missing` and writes what it found.  A media file found
  // that is no longer the one matched by the time it is written, as one
  // edited in place, is searched for once more, the index and kept hash
  // now saying what is there, so a true copy elsewhere is taken in the same
  // search.  Answers each file as its last search left it, `away` when
  // either search found a volume that stopped answering, and the writes of
  // both, as `writeWithBeside` does.  `byId` as for `search`.  Under
  // `searchLock`.
  const searchAndWrite = (
    missing: ReadonlyArray<Missing>,
    walks: Walks,
    byId?: ReadonlySet<Missing> | "asked",
  ) =>
    Effect.gen(function* () {
      const s = yield* search(missing, walks, byId);
      const w = yield* writeInTurn([...s.found.values()]);
      const again = w.stale.filter((r) => s.found.get(r.m) === r);
      if (again.length === 0) return { ...s, ...w };
      const s2 = yield* search(
        again.map((r) => r.m),
        walks === "none" ? "none" : "unread",
        byId,
      );
      const w2 = yield* writeInTurn([...s2.found.values()]);
      const found = new Map(s.found);
      const candidates = new Map(s.candidates);
      for (const r of again) {
        found.delete(r.m);
        const f = s2.found.get(r.m);
        if (f !== undefined) found.set(r.m, f);
        const c = s2.candidates.get(r.m);
        if (c !== undefined) candidates.set(r.m, c);
      }
      return {
        found,
        candidates,
        away: s.away || s2.away,
        unread: s.unread || s2.unread,
        landed: [...w.landed, ...w2.landed],
        stale: [...w.stale.filter((r) => !again.includes(r)), ...w2.stale],
        offline: [...w.offline, ...w2.offline],
      };
    });

  // The search fiber's search for the media files missing on a mounted
  // volume, of `results` or of every result, relocating each it finds;
  // with `added`, the files a watch's paths just indexed, less those on
  // record (`notOnRecord`), only those whose size, file ID or name one of
  // them has, or whose key one may hold.  Those of `results` are owed a look
  // since `asked` (`lookForOwed`), and where one is due only a file's own ID
  // finds it before that: what the index holds else may be a copy.
  const searchFor = (
    results: ReadonlyArray<string> | undefined,
    added?: ReadonlyArray<Spotted>,
    asked: Micros = 0,
  ) =>
    searchLock.withPermits(1)(
      Effect.gen(function* () {
        const news = added === undefined ? undefined : yield* notOnRecord(added);
        if (news?.length === 0) return;
        const mayBe = news === undefined ? () => true : mayBeAmong(news);
        const rows = (yield* rowsOf(results)).filter((m) => isMedia(m) && mayBe(m));
        if (results === undefined) {
          // Those owed a look wait for it, but a watch may tell of one's file.
          const missing = rows.filter(
            (m) => m.at !== undefined && (added !== undefined || !owed.has(m.result)),
          );
          if (missing.length === 0) return;
          yield* indexFolders(false);
          const byId = yield* besideSilence(missing);
          // Those are owed a look too, once their drive answers.
          for (const { result } of byId) {
            if (owed.has(result)) continue;
            owed.set(result, { since: 0, searched: undefined });
            asksLeft = errorsLeft = 3;
          }
          for (const m of missing) if (owed.has(m.result)) byId.add(m);
          yield* searchAndWrite(missing, "none", byId);
          return;
        }
        for (const m of rows) owed.set(m.result, { since: asked, searched: undefined });
        const missing = rows.filter((m) => m.at !== undefined);
        if (missing.length === 0) return;
        asksLeft = errorsLeft = 3;
        const own = new Set(missing.map((m) => m.volume));
        const looked = (yield* foldersDue(missing)).length === 0;
        yield* takeNamed(own, missing);
        // A look cut short leaves names it hasn't read the stats of.
        const due = !looked || namesLeft(own);
        yield* indexFolders(false);
        const byId = due ? new Set(missing) : yield* besideSilence(missing);
        const s = yield* searchAndWrite(missing, "none", byId);
        searchedAll(
          missing.filter((m) => !byId.has(m)),
          s,
        );
      }),
    );
  // The results a file of which went missing, until a look for them
  // (`lookForOwed`): since when, and the index's version once every matcher
  // was tried on all it held and every file answered.
  const owed = new Map<string, { readonly since: Micros; searched: number | undefined }>();
  // How many more times they are looked for again as Host says a drive
  // answers, or tells of another change, until another file goes missing: a
  // share that answers slowly isn't asked over and over.
  let asksLeft = 0;
  // The same by itself, after 10 seconds, a minute and 6 minutes, where a look
  // met an error that may pass or failed as a whole: Host tells of no drive
  // that answered with one, and it was awake just now.
  let errorsLeft = 0;
  // When that look is due, where one is.
  let retryAt: Micros | undefined;
  // After a search of `missing` with every matcher, `s`.
  const searchedAll = (
    missing: ReadonlyArray<Missing>,
    s: { readonly unread: boolean; readonly offline: ReadonlyArray<unknown> },
  ) => {
    const answered = !s.unread && s.offline.length === 0;
    for (const m of missing) {
      const o = owed.get(m.result);
      if (o !== undefined) o.searched = answered ? index.version() : undefined;
    }
  };
  // No look before then: each is followed by a rest, so that files deleted
  // one after another, or many at once, keep no drive busy.
  let restUntil: Micros = 0;
  let resting = false;
  const REST_TIMES = 10;
  const REST_AT_LEAST: Micros = 10_000_000;
  // The folders the watch covered when it was last set (`runChecks`), which
  // need no look.
  let watched: ReadonlyArray<string> = [];
  // The folders a look for `missing`, results in `owed`, reads: those last
  // read before one of them went missing, which no watch covers, or with an
  // error (`unreadAt`).  A share is read for its own files alone, so a file
  // deleted on another drive never wakes a NAS; Find it reads them all.
  const foldersDue = (missing: ReadonlyArray<Missing>) =>
    Effect.gen(function* () {
      const due: Array<string> = [];
      for (const [f, { volume, read }] of indexed) {
        const failed = [...unreadAt].some((p) => isWithin(p, f));
        const of = missing.filter((m) => failed || read < (owed.get(m.result)?.since ?? 0));
        if (of.length === 0) continue;
        if (!of.some((m) => m.volume === volume)) {
          const mount = yield* host.mountOf(volume);
          if (mount === undefined || (yield* host.onShare(mount))) continue;
        }
        if (!failed && watched.length > 0) {
          const lies = yield* lyingAt(f);
          if (watched.some((w) => isWithin(lies, w))) continue;
        }
        due.push(f);
      }
      return due;
    });
  // Those of `missing` whose own drive gave no answer, one of `silent` or one
  // with a folder that didn't as it was last walked, or answered with an error
  // (`unreadAt`): their file may lie there still, so a copy elsewhere isn't
  // taken for it.
  const besideSilence = (
    missing: ReadonlyArray<Missing>,
    silent: ReadonlySet<string> = new Set(),
  ) =>
    Effect.gen(function* () {
      const out = new Set<Missing>();
      const unknown = [...silentFolders, ...unreadAt];
      if (silent.size === 0 && unknown.length === 0) return out;
      const drives = new Map<string, boolean>();
      const isBeside = (volume: string) =>
        Effect.gen(function* () {
          if (silent.has(volume)) return true;
          const mount = yield* host.mountOf(volume);
          if (mount === undefined) return true;
          const onShare = yield* host.onShare(mount);
          for (const f of unknown)
            if (isWithin(f, mount) && (yield* host.onShare(f)) === onShare) return true;
          return false;
        });
      for (const m of missing) {
        let beside = drives.get(m.volume);
        if (beside === undefined) drives.set(m.volume, (beside = yield* isBeside(m.volume)));
        if (beside) out.add(m);
      }
      return out;
    });
  // Looks for the files owed one (`readNames`), and answers `unread` where one
  // stays owed after an error that may pass and every drive answered, else
  // undefined; or how long to wait first, in µs, while the last look's rest
  // lasts.  A file stays owed while its drive isn't mounted, and where a file
  // or a folder that may be it gave no answer: it is looked for again as Host
  // says a drive answers (`asksLeft`), or with the next file to go missing,
  // never by a timer, which would wake the drive, but for a few times after
  // `unread` (`errorsLeft`).
  const lookForOwed = searchLock.withPermits(1)(
    Effect.gen(function* () {
      const rows = (yield* rowsOf([...owed.keys()])).filter(isMedia);
      const still = new Set(rows.map((m) => m.result));
      for (const r of owed.keys()) if (!still.has(r)) owed.delete(r);
      const missing = rows.filter((m) => m.at !== undefined);
      if (missing.length === 0) return undefined;
      const due = yield* foldersDue(missing);
      const own = new Set(missing.map((m) => m.volume));
      const reads =
        due.length > 0 || (yield* lookInFolders).some((f) => !indexed.has(f)) || namesLeft(own);
      const begun = yield* now;
      if (reads && begun < restUntil) return restUntil - begun;
      let silent: ReadonlySet<string> = new Set();
      if (reads) {
        silent = yield* readNames(missing, due);
        const ended = yield* now;
        restUntil = ended + Math.max(REST_AT_LEAST, REST_TIMES * (ended - begun));
      }
      const byId = yield* besideSilence(missing, silent);
      const left = missing.filter((m) => owed.get(m.result)?.searched !== index.version());
      let answered = silent.size === 0 && silentFolders.length === 0;
      let failed = unreadAt.size > 0;
      if (left.length > 0) {
        const s = yield* searchAndWrite(left, "none", byId);
        answered &&= !s.away && s.offline.length === 0;
        failed ||= s.unread;
        searchedAll(
          left.filter((m) => !byId.has(m)),
          s,
        );
      }
      for (const m of missing)
        if (silent.size === 0 && !byId.has(m) && owed.get(m.result)?.searched !== undefined)
          owed.delete(m.result);
      return answered && failed && missing.some((m) => owed.has(m.result))
        ? ("unread" as const)
        : undefined;
    }),
  );
  // What the search fiber is handed (`runSearches`): results to search
  // for; paths a watch told of; volumes whose mount changed, whose files it
  // forgets; every file not found; those a look is owed (`owed`); the files
  // nearby a pick's (`nearby`); or lists whose playlists `putRight` marked,
  // written here since a check may run inside a playlist's own write.
  // A `library_nearby` row: the folder a pick moved a file from and the one
  // it moved it to, each from its volume's mount point, and the picked file's
  // old place.
  interface NearbyRow {
    readonly from_volume: string;
    readonly from_within: string;
    readonly to_volume: string;
    readonly to_within: string;
    readonly except_within: string;
  }
  const holdsPickAlone = (volume: string) =>
    Effect.gen(function* () {
      if ((yield* host.forgotten).includes(volume)) return true;
      const rows = yield* sql`SELECT 1 FROM library_files WHERE volume = ${volume}
        AND seen IS NULL AND not_found IS NULL AND hash = '' LIMIT 1`;
      return rows.length > 0;
    });
  // The recorded asks for the files nearby a pick whose volumes are mounted
  // now, those on `volumes` only when given; from a drive only a pick speaks
  // for, those whose new one is.
  const nearbyAsks = (volumes?: ReadonlyArray<string>) =>
    Effect.gen(function* () {
      const asks: Array<SearchAsk> = [];
      for (const row of yield* sql<NearbyRow>`SELECT * FROM library_nearby`) {
        if (
          volumes !== undefined &&
          !volumes.includes(row.from_volume) &&
          !volumes.includes(row.to_volume)
        )
          continue;
        // The drive a pick brought back under another name stays away.
        const away = (yield* host.mountOf(row.from_volume)) === undefined;
        const mt = yield* host.mountOf(row.to_volume);
        if (mt === undefined || (away && !(yield* holdsPickAlone(row.from_volume)))) continue;
        const mf = (yield* host.at(row.from_volume, "", 0, false)).path;
        asks.push({
          _tag: "nearby",
          from: path.join(mf, row.from_within),
          to: path.join(mt, row.to_within),
          except: { volume: row.from_volume, at: path.join(mf, row.except_within) },
          row,
        });
      }
      return asks;
    });
  type SearchAsk =
    | { readonly _tag: "results"; readonly results: ReadonlyArray<string> }
    | {
        readonly _tag: "nearby";
        readonly from: string;
        readonly to: string;
        readonly except: { readonly volume: string; readonly at: string };
        readonly row: NearbyRow;
      }
    | { readonly _tag: "paths"; readonly paths: ReadonlyArray<string> }
    | { readonly _tag: "mounts"; readonly volumes: ReadonlyArray<string> }
    | { readonly _tag: "playlists"; readonly lists: ReadonlyArray<ItemKey> }
    | { readonly _tag: "owed" }
    | { readonly _tag: "all" };
  let searchAsks: Queue.Queue<SearchAsk> | undefined;
  const askSearch = (a: SearchAsk) => {
    if (searchAsks !== undefined) Queue.offerUnsafe(searchAsks, a);
  };
  const queueSearch = (results: Iterable<string>) => {
    const rs = [...results];
    if (rs.length > 0) askSearch({ _tag: "results", results: rs });
  };
  // Library's search fiber, beside its checks' (`runChecks`), so no check,
  // watch or mount change waits on a walk: what it was asked since its
  // last search at once, the index brought up to date first.  It gives way
  // to a person's ask (`givingWay`), and ends at once when the core quits.
  const runSearches = (q: Queue.Queue<SearchAsk>) =>
    Effect.gen(function* () {
      resting = false;
      retryAt = undefined;
      // Asks for the look owed after `wait`, unless `isDue` says it no longer is.
      const askOwedIn = (wait: Micros, isDue: () => boolean) =>
        Effect.forkChild(
          Effect.andThen(
            Effect.sleep(Duration.micros(BigInt(wait))),
            Effect.sync(() => {
              if (isDue()) askSearch({ _tag: "owed" });
            }),
          ),
        );
      for (;;) {
        const asks = yield* Queue.takeAll(q);
        const asked = yield* now;
        const volumes = asks.flatMap((a) => (a._tag === "mounts" ? a.volumes : []));
        // Once an ask, so a press meanwhile has none walked again.
        if (volumes.length > 0)
          yield* searchLock.withPermits(1)(
            Effect.sync(() => {
              for (const [f, { volume }] of indexed)
                if (volumes.includes(volume)) indexed.delete(f);
              index.forget(undefined, volumes);
              forgetNames(undefined, volumes);
            }),
          );
        // What the look for those owed one answered (`lookForOwed`); a pass
        // that fails as a whole leaves it `unread`.
        let looked: number | "unread" | undefined = "unread";
        yield* Effect.ignoreCause(
          Effect.gen(function* () {
            const lists = [
              ...asks.flatMap((a) => (a._tag === "playlists" ? a.lists : [])),
              ...listsDue.values(),
            ];
            if (lists.length > 0) {
              yield* writeDue([...new Map(lists.map((l) => [itemKeyOf(l), l])).values()]);
              for (const l of lists) listsDue.delete(itemKeyOf(l));
            }
            if (besideDue.size > 0)
              yield* Effect.ignoreCause(searchLock.withPermits(1)(writeBeside([...besideDue])), {
                log: true,
              });
            const paths = outermost(asks.flatMap((a) => (a._tag === "paths" ? a.paths : [])));
            const added = yield* searchLock.withPermits(1)(reindex(paths));
            // A pass that ends, or fails, is done with; one a quit cut short
            // stays recorded for the next start (`library_nearby`).
            const resumed = volumes.length > 0 ? yield* nearbyAsks(volumes) : [];
            for (const a of [...asks, ...resumed])
              if (a._tag === "nearby")
                yield* Effect.ignoreCause(
                  searchLock
                    .withPermits(1)(
                      Effect.gen(function* () {
                        const near = yield* nearby(
                          a.from,
                          a.to,
                          a.except,
                          yield* recordedNow,
                          false,
                        );
                        yield* writeInTurn(near);
                      }),
                    )
                    .pipe(
                      Effect.onExit((exit) =>
                        Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)
                          ? Effect.void
                          : Effect.ignore(
                              sql`DELETE FROM library_nearby
                              WHERE from_volume = ${a.row.from_volume}
                                AND from_within = ${a.row.from_within}
                                AND to_volume = ${a.row.to_volume}
                                AND to_within = ${a.row.to_within}`,
                            ),
                      ),
                    ),
                  { log: true },
                );
            const every = asks.some((a) => a._tag === "all" || a._tag === "mounts");
            const results = [
              ...new Set(asks.flatMap((a) => (a._tag === "results" ? a.results : []))),
            ];
            // First, so the search of every file leaves them to their look.
            if (results.length > 0) yield* searchFor(results, undefined, asked);
            if (every) yield* searchFor(undefined);
            if (!every && added.length > 0) yield* searchFor(undefined, added);
            looked =
              owed.size > 0 && (every || results.length > 0 || asks.some((a) => a._tag === "owed"))
                ? yield* lookForOwed
                : undefined;
          }).pipe(givingWay),
          { log: true },
        );
        if (typeof looked === "number" && !resting) {
          resting = true;
          yield* askOwedIn(looked, () => {
            resting = false;
            return true;
          });
        }
        if (looked !== "unread" || owed.size === 0 || errorsLeft === 0) continue;
        // A wait of its own, which holds up no look a file gone missing
        // meanwhile is owed; one due sooner takes its place.
        const from = yield* now;
        const at = Math.max(from + REST_AT_LEAST * 6 ** (3 - errorsLeft), restUntil);
        if (retryAt !== undefined && retryAt <= at) continue;
        errorsLeft--;
        retryAt = at;
        yield* askOwedIn(at - from, () => {
          const due = retryAt === at;
          if (due) retryAt = undefined;
          return due;
        });
      }
    });

  // A file the user picked for `m`: relocated as it is when it holds the
  // contents Arroxy delivered, else as changed, known by Arroxy's key for
  // its item when its tags hold it; `own` when `m` already
  // records it.  Why not, when it can't be.  `known`: its hash, once read.
  const pickFor = (
    m: Missing,
    file: string,
    recorded: Effect.Success<typeof recordedNow>,
    known?: string,
  ) =>
    Effect.gen(function* () {
      const not = (why: "offline" | "unreadable" | "missing" | "taken") =>
        ({ _tag: "not", why }) as const;
      const st = yield* Effect.result(disk.stat(file));
      if (st._tag === "Failure") return not(isOffline(st.failure) ? "offline" : "unreadable");
      if (st.success === undefined || !st.success.file) return not("missing");
      const to = spottedAt(file, yield* host.volumeOf(file), st.success);
      if (
        m.not_found === null &&
        m.volume === to.volume &&
        (pathKey(m.volume, m.path) === pathKey(to.volume, to.within) ||
          (m.file_id !== null && inoOf(m.file_id) === to.ino))
      )
        return { _tag: "own" } as const;
      if (recorded(to, m, m.hash, true)) return not("taken");
      const h = yield* Effect.result(known === undefined ? disk.hash(file) : Effect.succeed(known));
      if (h._tag === "Failure") return not(isOffline(h.failure) ? "offline" : "unreadable");
      const same = h.success === m.hash;
      if (!same && recorded(to, m, undefined, true)) return not("taken");
      const keyed =
        !same && host.keyOf !== undefined
          ? yield* Effect.map(
              host.keyOf(file),
              (k) => k?.site === m.item_site && k.id === m.item_id,
            )
          : false;
      return {
        _tag: "relocation",
        hash: h.success,
        r: {
          m,
          to,
          by: same ? "hash" : keyed ? "key" : "pick",
          changed: !same && !neverRead(m),
          picked: true,
        },
      } as const;
    });

  // After a pick moved `except` from folder `from` to `to`, the other
  // missing media files of every result that lay under `from`, at the same
  // relative path under `to`, each confirmed by its file ID, size and time
  // or by its size and hash, or its size alone where its hash was never
  // read: its name, its place and its size are what is known of it, so a
  // file another result may own is never taken for it (`anothersFile`).
  // Their results are checked first, so each one moved reads missing; `dry`
  // stores nothing.
  const nearby = (
    from: string,
    to: string,
    except: { readonly volume: string; readonly at: string },
    recorded: Effect.Success<typeof recordedNow>,
    dry: boolean,
  ) =>
    Effect.gen(function* () {
      const results = yield* resultsAt(
        new Map([[except.volume, (yield* host.at(except.volume, "", 0, false)).path]]),
        [from],
      );
      const gone = yield* check(results, dry);
      const anothers = anothersFile();
      const out: Array<Relocation> = [];
      for (const m of yield* rowsOf(results, { every: true, gone })) {
        const was = recordedAt(m);
        if (!isMedia(m) || !isLost(m) || (m.at === undefined && !pickAlone(m))) continue;
        if (m.volume !== except.volume || was === except.at || !isWithin(was, from)) continue;
        const at = path.join(to, path.relative(from, was));
        const st = yield* Effect.result(disk.stat(at));
        if (st._tag === "Failure" || st.success === undefined || !st.success.file) continue;
        if (st.success.size !== m.size || m.size < MIN_MATCH) continue;
        const spotted = spottedAt(at, yield* host.volumeOf(at), st.success);
        if (recorded(spotted, m, m.hash)) continue;
        if (
          m.file_id !== null &&
          spotted.volume === m.volume &&
          spotted.ino === inoOf(m.file_id) &&
          spotted.mtime === m.mtime
        )
          out.push({ m, to: spotted, by: "id", changed: m.changed === 1 });
        else if (neverRead(m)) {
          if (!(yield* anothers(m, spotted)))
            out.push({ m, to: spotted, by: "pick", changed: false });
        } else {
          const h = yield* Effect.result(disk.hash(at));
          if (h._tag === "Success" && h.success === m.hash)
            out.push({ m, to: spotted, by: "hash", changed: false });
        }
      }
      return out;
    });

  // Find it on `result` (writes.ts, `ResultW`'s `locate`), its files
  // checked first.  Without `file`, a search now for its missing media
  // files, the names in every look-in folder read again, then, for one not
  // found so, every file.  With one, resolved as a folder choice is, the user's pick (`pickFor`) for its main missing
  // media file, or, with none missing, for one only a pick speaks for
  // (`pickAlone`), or one Arroxy relocated, so a wrong relocation is
  // undone; but for the one of the result's files whose contents it holds,
  // such as another chapter; the pick's folder unless a look-in folder
  // holds it; and, once the pick is written, the files nearby, which the
  // search fiber relocates in their own time, each with its own `result`
  // change.  A dry run stores nothing, not even its check, and answers the
  // files nearby with the rest.
  const locate = (result: string, file: string | undefined, dryRun: boolean) =>
    Effect.gen(function* () {
      if (!dryRun) goingAway.delete(result);
      const gone = yield* check([result], dryRun);
      const r = (yield* sql<{ deleted: number | null }>`
        SELECT deleted FROM library_results WHERE id = ${result}`)[0];
      if (r === undefined || r.deleted !== null) return { _tag: "not_found" } as Located;
      const media = (yield* rowsOf([result], { every: true, gone })).filter(isMedia);
      const missing = media.filter((m) => m.not_found !== null);
      const answers: Array<LocatedFile> = [];
      const named = (m: Missing) => ({ result: m.result, output: m.output, from: m.shown });
      const not = (m: Missing, why: Extract<LocatedFile, { _tag: "not_located" }>["why"]) =>
        answers.push({ ...named(m), _tag: "not_located", why });
      let lookIn: string | undefined;
      const landed = yield* pressing(
        Effect.gen(function* () {
          const out: Array<Relocation> = [];
          // The user's pick, among `out`.
          let pickedR: Relocation | undefined;
          // Written under the same permit as the search, so none moves the
          // index between; one whose file changed since it was matched is
          // searched for once more (`searchAndWrite`), then not found, or,
          // for the user's pick, unreadable; one whose volume
          // stopped answering meanwhile is offline (a look-in folder
          // that didn't answer, for a search's); and one whose write was
          // refused, as another result or a delivery took the file meanwhile,
          // is said to be taken.
          const answerWrites = ({
            landed,
            stale,
            offline,
          }: {
            readonly landed: ReadonlyArray<Relocation>;
            readonly stale: ReadonlyArray<Relocation>;
            readonly offline: ReadonlyArray<Relocation>;
          }) => {
            for (const r of out)
              if (stale.includes(r))
                answers.push(
                  r === pickedR
                    ? { ...named(r.m), _tag: "not_located", why: "unreadable", file: r.to.at }
                    : { ...named(r.m), _tag: "not_located", why: "not_found" },
                );
              else if (offline.includes(r))
                answers.push(
                  r === pickedR
                    ? { ...named(r.m), _tag: "not_located", why: "offline", file: r.to.at }
                    : { ...named(r.m), _tag: "not_located", why: "folder_offline" },
                );
              else if (!landed.includes(r))
                answers.push({ ...named(r.m), _tag: "not_located", why: "taken", file: r.to.at });
            return landed;
          };
          const written = Effect.gen(function* () {
            if (dryRun) return out;
            return answerWrites(yield* writeWithBeside(out));
          });
          if (file === undefined) {
            for (const m of missing) if (m.at === undefined) not(m, "offline");
            const here = missing.filter((m) => m.at !== undefined);
            if (here.length === 0) return [];
            // The names first (`readNames`), and every file's stat again
            // only where they don't find all of them.
            const walked = [...indexed.keys()];
            if (walked.length > 0) yield* readNames(here, walked);
            const fresh =
              walked.length === 0 ||
              (yield* search(here, "unread", "asked")).found.size < here.length;
            const walks = fresh ? "all" : "unread";
            const sw = dryRun ? undefined : yield* searchAndWrite(here, walks, "asked");
            const s = sw ?? (yield* search(here, walks, "asked"));
            for (const m of here) {
              const f = s.found.get(m);
              if (f !== undefined) out.push(f);
              else {
                const candidates = s.candidates.get(m);
                answers.push({
                  ...named(m),
                  _tag: "not_located",
                  why: s.away ? "folder_offline" : "not_found",
                  ...(candidates === undefined ? {} : { candidates }),
                });
              }
            }
            return sw === undefined ? out : answerWrites(sw);
          }
          // Of several, the one the file picked has the name of.
          const name = clashKey(path.basename(file));
          const pickOf = (of: ReadonlyArray<Missing>) =>
            of.find((f) => clashKey(path.basename(f.path)) === name) ?? of[0];
          let m =
            pickOf(decidingOf(missing)) ??
            pickOf(decidingOf(media.filter(pickAlone))) ??
            pickOf(decidingOf(media.filter((f) => f.relocated !== null)));
          if (m === undefined) return [];
          if (m.at === undefined && !pickAlone(m)) {
            not(m, "offline");
            return [];
          }
          // A path that isn't a full one, once `~` and places are resolved,
          // names no file.
          const picked = yield* host.folderAt(file);
          const recorded = yield* recordedNow;
          let p: Effect.Success<ReturnType<typeof pickFor>> = path.isAbsolute(picked)
            ? yield* pickFor(m, path.normalize(picked), recorded)
            : { _tag: "not", why: "missing" };
          // What the file holds tells more than its name: another file of
          // this result, missing or relocated, is the one meant, and one
          // that is where Arroxy put it, or already there, is none.
          const hash =
            p._tag === "relocation"
              ? p.r.by === "hash"
                ? undefined
                : p.hash
              : p._tag === "not" && p.why === "taken" && media.length > 1
                ? Option.getOrUndefined(yield* Effect.option(disk.hash(path.normalize(picked))))
                : undefined;
          const held = media.filter((f) => f.hash === hash);
          if (held.length > 0) {
            const meant =
              pickOf(held.filter(isLost)) ?? pickOf(held.filter((f) => f.relocated !== null));
            const q =
              meant === undefined
                ? undefined
                : yield* pickFor(meant, path.normalize(picked), recorded, hash);
            if (meant !== undefined && meant.at === undefined && !pickAlone(meant)) {
              not(meant, "offline");
              return [];
            }
            if (meant === undefined || q === undefined || q._tag === "own")
              p = { _tag: "not", why: "taken" };
            else {
              m = meant;
              p = q;
            }
          }
          if (p._tag === "own") return [];
          if (p._tag === "not") {
            answers.push({ ...named(m), _tag: "not_located", why: p.why, file: picked });
            return [];
          }
          out.push(p.r);
          pickedR = p.r;
          // A dry run answers the files nearby as well, as it only says what
          // would be done, and so does a core whose search fiber isn't
          // running; otherwise the search fiber looks for them once the pick
          // is written, so the answer never waits on their checks.
          const moved = movedBy(m, p.r.to);
          const from = (yield* host.at(m.volume, moved.from, 0, false)).path;
          // From the drive itself, since the pick may lead there by a link.
          const mount = yield* host.mountOf(p.r.to.volume);
          const into = mount === undefined ? path.dirname(p.r.to.at) : path.join(mount, moved.into);
          const except = { volume: m.volume, at: recordedAt(m) };
          if (isLost(m) && (dryRun || searchAsks === undefined))
            out.push(...(yield* nearby(from, into, except, recorded, dryRun)));
          const dir = path.dirname(p.r.to.at);
          if (!(yield* lookInFolders).some((f) => isWithin(dir, f))) lookIn = dir;
          const done = yield* written;
          if (isLost(m) && !dryRun && searchAsks !== undefined && done.includes(p.r)) {
            const row = {
              from_volume: m.volume,
              from_within: moved.from,
              to_volume: p.r.to.volume,
              to_within: moved.into,
              except_within: m.path,
            };
            yield* sql`INSERT OR REPLACE INTO library_nearby
              (from_volume, from_within, to_volume, to_within, except_within)
              VALUES (${row.from_volume}, ${row.from_within}, ${row.to_volume},
                ${row.to_within}, ${row.except_within})`;
            askSearch({ _tag: "nearby", from, to: into, except, row });
          }
          return done;
        }),
      );
      return {
        _tag: "located",
        files: [
          ...landed
            .filter((x) => isMedia(x.m))
            .map((x): LocatedFile => ({
              ...named(x.m),
              _tag: "relocated",
              to: x.to.at,
              by: x.by,
              changed: x.changed,
            })),
          ...answers,
        ],
        ...(lookIn === undefined ? {} : { lookIn }),
      } as Located;
    }).pipe(inResult(result));

  // The results with a file on one of `volumes`, not removed.
  const resultsOn = (volumes: ReadonlyArray<string>) =>
    Effect.map(
      sql<{ result: string }>`
        SELECT DISTINCT f.result FROM library_files f
        JOIN library_results r ON r.id = f.result
        WHERE r.deleted IS NULL
          AND f.volume IN (SELECT value FROM json_each(${JSON.stringify(volumes)}))`,
      (rows) => rows.map((r) => r.result),
    );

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
      if (ready._tag === "ready") yield* begunInFolder(where, ready.volume);
      if (ready._tag === "hold") return { _tag: "hold", hold: ready.hold } as const;
      if (ready._tag === "failed")
        return {
          _tag: "failed",
          failure: folderFailure(ready, l.folder),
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
    // `at`, the file's path from its volume's mount point, with its other
    // spellings there (`spelledAt`), its time, its identity on its volume,
    // and when it was seen there.
    readonly record: (
      g: Member,
      at: {
        readonly rel: string;
        readonly places: ReadonlyArray<string>;
        readonly mtime: number;
        readonly id: string;
        readonly seen: Micros;
      },
    ) => Effect.Effect<unknown, unknown>;
    readonly recorded: Effect.Effect<unknown, unknown>;
  }
  type BesideOr = Beside | { readonly _tag: "unready"; readonly reason: NotMade["reason"] };

  // Beside a result: each file takes the stem its media file has now.
  // Beside a deleted one, or one in a folder no download goes to, nothing
  // goes: its extras are not made.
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
      const folder = path.dirname(at.path);
      const bar = yield* host.barred(folder);
      if (bar !== undefined)
        return {
          _tag: "unready",
          reason: { code: barredCode[bar], params: { path: folder } },
        } as const;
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
        record: (g, at) =>
          sql`
          INSERT OR REPLACE INTO library_files
            (result, output, part, path, volume, size, hash, mtime, arrived, seen, file_id)
          VALUES (${result}, ${g.f.output}, ${partOf(g.f)},
            ${at.rel}, ${r.volume}, ${g.size}, ${g.hash}, ${at.mtime},
            ${g.f.arrived === undefined ? null : JSON.stringify(g.f.arrived)}, ${at.seen}, ${at.id})`.pipe(
            Effect.andThen(takePlace(result, r.volume, at.places, at.seen)),
          ),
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

  // `f` as the folder `destAt` puts it in takes it: among tools, one that may
  // be a program gets another ending (`extOf`).  Asked anew whenever its
  // folder is chosen, as a user may have put a tool there since.
  const asItsFolderTakes = (f: WorkFile, destAt: (f: WorkFile) => string) =>
    isHarmless(endingOf(f))
      ? Effect.succeed(f)
      : Effect.map(host.holdsTools(path.dirname(destAt(f))), (amongTools) => ({
          ...f,
          amongTools,
        }));

  // The entries of a list in number order: by place, then by date and its
  // count, then as recorded.
  const inNumberOrder = (list: ItemKey) =>
    sql<{ leads_site: string; leads_id: string; title: string | null; duration: number | null }>`
      SELECT leads_site, leads_id, duration,
        COALESCE(english_title, title) AS title
      FROM library_entries
      WHERE list_site = ${list.site} AND list_id = ${list.id} AND is_list = 0
        AND NOT (leads_site = list_site AND leads_id = list_id)
      ORDER BY place IS NULL, place, date_day IS NULL, date_day, date_count IS NULL, date_count,
        recorded`;

  // What one write of a playlist has seen of the drives, so it asks where a
  // volume is, and what a folder holds, once however many files are there.
  const playlistLooks = () => {
    const mounts = new Map<string, string | undefined>();
    const mountOf = (volume: string) =>
      mounts.has(volume)
        ? Effect.succeed(mounts.get(volume))
        : Effect.tap(host.mountOf(volume), (m) => Effect.sync(() => void mounts.set(volume, m)));
    type Held = { readonly files: ReadonlySet<string>; readonly like: ReadonlySet<string> };
    const folders = new Map<string, Held | undefined>();
    // The files in `folder` by name, and all it holds by `clashKey`; undefined
    // when it can't be listed.
    const holds = (folder: string) =>
      folders.has(folder)
        ? Effect.succeed(folders.get(folder))
        : Effect.map(Effect.result(disk.entries(folder)), (es) => {
            const held =
              es._tag === "Failure"
                ? undefined
                : {
                    files: new Set(es.success.filter((e) => e.file).map((e) => e.name)),
                    like: new Set(es.success.map((e) => clashKey(e.name))),
                  };
            folders.set(folder, held);
            return held;
          });
    // Whether the file's record says what its folder shows, so that it needs
    // no check of its own.
    const agrees = (f: {
      readonly volume: string;
      readonly path: string;
      readonly not_found: number | null;
    }) =>
      Effect.gen(function* () {
        const mount = yield* mountOf(f.volume);
        if (mount === undefined) return true;
        const at = path.join(mount, f.path);
        const held = yield* holds(path.dirname(at));
        if (held === undefined) return false;
        const name = path.basename(at);
        return f.not_found === null ? held.files.has(name) : !held.like.has(clashKey(name));
      });
    const fileAt = (f: { readonly volume: string; readonly path: string }) =>
      Effect.flatMap(mountOf(f.volume), (mount) =>
        mount === undefined
          ? Effect.map(host.at(f.volume, f.path, 0, false), (a) => a.path)
          : Effect.succeed(path.join(mount, f.path)),
      );
    return { agrees, fileAt, stateOf: onDrives({ ...host, mountOf }).stateOf };
  };

  // The files of `kind` a playlist lists for each of `items`, by item
  // (`itemKeyOf`): its newest result's media file that is present, else one
  // that is offline, wherever it is now; a split result's chapters in order,
  // each with its title and length.  None for an item without either.
  type Listed = { readonly file: string; readonly title?: string; readonly ms?: number };
  const filesOfKind = (
    items: ReadonlyArray<ItemKey>,
    kind: string,
    looks: ReturnType<typeof playlistLooks>,
  ) =>
    Effect.gen(function* () {
      const read = sql<{
        item: number;
        result: string;
        path: string;
        volume: string;
        part: string;
        not_found: number | null;
        arrived: string | null;
        claimed: number;
      }>`
        SELECT i.key AS item, r.id AS result, f.path, f.volume, f.part, f.not_found, f.arrived,
          EXISTS (SELECT 1 FROM library_files o JOIN library_results s ON s.id = o.result
            WHERE o.volume = f.volume AND o.path = f.path AND o.result <> f.result
              AND s.deleted IS NULL) AS claimed
        FROM json_each(${JSON.stringify(items.map((i) => [i.site, i.id]))}) i
        CROSS JOIN library_results r ON r.item_site = i.value ->> 0 AND r.item_id = i.value ->> 1
          AND r.kind = ${kind} AND r.deleted IS NULL AND r.part_copy = 0
        JOIN library_files f ON f.result = r.id AND f.output = 'media'
        ORDER BY i.key, r.made DESC, r.rowid, f.path`;
      let rows = yield* read;
      // Writing a playlist is an act, which checks the files it lists first:
      // here by their folders' listings, one look for all the files in each,
      // and by a check of their own those a listing doesn't bear out, or can't:
      // where another result records the same place, whose file is there.
      const doubted = new Set<string>();
      for (const f of rows) if (f.claimed !== 0 || !(yield* looks.agrees(f))) doubted.add(f.result);
      if (doubted.size > 0) {
        yield* check([...doubted]);
        rows = yield* read;
      }
      const listed = new Map<string, ReadonlyArray<Listed>>();
      const offline = new Map<string, ReadonlyArray<Listed>>();
      for (const files of Map.groupBy(rows, (f) => f.result).values()) {
        const item = itemKeyOf(items[files[0]!.item]!);
        if (listed.has(item)) continue;
        const media = decidingOf(files);
        const state = yield* looks.stateOf({ deleted: false, media });
        if (state === "present") listed.set(item, yield* listedOf(media, looks.fileAt));
        else if (state === "offline" && !offline.has(item))
          offline.set(item, yield* listedOf(media, looks.fileAt));
      }
      return new Map([...offline, ...listed]);
    });
  // One result's files as a playlist lists them.
  const listedOf = (
    media: ReadonlyArray<{
      readonly result: string;
      readonly path: string;
      readonly volume: string;
      readonly part: string;
      readonly arrived: string | null;
    }>,
    fileAt: ReturnType<typeof playlistLooks>["fileAt"],
  ): Effect.Effect<ReadonlyArray<Listed>, unknown> =>
    Effect.gen(function* () {
      if (chapterOf(media[0]!.part) === undefined)
        return [
          { file: yield* fileAt(media.toSorted((a, b) => a.path.length - b.path.length)[0]!) },
        ];
      const record = JSON.parse(
        (yield* sql<{ record: string }>`
          SELECT record FROM library_results WHERE id = ${media[0]!.result}`)[0]?.record ?? "{}",
      ) as ResultRecord;
      return yield* Effect.forEach(media, (c) =>
        Effect.gen(function* () {
          const n = chapterOf(c.part);
          const title = record.split?.chapters.find((x) => x.number === n)?.title;
          const seconds =
            c.arrived === null
              ? undefined
              : (JSON.parse(c.arrived) as { duration?: number }).duration;
          return {
            file: yield* fileAt(c),
            ...(title === undefined || title === "" ? {} : { title }),
            ...(seconds === undefined ? {} : { ms: seconds * 1000 }),
          };
        }),
      );
    });

  // The playlist's text: extended M3U, an `#EXTINF` of each entry's length
  // in whole seconds (-1 unknown) and title, then its file's path from the
  // playlist's folder with `/` between folders, as players on every OS
  // read it.  UTF-8, which media servers assume for `.m3u`.
  // Both are taken where they lie on their volumes: the folder as given, or a
  // file recorded before its folder moved to another drive, may lead there
  // through a link.  A title is the listing's own, never a translation of it.
  const playlistText = (list: ItemKey, kind: string, dir: string) =>
    Effect.gen(function* () {
      const lies = new Map<string, string>();
      const placed = (folder: string) =>
        Effect.gen(function* () {
          const known = lies.get(folder);
          if (known !== undefined) return known;
          const at = yield* lyingAt(folder);
          lies.set(folder, at);
          return at;
        });
      const from = yield* placed(dir);
      const lines = ["#EXTM3U"];
      const looks = playlistLooks();
      const entries = (yield* inNumberOrder(list)).map((e) => ({
        ...e,
        item: { site: e.leads_site, id: e.leads_id },
      }));
      for (let i = 0; i < entries.length; i += PLAYLIST_CHUNK) {
        if (i > 0) yield* Effect.yieldNow;
        const chunk = entries.slice(i, i + PLAYLIST_CHUNK);
        const items = chunk.map((e) => e.item);
        const files = yield* filesOfKind(items, kind, looks);
        for (const e of chunk) {
          const listed = files.get(itemKeyOf(e.item)) ?? [];
          for (const l of listed) {
            const ms = listed.length > 1 ? l.ms : (e.duration ?? undefined);
            const seconds = ms === undefined ? -1 : Math.round(ms / 1000);
            const title = (
              listed.length > 1
                ? (l.title ?? path.basename(l.file, path.extname(l.file)))
                : (e.title ?? path.basename(l.file, path.extname(l.file)))
            ).replace(/[\r\n]+/g, " ");
            lines.push(`#EXTINF:${seconds},${title}`);
            const file = isWithin(l.file, from)
              ? l.file
              : path.join(yield* placed(path.dirname(l.file)), path.basename(l.file));
            lines.push(path.relative(from, file).split(path.sep).join("/"));
          }
        }
      }
      return `${lines.join("\n")}\n`;
    });

  // A list's playlists are written one at a time: each write reads what
  // Library last wrote there, which another write mustn't change meanwhile.
  // Each list has its own lock, so no list waits on another's.  `begun`
  // counts the list's writes, and `done` is the last one that settled every
  // mark it read.
  type ListWrites = { readonly lock: Semaphore.Semaphore; begun: number; done: number };
  const listWrites = new Map<string, ListWrites>();
  const writesOf = (list: ItemKey): ListWrites => {
    const key = `${list.site}/${list.id}`;
    let w = listWrites.get(key);
    if (w === undefined)
      listWrites.set(key, (w = { lock: Semaphore.makeUnsafe(1), begun: 0, done: 0 }));
    return w;
  };

  const hashText = (text: string) => createHash("sha256").update(text).digest("hex");

  const recordPlaylist = (list: ItemKey, kind: string, at: string, stem: string, hash: string) =>
    Effect.gen(function* () {
      const v = yield* host.volumeOf(path.dirname(at));
      yield* sql`INSERT OR REPLACE INTO library_playlists (list_site, list_id, kind, volume, path, stem, hash)
        VALUES (${list.site}, ${list.id}, ${kind}, ${v.key},
          ${path.join(v.within, path.basename(at))}, ${stem}, ${hash})`;
    });

  // Whether the Flatpak's sandbox keeps what is written in the folder to itself.
  const unshared = (folder: string) =>
    Effect.gen(function* () {
      const s = yield* host.folderState(folder, yield* now);
      return s._tag === "failed" && s.state === "not_shared";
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
  // Never in a folder the Flatpak's sandbox doesn't share, where it would be
  // lost: one an earlier version recorded there is made under its name in
  // `create`'s folder, once a file of the list's own names one.
  // Answers whether its mark is settled: written, unchanged, or
  // never to be written, as a name that can't fit in its folder or a first
  // playlist whose folder is gone; not while its folder's volume isn't
  // mounted or is offline, or a file system refuses the write, which leave
  // the mark for the next rewrite.  Under its list's lock (`writesOf`).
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
      if (yield* unshared(dir)) {
        if (create === undefined || !(yield* disk.exists(create.base))) return true;
        if (yield* unshared(create.dir)) return true;
        dir = create.dir;
        ours = undefined;
      }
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
          yield* disk.syncNames([s.at]);
          yield* recordPlaylist(list, kind, s.at, stem, s.hash);
          ours = { path: s.at, hash: s.hash };
        } else yield* disk.remove(from);
        yield* sql`DELETE FROM library_making_files WHERE task = ${owner} AND source = ${row.source}`;
      }
      if ((yield* disk.mkdir(dir)) === "too_long") return true;
      // The copy each write makes first has one name for the list and kind, so
      // one that a stopped write left there, or that the system made after it was
      // stopped, is known by its name and goes with the next write.
      const tmp = path.join(dir, `.arroxy-m_${hashText(owner).slice(0, 16)}.m3u`);
      const clear = Effect.ignore(disk.remove(tmp));
      yield* clear;
      const text = yield* playlistText(list, kind, dir);
      const hash = hashText(text);
      if (ours !== undefined && ours.hash === hash && (yield* disk.exists(ours.path))) return true;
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
      const placed = yield* Effect.gen(function* () {
        let made = yield* disk.createNew(tmp, text);
        // Made just now by the call of a stopped write.
        if (made === "taken") {
          yield* clear;
          made = yield* disk.createNew(tmp, text);
        }
        if (made !== "made") return made;
        return yield* placeFile(
          owner,
          g,
          (n) => path.join(dir, `${numbered(stem, n)}.m3u`),
          { list: owner },
          ours,
        ).pipe(Effect.catchDefect(() => Effect.succeed(undefined)));
      }).pipe(Effect.ensuring(clear));
      if (placed === "taken") return false;
      if (placed === undefined || placed === "too_long") return true;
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
      yield* disk.syncNames([g.at]);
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
  // to it is marked to be written again, one still due its first write too,
  // since that write may have read the library already; and the entry's own
  // list's (`made`), made where it has none.  In the caller's transaction,
  // beside what it records; answers the lists marked, which `writeDue` then writes.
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
        SELECT DISTINCT e.list_site, e.list_id FROM library_entries e
        WHERE e.leads_site = ${item.site} AND e.leads_id = ${item.id}
          AND (EXISTS (SELECT 1 FROM library_playlists p
              WHERE p.list_site = e.list_site AND p.list_id = e.list_id AND p.kind = ${kind})
            OR EXISTS (SELECT 1 FROM library_playlists_due d
              WHERE d.list_site = e.list_site AND d.list_id = e.list_id AND d.kind = ${kind}))`;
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

  // `markPlaylists` for a recorded result whose file took another path.
  const markPlaylistsOf = (result: string) =>
    Effect.gen(function* () {
      const r = (yield* sql<{
        item_site: string;
        item_id: string;
        kind: string;
        part_copy: number;
      }>`SELECT item_site, item_id, kind, part_copy FROM library_results
        WHERE id = ${result}`)[0];
      return r === undefined || r.part_copy !== 0
        ? []
        : yield* markPlaylists({ site: r.item_site, id: r.item_id }, r.kind);
    });

  // Answers once every playlist marked for each of `lists` before the call
  // is written, under its list's lock.  A write clears each mark it settled
  // unless a newer one came meanwhile, which the next write takes: marks
  // that piled up while a write ran are one write.  So a caller waits for
  // the first write begun after its call, whoever makes it, and no later
  // one, however many of the list's downloads finish meanwhile.  A write
  // refused, failed or interrupted serves nobody but its maker: the next
  // caller waiting tries again, once each.  A list whose write fails
  // otherwise, as the database refusing, keeps its marks, logged with no id,
  // since a search's holds what the person searched for, and fails
  // no delivery; a defect still dies.
  const writeDue = (lists: ReadonlyArray<ItemKey>) =>
    Effect.forEach(
      lists,
      (list) =>
        Effect.suspend(() => {
          const writes = writesOf(list);
          const awaited = writes.begun + 1;
          return writes.lock
            .withPermits(1)(
              Effect.suspend(() => {
                if (writes.done >= awaited) return Effect.void;
                const write = ++writes.begun;
                return Effect.map(writeMarked(list), (settled) => {
                  if (settled) writes.done = write;
                });
              }),
            )
            .pipe(
              Effect.catch((e) =>
                Effect.logWarning(`a ${list.site} list's playlist not written`, e),
              ),
            );
        }),
      { discard: true },
    );
  // Writes the list's marked playlists, for `writeDue`; answers whether it
  // settled every mark it read.
  const writeMarked = (list: ItemKey) =>
    Effect.gen(function* () {
      const due = yield* sql<{
        kind: string;
        marks: number;
        dir: string | null;
        base: string | null;
        second: number | null;
      }>`SELECT kind, marks, dir, base, second FROM library_playlists_due
        WHERE list_site = ${list.site} AND list_id = ${list.id}`;
      let settled = true;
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
        else settled = false;
      }
      return settled;
    });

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
      // The place is the nearest list's, under its folder or not.
      const list = m.lists?.origin.at(-1);
      const uncounted = (segs: ReadonlyArray<Segment>) =>
        segs.some((g) => g.field === "place" && g.state === "unknown");
      if (list === undefined || !(uncounted(m.name ?? []) || uncounted(m.lists?.under?.name ?? [])))
        return;
      const e = (yield* sql<{ date_day: string | null; date_count: number | null }>`
        SELECT date_day, date_count FROM library_entries
        WHERE list_site = ${list.site} AND list_id = ${list.id}
          AND leads_site = ${m.item.site} AND leads_id = ${m.item.id}`)[0];
      if (e === undefined || e.date_day === null) return;
      const walk = m.lists?.walk;
      if (walk === undefined) return yield* Effect.die(`${m.task}'s list ${list.id} has no walk`);
      return { list, day: e.date_day, counted: e.date_count !== null, walk };
    });

  // What a copy comes to over every step since the file its chain of copies
  // starts from (`of`): one no action copied, or that was cut, so it lacks what
  // the file before it held, or that is no action's copy any more, or one of
  // 1.1.0 or older.  `least` and `smaller`: the poorest its sound and its
  // picture were encoded on the way.
  interface Descent {
    readonly of: ReadonlyArray<string>;
    readonly copy: CopyFile;
    readonly steps: number;
    readonly least: number;
    readonly smaller: boolean;
  }
  // Whether an action's task `m` would only make the file of `o` again, a
  // result or a making record: a copy that starts from the same file and comes
  // to the same (`copyThrough`), in no more steps and through nothing poorer.
  // Nothing but an action's copy is one.  For one `m`, asked of each `o` in
  // turn: what each source comes to is worked out once, since an item may have
  // a thousand copies.
  const sameCopyAs = (m: Making & { readonly from: MadeFrom }) => {
    const known = new Map<string, Descent | undefined>();
    const descentOf = (id: string): Effect.Effect<Descent | undefined, unknown> =>
      Effect.gen(function* () {
        if (known.has(id)) return known.get(id);
        // A record that led back to itself would end here.
        known.set(id, undefined);
        const row = (yield* sql<{ made_from: string | null }>`
          SELECT made_from FROM library_results WHERE id = ${id} AND part_copy = 0`)[0];
        const from = row?.made_from == null ? undefined : (JSON.parse(row.made_from) as MadeFrom);
        if (from?.made === undefined || from.altered === true) return undefined;
        const d = yield* through(from.results, from.made);
        known.set(id, d);
        return d;
      });
    const through = (results: ReadonlyArray<string>, made: CopyFile) =>
      Effect.gen(function* () {
        const { section, segments } = made.source ?? {};
        const cut =
          section !== undefined || ((segments as ReadonlyArray<unknown>) ?? []).length > 0;
        const before = cut || results.length !== 1 ? undefined : yield* descentOf(results[0]!);
        return {
          of: before?.of ?? results,
          copy: before === undefined ? made : copyThrough(before.copy, made),
          steps: (before?.steps ?? 0) + 1,
          least: Math.min(before?.least ?? Infinity, made.bitrate ?? Infinity),
          smaller: before?.smaller === true || made.convert?.quality === "smaller",
        } satisfies Descent;
      });
    let mine: Descent | undefined;
    return (o: {
      readonly from?: MadeFrom;
      readonly container?: string;
    }): Effect.Effect<boolean, unknown> =>
      Effect.gen(function* () {
        if (o.from === undefined || o.from.altered === true || m.from.made === undefined)
          return false;
        const made =
          o.from.made ??
          (sameParts(o.from.results, m.from.results)
            ? yield* m.madeBefore?.(o.from.set, o.container) ?? Effect.void
            : undefined);
        if (made === undefined) return false;
        mine ??= yield* through(m.from.results, m.from.made);
        const theirs = yield* through(o.from.results, made);
        return (
          sameParts(theirs.of, mine.of) &&
          theirs.steps <= mine.steps &&
          theirs.least >= mine.least &&
          (!theirs.smaller || mine.smaller) &&
          same(theirs.copy, mine.copy)
        );
      });
  };

  // What `begin` decides, and the writes it makes once it is `started`,
  // kept apart: deciding reads the database and the drives and writes
  // nothing of Library's (Host's `ensureFolder` makes the task's folder,
  // and may record a volume it came across), so it can run outside the
  // write transaction that applies its answer.
  interface Decided {
    readonly begun: Begun;
    readonly apply: Effect.Effect<void, unknown>;
  }
  // Records who `m` is for, its item being in the library.
  const noteBy = (m: Making) =>
    Effect.gen(function* () {
      if (m.by?.own !== undefined) yield* shown.own(m.item, m.by.own, m.by.at);
      if (m.by?.entry !== undefined) yield* shown.hold(m.by.entry, m.item, m.by.at);
      if (m.by !== undefined && m.by.own === undefined && m.by.entry === undefined)
        yield* shown.unsaid(m.item);
    });
  const decide = (m: Making, at: Micros, looks: Looks): Effect.Effect<Decided, unknown> => {
    const j = onDrives(looks);
    const answer = (begun: Begun): Decided => ({
      begun,
      apply: begun._tag === "had" || begun._tag === "in_folder" ? noteBy(m) : Effect.void,
    });
    return Effect.gen(function* () {
      const duplicates = m.duplicates ?? SHIPPED_DUPLICATES;
      const mine = yield* sql<{
        folder: string;
        kind: string;
        library_type: string;
        epoch: number;
        part_copy: number;
        made_from: string | null;
      }>`SELECT folder, kind, library_type, epoch, part_copy, made_from FROM library_making WHERE task = ${m.task}`;
      const { from } = m;
      const counts = from === undefined ? undefined : sameCopyAs({ ...m, from });
      // Kept as this epoch recorded it while the copy stays the same, and at
      // the delivery, whose file is made: an edit too late to change the file,
      // or its source's remake since, stays off the record.
      const noted =
        mine[0]?.epoch === m.epoch && mine[0].made_from !== null
          ? (JSON.parse(mine[0].made_from) as MadeFrom)
          : undefined;
      const madeFrom =
        from === undefined
          ? null
          : JSON.stringify(
              noted?.made !== undefined && (m.delivers === true || same(noted.made, from.made))
                ? noted
                : from,
            );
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
            // Nor does one that waits for its own stand for those who wait for it.
            keys: [
              makingKey(m.item.site, m.item.id),
              `${makingKey(m.item.site, m.item.id)} own ${m.task}`,
            ],
            startNow: false,
            tryNow: false,
          },
        });
      // What the task itself delivered is had, whatever the duplicates
      // choice: in this epoch, before a crash cut it short, and, while it
      // holds no making record of this epoch, in an earlier one, since a
      // restart makes only what is missing.
      const ownFrom = Math.min(m.ownFrom ?? 1, m.epoch);
      const own = yield* j.ownOf(
        m,
        (epoch) => epoch === m.epoch || (!begun && (epoch ?? 0) >= ownFrom),
      );
      if (own !== undefined)
        return answer({
          _tag: "had",
          result: own.r.id,
          own: true,
          present: own.state === "present",
        });
      // An add to a result had it, in whatever state its files are, and
      // never again once it is removed.
      if (m.addsTo !== undefined) {
        const [at] = yield* sql<{ site: string; item: string; kind: string }>`
          SELECT item_site AS site, item_id AS item, kind
          FROM library_results WHERE id = ${m.addsTo}`;
        const target =
          at === undefined
            ? undefined
            : (yield* resultsOf(at.site, at.item, at.kind, true)).find((r) => r.id === m.addsTo);
        if (target === undefined || target.deleted)
          return answer({
            _tag: "failed",
            failure: { code: "source_not_found", params: { result: m.addsTo, link: m.item.link } },
          });
        return answer({
          _tag: "had",
          result: target.id,
          own: false,
          present: (yield* j.stateOf(target)) === "present",
        });
      }
      let notFound: string | undefined;
      if (duplicates !== "again" && !begun && m.partCopy !== true) {
        const { had, found } = yield* j.hadOf(
          m.item,
          m.kind,
          m.parts,
          duplicates,
          m.codec,
          counts,
          m.length,
        );
        if (had?._tag === "in_folder") {
          const mount = yield* looks.mountOf(had.file.volume);
          return answer({
            _tag: "in_folder",
            path: mount === undefined ? had.file.path : path.join(mount, had.file.path),
          });
        }
        if (had !== undefined)
          return answer({
            _tag: "had",
            result: had.r.id,
            own: had.r.task === m.task && (had.r.epoch ?? 0) >= ownFrom,
            present: had.state === "present",
          });
        notFound = found.flatMap((f) =>
          f._tag === "result" && f.state === "not_found" ? [f.r.id] : [],
        )[0];
        const others = yield* sql<{ task: string; kind: string; made_from: string | null }>`
              SELECT task, kind, made_from FROM library_making
              WHERE item_site = ${m.item.site} AND item_id = ${m.item.id} AND task <> ${m.task}
                AND part_copy = 0`;
        for (const o of others) {
          const theirs = yield* makingParts(o.task);
          if (
            counts === undefined
              ? makes(m.kind, m.parts, o.kind, theirs)
              : o.kind === m.kind &&
                sameParts(theirs, m.parts) &&
                (yield* counts(
                  o.made_from === null ? {} : { from: JSON.parse(o.made_from) as MadeFrom },
                ))
          )
            return answer({
              _tag: "hold",
              hold: {
                code: "same_parts",
                params: { task: o.task },
                since: at,
                keys: madeBy(m.item, o.task),
                startNow: false,
                tryNow: false,
              },
            });
        }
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
            keys: [daysKey(day.list)],
            startNow: false,
            tryNow: false,
          },
        });
      // The folder is fixed from `begin` (ARCHITECTURE.md, Tasks).
      const folder = m.moves === true ? m.folder : (mine[0]?.folder ?? m.folder);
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
      const ready = yield* looks.ensureFolder(where, at, m.need, m.largest);
      if (ready._tag === "ready") yield* begunInFolder(where, ready.volume);
      if (ready._tag === "hold") return answer({ _tag: "hold", hold: ready.hold });
      if (ready._tag === "failed")
        return answer({
          _tag: "failed",
          failure: folderFailure(ready, folder),
        });
      const apply = Effect.gen(function* () {
        if (placed.place !== undefined && under !== undefined)
          yield* placeListFolder(under.list, m.libraryType, folder, placed.place, at);
        if (mine.length === 0) {
          // Which tells of the item's change, the making record included.
          yield* recordItem(m.item, m.item.link, m.catalog, "keeps");
          yield* sql`
              INSERT INTO library_making (task, epoch, item_site, item_id, kind, part_copy, library_type, folder, since, lists, made_from)
              VALUES (${m.task}, ${m.epoch}, ${m.item.site}, ${m.item.id}, ${m.kind},
                ${m.partCopy === true ? 1 : 0}, ${m.libraryType}, ${folder}, ${at}, ${lists},
                ${madeFrom})`;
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
            was.made_from !== madeFrom ||
            was.folder !== folder ||
            !sameParts(yield* makingParts(m.task), m.parts)
          ) {
            yield* sql`UPDATE library_making SET kind = ${m.kind}, library_type = ${m.libraryType},
                epoch = ${m.epoch}, part_copy = ${m.partCopy === true ? 1 : 0},
                made_from = ${madeFrom}, folder = ${folder} WHERE task = ${m.task}`;
            // A name chosen in the folder it left says nothing of this one's.
            if (was.folder !== folder)
              yield* sql`UPDATE library_making SET stem = NULL, stem_volume = NULL,
                stem_number = NULL, stem_shortened = NULL WHERE task = ${m.task}`;
            yield* sql`DELETE FROM library_making_parts WHERE task = ${m.task}`;
            for (const p of m.parts)
              yield* sql`INSERT INTO library_making_parts (task, part) VALUES (${m.task}, ${p})`;
            // A task held on what this one made before may go now.
            yield* wake(makingKey(m.item.site, m.item.id));
            yield* itemChanged(m.item);
          }
        }
        yield* noteBy(m);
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
      ensureFolder: via("ensureFolder", live.ensureFolder),
      barred: via("barred", live.barred),
    };
  };

  // Checks the files of the item's results of the kind asked for (`check`),
  // under each kind they may be recorded as.
  const checkOf = (m: Pick<Making, "kind"> & { readonly item: ItemKey }, dry = false) =>
    Effect.gen(function* () {
      const results = yield* sql<{ id: string }>`
        SELECT id FROM library_results
        WHERE item_site = ${m.item.site} AND item_id = ${m.item.id}
          AND kind IN ${sql.in(kindsAs(m.kind))} AND deleted IS NULL`;
      return yield* check(
        results.map((r) => r.id),
        dry,
      );
    });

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
      // An act checks the files it judges first, outside the transaction.
      yield* checkOf(m);
      if (host.lookAgain !== undefined) yield* host.lookAgain(m.item, false);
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
    given: ReadonlyArray<WorkFile>,
    own: Effect.Effect<void, unknown> = Effect.void,
  ) =>
    Effect.gen(function* () {
      const files = [...given];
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
        for (const [i, f] of files.entries())
          files[i] = yield* asItsFolderTakes(f, (x) => b.destAt(x, 1));
        const notMade: Array<NotMade> = [];
        const delivered: Array<Moved["files"][number]> = [];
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
        // Before any takes its name, so none is ever seen there unmarked.
        if (b.link !== undefined)
          yield* host.markDownloaded(
            group.map((g) => g.at),
            b.link,
          );
        for (const g of group) {
          const f = g.f;
          const r = yield* placeFile(task, g, (n) => b.destAt(f, n), b.as, b.ours(f));
          if (r._tag === "failed") {
            notMade.push({ from: f.at, reason: r.reason });
            continue;
          }
          placed.push(g);
          delivered.push({
            output: f.output,
            path: g.at,
            renamed: r.renamed,
            ...(gotDownload(f, g.at) ? { amongTools: true } : {}),
          });
        }
        // A drive that breaks now may lose their names, so none is made,
        // as after a drive that gave no answer.
        const named = yield* Effect.result(disk.syncNames(placed.map((g) => g.at)));
        if (named._tag === "Failure") {
          if (isOffline(named.failure)) return yield* Effect.fail(named.failure);
          const reason = {
            code: "engine_error",
            params: { engine: "arroxy", output: String(named.failure) },
          };
          for (const g of placed.splice(0)) notMade.push({ from: g.f.at, reason });
          delivered.length = 0;
        }
        const ats = new Map<
          Member,
          {
            rel: string;
            places: ReadonlyArray<string>;
            mtime: number;
            id: string;
            seen: Micros;
            source: string;
          }
        >();
        const rels = new Map<Member, { readonly within: string; readonly at: string }>();
        for (const g of placed) rels.set(g, { within: yield* relOf(g.at), at: g.at });
        // A list's own files are recorded with the list, so take no place.
        const beside = b.result === undefined ? undefined : placed[0];
        const places =
          beside === undefined
            ? undefined
            : yield* spelledAt((yield* host.volumeOf(beside.at)).key, [...rels.values()]);
        for (const g of placed) {
          const rel = rels.get(g)!.within;
          ats.set(g, {
            rel,
            places: places?.(rel) ?? [],
            ...(yield* placedOf(g.at)),
            seen: yield* now,
            source: g.f.within,
          });
        }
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
        yield* searchDisplaced;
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
          notMade: given.map((f) => ({
            from: f.at,
            reason: offlineReason(path.dirname(e.path)),
          })),
        } as const),
      ),
      (e) => ("result" in to ? inResult(to.result)(e) : e),
    );

  // A save (`saveBeside`) a stop or a lost drive cut short leaves nothing: its
  // temporary file goes, and the file too, when it got its name and still holds
  // what was written, since no record says it is the result's.  Its text is
  // kept, so the next save writes it anew.  While its drive is away it waits.
  const takeBackSave = (owner: string) =>
    Effect.gen(function* () {
      for (const r of yield* sql<{ volume: string; source: string; dest: string; hash: string }>`
        SELECT volume, source, dest, hash FROM library_making_files WHERE task = ${owner}`) {
        yield* disk.remove(yield* mountOrOffline(r.volume, r.source));
        const dest = yield* mountOrOffline(r.volume, r.dest);
        if ((yield* disk.exists(dest)) && (yield* disk.hash(dest)) === r.hash)
          yield* disk.remove(dest);
      }
      yield* settle(owner);
    });
  const oneSave = Semaphore.makeUnsafe(1);
  const notSaved = (why: "offline" | "path_too_long" | "failed") => ({ _tag: "not", why }) as const;
  // Writes a small text Arroxy keeps beside a result's file and records it
  // as one more of the result's files, removed with it.  The same text is
  // written once: while its file is there as written, that is the answer.
  const saveBeside = (
    result: string,
    f: Pick<WorkFile, "output" | "suffix" | "tag"> & {
      readonly part: string;
      readonly ext: string;
    },
    text: string,
  ) =>
    Effect.gen(function* () {
      const hash = hashText(text);
      for (const r of yield* sql<{ path: string; volume: string }>`
        SELECT path, volume FROM library_files WHERE result = ${result} AND hash = ${hash}`) {
        const at = yield* host.at(r.volume, r.path, 0, true);
        if (at._tag !== "offline" && (yield* disk.exists(at.path)))
          if ((yield* disk.hash(at.path)) === hash)
            return { _tag: "saved", path: at.path, made: false } as const;
      }
      // Its moves are journaled as a task's are, under a name of its own.
      const owner = `save:${result}:${f.output}:${f.part}:${f.ext}`;
      const b = yield* besideResult(result);
      if (b._tag === "unready") return notSaved("offline");
      const dir = path.dirname(b.destAt({ ...f, parts: [], at: "", within: "" }, 1));
      if (!(yield* disk.exists(dir))) return notSaved("failed");
      // One name for all a result's saves, so whatever a stopped one left there
      // goes with the next.
      const tmp = path.join(dir, `.arroxy-m_${hashText(`save:${result}`).slice(0, 16)}`);
      const clear = Effect.ignore(disk.remove(tmp));
      return yield* Effect.gen(function* () {
        yield* takeBackSave(owner);
        yield* clear;
        const made = yield* disk.createNew(tmp, text);
        if (made !== "made") return notSaved(made === "too_long" ? "path_too_long" : "failed");
        const done = yield* deliverMore(owner, { result }, [
          { ...f, parts: [], at: tmp, within: yield* withinOf(tmp) },
        ]);
        const saved = done._tag === "delivered" ? done.files[0] : undefined;
        if (saved !== undefined) return { _tag: "saved", path: saved.path, made: true } as const;
        const code = done._tag === "delivered" ? done.notMade?.[0]?.reason.code : undefined;
        return notSaved(
          code === "folder_offline"
            ? "offline"
            : code === "path_too_long"
              ? "path_too_long"
              : "failed",
        );
      }).pipe(Effect.ensuring(clear));
    }).pipe(
      Effect.catchCause((c) =>
        isOffline(Cause.squash(c))
          ? Effect.succeed(notSaved("offline"))
          : refusedByFiles(c)
            ? Effect.succeed(notSaved("failed"))
            : Effect.failCause(c),
      ),
      // Two saves at once would share the name they write under first.
      oneSave.withPermits(1),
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
  // The errors in a row its drive gave each result's delivery, and when the
  // last is tried again.  A restart starts them over.
  const driveErrors = new Map<
    string,
    { readonly epoch: number; readonly met: number; readonly until: Micros }
  >();
  // How a result's delivery ended, an error of its drive as one to try again
  // after the next of `DRIVE_WAITS`, or past the last as given up.  One met
  // before its wait was over, as by Try now, leaves that wait as it was.
  const orDriveError = <A>(
    state: Run,
    task: string,
    files: ReadonlyArray<WorkFile>,
    exit: Exit.Exit<A, unknown>,
  ): Effect.Effect<Exit.Exit<A | Extract<Delivered, { _tag: "drive_error" }>, unknown>> =>
    Effect.gen(function* () {
      const e = Exit.isSuccess(exit) ? undefined : Cause.squash(exit.cause);
      if (!state.result || !isDriveError(e)) {
        // A drive that leaves and comes back, or a file made again, doesn't
        // start the waits over.
        const goesOn =
          Exit.isSuccess(exit) && ["offline", "missing"].includes((exit.value as Delivered)._tag);
        if (!goesOn) {
          driveErrors.delete(task);
          movedNow.delete(task);
        }
        return exit;
      }
      const output = e instanceof Error ? e.message : String(e);
      const at = yield* now;
      const last = driveErrors.get(task);
      const had = last?.epoch === state.epoch ? last : undefined;
      if (had !== undefined && at < had.until)
        return Exit.succeed({ _tag: "drive_error", until: had.until, output } as const);
      const met = had?.met ?? 0;
      const wait = DRIVE_WAITS[met];
      if (wait === undefined) {
        driveErrors.delete(task);
        movedNow.delete(task);
        const lost = unsureNames.has(task) ? yield* unsureWork(task, files) : [];
        unsureNames.delete(task);
        return Exit.succeed({ _tag: "drive_error", output, lost } as const);
      }
      driveErrors.set(task, { epoch: state.epoch, met: met + 1, until: at + wait });
      return Exit.succeed({ _tag: "drive_error", until: at + wait, output } as const);
    });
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
      undropped.delete(task);
      // Started before its wait was over, which would only try it once more.
      const wait = parked.get(task)?.fiber;
      parked.delete(task);
      if (wait !== undefined) yield* Fiber.interrupt(wait);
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
            ? lib.deliver(task, r.files, r.fetched, r.at, r.name, r.record, own, r.label)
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
          const exit = yield* Effect.flatMap(Effect.exit(body), (x) =>
            orDriveError(state, task, r?.files ?? [], x),
          );
          // Stopped before it was Library's, or by a drain: its record, if
          // any, finishes it at the next start.
          if (Exit.hasInterrupts(exit)) {
            if (runs.get(task) === state) runs.delete(task);
            return;
          }
          const end = Exit.isSuccess(exit) ? exit.value : undefined;
          // How long until it is tried again, its record kept meanwhile.
          const again =
            end?._tag === "offline"
              ? RETRY_MS
              : end?._tag === "drive_error" && end.until !== undefined
                ? Math.max(0, end.until - (yield* now)) / 1000
                : undefined;
          // Its own outcome's place, never a later run's the landing started.
          const settle = () => void (concluding.get(task) === state && concluding.delete(task));
          yield* Effect.uninterruptible(
            Effect.gen(function* () {
              // Until its record goes, no resume takes it up again.
              concluding.set(task, state);
              if (runs.get(task) === state) runs.delete(task);
              if (again === undefined) yield* dropRecord(task, epoch);
              // An outcome that holds no result for the epoch, a missing file
              // or a failure, leaves nothing in hand: a start its landing
              // causes, as the task makes the file again, runs.  A delivered
              // or held-up one stays in hand until Tasks has heard it, so a
              // start meanwhile runs no second delivery (`startDelivery`).
              if (again === undefined && end?._tag !== "delivered") settle();
              yield* landed({ task, epoch, request, exit });
            }).pipe(Effect.ignore, Effect.ensuring(Effect.sync(settle))),
          );
          // A volume that stopped answering, or a drive that reported an
          // error: the record stays, and Library tries again after a while,
          // whatever became of its task.
          if (again !== undefined) yield* retryLater(task, since, again);
        }),
      );
    });
  // The deliveries a quiet or failing drive held up, each waiting in a fiber
  // of its own (`retryLater`), which a drain interrupts.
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
  // The deliveries that ended with their record still there, as the database
  // took no write, by task, each until its record goes or another delivery
  // of the task takes it over (`run`).
  const undropped = new Map<string, symbol>();
  // Drops the record of a delivery that ended, after which whatever waits
  // on what its task makes looks again.  Where the database takes no write,
  // as on a full disk, it goes later (`undropped`).
  const dropRecord = (task: string, epoch: number): Effect.Effect<void> =>
    Effect.gen(function* () {
      yield* sql`DELETE FROM library_delivering WHERE task = ${task} AND epoch = ${epoch}`;
      for (const m of yield* sql<{ item_site: string; item_id: string }>`
        SELECT item_site, item_id FROM library_making WHERE task = ${task}`)
        yield* wake(makingKey(m.item_site, m.item_id));
      undropped.delete(task);
    }).pipe(
      Effect.catch(() => {
        const mine = Symbol();
        undropped.set(task, mine);
        return Effect.asVoid(
          Effect.forkDetach(
            Effect.andThen(
              Effect.sleep(Duration.millis(RETRY_MS)),
              Effect.suspend(() =>
                drained || undropped.get(task) !== mine ? Effect.void : dropRecord(task, epoch),
              ),
            ),
          ),
        );
      }),
    );
  // Tries a delivery its drive held up again after `within` ms, or as
  // soon as Host has seen a change since `since`, as a drive answering
  // again, unless its task delivered it meanwhile.
  const retryLater = (task: string, since: number, within = RETRY_MS): Effect.Effect<void> =>
    Effect.gen(function* () {
      if (parked.has(task) || drained) return;
      const wait: { fiber?: Fiber.Fiber<void> } = {};
      parked.set(task, wait);
      const done = Effect.sync(() => void (parked.get(task) === wait && parked.delete(task)));
      wait.fiber = yield* Effect.forkDetach(
        Effect.gen(function* () {
          yield* Effect.raceFirst(
            Effect.sleep(Duration.millis(within)),
            host.untilMountsChange(since),
          );
          yield* done;
          const again = host.mountsSeen();
          const r = (yield* sql<{ epoch: number; request: string }>`
            SELECT epoch, request FROM library_delivering WHERE task = ${task}`)[0];
          const request = r === undefined ? undefined : requestOf(r.request);
          if (r === undefined || request === undefined || drained || inHand(task)) return;
          if ("offline" in (yield* resolveRequest(request))) return yield* retryLater(task, again);
          // Its task may have begun or finished it while the drive was looked at.
          const still = yield* sql`
            SELECT 1 FROM library_delivering WHERE task = ${task} AND epoch = ${r.epoch}`;
          if (still.length === 0 || drained || inHand(task)) return;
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
  // The results a `where` names, part copies included, and only those of
  // `within` when it is given, narrowed in SQL by every field but `text`
  // (`exactly`): the conditions each query on results (`rowsSql`, a page's
  // count, `groupSql`) is written over, with the volumes not mounted now
  // (`offline`, JSON), which only a `state`, in the `where` or counted by,
  // reads from the mount table.  Results are listed newest first,
  // `[-made, -rowid]`, a place that holds as results are made: none is ever
  // deleted from the table.  `state` is `stateOf`'s rule over the stored
  // state.
  const narrowing = (
    w: ResultWhere,
    o: { readonly within?: ReadonlyArray<string> | undefined; readonly withState?: boolean },
  ) =>
    Effect.gen(function* () {
      const offline = w.state === undefined && o.withState !== true ? [] : yield* volumesOffline;
      const ids =
        o.within === undefined
          ? w.ids
          : o.within.filter((k) => w.ids === undefined || w.ids.includes(k as never));
      const json = (v: unknown) => JSON.stringify(v);
      const itemsIn = (keys: ReadonlyArray<ItemKey>) =>
        sql`(r.item_site, r.item_id) IN
          (SELECT k.value ->> 'site', k.value ->> 'id' FROM json_each(${json(keys)}) k)`;
      const held = w.list === undefined ? undefined : yield* holding()(w.list);
      // Only the filters set are in the SQL, so each can use its index.
      const conds = [
        ids === undefined ? [] : [sql`r.id IN (SELECT value FROM json_each(${json(ids)}))`],
        w.item === undefined ? [] : [itemsIn(w.item)],
        held === undefined ? [] : [itemsIn(held)],
        w.transcript === undefined ? [] : [sql.literal(transcribed(w.transcript))],
        w.gettingText === undefined
          ? []
          : [sql`r.id IN (SELECT value FROM json_each(${json(gettingText())}))`],
        w.textMissing === undefined
          ? []
          : [sql`r.id IN (SELECT result FROM library_transcript_checks WHERE batch IS NOT NULL)`],
        w.site === undefined
          ? []
          : [sql`r.item_site IN (SELECT value FROM json_each(${json([...siteKeys(w.site)])}))`],
        w.kind === undefined ? [] : [sql`r.kind IN (SELECT value FROM json_each(${json(w.kind)}))`],
        w.libraryType === undefined
          ? []
          : [sql`r.library_type IN (SELECT value FROM json_each(${json(w.libraryType)}))`],
        w.made?.after === undefined ? [] : [sql`r.made >= ${fromRfc3339(w.made.after)}`],
        w.made?.before === undefined ? [] : [sql`r.made < ${fromRfc3339(w.made.before)}`],
        w.from === undefined
          ? []
          : [
              sql`EXISTS (SELECT 1 FROM json_each(r.made_from, '$.results') f
              WHERE f.value IN (SELECT value FROM json_each(${json(w.from)})))`,
            ],
        w.gone === undefined ? [] : [sql`(i.gone IS NOT NULL) = ${w.gone ? 1 : 0}`],
        Object.entries(w.catalog ?? {}).map(([k, v]) =>
          v === null
            ? sql`NOT EXISTS (SELECT 1 FROM library_item_catalog c
                WHERE c.site = r.item_site AND c.id = r.item_id AND c.field = ${k})`
            : sql`(r.item_site, r.item_id) IN (SELECT c.site, c.id FROM library_item_catalog c
                WHERE c.field = ${k} AND c.value = ${v as string | number})`,
        ),
        w.state === undefined
          ? []
          : [
              sql`${stateSql(json(offline))} IN
        (SELECT value FROM json_each(${json(w.state)}))`,
            ],
      ].flat();
      return { conds, offline: json(offline) };
    });
  const resultsFrom = sql`FROM library_results r
      JOIN library_items i ON i.site = r.item_site AND i.id = r.item_id`;
  // The rows `conds` narrowed, newest first, from after `from` (a place in
  // that order), `limit` of them.
  const rowsSql = (
    conds: ReadonlyArray<Statement.Fragment>,
    o: { readonly from?: readonly [number, number]; readonly limit?: number },
  ) =>
    sql<{
      rowid: number;
      id: string;
      made: number;
      item_id: string;
      link: string;
      catalog: string;
    }>`
      SELECT r.rowid, r.id, r.made, r.item_id, i.link, i.catalog ${resultsFrom}
      WHERE ${sql.and([
        ...conds,
        ...(o.from === undefined ? [] : [sql`(r.made, r.rowid) < (${-o.from[0]}, ${-o.from[1]})`]),
      ])}
      ORDER BY r.made DESC, r.rowid DESC
      LIMIT ${o.limit ?? -1}`;
  // One row per set of the key columns' values (`g0`, `g1`…), none of the
  // `required` ones missing, with its count and newest result, newest
  // first; with no column, the whole set is one group.
  const groupSql = (
    conds: ReadonlyArray<Statement.Fragment>,
    cols: ReadonlyArray<Statement.Fragment>,
    required: ReadonlyArray<number>,
  ) => {
    const named = cols.map((e, i) => sql`${e} AS ${sql.literal(`g${i}`)}`);
    const names = sql.literal(["0", ...cols.map((_, i) => `g${i}`)].join(", "));
    return sql<{
      readonly [g: `g${number}`]: unknown;
      readonly n: number;
      readonly made: number;
      readonly newest: string;
      readonly item_site: string;
      readonly item_id: string;
    }>`
      SELECT * FROM (
        SELECT *, count(*) OVER (PARTITION BY ${names}) AS n,
          row_number() OVER (PARTITION BY ${names} ORDER BY made DESC, at DESC) AS nth
        FROM (
          SELECT ${named.reduce((a, b) => sql`${a}, ${b}`, sql`0 AS g_`)}, r.made, r.rowid AS at,
            r.id AS newest, r.item_site, r.item_id
          ${resultsFrom}
          WHERE ${sql.and(conds)})
        WHERE ${sql.literal(["1", ...required.map((i) => `g${i} IS NOT NULL`)].join(" AND "))})
      WHERE nth = 1
      ORDER BY made DESC, at DESC`;
  };
  // A catalog field of a result's item, as SQL over `r`; null when it has none.
  const catalogValue = (field: string) =>
    sql`(SELECT c.value FROM library_item_catalog c
      WHERE c.site = r.item_site AND c.id = r.item_id AND c.field = ${field})`;
  // Whether a `where` has fixed a grouping level, so its results are
  // browsed past it: one value of a site, or any value, null too, of its
  // first catalog field.
  const pinned = (l: GroupLevel, w: ResultWhere) =>
    l.from === "site" ? w.site?.length === 1 : w.catalog?.[l.from[0]!] !== undefined;
  const levelAt = (t: LibraryType, w: ResultWhere) => groupLevelsOf(t).find((l) => !pinned(l, w));
  // A key results are counted by, whole, for a `where` and the volumes not
  // mounted now (`offline`): the SQL columns of its value over `r` (a result)
  // and `i` (its item), which of them a group needs, how a group's values
  // read as the group's `key` and `levels`, and a `where` narrowed to a
  // group, which finds exactly the results counted in it.
  const resultKey = (k: ResultKey, offline: string, w: ResultWhere) => {
    const listed = (
      col: Statement.Fragment,
      value: (v: unknown) => string | number | boolean = (v) => v as string | number,
      narrow: (w0: ResultWhere, v: unknown) => ResultWhere = (w0, v) => ({ ...w0, [k]: [v] }),
    ) => ({
      cols: [col],
      required: [0],
      read: (v: ReadonlyArray<unknown>): KeyRead => ({ key: { [k]: value(v[0]) } }),
      narrow: (w0: ResultWhere, v: ReadonlyArray<unknown>) => narrow(w0, v[0]),
    });
    if (k.startsWith("catalog.")) {
      const field = k.slice("catalog.".length);
      return listed(catalogValue(field), undefined, (w0, v) => ({
        ...w0,
        catalog: { ...w0.catalog, [field]: v as string | number },
      }));
    }
    switch (k) {
      case "state":
        return listed(stateSql(offline));
      case "kind":
        return listed(sql`r.kind`);
      case "libraryType":
        return listed(sql`r.library_type`);
      case "site":
        return listed(sql`r.item_site`);
      case "gone":
        return listed(
          sql`(i.gone IS NOT NULL)`,
          (v) => v === 1,
          (w0, v) => ({ ...w0, gone: v as boolean }),
        );
      default: {
        // The first level of a result's library type that `w` has not
        // fixed: its type, which of the level's fields gave its value (-1
        // for none, a group of its own), and the value.  A type with no level
        // left has no type column, so is in no group.
        const types = libraryTypes.filter((t) => levelAt(t, w) !== undefined);
        const per = (pick: (l: GroupLevel) => Statement.Fragment) =>
          types.length === 0
            ? sql`NULL`
            : sql`(CASE r.library_type ${types.reduce(
                (a, t) => sql`${a} WHEN ${t} THEN ${pick(levelAt(t, w)!)}`,
                sql``,
              )} END)`;
        const fields = (l: GroupLevel) =>
          l.from === "site" ? [sql`r.item_site`] : l.from.map((f) => catalogValue(f));
        return {
          cols: [
            sql`(CASE WHEN r.library_type IN (SELECT value FROM json_each(${JSON.stringify(types)}))
              THEN r.library_type END)`,
            per(
              (l) =>
                sql`(CASE ${fields(l).reduce(
                  (a, f, i) => sql`${a} WHEN ${f} IS NOT NULL THEN ${i}`,
                  sql``,
                )} ELSE -1 END)`,
            ),
            per(
              (l) =>
                sql`COALESCE(${fields(l).reduce((a, f, i) => (i === 0 ? f : sql`${a}, ${f}`))}, NULL)`,
            ),
          ],
          required: [0],
          read: (v: ReadonlyArray<unknown>): KeyRead => {
            const t = v[0] as LibraryType;
            return {
              levels: {
                libraryType: t,
                levels: [
                  { level: levelAt(t, w)!.level, value: (v[2] ?? null) as string | number | null },
                ],
              },
            };
          },
          narrow: (w0: ResultWhere, v: ReadonlyArray<unknown>): ResultWhere => {
            const t = v[0] as LibraryType;
            const l = levelAt(t, w)!;
            const base = { ...w0, libraryType: [t] };
            if (l.from === "site") return { ...base, site: [v[2] as never] };
            const via = Number(v[1]);
            return {
              ...base,
              catalog: {
                ...w0.catalog,
                ...Object.fromEntries(
                  l.from.flatMap((f, i) =>
                    via < 0 || i < via ? [[f, null]] : i === via ? [[f, v[2]]] : [],
                  ),
                ),
              },
            };
          },
        };
      }
    }
  };
  // The volumes holding a recorded file, each found by a step past the one
  // before in the index by path: a DISTINCT reads every file's row of it.
  const volumesHeld = Effect.map(
    sql<{ volume: string }>`WITH RECURSIVE v(volume) AS (
        SELECT min(volume) FROM library_files
        UNION ALL SELECT (SELECT min(volume) FROM library_files WHERE volume > v.volume)
          FROM v WHERE v.volume IS NOT NULL)
      SELECT volume FROM v WHERE volume IS NOT NULL`,
    (rows) => rows.map((r) => r.volume),
  );
  // The volumes holding a recorded file that aren't mounted now.
  const volumesOffline = Effect.gen(function* () {
    const out: Array<string> = [];
    for (const volume of yield* volumesHeld)
      if ((yield* host.mountOf(volume)) === undefined) out.push(volume);
    return out;
  });
  // A result `r`'s state in SQL, by `stateOf`'s rule over its media files
  // (`mediaOf`: a split one's chapters alone) as their last check found
  // them, `offline` naming the volumes not mounted now.
  const stateSql = (offline: string) => {
    const media = sql`f.result = r.id AND f.output = 'media'
      AND (f.part GLOB ${`${CHAPTER}*`} OR NOT EXISTS (SELECT 1 FROM library_files c
        WHERE c.result = r.id AND c.output = 'media' AND c.part GLOB ${`${CHAPTER}*`}))`;
    return sql`(CASE
      WHEN r.deleted IS NOT NULL THEN 'deleted'
      WHEN NOT EXISTS (SELECT 1 FROM library_files f WHERE ${media}) THEN 'not_found'
      WHEN EXISTS (SELECT 1 FROM library_files f WHERE ${media} AND f.not_found IS NOT NULL
        AND f.volume NOT IN (SELECT value FROM json_each(${offline})))
        THEN 'not_found'
      WHEN EXISTS (SELECT 1 FROM library_files f WHERE ${media}
        AND f.volume IN (SELECT value FROM json_each(${offline})))
        THEN 'offline'
      ELSE 'present' END)`;
  };
  // The stretches of its item a result's file holds, `kept` absent for the
  // whole; undefined where nobody can say, as of a file made from several.
  const stretchesOf = (
    id: string,
  ): Effect.Effect<{ readonly kept?: ResultRecord["holds"] } | undefined, unknown> =>
    Effect.gen(function* () {
      const [r] = yield* sql<{ record: string; made_from: string | null }>`
        SELECT json_object('cut', json_extract(record, '$.cut'), 'holds', json_extract(record, '$.holds'))
          AS record, made_from FROM library_results WHERE id = ${id}`;
      if (r === undefined) return undefined;
      const { cut, holds } = JSON.parse(r.record) as {
        readonly cut: ResultRecord["cut"] | null;
        readonly holds: ResultRecord["holds"] | null;
      };
      if (holds != null) return { kept: holds };
      const own = cut?.kept ?? keptOf(cut ?? {});
      if (r.made_from === null) return own === undefined ? {} : { kept: own };
      // A copy from before `holds`: known while its source is whole, since
      // one cut may have been cut after the copy was made.
      const { results } = JSON.parse(r.made_from) as MadeFrom;
      const source = results.length === 1 ? yield* stretchesOf(results[0]!) : undefined;
      if (source === undefined || source.kept !== undefined) return undefined;
      const kept = through(source.kept, own);
      return kept === undefined ? {} : { kept };
    });
  // What a reading of a result's transcript is placed by.
  const heldOf = (id: string) =>
    Effect.gen(function* () {
      const [r] = yield* sql<{ starts: string }>`
        SELECT (SELECT json_group_array(json_extract(c.value, '$.start'))
          FROM json_each(record, '$.chapters') c) AS starts
        FROM library_results WHERE id = ${id}`;
      const chapters = r === undefined ? [] : (JSON.parse(r.starts) as ReadonlyArray<number>);
      return { ...(yield* stretchesOf(id)), chapters } satisfies Held as Held;
    });
  const ownerOf = (of: FileOwner): Owner =>
    of._tag === "result" ? { result: of.id } : { found: of.id };
  // Whether a file still has a record a text can be kept with.
  const keepsTexts = (of: FileOwner) =>
    Effect.map(
      of._tag === "result"
        ? sql`SELECT 1 FROM library_results WHERE id = ${of.id} AND deleted IS NULL`
        : sql`SELECT 1 FROM library_found WHERE id = ${of.id}`,
      (rows) => rows.length > 0,
    );
  // The checksum noted of a found file's sound; null where none is.
  const soundNoted = (of: FileOwner) =>
    Effect.map(
      sql<{ sound: string | null }>`SELECT sound FROM library_found
        WHERE id = ${of._tag === "found_file" ? of.id : null}`,
      (rows) => rows[0]?.sound ?? null,
    );
  const noteSound = (of: FileOwner, sound: string | undefined) =>
    of._tag === "result" || sound === undefined
      ? Effect.void
      : Effect.asVoid(sql`UPDATE library_found SET sound = ${sound} WHERE id = ${of.id}`);
  // Tells clients that a file's transcripts changed.
  const textChanged = (of: FileOwner) =>
    Effect.gen(function* () {
      if (of._tag === "result") {
        yield* sql`UPDATE library_results SET revision = revision + 1 WHERE id = ${of.id}`;
        return yield* changed({ type: "result", key: of.id });
      }
      const [item] = yield* sql<ItemKey>`SELECT item_site AS site, item_id AS id
        FROM library_found WHERE id = ${of.id} AND item_site IS NOT NULL`;
      if (item !== undefined) yield* itemChanged(item);
    });
  // Of how many cut files a search looks into what is left.
  const CUT_LOOKED_INTO = 300;
  // The results whose transcript says `words` in what their files hold; of
  // more cut ones than that, in what was cut from them too.  Why: a look takes
  // up to a millisecond a file, seconds for thousands, and among so many that
  // say it, nobody misses the place that was cut.
  const saying = (words: string) =>
    Effect.gen(function* () {
      const said = yield* transcripts.matching(words);
      if (said === undefined || said.size === 0) return said;
      // Only a file something was cut from may lack what its item says.
      const cut = yield* sql<{ id: string }>`SELECT id FROM library_results
        WHERE id IN (SELECT value FROM json_each(${JSON.stringify([...said.keys()])}))
          AND (made_from IS NOT NULL OR record ->> '$.cut.section' IS NOT NULL
            OR record ->> '$.cut.segments' IS NOT NULL OR record ->> '$.cut.kept' IS NOT NULL)`;
      if (cut.length > CUT_LOOKED_INTO) return said;
      const placed = (yield* Effect.forEach(cut, ({ id }) =>
        Effect.map(heldOf(id), (held) => ({ id, held })),
      )).filter((r) => r.held.kept !== undefined);
      const still = yield* transcripts.saying(placed, words);
      const out = new Map(said);
      for (const { id } of placed) if (!still.has(id)) out.delete(id);
      return out;
    });
  // What may say something of these items: their results, and the person's own
  // files of them, newest first, a clip or some parts alone after the rest.
  const filesOfItems = (items: ReadonlyArray<ItemKey>) => {
    const keys = JSON.stringify(items.map((i) => [i.site, i.id]));
    return sql<{ site: string; item: string; id: string; found: 0 | 1 }>`
      WITH asked (site, id) AS (SELECT value ->> '$[0]', value ->> '$[1]' FROM json_each(${keys}))
      SELECT a.site, a.id AS item, r.id, 0 AS found, r.made AS at, r.part_copy AS part FROM asked a
        CROSS JOIN library_results r ON r.item_site = a.site AND r.item_id = a.id
        WHERE r.deleted IS NULL
      UNION ALL SELECT a.site, a.id, f.id, 1, f.since, 0 FROM asked a
        CROSS JOIN library_readable_files f ON f.item_site = a.site AND f.item_id = a.id
      ORDER BY part, at DESC`;
  };
  // The items whose files say `text`, each with its place (library-page.ts).
  const itemsSaying = (text: string, places: ReadonlyArray<"transcript" | "description">) =>
    Effect.gen(function* () {
      const out = new Map<string, readonly [number, number]>();
      if (!searchesSaid) return out;
      const spoken = places.includes("transcript") ? yield* saying(text) : undefined;
      const described = places.includes("description")
        ? yield* transcripts.describing(text)
        : undefined;
      for (const [tier, found] of [
        [1, spoken],
        [2, described],
      ] as const) {
        if (found === undefined || found.size === 0) continue;
        const of = yield* sql<ItemKey & { owner: string }>`
          SELECT r.item_site AS site, r.item_id AS id, r.id AS owner FROM json_each(${JSON.stringify([...found.keys()])}) k
            CROSS JOIN library_results r ON r.id = k.value WHERE r.deleted IS NULL
          UNION ALL SELECT f.item_site, f.item_id, f.id FROM json_each(${JSON.stringify([...found.keys()])}) k
            CROSS JOIN library_found f ON f.id = k.value WHERE f.item_site IS NOT NULL`;
        for (const o of of) {
          const key = itemKeyOf(o);
          const rank = found.get(o.owner)!;
          const had = out.get(key);
          if (had === undefined || (had[0] === tier && rank < had[1])) out.set(key, [tier, rank]);
        }
      }
      return out as ReadonlyMap<string, readonly [number, number]>;
    });
  // Whether a row SQL narrowed holds the `text` a `where` asks, with its
  // place in the set's order; undefined when it asks none.  `text` looks in
  // the result's id and the item's id, link and catalog fields that are
  // text (title, artist, album…), ignoring case as JavaScript folds it,
  // which SQLite's `lower` does for ASCII alone, then in the words its
  // transcripts say, then in its description's (transcripts.ts).  With `textIn`,
  // in those of the three alone.
  const exactly = (w: ResultWhere) =>
    Effect.gen(function* () {
      if (w.text === undefined) return undefined;
      const t = w.text.toLowerCase();
      const looks = (place: "name" | "transcript" | "description") =>
        w.textIn?.includes(place) ?? true;
      const said = searchesSaid && looks("transcript") ? yield* saying(w.text) : undefined;
      const described =
        searchesSaid && looks("description") ? yield* transcripts.describing(w.text) : undefined;
      return (r: {
        readonly rowid: number;
        readonly id: string;
        readonly made: number;
        readonly item_id: string;
        readonly link: string;
        readonly catalog: string;
      }): ResultPlace | undefined => {
        const catalog = catalogOf(r.catalog) as { readonly [k: string]: unknown };
        const fields = Object.values(catalog).filter((v) => typeof v === "string");
        if (
          looks("name") &&
          (meant(t, [r.item_id, r.link], r.id) ||
            fields.some((h) => (h as string).toLowerCase().includes(t)))
        )
          return [0, 0, -r.made, -r.rowid];
        for (const [n, found] of [said, described].entries()) {
          const rank = found?.get(r.id);
          if (rank !== undefined) return [n + 1, rank, -r.made, -r.rowid];
        }
        return undefined;
      };
    });
  const before = (a: ResultPlace, b: ResultPlace) => {
    for (let i = 0; i < Math.min(a.length, b.length); i++)
      if (a[i] !== b[i]) return a[i]! < b[i]! ? -1 : 1;
    return a.length - b.length;
  };
  // The rows SQL narrowed that `exact` keeps, in the set's order.
  const placedIn = <R extends { readonly id: string }>(
    rows: ReadonlyArray<R>,
    exact: (r: R) => ResultPlace | undefined,
  ) =>
    rows
      .flatMap((r) => {
        const at = exact(r);
        return at === undefined ? [] : [{ id: r.id, at }];
      })
      .sort((a, b) => before(a.at, b.at));
  // The results a `where` names, in the set's order, and only those of
  // `within` when it is given.
  const selectResults = (
    w: ResultWhere,
    within?: ReadonlyArray<string>,
  ): Effect.Effect<ReadonlyArray<string>, unknown> =>
    Effect.gen(function* () {
      const rows = yield* rowsSql((yield* narrowing(w, { within })).conds, {});
      const exact = yield* exactly(w);
      return exact === undefined ? rows.map((r) => r.id) : placedIn(rows, exact).map((r) => r.id);
    });
  // A page of the results a `where` names, in the set's order: up to
  // `limit` of them after `from`, the place a page token names, with the
  // last one's place when more follow; the first page, with no `from`, also
  // says how many the set holds.  Without `text` a page reads only its own
  // rows and SQL counts the set, a `state` and `catalog` too, reading no
  // file; with `text`, the rows SQL narrowed are read, all of them, since a
  // transcript's relevance orders them.  `not_a_page` for a place of
  // another order.  Relevance moves as transcripts are recorded, so a page
  // after one may repeat or skip a result found only by its transcript.
  const pageResults = (
    w: ResultWhere,
    from: ResultPlace | undefined,
    limit: number,
  ): Effect.Effect<
    | {
        readonly keys: ReadonlyArray<string>;
        readonly last?: ResultPlace;
        readonly total?: number;
      }
    | "not_a_page",
    unknown
  > =>
    Effect.gen(function* () {
      const width = w.text === undefined ? 2 : 4;
      if (from !== undefined && from.length !== width) return "not_a_page" as const;
      const { conds } = yield* narrowing(w, {});
      const exact = yield* exactly(w);
      if (exact !== undefined) {
        const placed = placedIn(yield* rowsSql(conds, {}), exact);
        const after = from === undefined ? placed : placed.filter((p) => before(p.at, from) > 0);
        const shown = after.slice(0, limit);
        const last = shown.at(-1);
        return {
          keys: shown.map((p) => p.id),
          ...(after.length > shown.length && last !== undefined ? { last: last.at } : {}),
          ...(from !== undefined ? {} : { total: placed.length }),
        };
      }
      const rows = yield* rowsSql(conds, {
        ...(from === undefined ? {} : { from: from as readonly [number, number] }),
        limit: limit + 1,
      });
      const shown = rows.slice(0, limit);
      const last = shown.at(-1);
      return {
        keys: shown.map((r) => r.id),
        ...(rows.length > limit && last !== undefined
          ? { last: [-last.made, -last.rowid] as const }
          : {}),
        ...(from !== undefined
          ? {}
          : {
              total: (yield* sql<{ n: number }>`
                SELECT count(*) AS n ${resultsFrom} WHERE ${sql.and(conds)}`)[0]!.n,
            }),
      };
    });

  // Find it's actions on a result: its search, and the file the user
  // points at, which the client puts in the slot (`pick_result_file`).
  const findIt = (ref: { readonly _tag: string; readonly id: string }) => [
    {
      code: "find_it",
      message: actions.find_it.message,
      call: { _tag: "edit", batch: [{ ref, patch: { locate: {} } }] },
    },
    {
      code: "pick_result_file",
      message: actions.pick_result_file.message,
      call: { _tag: "edit", batch: [{ ref, patch: { locate: {} } }] },
      slots: [{ at: ["batch", 0, "patch", "locate", "file"], need: "file" }],
    },
  ];
  // The results a `where` names, counted by `by`'s keys: one group per set
  // of values, each with its count, its newest result and the set narrowed
  // to its values, newest first by that result.  A result missing a key's
  // value, such as a catalog field its item lacks, is in no group, but a
  // level's missing value is a group of its own (`levels`: the first level
  // of its library type the `where` has not fixed, ARCHITECTURE.md).  A
  // `text` search narrows first, as a page does.
  const groupResults = (w: ResultWhere, by: ReadonlyArray<ResultKey>) =>
    Effect.gen(function* () {
      const n = yield* narrowing(w, { withState: by.includes("state") });
      const exact = yield* exactly(w);
      const found =
        exact === undefined
          ? n.conds
          : [
              ...n.conds,
              sql`r.id IN (SELECT value FROM json_each(${JSON.stringify(
                placedIn(yield* rowsSql(n.conds, {}), exact).map((p) => p.id),
              )}))`,
            ];
      const keys = by.map((k) => resultKey(k, n.offline, w));
      const starts = keys.map((_, i) => keys.slice(0, i).reduce((a, k) => a + k.cols.length, 0));
      const rows = yield* groupSql(
        found,
        keys.flatMap((k) => k.cols),
        keys.flatMap((k, i) => k.required.map((r) => starts[i]! + r)),
      );
      return rows.map((g) => {
        const values = keys.map((k, i) => k.cols.map((_, c) => g[`g${starts[i]! + c}` as const]));
        const read = keys.map((k, i) => k.read(values[i]!));
        const levels = read.find((r) => r.levels !== undefined)?.levels;
        return {
          key: Object.assign({}, ...read.map((r) => r.key)) as { readonly [k: string]: unknown },
          ...(levels === undefined ? {} : { levels }),
          count: g.n,
          where: keys.reduce((w0, k, i) => k.narrow(w0, values[i]!), w),
          newest: {
            result: g.newest,
            item: { site: g.item_site, id: g.item_id },
            made: rfc3339(g.made as Micros),
          },
        };
      });
    });

  const lib = {
    // Lists and their entries (see that section).
    ...listsOwn,
    deliveredUnder,
    listFolders,
    // Tells the hub, once committed, that something an entry's record
    // reads beside its row changed, as a decision about it.
    entryChanged,

    // Whether `begin` would answer `had` for the next epoch of a task, its own
    // file or another's, so that it makes no media: it looks for the files
    // first, as `begin` does; `dry` stores nothing.
    wouldHave: (
      m: Pick<
        Making,
        "task" | "kind" | "parts" | "duplicates" | "codec" | "partCopy" | "length"
      > & {
        readonly item: ItemKey;
        readonly ownFrom: number;
      },
      dry: boolean,
    ): Effect.Effect<boolean, unknown> =>
      Effect.gen(function* () {
        const gone = yield* checkOf(m, dry);
        const there = (r: Found) => !r.media.some((f) => gone.has(`${r.id}\0${f.path}`));
        const own = yield* ownOf(m, (epoch) => (epoch ?? 0) >= m.ownFrom);
        if (own !== undefined && there(own.r)) return true;
        const duplicates = m.duplicates ?? SHIPPED_DUPLICATES;
        if (duplicates === "again" || m.partCopy === true) return false;
        const left =
          (yield* host.lookAgain?.(m.item, dry) ?? Effect.succeed(undefined)) ?? new Set();
        const { had } = yield* hadOf(
          m.item,
          m.kind,
          m.parts,
          duplicates,
          m.codec,
          undefined,
          m.length,
        );
        return (
          had !== undefined &&
          (duplicates === "skip_ever_had" ||
            (had._tag === "result" ? there(had.r) : !left.has(had.file.id)))
        );
      }),

    // How things came, what each list holds, and where each item shows
    // (shown.ts).  `settleShown` is for the daemon's start, before anything
    // records a result.
    isOwn: shown.isOwn,
    // `own` with a `link` records the item first when no probe gave it yet.
    own: (item: ItemKey, why: Own, at: Micros, link?: string): Effect.Effect<void, unknown> =>
      sql.withTransaction(
        Effect.andThen(
          link === undefined ? Effect.void : recordNew(item, link),
          shown.own(item, why, at),
        ),
      ),
    takeOut: (item: ItemKey, at: Micros) => sql.withTransaction(shown.takeOut(item, at)),
    /** Runs `writes`, many of `takeOut` or `putBack` and nothing that waits, as one, which works out what they moved once. */
    marking: <A>(writes: Effect.Effect<A, unknown>): Effect.Effect<A, unknown> =>
      sql.withTransaction(shown.settledOnce(writes)),
    putBack: (item: ItemKey) => sql.withTransaction(shown.putBack(item)),
    hold: shown.hold,
    became: shown.became,
    // Once these results are removed: forgets how their items came, but of
    // those a download of goes on.
    forget: (results: ReadonlyArray<string>, { downloading }: Downloads) =>
      sql.withTransaction(
        Effect.gen(function* () {
          const items = yield* sql<ItemKey>`
            SELECT DISTINCT item_site AS site, item_id AS id FROM library_results
            WHERE id IN (SELECT value FROM json_each(${JSON.stringify(results)}))`;
          const going = yield* downloading(items);
          yield* shown.forget(items.filter((i) => !going.has(itemKeyOf(i))));
        }),
      ),
    settledOnce: shown.settledOnce,
    settleShown: shown.countAll,

    // ---- A person's own folders (own-folders.ts), whose found files give a
    // thing files as results do.  Both are called in the caller's transaction,
    // once its own records say what is found where.
    /**
     * Found files changed, went from the things of `left` or came to those of
     * `came`, each recorded with what its file says unless the library has
     * it, which keeps its own.  A thing known only by such a file goes with
     * the last of them.
     */
    foundMoved: (
      left: ReadonlyArray<ItemKey>,
      came: ReadonlyArray<FoundThing> = [],
    ): Effect.Effect<void, unknown> =>
      shown.settledOnce(
        Effect.gen(function* () {
          for (const { item, link, catalog } of came) {
            const known =
              item.site !== OWN_SITE &&
              (yield* sql`SELECT 1 FROM library_items
                WHERE site = ${item.site} AND id = ${item.id}`).length > 0;
            if (!known) yield* recordItem(item, link, catalog as never, "keeps");
          }
          const items = [
            ...new Map(
              [...left, ...came.map((c) => c.item)].map((i) => [
                itemKeyOf(i),
                { site: i.site, id: i.id },
              ]),
            ).values(),
          ];
          const keys = JSON.stringify(items);
          const none = yield* sql<ItemKey>`SELECT i.site, i.id FROM library_items i
            JOIN json_each(${keys}) k ON i.site = k.value ->> 'site' AND i.id = k.value ->> 'id'
            WHERE i.site = ${OWN_SITE} AND NOT EXISTS (SELECT 1 FROM library_found f
              WHERE f.item_site = i.site AND f.item_id = i.id)`;
          for (const item of none) {
            // No list made of its folder holds it from here on (folder-courses.ts).
            yield* sql`DELETE FROM library_holds WHERE site = ${item.site} AND id = ${item.id}`;
            yield* sql`DELETE FROM library_entries
              WHERE leads_site = ${item.site} AND leads_id = ${item.id}`;
            yield* sql`DELETE FROM library_item_catalog
              WHERE site = ${item.site} AND id = ${item.id}`;
            yield* sql`DELETE FROM library_items WHERE site = ${item.site} AND id = ${item.id}`;
          }
          for (const item of items) yield* itemChanged(item);
          // One the person took out and that has no file left shows when one comes back.
          const gone = new Set(none.map(itemKeyOf));
          for (const item of items) if (!gone.has(itemKeyOf(item))) yield* shown.removed(item);
        }),
      ),
    /**
     * The course `item` is, made of a folder of the person's own, or, for a file of
     * theirs that lies in none, the folder that could be one: which of their folders
     * that is in, and its path there.
     */
    folderCourse: (
      item: ItemKey,
    ): Effect.Effect<
      { readonly is: boolean; readonly folder: string; readonly path: string } | undefined,
      unknown
    > =>
      Effect.gen(function* () {
        const [its] = yield* sql<{ folder: string; path: string }>`
          SELECT folder, path FROM library_folder_courses
          WHERE ${item.site} = ${OWN_SITE} AND list = ${item.id}`;
        if (its !== undefined) return { is: true, folder: its.folder, path: its.path };
        const [file] = yield* sql<{ folder: string; path: string }>`
          SELECT f.folder, f.path FROM library_found f
            JOIN library_folders d ON d.id = f.folder AND d.leaving = 0
          WHERE f.item_site = ${item.site} AND f.item_id = ${item.id} AND f.not_found IS NULL
            AND NOT EXISTS (SELECT 1 FROM library_folder_courses c
              WHERE c.folder = f.folder AND c.list IS NOT NULL AND (c.path = ''
                OR substr(f.path, 1, length(c.path) + 1) = c.path || ${path.sep}))
          ORDER BY f.since DESC LIMIT 1`;
        if (file === undefined) return undefined;
        const dir = path.dirname(file.path);
        return { is: false, folder: file.folder, path: dir === "." ? "" : dir };
      }),
    /**
     * Keeps a list made of a folder of the person's own (folder-courses.ts) as
     * `is` says it, its entries in that order; undefined: it is no more, and what
     * it held shows by itself.  Joins the caller's transaction.
     */
    folderList: (
      list: ItemKey,
      is:
        | {
            readonly title: string;
            /** Each with what the list calls it. */
            readonly holds: ReadonlyArray<ItemKey & { readonly title: string }>;
            readonly at: Micros;
          }
        | undefined,
    ): Effect.Effect<void, unknown> =>
      shown.settledOnce(
        Effect.gen(function* () {
          const mine = sql`list_site = ${list.site} AND list_id = ${list.id}`;
          if (is === undefined) {
            yield* shown.holdsOnly(list, [], yield* now);
            yield* sql`DELETE FROM library_holds WHERE site = ${list.site} AND id = ${list.id}`;
            yield* sql`DELETE FROM library_entries WHERE ${mine}
              OR (leads_site = ${list.site} AND leads_id = ${list.id})`;
            const its = sql`site = ${list.site} AND id = ${list.id}`;
            yield* sql`DELETE FROM library_lists WHERE ${its}`;
            yield* sql`DELETE FROM library_item_catalog WHERE ${its}`;
            yield* sql`DELETE FROM library_items WHERE ${its}`;
            yield* itemChanged(list);
            return;
          }
          yield* recordItem(list, "", { title: is.title } as never, "keeps");
          yield* sql`
            INSERT INTO library_lists (site, id, kind, changes, newest_first, title, library_type,
                first_listed)
            VALUES (${list.site}, ${list.id}, 'show', 0, 0, ${is.title}, 'courses', ${is.at})
            ON CONFLICT (site, id) DO UPDATE SET title = excluded.title`;
          // A thing two of its files are of stands where the first does.
          const holds = [...new Map(is.holds.map((h) => [itemKeyOf(h), h])).values()];
          const those = JSON.stringify(holds.map(({ site, id }) => ({ site, id })));
          const went = yield* sql<{ readonly id: string }>`DELETE FROM library_entries
            WHERE ${mine} AND (leads_site, leads_id) NOT IN (
              SELECT value ->> 'site', value ->> 'id' FROM json_each(${those}))
            RETURNING id`;
          const had = new Map(
            (yield* sql<
              ItemKey & {
                readonly entry: string;
                readonly n: number;
                readonly title: string | null;
              }
            >`
              SELECT leads_site AS site, leads_id AS id, id AS entry, last_position AS n, title
              FROM library_entries WHERE ${mine}`).map((e) => [itemKeyOf(e), e]),
          );
          const moved = holds.flatMap((h, i) => {
            const e = had.get(itemKeyOf(h));
            return e === undefined || (e.n === i + 1 && e.title === h.title)
              ? []
              : [{ id: e.entry, n: i + 1, title: h.title }];
          });
          if (moved.length > 0)
            yield* sql`UPDATE library_entries SET last_position = k.value ->> 'n',
                title = k.value ->> 'title'
              FROM json_each(${JSON.stringify(moved)}) k WHERE library_entries.id = k.value ->> 'id'`;
          const last = yield* nextRecordedIn(list);
          const fresh = holds
            .map((h, i) => ({ site: h.site, id: h.id, title: h.title, n: i + 1 }))
            .filter((h) => !had.has(itemKeyOf(h)))
            .map((h, i) => ({ ...h, entry: randomId("e"), recorded: last + i }));
          if (fresh.length > 0)
            yield* sql`INSERT INTO library_entries (id, list_site, list_id, leads_site, leads_id,
                is_list, recorded, list_kind, title, first_position, last_position, first_listed)
              SELECT k.value ->> 'entry', ${list.site}, ${list.id}, k.value ->> 'site',
                k.value ->> 'id', l.id IS NOT NULL, k.value ->> 'recorded', l.kind,
                k.value ->> 'title',
                k.value ->> 'n', k.value ->> 'n', ${is.at}
              FROM json_each(${JSON.stringify(fresh)}) k
              LEFT JOIN library_lists l ON l.site = k.value ->> 'site' AND l.id = k.value ->> 'id'`;
          for (const { id } of moved) yield* entryChanged(id);
          for (const { entry } of fresh) yield* entryChanged(entry);
          for (const { id } of went) yield* entryChanged(id);
          yield* shown.holdsOnly(list, holds, is.at);
        }),
      ),
    // How the Library shows an item, and pages, sets and counts of items,
    // each read after `countDue`.
    shownView: (item: ItemKey): Effect.Effect<ShownView | undefined, unknown> => shown.view(item),
    heldLists: shown.heldLists,
    takenOutOf: shown.takenOutOf,
    listsAbove: shown.listsAbove,
    // The lists entries of `list` lead to, in entry order.
    listsIn: (list: ItemKey) =>
      sql<ItemKey>`SELECT l.site, l.id FROM library_entries e
        JOIN library_lists l ON l.site = e.leads_site AND l.id = e.leads_id
        WHERE e.list_site = ${list.site} AND e.list_id = ${list.id}
          AND NOT (e.leads_site = e.list_site AND e.leads_id = e.list_id)
        ORDER BY e.recorded`,

    // The files of an item and of all it holds, taken out things aside: their
    // size together, how long they play, how many things of it are not found,
    // how many wait for a drive, with the name of one, and whether any has a
    // transcript, a translation aside.  In one read, then
    // one look at each volume they are on.  A thing with a copy still there
    // counts as there, whichever drives its others are on.
    filesHeld: (item: ItemKey) =>
      Effect.gen(function* () {
        const chapters = `${CHAPTER}*`;
        // The things whose copies stand alike, each copy a volume and
        // whether its media is lost there; and a path on each volume.
        const alike = yield* sql<{
          copies: string;
          size: number;
          length: number | null;
          things: number;
          volumes: string;
          said: 0 | 1;
        }>`
          WITH RECURSIVE
            under (site, id) AS (
              SELECT ${item.site}, ${item.id}
              UNION
              SELECT h.site, h.id FROM under u
                JOIN library_holds h ON h.list_site = u.site AND h.list_id = u.id
                JOIN library_items i ON i.site = h.site AND i.id = h.id AND i.taken_out IS NULL),
            files AS MATERIALIZED (
              SELECT u.site, u.id, f.result, f.volume, f.path, f.size, f.not_found,
                f.arrived ->> 'duration' AS duration,
                f.output = 'media' AND (f.part GLOB ${chapters} OR NOT EXISTS (
                  SELECT 1 FROM library_files c WHERE c.result = f.result
                    AND c.output = 'media' AND c.part GLOB ${chapters})) AS decides
              FROM under u
                CROSS JOIN library_results r
                  ON r.item_site = u.site AND r.item_id = u.id AND r.deleted IS NULL
                JOIN library_files f ON f.result = r.id
              UNION ALL
              SELECT u.site, u.id, f.id, f.volume, f.path, f.size, f.not_found,
                f.holds ->> '$.arrived.duration', 1
              FROM under u CROSS JOIN library_found_files f
                ON f.item_site = u.site AND f.item_id = u.id),
            made AS (
              SELECT site, id, sum(size) FILTER (WHERE not_found IS NULL) AS size,
                sum(duration) FILTER (WHERE decides) AS length
              FROM files GROUP BY result),
            things AS (
              SELECT site, id, sum(size) AS size, max(length) AS length
              FROM made GROUP BY site, id),
            copies AS (
              SELECT site, id, volume, min(lost) AS lost FROM (
                SELECT site, id, volume, max(not_found IS NOT NULL) AS lost
                FROM files WHERE decides GROUP BY result, volume)
              GROUP BY site, id, volume),
            standing AS (
              SELECT t.size, t.length, (
                SELECT json_group_array(json_array(c.volume, c.lost) ORDER BY c.volume)
                FROM copies c WHERE c.site = t.site AND c.id = t.id) AS copies
              FROM things t)
          SELECT copies, coalesce(sum(size), 0) AS size, sum(length) AS length, count(*) AS things,
            (SELECT json_group_object(volume, path) FROM (
              SELECT volume, min(path) AS path FROM files GROUP BY volume)) AS volumes,
            EXISTS (SELECT 1 FROM files f CROSS JOIN library_transcripts t
              ON t.owner = f.result AND t.source <> 'translated') AS said
          FROM standing GROUP BY copies`;
        const all = { size: 0, seconds: 0, notFound: 0, offline: 0 };
        let drive: string | undefined;
        const volumes = new Map<string, Effect.Success<ReturnType<typeof host.at>>>();
        for (const [volume, at] of Object.entries(
          JSON.parse(alike[0]?.volumes ?? "{}") as { readonly [volume: string]: string },
        ))
          volumes.set(volume, yield* host.at(volume, at, 0, false));
        for (const a of alike) {
          all.size += a.size;
          all.seconds += a.length ?? 0;
          const copies = JSON.parse(a.copies) as ReadonlyArray<readonly [string, 0 | 1]>;
          const looked = copies.map(([volume, lost]) => ({ at: volumes.get(volume)!, lost }));
          if (looked.length === 0 || looked.some((c) => c.at._tag === "mounted" && c.lost === 0))
            continue;
          const away = looked.flatMap((c) => (c.at._tag === "mounted" ? [] : [c.at.drive]));
          if (away.length === 0) all.notFound += a.things;
          else {
            all.offline += a.things;
            drive ??= away.find((d) => d !== undefined);
          }
        }
        return {
          size: all.size,
          ...(all.seconds === 0 ? {} : { length: Math.round(all.seconds * 1000) }),
          ...(all.notFound === 0 ? {} : { notFound: all.notFound }),
          ...(all.offline === 0 ? {} : { offline: all.offline }),
          ...(drive === undefined ? {} : { drive }),
          hasTranscript: alike[0]?.said === 1,
        };
      }),
    items: makeLibraryPage(
      sql,
      siteKeys,
      (items) =>
        Effect.gen(function* () {
          const states = new Map(yield* statesOfItems(items));
          for (const f of yield* foundOfItems(items)) {
            const key = itemKeyOf(f.item);
            states.set(key, [...(states.get(key) ?? []), f.state]);
          }
          return states;
        }),
      itemsSaying,
      texts,
    ),
    /** Which files of each of `items`, by `itemKeyOf`, say `text`, and where (contract `ItemRecord.said`). */
    itemsSaid: (
      items: ReadonlyArray<ItemKey>,
      text: string,
      places: ReadonlyArray<"transcript" | "description">,
    ) =>
      Effect.gen(function* () {
        const owners = yield* filesOfItems(items);
        const results = owners.flatMap((o) => (o.found === 1 ? [] : [o.id]));
        const hits =
          searchesSaid && places.includes("transcript")
            ? yield* Effect.flatMap(
                Effect.forEach(owners, ({ id, found }) =>
                  Effect.map(found === 1 ? Effect.succeed({}) : heldOf(id), (held) => ({
                    id,
                    held,
                  })),
                ),
                (placed) => transcripts.hits(placed, text),
              )
            : new Map<string, never>();
        const described =
          searchesSaid && places.includes("description")
            ? yield* transcripts.described(results, text)
            : new Map<string, never>();
        const out = new Map<
          string,
          Array<{ readonly hits?: { readonly count: number } | undefined }>
        >();
        for (const o of owners) {
          if (!hits.has(o.id) && !described.has(o.id)) continue;
          const key = itemKeyOf({ site: o.site, id: o.item });
          out.set(key, [
            ...(out.get(key) ?? []),
            {
              ...(o.found === 1
                ? { found: { _tag: "found_file", id: o.id } }
                : { result: { _tag: "result", id: o.id } }),
              ...(hits.has(o.id) ? { hits: hits.get(o.id) } : {}),
              ...(described.has(o.id) ? { described: described.get(o.id) } : {}),
            },
          ]);
        }
        for (const files of out.values())
          files.sort((a, b) => (b.hits?.count ?? 0) - (a.hits?.count ?? 0));
        return out as ReadonlyMap<string, ReadonlyArray<object>>;
      }),
    /** How what each of `items` says begins, by `itemKeyOf`: that of its newest file with a text, a clip's after a whole's. */
    itemsBegin: (
      items: ReadonlyArray<ItemKey>,
      // The file to go by, by `itemKeyOf`, where its text says anything.
      by: ReadonlyMap<string, string> = new Map(),
    ): Effect.Effect<ReadonlyMap<string, string>, unknown> =>
      Effect.gen(function* () {
        const owners = yield* filesOfItems(items);
        const begins = yield* transcripts.begins(owners.map((o) => o.id));
        const out = new Map<string, string>();
        for (const o of owners) {
          const key = itemKeyOf({ site: o.site, id: o.item });
          const its = begins.get(o.id);
          if (its !== undefined && (!out.has(key) || by.get(key) === o.id)) out.set(key, its);
        }
        return out;
      }),
    /** Of each of `items`, by `itemKeyOf`, the file whose text the person opened last, and where it was left (contract, `ItemRecord.read`). */
    itemsRead: (
      items: ReadonlyArray<ItemKey>,
    ): Effect.Effect<
      ReadonlyMap<string, { readonly of: { readonly _tag: string; readonly id: string } }>,
      unknown
    > =>
      Effect.map(
        sql<
          ItemKey & {
            readonly file: string;
            readonly own: 0 | 1;
            readonly read: Micros;
            readonly at: number | null;
            readonly length: number | null;
          }
        >`
          WITH those AS (SELECT value ->> 'site' AS site, value ->> 'id' AS id
            FROM json_each(${JSON.stringify(items)}))
          SELECT t.site, t.id, r.id AS file, 0 AS own, p.read, p.at,
              (SELECT max(arrived ->> '$.duration') * 1000 FROM library_files
                WHERE result = r.id AND output = 'media') AS length
            FROM those t JOIN library_results r ON r.item_site = t.site AND r.item_id = t.id
            JOIN play_places p ON p.result = r.id
            WHERE p.read IS NOT NULL AND r.deleted IS NULL
          UNION ALL SELECT t.site, t.id, f.id, 1, p.read, p.at, f.lasts
            FROM those t JOIN library_readable_files f ON f.item_site = t.site AND f.item_id = t.id
            JOIN play_places p ON p.found = f.id
            WHERE p.read IS NOT NULL
          ORDER BY read`,
        (rows) =>
          new Map(
            rows.map((r) => [
              itemKeyOf(r),
              {
                of: { _tag: r.own === 1 ? "found_file" : "result", id: r.file },
                at: rfc3339(r.read),
                ...(r.at === null ? {} : { leftAt: r.at }),
                ...(r.length === null ? {} : { length: Math.round(r.length) }),
              },
            ]),
          ),
      ),
    /** When the person last played `item`, and where (go-on.ts). */
    playedLast: makeGoOn(sql).played,
    /** How much of what this list holds was played (go-on.ts). */
    playedOf: makeGoOn(sql).progress,
    /**
     * The documents shown with `item`, a lesson or a list of a course made of a
     * folder of the person's own (beside-files.ts), and where each lies;
     * `there`: its drive is connected.
     */
    besideOf: (item: ItemKey) =>
      Effect.gen(function* () {
        const { count, files } = yield* besides.of(item);
        const volumes = new Map<string, Effect.Success<ReturnType<typeof host.at>>>();
        const out = [];
        for (const { id, size, volume, path: within } of files) {
          const top = volumes.get(volume) ?? (yield* host.at(volume, "", 0, false));
          volumes.set(volume, top);
          out.push({ id, size, path: path.join(top.path, within), there: top._tag !== "offline" });
        }
        return { count, files: out };
      }),
    /** The person's own files of `item`, and whether it has results a trash may take. */
    foundFiles: (item: ItemKey) => foundOfItems([item]),
    /** Keeps `texts`, the first the one that says best, as all a found file's own subtitles say; none forgets what they said. */
    foundSays: (found: string, texts: ReadonlyArray<Transcribed>): Effect.Effect<void, unknown> =>
      Effect.gen(function* () {
        if (texts.length === 0 && (yield* transcripts.of(found)).length === 0) return;
        yield* transcripts.keep(
          found,
          texts.toReversed().map((t) => ({ _tag: "made", ...t })),
          yield* now,
        );
        const [item] = yield* sql<ItemKey>`SELECT item_site AS site, item_id AS id
          FROM library_found WHERE id = ${found} AND item_site IS NOT NULL`;
        if (item !== undefined) yield* itemChanged(item);
      }),
    foundTexts: transcripts.of,

    // ---- Texts made here, of a result or a found file alike.

    /** Ends once nothing works on these found files' texts: they are about to be forgotten. Never in a transaction, nor holding what Texts may wait for. */
    foundLeaving: (found: ReadonlyArray<string>): Effect.Effect<void, unknown> =>
      Effect.forEach(
        found,
        (id) => {
          const of = { _tag: "found_file", id } as const;
          return Effect.andThen(texts.leaving(of, true), texts.forgotten(of));
        },
        { discard: true },
      ),
    /**
     * The video or sound file of each of these things a text is meant of, or of
     * each thing among these results: its newest that has a text, a translation
     * alone aside, else its newest, a part of it after a whole.  `every`: each
     * such file of theirs instead.  `words`: what has a text will do, subtitles
     * downloaded without their video too.
     */
    filesForText: (
      of: { readonly items: ReadonlyArray<ItemKey> } | { readonly results: ReadonlyArray<string> },
      { every = false, words = false }: { readonly every?: boolean; readonly words?: boolean } = {},
    ): Effect.Effect<ReadonlyArray<FileOwner>, unknown> =>
      Effect.gen(function* () {
        const said = (owner: string) =>
          sql.literal(`EXISTS (SELECT 1 FROM library_transcripts t
          WHERE t.${owner} AND t.source <> 'translated')`);
        const media = sql`(r.kind IN ('video', 'audio') OR ${words ? said("result = r.id") : sql`FALSE`})
          AND r.deleted IS NULL`;
        interface Row {
          readonly item: string;
          readonly id: string;
          readonly found: 0 | 1;
        }
        const rows =
          "results" in of
            ? yield* sql<Row>`SELECT json_array(r.item_site, r.item_id) AS item, r.id, 0 AS found,
                ${said("result = r.id")} AS said, r.part_copy AS part, r.made AS at
              FROM library_results r
              WHERE r.id IN (SELECT value FROM json_each(${JSON.stringify(of.results)})) AND ${media}
              ORDER BY said DESC, part, at DESC`
            : yield* sql<Row>`WITH asked (site, id) AS (
                SELECT value ->> '$[0]', value ->> '$[1]'
                FROM json_each(${JSON.stringify(of.items.map((i) => [i.site, i.id]))}))
              SELECT json_array(a.site, a.id) AS item, r.id, 0 AS found,
                ${said("result = r.id")} AS said, r.part_copy AS part, r.made AS at
              FROM asked a CROSS JOIN library_results r ON r.item_site = a.site AND r.item_id = a.id
              WHERE ${media}
              UNION ALL SELECT json_array(a.site, a.id), f.id, 1, ${said("found = f.id")}, 0, f.since
              FROM asked a CROSS JOIN library_found f ON f.item_site = a.site AND f.item_id = a.id
              WHERE f.inspect <> 'failed'
              ORDER BY said DESC, part, at DESC`;
        const ownerOf = (r: Row): FileOwner => ({
          _tag: r.found === 1 ? "found_file" : "result",
          id: r.id,
        });
        if (every) return rows.map(ownerOf);
        const first = new Map<string, FileOwner>();
        for (const r of rows) if (!first.has(r.item)) first.set(r.item, ownerOf(r));
        return [...first.values()];
      }),
    /** `TextFacts` of these files, by id; none of one that is forgotten. */
    textFacts: (
      of: ReadonlyArray<FileOwner>,
    ): Effect.Effect<ReadonlyMap<string, TextFacts>, unknown> =>
      Effect.gen(function* () {
        const ids = (tag: FileOwner["_tag"]) =>
          JSON.stringify(of.filter((o) => o._tag === tag).map((o) => o.id));
        const rows = yield* sql<{
          id: string;
          site: string | null;
          item: string | null;
          title: string | null;
          kind: string;
          length: number | null;
          spoken: string | null;
          reading: 0 | 1;
          split: 0 | 1;
        }>`SELECT r.id, r.item_site AS site, r.item_id AS item, i.catalog ->> '$.title' AS title,
            r.kind, 0 AS reading,
            coalesce((SELECT min(f.part GLOB ${`${CHAPTER}*`}) FROM library_files f
              WHERE f.result = r.id AND f.output = 'media'), 0) AS split,
            (SELECT coalesce(
                max(CASE WHEN f.part NOT GLOB ${`${CHAPTER}*`} THEN f.arrived ->> '$.duration' END),
                sum(f.arrived ->> '$.duration')) * 1000
              FROM library_files f WHERE f.result = r.id AND f.output = 'media') AS length,
            (SELECT f.arrived ->> '$.languages[0]' FROM library_files f
              WHERE f.result = r.id AND f.output = 'media' ORDER BY f.part LIMIT 1) AS spoken
          FROM library_results r JOIN library_items i ON i.site = r.item_site AND i.id = r.item_id
          WHERE r.deleted IS NULL AND r.id IN (SELECT value FROM json_each(${ids("result")}))
          UNION ALL SELECT f.id, f.item_site, f.item_id, i.catalog ->> '$.title', f.kind,
            f.text = 'due', 0, (f.holds ->> '$.arrived.duration') * 1000, NULL
          FROM library_found f
            LEFT JOIN library_items i ON i.site = f.item_site AND i.id = f.item_id
          WHERE f.id IN (SELECT value FROM json_each(${ids("found_file")}))`;
        const texts = Map.groupBy(
          yield* sql<{
            owner: string;
            source: string;
            language: string | null;
            current: 0 | 1;
            lacks: 0 | 1;
          }>`SELECT t.owner, t.source, t.language, t.current,
              coalesce(o.current, 0) = 1 AND t.made_by ->> '$.without' IS NOT NULL AS lacks
            FROM library_transcripts t LEFT JOIN library_transcripts o ON o.id = t.of
            WHERE t.owner IN (SELECT value FROM json_each(${JSON.stringify(of.map((o) => o.id))}))`,
          (t) => t.owner,
        );
        return new Map(
          rows.map((r) => [
            r.id,
            {
              item: { site: r.site ?? OWN_SITE, id: r.item ?? r.id },
              title: r.title ?? r.item ?? r.id,
              kind: r.kind,
              reading: r.reading === 1,
              split: r.split === 1,
              ...(r.length === null ? {} : { length: Math.round(r.length) }),
              ...(r.spoken === null ? {} : { spoken: r.spoken }),
              texts: (texts.get(r.id) ?? []).map((t) => ({
                source: t.source,
                current: t.current === 1,
                lacks: t.lacks === 1,
                ...(t.language === null ? {} : { language: t.language }),
              })),
            } satisfies TextFacts,
          ]),
        );
      }),
    /**
     * Where a result's media lies now: whole, not by its chapters; `away` where
     * its drive isn't connected, and undefined where only chapters were kept.
     */
    textFile: (
      result: string,
    ): Effect.Effect<{ readonly path: string; readonly away: boolean } | undefined, unknown> =>
      Effect.gen(function* () {
        const rows = yield* sql<{ path: string; volume: string; part: string }>`
          SELECT path, volume, part FROM library_files WHERE result = ${result} AND output = 'media'`;
        const whole = rows.find((r) => chapterOf(r.part) === undefined);
        if (whole === undefined) return undefined;
        const at = yield* host.at(whole.volume, whole.path, yield* now);
        return { path: at.path, away: at._tag === "offline" };
      }),
    /**
     * Keeps what was heard in a file's sound, its lines on that file's clock,
     * in place of what was heard in it before.  `byYou`: the person asked for
     * the sound's own words.  Where nobody can say which stretches of its item
     * the file holds, the text stays on that file's clock, and a later cut of
     * the file leaves its times as they were.  `sound`: that file's checksum (`Media.soundOf`),
     * by which a found file's later sync tells new tags from another recording;
     * the caller looks that the file is still the one it heard.
     * False, and nothing kept, where the file is forgotten, or has texts of
     * another sound.
     */
    keepHeard: (
      of: FileOwner,
      heard: {
        readonly language: string;
        readonly name: string;
        readonly byYou: boolean;
        readonly lines: ReadonlyArray<HeardLine>;
        /** Undefined for a result alone. */
        readonly sound: string | undefined;
      },
    ): Effect.Effect<boolean, unknown> =>
      sql.withTransaction(
        Effect.gen(function* () {
          if (!(yield* keepsTexts(of))) return false;
          const noted = yield* soundNoted(of);
          const other = noted !== null && heard.sound !== undefined && noted !== heard.sound;
          if (other && (yield* transcripts.madeOf([of.id])) > 0) return false;
          yield* noteSound(of, heard.sound);
          const holds = of._tag === "result" ? yield* stretchesOf(of.id) : {};
          yield* transcripts.heard(
            ownerOf(of),
            {
              _tag: "made",
              source: "speech",
              language: heard.language,
              inSpokenLanguage: true,
              madeBy: { name: heard.name, ...(heard.byYou ? { byYou: true } : {}) },
              lines: onItemsClock(heard.lines, holds?.kept),
            },
            yield* now,
            holds === undefined ? of.id : undefined,
          );
          yield* textChanged(of);
          return true;
        }),
      ),
    /**
     * One of a file's transcripts whole, its current one where none is named:
     * every line it was kept with, those cut from the file too, on the clock it
     * is kept by, which is no file's; `id` is for `keepTranslation`.
     */
    wholeText: (of: FileOwner, which?: Which) => transcripts.whole(of.id, which),
    /**
     * Keeps a translation of the transcript `wholeText` gave as `id`: `texts`
     * has one for each of its lines, "" for one that couldn't be translated.
     * `sound`: as `keepHeard`'s, of the file as the work began; undefined where
     * nobody looked at it, since a text is translated without its file.
     * False, and nothing kept or dropped, where that text is gone, another took its
     * place, or the file is known by another sound.
     */
    keepTranslation: (
      of: FileOwner,
      id: number,
      made: {
        readonly language: string;
        readonly name: string;
        readonly texts: ReadonlyArray<string>;
        readonly sound?: string | undefined;
      },
    ): Effect.Effect<boolean, unknown> =>
      sql.withTransaction(
        Effect.gen(function* () {
          if (!(yield* keepsTexts(of))) return false;
          const { language, name, texts, sound } = made;
          const at = yield* now;
          // Work on another recording than the one noted is late, or early.
          const noted = yield* soundNoted(of);
          if (noted !== null && sound !== undefined && noted !== sound) return false;
          if (!(yield* transcripts.translated(ownerOf(of), id, language, texts, { name }, at)))
            return false;
          yield* noteSound(of, sound);
          yield* textChanged(of);
          return true;
        }),
      ),
    /** Forgets one of a file's transcripts made here, or says why not; `dryRun` only says. */
    removeText: (of: FileOwner, which: Which, dryRun: boolean) =>
      sql.withTransaction(
        Effect.tap(transcripts.remove(of.id, which, dryRun), (did) =>
          did === "removed" && !dryRun ? textChanged(of) : Effect.void,
        ),
      ),
    /** A found file with no texts made here is another recording now: forgets its sound, and where it was left. */
    foundOther: (found: string): Effect.Effect<void, unknown> =>
      Effect.andThen(
        sql`UPDATE library_found SET sound = NULL WHERE id = ${found} AND sound IS NOT NULL`,
        sql`DELETE FROM play_places WHERE found = ${found}`,
      ),
    /**
     * What goes for good with these files' records: the texts made here, a
     * translation that isn't whole yet too, the chats about them, and the
     * summaries that hold any words.
     */
    forgets: (ids: ReadonlyArray<string>) =>
      Effect.gen(function* () {
        if (!texts.kept) return { texts: yield* transcripts.madeOf(ids), chats: 0 };
        const [asked] = yield* sql<{ files: number; summaries: number; chats: number }>`
          SELECT count(DISTINCT owner) AS files,
            count(DISTINCT CASE kind WHEN 'summary' THEN owner END) AS summaries,
            count(DISTINCT CASE kind WHEN 'question' THEN owner END) AS chats
          FROM ask_answers WHERE owner IN (SELECT value FROM json_each(${JSON.stringify(ids)}))
            AND (kind <> 'summary' OR text <> '')`;
        const { files, ...apart } = asked!;
        const made = yield* transcripts.madeOf(ids);
        return { texts: made, chats: files, ...(files === 0 ? {} : { apart }) };
      }),
    /** Of these found files, those that have what `forgets` counts, `words`, and those a text is still to be made of, `work`. */
    foundHolds: (
      ids: ReadonlyArray<string>,
    ): Effect.Effect<
      { readonly words: ReadonlySet<string>; readonly work: ReadonlySet<string> },
      unknown
    > =>
      Effect.gen(function* () {
        if (!texts.kept)
          return { words: new Set(yield* transcripts.withMade(ids)), work: new Set<string>() };
        const those = sql`owner IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`;
        const asked = yield* sql<{ owner: string }>`
          SELECT DISTINCT owner FROM ask_answers WHERE ${those}`;
        const going = yield* sql<{ owner: string }>`
          SELECT DISTINCT owner FROM text_work WHERE ${those} AND state <> 'ended'`;
        return {
          words: new Set([...(yield* transcripts.withMade(ids)), ...asked.map((a) => a.owner)]),
          work: new Set(going.map((g) => g.owner)),
        };
      }),
    hasResults: (item: ItemKey): Effect.Effect<boolean, unknown> =>
      Effect.map(
        sql`SELECT 1 FROM library_results WHERE item_site = ${item.site} AND item_id = ${item.id}
          AND deleted IS NULL LIMIT 1`,
        (r) => r.length > 0,
      ),
    countDue: shown.countDue,

    // The gate before each step that makes the main output (ARCHITECTURE.md,
    // Library, "`begin` is Library's one gate"), idempotent.  `had` when
    // this epoch already delivered the result.  While the task has no making
    // record of this epoch, unless the duplicates choice is to download
    // again, `had` when a result of the kind that holds these parts
    // (`holdsParts`) is in a state the choice skips, looking for its files first, and a
    // hold naming the other task while that task's making record could make
    // this task had (of the kind, holding its parts, never a part copy's).  An
    // action's task (`from`) has, and waits on, only its own copy (`sameCopyAs`).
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
    // its list's playlist.  Started or had, who the download is for is
    // recorded with it (`Making.by`).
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
    // title never share a record.  `label`: the planner's for what sets this
    // result apart, which a name an earlier result of the same item takes,
    // its picture in another codec, gets before any number (names.ts).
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
      label?: { readonly text: string; readonly codec: string },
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
          made_from: string | null;
        }>`SELECT epoch, item_site, item_id, kind, part_copy, library_type, folder, stem,
            stem_volume, stem_number, stem_shortened, lists, made_from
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
        if (unsureNames.has(task)) yield* takeBack(task, group);
        yield* own;
        // Each chapter's name, fitted to the volume's limit as it stands,
        // again whenever a refusal lowers it, and each file's ending as the
        // folder it goes to takes it.  `under`: the stem chosen, whose whole
        // path then bounds each name too.
        const nameFiles = (under?: string) =>
          Effect.gen(function* () {
            if (under !== undefined)
              for (const [i, g] of group.entries())
                group[i] = { ...g, f: yield* asItsFolderTakes(g.f, (f) => destOf(under, f)) };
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
        yield* nameFiles();
        const at_ = (stem: string, g: Member) => destOf(stem, g.f);
        // Where the volume it was chosen on is mounted now.
        let stem = m.stem === null ? undefined : yield* mountOrOffline(m.stem_volume!, m.stem);
        let number = m.stem_number ?? 1;
        let shortened = m.stem_shortened === 1;
        // The whole path was refused, though its names fit: the shortest name.
        let pathRefused = false;
        const link = yield* itemLinkOf({ site: m0.item_site, id: m0.item_id });
        let marks: ReadonlyArray<Marked> | undefined;

        // A stem for the whole group under `m.folder`: the name fitted, its
        // folders made, numbered past any clash with any of its names, and
        // reserved for every file.  `too_long` when the volume refused a
        // folder's name.
        const choose = Effect.gen(function* () {
          const split = record.split === undefined ? undefined : (true as const);
          let fitted = pathRefused
            ? yield* fitUnder(titleOnly(m.item_id), m.folder, undefined, split)
            : yield* fitUnder(name, m.folder, undefined, split);
          // The rendered name, which alone takes a label.
          const rendered = !pathRefused && fitted._tag === "fits";
          if (fitted._tag === "too_long")
            fitted = yield* fitUnder(titleOnly(m.item_id), m.folder, undefined, split);
          const chosen =
            fitted._tag === "fits"
              ? fitted
              : {
                  dirs: [],
                  stem: m.item_id.replace(/[^\p{L}\p{N}._ -]/gu, "_").slice(0, NAME_FLOOR),
                  shortened: true,
                };
          // Without the name's folders where they would lead to one no download
          // goes to.
          const f =
            chosen.dirs.length > 0 &&
            (yield* host.barred(path.join(m.folder, ...chosen.dirs))) !== undefined
              ? { ...chosen, dirs: [] }
              : chosen;
          const dir = path.join(m.folder, ...f.dirs);
          if ((yield* disk.mkdir(dir)) === "too_long")
            return { _tag: "too_long", dest: path.join(dir, f.stem) } as const;
          yield* nameFiles(path.join(dir, f.stem));
          // A name an earlier result of this item takes, its picture in
          // another codec: this one is a version of it, named by its label,
          // in the same folder, where the rendered name fits it.  Else, and
          // for a file that arrived in a codec other than the label's, the
          // numbered name.
          const plain = path.join(dir, f.stem);
          const arrived = group.find((g) => g.f.output === "media")?.f.arrived as
            | { readonly videoCodec?: unknown }
            | undefined;
          if (
            label !== undefined &&
            rendered &&
            (arrived?.videoCodec === undefined || arrived.videoCodec === label.codec)
          ) {
            if (yield* reserve(task, group, plain, 1, f.shortened))
              return { _tag: "chosen", stem: plain, number: 1, shortened: f.shortened } as const;
            if (yield* anotherVersion(plain, label.codec)) {
              const l = yield* fitUnder(
                [...name, { text: ` - ${label.text}` }],
                m.folder,
                undefined,
                split,
              );
              if (l._tag === "fits" && l.dirs.join("/") === f.dirs.join("/")) {
                const at = path.join(m.folder, ...l.dirs);
                yield* nameFiles(path.join(at, l.stem));
                for (let n = 1; ; n++) {
                  const s = path.join(at, numbered(l.stem, n));
                  if (yield* reserve(task, group, s, n, l.shortened))
                    return { _tag: "chosen", stem: s, number: n, shortened: l.shortened } as const;
                }
              }
              yield* nameFiles(plain);
            }
          }
          for (let n = 1; ; n++) {
            const s = path.join(dir, numbered(f.stem, n));
            if (yield* reserve(task, group, s, n, f.shortened))
              return { _tag: "chosen", stem: s, number: n, shortened: f.shortened } as const;
          }
        });
        // Whether `stem` is an earlier result's of this item whose picture
        // is in a codec other than `codec`: a version of it, not a copy.
        const anotherVersion = (stem: string, codec: string) =>
          Effect.gen(function* () {
            const k = yield* keyed(stem);
            const rows = yield* sql<{ stem: string; arrived: string | null }>`
              SELECT r.stem, f.arrived FROM library_results r
              JOIN library_files f ON f.result = r.id AND f.output = 'media'
              WHERE r.item_site = ${m.item_site} AND r.item_id = ${m.item_id}
                AND r.volume = ${k.volume} AND r.deleted IS NULL`;
            return rows.some((r) => {
              if (clashKey(r.stem) !== clashKey(k.within)) return false;
              const c = codecOf(r.arrived);
              return c !== undefined && c !== codec;
            });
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
          if (stem !== undefined) yield* nameFiles(stem);
          if (stem === undefined || !(yield* reserve(task, group, stem, number, shortened))) {
            const c = yield* choose;
            if (c._tag === "too_long") {
              yield* refused(c.dest);
              yield* nameFiles();
              stem = undefined;
              continue;
            }
            ({ stem, number, shortened } = c);
          }
          // Before any takes its name, so none is ever seen there unmarked,
          // and before their times are read, as a mark may move them.
          if (link !== undefined && marks === undefined)
            marks = yield* host.markDownloaded(
              group.map((g) => g.at),
              link,
            );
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
            yield* nameFiles();
          }
          stem = undefined;
        }
        // On the drive before a record says they are there, a delivery a
        // crash cut short included, whose files have their names already.
        yield* disk.syncNames(group.map((g) => g.at)).pipe(
          Effect.tapError((e) => {
            if (!isDriveError(e)) return Effect.void;
            unsureNames.add(task);
            // At once where the drive still does it, so that a Retry finds
            // the files too; else the next try does.
            return Effect.ignore(takeBack(task, group));
          }),
        );
        const id = randomId("r");
        // Every file sits beside the stem, or in a folder beside it, on its volume.
        const v = yield* host.volumeOf(path.dirname(stem));
        // A file moved into a folder behind a link is named where it lies, its
        // links resolved, while `stem` still names the folder as given, so
        // the way from one to the other is no path on the volume.
        const rel = (p: string) =>
          isWithin(p, v.mount)
            ? path.relative(v.mount, p)
            : path.join(v.within, path.relative(path.dirname(stem!), p));
        const placedAt = new Map<
          string,
          {
            readonly mtime: number;
            readonly id: string;
            readonly places: ReadonlyArray<string>;
          }
        >();
        const places = yield* spelledAt(
          v.key,
          group.map((g) => ({ within: rel(g.at), at: g.at })),
        );
        for (const g of group)
          placedAt.set(g.at, { ...(yield* placedOf(g.at)), places: places(rel(g.at)) });
        // The folder choice it was delivered under, where a moved file is
        // searched for (`lookInFolders`).
        const root = yield* host.volumeOf(base);
        const marked = yield* sql.withTransaction(
          Effect.gen(function* () {
            yield* sql`
              INSERT INTO library_results
                (id, item_site, item_id, kind, part_copy, library_type, task, epoch, made, engine, identity, formats, volume, stem, record, root, root_volume, made_from)
              VALUES (${id}, ${m.item_site}, ${m.item_id}, ${m.kind}, ${m.part_copy}, ${m.library_type}, ${task}, ${m.epoch}, ${at},
                ${fetched.engine}, ${fetched.identity}, ${JSON.stringify(fetched.formats)},
                ${v.key}, ${rel(stem!)}, ${JSON.stringify(record)}, ${root.within}, ${root.key}, ${m0.made_from})`;
            for (const p of parts)
              yield* sql`INSERT INTO library_result_parts (result, part) VALUES (${id}, ${p})`;
            for (const g of group) {
              yield* sql`
                INSERT INTO library_files
                  (result, output, part, path, volume, size, hash, mtime, arrived, seen, file_id)
                VALUES (${id}, ${g.f.output}, ${partOf(g.f)}, ${rel(g.at)},
                  ${v.key}, ${g.size}, ${g.hash}, ${placedAt.get(g.at)!.mtime},
                  ${g.f.arrived === undefined ? null : JSON.stringify(g.f.arrived)},
                  ${at}, ${placedAt.get(g.at)!.id})`;
              yield* takePlace(id, v.key, placedAt.get(g.at)!.places, at);
            }
            yield* sql`DELETE FROM library_making WHERE task = ${task}`;
            yield* sql`DELETE FROM library_making_files WHERE task = ${task}`;
            yield* sql`DELETE FROM library_delivering WHERE task = ${task}`;
            yield* changed({ type: "result", key: id });
            yield* shown.arrived({ site: m.item_site, id: m.item_id });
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
        // Its files were just seen where they were placed: a check.
        checkedAt.set(id, at);
        yield* searchDisplaced;
        yield* wake(makingKey(m.item_site, m.item_id));
        yield* writeDue(marked);
        return {
          _tag: "delivered",
          result: id,
          files: group.map((g) => ({
            output: g.f.output,
            path: g.at,
            renamed: number > 1,
            ...(gotDownload(g.f, g.at) ? { amongTools: true } : {}),
          })),
          ...(shortened ? { shortened: path.basename(stem!) } : {}),
          ...(marks?.includes("refused") ? { unmarked: true as const } : {}),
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
    // that no longer makes anything, and of every save, as a crash may have
    // left them.
    settleOrphans: Effect.gen(function* () {
      for (const r of yield* sql<{ task: string }>`
        SELECT DISTINCT task FROM library_making_files WHERE task LIKE 'save:%'`)
        yield* takeBackSave(r.task).pipe(
          Effect.catchCause((c) => Effect.logWarning("a save cut short stays", c)),
        );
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
    numberFor,
    /** The ending a file with `ending` gets in the folder `dir`, before it is there. */
    endingIn: (dir: string, ending: string): Effect.Effect<string> =>
      isHarmless(ending)
        ? Effect.succeed(ending)
        : Effect.map(host.holdsTools(dir), (among) => (among ? endingAmongTools(ending) : ending)),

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

    // The bytes Library recorded of each result's files, extras included,
    // the newest result first; null for one with no file recorded.
    sizesOf: (
      results: ReadonlyArray<string>,
    ): Effect.Effect<ReadonlyMap<string, number | null>, unknown> =>
      Effect.map(
        sql<{ id: string; size: number | null }>`
          SELECT id, (SELECT sum(size) FROM library_files f WHERE f.result = r.id) AS size
          FROM library_results r
          WHERE id IN (SELECT value FROM json_each(${JSON.stringify(results)}))
          ORDER BY made DESC`,
        (rows) => new Map(rows.map((r) => [r.id, r.size])),
      ),

    // Where the main files of `results` are: how many folders hold them, and
    // the deepest that holds them all, itself or in folders inside it; none
    // where they are on several volumes, share only a volume's root, or are on
    // one that isn't mounted.  Files removed or not found count for nothing.
    foldersOf: (results: ReadonlyArray<string>) =>
      Effect.gen(function* () {
        const rows = yield* sql<{ volume: string; path: string }>`
          SELECT f.volume, f.path FROM library_files f JOIN library_results r ON r.id = f.result
          WHERE f.result IN (SELECT value FROM json_each(${JSON.stringify(results)}))
            AND f.output = 'media' AND f.not_found IS NULL AND r.deleted IS NULL`;
        const count = new Set(rows.map((f) => `${f.volume} ${path.dirname(f.path)}`)).size;
        const volume = rows[0]?.volume;
        if (volume === undefined || rows.some((f) => f.volume !== volume)) return { count };
        const at = yield* host.at(volume, "", 0, false);
        if (at._tag !== "mounted") return { count };
        const held = (files: ReadonlyArray<string>) =>
          folderHolding(files.map((f) => joinRecorded(at.path, f)));
        const folder = held(rows.map((f) => f.path));
        // The volume's root alone says nothing.
        return { count, ...(folder === undefined || folder === held(["x"]) ? {} : { folder }) };
      }),

    // The newest of `results`, with its state by `stateOf`'s rule, its
    // files' recorded bytes and, from two up, how many of its media files
    // are each one image (an `image:<n>` part alone, `partId`'s form);
    // undefined for none.  A task's record names it (records.ts,
    // TaskRecord's `result`).
    newestOf: (
      results: ReadonlyArray<string>,
    ): Effect.Effect<
      | {
          readonly id: string;
          readonly state: RecordedState;
          // One of it is kept, a translation aside.
          readonly hasTranscript: boolean;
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
          readonly sort?: string; // what sort of file its link led straight to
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
          sort: string | null;
          said: 0 | 1;
        }>`
          SELECT id, deleted, json_extract(record, '$.sort') AS sort,
            EXISTS (SELECT 1 FROM library_transcripts t
              WHERE t.result = r.id AND t.source <> 'translated') AS said,
            (SELECT sum(size) FROM library_files f WHERE f.result = r.id) AS size,
            (SELECT count(*) FROM library_files f WHERE f.result = r.id AND f.output = 'media'
              AND f.part GLOB 'image:*' AND f.part NOT GLOB '*,*') AS images,
            (SELECT sum(size) FROM library_files f WHERE f.result = r.id AND f.output = 'media'
              AND f.part GLOB 'image:*' AND f.part NOT GLOB '*,*') AS images_size
          FROM library_results r
          WHERE id IN (SELECT value FROM json_each(${JSON.stringify(results)}))
          ORDER BY made DESC LIMIT 1`)[0];
        if (r === undefined) return undefined;
        yield* askCheck(r.id);
        const state = yield* stateOf({ deleted: r.deleted !== null, media: yield* mediaOf(r.id) });
        const files = yield* sql<{ size: number; arrived: string | null }>`
          SELECT size, arrived FROM library_files WHERE result = ${r.id} AND output = 'media'`;
        const one = files.length === 1 ? files[0] : undefined;
        const codec = one === undefined ? undefined : codecOf(one.arrived);
        return {
          id: r.id,
          state,
          hasTranscript: r.said === 1,
          ...(one === undefined
            ? {}
            : {
                media: {
                  size: one.size,
                  ...pictureOf(one.arrived),
                  ...soundOf(one.arrived),
                  ...(codec === undefined ? {} : { codec }),
                },
              }),
          ...(r.size === null ? {} : { size: r.size }),
          ...(r.images < 2 ? {} : { images: r.images }),
          ...(r.images < 2 || r.images_size === null ? {} : { imagesSize: r.images_size }),
          ...(r.sort === null ? {} : { sort: r.sort }),
        };
      }),

    // Where the media files of each group of results are, as `folderHolding`
    // tells it from the paths `filesOf` gives, a file gone since included; a
    // group without a file, on several volumes or without such a folder is
    // absent.
    foldersHolding: (groups: ReadonlyMap<string, ReadonlyArray<string>>) =>
      Effect.gen(function* () {
        const rows = yield* sql<{ result: string; volume: string; path: string }>`
          SELECT result, volume, path FROM library_files
          WHERE output = 'media' AND result IN
            (SELECT value FROM json_each(${JSON.stringify([...new Set([...groups.values()].flat())])}))`;
        const files = new Map<string, Array<{ readonly volume: string; readonly path: string }>>();
        // A volume's mount point once, whatever it holds.
        const roots = new Map<string, string>();
        for (const f of rows) {
          let root = roots.get(f.volume);
          if (root === undefined) {
            root = (yield* host.at(f.volume, "", 0, false)).path;
            roots.set(f.volume, root);
          }
          const at = { volume: f.volume, path: joinRecorded(root, f.path) };
          if (files.get(f.result)?.push(at) === undefined) files.set(f.result, [at]);
        }
        const out = new Map<string, string>();
        for (const [key, results] of groups) {
          const held = results.flatMap((r) => files.get(r) ?? []);
          if (held.some((f) => f.volume !== held[0]!.volume)) continue;
          const folder = folderHolding(held.map((f) => f.path));
          if (folder !== undefined) out.set(key, folder);
        }
        return out as ReadonlyMap<string, string>;
      }),

    // The state of each of `results`, as `newestOf` says one's.
    statesOf: (results: ReadonlyArray<string>) =>
      Effect.gen(function* () {
        const ids = JSON.stringify(results);
        const deleted = yield* sql<{ id: string; deleted: number | null }>`
          SELECT id, deleted FROM library_results WHERE id IN (SELECT value FROM json_each(${ids}))`;
        const files = new Map<
          string,
          Array<{
            readonly part: string;
            readonly volume: string;
            readonly not_found: number | null;
          }>
        >();
        for (const f of yield* sql<{
          result: string;
          part: string;
          volume: string;
          not_found: number | null;
        }>`SELECT result, part, volume, not_found FROM library_files
          WHERE output = 'media' AND result IN (SELECT value FROM json_each(${ids}))`)
          if (files.get(f.result)?.push(f) === undefined) files.set(f.result, [f]);
        const out = new Map<string, RecordedState>();
        for (const r of deleted)
          out.set(
            r.id,
            yield* stateOf({
              deleted: r.deleted !== null,
              media: decidingOf(files.get(r.id) ?? []),
            }),
          );
        return out as ReadonlyMap<string, RecordedState>;
      }),

    // How good the one media file of each of `results` is, as `newestOf` says
    // it; absent for a result of several files or of none.
    qualitiesOf: (results: ReadonlyArray<string>) =>
      Effect.map(
        sql<{ result: string; arrived: string | null }>`
          SELECT result, arrived FROM library_files
          WHERE output = 'media' AND result IN (SELECT value FROM json_each(${JSON.stringify(results)}))
          GROUP BY result HAVING count(*) = 1`,
        (rows) =>
          new Map(
            rows.map(
              (r) => [r.result, { ...pictureOf(r.arrived), ...soundOf(r.arrived) }] as const,
            ),
          ) as ReadonlyMap<string, { readonly height?: number; readonly audioBitrate?: number }>,
      ),

    // By result, the task that made it; none for one a removed task made or
    // an id never recorded.
    tasksOfResults: (ids: ReadonlyArray<string>) =>
      Effect.map(
        sql<{ id: string; task: string }>`SELECT id, task FROM library_results
          WHERE task IS NOT NULL AND id IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`,
        (rows): ReadonlyMap<string, string> => new Map(rows.map((r) => [r.id, r.task])),
      ),

    // Library's checks while the core runs (ARCHITECTURE.md, Library,
    // "Library stores each recorded file's last check"), one at a time: at
    // the start, every result with a file on a volume mounted then; each
    // time a volume holding a recorded file comes, goes or moves to another
    // mount point, a `result` change for every result with a file on it, so
    // whatever shows a result's state or paths reads it again, and a check of
    // those results when it is mounted; the checks record reads ask for; and
    // those of the results at or under a path a folder watch tells of.
    // Where Host watches folders (`Host.watchFolders`), it watches the
    // look-in folders and those tasks began in, again after each mount
    // change, which also watches again a folder whose watch failed, when a
    // task begins in a folder it doesn't watch, and when the user's look-in
    // folders change (`lookInChanged`).  Elsewhere, and on a share, a file
    // deleted outside Arroxy shows at the next check of its result.
    // Its search fiber (`runSearches`) searches for the media files missing
    // on a mounted volume: at the start, those already not found; after a
    // check, those it found newly missing, reading the names again in the
    // folders no watch covers (`lookForOwed`); and every one after a mount
    // change or a watch's event, once its index is up to date.
    runChecks: Effect.gen(function* () {
      waiting.clear();
      asked = yield* Queue.unbounded<string>();
      const queue = asked;
      const searchQueue = yield* Queue.unbounded<SearchAsk>();
      searchAsks = searchQueue;
      // The files nearby a pick that a core which quit hadn't finished.
      for (const a of yield* nearbyAsks()) askSearch(a);
      yield* Effect.forkChild(runSearches(searchQueue));
      // What the watch tells: paths that changed, or to watch again
      // (`rewatch`), then to search too, as the look-in folders changed
      // (`look_in`).
      const told = yield* Queue.unbounded<ReadonlyArray<string> | "rewatch" | "look_in">();
      const where = Effect.gen(function* () {
        const at = new Map<string, string | undefined>();
        for (const v of yield* volumesHeld) at.set(v, yield* host.mountOf(v));
        return at;
      });
      // The results to check on the volumes of `of` that are mounted.
      const queueOn = (at: ReadonlyMap<string, string | undefined>, of: Iterable<string>) =>
        Effect.gen(function* () {
          const results = yield* resultsOn([...of].filter((v) => at.get(v) !== undefined));
          queueCheck(results, yield* now);
        });
      const watchFolders = host.watchFolders;
      let watch: { readonly watched: ReadonlyArray<string>; close(): void } | undefined;
      // Every file of a result lies under a look-in folder, but one in a
      // folder `lookInFolders` leaves out, and so does each place a file
      // moved within one goes.  A folder that is a link to another volume is
      // watched where it leads too: the watch names a path by the folder it
      // watches, and a record names it by where it lies.
      const watchAgain = (at: ReadonlyMap<string, string | undefined>) =>
        watchFolders === undefined
          ? Effect.void
          : Effect.gen(function* () {
              // A volume `at` doesn't know holds no file yet: Host says
              // whether its folder is there.
              const folders = new Set(
                [...begunIn]
                  .filter(([, volume]) => !at.has(volume) || at.get(volume) !== undefined)
                  .map(([folder]) => folder),
              );
              for (const f of yield* lookInFolders) folders.add(f).add(yield* lyingAt(f));
              // Last, as the looks above can take a while and a change
              // meanwhile is still told.
              watch?.close();
              watch = undefined;
              watched = [];
              watch = yield* watchFolders(outermost(folders), (paths) =>
                Queue.offerUnsafe(told, paths),
              );
              watched = watch.watched;
            });
      // Counted before the first look, so a change during it is seen; a
      // look that fails is taken again at the next change.
      let seen = host.mountsSeen();
      let before: ReadonlyMap<string, string | undefined> = yield* Effect.orElseSucceed(
        where,
        () => new Map(),
      );
      yield* Effect.ignore(queueOn(before, before.keys()));
      // A chunk at a time, so a drive change is told between chunks of a
      // long pass; a chunk whose check fails is checked at the next ask.
      const loop = Effect.gen(function* () {
        if (watchFolders !== undefined) {
          rewatch = (folder) => {
            if (!(watch?.watched ?? []).some((w) => isWithin(folder, w)))
              Queue.offerUnsafe(told, "rewatch");
          };
          lookAgain = () => Queue.offerUnsafe(told, "look_in");
        }
        yield* Effect.ignore(watchAgain(before));
        // Once the watch is set, so a file moved during its walk is told of; a
        // folder a search has walked before that is walked again.
        askSearch({ _tag: "paths", paths: watched });
        askSearch({ _tag: "all" });
        for (;;) {
          // What a watch told goes first, so it waits on one chunk at most.
          const next = yield* Effect.raceFirst(
            Effect.as(host.untilMountsChange(seen), { _tag: "mounts" } as const),
            Effect.raceFirst(
              Effect.map(Queue.takeAll(told), (all) => ({ _tag: "told" as const, all })),
              Effect.map(Queue.takeBetween(queue, 1, CHECK_CHUNK), (chunk) => ({
                _tag: "check" as const,
                chunk,
              })),
            ),
          );
          if (next._tag === "check") {
            for (const r of next.chunk) waiting.delete(r);
            yield* Effect.ignoreCause(check([...new Set(next.chunk)]), { log: true });
            continue;
          }
          // Checked at once, ahead of any pass under way, a chunk at a time.
          if (next._tag === "told") {
            const told_ = next.all;
            yield* Effect.ignoreCause(
              Effect.gen(function* () {
                const looksIn = told_.includes("look_in");
                const had = watch?.watched ?? [];
                if (looksIn || told_.includes("rewatch"))
                  yield* Effect.ignoreCause(watchAgain(before), { log: true });
                // Once the watch is set, as at the start; a folder it is new
                // to is walked again if a search has walked it meanwhile.
                if (looksIn) {
                  const added = (watch?.watched ?? []).filter((f) => !had.includes(f));
                  askSearch({ _tag: "paths", paths: added });
                  askSearch({ _tag: "all" });
                }
                const paths = outermost(told_.flatMap((t) => (typeof t === "string" ? [] : t)));
                if (paths.length === 0) return;
                // Each file not found may have come to one of them, but to
                // none in a work folder, the trash or a hidden folder.
                const indexing = yield* indexable(paths);
                if (indexing.length > 0) askSearch({ _tag: "paths", paths: indexing });
                // With the volumes whose first file came since the last look;
                // `before` stays without them, for the next mount change to
                // tell of them.
                const known = new Map(before);
                for (const v of yield* volumesHeld)
                  if (!known.has(v)) known.set(v, yield* host.mountOf(v));
                const results = yield* resultsAt(known, paths);
                const at = yield* now;
                for (const r of results) checkedAt.set(r, at);
                for (let i = 0; i < results.length; i += CHECK_CHUNK)
                  yield* Effect.ignore(check(results.slice(i, i + CHECK_CHUNK)));
              }),
              { log: true },
            );
            continue;
          }
          seen = host.mountsSeen();
          yield* Effect.gen(function* () {
            const now_ = yield* where;
            // A volume first seen since the last look may have moved too, and
            // one a record's read was told wrongly of has it read again.
            const misread = host.misread();
            const moved = [...now_.keys()].filter(
              (v) => !before.has(v) || before.get(v) !== now_.get(v) || misread.includes(v),
            );
            before = now_;
            yield* Effect.ignore(watchAgain(now_));
            if (moved.length === 0) {
              // A drive answered again where it was.
              if (owed.size > 0 && asksLeft-- > 0) askSearch({ _tag: "owed" });
              return;
            }
            askSearch({ _tag: "mounts", volumes: moved });
            // Removed ones too: their records show their files' paths.
            for (const { result } of yield* sql<{ result: string }>`
            SELECT DISTINCT result FROM library_files
            WHERE volume IN (SELECT value FROM json_each(${JSON.stringify(moved)}))`)
              yield* changed({ type: "result", key: result });
            yield* queueOn(now_, moved);
          }).pipe(Effect.ignoreCause({ log: true }));
        }
      });
      return yield* Effect.ensuring(
        loop,
        Effect.sync(() => {
          rewatch = undefined;
          lookAgain = undefined;
          searchAsks = undefined;
          watch?.close();
        }),
      );
    }) as Effect.Effect<never>,

    // One result's record (records.ts, ResultRecord), undefined for an id
    // never recorded.
    // A read of it asks for a check of its files once their last is a
    // minute old (`askCheck`), whose change, when one moved, reads it again.
    resultRecord: (id: string) =>
      Effect.gen(function* () {
        const v = yield* resultView(id);
        if (v === undefined) return undefined;
        yield* askCheck(id);
        const said = yield* transcripts.ofResult(id);

        const ref = { _tag: "result", id };
        const revision = shownRevision(v);
        const main = v.files.find((f) => f.output === "media");
        // A split result's files are each a part of the item, none its end.
        const [media, ...others] = v.files.filter((f) => f.output === "media");
        const seconds =
          others.length > 0
            ? undefined
            : (media?.arrived as { readonly duration?: number } | undefined)?.duration;
        const fileEnd = seconds ? Math.round(seconds * 1000) : Number.POSITIVE_INFINITY;
        const forgotten = v.files.some((f) => f.state === "offline") ? yield* host.forgotten : [];
        return {
          _tag: "result",
          ref,
          revision,
          message: v.title ?? v.item.id,
          notices: [],
          // Open while its file is where Arroxy put it (`mayOpen`); Find it, by a
          // search or a file the user points at, while a media file it
          // recorded isn't, and the pick alone once one was relocated, so
          // a wrong relocation is undone, or while only a pick can say where
          // it is (`pickAlone`), and Download again beside it; and Remove
          // until it is removed.
          actions:
            v.state === "deleted"
              ? []
              : [
                  ...(v.state === "present" && mayOpen(v.sort)
                    ? openActions({ _tag: "result", id })
                    : []),
                  ...(v.state === "present" && main !== undefined
                    ? [
                        {
                          code: "show_folder",
                          params: { path: main.path },
                          message: english(actions.show_folder, { path: main.path }),
                        },
                      ]
                    : []),
                  ...(v.state === "not_found" &&
                  v.files.some((f) => f.output === "media" && f.state === "not_found")
                    ? findIt(ref)
                    : v.files.some(
                          (f) =>
                            f.output === "media" &&
                            (f.relocated !== undefined ||
                              (f.state === "offline" &&
                                (forgotten.includes(f.volume) ||
                                  (f.seen === undefined &&
                                    f.notFoundSince === undefined &&
                                    f.hash === "")))),
                        )
                      ? findIt(ref).slice(1)
                      : []),
                  // The same again only of one that holds the whole: a link names no less.
                  ...(v.state === "present" || v.partCopy || !holdsWhole(yield* stretchesOf(id))
                    ? []
                    : [
                        {
                          code: "download_again",
                          message: actions.download_again.message,
                          call: {
                            _tag: "add",
                            inputs: [{ _tag: "link", url: v.link }],
                            choices: { kind: v.kind, libraryType: v.libraryType },
                            again: true,
                          },
                        },
                      ]),
                  ...(containerOf(v.files) === undefined
                    ? []
                    : resultActs({
                        ...(inFile(v, main) as {
                          readonly kind: Made;
                          readonly parts: ReadonlyArray<string>;
                        }),
                        asFetched: asFetched(v, v.container),
                        container: containerOf(v.files)!,
                        loudnessTags: v.loudnessTags || v.loudnessNotTagged,
                        // Its segments have the times of the whole.
                        sponsorBlock:
                          sponsorBlockCovers(v.item.site) && holdsWhole(yield* stretchesOf(id)),
                        ...(v.lyrics === undefined ? {} : { lyrics: v.lyrics }),
                        lyricsRefused: lyricsRefused(v.item.site),
                        noSong: v.partCopy || v.libraryType === "podcasts",
                      })
                  ).map((a) => {
                    // A remake names the result at this revision, so that
                    // sent twice it remakes the file once: the second is
                    // skipped, the result having moved past it.
                    const call = {
                      _tag: "add",
                      inputs: [
                        { _tag: "result", id, ...(a.outcome === "in_place" ? { revision } : {}) },
                      ],
                      choices: a.set ?? {},
                    };
                    return {
                      code: a.code,
                      message: actions[a.code].message,
                      call,
                      ...(a.keys.length === 0
                        ? {}
                        : { slots: [{ at: ["choices"], need: "choices", keys: a.keys }] }),
                      outcome: a.outcome,
                      // A remake sends the old file to the trash.
                      ...deletesMark(
                        call,
                        a.outcome === "in_place" ? { remakes: new Set([0]) } : {},
                      ),
                      ...(v.state === "present" ? {} : { unavailable: v.state }),
                    };
                  }),
                  // Asking the site for its captions, for a video or sound
                  // with no transcript, whatever became of its file.  Not a
                  // copy nobody can say what of the item it holds.
                  ...((v.kind === "video" || v.kind === "audio") &&
                  said.transcripts.every((t) => t.source === "translated") &&
                  main !== undefined &&
                  (yield* stretchesOf(id)) !== undefined
                    ? [
                        {
                          code: "get_transcript",
                          message: actions.get_transcript.message,
                          call: {
                            _tag: "edit",
                            batch: [{ ref, patch: { transcript: "get" } }],
                          },
                        },
                      ]
                    : []),
                  // Subtitles its file came without, in any language, as files
                  // beside it or their text alone.  Sound alone has none.
                  ...(v.kind === "video" &&
                  main !== undefined &&
                  (yield* stretchesOf(id)) !== undefined
                    ? [
                        {
                          code: "get_subtitles",
                          message: actions.get_subtitles.message,
                          call: {
                            _tag: "edit",
                            batch: [{ ref, patch: { subtitles: { get: {} } } }],
                          },
                          slots: [
                            {
                              at: ["batch", 0, "patch", "subtitles", "get"],
                              need: "choices",
                              keys: subtitleAsks,
                            },
                          ],
                          ...(v.state === "present" ? {} : { unavailable: v.state }),
                        },
                      ]
                    : []),
                  ...(said.transcripts.length > 0
                    ? [
                        {
                          code: "save_transcript",
                          message: actions.save_transcript.message,
                          call: {
                            _tag: "edit",
                            batch: [{ ref, patch: { transcript: { save: "timed_text" } } }],
                          },
                          slots: [
                            {
                              at: ["batch", 0, "patch", "transcript", "save"],
                              need: "format",
                            },
                          ],
                          ...(v.state === "present" ? {} : { unavailable: v.state }),
                        },
                      ]
                    : []),
                  (() => {
                    const call = { _tag: "remove", batch: [{ ref, revision }] };
                    // With no file of it left, it is only marked as
                    // removed, and there is nothing to ask.
                    const left = v.files.some((f) => f.state !== "not_found");
                    return {
                      code: "remove",
                      message: actions.remove.message,
                      ...deletesMarkOver(call, 1, {}, left),
                      call,
                    };
                  })(),
                ],
          item: v.item,
          kind: v.kind,
          parts: v.parts,
          ...(v.sort === undefined ? {} : { sort: v.sort }),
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
            ...(f.seen === undefined ? {} : { seen: rfc3339(f.seen) }),
            ...(f.notFoundSince === undefined ? {} : { notFoundSince: rfc3339(f.notFoundSince) }),
            ...(f.drive === undefined ? {} : { drive: f.drive }),
            ...(f.relocated === undefined ? {} : { relocated: rfc3339(f.relocated) }),
            ...(f.changed === undefined ? {} : { changed: true }),
          })),
          formats:
            v.formats.length === 0 ? [] : [{ output: "media", formats: v.formats.map(formatView) }],
          // In whole ms from the file's start, as the contract's offsets are:
          // a fast cut's keyframe moves them by fractions of one, and a site
          // may start the first before it.  None ends past the file's own
          // end, as the last does where the site rounds the length up: a
          // part to there would be refused.
          ...((held) => (held.length === 0 ? {} : { chapters: held }))(
            (v.chapters ?? []).flatMap((c) => {
              const start = Math.max(0, Math.round(c.start));
              const end = c.end === undefined ? undefined : Math.min(Math.round(c.end), fileEnd);
              return end === undefined || end <= start
                ? []
                : [{ ...(c.title === "" ? {} : { title: c.title }), start, end }];
            }),
          ),
          ...(v.lyrics === undefined
            ? {}
            : {
                lyrics: {
                  state: v.lyrics.state,
                  source: v.lyrics.source,
                  at: rfc3339(v.lyrics.at),
                },
              }),
          ...(v.fetched === undefined ? {} : { fetched: v.fetched }),
          leftOut: v.leftOut,
          made: rfc3339(v.made),
          ...(v.task === undefined ? {} : { task: { _tag: "task", id: v.task } }),
          ...(v.from === undefined
            ? {}
            : {
                from: {
                  results: v.from.results.map((id) => ({ _tag: "result" as const, id })),
                  set: v.from.set,
                },
              }),
          ...(v.subtitlesInside.length === 0 ? {} : { subtitlesInside: v.subtitlesInside }),
          transcripts: said.transcripts,

          ...(said.checked === undefined ? {} : { transcriptChecked: said.checked }),
        };
      }),

    // Whether result `id` is still at the revision `read`, as its record shows
    // it (any, when none is given), moving it on when `move`.  One read with
    // every file there holds while a file is away, so a remake then fails
    // with its own reason.  For the caller's transaction, so the check and the move
    // are one step: a remake begun is a change to its result, and a button
    // read before it is stale.
    takeAt: (id: string, read: string | undefined, move: boolean) =>
      Effect.gen(function* () {
        const row = (yield* sql<{ revision: number }>`
          SELECT revision FROM library_results WHERE id = ${id}`)[0];
        if (row === undefined) return false;
        if (read !== undefined && read !== String(row.revision)) {
          // Where its files are is read from their drives, so only for a
          // revision that says it and is otherwise the stored one.
          if (!read.startsWith(`${row.revision}:`)) return false;
          const v = yield* resultView(id);
          if (v === undefined || read !== shownRevision(v)) return false;
        }
        if (move) {
          yield* sql`UPDATE library_results SET revision = revision + 1 WHERE id = ${id}`;
          yield* changed({ type: "result", key: id });
        }
        return true;
      }),

    // Find it (`locate`).
    locate,
    // Call when the setting `library.look_in` changes: the look-in folders
    // are watched again, and every file not found searched for, the new
    // folders indexed first.
    lookInChanged: Effect.sync(() => {
      if (lookAgain === undefined) askSearch({ _tag: "all" });
      else lookAgain();
    }),

    // What a result's recorded media was made of, read from the database
    // alone (no file is read), for an action on it: its type, the kind and
    // parts its file holds (`inFile`), what it holds beside them (`record`,
    // or `asFetched`, that nobody recorded it), the picture's codec as the
    // file arrived, and for an action's copy, what it was made from (`from`).
    // Undefined for an id never recorded.
    recordOf: (id: string) =>
      Effect.gen(function* () {
        const r = (yield* sql<{
          kind: string;
          library_type: string;
          record: string;
          formats: string;
          made_from: string | null;
        }>`SELECT kind, library_type, record, formats, made_from FROM library_results
          WHERE id = ${id}`)[0];
        if (r === undefined) return undefined;
        const parts = (yield* sql<{ part: string }>`
          SELECT part FROM library_result_parts WHERE result = ${id} ORDER BY part`).map(
          (p) => p.part,
        );
        const f = (yield* sql<{ arrived: string | null; changed: number }>`
          SELECT arrived, changed FROM library_files WHERE result = ${id} AND output = 'media'
          ORDER BY length(path), path LIMIT 1`)[0];
        const codec = codecOf(f?.arrived ?? null);
        const soundCodec = soundCodecOf(f?.arrived ?? null);
        const record = JSON.parse(r.record) as ResultRecord;
        const file =
          f?.arrived == null
            ? undefined
            : { arrived: JSON.parse(f.arrived) as unknown, changed: f.changed === 1 };
        return {
          ...inFile({ kind: r.kind, parts, formats: JSON.parse(r.formats) }, file),
          asFetched: asFetched({ kind: r.kind, parts }, record.container),
          libraryType: r.library_type,
          record,
          ...(r.made_from === null ? {} : { from: JSON.parse(r.made_from) as MadeFrom }),
          ...(codec === undefined ? {} : { codec }),
          ...(soundCodec === undefined ? {} : { soundCodec }),
          ...frameRateOf(f?.arrived ?? null),
        };
      }),

    // A result's main file, for an act on it such as Open: the first of the
    // media files that give the result its state (a split one's first
    // chapter), checked first (`check`), where its volume is mounted now,
    // with its state; `deleted` for a removed result, `none` for one that
    // recorded no media file; undefined for an id never recorded.
    mainFile: (id: string) =>
      Effect.gen(function* () {
        yield* check([id]);
        const rows = yield* sql<{
          deleted: number | null;
          path: string | null;
          volume: string | null;
          part: string | null;
          not_found: number | null;
          record: string;
        }>`SELECT r.deleted, f.path, f.volume, f.part, f.not_found, r.record
          FROM library_results r
          LEFT JOIN library_files f ON f.result = r.id AND f.output = 'media'
          WHERE r.id = ${id} ORDER BY f.path`;
        if (rows[0] === undefined) return undefined;
        if (rows[0].deleted !== null) return { state: "deleted" } as const;
        const media = rows.flatMap((r) =>
          r.path === null || r.volume === null
            ? []
            : [{ path: r.path, volume: r.volume, part: r.part ?? "", not_found: r.not_found }],
        );
        const f = decidingOf(media)[0];
        if (f === undefined) return { state: "none" } as const;
        return {
          state: yield* fileState(f),
          path: (yield* host.at(f.volume, f.path, 0, false)).path,
          // Split into chapters: the file is its first chapter's alone.
          split: (JSON.parse(rows[0].record) as ResultRecord).split !== undefined,
        } as const;
      }),

    // What the removals of one call share.
    removing: (): Removing => ({ together: new Set(), gone: [], trashTakes: host.trashLook() }),

    // Removes a result: moves its files to the OS's trash, each to its own
    // volume's trash (`trashFile`), and keeps its record as deleted once every
    // file is gone, a file not found counting as gone, so "ever had" still
    // sees it; but a media file whose folder isn't there either, nor the one
    // it was saved into, may be where it can't look, as in a folder the
    // Flatpak is no longer given, and keeps the result as it is.  It judges
    // every file first (`planOf`) and touches none (`refused`, naming each
    // with why, and what each why is, in `LeftFile`) while any is on a volume
    // not mounted, changed since Library recorded it where it would go for
    // good, or would go for good and isn't in `agreed`, the paths the person
    // said yes to.  Those in `agreed` are deleted for
    // good last, once every other file went, and only while none of them
    // changed since Library recorded it, one it can't read counting as
    // changed.  What fails only as it runs (the trash refuses a file, a volume
    // goes away, a drive's trash is turned off) leaves that file where it is
    // and is named the same way, the others already in the trash, so removing
    // again finishes.
    // A file that is or may be another result's by now (`othersFiles`,
    // `goesToo`) stays, unsaid, but named when it can't be read.
    // `revision`, when given, must be the record's, but a removal takes a
    // file gone missing since as gone: a set's earlier removal may have
    // trashed the file two results recorded; a `judge` holds it to all of it.
    // One agreed to that stays because another file did is named again too.
    // `how`: `look` checks the files (`check`) and judges them, changing
    // nothing else; `judge` is a look that asks no drive about its trash,
    // which can take a while, so it names no file for that; `remove` holds the
    // result's lock, so no replace or extra lands in its folder meanwhile, and
    // once its verdict passed, first finishes a replace a drive cut short, so
    // the file it put in place is the one trashed.  `still`, asked under the
    // lock before the first file goes, says whether it goes after all.
    // `checked`: the caller ran `check` on it just now.
    removeResult: (
      id: string,
      revision: string | undefined,
      how: "judge" | "look" | "remove",
      at: Micros,
      {
        agreed = [],
        goesToo = () => Effect.succeed(false),
        trashTakes = host.trashLook(),
        still = Effect.succeed(true),
        checked = false,
      }: NonNullable<Parameters<RemoveResult>[4]> = {},
    ): Effect.Effect<RemovedResult, unknown> => {
      // One the Flatpak doesn't share may show, empty, above one it does.
      const there = (folder: string) =>
        Effect.gen(function* () {
          const st = yield* Effect.orElseSucceed(disk.stat(folder), () => undefined);
          return st !== undefined && !(yield* unshared(folder));
        });
      // What became of a file not found at `at`: `gone` from a folder that is
      // there, its own, or the one the result was saved into, whose folders the
      // person may delete whole; else why it can't tell (`LeftFile`).  Never
      // `gone` for one still recorded by a way round (`putRight`), which says
      // nothing of the folder its file is in.
      const goneFrom = ({ path: at, volume }: ResultFileView) =>
        Effect.gen(function* () {
          const mount = yield* host.mountOf(volume);
          const recorded = yield* sql<{ path: string; stem: string }>`
            SELECT f.path, r.stem FROM library_files f JOIN library_results r ON r.id = f.result
            WHERE f.result = ${id} AND f.volume = ${volume} AND f.relocated IS NULL`;
          if (
            mount !== undefined &&
            recorded.some(
              (f) => path.join(mount, f.path) === at && tailsIn(f.stem, f.path).length > 0,
            )
          )
            return "unseen" as const;
          const own = path.dirname(at);
          if (yield* there(own)) return "gone" as const;
          const r = (yield* sql<{ root: string | null; root_volume: string | null }>`
            SELECT root, root_volume FROM library_results WHERE id = ${id}`)[0];
          if (r !== undefined && r.root !== null && r.root_volume !== null) {
            const base = yield* host.at(r.root_volume, r.root, 0);
            if (base._tag === "mounted" && isWithin(at, base.path) && (yield* there(base.path)))
              return "gone" as const;
          }
          // Only where its drive is there and says so: a look that failed, a
          // folder the Flatpak doesn't share, or one behind a link to a drive
          // that isn't there, tells nothing.
          const looked = yield* Effect.result(disk.stat(own));
          return mount !== undefined &&
            looked._tag === "Success" &&
            looked.success === undefined &&
            (yield* host.folderState(own, yield* now))._tag === "ready"
            ? ("folder_gone" as const)
            : ("unseen" as const);
        });
      const verdict = (revision: string | undefined) =>
        Effect.gen(function* () {
          const v = yield* resultView(id);
          if (v === undefined) return { _tag: "not_found" } as const;
          const now = shownRevision(v);
          if (
            revision !== undefined &&
            revision !== now &&
            (how === "judge" || !onlyLostSince(revision, v))
          )
            return { _tag: "changed_since", revision: now } as const;
          if (v.state === "deleted") return { _tag: "unchanged", revision: now } as const;
          const offline = v.files.filter((f) => f.state === "offline");
          if (offline.length > 0)
            return {
              _tag: "refused",
              revision: now,
              files: offline.map((f) => ({ path: f.path, why: "offline" as const })),
            } as const;
          const unseen: Array<LeftFile> = [];
          for (const f of v.files) {
            if (f.output !== "media" || f.state !== "not_found") continue;
            const why = yield* goneFrom(f);
            if (why !== "gone") unseen.push({ path: f.path, why });
          }
          if (unseen.length > 0) return { _tag: "refused", revision: now, files: unseen } as const;
          return { _tag: "removed", revision: now, view: v } as const;
        });
      type Looked = Effect.Success<ReturnType<typeof lookAt>>;
      const lookAt = (f: ResultFileView) => Effect.result(disk.stat(f.path));
      // Why a file that would go for good may not, though the person agrees:
      // none while it is as Library recorded it, or no longer there.
      const unsafe = (f: ResultFileView, st: Looked): "changed" | "offline" | undefined =>
        st._tag === "Failure"
          ? isOffline(st.failure)
            ? "offline"
            : "changed"
          : st.success !== undefined &&
              (f.changed === true || st.success.size !== f.size || st.success.mtime !== f.mtime)
            ? "changed"
            : undefined;
      // How each file this removal takes would go: to the trash, or for good,
      // which the person agrees to first; and those that would go for good but
      // may not.  A file is weighed by its size now, not the one recorded.
      const planOf = (
        files: ReadonlyArray<ResultFileView>,
        others: ReadonlyMap<string, unknown>,
        takesIt: Removing["trashTakes"] = trashTakes,
      ) =>
        Effect.gen(function* () {
          const trash: Array<ResultFileView> = [];
          const forGood: Array<{ readonly f: ResultFileView; readonly why: LeftFile["why"] }> = [];
          const kept: Array<LeftFile> = [];
          for (const f of files) {
            if (f.state !== "present" || others.has(f.path)) continue;
            const st = yield* lookAt(f);
            const now = st._tag === "Success" ? st.success : f;
            // Gone since the check: `trash` and a last read of it tell.
            const takes = now === undefined ? "takes" : yield* takesIt(f.path, now.size);
            const why = unsafe(f, st);
            if (takes === "takes") trash.push(f);
            else if (why === undefined) forGood.push({ f, why: takes });
            else kept.push({ path: f.path, why });
          }
          const asks = forGood.map(({ f, why }) => ({ path: f.path, why }));
          // What keeps the result as it is, agreed to or not.
          const holds = kept.length > 0 ? kept : asks;
          const left = holds === asks && asks.every((a) => agreed.includes(a.path)) ? [] : holds;
          return { trash, forGood: forGood.map(({ f }) => f), asks, holds, left };
        });
      if (how !== "remove")
        return Effect.gen(function* () {
          if (!checked) yield* check([id]);
          const c = yield* verdict(revision);
          if (c._tag !== "removed") return c;
          const { files } = c.view;
          // Another result's file is no reason to stay; whose each is takes
          // reading every record of the drive, so only once one is.
          let left = how === "judge" ? [] : (yield* planOf(files, new Map())).left;
          if (left.length > 0)
            left = (yield* planOf(files, yield* othersFiles(id, goesToo, true))).left;
          return left.length > 0
            ? ({ _tag: "refused", revision: c.revision, files: left } as const)
            : ({ _tag: "removed", revision: c.revision } as const);
        });
      // Whether a file of it went, or may have, now or in a removal before.
      let took = false;
      return Effect.gen(function* () {
        took = goingAway.has(id);
        yield* check([id]);
        let c = yield* verdict(revision);
        if (c._tag !== "removed") return c;
        if ((yield* finishJournal(id)) !== undefined) c = yield* verdict(undefined);
        if (c._tag !== "removed") return c;
        if (!(yield* still)) return { _tag: "stays", revision: c.revision } as const;
        const v = c.view;
        const others = yield* othersFiles(id, goesToo);
        const plan = yield* planOf(v.files, others);
        if (plan.left.length > 0)
          return { _tag: "refused", revision: c.revision, files: plan.left } as const;
        goingAway.add(id);
        yield* texts.leaving({ _tag: "result", id }, true);
        const left: Array<LeftFile> = [];
        // Each file is read again after it went: one still there was
        // refused, and one whose volume went away meanwhile is offline
        // (Host's `present`), never counted gone.
        const look = (f: ResultFileView, why: LeftFile["why"] = "refused") =>
          Effect.gen(function* () {
            const there = yield* host.present(f.path);
            if (there !== "absent")
              left.push({ path: f.path, why: there === "offline" ? "offline" : why });
            return there;
          });
        const gone = (f: ResultFileView, why?: LeftFile["why"]) =>
          Effect.map(look(f, why), (there) => void (took ||= there !== "present"));
        for (const f of v.files)
          if (f.state === "present" && others.get(f.path) === "unread") yield* look(f);
        for (const f of plan.trash) {
          const trashed = yield* Effect.result(host.trash(f.path));
          if (trashed._tag === "Success" && trashed.success === "no_trash") {
            // The drive's trash changed since it was looked at.
            const { holds } = yield* planOf([f], others, host.trashLook());
            left.push(...(holds.length > 0 ? holds : [{ path: f.path, why: "no_trash" as const }]));
          } else yield* gone(f);
        }
        if (left.length === 0)
          for (const f of plan.forGood) {
            const why = unsafe(f, yield* lookAt(f));
            if (why !== undefined) left.push({ path: f.path, why });
          }
        if (left.length > 0)
          left.push(...plan.asks.filter((a) => !left.some((l) => l.path === a.path)));
        else
          for (const f of plan.forGood) {
            yield* Effect.result(disk.remove(f.path));
            yield* gone(f, "not_deleted");
          }
        if (left.length > 0) {
          // Files that did go changed what the record shows: the check
          // records them and tells clients to read it again.
          yield* check([id]);
          const after = yield* resultView(id);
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
            if (rows[0] === undefined) return undefined;
            // The queue counts those a batch left without some.
            if (yield* transcripts.forget(id)) yield* changed({ type: "queue", key: "" });
            // As its row's end takes them of a found file (migrations/reading.ts, `ofFile`).
            for (const its of ["play_places", ...(texts.kept ? ["text_work", "ask_answers"] : [])])
              yield* sql`DELETE FROM ${sql(its)} WHERE result = ${id}`;
            yield* changed({ type: "result", key: id });
            const [item] = yield* sql<ItemKey>`SELECT item_site AS site, item_id AS id
              FROM library_results WHERE id = ${id}`;
            yield* shown.removed(item!);
            return rows[0];
          }),
        );
        if (marked !== undefined) {
          took = false;
          yield* texts.forgotten({ _tag: "result", id });
          return { _tag: "removed", revision: String(marked.revision) } as const;
        }
        const again = yield* resultView(id);
        return { _tag: "changed_since", revision: shownRevision(again ?? v) } as const;
      }).pipe(
        Effect.ensuring(Effect.sync(() => void (took || goingAway.delete(id)))),
        inResult(id),
      );
    },

    selectResults,
    pageResults,
    groupResults,
    // Checks each file of `results` and stores what it found (`check`), for
    // an act about to judge them.
    check,

    // A result's transcripts (transcripts.ts): recording what making one
    // came to, a change to the result's record, where its current one says
    // a search's words, and reading it as passages.  A result removed has
    // none, and a transcript made for it after is dropped; false then.
    recordTranscript: (result: string, outcome: Outcome, at: Micros, batch?: string) =>
      sql.withTransaction(
        Effect.gen(function* () {
          const live = yield* sql`
            SELECT id FROM library_results WHERE id = ${result} AND deleted IS NULL`;
          if (live.length === 0) return false;
          yield* transcripts.record(result, outcome, at, batch);
          yield* sql`UPDATE library_results SET revision = revision + 1 WHERE id = ${result}`;
          yield* changed({ type: "result", key: result });
          return true;
        }),
      ),
    /** The things with a file whose text stands so (texts/texts.ts); from memory. */
    textsStanding: texts.standing,
    /** Whether a text of this file is still to come; from memory. */
    textGoing: texts.going,
    // What a result was told since `at`: a transcript, or why it has none.
    transcriptTold: (result: string, at: Micros) =>
      Effect.gen(function* () {
        const made = yield* sql`
          SELECT 1 FROM library_transcripts WHERE result = ${result} AND made >= ${at} LIMIT 1`;
        const [why] = yield* sql<{ reason: string; failure: string | null }>`
          SELECT reason, failure FROM library_transcript_checks
          WHERE result = ${result} AND at >= ${at}`;
        return {
          made: made.length > 0,
          ...(why === undefined
            ? {}
            : {
                missing: {
                  _tag: "missing" as const,
                  reason: why.reason as TranscriptMissing,
                  ...(why.failure === null
                    ? {}
                    : { failure: JSON.parse(why.failure) as { readonly [k: string]: unknown } }),
                },
              }),
        };
      }),
    // Forgets why the last asking brought nothing, once one brought it all.
    forgetTextCheck: (result: string) =>
      sql.withTransaction(
        Effect.gen(function* () {
          const gone = yield* sql`
            DELETE FROM library_transcript_checks WHERE result = ${result} RETURNING result`;
          if (gone.length === 0) return;
          yield* sql`UPDATE library_results SET revision = revision + 1 WHERE id = ${result}`;
          yield* changed({ type: "result", key: result });
        }),
      ),
    // The results a batch left without some of their subtitles (contract
    // `ResultWhere.textMissing`): how many, and whether any was asked for
    // inside its file; them with the choices each was
    // asked for with, and letting go of them all, which leaves each result
    // saying why.
    textMissingCount: Effect.map(
      sql<{ n: number; inside: number | null }>`
        SELECT count(*) AS n, max(${sql.literal(saidIn("c.batch", '$."embed.subtitles"'))} = 1) AS inside
        FROM library_transcript_checks c
        JOIN library_results r ON r.id = c.result AND r.deleted IS NULL
        WHERE c.batch IS NOT NULL`,
      (rows) => ({ count: rows[0]!.n, inside: rows[0]!.inside === 1 }),
    ),
    textMissing: sql<{ result: string; asked: string }>`
      SELECT c.result, c.batch AS asked FROM library_transcript_checks c
      JOIN library_results r ON r.id = c.result AND r.deleted IS NULL
      WHERE json_valid(c.batch)`,
    forgetTextMissing: sql`
      UPDATE library_transcript_checks SET batch = NULL WHERE batch IS NOT NULL`,
    // Whether the result keeps a transcript of each of these tracks, which a
    // task that finds it had needn't fetch the captions for again.
    hasTranscripts: transcripts.has,
    // Where each of these results' transcripts says `words`, at the times its file has.
    transcriptHits: (results: ReadonlyArray<string>, words: string) =>
      Effect.flatMap(
        Effect.forEach(results, (id) => Effect.map(heldOf(id), (held) => ({ id, held }))),
        (placed) => transcripts.hits(placed, words),
      ),
    // What a result's site says of it: kept, as `text`, read whole, and for
    // each of some, the words around the first place that says `words`.
    describe: transcripts.describe,
    describeAsSource: transcripts.describeAsSource,
    description: transcripts.description,
    described: transcripts.described,
    // A result's transcript, or a found file's, as passages, at the times its file has.
    passages: (owner: string, where: Parameters<typeof transcripts.passages>[1]) =>
      Effect.flatMap(
        sql`SELECT 1 FROM library_found WHERE id = ${owner}`,
        (own): Effect.Effect<Held, unknown> =>
          own.length > 0 ? Effect.succeed({}) : heldOf(owner),
      ).pipe(Effect.flatMap((held) => transcripts.passages(owner, where, held))),
    // The stretches of its item a result's file holds.
    stretchesOf,
    // Saves a kept transcript as a file beside the result's own, at the
    // times its file has: a subtitle file is named as one, so players find
    // it, and any other `<name>.transcript`.  `under`: with its translation
    // into this language.
    saveTranscript: (
      result: string,
      format: TranscriptFormat,
      which: Which | undefined,
      under?: string,
    ) =>
      Effect.gen(function* () {
        const held = yield* heldOf(result);
        const kept = yield* transcripts.text(result, which, held, under);
        const [r] = yield* sql<{ title: string | null; link: string }>`
          SELECT i.catalog ->> '$.title' AS title, i.link FROM library_results r
          JOIN library_items i ON i.site = r.item_site AND i.id = r.item_id
          WHERE r.id = ${result} AND r.deleted IS NULL`;
        if (kept === undefined || r === undefined)
          return { _tag: "not", why: "no_transcript" } as const;
        const { text, ext } = savedAs(
          format,
          { title: r.title ?? r.link, link: r.link, source: sourceLine(kept, under) },
          kept.lines,
          held.chapters,
        );
        const words = format === "text" || format === "timed_text" || format === "markdown";
        const both = under === undefined ? "" : `+${under}`;
        return yield* saveBeside(
          result,
          {
            output: words ? "transcript" : "subtitles",
            part: `transcript:${kept.source}:${kept.language ?? ""}${both}`,
            ext,
            ...(words
              ? { suffix: ".transcript" }
              : kept.language === undefined
                ? {}
                : { tag: `${kept.language}${both}` }),
          },
          text,
        );
      }),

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
    // the item, its best state, had when any of them is, `by` the best of
    // those results, while its files are there.
    judgeEntry,
    // The path of each of these files where its volume is mounted now,
    // undefined while it isn't, each volume looked up once however many
    // files it holds.
    pathsOf: (
      files: ReadonlyArray<HadBy>,
    ): Effect.Effect<(file: HadBy) => string | undefined, unknown> =>
      Effect.gen(function* () {
        const mounts = new Map<string, string | undefined>();
        for (const f of files)
          if (!mounts.has(f.volume)) mounts.set(f.volume, yield* host.mountOf(f.volume));
        return (f) => {
          const mount = mounts.get(f.volume);
          return mount === undefined ? undefined : path.join(mount, f.path);
        };
      }),
    // What the person has each of `items` by, if anything, with its title
    // (`hadResultOf`): one read finds the items with any result or file in
    // their folders, and only those are judged.
    hadItems: (
      items: ReadonlyArray<Lasting>,
    ): Effect.Effect<
      (item: { readonly site: string; readonly id: string }) => Had | undefined,
      unknown
    > =>
      Effect.gen(function* () {
        const keyOf = (i: { readonly site: string; readonly id: string }) =>
          JSON.stringify([i.site, i.id]);
        const had = new Map<string, Had>();
        const lasting = new Map(
          items.flatMap((i) => (i.length === undefined ? [] : [[keyOf(i), i] as const])),
        );
        const asked = sql`(SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]')
          FROM json_each(${JSON.stringify(items.map((i) => [i.site, i.id]))}))`;
        if (items.length > 0)
          for (const r of yield* sql<{ item_site: string; item_id: string }>`
            SELECT item_site, item_id FROM library_results
              WHERE (item_site, item_id) IN ${asked} AND part_copy = 0
            UNION SELECT item_site, item_id FROM library_found_files
              WHERE (item_site, item_id) IN ${asked}`) {
            const item = { site: r.item_site, id: r.item_id };
            const one = yield* hadResultOf(lasting.get(keyOf(item)) ?? item);
            if (one !== undefined) had.set(keyOf(item), one);
          }
        return (item) => had.get(keyOf(item));
      }),
    // How many of a list's item entries, and of the lists it holds, lead to
    // an item the library has as `duplicates` counts it, for a result of
    // `kind` made from any parts, over every entry ever recorded for them,
    // kept until the library next changes.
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
        // Read in one query and judged by `hadOf`'s rule, since a list's
        // record is read again after each delivery: asked entry by entry, a
        // playlist of thousands took tens of thousands of queries each time.
        // CROSS JOIN keeps SQLite from starting at the results, which goes
        // through a whole large library for a short list.
        const ofList = sql`((e.list_site = ${list.site} AND e.list_id = ${list.id})
          OR (${own === true ? 0 : 1} = 1 AND EXISTS (SELECT 1 FROM library_entries t
            WHERE t.list_site = ${list.site} AND t.list_id = ${list.id} AND t.is_list = 1
              AND t.leads_site = e.list_site AND t.leads_id = e.list_id)))`;
        const rows = holdsLists
          ? []
          : yield* sql<{
              entry: string;
              result: string;
              kind: string;
              deleted: number | null;
              parts: number;
              part: string | null;
              volume: string | null;
              not_found: number | null;
            }>`
          SELECT e.id AS entry, r.id AS result, r.kind, r.deleted,
            (SELECT count(*) FROM library_result_parts p WHERE p.result = r.id) AS parts,
            f.part, f.volume, f.not_found
          FROM library_entries e
          CROSS JOIN library_results r
            ON r.item_site = e.leads_site AND r.item_id = e.leads_id AND r.part_copy = 0
          LEFT JOIN library_files f ON f.result = r.id AND f.output = 'media'
          WHERE e.is_list = 0
            AND ${ofList}
          UNION ALL SELECT e.id, f.id, f.kind, NULL, 0, '', f.volume, f.not_found
          FROM library_entries e
          CROSS JOIN library_found_files f
            ON f.item_site = e.leads_site AND f.item_id = e.leads_id
          WHERE e.is_list = 0 AND ${ofList} AND ${sql.literal(heldWhole("f"))}`;
        // An item with no picture or sound is taken as served, as a document,
        // a file or images, whatever media kind the choices ask for.
        const kinds =
          kind === "video" || kind === "audio" || kind === "picture"
            ? [kind, "documents", "files", "images"]
            : [kind];
        const results = new Map<
          string,
          {
            readonly deleted: boolean;
            readonly entries: Set<string>;
            readonly media: Array<{ part: string; volume: string; not_found: number | null }>;
          }
        >();
        for (const r of rows) {
          if (kind !== "as_served" && !kinds.some((k) => isOfKind(k, r.kind, r.parts))) continue;
          const one = results.get(r.result) ?? {
            deleted: r.deleted !== null,
            entries: new Set<string>(),
            media: [],
          };
          one.entries.add(r.entry);
          if (r.part !== null && r.volume !== null)
            one.media.push({ part: r.part, volume: r.volume, not_found: r.not_found });
          results.set(r.result, one);
        }
        const skips = skippedBy(duplicates ?? SHIPPED_DUPLICATES);
        const hadEntries = new Set<string>();
        for (const r of results.values())
          if (skips.includes(yield* stateOf({ deleted: r.deleted, media: decidingOf(r.media) })))
            for (const e of r.entries) hadEntries.add(e);
        const had = hadEntries.size;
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
    // catalog fields, a list's title among them, for a list its kind and
    // its total when its listing said one, and for an item that isn't one
    // how long it runs as the entry leading to it first listed most recently
    // gave it, unless that entry was live.  Undefined for one it never
    // recorded.
    known: (item: ItemKey) => Effect.map(knownOf([item]), ([k]) => k?.known),
    // `known` of each of `items` it recorded, in one read.
    knownOf,

    // An item the library knows, for its record: its own link, catalog
    // fields, whether it is gone at its site and whether it is a list, and
    // per kind it has results of (part copies left out) the best of those
    // results' own states, or being made, and their ids, in that order, then
    // newest first; a deleted one's only while the state is `deleted`.
    // Undefined for one it never recorded.
    // `withResults` false leaves the results out, whose states may take a
    // look at each one's files.
    item: (item: { readonly site: string; readonly id: string }, withResults = true) =>
      Effect.gen(function* () {
        const row = (yield* sql<{
          link: string;
          catalog: string;
          gone: number | null;
          list: number;
          following: number | null;
          revision: number;
        }>`
          SELECT i.link, i.catalog, i.gone, i.revision,
            EXISTS (SELECT 1 FROM library_lists l WHERE l.site = i.site AND l.id = i.id) AS list,
            (SELECT f.since FROM library_following f WHERE f.site = i.site AND f.id = i.id) AS following
          FROM library_items i WHERE i.site = ${item.site} AND i.id = ${item.id}`)[0];
        if (row === undefined) return undefined;
        const kinds = withResults
          ? yield* sql<{ kind: string }>`
              SELECT DISTINCT kind FROM library_results
              WHERE item_site = ${item.site} AND item_id = ${item.id} AND part_copy = 0 ORDER BY kind`
          : [];
        const results: Array<{
          readonly kind: string;
          readonly state: ResultState;
          readonly ids: ReadonlyArray<string>;
        }> = [];
        for (const { kind } of kinds) {
          const each = yield* Effect.forEach(yield* resultsOf(item.site, item.id, kind), (r) =>
            Effect.map(stateOf(r), (s) => ({ id: r.id, state: s })),
          );
          const making = yield* beingMade(item, kind, undefined);
          const state = best([
            ...each.map((r) => r.state),
            ...(making ? ["being_made" as const] : []),
          ]);
          results.push({
            kind,
            state,
            ids: each
              .filter((r) => state === "deleted" || r.state !== "deleted")
              .toSorted((a, b) => precedence.indexOf(a.state) - precedence.indexOf(b.state))
              .map((r) => r.id),
          });
        }
        return {
          link: row.link,
          catalog: catalogOf(row.catalog),
          gone: row.gone !== null,
          isList: row.list === 1,
          // Moved by each thing a person writes of it: following it, taking
          // it out and putting it back.
          revision: String(row.revision),
          ...(row.following === null ? {} : { followingSince: row.following as Micros }),
          results,
        };
      }),

    // The item's results that hold only a part of it, newest first, each
    // with its state, deleted ones left out.
    partsOf: (item: { readonly site: string; readonly id: string }) =>
      Effect.gen(function* () {
        const rows = yield* sql<{ id: string; kind: string }>`
          SELECT id, kind FROM library_results
          WHERE item_site = ${item.site} AND item_id = ${item.id}
            AND part_copy = 1 AND deleted IS NULL ORDER BY made DESC`;
        return yield* Effect.forEach(rows, (r) =>
          Effect.gen(function* () {
            const media = yield* mediaOf(r.id);
            return { ...r, state: yield* stateOf({ deleted: false, media }) };
          }),
        );
      }),

    // Looks for the files of a download an earlier Arroxy finished, then
    // answers what it found of its main file (`EarlierFile`), and the writes
    // that record it, for the caller's transaction (`write`): its item, or
    // only the title it lacks where the library knows it, and its result,
    // made by `task` at `made`; with neither, a file only its name tells of
    // (old-files.ts), made when its drive says.  The writes answer the
    // result: the one that already has the main file at that path, as where
    // a later download put its own there, else this one; and `known`, that
    // this download was recorded before, whatever became of it since, which
    // writes nothing.  A result at that path with no task is this download,
    // known now for what it was: it becomes this task's, of its kind, date
    // and other files, since a task's record finds its size and its file's
    // actions by the result it made.  A file gone from its drive is recorded
    // as not found, so every client says so and Find it takes another place
    // for it; one whose drive isn't there, or gives no answer, is offline
    // until the drive is back, or a person's pick says where it is now
    // (`neverHere`).
    //
    // What nobody recorded isn't guessed: its parts stay empty
    // (`holdsParts`), and its files' hashes `""`, not read yet, since
    // reading every old file whole would take hours (`neverRead`).  Such a
    // file is relocated by its file ID or a person's pick, never by its
    // hash, and no pass remakes it (`source`).
    recordEarlier: (r: {
      readonly id: string;
      readonly task?: string;
      readonly item: ItemKey;
      readonly link: string;
      readonly title?: string;
      readonly kind: Made;
      readonly partCopy: boolean;
      readonly libraryType: string;
      readonly made?: Micros;
      readonly files: ReadonlyArray<{
        readonly output: string;
        readonly path: string;
        readonly size?: number;
      }>;
    }): Effect.Effect<
      {
        /** Absent for a download with no file. */
        readonly found?: EarlierFile;
        readonly write: Effect.Effect<{ readonly result?: string; readonly known?: true }, unknown>;
      },
      unknown
    > =>
      Effect.gen(function* () {
        const at = yield* now;
        const files = yield* Effect.forEach(r.files, (f) =>
          Effect.gen(function* () {
            // Its folder's, which many share: Host keeps what it resolves.
            const v = yield* host.volumeNamed(path.dirname(f.path));
            const st = yield* Effect.result(disk.stat(f.path));
            const seen =
              st._tag === "Success" && st.success?.file === true ? st.success : undefined;
            const found: EarlierFile =
              seen !== undefined
                ? seen.size > 0
                  ? "there"
                  : "empty"
                : st._tag === "Success" && (yield* host.mountOf(v.key)) !== undefined
                  ? "gone"
                  : "unseen";
            return {
              ...f,
              v: { ...v, within: path.join(v.within, path.basename(f.path)) },
              st: seen,
              found,
            };
          }),
        );
        const main = files[0];
        const write = Effect.gen(function* () {
          if ((yield* sql`SELECT 1 FROM library_results WHERE id = ${r.id}`).length > 0)
            return { result: r.id, known: true } as const;
          const [item] = yield* sql<{ link: string; title: string | null }>`
            SELECT link, catalog ->> '$.title' AS title FROM library_items
            WHERE site = ${r.item.site} AND id = ${r.item.id}`;
          if (item === undefined || (item.title === null && r.title !== undefined))
            yield* recordItem(
              r.item,
              item?.link ?? r.link,
              r.title === undefined ? {} : { title: r.title },
              "keeps",
            );
          if (main === undefined) return {};
          const record = (result: string) =>
            Effect.gen(function* () {
              for (const [i, f] of files.entries())
                yield* sql`
                  INSERT OR IGNORE INTO library_files
                    (result, output, part, path, volume, size, hash, mtime, seen, file_id, not_found)
                  VALUES (${result}, ${f.output}, ${i === 0 ? "" : String(i)}, ${f.v.within}, ${f.v.key},
                    ${f.st?.size ?? f.size ?? 0}, '', ${f.st?.mtime ?? 0},
                    ${f.st === undefined ? null : at}, ${f.st?.id ?? null},
                    ${f.found === "gone" ? at : null})`;
              yield* changed({ type: "result", key: result });
              yield* shown.arrived(r.item);
              return { result };
            });
          const drive = main.st?.birth ?? main.st?.mtime;
          const made =
            r.made ?? (drive === undefined ? at : Math.min(at, Math.max(0, drive * 1000)));
          // One that lost the place (`lostPlace`) has no file there.
          const has = (yield* sql<{ result: string; task: string | null }>`
            SELECT f.result, x.task FROM library_files f JOIN library_results x ON x.id = f.result
            WHERE f.volume = ${main.v.key} AND f.path = ${main.v.within} AND x.deleted IS NULL
              AND ${keepsPlace}
            ORDER BY x.made DESC LIMIT 1`)[0];
          if (r.task !== undefined && has?.task === r.task)
            return { result: has.result, known: true } as const;
          // Old Arroxy had it, however a list or a download here did too.
          yield* shown.unsaid(r.item);
          if (has !== undefined) {
            if (r.task === undefined || has.task !== null) return { result: has.result };
            yield* sql`UPDATE library_results SET task = ${r.task}, epoch = 1, kind = ${r.kind},
              part_copy = ${r.partCopy ? 1 : 0}, made = ${made}, revision = revision + 1
              WHERE id = ${has.result}`;
            return yield* record(has.result);
          }
          const { within } = main.v;
          yield* sql`
            INSERT INTO library_results
              (id, item_site, item_id, kind, part_copy, library_type, task, epoch, made, volume, stem)
            VALUES (${r.id}, ${r.item.site}, ${r.item.id}, ${r.kind}, ${r.partCopy ? 1 : 0},
              ${r.libraryType}, ${r.task ?? null}, ${r.task === undefined ? null : 1}, ${made},
              ${main.v.key}, ${within.slice(0, within.length - path.extname(within).length)})`;
          return yield* record(r.id);
        });
        return { ...(main === undefined ? {} : { found: main.found }), write };
      }),

    // Of `items`, those the library has no result of, whatever its kind and
    // a removed one counted, nor one being made; a part copy is neither.
    without: (items: ReadonlyArray<ItemKey>): Effect.Effect<ReadonlyArray<ItemKey>, unknown> =>
      sql<ItemKey>`
        SELECT DISTINCT i.value ->> 0 AS site, i.value ->> 1 AS id
        FROM json_each(${JSON.stringify(items.map((i) => [i.site, i.id]))}) i
        WHERE NOT EXISTS (SELECT 1 FROM library_results r WHERE r.item_site = i.value ->> 0
            AND r.item_id = i.value ->> 1 AND r.part_copy = 0)
          AND NOT EXISTS (SELECT 1 FROM library_making m WHERE m.item_site = i.value ->> 0
            AND m.item_id = i.value ->> 1 AND m.part_copy = 0)`,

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

    // **A person follows a list** (ARCHITECTURE.md, Library): the mark is on
    // the item's record, so a renamed channel stays followed.  The record is
    // made from `link` and `title` when no task found the item yet, and a
    // one a probe or listing gave is kept.  Following again keeps the first
    // time.
    follow: (
      item: ItemKey,
      link: string,
      title: string | undefined,
      at: Micros,
    ): Effect.Effect<void, unknown> =>
      Effect.gen(function* () {
        yield* recordNew(item, link, title);
        const now = yield* sql`INSERT OR IGNORE INTO library_following (site, id, since)
          VALUES (${item.site}, ${item.id}, ${at}) RETURNING site`;
        if (now.length > 0) yield* personWrote(item);
        yield* itemChanged(item);
      }),

    // Stops following; the item's record stays.
    unfollow: (item: ItemKey): Effect.Effect<void, unknown> =>
      sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`DELETE FROM library_following WHERE site = ${item.site} AND id = ${item.id}`;
          yield* personWrote(item);
          yield* itemChanged(item);
        }),
      ),

    // The items a person follows with each one's link and since when,
    // oldest follow first.
    following: (): Effect.Effect<
      ReadonlyArray<{ readonly item: ItemKey; readonly link: string; readonly since: Micros }>,
      unknown
    > =>
      Effect.map(
        sql<{ site: string; id: string; link: string; since: number }>`
          SELECT f.site, f.id, i.link, f.since FROM library_following f
          JOIN library_items i ON i.site = f.site AND i.id = f.id
          ORDER BY f.since, f.rowid`,
        (rows) =>
          rows.map((r) => ({
            item: { site: r.site, id: r.id },
            link: r.link,
            since: r.since as Micros,
          })),
      ),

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

    // What a look-up of the lyrics of `item`'s song found before, so that
    // downloading it again asks nobody: its newest result's record, with the
    // words where its state has some, read from the file they are in.  None
    // for a song whose look-up got no answer, or whose file isn't there.
    lyricsKnown: (
      item: ItemKey,
    ): Effect.Effect<
      { readonly record: LyricsRecord; readonly text?: string } | undefined,
      unknown
    > =>
      Effect.gen(function* () {
        const rows = yield* sql<{ id: string; lyrics: string }>`
          SELECT id, json_extract(record, '$.lyrics') AS lyrics FROM library_results
          WHERE item_site = ${item.site} AND item_id = ${item.id}
            AND json_extract(record, '$.lyrics') IS NOT NULL
          ORDER BY made DESC, rowid DESC`;
        for (const r of rows) {
          const record = JSON.parse(r.lyrics) as LyricsRecord;
          if (record.state === "instrumental" || record.state === "none") return { record };
          if (!hasWords(record.state)) continue;
          const text = yield* lyricsText(r.id);
          if (text !== undefined) return { record, text };
        }
        return undefined;
      }),
    // The words in `result`'s lyrics file as it is now, whoever changed it;
    // none for a result with no such file, or one that can't be read now.
    lyricsText: (result: string) => lyricsText(result),
    // Keeps what a rework that left `result`'s file as it was made it by, as
    // `replace` keeps it of one that remade it.
    recordMade: (result: string, made: Pick<ResultRecord, "made" | "madeOwn">) =>
      Effect.gen(function* () {
        if (made.made === undefined) return;
        yield* sql`UPDATE library_results SET record = json_set(record,
          '$.made', json(${JSON.stringify(made.made)}),
          '$.madeOwn', json(${JSON.stringify(made.madeOwn ?? [])})) WHERE id = ${result}`;
      }),
    // Where that file is now.
    lyricsFile: (result: string) => lyricsFile(result),
    // Makes `lyrics` what `result` keeps of its look-up, none when they were
    // taken out, and sends the file its earlier ones are in to the trash; the
    // new ones' file is then delivered beside it.  Done again, it changes
    // nothing: a look-up is known by its time.  A file the trash refuses, or
    // whose drive has none, stays, and is recorded no more: its path is answered.
    setLyrics: (
      result: string,
      lyrics: LyricsRecord | undefined,
    ): Effect.Effect<string | undefined, unknown> =>
      Effect.gen(function* () {
        const r = (yield* sql<{ lyrics: string | null }>`
          SELECT json_extract(record, '$.lyrics') AS lyrics FROM library_results
          WHERE id = ${result} AND deleted IS NULL`)[0];
        const had = r?.lyrics == null ? undefined : (JSON.parse(r.lyrics) as LyricsRecord);
        if (r === undefined || had?.at === lyrics?.at) return undefined;
        const file = yield* lyricsFile(result);
        const trashed =
          file === undefined || !(yield* disk.exists(file))
            ? undefined
            : yield* Effect.exit(host.trash(file));
        yield* sql.withTransaction(
          Effect.gen(function* () {
            yield* sql`DELETE FROM library_files WHERE result = ${result} AND output = 'lyrics'`;
            yield* sql`UPDATE library_results SET revision = revision + 1, record = ${
              lyrics === undefined
                ? sql`json_remove(record, '$.lyrics')`
                : sql`json_set(record, '$.lyrics', json(${JSON.stringify(lyrics)}))`
            } WHERE id = ${result}`;
            yield* changed({ type: "result", key: result });
          }),
        );
        return trashed !== undefined && !(Exit.isSuccess(trashed) && trashed.value === "trashed")
          ? file
          : undefined;
      }).pipe(inResult(result)),

    // The outputs `result` holds, by output and part, for what a task had
    // still makes beside it: those whose files are present or offline, so
    // one the user deleted is made again.  `look` off reads them as last
    // recorded, for a record read, which can't store what a look finds.
    outputsOf: (result: string, look = true) =>
      Effect.gen(function* () {
        if (look) yield* check([result]);
        const rows = yield* sql<{
          output: string;
          part: string;
          path: string;
          volume: string;
          not_found: number | null;
        }>`SELECT output, part, path, volume, not_found FROM library_files WHERE result = ${result}`;
        const held: Array<{
          readonly output: string;
          readonly part: string;
          readonly ext: string;
        }> = [];
        for (const r of rows)
          if ((yield* fileState(r)) !== "not_found")
            held.push({ output: r.output, part: r.part, ext: path.extname(r.path).toLowerCase() });
        return held;
      }),

    // Whether `result`'s media file can be remade where it is now, for
    // `task`: made by that task, present, never relocated as changed, and by
    // a look at its size and modification time unchanged since Library
    // recorded it (ARCHITECTURE.md,
    // Library, "Rework remakes").  Cheap enough for a dry run: `replace`
    // compares the whole hash before it touches the file.  `look` off stores
    // nothing of what it finds, for a record read, which can't.
    reworkable: (
      result: string,
      task: string | undefined,
      look = true,
    ): Effect.Effect<Reworkable, unknown> =>
      Effect.gen(function* () {
        const r = (yield* sql<{
          kind: string;
          part_copy: number;
          library_type: string;
          deleted: number | null;
          record: string;
          formats: string;
          task: string | null;
        }>`SELECT kind, part_copy, library_type, deleted, record, formats, task
          FROM library_results WHERE id = ${result}`)[0];
        if (r === undefined || r.deleted !== null)
          return { _tag: "refused", why: "deleted" } as const;
        // An action on a result is any task's to remake (`task` undefined).
        if (task !== undefined && r.task !== task)
          return { _tag: "refused", why: "other_task" } as const;
        // Several files of its chapters, none of which is the one remade.
        if ((JSON.parse(r.record) as ResultRecord).split !== undefined)
          return { _tag: "refused", why: "split" } as const;
        if (look) yield* check([result]);
        const f = (yield* sql<{
          path: string;
          volume: string;
          size: number;
          mtime: number;
          hash: string;
          arrived: string | null;
          not_found: number | null;
          changed: number;
        }>`
          SELECT path, volume, size, mtime, hash, arrived, not_found, changed FROM library_files
          WHERE result = ${result} AND output = 'media' ORDER BY length(path), path`)[0];
        if (f === undefined) return { _tag: "refused", why: "not_found" } as const;
        // Relocated by a pick or with another hash: not the file delivered.
        if (f.changed === 1) return { _tag: "refused", why: "changed" } as const;
        const at = yield* host.at(f.volume, f.path, 0, look);
        const file = at.path;
        let there: "present" | "absent" | "offline" =
          at._tag === "offline" ? "offline" : f.not_found !== null ? "absent" : "present";
        if (there === "absent") return { _tag: "refused", why: "not_found" } as const;
        if (there === "present") {
          const st = yield* disk
            .stat(file)
            .pipe(Effect.catchIf(isOffline, () => Effect.succeed(null)));
          if (st === undefined) return { _tag: "refused", why: "not_found" } as const;
          if (st === null) there = "offline";
          else if (!neverRead(f) && (st.size !== f.size || st.mtime !== f.mtime))
            return { _tag: "refused", why: "changed" } as const;
        }
        const parts = (yield* sql<{ part: string }>`
          SELECT part FROM library_result_parts WHERE result = ${result}`).map((p) => p.part);
        const made = { kind: r.kind, parts };
        const read = f.arrived === null ? undefined : { arrived: JSON.parse(f.arrived) as unknown };
        // An old download's, or one delivered as it was fetched, holds what no
        // pass is told of and would drop.
        if (neverRead(f) || asFetched(made, (JSON.parse(r.record) as ResultRecord).container))
          return { _tag: "refused", why: "unread" } as const;
        return {
          _tag: there === "present" ? "ready" : "offline",
          path: file,
          ...inFile({ ...made, formats: JSON.parse(r.formats) }, read),
          libraryType: r.library_type,
          partCopy: r.part_copy === 1,
          record: JSON.parse(r.record) as ResultRecord,
          ...(codecOf(f.arrived) === undefined ? {} : { codec: codecOf(f.arrived)! }),
          ...(soundCodecOf(f.arrived) === undefined
            ? {}
            : { soundCodec: soundCodecOf(f.arrived)! }),
          ...frameRateOf(f.arrived),
          hash: f.hash,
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
    // with both hashes first, and carried through under the result's lock, which
    // checks the delivered file's whole hash before it touches it, so a
    // crash, or a failure once the remade file is in place, is finished at
    // the next start or once the volume is back, never losing both files.
    // A journal this task left before, as by a volume unplugged, is
    // finished first, and stands for this replace's outcome unless its
    // rework had ended.  One whose rework ended that is still unfinished
    // answers a hold (`ReplaceAnswer`).  Another task's, its outcome to
    // report, answers `offline` while its drive is away and a hold until it
    // goes otherwise.
    // Safe to ask again when a crash lost the answer: with the remade file
    // gone and the result holding `record` on another file than `from`, it
    // answers `replaced`.  `lost` says the remade file went and the result is
    // still the file it was made from.
    replace: (
      task: string,
      result: string,
      // It lies on the result's own volume: the journal keys it there.
      made: RemadeFile & { readonly ext: string; readonly arrived?: unknown },
      record: ResultRecord,
      // The hash of the file the remade one was made from: a result remade
      // meanwhile by another task is refused `changed`, never undone.
      // Without it a replace already done, asked again, answers `lost`.
      from?: string,
    ): Effect.Effect<ReplaceAnswer, unknown> =>
      Effect.gen(function* () {
        // Waits for the result's journal to go, woken when it does
        // (`replacingKey`); a revoked one's, rechecked meanwhile at growing
        // waits, since no task's end will finish it.
        const held = (behind: "revoked" | "another") =>
          Effect.gen(function* () {
            const backoff = behind === "revoked";
            const at = yield* now;
            const tries = backoff ? (unfinished.get(result) ?? 0) : 0;
            if (backoff) unfinished.set(result, tries + 1);
            return {
              _tag: "hold",
              hold: {
                code: "replace_unfinished",
                params: {},
                since: at,
                until:
                  at +
                  (backoff
                    ? Math.min(UNFINISHED_RECHECK * 2 ** tries, UNFINISHED_RECHECK_MAX)
                    : UNFINISHED_RECHECK_MAX),
                keys: [replacingKey(result)],
                startNow: false,
                tryNow: false,
              },
            } as const;
          });
        // The journal left before, read and finished in one step under the
        // result's lock, so another task's journaled meanwhile is never
        // finished as this one's.
        const before = yield* Effect.gen(function* () {
          const journal = (yield* sql<{ task: string; volume: string; revoked: number }>`
            SELECT task, volume, revoked FROM library_replacing WHERE result = ${result}`)[0];
          // Another task's replace is that task's outcome.  (A task's end
          // revokes its journal, so one not revoked is an unended task's.)
          if (journal !== undefined && journal.revoked === 0 && journal.task !== task)
            return { _tag: "another", volume: journal.volume } as const;
          const left = yield* finishJournal(
            result,
            journal?.revoked === 1
              ? (f) => f.volume === made.volume && f.within === made.within
              : undefined,
          );
          const still =
            (yield* sql`SELECT 1 FROM library_replacing WHERE result = ${result}`).length > 0;
          return { _tag: "left", left, still } as const;
        }).pipe(inResult(result));
        // This one waits for another task's replace, or for its drive.
        if (before._tag === "another")
          return (yield* host.mountOf(before.volume, true)) === undefined
            ? ({ _tag: "offline" } as const)
            : yield* held("another");
        const left = before.left;
        if (left === undefined) unfinished.delete(result);
        else if (left._tag !== "revoked") return left;
        // A revoked replace in place but unfinished still holds the records
        // it will write: this one waits for it rather than journal over it.
        else if (before.still) return yield* held("revoked");
        const stale = { _tag: "refused", why: "changed" } as const;
        // The result's media file as its record names it, or why it can't
        // be replaced; `remade`, another than `from` with the record this
        // replace gives it.
        const check = Effect.gen(function* () {
          const r = (yield* sql<{ deleted: number | null; record: string }>`
            SELECT deleted, record FROM library_results WHERE id = ${result}`)[0];
          if (r === undefined || r.deleted !== null)
            return { _tag: "refused", why: "deleted" } as const;
          const f = (yield* sql<{ path: string; volume: string; hash: string }>`
            SELECT path, volume, hash FROM library_files
            WHERE result = ${result} AND output = 'media' ORDER BY length(path), path`)[0];
          if (f === undefined) return { _tag: "refused", why: "not_found" } as const;
          if (from !== undefined && from !== f.hash)
            return same(JSON.parse(r.record), record) ? ({ _tag: "remade", ...f } as const) : stale;
          if (made.volume !== f.volume)
            return yield* Effect.die("a remade file lies on another volume than its result");
          return { _tag: "file", ...f } as const;
        });
        const early = yield* check;
        if (early._tag === "refused") return early;
        const mount = yield* host.mountOf(made.volume, true);
        if (mount === undefined) return { _tag: "offline" } as const;
        const madeAt = path.join(mount, made.within);
        const there = yield* disk.exists(madeAt);
        if (early._tag === "remade") {
          if (there) return stale;
          // The user may have moved it to another volume since.
          const at = yield* host.mountOf(early.volume, true);
          return at === undefined
            ? ({ _tag: "offline" } as const)
            : ({ _tag: "replaced", path: path.join(at, early.path) } as const);
        }
        if (!there) return { _tag: "lost" } as const;
        const hash = yield* disk.hash(madeAt);
        const size = (yield* disk.stat(madeAt))?.size;
        if (size === undefined) return { _tag: "lost" } as const;
        // The remade file is the task's own, so it is hashed outside the
        // lock; the record's checks and the journal are one step under it,
        // so no other replace lands or journals between them.
        return yield* Effect.gen(function* () {
          if ((yield* sql`SELECT 1 FROM library_replacing WHERE result = ${result}`).length > 0)
            return yield* held("another");
          const f = yield* check;
          if (f._tag !== "file") return f._tag === "remade" ? stale : f;
          const ext = path.extname(f.path);
          const dest =
            ext.slice(1).toLowerCase() === made.ext.toLowerCase()
              ? f.path
              : path.join(path.dirname(f.path), `${path.basename(f.path, ext)}.${made.ext}`);
          yield* sql`
            INSERT INTO library_replacing
              (result, task, volume, source, dest, old, old_hash, new_hash, size, arrived, record)
            VALUES (${result}, ${task}, ${f.volume}, ${made.within}, ${dest},
              ${f.path}, ${f.hash}, ${hash}, ${size},
              ${made.arrived === undefined ? null : JSON.stringify(made.arrived)}, ${JSON.stringify(record)})`;
          const ended = (yield* finishJournal(result, undefined, true))!;
          // Only a task's end revokes, and it waits for the task's delivery.
          if (ended._tag === "revoked") return yield* Effect.die("a replace revoked while it ran");
          return ended;
        }).pipe(inResult(result));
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
    // The tasks it carries one out for.
    carriedTasks: (): Iterable<string> => runs.keys(),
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
  // The files lists wrote for themselves, their covers, `tvshow.nfo` and
  // `.m3u`, which go once a trash left a list holding nothing.

  const ownRows = (list: ItemKey) =>
    sql<OwnRow>`
      SELECT volume, path, hash, 0 AS playlist FROM library_list_files
      WHERE list_site = ${list.site} AND list_id = ${list.id}
      UNION SELECT volume, path, hash, 1 AS playlist FROM library_playlists
      WHERE list_site = ${list.site} AND list_id = ${list.id}`;
  // Where `f` is, also as its drive had it while that is away.
  const ownAt = (f: OwnRow) => Effect.map(host.at(f.volume, f.path, 0, false), (p) => p.path);
  // Whether `f` may go: only while it still holds what Library wrote, and is
  // nobody else's (`others`).  A playlist file is its list's alone unless
  // another record names it.  A cover or `tvshow.nfo` may be that of whatever
  // lies in its folder or below, so there it stays with any recorded file but
  // of `gone`'s lists and results.
  const ownFile = (
    f: OwnRow,
    gone: { readonly lists: ReadonlyArray<ItemKey>; readonly results: Iterable<string> },
  ) =>
    Effect.gen(function* () {
      const kept = (at: string, why: "others" | "offline" | "changed") =>
        ({ _tag: "kept", at, why }) as const;
      const mount = yield* host.mountOf(f.volume, true);
      // Where it and the files near it lie, though recorded by a way out of
      // the drive and back into it.
      const lies = (p: string) => (mount === undefined ? p : walked(mount, p));
      const dir = path.dirname(lies(f.path));
      const under = dir === "." ? "" : `${dir}${path.sep}`;
      const near =
        f.playlist === 1
          ? sql`f.volume = ${f.volume} AND f.path = ${f.path}`
          : sql`f.volume = ${f.volume} AND substr(f.path, 1, length(${under})) = ${under}`;
      const otherList = sql`(f.list_site, f.list_id) NOT IN (
        SELECT k.value ->> 'site', k.value ->> 'id' FROM json_each(${JSON.stringify(gone.lists)}) k)`;
      const others = yield* sql`
        SELECT 1 FROM library_files f JOIN library_results r ON r.id = f.result
        WHERE r.deleted IS NULL AND ${near}
          AND r.id NOT IN (SELECT value FROM json_each(${JSON.stringify([...gone.results])}))
        UNION ALL SELECT 1 FROM library_list_files f WHERE ${otherList} AND ${near}
        UNION ALL SELECT 1 FROM library_playlists f WHERE ${otherList} AND ${near} LIMIT 1`;
      if (others.length > 0) return kept(yield* ownAt(f), "others");
      const round = yield* sql<{ path: string }>`
        SELECT f.path FROM library_files f JOIN library_results r ON r.id = f.result
        WHERE r.deleted IS NULL AND f.volume = ${f.volume} AND f.path LIKE ${`${outOf}%`}
          AND r.id NOT IN (SELECT value FROM json_each(${JSON.stringify([...gone.results])}))`;
      if (f.playlist !== 1 && round.some((r) => lies(r.path).startsWith(under)))
        return kept(yield* ownAt(f), "others");
      if (mount === undefined) return kept(yield* ownAt(f), "offline");
      const at = path.join(mount, f.path);
      const st = yield* disk.stat(at);
      if (st === undefined) return { _tag: "absent" } as const;
      if ((yield* disk.hash(at)) !== f.hash) return kept(at, "changed");
      return { _tag: "here", at, size: st.size } as const;
    });
  // Sends `f`, which `list` wrote, to the trash, or, where that won't take
  // it, deletes it for good if `agreed` names it.  `forget`: its record is to
  // go; `waits`: the next start is to try again; `left`: it stays, and why.
  // One that is others' by now is said only where the person agreed to it.
  const dropOwn = (
    list: ItemKey,
    f: OwnRow,
    lists: ReadonlyArray<ItemKey>,
    agreed: ReadonlySet<string>,
    trashTakes: Removing["trashTakes"],
  ) =>
    Effect.gen(function* () {
      const look = ownFile(f, { lists, results: [] });
      const stays = (at: string, why: LeftFile["why"], forget = why !== "offline") => ({
        forget,
        waits: why === "offline",
        left: { ...f, list, at, why } as OwnLeft | undefined,
      });
      const went = { forget: true, waits: false, left: undefined };
      const unless = (is: Exclude<Effect.Success<typeof look>, { readonly _tag: "here" }>) =>
        is._tag === "absent"
          ? went
          : is.why !== "others"
            ? stays(is.at, is.why)
            : agreed.has(is.at)
              ? stays(is.at, "not_deleted", false)
              : { ...went, forget: false };
      const is = yield* look;
      if (is._tag !== "here") return unless(is);
      const { at } = is;
      let why = yield* trashTakes(at, is.size);
      if (why === "takes") {
        if ((yield* host.trash(at)) === "trashed") return went;
        why = "no_trash";
      }
      if (!agreed.has(at)) return stays(at, why);
      // Read again, since asking a drive about its trash can take a while.
      const still = yield* look;
      if (still._tag !== "here") return unless(still);
      yield* Effect.ignore(disk.remove(at));
      return (yield* host.present(at)) === "absent" ? went : stays(at, "not_deleted");
    }).pipe(
      Effect.catch((e) =>
        Effect.gen(function* () {
          const at = yield* ownAt(f);
          yield* Effect.logWarning(`a list's own file not trashed: ${at}`, e);
          const left: OwnLeft = { ...f, list, at, why: isOffline(e) ? "offline" : "refused" };
          return { forget: false, waits: true, left };
        }),
      ),
    );
  const listFiles: OwnFiles = {
    look: (lists, results, trashTakes) =>
      Effect.gen(function* () {
        const out: Array<OwnLeft> = [];
        for (const list of lists)
          for (const f of yield* ownRows(list)) {
            if ((yield* host.mountOf(f.volume)) === undefined) continue;
            const at = yield* ownAt(f);
            const st = yield* Effect.orElseSucceed(disk.stat(at), () => undefined);
            if (st === undefined) continue;
            const why = yield* trashTakes(at, st.size);
            if (why === "takes") continue;
            const is = yield* Effect.orElseSucceed(ownFile(f, { lists, results }), () => undefined);
            if (is?._tag === "here") out.push({ ...f, list, at, why });
            if (is?._tag === "kept" && is.why === "changed")
              out.push({ ...f, list, at, why: "changed" });
          }
        return out;
      }),
    drop: (list, lists, agreed) =>
      Effect.suspend(() => {
        const stays: Array<OwnLeft> = [];
        return writesOf(list)
          .lock.withPermits(1)(
            Effect.gen(function* () {
              // Unless an add keeps something of it again.
              const held = yield* sql`SELECT 1 FROM library_holds
                WHERE list_site = ${list.site} AND list_id = ${list.id} LIMIT 1`;
              if (held.length > 0) return { done: true, stays };
              const trashTakes = host.trashLook();
              let done = true;
              for (const f of yield* ownRows(list)) {
                const { forget, waits, left } = yield* dropOwn(list, f, lists, agreed, trashTakes);
                if (waits) done = false;
                if (left !== undefined) stays.push(left);
                if (!forget) continue;
                yield* sql.withTransaction(
                  Effect.gen(function* () {
                    for (const table of ["library_list_files", "library_playlists"])
                      yield* sql`DELETE FROM ${sql(table)} WHERE list_site = ${list.site}
                        AND list_id = ${list.id} AND volume = ${f.volume} AND path = ${f.path}`;
                  }),
                );
              }
              // Nor does a playlist still due write its file again.
              yield* sql`DELETE FROM library_playlists_due
                WHERE list_site = ${list.site} AND list_id = ${list.id}`;
              return { done, stays };
            }),
          )
          .pipe(
            Effect.catch((e) =>
              Effect.as(Effect.logWarning(`the own files of a ${list.site} list not trashed`, e), {
                done: false,
                stays,
              }),
            ),
          );
      }),
    // No list records these any more: one that does now has the file.
    dropLeft: (files, agreed) =>
      Effect.gen(function* () {
        const trashTakes = host.trashLook();
        const out: Array<OwnLeft> = [];
        for (const f of files) {
          const left = agreed.has(f.at)
            ? (yield* dropOwn(f.list, f, [], agreed, trashTakes)).left
            : f;
          if (left !== undefined) out.push(left);
        }
        return out;
      }),
  };

  return {
    ...lib,
    // Move to trash of a thing or a list: its question, and the yes.
    trashes: makeTrash({
      sql,
      shown,
      check,
      viewOf: (id) =>
        Effect.map(resultView(id), (v) =>
          v === undefined
            ? undefined
            : { revision: shownRevision(v), state: v.state, files: v.files },
        ),
      remove: lib.removeResult,
      forgets: lib.forgets,
      trashLook: host.trashLook,
      sharedBy: (results) =>
        Effect.gen(function* () {
          const ids = sql`(SELECT value FROM json_each(${JSON.stringify(results)}))`;
          const out = new Set<string>();
          for (const f of yield* sql<{ volume: string; path: string }>`
            SELECT DISTINCT own.volume, own.path FROM library_files own
              JOIN library_files f ON f.volume = own.volume AND f.path = own.path
                AND f.result <> own.result AND ${keepsPlace}
              JOIN library_results r ON r.id = f.result AND r.deleted IS NULL
            WHERE own.result IN ${ids} AND f.result NOT IN ${ids}`) {
            const mount = yield* host.mountOf(f.volume);
            if (mount !== undefined) out.add(path.join(mount, f.path));
          }
          return out;
        }),
      listFiles,
    }),
  };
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
      readonly label?: { readonly text: string; readonly codec: string };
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
    typed: optional(Schema.Literal(true)),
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
  sort: optional(Str),
  embedded: optional(
    Schema.Struct({
      subtitles: Schema.Array(
        Schema.Struct({
          language: Str,
          automatic: Bool,
          site: optional(Schema.Literal(true)),
        }),
      ),
      showsSubtitles: optional(Bool),
      chapters: Bool,
      tags: Bool,
      cover: Bool,
      square: optional(Schema.Literal(true)),
      loudness: optional(Bool),
      loudnessNotTagged: optional(Schema.Literal(true)),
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
  holds: optional(Schema.Array(Schema.Struct({ from: Num, to: optional(Num) }))),
  made: optional(Obj),
  madeOwn: optional(Schema.Array(Str)),
  own: optional(
    Schema.Struct({
      title: optional(Str),
      artist: optional(Str),
      albumArtist: optional(Str),
      album: optional(Str),
      track: optional(Num),
      tracks: optional(Num),
      date: optional(Str),
    }),
  ),
  lyrics: optional(
    Schema.Struct({
      state: Schema.Literals([
        "timed",
        "plain",
        "instrumental",
        "none",
        "unreachable",
        "refused",
        "unasked",
      ]),
      source: Schema.Literals(["lrclib", "site"]),
      id: optional(Num),
      at: Num,
    }),
  ),
  chapters: optional(Schema.Array(Schema.Struct({ start: Num, end: optional(Num), title: Str }))),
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
    label: optional(Schema.Struct({ text: Str, codec: Str })),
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
