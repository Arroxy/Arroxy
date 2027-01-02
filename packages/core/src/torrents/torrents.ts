// Torrents: what the person wants of each, and when it runs.
//
// A torrent is no task.  A download ends and its files are then the Library's; a
// torrent is shared for months after, from where its files lie, and nearly all of
// it can be changed meanwhile.  So it has a record of its own, and this module
// runs it, by the calls of one program that knows nothing of why (`program.ts`).
//
// **What is wanted is stored first**, then done: the one place that starts and ends
// calls (`settle`) reads the records and makes what runs match them.  So a pause
// just before a crash is a pause after it, and every change is made the same way,
// whatever runs.
//
// The program is right about a torrent's pieces, and this module about all else:
// whether it is finished is stored here once, and files that go missing or are
// changed later end the sharing and wait for the person.  Nothing is fetched again
// unasked.
//
// A stranger's torrent file or link is read by Arroxy itself (engine,
// `torrentFile.ts`, `torrentLinks.ts`), and only what that lets through is stored.

import { randomBytes } from "node:crypto";
import * as path from "node:path";
import {
  Cause,
  Clock,
  Data,
  Effect,
  Exit,
  Fiber,
  Queue,
  Result,
  Scope,
  Semaphore,
  Stream,
  SubscriptionRef,
} from "effect";
import { tidy, wordKey } from "@arroxy/contract/torrents";
import type { SqlClient } from "effect/sql";
import {
  type FilePriority,
  type Swarm,
  SwarmFailed,
  type Torrent,
  type TorrentHashes,
  type TorrentReading,
  type TorrentTuning,
  type Tracker,
} from "@arroxy/engine/swarm";
import {
  fullTorrentFile,
  BadTorrent,
  readInfo,
  readTorrent,
  type TorrentContent,
  torrentFileOf,
} from "@arroxy/engine/torrentFile";
import { readMagnet, trackerOf } from "@arroxy/engine/torrentLinks";
import { codeOf, CopyFailed, isFull, isOffline, refusedByOs } from "../files.ts";
import { between } from "../order.ts";
import type { Micros } from "../time.ts";
import {
  pathIn,
  type Laid,
  type Moved,
  NeedsCopy,
  type PlacedFile,
  type Places,
  type Renaming,
  type Snapshot,
  type Untaken,
} from "./places.ts";
import { makeSpeeds, type SpeedsNow } from "./speeds.ts";
import type { OneProgram } from "./program.ts";

/** When a torrent's sharing ends by itself. */
export type SharingRule =
  | { readonly _tag: "ever" }
  | { readonly _tag: "none" }
  /** As soon as the first of these is reached. */
  | { readonly _tag: "back"; readonly ratio?: number; readonly hours?: number };

/** How a person wants one torrent to run, past what its files and trackers say. */
export interface OwnTuning {
  readonly name?: string; // what it is called here, in place of its own name
  readonly down?: number; // bytes/s
  readonly up?: number;
  readonly connections?: number;
  readonly uploads?: number;
  readonly inOrder?: boolean;
  readonly endsFirst?: boolean;
  readonly superSeed?: boolean;
  readonly dht?: boolean;
  readonly peerExchange?: boolean;
}

export type LinePlace = "front" | "up" | "down" | "end";

/** What holds for every torrent that says nothing else. */
export interface TorrentSettings {
  readonly downloading: number; // at once
  readonly sharing: number; // at once; 0: as many as there are
  /** One slower than this, in bytes a second, lets the next in line start too; 0: each counts. */
  readonly slow: number;
  readonly rule: SharingRule;
  /** Kept free on a drive, in bytes. */
  readonly spare: number;
  readonly dht: boolean;
  readonly peerExchange: boolean;
  /** Of each that has no number of its own. */
  readonly connections: number;
  readonly uploads: number;
}

/**
 * Why a torrent can't go on.  With `until` it is tried again by itself then, else
 * it waits for the person.
 *
 * `full`, `offline`, `folder`: its folder has no room, is on a drive that isn't
 * there, or can't be used.  `another`: somebody else's file has the place of one of
 * its own.  `too_long`: no name fits there.  `inside`: that is the torrent's own
 * folder.  `gone`, `changed`: files that were finished.  `no_trash`: the trash takes
 * none of what is to be removed.  `not_allowed`, `drive`: a file couldn't be written or read.
 * `refused`: the program doesn't take it.  `way`: there is no way out.  `tool`: the
 * program can't be had here.  `program`: it ended by itself.
 */
export interface Needs {
  readonly code:
    | "full"
    | "offline"
    | "folder"
    | "another"
    | "too_long"
    | "inside"
    | "gone"
    | "changed"
    | "no_trash"
    | "not_allowed"
    | "drive"
    | "refused"
    | "way"
    | "tool"
    | "program";
  readonly since: Micros;
  readonly until?: Micros;
  readonly path?: string;
  readonly bytes?: number; // it needs, for `full`
  readonly files?: ReadonlyArray<number>;
  readonly tries?: number; // in a row, for `drive` and `program`
  /** Only its move couldn't be: the torrent goes on where it was. */
  readonly of?: "move" | "rename";
}

export type Stage = "looking" | "choosing" | "downloading" | "finished" | "ended";
export type EndedWhy = "ratio" | "hours" | "rule" | "person";

/** A torrent as it is stored. */
export interface TorrentRecord {
  readonly id: string;
  readonly hashes: TorrentHashes;
  readonly name: string;
  readonly trackers: ReadonlyArray<Tracker>;
  readonly webSeeds: ReadonlyArray<string>;
  readonly about: About;
  readonly folder: string;
  readonly size?: number;
  readonly added: Micros;
  readonly place: string;
  readonly stage: Stage;
  readonly glance: boolean;
  readonly paused: boolean;
  readonly first: boolean;
  readonly moving?: string;
  readonly leaving: boolean;
  readonly finished?: Micros;
  readonly ended?: { readonly at: Micros; readonly why: EndedWhy };
  readonly tuning: OwnTuning;
  readonly rule?: SharingRule;
  /** Its rule is that of its category, which was removed: another category's takes its place. */
  readonly lent?: true;
  /** `rule`: the category's, which holds where the torrent has none of its own. */
  readonly category?: {
    readonly id: string;
    readonly name: string;
    readonly folder?: string;
    readonly rule?: SharingRule;
  };
  readonly tags: ReadonlyArray<string>;
  readonly needs?: Needs;
  readonly done: number;
  readonly received: number;
  readonly sent: number;
  readonly active: number; // ms
  readonly shared: number;
}
export interface About {
  readonly comment?: string;
  readonly madeBy?: string;
  readonly madeAt?: number; // ms
  readonly private?: boolean;
  readonly pieces?: { readonly count: number; readonly size: number };
  readonly files?: number;
  /** Of a link whose files aren't known yet: the trackers that aren't its own. */
  readonly lent?: ReadonlyArray<string>;
}
/** What goes on with a torrent now: nothing, its place in line, or a call. */
export type Now =
  | { readonly _tag: "idle" }
  | { readonly _tag: "terms" }
  /** For the program, which ended by itself; `stopped`: until a person says so. */
  | { readonly _tag: "program"; readonly stopped: boolean }
  | { readonly _tag: "in_line"; readonly for: "download" | "share" }
  | { readonly _tag: "finding" }
  /** `trackersFail`: it has some, and at the last look none of them answered. */
  | { readonly _tag: "running"; readonly reading?: TorrentReading; readonly trackersFail?: true }
  | { readonly _tag: "reading"; readonly done: number }
  | { readonly _tag: "moving"; readonly copied: number }
  | { readonly _tag: "leaving" };

/** What a person gives to be added; `link`: a magnet link, `file`: a torrent file's bytes. */
export type Given =
  | { readonly _tag: "link"; readonly link: string }
  | { readonly _tag: "file"; readonly bytes: Uint8Array };
export interface Adding {
  readonly given: Given;
  readonly folder: string;
  /** The kind of client that asks for it, whose person may have a page to read first (terms.ts). */
  readonly client?: string;
  /** Nobody picked `folder`: one that was looked at stays with what the look had. */
  readonly unpicked?: true;
  /**
   * Only looked at, by this session: nothing is fetched until `take`, and it goes once
   * nobody looks any more (`lookedAt`, `sessionClosed`), at the latest with Arroxy's end.
   */
  readonly glance?: string;
  /** Waits for the person's pick once the files are known. */
  readonly asks?: true;
  readonly paused?: true;
  readonly front?: true;
  /** The files that lie there already are read through before anything is fetched. */
  readonly there?: true;
  /** One a file, in the torrent's order, where its files are known. */
  readonly priorities?: ReadonlyArray<FilePriority>;
  readonly trackers?: ReadonlyArray<string>; // beside its own, unless it is private
  readonly tuning?: OwnTuning;
  readonly rule?: SharingRule;
  readonly category?: string;
  readonly tags?: ReadonlyArray<string>;
}
/** An add, or a change, that can't be. */
export class NotTaken extends Data.TaggedError("NotTaken")<{
  readonly why:
    | "not_a_torrent"
    | "too_big"
    | "too_long" // no name for it fits the folder
    | "barred" // the computer starts things from that folder, or it is Arroxy's own
    | "none_picked"
    | "no_category"
    | "shared_folder"; // another torrent's files lie in the one that is to be renamed
}> {}

interface Row {
  readonly id: string;
  readonly v1: string | null;
  readonly v2: string | null;
  readonly name: string;
  readonly trackers: string;
  readonly web_seeds: string;
  readonly about: string;
  readonly folder: string;
  readonly size: number | null;
  readonly added: number;
  readonly client: string | null;
  readonly place: string;
  readonly stage: Stage;
  readonly glance: number;
  readonly asks: number;
  readonly paused: number;
  readonly first: number;
  readonly compare: number;
  readonly moving: string | null;
  readonly leaving: "keep" | "trash" | "for_good" | null;
  readonly finished: number | null;
  readonly ended: number | null;
  readonly why: EndedWhy | null;
  readonly tuning: string;
  readonly rule: string | null;
  readonly needs: string | null;
  readonly done: number;
  readonly received: number;
  readonly sent: number;
  readonly active: number;
  readonly shared: number;
  readonly category: string | null; // also one that was removed since Arroxy started
  readonly tags: string;
  readonly lent: number;
  readonly category_is: string | null; // what `torrents_categories` says of one that wasn't
}
type CategoryRow = {
  readonly name: string;
  readonly folder: string | null;
  readonly rule: SharingRule | null;
};
const json = <A>(text: string) => JSON.parse(text) as A;
const needsOf = (r: Pick<Row, "needs">) => (r.needs === null ? undefined : json<Needs>(r.needs));
const categoryOf = (r: Row): Pick<TorrentRecord, "category"> => {
  if (r.category_is === null) return {};
  const { name, folder, rule } = json<CategoryRow>(r.category_is);
  return {
    category: {
      id: r.category!,
      name,
      ...(folder === null ? {} : { folder }),
      ...(rule === null ? {} : { rule }),
    },
  };
};
/** `has` less `none`, with `more`; of two that are one, the spelling that was there first. */
const tagged = (
  has: ReadonlyArray<string>,
  more: ReadonlyArray<string>,
  none: ReadonlyArray<string> = [],
): ReadonlyArray<string> => {
  const gone = new Set(none.map(wordKey));
  const tags = new Map<string, string>();
  for (const tag of [...has.filter((t) => !gone.has(wordKey(t))), ...more]) {
    const key = wordKey(tag);
    if (key !== "" && !tags.has(key)) tags.set(key, tidy(tag));
  }
  return [...tags.values()];
};
const recordOf = (r: Row): TorrentRecord => ({
  id: r.id,
  hashes: { ...(r.v1 === null ? {} : { v1: r.v1 }), ...(r.v2 === null ? {} : { v2: r.v2 }) },
  name: r.name,
  trackers: json(r.trackers),
  webSeeds: json(r.web_seeds),
  about: json(r.about),
  folder: r.folder,
  ...(r.size === null ? {} : { size: r.size }),
  added: r.added,
  place: r.place,
  stage: r.stage,
  glance: r.glance === 1,
  paused: r.paused === 1,
  first: r.first === 1,
  // Where it is, as a move that was called off is being taken back.
  ...(r.moving === null || r.moving === r.folder ? {} : { moving: r.moving }),
  leaving: r.leaving !== null,
  ...(r.finished === null ? {} : { finished: r.finished }),
  ...(r.ended === null ? {} : { ended: { at: r.ended, why: r.why ?? "person" } }),
  tuning: json(r.tuning),
  ...(r.rule === null ? {} : { rule: json<SharingRule>(r.rule) }),
  ...(r.lent === 0 ? {} : { lent: true }),
  ...categoryOf(r),
  tags: json(r.tags),
  ...(r.needs === null ? {} : { needs: json<Needs>(r.needs) }),
  done: r.done,
  received: r.received,
  sent: r.sent,
  active: r.active,
  shared: r.shared,
});

// What is done with a torrent; one at a time.
type Act = "find" | "download" | "share" | "compare" | "move" | "leave";
interface Running {
  readonly act: Act;
  fiber?: Fiber.Fiber<void>;
  ending: boolean;
  reading?: TorrentReading;
  trackersFail?: true;
  // What it had received and sent as the program was called, which counts from there.  The
  // row gets what came since now and then.
  before?: { readonly received: number; readonly sent: number };
  copied: number;
  // Wanted again from its start, as where a file must be made first.
  anew?: true;
  // Of a move: the drive it copies to, where it does; or that it only takes back one that
  // had begun to another folder.
  copiesTo?: string;
  back?: true;
  rule: SharingRule;
  size: number; // of what is wanted
  // The files the program was given to fetch, and has been since.
  wanted: Set<number>;
  tuning?: SubscriptionRef.SubscriptionRef<TorrentTuning>;
  // At the last look at its files: which were all there, and what each was.
  there?: { readonly whole: ReadonlyArray<number>; readonly as: Snapshot };
  // Since when it has been slower than one that counts.
  slowSince?: number;
}

// How often a torrent that runs is written down, and a shared one's files looked at.
const KEEP_EVERY = "30 seconds";
const LOOK_EVERY = 60_000; // ms
// Of the time, so much at most goes on looking at the files of one.
const LOOKING = 1 / 50;
// One that ran this long is past what it was tried again for, in ms.
const WELL = 600_000;
const CLEAN_EVERY = "10 minutes";
// A torrent that is slow this long lets the next one start, in ms.
const SLOW_FOR = 60_000;
const SEC = 1_000_000;
const TRIES: ReadonlyArray<Micros> = [5 * SEC, 30 * SEC, 120 * SEC, 600 * SEC];
const RECHECK = 30 * SEC;
// What passes without the person, and for how long it is taken to: a connection that
// drops comes back, one that stays away for longer may for days.
const passes: ReadonlySet<Needs["code"]> = new Set(["way", "tool", "program", "drive"]);
const SOON = 3_600 * SEC;
const fetches: ReadonlySet<Act> = new Set(["find", "download"]);

export interface Torrents {
  /**
   * Adds one, or joins the one there is of the same hashes, which gets the trackers
   * it lacked and loses nothing: `anew` where that made it go, as one only looked at.
   */
  readonly add: (
    a: Adding,
  ) => Effect.Effect<{ readonly id: string; readonly joined?: "as_it_was" | "anew" }, unknown>;
  /** One looked at, or waiting for a pick, is wanted: with these files, there.  False: it is gone. */
  readonly take: (
    id: string,
    o: {
      readonly client?: string;
      readonly folder?: string;
      readonly priorities?: ReadonlyArray<FilePriority>;
      readonly paused?: boolean;
      readonly there?: boolean;
    },
  ) => Effect.Effect<boolean, unknown>;
  /** One look of this session's is over: it goes, unless somebody else still looks or wants it. */
  readonly lookedAt: (id: string, session: string) => Effect.Effect<void, unknown>;
  /** A session ended, and every look of its own with it. */
  readonly sessionClosed: (session: string) => Effect.Effect<void, unknown>;
  readonly get: (id: string) => Effect.Effect<TorrentRecord | undefined, unknown>;
  readonly list: Effect.Effect<ReadonlyArray<TorrentRecord>, unknown>;
  readonly files: (id: string) => Effect.Effect<ReadonlyArray<PlacedFile>, unknown>;
  /** Where it is, as a person finds it: its own folder, or its only file; none before it has a name. */
  readonly at: (id: string) => Effect.Effect<string | undefined, unknown>;
  /** The bytes of the files that are picked; none while they aren't known. */
  readonly wanted: (id: string) => Effect.Effect<number | undefined, unknown>;
  /**
   * Marks a file as come from the internet whose pieces are all there, before its torrent
   * is finished; one that is whole has its mark.
   */
  readonly mark: (id: string, n: number) => Effect.Effect<void, unknown>;
  /** How fast it went over the last minutes; none of one that stood still. */
  readonly speeds: (id: string) => Effect.Effect<SpeedsNow | undefined>;
  /** What goes on with it now; never stored. */
  readonly now: (id: string) => Now;
  readonly pause: (ids: ReadonlyArray<string>) => Effect.Effect<void, unknown>;
  /** Goes on, and forgets why it couldn't. */
  readonly resume: (ids: ReadonlyArray<string>) => Effect.Effect<void, unknown>;
  /** Never waits in line, or does again. */
  readonly putFirst: (id: string, first: boolean) => Effect.Effect<void, unknown>;
  /** To the front of the line or its end, or past the next one that waits for the same. */
  readonly reorder: (id: string, to: LinePlace) => Effect.Effect<void, unknown>;
  /** Its torrent file, for the person to keep; none while its files aren't known. */
  readonly torrentFile: (id: string) => Effect.Effect<Uint8Array | undefined, unknown>;
  readonly stopSharing: (ids: ReadonlyArray<string>) => Effect.Effect<void, unknown>;
  readonly shareAgain: (id: string, rule?: SharingRule) => Effect.Effect<void, unknown>;
  readonly prefer: (
    id: string,
    of: ReadonlyArray<readonly [n: number, priority: FilePriority]>,
  ) => Effect.Effect<void, unknown>;
  /** `rule`: as it is where it is left out; `own` left out: none of its own any more. */
  readonly tune: (
    id: string,
    tuning: OwnTuning,
    rule?: { readonly own?: SharingRule },
  ) => Effect.Effect<void, unknown>;
  /** Into the category, or out of the one it is in; its files stay.  Fails where there is none such. */
  readonly categorise: (id: string, category: string | undefined) => Effect.Effect<void, unknown>;
  readonly tag: (
    id: string,
    o: { readonly add?: ReadonlyArray<string>; readonly remove?: ReadonlyArray<string> },
  ) => Effect.Effect<void, unknown>;
  /**
   * How many would be shared no more, at once, by what `rule` says holds for each, where
   * `all` is the settings': also of those that are paused or wait in line.
   */
  readonly ending: (
    rule: (t: TorrentRecord, all: SharingRule) => SharingRule,
  ) => Effect.Effect<number, unknown>;
  /** What their category says changed (`categories.ts`), which those that run take up too. */
  readonly categoryChanged: (ids: ReadonlyArray<string>) => Effect.Effect<void, unknown>;
  readonly setTrackers: (
    id: string,
    trackers: ReadonlyArray<Tracker>,
  ) => Effect.Effect<void, unknown>;
  /** Reads its files through, and says which aren't right. */
  readonly check: (id: string) => Effect.Effect<void, unknown>;
  /**
   * Fetches what is missing or changed of one that was finished.  A file that was
   * changed in its place is mended there; one that took its place stays beside it.
   */
  readonly downloadAgain: (id: string) => Effect.Effect<void, unknown>;
  /** To `folder`, in its turn; to the one it is in calls off what was asked before. */
  readonly move: (id: string, folder: string) => Effect.Effect<void, unknown>;
  /**
   * Its folder, or its only file, is called `name` where it lies, as soon as the program
   * lets go of it.  Whether it is to be: one on its way elsewhere stays as it is called.
   */
  readonly renameFiles: (
    id: string,
    name: string,
    o?: Renaming,
  ) => Effect.Effect<"asked" | "moving" | "kind", unknown>;
  /**
   * `keep`: its files stay; `trash`: those Arroxy made go to the trash; `for_good`: are
   * deleted.  None: as it was said before, of one whose removal is held up, else they stay.
   */
  readonly remove: (
    ids: ReadonlyArray<string>,
    files?: "keep" | "trash" | "for_good",
  ) => Effect.Effect<void, unknown>;
  /** Something it may have waited for changed: a drive, the terms, a tool. */
  readonly wake: Effect.Effect<void>;
  /** `TorrentSettings` changed: what runs takes them up too. */
  readonly settingsChanged: Effect.Effect<void>;
  /** The way out changed: all of it is ended first, and begun anew by the other. */
  readonly wayChanged: Effect.Effect<void>;
  /** What the program says of one that runs; empty for any other. */
  readonly ofRunning: <A>(
    id: string,
    none: A,
    ask: (s: Swarm) => Effect.Effect<A, SwarmFailed>,
  ) => Effect.Effect<A, SwarmFailed>;
  /** Of all that run together now, in bytes a second. */
  readonly speed: () => { readonly down: number; readonly up: number };
  /**
   * Which download, how many wait to, and are shared, for what stays awake or asks before
   * it quits; `busy`: whose files are looked for, read through, moved or removed.  One
   * only looked at is none of them: nobody wants it yet.
   */
  readonly counts: () => {
    readonly downloading: ReadonlyArray<string>;
    readonly busy: number;
    readonly waiting: number;
    /** Not done, and tried again by themselves before long. */
    readonly due: number;
    readonly sharing: number;
  };
}

export const makeTorrents = (deps: {
  readonly sql: SqlClient.SqlClient;
  readonly places: Places;
  readonly program: OneProgram;
  /** Forgets what the program noted of one no call runs for (`SwarmProgram.forget`). */
  readonly forget: (id: string) => Effect.Effect<void, unknown>;
  readonly settings: Effect.Effect<TorrentSettings>;
  /** Whether one added then waits for the person to have read what Arroxy is for. */
  readonly waitsForTerms: (client: string, added: Micros) => boolean;
  /** What a folder says now (host.ts, `folderState`), for so many bytes more, the largest file of so many. */
  readonly room: (
    folder: string,
    need: number,
    largest: number,
  ) => Effect.Effect<
    | { readonly _tag: "ready"; readonly volume: string; readonly free?: number }
    | { readonly _tag: "held"; readonly state: "offline" | "full" }
    | { readonly _tag: "failed"; readonly path: string }
  >;
  /** Whether nothing is saved in a folder (host.ts, `barred`). */
  readonly barred: (folder: string) => Effect.Effect<boolean>;
  /** Marks files as come from the internet, before they are noted as finished. */
  readonly markDownloaded: (files: ReadonlyArray<string>) => Effect.Effect<void>;
  /** Held while a torrent downloads, one for each. */
  readonly fetching?: Effect.Effect<unknown, never, Scope.Scope>;
  readonly told: (id: string, progress?: true) => Effect.Effect<void>;
}): Effect.Effect<Torrents, unknown, Scope.Scope> =>
  Effect.gen(function* () {
    const { sql, places, program } = deps;
    const scope = yield* Effect.scope;
    const running = new Map<string, Running>();
    const speeds = makeSpeeds();
    // All of them end at once as Arroxy does: each has its last bytes to write.
    const runs = yield* Scope.make("parallel");
    yield* Effect.addFinalizer((x) => Scope.close(runs, x));
    const wakes = yield* Queue.sliding<void>(1);
    const wake = Effect.asVoid(Queue.offer(wakes, undefined));
    const now = Effect.map(Clock.currentTimeMillis, (ms): Micros => ms * 1000);
    const rowOf = (id: string) =>
      Effect.map(
        sql<Row>`SELECT ${sql.literal(COLUMNS)} FROM torrents WHERE id = ${id}`,
        (rows): Row | undefined => rows[0],
      );
    const told = (ids: ReadonlyArray<string>) =>
      Effect.forEach(ids, (id) => deps.told(id), { discard: true });
    // A change of what is wanted: told, and then done.
    const changed = (ids: ReadonlyArray<string>) => Effect.andThen(told(ids), wake);

    // ---- What one run does.

    const need = (id: string, n: Omit<Needs, "since">) =>
      Effect.gen(function* () {
        const row = yield* rowOf(id);
        if (row === undefined) return;
        const before = needsOf(row);
        const since = before?.code === n.code ? before.since : yield* now;
        yield* sql`UPDATE torrents SET needs = ${JSON.stringify({ ...n, since })} WHERE id = ${id}`;
        yield* deps.told(id);
      });
    const inAWhile = (wait: Micros) => Effect.map(now, (at) => ({ until: at + wait }));
    const untaken = (id: string, u: Exclude<Untaken, { readonly _tag: "touched" }>) =>
      need(id, "files" in u ? { code: u._tag, files: u.files } : { code: u._tag, path: u.file });
    const heldBy = (code: "full" | "offline", path: string, bytes?: number) =>
      Effect.map(inAWhile(RECHECK), (w) => ({
        code,
        path,
        ...(bytes === undefined ? {} : { bytes }),
        ...w,
      }));
    // Why a run ended, as what the torrent needs now.
    const neededBy = (row: Row, e: unknown): Effect.Effect<Omit<Needs, "since">, never> =>
      Effect.gen(function* () {
        const code = e instanceof SwarmFailed ? e.why : undefined;
        if (code === "no_room" || isFull(e)) return yield* heldBy("full", row.folder);
        if (isOffline(e)) return yield* heldBy("offline", row.folder);
        if (code === "not_allowed" || refusedByOs(e)) return { code: "not_allowed" };
        if (code === "refused_it" || code === "twice" || e instanceof BadTorrent)
          return { code: "refused" };
        if (code === "gone" && row.stage !== "downloading") return { code: "gone" };
        if (code === "way" || code === "tool") return { code, ...(yield* inAWhile(RECHECK)) };
        // The program, a drive, or nobody knows what: a few times more, then it is the
        // person's.
        const kind = code === "program" ? code : "drive";
        const before = needsOf(row);
        const tries = before?.code === kind ? (before.tries ?? 0) + 1 : 1;
        const wait = TRIES[tries - 1];
        return { code: kind, tries, ...(wait === undefined ? {} : yield* inAWhile(wait)) };
      });
    const failedBy = (id: string, act: Act, e: unknown) =>
      Effect.gen(function* () {
        const row = yield* rowOf(id);
        if (row === undefined) return;
        // What the program or the system said may hold a path or an address.
        yield* Effect.logWarning(
          `a torrent's ${act} failed: ${e instanceof SwarmFailed ? e.why : codeOf(e) || "other"}`,
        );
        // A move may have lost either drive.
        const to =
          act === "move" && row.moving !== null ? yield* deps.room(row.moving, 0, 0) : undefined;
        const isThere = to?._tag !== "held" || to.state !== "offline";
        yield* need(id, yield* neededBy(isThere ? row : { ...row, folder: row.moving! }, e));
      });

    const ruleOf = (r: Row, s: TorrentSettings) =>
      r.rule === null ? (categoryOf(r).category?.rule ?? s.rule) : json<SharingRule>(r.rule);
    // Why its sharing is over by now, if it is.
    const over = (
      rule: SharingRule,
      t: {
        readonly sent: number;
        readonly received: number;
        readonly size: number;
        readonly shared: number;
      },
    ): EndedWhy | undefined =>
      rule._tag === "none"
        ? "rule"
        : rule._tag === "ever"
          ? undefined
          : rule.ratio !== undefined && t.sent >= rule.ratio * Math.max(t.received, t.size)
            ? "ratio"
            : rule.hours !== undefined && t.shared >= rule.hours * 3_600_000
              ? "hours"
              : undefined;
    const endSharing = (id: string, why: EndedWhy) =>
      Effect.gen(function* () {
        const at = yield* now;
        yield* sql`UPDATE torrents SET stage = 'ended', ended = ${at}, why = ${why}
          WHERE id = ${id} AND stage = 'finished'`;
        yield* deps.told(id);
      });

    const prioritiesOf = (listed: ReadonlyArray<PlacedFile>) =>
      // One picked a moment ago is the program's only once it is made.
      listed.map((f) => (f.size === 0 || !f.made ? "off" : f.priority));
    const tuningOf = (id: string, priorities: ReadonlyArray<FilePriority>) =>
      Effect.gen(function* () {
        const row = (yield* rowOf(id))!;
        const s = yield* deps.settings;
        const own = json<OwnTuning>(row.tuning);
        const isPrivate = json<About>(row.about).private === true;
        return {
          priorities,
          ...(own.down === undefined ? {} : { down: own.down }),
          ...(own.up === undefined ? {} : { up: own.up }),
          connections: own.connections ?? s.connections,
          uploads: own.uploads ?? s.uploads,
          inOrder: own.inOrder === true,
          endsFirst: own.endsFirst === true,
          superSeed: own.superSeed === true,
          dht: !isPrivate && s.dht && own.dht !== false,
          peerExchange: !isPrivate && s.peerExchange && own.peerExchange !== false,
          trackers: json<ReadonlyArray<Tracker>>(row.trackers),
          webSeeds: json<ReadonlyArray<string>>(row.web_seeds),
        } satisfies TorrentTuning;
      });
    const fileOf = (id: string) =>
      Effect.flatMap(
        sql<{ readonly file: Uint8Array | null }>`SELECT file FROM torrents WHERE id = ${id}`,
        ([r]) =>
          r?.file == null
            ? Effect.die(new Error(`no torrent file of ${id}`))
            : Effect.succeed(r.file),
      );

    const wantedOf = (listed: ReadonlyArray<PlacedFile>) =>
      listed.filter((f) => f.priority !== "off" && !f.link);
    const sizeOf = (listed: ReadonlyArray<PlacedFile>) =>
      wantedOf(listed).reduce((sum, f) => sum + f.size, 0);

    // What was changed of one that runs, taken up as it runs; `files`: also of these.
    const retune = (id: string, files = false) =>
      Effect.gen(function* () {
        const r = running.get(id);
        const row = yield* rowOf(id);
        if (r?.tuning === undefined || row === undefined) return;
        r.rule = ruleOf(row, yield* deps.settings);
        let { priorities } = yield* SubscriptionRef.get(r.tuning);
        if (files) {
          const listed = yield* places.list(id);
          r.size = sizeOf(listed);
          priorities = prioritiesOf(listed);
        }
        yield* SubscriptionRef.set(r.tuning, yield* tuningOf(id, priorities));
      });

    // Nothing the program noted of it holds any more.
    const forgetNotes = (id: string) => Effect.andThen(deps.forget(id), places.believed(id));

    // What a torrent received and sent up to now.
    const countsOf = (row: Pick<Row, "id" | "received" | "sent">) => {
      const { before = row, reading } = running.get(row.id) ?? {};
      return {
        received: before.received + (reading?.received ?? 0),
        sent: before.sent + (reading?.sent ?? 0),
      };
    };
    const recordNow = (row: Row): TorrentRecord => ({ ...recordOf(row), ...countsOf(row) });

    // A call of the program on a torrent, its counts kept as it goes.  Answers why
    // its sharing is over, where that ended it.
    const calling = (
      id: string,
      r: Running,
      laid: Laid,
      call: (s: Swarm, t: Torrent) => Effect.Effect<void, SwarmFailed>,
    ): Effect.Effect<EndedWhy | undefined, unknown> =>
      Effect.gen(function* () {
        const row = (yield* rowOf(id))!;
        const { slow: slowUnder } = yield* deps.settings;
        r.rule = ruleOf(row, yield* deps.settings);
        const listed = yield* places.list(id);
        r.size = sizeOf(listed);
        const priorities = prioritiesOf(listed);
        r.wanted = new Set(priorities.flatMap((p, n) => (p === "off" ? [] : [n])));
        const ref = yield* SubscriptionRef.make<TorrentTuning>(yield* tuningOf(id, priorities));
        r.tuning = ref;
        r.before = { received: row.received, sent: row.sent };
        const from = yield* Clock.currentTimeMillis;
        const totals = Effect.map(Clock.currentTimeMillis, (at) => ({
          received: row.received + (r.reading?.received ?? 0),
          sent: row.sent + (r.reading?.sent ?? 0),
          done:
            r.reading === undefined || r.reading.doing === "reading" ? row.done : r.reading.done,
          active: row.active + (r.act === "download" ? at - from : 0),
          shared: row.shared + (r.act === "share" ? at - from : 0),
        }));
        const keep = Effect.ignore(
          Effect.flatMap(
            totals,
            (t) => sql`UPDATE torrents SET received = ${t.received}, sent = ${t.sent},
              done = ${t.done}, active = ${t.active}, shared = ${t.shared} WHERE id = ${id}`,
          ),
        );
        const over_ = yield* Queue.sliding<EndedWhy>(1);
        const torrent: Torrent = {
          id,
          file: yield* fileOf(id),
          folder: laid.folder,
          paths: laid.paths,
          tuning: { get: SubscriptionRef.get(ref), changes: SubscriptionRef.changes(ref) },
          report: (reading) =>
            Effect.gen(function* () {
              const was = r.reading;
              r.reading = reading;
              const at = yield* Clock.currentTimeMillis;
              speeds.add(id, at, reading.down, reading.up);
              if (reading.down >= slowUnder || reading.up >= slowUnder) delete r.slowSince;
              else r.slowSince ??= at;
              if (r.act === "share") {
                const why = over(r.rule, { ...(yield* totals), size: r.size });
                if (why !== undefined) yield* Queue.offer(over_, why);
              }
              // Another state is no progress: whoever watches some states looks again.
              if (was?.doing !== reading.doing) yield* deps.told(id);
              else if (JSON.stringify(was) !== JSON.stringify(reading)) yield* deps.told(id, true);
            }),
        };
        if (laid.anew) yield* forgetNotes(id);
        const use = Effect.as(
          Effect.scoped(
            Effect.andThen(
              r.act === "download" ? (deps.fetching ?? Effect.void) : Effect.void,
              program.use((swarm) => call(swarm, torrent)),
            ),
          ),
          undefined,
        );
        // The list says which have no tracker that works, so each is asked now and then.
        const askTrackers = Effect.gen(function* () {
          const all = yield* program
            .ifRunning((s) => s.trackers(id))
            .pipe(Effect.timeout("2 seconds"));
          if (all === undefined) return;
          // One that failed is asked again and again, which says nothing better of it yet.
          const was = r.trackersFail === true;
          const fail =
            all.length > 0 && all.every((t) => t.is === "failed" || (was && t.is === "asking"));
          if (fail === was) return;
          if (fail) r.trackersFail = true;
          else delete r.trackersFail;
          yield* deps.told(id);
        });
        // One that has run a while is past what it needed.
        const keeping = Effect.forever(
          Effect.gen(function* () {
            yield* Effect.sleep(KEEP_EVERY);
            yield* keep;
            // Whatever it answers, the torrent goes on.
            yield* Effect.ignoreCause(askTrackers);
            const isWell = (yield* Clock.currentTimeMillis) - from >= WELL;
            yield* Effect.ignore(
              sql`UPDATE torrents SET needs = NULL WHERE id = ${id} AND needs ->> 'of' IS NULL
                AND (needs ->> 'tries' IS NULL OR ${isWell ? 1 : 0} = 1)`,
            );
          }),
        );
        return yield* Effect.raceFirst(Effect.raceFirst(use, keeping), Queue.take(over_)).pipe(
          Effect.ensuring(keep),
        );
      });

    // What those that download, or copy there, needed on a drive as they began, by its volume.
    const promised = new Map<
      string,
      { readonly volume: string; readonly bytes: number; readonly done: number }
    >();
    const stillNeeded = ([id, p]: readonly [string, { bytes: number; done: number }]) => {
      const r = running.get(id);
      if (r?.act === "move") return Math.max(0, p.bytes - r.copied);
      const reading = r?.reading;
      // While it reads what is there nothing comes.
      const came = reading === undefined || reading.doing === "reading" ? 0 : reading.done - p.done;
      return Math.max(0, p.bytes - Math.max(0, came));
    };
    const neededOn = (volume: string, but: string) =>
      [...promised]
        .filter(([other, p]) => other !== but && p.volume === volume)
        .reduce((sum, p) => sum + stillNeeded(p), 0);
    // Looks at the files of one that runs now and then, until `look` says it is to end.
    const looking = (look: Effect.Effect<boolean, unknown>) =>
      Effect.gen(function* () {
        let wait = LOOK_EVERY;
        for (;;) {
          yield* Effect.sleep(wait);
          const from = yield* Clock.currentTimeMillis;
          if (!(yield* look)) return undefined;
          wait = Math.max(LOOK_EVERY, ((yield* Clock.currentTimeMillis) - from) / LOOKING);
        }
      });
    // Only reading it through tells whether what was whole is right still.
    const readFirst = (id: string) =>
      Effect.asVoid(sql`UPDATE torrents SET compare = max(compare, 1) WHERE id = ${id}`);
    const markFiles = (id: string, ns: ReadonlyArray<number>) =>
      Effect.gen(function* () {
        const at = yield* places.at(id);
        if (at === undefined || ns.length === 0) return;
        const of = new Set(ns);
        yield* deps.markDownloaded(
          (yield* places.list(id)).filter((f) => of.has(f.n)).map((f) => pathIn(at, f)),
        );
      });
    // A file whose last piece came is whole from then on, not only once all are: what a
    // person does to it after that is theirs.  It is taken for whole where it was there
    // at two looks, and the same; marked at the first, so one that is whole always has
    // its mark, and nothing that is done to it between the two goes unseen.
    const takeWhole = (id: string, r: Running) =>
      Effect.gen(function* () {
        const bytes = (yield* program.ifRunning((swarm) => swarm.files(id))) ?? [];
        const open = (yield* places.list(id)).filter((f) => f.made && !f.whole && f.size > 0);
        const whole = open.filter((f) => bytes[f.n] === f.size).map((f) => f.n);
        const before = new Set(r.there?.whole);
        if (r.there !== undefined) {
          const were = r.there.as;
          const are = yield* places.snapshot(id);
          const both = whole.filter((n) => {
            const [was, is] = [were.get(n), are.get(n)];
            return (
              before.has(n) &&
              was !== undefined &&
              is !== undefined &&
              was.id === is.id &&
              was.size === is.size &&
              was.mtime === is.mtime
            );
          });
          if (both.length > 0) yield* places.vouch(id, both, are);
        }
        yield* markFiles(
          id,
          whole.filter((n) => !before.has(n)),
        );
        if (whole.length === 0) delete r.there;
        else r.there = { whole, as: yield* places.snapshot(id) };
      });
    const download = (id: string, r: Running) =>
      Effect.gen(function* () {
        const row = (yield* rowOf(id))!;
        const wanted = wantedOf(yield* places.list(id));
        const left = Math.max(0, sizeOf(wanted) - row.done);
        const largest = wanted.reduce((most, f) => Math.max(most, f.size), 0);
        const { spare } = yield* deps.settings;
        const state = yield* deps.room(row.folder, left, largest);
        if (state._tag === "failed") return yield* need(id, { code: "folder", path: state.path });
        if (state._tag === "held")
          return yield* need(id, yield* heldBy(state.state, row.folder, left));
        const others = neededOn(state.volume, id);
        if (state.free !== undefined && left > 0 && left + others + spare > state.free)
          return yield* need(
            id,
            yield* heldBy("full", row.folder, left + others + spare - state.free),
          );
        promised.set(id, { volume: state.volume, bytes: left, done: row.done });
        const laid = yield* places.make(id);
        if (laid._tag === "touched") return yield* readFirst(id);
        if (laid._tag !== "laid") return yield* untaken(id, laid);
        // The program shares meanwhile, and writes: never somebody else's file.
        const ours = Effect.gen(function* () {
          const { another, changed: others, dropped } = yield* places.watch(id);
          const [one] = another;
          if (one !== undefined)
            yield* untaken(id, {
              _tag: "another",
              file: path.join(laid.folder, laid.paths[one]!),
            });
          else if (others.length > 0) yield* untaken(id, { _tag: "changed", files: others });
          else if (!dropped) yield* Effect.ignore(takeWhole(id, r));
          return one === undefined && others.length === 0 && !dropped;
        });
        const ended = yield* Effect.raceFirst(
          Effect.as(
            calling(id, r, laid, (swarm, t) => swarm.download(t)).pipe(
              // A call that came to its end, or was ended by whatever, has all it wrote on
              // the drive, so the next one goes on from there.
              Effect.onExit((x) =>
                Exit.isSuccess(x) || Cause.hasInterrupts(x.cause)
                  ? Effect.ignore(places.note(id))
                  : Effect.void,
              ),
            ),
            "done" as const,
          ),
          looking(ours),
        );
        if (ended === undefined) return;
        const files = wantedOf(yield* places.list(id)).filter((f) => f.made && !f.whole);
        yield* deps.markDownloaded(files.map((f) => path.join(laid.folder, laid.paths[f.n]!)));
        yield* places.note(id);
        if ((yield* places.watch(id)).touched) return yield* readFirst(id);
        const at = yield* now;
        // Finished is what the program was given to fetch.  Something picked meanwhile
        // has it go on.
        yield* sql.withTransaction(
          Effect.gen(function* () {
            const listed = wantedOf(yield* places.list(id));
            if (listed.some((f) => !f.made || (f.size > 0 && !r.wanted.has(f.n)))) return;
            yield* places.finish(id);
            yield* sql`UPDATE torrents SET stage = 'finished', finished = coalesce(finished, ${at}),
              done = ${sizeOf(listed)}, needs = NULL WHERE id = ${id} AND stage = 'downloading'`;
          }),
        );
        yield* deps.told(id);
      }).pipe(Effect.ensuring(Effect.sync(() => void promised.delete(id))));

    // Whether its files are still the ones that were finished; if not, it says so.
    const stands = (id: string) =>
      Effect.gen(function* () {
        const { missing, changed: others, dropped } = yield* places.standing(id);
        if (missing.length + others.length === 0) return dropped ? "anew" : "yes";
        yield* need(
          id,
          missing.length > 0
            ? { code: "gone", files: missing }
            : { code: "changed", files: others },
        );
        return "no";
      });
    const share = (id: string, r: Running) =>
      Effect.gen(function* () {
        const row = (yield* rowOf(id))!;
        const size = sizeOf(yield* places.list(id));
        const already = over(ruleOf(row, yield* deps.settings), { ...row, size });
        if (already !== undefined) return yield* endSharing(id, already);
        const state = yield* deps.room(row.folder, 0, 0);
        if (state._tag === "held" && state.state === "offline")
          return yield* need(id, yield* heldBy("offline", row.folder));
        if ((yield* stands(id)) === "no") return;
        const why = yield* Effect.raceFirst(
          calling(id, r, yield* places.laid(id), (swarm, t) => swarm.share(t)),
          looking(Effect.map(stands(id), (is) => is === "yes")),
        );
        if (why !== undefined) yield* endSharing(id, why);
      });

    const find = (id: string, r: Running) =>
      Effect.gen(function* () {
        const { hashes } = recordOf((yield* rowOf(id))!);
        const ref = yield* SubscriptionRef.make<TorrentTuning>(yield* tuningOf(id, []));
        r.tuning = ref;
        // Who may be asked is for all of a search, so another begins where that changes.
        const byOf = ({ trackers, dht, peerExchange }: TorrentTuning) => ({
          trackers,
          dht,
          peerExchange,
        });
        const search: Effect.Effect<Uint8Array, unknown> = Effect.gen(function* () {
          const by = byOf(yield* SubscriptionRef.get(ref));
          const other = SubscriptionRef.changes(ref).pipe(
            Stream.filter((t) => JSON.stringify(byOf(t)) !== JSON.stringify(by)),
            Stream.runHead,
          );
          const got = yield* Effect.raceFirst(
            program.use((swarm) => swarm.find(hashes, by)),
            Effect.as(other, undefined),
          );
          return got ?? (yield* search);
        });
        const info = yield* search;
        const content = yield* Effect.fromResult(readInfo(info));
        // What came is what was asked for, by each hash the link names.
        if (
          (hashes.v1 !== undefined && hashes.v1 !== content.hashes.v1) ||
          (hashes.v2 !== undefined && hashes.v2 !== content.hashes.v2)
        )
          return yield* need(id, { code: "refused" });
        const long = yield* sql.withTransaction(
          Effect.gen(function* () {
            // As it is wanted by now.
            const row = (yield* rowOf(id))!;
            const waits = row.asks === 1 || row.glance === 1;
            const no = yield* places.name(id, content, row.folder, []);
            if (no !== undefined) return no;
            const { lent = [], ...about } = json<About>(row.about);
            // A private one is asked for at its own trackers alone.
            const own = json<ReadonlyArray<Tracker>>(row.trackers).filter(
              (t) => !content.private || !lent.includes(t.url),
            );
            yield* sql`UPDATE torrents SET file = ${torrentFileOf(info)}, name = ${content.name},
              v1 = ${content.hashes.v1 ?? null}, v2 = ${content.hashes.v2 ?? null},
              size = ${content.size}, trackers = ${JSON.stringify(own)},
              about = ${JSON.stringify({ ...about, ...aboutOf(content) })},
              stage = ${waits ? "choosing" : "downloading"}, needs = NULL WHERE id = ${id}`;
            return undefined;
          }),
        );
        if (long !== undefined) return yield* untaken(id, long);
        yield* deps.told(id);
      });

    // Reads through what lies there: files that were there before it was added, or
    // ones a person wants to know of.
    const compare = (id: string, r: Running) =>
      Effect.gen(function* () {
        const row = (yield* rowOf(id))!;
        // Here and not as it is asked for: its files may be on the move then.
        if (row.compare === 2) yield* places.letGo(id);
        yield* places.adopt(id);
        const over_ = sql`UPDATE torrents SET compare = 0 WHERE id = ${id}`;
        if (!(yield* places.list(id)).some((f) => f.made)) return yield* Effect.asVoid(over_);
        const { folder, paths } = yield* places.laid(id);
        const file = yield* fileOf(id);
        yield* forgetNotes(id);
        // Arroxy's own that came whole as an earlier download was cut short have no mark yet.
        // They get it before they are read, as it may set their time: what is done to them
        // from then on is seen.
        yield* markFiles(id, yield* places.unfinished(id));
        const before = yield* places.snapshot(id);
        const untouched = yield* places.untouched(id);
        const found = yield* program.use((swarm) =>
          swarm.compare({ id, file, folder, paths }, (done) =>
            Effect.suspend(() => {
              r.copied = done;
              return deps.told(id, true);
            }),
          ),
        );
        const all = yield* places.list(id);
        const listed = wantedOf(all);
        // A piece it shares with a file that is off may be told of by nobody, as where that
        // file has only half of it.  It was right as it came, and nothing was done to it.
        const holds = (f: PlacedFile) =>
          f.size === 0 ||
          found[f.n] === "right" ||
          (found[f.n] === "edges" && !f.theirs && untouched.has(f.n));
        // Nor is one that somebody changed while it was read.
        const right = yield* places.vouch(
          id,
          all.filter((f) => f.made && holds(f)).map((f) => f.n),
          before,
        );
        const isRight = (f: PlacedFile) => right.has(f.n);
        // One that was right and then changed is claimed by the program's notes.
        if (all.some((f) => f.made && f.size > 0 && holds(f) && !isRight(f)))
          yield* places.distrust(id);
        const done = listed.reduce((sum, f) => sum + (isRight(f) ? f.size : 0), 0);
        if (listed.every(isRight)) {
          // A file that is off and not whole is as the last download left it.
          yield* places.disown(
            id,
            all.filter((f) => f.theirs && !isRight(f)).map((f) => f.n),
          );
          const at = yield* now;
          yield* sql.withTransaction(
            Effect.gen(function* () {
              // Something picked while it was read has it go on.
              const wanted = wantedOf(yield* places.list(id));
              const here = wanted.filter(isRight);
              const bytes = here.reduce((sum, f) => sum + f.size, 0);
              yield* sql`UPDATE torrents SET compare = 0, needs = NULL, done = ${bytes} WHERE id = ${id}`;
              if (here.length === wanted.length)
                yield* sql`UPDATE torrents SET finished = coalesce(finished, ${at}),
                  stage = CASE stage WHEN 'downloading' THEN 'finished' ELSE stage END WHERE id = ${id}`;
            }),
          );
          return yield* deps.told(id);
        }
        // What was finished isn't mended unasked, also where more of it is being fetched.
        if (
          row.stage !== "downloading" ||
          listed.some((f) => f.whole && !f.theirs && !isRight(f))
        ) {
          yield* over_;
          return yield* need(id, {
            code: "changed",
            files: listed.filter((f) => !isRight(f)).map((f) => f.n),
          });
        }
        // A person's own file that isn't the torrent's, whole, is none of it: nothing
        // may be written to it.
        yield* places.disown(
          id,
          all.filter((f) => f.theirs && !isRight(f)).map((f) => f.n),
        );
        yield* places.note(id);
        yield* sql`UPDATE torrents SET compare = 0, done = ${done} WHERE id = ${id}`;
        yield* deps.told(id);
      });

    // Those that are known to need a copy though their drives looked like one.
    const copies = new Set<string>();
    // The move `row` asked for is over; whether no other was asked for meanwhile, which comes next.
    const reached = (row: Row) =>
      Effect.gen(function* () {
        yield* sql`UPDATE torrents SET moving = NULL WHERE id = ${row.id} AND moving IS ${row.moving}`;
        return ((yield* rowOf(row.id))?.moving ?? null) === null;
      });

    const move = (id: string, r: Running) =>
      Effect.gen(function* () {
        const row = (yield* rowOf(id))!;
        if (r.back === true) {
          yield* places.callOff(id);
          yield* sql`UPDATE torrents SET folder = ${yield* places.folderOf(id)} WHERE id = ${id}`;
          return yield* deps.told(id);
        }
        const to = row.moving ?? row.folder;
        const copied = (bytes: number) =>
          Effect.suspend(() => {
            r.copied = bytes;
            return deps.told(id, true);
          });
        // What a folder is may have changed since the person named it.
        if (to !== row.folder && (yield* deps.barred(to))) {
          // One that had begun waits as it is, part of it maybe there, and is looked at again.
          if ((yield* places.moving).has(id))
            return yield* need(id, { code: "folder", path: to, ...(yield* inAWhile(RECHECK)) });
          if (!(yield* reached(row))) return;
          return yield* need(id, { code: "folder", path: to, of: "move" });
        }
        const isNamed = (yield* places.at(id)) !== undefined;
        const isRename = row.moving === null && (yield* places.moving).get(id) === row.folder;
        const did:
          | Moved
          | { readonly _tag: "copies" }
          | { readonly _tag: "failed"; readonly needs: Omit<Needs, "since"> } = !isNamed
          ? { _tag: "moved", copied: false }
          : yield* places.move(id, to, copied, r.copiesTo !== undefined).pipe(
              // A drive that left holds it up; anything else has taken it back.
              Effect.catchIf(
                (e) => e instanceof NeedsCopy,
                () => Effect.succeed({ _tag: "copies" as const }),
              ),
              Effect.catchIf(
                (e) => !isOffline(e) && !(e instanceof CopyFailed && isOffline(e.cause)),
                (e) =>
                  Effect.map(
                    neededBy({ ...row, folder: to }, e instanceof CopyFailed ? e.cause : e),
                    (needs) => ({ _tag: "failed" as const, needs }),
                  ),
              ),
            );
        // Its drives are two though they looked like one: it waits for its turn to copy.
        if (did._tag === "copies") return void copies.add(id);
        // It is neither here nor there, as where the database took no write: once more, in
        // a while.
        if (did._tag === "failed" && (yield* places.moving).has(id))
          return yield* need(id, { ...did.needs, ...(yield* inAWhile(RECHECK)) });
        // Where it lies, which another move may have changed that was cut short.
        const lies = isNamed ? yield* places.folderOf(id) : to;
        yield* sql`UPDATE torrents SET folder = ${lies} WHERE id = ${id}`;
        const last = yield* reached(row);
        if (did._tag === "moved") {
          copies.delete(id);
          // Also what it was to be tried again for, which was of the old place or of this move.
          yield* sql`UPDATE torrents SET needs = NULL WHERE id = ${id}
            AND (needs ->> 'of' IS NOT NULL OR needs ->> 'until' IS NOT NULL)`;
        }
        if (did._tag !== "moved")
          // Of one that is to go elsewhere by now, that move says how it stands.
          yield* !last
            ? Effect.void
            : need(id, {
                ...(did._tag === "failed"
                  ? { ...did.needs }
                  : { code: did._tag, path: did._tag === "inside" ? to : did.file }),
                of: isRename ? "rename" : "move",
              });
        else if (did.copied) yield* Effect.ignore(places.clean);
        yield* deps.told(id);
      }).pipe(
        Effect.mapError((e) => (e instanceof CopyFailed ? e.cause : e)),
        Effect.ensuring(Effect.sync(() => void promised.delete(id))),
      );

    const leave = (id: string) =>
      Effect.gen(function* () {
        const row = (yield* rowOf(id))!;
        const isNamed = (yield* places.at(id)) !== undefined;
        if (row.leaving !== "keep" && isNamed) {
          const { kept } = yield* places.trash(id, { forGood: row.leaving === "for_good" });
          // The person says what becomes of what the trash doesn't take.
          if (kept > 0) {
            yield* sql`UPDATE torrents SET leaving = NULL, paused = 1 WHERE id = ${id}`;
            return yield* need(id, { code: "no_trash" });
          }
        }
        // What a move copied so far is to go, whatever becomes of its files.
        else if (isNamed) yield* Effect.ignore(places.callOff(id));
        yield* deps.forget(id);
        speeds.forget(id);
        yield* sql.withTransaction(
          Effect.gen(function* () {
            // Added again meanwhile: it stays.
            if ((yield* rowOf(id))?.leaving == null) return;
            yield* places.forget(id);
            yield* sql`DELETE FROM torrents WHERE id = ${id}`;
          }),
        );
        yield* deps.told(id);
      });

    // ---- What should run.

    // Whether what it has begun is only another name where it lies.
    const isNewName = (r: Row, moves: ReadonlyMap<string, string>) =>
      r.moving === null && moves.get(r.id) === r.folder;
    // What is to be done with one, whatever its turn.
    const actOf = (r: Row, moves: ReadonlyMap<string, string>): Act | undefined => {
      if (r.leaving !== null) return "leave";
      // Another name waits for the look at what is there, which may be somebody else's.
      const waits = r.compare > 0 && isNewName(r, moves);
      if (moves.has(r.id) && !waits) return "move";
      // One whose files are still asked for, or picked, waits with that.
      if (r.compare > 0 && r.stage !== "looking" && r.stage !== "choosing") return "compare";
      if (r.paused === 1) return undefined;
      return r.stage === "looking"
        ? "find"
        : r.stage === "downloading"
          ? "download"
          : r.stage === "finished"
            ? "share"
            : undefined;
    };
    const does: { readonly [A in Act]: (id: string, r: Running) => Effect.Effect<void, unknown> } =
      {
        find,
        download,
        share,
        compare,
        move,
        leave,
      };
    const online: ReadonlySet<Act> = new Set(["find", "download", "share"]);
    const byProgram: ReadonlySet<Act> = new Set([...online, "compare"]);
    // Those that wait, and for what; the rest of `Now` is `running`'s.
    let waiting = new Map<string, Now>();
    let due = 0;
    // Those that ended since, which the next look may find still to do.
    const justEnded = new Set<Running>();
    // Those only looked at, and by whom: a session is there once for each look of its own.
    let glances: ReadonlySet<string> = new Set();
    const lookers = new Map<string, Array<string>>();

    const begin = (
      id: string,
      act: Act,
      rule: SharingRule,
      turn?: Extract<Turn, { readonly _tag: "goes" }>,
    ) =>
      Effect.gen(function* () {
        const r: Running = {
          act,
          ending: false,
          copied: 0,
          ...(turn?.to === undefined ? {} : { copiesTo: turn.to.volume }),
          ...(turn?.back === undefined ? {} : { back: turn.back }),
          rule,
          size: 0,
          wanted: new Set(),
        };
        running.set(id, r);
        r.fiber = yield* does[act](id, r).pipe(
          Effect.catchCause((cause) =>
            Cause.hasInterruptsOnly(cause)
              ? Effect.void
              : Effect.ignore(failedBy(id, act, Cause.squash(cause))),
          ),
          Effect.ensuring(
            Effect.suspend(() => {
              running.delete(id);
              if (act !== "share" && !glances.has(id)) justEnded.add(r);
              return Effect.andThen(deps.told(id), wake);
            }),
          ),
          // At once: one that is ended before it had begun would never say that it ended.
          Effect.forkIn(runs, { startImmediately: true }),
        );
      });
    const end = (r: Running) =>
      Effect.suspend(() => {
        if (r.ending || r.fiber === undefined) return Effect.void;
        r.ending = true;
        return Effect.asVoid(Effect.forkIn(Fiber.interrupt(r.fiber), scope));
      });

    type Turn =
      | {
          readonly _tag: "goes";
          readonly to?: { readonly volume: string; readonly bytes: number };
          readonly back?: true;
        }
      | { readonly _tag: "waits"; readonly needs?: Omit<Needs, "since"> };
    /**
     * Whether one that is to move does so now.  On one drive it only gets another name,
     * which takes no turn and no room.  To another drive one copies at a time, `busy`, and
     * only where the whole of it has room; one that hasn't lets the next one pass.  `begun`:
     * the folder it has begun to go to, which is taken back where it is to go elsewhere.
     */
    const turnOf = (
      row: Row,
      begun: string | undefined,
      busy: ReadonlySet<string>,
      spare: number,
      roomAt: (folder: string) => ReturnType<typeof deps.room>,
    ): Effect.Effect<Turn, unknown> =>
      Effect.gen(function* (): Effect.fn.Return<Turn, unknown> {
        if (begun !== undefined && begun !== row.moving) return { _tag: "goes", back: true };
        // Called off, or nothing of it is made: there is nothing to copy.
        const listed = (yield* places.at(row.id)) === undefined ? [] : yield* places.list(row.id);
        if (
          row.moving === null ||
          (!listed.some((f) => f.made) && !copies.has(row.id)) ||
          (yield* deps.barred(row.moving))
        )
          return { _tag: "goes" };
        const [from, to] = [yield* roomAt(row.folder), yield* roomAt(row.moving)];
        for (const [state, folder] of [
          [from, row.folder],
          [to, row.moving],
        ] as const)
          if (state._tag === "held" && state.state === "offline")
            return { _tag: "waits", needs: yield* heldBy("offline", folder) };
        const volume = to._tag === "ready" ? to.volume : row.moving;
        if (!copies.has(row.id) && from._tag === "ready" && from.volume === volume)
          return { _tag: "goes" };
        if (busy.has(volume)) return { _tag: "waits" };
        // All that is wanted of it, as the rest comes there too.
        const bytes = sizeOf(listed);
        const free = to._tag === "ready" ? to.free : undefined;
        const lacks = free === undefined ? 0 : bytes + neededOn(volume, row.id) + spare - free;
        // Of one that has begun, part is there already.
        return lacks > 0 && begun === undefined
          ? { _tag: "waits", needs: yield* heldBy("full", row.moving, lacks) }
          : { _tag: "goes", to: { volume, bytes } };
      });

    const turn = Semaphore.makeUnsafe(1);
    let timer: Fiber.Fiber<void> | undefined;
    // Makes what runs match what is stored.
    const settle = Effect.gen(function* () {
      const s = yield* deps.settings;
      const at = yield* now;
      const endedBefore = [...justEnded];
      const moves = yield* places.moving;
      const rows = yield* sql<Row>`SELECT ${sql.literal(COLUMNS)} FROM torrents
        WHERE leaving IS NOT NULL OR moving IS NOT NULL OR compare > 0
          OR (paused = 0 AND stage IN ('looking', 'downloading', 'finished'))
          OR id IN ${sql.in([...moves.keys(), ...running.keys(), ""])}
        ORDER BY place, id`;
      glances = new Set(rows.flatMap((r) => (r.glance === 1 ? [r.id] : [])));
      const wanted = new Map<string, Act>();
      const waits = new Map<string, Now>();
      let soon = Infinity;
      let dueNow = 0;
      // A program that keeps ending is left alone for a while, by all of them.
      const rest = yield* program.rest;
      if (rest !== undefined && rest > 0) soon = rest * 1000;
      const inLine: { readonly [A in "download" | "share"]: Array<Row> } = {
        download: [],
        share: [],
      };
      let comparing = [...running.values()].some((r) => r.act === "compare");
      // Whose turn it is to move, those first that have begun to.
      const turns = new Map<string, Extract<Turn, { readonly _tag: "goes" }>>();
      const busy = new Set([...running.values()].flatMap((r) => r.copiesTo ?? []));
      const rooms = new Map<string, Effect.Success<ReturnType<typeof deps.room>>>();
      const roomAt = (folder: string) =>
        Effect.gen(function* () {
          const room = rooms.get(folder) ?? (yield* deps.room(folder, 0, 0));
          rooms.set(folder, room);
          return room;
        });
      const movers = rows.filter(
        (x) => x.leaving === null && x.moving !== null && running.get(x.id)?.act !== "move",
      );
      for (const row of [
        ...movers.filter((x) => moves.has(x.id)),
        ...movers.filter((x) => !moves.has(x.id)),
      ]) {
        const needs = needsOf(row);
        const ownNeeds = needs?.of === "move" || moves.has(row.id) ? needs : undefined;
        // Cut short, and not to be tried again by itself.
        if (ownNeeds !== undefined && ownNeeds.until === undefined) continue;
        if (ownNeeds?.until !== undefined && ownNeeds.until > at) {
          soon = Math.min(soon, ownNeeds.until - at);
          continue;
        }
        const t = yield* turnOf(row, moves.get(row.id), busy, s.spare, roomAt);
        if (t._tag === "goes") {
          turns.set(row.id, t);
          if (t.to !== undefined) busy.add(t.to.volume);
        } else if (t.needs !== undefined) {
          // What holds the torrent itself up is said before what holds up its move.
          if (needs === undefined || needs.of === "move")
            yield* need(row.id, { ...t.needs, of: "move" });
          soon = Math.min(soon, RECHECK);
        }
      }
      for (const row of rows) {
        const r = running.get(row.id);
        const moving =
          row.leaving === null && (turns.has(row.id) || (r?.act === "move" && !r.ending));
        // One that has begun to move does nothing else, or its copies would be of files
        // that are written to.
        const act = moving ? "move" : actOf(row, moves);
        if (act === undefined) continue;
        if (act === "move" && !moving && row.moving !== null) continue;
        const goesOn = r?.act === act;
        const needs = needsOf(row);
        const counts = fetches.has(act) && row.glance === 0;
        // What holds the torrent up doesn't hold up its move, whose turn it is.
        const isTurn = act === "move" && row.moving !== null;
        if (!goesOn && !isTurn && needs !== undefined && needs.of === undefined) {
          // Nor does it hold up a new name.
          const isNamed = act === "move" && isNewName(row, moves);
          if (needs.until === undefined && !isNamed) continue;
          if (needs.until !== undefined && needs.until > at) {
            soon = Math.min(soon, needs.until - at);
            if (counts && passes.has(needs.code) && at - needs.since < SOON) dueNow++;
            continue;
          }
        }
        if (online.has(act) && deps.waitsForTerms(row.client ?? "", row.added)) {
          waits.set(row.id, { _tag: "terms" });
          continue;
        }
        if (byProgram.has(act) && !goesOn && rest !== 0) {
          waits.set(row.id, { _tag: "program", stopped: rest === undefined });
          if (rest !== undefined && counts) dueNow++;
          continue;
        }
        if (act === "download" || act === "share") {
          if (row.first === 1) wanted.set(row.id, act);
          else inLine[act].push(row);
        } else if (act === "compare" && !goesOn) {
          // One after another: each reads as fast as the drive gives.
          if (!comparing) wanted.set(row.id, act);
          comparing = true;
        } else wanted.set(row.id, act);
      }
      // Those that run keep their turn; one that hardly moves lets the next one start,
      // up to as many again.
      const isSlow = (r: Running | undefined) =>
        s.slow > 0 && r?.slowSince !== undefined && at / 1000 - r.slowSince >= SLOW_FOR;
      for (const act of ["download", "share"] as const) {
        const most = act === "download" ? Math.max(1, s.downloading) : s.sharing || Infinity;
        const runs = (row: Row) => running.get(row.id)?.act === act && !running.get(row.id)!.ending;
        let [count, all] = [0, 0];
        for (const row of [...inLine[act].filter(runs), ...inLine[act].filter((x) => !runs(x))]) {
          const keeps = act === "download" && runs(row);
          if (!keeps && (count >= most || all >= 2 * most)) {
            waits.set(row.id, { _tag: "in_line", for: act });
            continue;
          }
          wanted.set(row.id, act);
          all++;
          if (!runs(row) || !isSlow(running.get(row.id))) count++;
        }
      }
      for (const [id, r] of running) if (wanted.get(id) !== r.act || r.anew === true) yield* end(r);
      const before = waiting;
      waiting = waits;
      for (const row of rows) {
        const act = wanted.get(row.id);
        if (act !== undefined && !running.has(row.id)) {
          const turn = act === "move" ? turns.get(row.id) : undefined;
          if (turn?.to !== undefined) promised.set(row.id, { ...turn.to, done: 0 });
          yield* begin(row.id, act, ruleOf(row, s), turn);
          yield* deps.told(row.id);
        } else if (before.get(row.id)?._tag !== waits.get(row.id)?._tag) yield* deps.told(row.id);
      }
      // Not before those have begun that go on: what waits for all to be downloaded, such
      // as the computer's sleep, would take a moment between the two for the end.
      due = dueNow;
      for (const r of endedBefore) justEnded.delete(r);
      // Whoever waits in line goes as another turns slow, which wakes nobody.
      if ([...waits.values()].some((w) => w._tag === "in_line")) soon = Math.min(soon, 10 * SEC);
      if (timer !== undefined) yield* Fiber.interrupt(timer);
      timer =
        soon === Infinity
          ? undefined
          : yield* Effect.forkIn(Effect.andThen(Effect.sleep(soon / 1000), wake), scope);
    }).pipe(turn.withPermits(1));

    // ---- What a person asks.

    const set = (
      ids: ReadonlyArray<string>,
      change: (id: string) => Effect.Effect<unknown, unknown>,
    ) =>
      Effect.andThen(
        sql.withTransaction(Effect.forEach(ids, change, { discard: true })),
        changed(ids),
      );
    const given = (g: Given) =>
      Effect.gen(function* () {
        if (g._tag === "link") {
          const m = readMagnet(g.link);
          if (m === undefined) return yield* new NotTaken({ why: "not_a_torrent" });
          return { ...m, name: m.name ?? m.hashes.v1 ?? m.hashes.v2!, about: {} as About };
        }
        const t = readTorrent(g.bytes);
        if (Result.isFailure(t)) return yield* new NotTaken({ why: t.failure.why });
        const { content, comment, madeBy, madeAt } = t.success;
        return {
          ...t.success,
          hashes: content.hashes,
          name: content.name,
          about: {
            ...aboutOf(content),
            ...(comment === undefined ? {} : { comment }),
            ...(madeBy === undefined ? {} : { madeBy }),
            ...(madeAt === undefined ? {} : { madeAt }),
          } as About,
        };
      });
    const edgeOfLine = (to: "front" | "end") =>
      Effect.map(
        to === "front"
          ? sql<{ readonly place: string }>`SELECT place FROM torrents ORDER BY place LIMIT 1`
          : sql<{ readonly place: string }>`SELECT place FROM torrents ORDER BY place DESC LIMIT 1`,
        ([edge]) =>
          to === "front" ? between("", edge?.place) : between(edge?.place ?? "", undefined),
      );
    const merged = (
      has: ReadonlyArray<Tracker>,
      more: ReadonlyArray<Tracker>,
    ): ReadonlyArray<Tracker> => {
      const urls = new Set(has.map((t) => t.url));
      const last = has.reduce((most, t) => Math.max(most, t.tier), -1);
      return [
        ...has,
        ...more
          .filter((t) => !urls.has(t.url))
          .map((t) => ({ url: t.url, tier: last + 1 + t.tier })),
      ].slice(0, MOST_TRACKERS);
    };
    const someWanted = (id: string) =>
      Effect.flatMap(places.list(id), (listed) =>
        wantedOf(listed).length > 0
          ? Effect.void
          : Effect.fail(new NotTaken({ why: "none_picked" })),
      );
    // Names it by what its torrent file holds.
    const nameIt = (
      id: string,
      content: TorrentContent,
      folder: string,
      priorities: ReadonlyArray<FilePriority> = [],
    ) =>
      Effect.gen(function* () {
        if ((yield* places.name(id, content, folder, priorities)) !== undefined)
          return yield* new NotTaken({ why: "too_long" });
        yield* someWanted(id);
      });

    const taken = (folder: string) =>
      Effect.flatMap(deps.barred(folder), (bar) =>
        bar ? Effect.fail(new NotTaken({ why: "barred" })) : Effect.void,
      );

    const isCategory = (id: string | undefined) =>
      id === undefined
        ? Effect.void
        : Effect.flatMap(
            sql`SELECT id FROM torrents_categories WHERE id = ${id} AND removed IS NULL`,
            (rows) =>
              rows.length > 0 ? Effect.void : Effect.fail(new NotTaken({ why: "no_category" })),
          );

    const add: Torrents["add"] = (a) =>
      Effect.gen(function* () {
        const g = yield* given(a.given);
        yield* taken(a.folder);
        yield* isCategory(a.category);
        const extra = (g.about.private === true ? [] : (a.trackers ?? [])).flatMap((t) => {
          const url = trackerOf(t);
          return url === undefined ? [] : [{ url, tier: 0 }];
        });
        const trackers = merged(g.trackers, extra);
        const { v1 = null, v2 = null } = g.hashes;
        const same = sql<Row>`SELECT ${sql.literal(COLUMNS)} FROM torrents WHERE v1 = ${v1} OR v2 = ${v2}`;
        const asks = (id: string) =>
          sql`UPDATE torrents SET client = coalesce(${a.client ?? null}, client) WHERE id = ${id}`;
        // One on its way out is let go first; one whose files don't let it go stays.
        let woken = false;
        const lookAt = (id: string) => {
          if (a.glance !== undefined) lookers.set(id, [...(lookers.get(id) ?? []), a.glance]);
        };
        const letGo = Effect.gen(function* () {
          for (let [there] = yield* same; there?.leaving != null; [there] = yield* same) {
            if (there.needs !== null && !running.has(there.id)) {
              // A look at it changes nothing.
              if (a.glance !== undefined) return { id: there.id, joined: "as_it_was" } as const;
              yield* sql`UPDATE torrents SET leaving = NULL, needs = NULL,
                paused = ${a.paused === true ? 1 : 0} WHERE id = ${there.id}`;
              yield* asks(there.id);
              woken = true;
            } else yield* Effect.sleep("200 millis");
          }
          return undefined;
        });
        const write = sql.withTransaction(
          Effect.gen(function* () {
            const [there] = yield* same;
            if (there !== undefined) {
              // The last who looked at it left just now.
              if (there.leaving !== null) return undefined;
              const isPrivate =
                json<About>(there.about).private === true || g.about.private === true;
              // A look changes nothing: closed again, it would leave a stranger's tracker there.
              if (!isPrivate && a.glance === undefined)
                yield* sql`UPDATE torrents SET
                  trackers = ${JSON.stringify(merged(json(there.trackers), trackers))}
                  WHERE id = ${there.id}`;
              // One that waits for the window's person to read a page does so no more
              // where a client without it asks for the same.
              if (
                a.glance === undefined &&
                deps.waitsForTerms(there.client ?? "", there.added) &&
                !deps.waitsForTerms(a.client ?? "", there.added)
              ) {
                yield* asks(there.id);
                woken = true;
              }
              // What was only looked at is wanted now.
              const looked = there.glance === 1 && a.glance === undefined;
              if (there.glance === 1) lookAt(there.id);
              // What is said of it here holds, and what isn't stays as the look had it.
              if (looked)
                yield* sql`UPDATE torrents SET
                  rule = coalesce(${a.rule === undefined ? null : JSON.stringify(a.rule)}, rule),
                  category = coalesce(${a.category ?? null}, category),
                  tags = ${JSON.stringify(tagged(json(there.tags), a.tags ?? []))}, lent = 0
                  WHERE id = ${there.id}`;
              const isUsual = a.unpicked === true && a.category === undefined;
              const folder = isUsual ? there.folder : a.folder;
              if (looked && a.asks === true)
                yield* sql`UPDATE torrents SET glance = 0, asks = 1, folder = ${folder},
                  client = coalesce(${a.client ?? null}, client),
                  compare = ${a.there === true ? 1 : 0} WHERE id = ${there.id}`;
              else if (looked) yield* taking(there, { ...a, folder });
              return { id: there.id, joined: looked || woken ? "anew" : "as_it_was" } as const;
            }
            const id = randomBytes(8).toString("hex");
            const content = "content" in g ? g.content : undefined;
            const waits = a.glance !== undefined || a.asks === true;
            yield* sql`INSERT INTO torrents ${sql.insert({
              id,
              v1,
              v2,
              name: g.name,
              file: "bytes" in g ? g.bytes : null,
              trackers: JSON.stringify(trackers),
              web_seeds: JSON.stringify(g.webSeeds),
              about: JSON.stringify(
                content === undefined && extra.length > 0
                  ? {
                      ...g.about,
                      lent: extra
                        .map((t) => t.url)
                        .filter((url) => !g.trackers.some((t) => t.url === url)),
                    }
                  : g.about,
              ),
              folder: a.folder,
              size: content?.size ?? null,
              added: yield* now,
              client: a.client ?? null,
              place: yield* edgeOfLine(a.front === true ? "front" : "end"),
              stage: content === undefined ? "looking" : waits ? "choosing" : "downloading",
              glance: a.glance === undefined ? 0 : 1,
              asks: a.asks === true ? 1 : 0,
              paused: a.paused === true ? 1 : 0,
              first: 0,
              compare: a.there === true ? 1 : 0,
              moving: null,
              leaving: null,
              finished: null,
              ended: null,
              why: null,
              tuning: JSON.stringify(a.tuning ?? {}),
              rule: a.rule === undefined ? null : JSON.stringify(a.rule),
              needs: null,
              done: 0,
              received: 0,
              sent: 0,
              active: 0,
              shared: 0,
              category: a.category ?? null,
              tags: JSON.stringify(tagged([], a.tags ?? [])),
              lent: 0,
            })}`;
            if (content !== undefined)
              yield* nameIt(id, content, a.folder, waits ? [] : a.priorities);
            lookAt(id);
            return { id };
          }),
        );
        for (;;) {
          const stays = yield* letGo;
          if (stays !== undefined) return stays;
          const answer = yield* write;
          if (answer === undefined) continue;
          yield* changed([answer.id]);
          return answer;
        }
      });

    const take: Torrents["take"] = (id, o) =>
      Effect.gen(function* () {
        if (o.folder !== undefined) yield* taken(o.folder);
        const there = yield* sql.withTransaction(
          Effect.flatMap(rowOf(id), (row) =>
            row === undefined || row.leaving !== null
              ? Effect.succeed(false)
              : Effect.as(taking(row, o), true),
          ),
        );
        if (there) yield* changed([id]);
        return there;
      });
    // Checked and said in one write, so what somebody wants meanwhile stays.
    const unlook = (
      ids: ReadonlyArray<string>,
      rest: (by: ReadonlyArray<string>) => Array<string>,
    ) =>
      Effect.gen(function* () {
        yield* sql.withTransaction(
          Effect.forEach(
            ids,
            (id) =>
              Effect.suspend((): Effect.Effect<unknown, unknown> => {
                const left = rest(lookers.get(id) ?? []);
                if (left.length > 0) return Effect.sync(() => lookers.set(id, left));
                lookers.delete(id);
                return sql`UPDATE torrents SET leaving = 'keep', needs = NULL
                  WHERE id = ${id} AND glance = 1`;
              }),
            { discard: true },
          ),
        );
        if (ids.length > 0) yield* changed(ids);
      });
    // In a transaction of the caller's.
    const taking = (row: Row, o: Parameters<Torrents["take"]>[1]): Effect.Effect<void, unknown> =>
      Effect.gen(function* () {
        const { id, stage } = row;
        if (stage !== "choosing" && stage !== "looking") return;
        const folder = o.folder ?? row.folder;
        yield* sql`UPDATE torrents SET glance = 0, asks = 0, folder = ${folder}, needs = NULL,
          client = coalesce(${o.client ?? null}, client),
          paused = ${o.paused === true ? 1 : 0},
          compare = ${(o.there ?? row.compare > 0) ? 1 : 0} WHERE id = ${id}`;
        if (stage === "looking") return;
        // Nothing is made of it yet, so it is named anew for where it goes.
        const { content } = yield* Effect.fromResult(readTorrent(yield* fileOf(id)));
        const priorities = o.priorities ?? (yield* places.list(id)).map((f) => f.priority);
        yield* places.forget(id);
        yield* nameIt(id, content, folder, priorities);
        yield* sql`UPDATE torrents SET stage = 'downloading' WHERE id = ${id}`;
      });

    const prefer: Torrents["prefer"] = (id, of) =>
      Effect.gen(function* () {
        // What is switched off is none of what the program fetches, also where it is
        // switched on again before it ends.
        for (const [n, p] of of) if (p === "off") running.get(id)?.wanted.delete(n);
        const on = yield* sql.withTransaction(
          Effect.gen(function* () {
            if ((yield* rowOf(id)) === undefined) return [];
            const before = new Map((yield* places.list(id)).map((f) => [f.n, f]));
            yield* places.prefer(id, of);
            yield* someWanted(id);
            const newly = of.flatMap(([n, p]) => {
              const f = before.get(n);
              return f !== undefined && p !== "off" && f.priority === "off" && !f.link ? [f] : [];
            });
            if (newly.length > 0)
              yield* sql`UPDATE torrents SET stage = 'downloading', finished = NULL, ended = NULL,
                why = NULL WHERE id = ${id} AND stage IN ('finished', 'ended')`;
            // It is looked at anew with what is wanted now.
            yield* sql`UPDATE torrents SET needs = NULL
              WHERE id = ${id} AND needs ->> 'code' IN ('gone', 'changed')`;
            return newly;
          }),
        );
        const r = running.get(id);
        // It is to be made first, and the program may be about to end already.
        if (r?.act === "download" && on.length > 0) r.anew = true;
        else yield* retune(id, true);
        yield* changed([id]);
      });

    const wayChanged = Effect.gen(function* () {
      const all = [...running.values()].filter((r) => r.act !== "move" && r.act !== "leave");
      yield* Effect.forEach(all, end, { discard: true });
      yield* Effect.forEach(
        all,
        (r) => (r.fiber === undefined ? Effect.void : Fiber.await(r.fiber)),
        {
          concurrency: "unbounded",
          discard: true,
        },
      );
      yield* program.close;
      yield* Effect.ignore(
        sql`UPDATE torrents SET needs = NULL WHERE needs ->> 'code' IN ('way', 'tool', 'program')`,
      );
    }).pipe(turn.withPermits(1), Effect.andThen(wake));

    yield* Effect.forEach(
      yield* sql<{ readonly id: string }>`SELECT id FROM torrents WHERE glance = 1`,
      ({ id }) =>
        sql.withTransaction(
          Effect.andThen(places.forget(id), sql`DELETE FROM torrents WHERE id = ${id}`),
        ),
      { discard: true },
    );
    yield* Effect.forkIn(
      Effect.forever(
        Effect.andThen(
          Queue.take(wakes),
          Effect.catchCause(settle, (c) =>
            Cause.hasInterruptsOnly(c)
              ? Effect.failCause(c as Cause.Cause<never>)
              : Effect.andThen(
                  Effect.logError("the torrents couldn't be looked at", c),
                  Effect.andThen(Effect.sleep("5 seconds"), wake),
                ),
          ),
        ),
      ),
      scope,
    );
    // What moves left behind on a drive that was away, or under a program that held it.
    yield* Effect.forkIn(
      Effect.forever(Effect.andThen(Effect.ignore(places.clean), Effect.sleep(CLEAN_EVERY))),
      scope,
    );
    yield* wake;

    return {
      add,
      take,
      lookedAt: (id, session) =>
        unlook([id], (by) => {
          const one = by.indexOf(session);
          return by.filter((_, n) => n !== one);
        }),
      sessionClosed: (session) =>
        Effect.suspend(() =>
          unlook(
            [...lookers].flatMap(([id, by]) => (by.includes(session) ? [id] : [])),
            (by) => by.filter((s) => s !== session),
          ),
        ),
      get: (id) => Effect.map(rowOf(id), (r) => (r === undefined ? undefined : recordNow(r))),
      list: Effect.map(
        sql<Row>`SELECT ${sql.literal(COLUMNS)} FROM torrents WHERE glance = 0 ORDER BY place, id`,
        (rows) => rows.map(recordNow),
      ),
      files: places.list,
      now: (id) => {
        const r = running.get(id);
        if (r === undefined) return waiting.get(id) ?? { _tag: "idle" };
        switch (r.act) {
          case "find":
            return { _tag: "finding" };
          case "compare":
            return { _tag: "reading", done: r.copied };
          case "move":
            return { _tag: "moving", copied: r.copied };
          case "leave":
            return { _tag: "leaving" };
          default:
            return {
              _tag: "running",
              ...(r.reading === undefined ? {} : { reading: r.reading }),
              ...(r.trackersFail === undefined ? {} : { trackersFail: true }),
            };
        }
      },
      pause: (ids) => set(ids, (id) => sql`UPDATE torrents SET paused = 1 WHERE id = ${id}`),
      resume: (ids) =>
        Effect.andThen(
          program.forgive,
          // Where somebody else's file has the place of one of its own, it takes another.
          set(
            ids,
            (id) => sql`UPDATE torrents SET paused = 0, needs = NULL,
              compare = CASE WHEN needs ->> 'code' = 'another' AND needs ->> 'of' IS NULL
                THEN 2 ELSE compare END WHERE id = ${id}`,
          ),
        ),
      putFirst: (id, first) =>
        set([id], () => sql`UPDATE torrents SET first = ${first ? 1 : 0} WHERE id = ${id}`),
      reorder: (id, to) =>
        to === "front" || to === "end"
          ? set([id], () =>
              Effect.flatMap(
                edgeOfLine(to),
                (place) => sql`UPDATE torrents SET place = ${place} WHERE id = ${id}`,
              ),
            )
          : Effect.gen(function* () {
              // Those that run or are paused are passed by: nobody would see it go past them.
              const line = (yield* sql<Row>`SELECT ${sql.literal(COLUMNS)} FROM torrents
                WHERE glance = 0 ORDER BY place, id`).filter(
                (r, _, all) =>
                  r.id === id ||
                  (waiting.get(r.id)?._tag === "in_line" &&
                    (r.finished === null) === (all.find((x) => x.id === id)?.finished === null)),
              );
              const at = line.findIndex((r) => r.id === id);
              const [it, next] = [line[at], line[at + (to === "up" ? -1 : 1)]];
              if (it === undefined || next === undefined) return;
              // The two change places, so the keys stay as short as they are.
              const places = new Map([
                [it.id, next.place],
                [next.id, it.place],
              ]);
              yield* set(
                [it.id, next.id],
                (x) => sql`UPDATE torrents SET place = ${places.get(x)!} WHERE id = ${x}`,
              );
            }),
      torrentFile: (id) =>
        Effect.gen(function* () {
          const row = yield* rowOf(id);
          const [held] = yield* sql<{ readonly file: Uint8Array | null }>`
            SELECT file FROM torrents WHERE id = ${id}`;
          if (row === undefined || held?.file == null) return undefined;
          const { comment, madeBy, madeAt } = json<About>(row.about);
          return fullTorrentFile(held.file, {
            trackers: json<ReadonlyArray<Tracker>>(row.trackers),
            webSeeds: json<ReadonlyArray<string>>(row.web_seeds),
            ...(comment === undefined ? {} : { comment }),
            ...(madeBy === undefined ? {} : { madeBy }),
            ...(madeAt === undefined ? {} : { madeAt }),
          });
        }),
      stopSharing: (ids) =>
        Effect.forEach(ids, (id) => endSharing(id, "person"), { discard: true }).pipe(
          Effect.andThen(wake),
        ),
      shareAgain: (id, rule = { _tag: "ever" }) =>
        set(
          [id],
          () => sql`UPDATE torrents SET stage = 'finished', ended = NULL, why = NULL, needs = NULL,
            paused = 0, rule = ${JSON.stringify(rule)}, lent = 0 WHERE id = ${id} AND stage IN ('finished', 'ended')`,
        ),
      prefer,
      mark: (id, n) =>
        Effect.gen(function* () {
          const isWhole = Effect.map(places.list(id), (all) => all[n]?.whole !== false);
          if (yield* isWhole) return;
          const before = yield* places.snapshot(id);
          yield* markFiles(id, [n]);
          // The torrent finished meanwhile, and noted the time the file had before its mark.
          if (yield* isWhole) yield* places.vouch(id, [n], before, true);
        }),
      speeds: (id) => Effect.map(Clock.currentTimeMillis, (at) => speeds.of(id, at)),
      at: places.at,
      wanted: (id) =>
        Effect.map(
          sql<{
            bytes: number | null;
          }>`SELECT sum(CASE WHEN priority = 'off' OR link = 1 THEN 0 ELSE size END)
            AS bytes FROM torrents_files WHERE torrent = ${id}`,
          ([row]) => row?.bytes ?? undefined,
        ),
      tune: (id, tuning, rule) =>
        Effect.gen(function* () {
          const own = rule?.own === undefined ? null : JSON.stringify(rule.own);
          yield* sql`UPDATE torrents SET tuning = ${JSON.stringify(tuning)} WHERE id = ${id}`;
          if (rule !== undefined)
            yield* sql`UPDATE torrents SET rule = ${own}, lent = 0 WHERE id = ${id}`;
          yield* retune(id);
          yield* changed([id]);
        }),
      categorise: (id, category) =>
        Effect.gen(function* () {
          yield* sql.withTransaction(
            Effect.andThen(
              isCategory(category),
              // What it had from a category that was removed gives way to another's.
              sql`UPDATE torrents SET category = ${category ?? null},
                rule = CASE WHEN lent = 1 AND ${category ?? null} IS NOT NULL THEN NULL ELSE rule END,
                lent = 0 WHERE id = ${id}`,
            ),
          );
          yield* retune(id);
          yield* changed([id]);
        }),
      tag: (id, { add: more = [], remove: none = [] }) =>
        set([id], () =>
          Effect.gen(function* () {
            const row = yield* rowOf(id);
            if (row === undefined) return;
            const tags = JSON.stringify(tagged(json(row.tags), more, none));
            yield* sql`UPDATE torrents SET tags = ${tags} WHERE id = ${id}`;
          }),
        ),
      ending: (rule) =>
        Effect.gen(function* () {
          const s = yield* deps.settings;
          const rows = yield* sql<Row>`SELECT ${sql.literal(COLUMNS)} FROM torrents
            WHERE stage = 'finished' AND leaving IS NULL`;
          return rows.filter((row) => {
            const r = running.get(row.id);
            const size = r?.before === undefined ? row.done : r.size;
            const t = { ...countsOf(row), size, shared: row.shared };
            return (
              over(ruleOf(row, s), t) === undefined &&
              over(rule(recordOf(row), s.rule), t) !== undefined
            );
          }).length;
        }),
      categoryChanged: (ids) =>
        Effect.andThen(
          Effect.forEach(ids, (id) => retune(id), { discard: true }),
          changed(ids),
        ),
      setTrackers: (id, trackers) =>
        Effect.gen(function* () {
          const safe = trackers.flatMap((t) => {
            const url = trackerOf(t.url);
            return url === undefined ? [] : [{ url, tier: t.tier }];
          });
          // Two spellings of one address are one: it is asked once, where it stands first.
          const seen = new Set<string>();
          const once = safe.filter((t) => !seen.has(t.url) && seen.add(t.url));
          yield* sql`UPDATE torrents SET trackers = ${JSON.stringify(once.slice(0, MOST_TRACKERS))}
            WHERE id = ${id}`;
          // The new ones haven't been asked.
          delete running.get(id)?.trackersFail;
          yield* retune(id);
          yield* changed([id]);
        }),
      check: (id) =>
        set(
          [id],
          () => sql`UPDATE torrents SET compare = 1, needs = NULL WHERE id = ${id} AND file IS NOT NULL
            AND stage IN ('downloading', 'finished', 'ended')`,
        ),
      downloadAgain: (id) =>
        // What is right of it is found first.
        Effect.andThen(
          program.forgive,
          set(
            [id],
            () => sql`UPDATE torrents SET stage = 'downloading', finished = NULL, ended = NULL,
              why = NULL, needs = NULL, paused = 0, compare = 2 WHERE id = ${id}
              AND (stage IN ('finished', 'ended')
                OR stage = 'downloading' AND needs ->> 'code' IN ('gone', 'changed', 'another'))`,
          ),
        ),
      move: (id, folder) =>
        Effect.andThen(
          // Where it is it may stay, whatever that folder has become.
          Effect.flatMap(rowOf(id), (row) =>
            row?.folder === folder ? Effect.void : taken(folder),
          ),
          set([id], () =>
            Effect.gen(function* () {
              const r = running.get(id);
              const row = yield* rowOf(id);
              if (row === undefined) return;
              // To where it is: it stays there, and what was asked before is called off.
              // While one goes on that is said as a folder too: it may just have ended there.
              const goes = r?.act === "move" || (yield* places.moving).has(id);
              const to = folder === row.folder && !goes ? null : folder;
              if (folder !== row.moving) copies.delete(id);
              yield* sql`UPDATE torrents SET moving = ${to}, needs = NULL WHERE id = ${id}`;
              // What it copies now is no longer wanted there.
              if (r?.act === "move" && folder !== row.moving) r.anew = true;
            }),
          ),
        ),
      renameFiles: (id, name, o) =>
        Effect.gen(function* () {
          const row = yield* rowOf(id);
          if (row === undefined || row.moving !== null || (yield* places.at(id)) === undefined)
            return "moving";
          const did = yield* places.rename(id, name, { ...o, unread: row.compare > 0 });
          if (did._tag === "moving" || did._tag === "kind") return did._tag;
          if (did._tag === "shared") return yield* new NotTaken({ why: "shared_folder" });
          if (did._tag !== "asked" && did._tag !== "as_it_was")
            return yield* new NotTaken({ why: "too_long" });
          if (o?.dry === true) return "asked";
          yield* sql`UPDATE torrents SET needs = NULL WHERE id = ${id} AND needs ->> 'of' = 'rename'`;
          yield* changed([id]);
          return "asked";
        }),
      remove: (ids, files) =>
        set(
          ids,
          (id) => sql`UPDATE torrents SET leaving = coalesce(${files ?? null}, leaving, 'keep'),
            needs = NULL WHERE id = ${id}`,
        ),
      wake,
      settingsChanged: Effect.andThen(
        // Those that run as they change, not as this was made.
        Effect.suspend(() =>
          Effect.ignore(Effect.forEach([...running.keys()], (id) => retune(id), { discard: true })),
        ),
        wake,
      ),
      wayChanged,
      ofRunning: (id, none, ask) =>
        Effect.suspend(() => {
          const act = running.get(id)?.act;
          return act !== "download" && act !== "share"
            ? Effect.succeed(none)
            : Effect.map(program.ifRunning(ask), (a) => a ?? none);
        }),
      speed: () => {
        const all = [...running.values()].flatMap((r) => r.reading ?? []);
        return {
          down: all.reduce((n, x) => n + x.down, 0),
          up: all.reduce((n, x) => n + x.up, 0),
        };
      },
      counts: () => {
        const acts = [...running].flatMap(([id, r]) => (glances.has(id) ? [] : [r.act]));
        return {
          downloading: [...running].flatMap(([id, r]) => (r.act === "download" ? [id] : [])),
          waiting: [...waiting.values()].filter((w) => w._tag === "in_line" && w.for === "download")
            .length,
          due: due + justEnded.size,
          sharing: acts.filter((a) => a === "share").length,
          busy: acts.filter((a) => a !== "download" && a !== "share").length,
        };
      },
    };
  });

const MOST_TRACKERS = 200;
// All but the torrent file itself, which may be megabytes.
const COLUMNS = `id, v1, v2, name, trackers, web_seeds, about, folder, size, added, client, place, stage,
  glance, asks, paused, first, compare, moving, leaving, finished, ended, why, tuning, rule, needs,
  done, received, sent, active, shared, category, tags, lent,
  (SELECT json_object('name', c.name, 'folder', c.folder, 'rule', json(c.rule))
    FROM torrents_categories c WHERE c.id = category AND c.removed IS NULL) AS category_is`;

const aboutOf = (c: TorrentContent): About => ({
  private: c.private,
  pieces: { count: c.pieces.count, size: c.pieces.size },
  files: c.entries.length,
});
