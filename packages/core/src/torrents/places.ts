// Where each torrent's files are, and everything that is done to them but
// their bytes, which the torrent program writes (engine, `swarm.ts`).
//
// A torrent with more than one file gets a folder of its own, so nothing in it
// clashes with anything of the person's, and what the program leaves beside the
// files lies in there too.  One with a single file has it in the person's folder.
//
// The names in a torrent are a stranger's, and the program writes over whatever
// has the name it is given.  So each file is made here first, empty, in a way
// that fails where anything has its name, and then gets the next free one.  One
// the person left out is made only once they want it.
//
// Every step is written down before it is done, so after a crash at any point
// the same call goes on: a name is stored before its file is made, where a
// torrent moves to before its first file goes, and where it is now before what a
// copy left behind is deleted.
//
// A file is known again by its identity on the drive, by when it was made, or by
// its size and time of change, since a drive that comes back may give identities
// anew.  What is at a path and is known by none of these is somebody else's: it is
// never written, moved or deleted here.  Nor does the program get a path at which
// something else lies, even of a file it is to leave alone: it reads what is there.

import * as path from "node:path";
import { Clock, Data, Effect, Semaphore } from "effect";
import type { SqlClient } from "effect/sql";
import type { FilePriority } from "@arroxy/engine/swarm";
import type { TorrentContent } from "@arroxy/engine/torrentFile";
import { putOnDrive } from "../db.ts";
import { codeOf, CopyFailed, type Files, type FileStat, isOffline } from "../files.ts";
import { clashKey, givenName, pathLimit } from "../names.ts";
import { startsThings, wouldStartThings } from "../start-places.ts";

/** What a file was when it was last looked at. */
export interface Seen {
  readonly id: string;
  readonly birth?: number;
  readonly size: number;
  readonly mtime: number;
}
const seenOf = (s: FileStat): Seen => ({
  id: s.id,
  ...(s.birth === undefined ? {} : { birth: s.birth }),
  size: s.size,
  mtime: s.mtime,
});
// The very file, whatever was written to it since.  Some drives set back when a file
// was made with its time of change; one made later under an identity that came free
// is another.  Where the identity is another, the time alone doesn't tell: some systems
// count it in steps of milliseconds, and two files made in one step have the same.  The
// program's files only grow.
const isIt = (was: Seen | undefined, s: FileStat) =>
  was !== undefined &&
  s.file &&
  (was.id === s.id
    ? was.birth === undefined || s.birth === undefined || s.birth <= was.birth
    : was.birth !== undefined &&
      was.birth === s.birth &&
      was.size <= s.size &&
      was.mtime <= s.mtime);
const isAsItWas = (was: Seen | undefined, s: FileStat) =>
  was !== undefined && s.file && was.size === s.size && was.mtime === s.mtime;
// The very file, and nothing was written to it since: what may be deleted here, or
// taken for a copy this made.
const isStill = (was: Seen, s: FileStat) =>
  isAsItWas(was, s) && (was.id === s.id || was.birth === s.birth);

interface PlaceRow {
  readonly torrent: string;
  readonly folder: string;
  readonly top: string;
  readonly alone: number;
  readonly given: string;
  readonly state: "named" | "making" | "made";
  readonly longest: number;
  readonly stale: number;
  readonly to_folder: string | null;
  readonly to_top: string | null;
  readonly by: "rename" | "copy" | null;
}
interface LeftRow {
  readonly n: number;
  readonly torrent: string;
  readonly folder: string;
  readonly name: string;
  readonly seen: string | null;
}
interface FileRow {
  readonly n: number;
  readonly name: string;
  readonly given: string;
  readonly size: number;
  readonly link: number;
  readonly priority: FilePriority;
  readonly state: "named" | "making" | "ours" | "theirs";
  readonly whole: number;
  readonly seen: string | null;
  readonly other: string | null;
}
const parsed = (text: string | null) => (text === null ? undefined : (JSON.parse(text) as Seen));
const isOwn = (f: FileRow, s: FileStat) => {
  const was = parsed(f.seen);
  return isIt(was, s) || isAsItWas(was, s);
};
/** What a file's copy is while its torrent moves, and what it was copied from. */
interface Copied {
  readonly copy: Seen;
  readonly source: Seen;
  readonly changed?: true; // since it was last noted
}
const copiedOf = (f: FileRow) => (f.other === null ? undefined : (JSON.parse(f.other) as Copied));
const isTouched = (f: FileRow, s: FileStat) => {
  const was = parsed(f.seen);
  return isIt(was, s) && was!.size === s.size && was!.mtime !== s.mtime;
};
const isTooLong = (e: unknown) => codeOf(e) === "ENAMETOOLONG";

/** One file of a torrent, as the core lists it. */
export interface PlacedFile {
  readonly n: number;
  /** Its path below the torrent's own folder, `/` between, or its name. */
  readonly name: string;
  readonly size: number;
  readonly priority: FilePriority;
  readonly link: boolean;
  /** Whether anything was made of it on the drive. */
  readonly made: boolean;
  /** It was there before the torrent. */
  readonly theirs: boolean;
  /** It was finished, or there before. */
  readonly whole: boolean;
}

/** Where a file of a torrent is that lies at `at` (`Places.at`). */
export const pathIn = (at: string, f: Pick<PlacedFile, "name">): string =>
  f.name === "" ? at : path.join(at, ...f.name.split("/"));

/** Where the program finds a torrent's files: `Torrent`'s `folder` and `paths`. */
export interface Laid {
  readonly _tag: "laid";
  readonly folder: string;
  readonly paths: ReadonlyArray<string>;
  /**
   * Some of them aren't as the last call left them, or had to be made again, so
   * nothing the program noted of the torrent holds: it is to forget that first, and
   * then `believed` is called.  Said again until then, after a crash too.
   */
  readonly anew: boolean;
}
/** Why a torrent can't go on where it is; `file`: at which path. */
export type Untaken = NoPlace | Spoilt | Touched;
/**
 * Files that were whole have another time, and are else as they were: the program
 * may have written a piece at their edge again, or somebody changed them.  Only
 * reading them through tells.
 */
export interface Touched {
  readonly _tag: "touched";
}
/** Files that were whole went, or are others now: only the person has them mended (`letGo`). */
export interface Spoilt {
  readonly _tag: "gone" | "changed";
  readonly files: ReadonlyArray<number>;
}
export type NoPlace =
  /** No name for it fits the computer. */
  | { readonly _tag: "too_long"; readonly file: string }
  /** Somebody else's file has the place of one of its own. */
  | { readonly _tag: "another"; readonly file: string };

/** What became of the files while a download runs. */
export interface Watched {
  /** In the place of these somebody else's lie now. */
  readonly another: ReadonlyArray<number>;
  /** Were whole, and have been changed since. */
  readonly changed: ReadonlyArray<number>;
  /** Whether some are as `Touched` says, which may wait until the download ends. */
  readonly touched: boolean;
  /** As in `Standing`. */
  readonly dropped: boolean;
}
/** What files are now, by their place in the torrent. */
export type Snapshot = ReadonlyMap<number, Seen>;
/** What became of the files that were finished. */
export interface Standing {
  /** Of those that are wanted. */
  readonly missing: ReadonlyArray<number>;
  /** Or in whose place somebody else's lies. */
  readonly changed: ReadonlyArray<number>;
  /**
   * Others, which nobody wants, went or were changed, and are the torrent's no more;
   * or something lies where one of its files would.  What runs is to begin anew.
   */
  readonly dropped: boolean;
}

/** Another name doesn't do for a move, as its drives are two, and it may not copy (`Places.move`). */
export class NeedsCopy extends Data.TaggedError("NeedsCopy") {}

export type Moved =
  /** `copied`: to another drive, so the files there are new ones. */
  | { readonly _tag: "moved"; readonly copied: boolean }
  | NoPlace
  /** The folder is the torrent's own, or in it. */
  | { readonly _tag: "inside" };

/** `moving`: it is on its way somewhere, and stays as it is called. */
export interface Renaming {
  /** Not by the person's own hand, which alone says what kind of file a stranger's is. */
  readonly agent?: boolean;
  /** Whether what lies under its name is still to be read, and may be its own. */
  readonly unread?: boolean;
  /** Only tells what would come of it. */
  readonly dry?: boolean;
}
export type Renamed =
  /**
   * `kind`: it would tell what kind of file an only one is that has no ending, or have a
   * folder pass for a program.
   */
  | { readonly _tag: "kind" }
  /** `shared`: files of another torrent lie in its folder, and would be gone for that one. */
  | { readonly _tag: "asked" | "as_it_was" | "moving" | "shared" }
  | NoPlace;

export interface Places {
  /**
   * Names a torrent's files in `folder` and stores them, in the caller's
   * transaction; makes none.  `too_long`: no name fits there.
   */
  readonly name: (
    id: string,
    content: Pick<TorrentContent, "name" | "entries">,
    folder: string,
    priorities: ReadonlyArray<FilePriority>,
  ) => Effect.Effect<NoPlace | undefined, unknown>;
  readonly list: (id: string) => Effect.Effect<ReadonlyArray<PlacedFile>, unknown>;
  /** Where it is, as a person finds it: its own folder, or its only file. */
  readonly at: (id: string) => Effect.Effect<string | undefined, unknown>;
  /** The folder it lies in, as the person named it. */
  readonly folderOf: (id: string) => Effect.Effect<string, unknown>;
  /**
   * Where torrents lie: the folder or the only file of each, where one moves to, and
   * what moves left behind.  Nothing there is for any other part of Arroxy to take.
   */
  readonly tops: Effect.Effect<ReadonlyArray<string>, unknown>;
  /** What is wanted of files, by their place in the torrent. */
  readonly prefer: (
    id: string,
    of: ReadonlyArray<readonly [n: number, priority: FilePriority]>,
  ) => Effect.Effect<void, unknown>;
  /**
   * Takes the files that lie where the torrent's own names lead, with the size it
   * says, for its own: those a person wants to share, or to go on with.  Before
   * the first `make`.  How many.
   */
  readonly adopt: (id: string) => Effect.Effect<number, unknown>;
  /** Of these, those that turned out not to be: they stay, and the torrent's get other names. */
  readonly disown: (id: string, of: ReadonlyArray<number>) => Effect.Effect<void, unknown>;
  /** For a download that runs: whether the program may go on with them. */
  readonly watch: (id: string) => Effect.Effect<Watched, unknown>;
  /**
   * Gives up what isn't the torrent's any more: files that went, and those in whose
   * place somebody else's lies, which stays.  It makes its own again, under names
   * nothing has.
   */
  readonly letGo: (id: string) => Effect.Effect<void, unknown>;
  /** Makes what is wanted and not there yet, before the program is given the torrent to download. */
  readonly make: (id: string) => Effect.Effect<Laid | Untaken, unknown>;
  /**
   * Where a finished one is, to share it; makes nothing.  A file that isn't made gets
   * another name where something lies at its own.
   */
  readonly laid: (id: string) => Effect.Effect<Laid, unknown>;
  /** What the program has noted of it holds no longer. */
  readonly distrust: (id: string) => Effect.Effect<void, unknown>;
  /** The program has forgotten what it noted before. */
  readonly believed: (id: string) => Effect.Effect<void, unknown>;
  /**
   * Notes each file as it is now, after a call of the program on it ended well.  One
   * that was whole before and was changed since stays changed.
   */
  readonly note: (id: string) => Effect.Effect<void, unknown>;
  /** Arroxy's own files that aren't whole yet, but for those that are another's by now. */
  readonly unfinished: (id: string) => Effect.Effect<ReadonlyArray<number>, unknown>;
  /** What each file is now, before they are read through or marked. */
  readonly snapshot: (id: string) => Effect.Effect<Snapshot, unknown>;
  /** Files that came whole, and to which nothing was done since. */
  readonly untouched: (id: string) => Effect.Effect<ReadonlySet<number>, unknown>;
  /**
   * Takes these for whole, whatever they were: they were found right since `before`.
   * Answers those it did so for: one that is another since, or was changed, is
   * left out.  `marked`: the system's mark was put on them, which may have set their
   * time.
   */
  readonly vouch: (
    id: string,
    right: ReadonlyArray<number>,
    before: Snapshot,
    marked?: true,
  ) => Effect.Effect<ReadonlySet<number>, unknown>;
  /** All that is wanted is whole now; in the caller's transaction, after `note`. */
  readonly finish: (id: string) => Effect.Effect<void, unknown>;
  /** Which files aren't as `note` last found them. */
  readonly standing: (id: string) => Effect.Effect<Standing, unknown>;
  /**
   * Moves the torrent to `folder`, while no call of the program runs on it.  Moved
   * whole or not at all: one that fails takes its copies back, but for a drive that
   * left, whose move goes on with the next `goOn`.  One that had begun to another folder
   * is taken back first, so a move to where it is calls that off.  `mayCopy` false: where
   * another name doesn't do, it fails with `NeedsCopy` and nothing is moved.
   */
  readonly move: (
    id: string,
    folder: string,
    copied?: (bytes: number) => Effect.Effect<void>,
    mayCopy?: boolean,
  ) => Effect.Effect<Moved, unknown>;
  /**
   * Has its folder, or its only file, called `name` where it lies, with the next `move` to
   * where it is; that file keeps its ending.  What lies there already has it numbered.
   */
  readonly rename: (id: string, name: string, o?: Renaming) => Effect.Effect<Renamed, unknown>;
  /** The torrents whose move a crash or a drive that left cut short, and to which folder. */
  readonly moving: Effect.Effect<ReadonlyMap<string, string>, unknown>;
  /** Takes back a move that had begun, or where its files are there already, notes that. */
  readonly callOff: (id: string) => Effect.Effect<void, unknown>;
  readonly goOn: (
    id: string,
    copied?: (bytes: number) => Effect.Effect<void>,
    mayCopy?: boolean,
  ) => Effect.Effect<Moved, unknown>;
  /**
   * Deletes what moves to other drives left behind, each file only while it is the
   * one that was copied.  Whether all of it is gone: what can't be reached or is held
   * open waits for the next time.  A move is done without it.
   */
  readonly clean: Effect.Effect<boolean, unknown>;
  /**
   * Puts the files Arroxy made in the trash, and with `theirs` those that were
   * there before; `forGood`, deletes them.  `kept`: how many the trash doesn't
   * take.  Somebody else's stay, and so does a folder that holds any.
   */
  readonly trash: (
    id: string,
    o?: { readonly theirs?: boolean; readonly forGood?: boolean },
  ) => Effect.Effect<{ readonly kept: number }, unknown>;
  /** Forgets where it was. */
  readonly forget: (id: string) => Effect.Effect<void, unknown>;
}

// How long a name may get, in bytes, tried one after another until all fit the
// computer's longest path and the drive's longest name.
const LENGTHS = [255, 140, 90, 60, 40, 24];
const AT_ONCE = 16;
// From how long a mark takes, in ms, its drive is taken for one that gives no answer.
const MARK_MUTE = 10_000;
const CHUNK = 500;
// What the system itself puts in a folder, which keeps none from going whole.
const systems: ReadonlySet<string> = new Set([".ds_store", "thumbs.db", "desktop.ini"]);

// Each file's name, its folders' too, at most `max` bytes each.  No two are one on a
// drive that ignores case, and no file has the name of a folder.
const namesOf = (given: ReadonlyArray<ReadonlyArray<string>>, max: number): Array<string> => {
  interface Dir {
    readonly path: string;
    readonly dirs: Map<string, Dir>;
    readonly used: Map<string, number>;
  }
  const dirAt = (p: string): Dir => ({ path: p, dirs: new Map(), used: new Map() });
  // The next number for a name goes on from the last one given, so thousands of
  // one name take one look each.
  const free = (dir: Dir, text: string, folder: boolean) => {
    const of = { max, ...(folder ? { folder: true as const } : {}) };
    const first = clashKey(givenName(text, of));
    for (let n = dir.used.get(first) ?? 1; ; n++) {
      const name = givenName(text, { ...of, n });
      const key = clashKey(name);
      if (n > 1 && dir.used.has(key)) continue;
      if (n === 1 && dir.used.has(first)) continue;
      dir.used.set(key, 2);
      dir.used.set(first, n + 1);
      return dir.path + name;
    }
  };
  const top = dirAt("");
  return given.map((parts) => {
    let dir = top;
    for (const part of parts.slice(0, -1)) {
      let next = dir.dirs.get(part);
      if (next === undefined) {
        next = dirAt(`${free(dir, part, true)}/`);
        dir.dirs.set(part, next);
      }
      dir = next;
    }
    return free(dir, parts.at(-1) ?? "_", false);
  });
};
// In a folder of the person's a name never starts with a dot: it would be hidden,
// and some of those the computer reads by itself.
// A folder that ends so is shown as one thing and opens as one, a program among them:
// by macOS, or, with an ID in braces, by Windows.
const PACKAGE =
  /\.(?:action|app|appex|bundle|component|framework|kext|mdimporter|mpkg|osax|pkg|plugin|prefpane|qlgenerator|saver|scptd|service|wdgt|workflow|xpc|\{[\da-f-]+\})$/iu;
const topName = (given: string, alone: boolean, max: number, n: number) =>
  givenName(given.replace(/^[\s.]+/u, ""), { max, n, ...(alone ? {} : { folder: true as const }) });

/**
 * `files`, each of whose calls that changes a name is over before whoever asked for it is
 * stopped.  The system ends a call it has begun, and one that lands after its move was
 * taken back would leave files where nothing says they are.
 */
const wholeSteps = (files: Files): Files => ({
  ...files,
  rename: (a, b) => Effect.uninterruptible(files.rename(a, b)),
  link: (a, b) => Effect.uninterruptible(files.link(a, b)),
  mkdir: (p) => Effect.uninterruptible(files.mkdir(p)),
  createNew: (p) => Effect.uninterruptible(files.createNew(p)),
  remove: (p) => Effect.uninterruptible(files.remove(p)),
  removeIfEmpty: (p) => Effect.uninterruptible(files.removeIfEmpty(p)),
  removeFolderIfEmpty: (p) => Effect.uninterruptible(files.removeFolderIfEmpty(p)),
});

/** `leaves`: what the program may leave in a torrent's own folder (`SwarmProgram.leaves`). */
export const makePlaces = (deps: {
  readonly sql: SqlClient.SqlClient;
  readonly files: Files;
  readonly trash: (file: string) => Effect.Effect<"trashed" | "no_trash", unknown>;
  /** Where a folder is now, whose drive may have come back elsewhere (host.ts, `follow`). */
  readonly follow: (folder: string) => Effect.Effect<string>;
  readonly leaves: (id: string) => Effect.Effect<ReadonlyArray<string>, unknown>;
  /** Puts the system's mark of files from the internet on one. */
  readonly markDownloaded: (file: string) => Effect.Effect<void>;
  /** Whether nothing is saved in a folder (host.ts, `barred`). */
  readonly barred: (folder: string) => Effect.Effect<boolean>;
  readonly platform: NodeJS.Platform;
}): Places => {
  const { sql, follow, platform } = deps;
  const files = wholeSteps(deps.files);
  const used = (p: string) => (platform === "win32" ? p.length : Buffer.byteLength(p));
  const placeOf = (id: string) =>
    Effect.flatMap(sql<PlaceRow>`SELECT * FROM torrents_places WHERE torrent = ${id}`, ([row]) =>
      row === undefined ? Effect.die(new Error(`no torrent ${id}`)) : Effect.succeed(row),
    );
  const filesOf = (id: string) =>
    sql<FileRow>`SELECT * FROM torrents_files WHERE torrent = ${id} ORDER BY n`;
  // Sets columns of many files at once, each row by its place.  The rows are laid
  // out first: read from JSON as they are joined, each would be looked for among
  // all of the torrent's files.
  const put = (
    id: string,
    rows: ReadonlyArray<{
      readonly n: number;
      readonly name?: string;
      readonly state?: FileRow["state"];
      readonly priority?: FilePriority;
      readonly seen?: Seen;
      readonly whole?: 0 | 1;
      readonly other?: Copied;
    }>,
  ) =>
    Effect.forEach(
      chunks(rows),
      (some) => sql`WITH j AS MATERIALIZED (
          SELECT value ->> 'n' AS at, value AS v FROM json_each(${JSON.stringify(some)}))
        UPDATE torrents_files SET
          name = coalesce(j.v ->> 'name', name),
          state = coalesce(j.v ->> 'state', state),
          priority = coalesce(j.v ->> 'priority', priority),
          whole = coalesce(j.v ->> 'whole', whole),
          seen = coalesce(j.v -> 'seen', seen),
          other = coalesce(j.v -> 'other', other)
        FROM j WHERE torrent = ${id} AND n = j.at`,
      { discard: true },
    );

  // The path of a file whose torrent's top is at `top`.
  const under = (top: string, name: string) => (name === "" ? top : path.join(top, name));
  const isMade = (f: FileRow) => f.state === "ours" || f.state === "theirs";
  // So many looks at once over all torrents, so that a slow drive isn't asked more
  // than it answers in time.
  const looks = Semaphore.makeUnsafe(AT_ONCE);
  const look = (file: string) => looks.withPermits(1)(files.lstat(file));
  const MOST_TRIES = 10_000;
  // The first name for a torrent's top at which nothing lies, shorter where the
  // drive takes no longer one; none where nothing fits.
  // Nor is it one that makes a place of the folder that the computer starts things from.
  const freeTop = (base: string, p: Pick<PlaceRow, "torrent" | "given" | "alone" | "longest">) =>
    Effect.gen(function* () {
      const real = yield* Effect.orElseSucceed(files.realpath(base), () => base);
      // It became one since it was picked: no name helps.
      if (startsThings(real)) return undefined;
      const names = yield* sql<{ readonly name: string }>`
        SELECT name FROM torrents_files WHERE torrent = ${p.torrent}`;
      const inner = ["", ...foldersOf(names.map((f) => f.name))];
      for (const max of [p.longest, ...LENGTHS.filter((l) => l < p.longest)]) {
        const free = yield* Effect.gen(function* () {
          for (let n = 1; n < MOST_TRIES; n++) {
            const top = topName(p.given, p.alone === 1, max, n);
            if (
              !inner.some((d) => wouldStartThings(real, path.join(top, d))) &&
              (yield* look(path.join(base, top))) === undefined
            )
              return top;
          }
          return undefined;
        }).pipe(Effect.catchIf(isTooLong, () => Effect.succeed(undefined)));
        if (free !== undefined) return free;
      }
      return undefined;
    });
  // The folders of these files below the torrent's own, the deepest first.
  const foldersOf = (names: ReadonlyArray<string>) => {
    const all = new Set<string>();
    for (const name of names)
      for (let d = path.posix.dirname(name); d !== "." && !all.has(d); d = path.posix.dirname(d))
        all.add(d);
    return [...all].toSorted((a, b) => b.split("/").length - a.split("/").length);
  };
  const removeFolders = (top: string, names: ReadonlyArray<string>) =>
    Effect.andThen(
      Effect.forEach(foldersOf(names), (d) => files.removeFolderIfEmpty(path.join(top, d)), {
        discard: true,
      }),
      files.removeFolderIfEmpty(top),
    );

  // Names that fit, each at most as long as the first of `LENGTHS` below `below`
  // that does; none where nothing fits.
  const fitting = (
    base: string,
    given: string,
    paths: ReadonlyArray<ReadonlyArray<string>> | undefined,
    below = Infinity,
  ) => {
    for (const max of LENGTHS.filter((l) => l < below)) {
      const top = topName(given, paths === undefined, max, 1);
      const names = paths === undefined ? [""] : namesOf(paths, max);
      // Room for a number after the top's name.
      const room = pathLimit(platform) - used(path.join(base, top)) - 9;
      if (names.every((n) => used(n) <= room)) return { top, names, longest: max };
    }
    return undefined;
  };

  const name: Places["name"] = (id, content, folder, priorities) =>
    Effect.gen(function* () {
      const alone = content.entries.length === 1 && content.entries[0]!.path.length === 1;
      // Below the torrent's own folder, whose name each begins with.
      const given = content.entries.map((e) => (alone ? e.path : e.path.slice(1)));
      const base = yield* follow(folder);
      const fits = fitting(base, content.name, alone ? undefined : given);
      if (fits === undefined) return { _tag: "too_long", file: path.join(base, "_") };
      yield* sql`INSERT INTO torrents_places (torrent, folder, top, alone, given, state, longest, stale)
        VALUES (${id}, ${folder}, ${fits.top}, ${alone ? 1 : 0}, ${content.name}, 'named',
          ${fits.longest}, 0)`;
      const rows = content.entries.map((e, n) => ({
        n,
        name: fits.names[n]!,
        given: given[n]!,
        size: e.size,
        link: e.link ? 1 : 0,
        priority: priorities[n] ?? "normal",
      }));
      for (const some of chunks(rows))
        yield* sql`INSERT INTO torrents_files (torrent, n, name, given, size, link, priority, state, whole)
          SELECT ${id}, j.value ->> 'n', j.value ->> 'name', j.value -> 'given',
            j.value ->> 'size', j.value ->> 'link', j.value ->> 'priority', 'named', 0
          FROM json_each(${JSON.stringify(some)}) AS j`;
      return undefined;
    });

  // Names it anew, shorter, where the drive takes none as long as one of these.
  // Only before it was ever made whole: till then each of its files is empty.
  const shorten = (id: string, p: PlaceRow, base: string) =>
    Effect.gen(function* () {
      const rows = yield* filesOf(id);
      const top = path.join(base, p.top);
      const longest = [p.top, ...rows.map((f) => f.name)]
        .flatMap((n) => n.split("/"))
        .reduce((most, part) => Math.max(most, Buffer.byteLength(part)), 0);
      const given = rows.map((f) => JSON.parse(f.given) as ReadonlyArray<string>);
      const fits = fitting(
        base,
        p.given,
        p.alone === 1 ? undefined : given,
        Math.min(p.longest, longest),
      );
      if (fits === undefined) return false;
      for (const f of rows)
        if (f.state === "making") yield* files.removeIfEmpty(under(top, f.name));
      if (p.alone === 0)
        yield* removeFolders(
          top,
          rows.map((f) => f.name),
        );
      yield* sql.withTransaction(
        Effect.gen(function* () {
          yield* put(
            id,
            rows.map((f, i) => ({ n: f.n, name: fits.names[i]!, state: "named" as const })),
          );
          yield* sql`UPDATE torrents_places SET top = ${fits.top}, longest = ${fits.longest},
            state = 'named' WHERE torrent = ${id}`;
        }),
      );
      return true;
    });

  // Gives out the next names of a torrent's files, none of them twice.
  const numbering = (p: PlaceRow, rows: ReadonlyArray<FileRow>) => {
    const given = new Set(rows.map((f) => clashKey(f.name)));
    return (f: FileRow) => {
      const dir = path.posix.dirname(f.name);
      for (let n = 2; ; n++) {
        const own = givenName(path.posix.basename(f.name), { n, max: p.longest });
        const name = dir === "." ? own : `${dir}/${own}`;
        if (given.has(clashKey(name))) continue;
        given.add(clashKey(name));
        return name;
      }
    };
  };
  // The first name of a file at which nothing lies.
  const freeName = (top: string, f: FileRow, next: (f: FileRow) => string) =>
    Effect.gen(function* () {
      let name = f.name;
      while ((yield* look(path.join(top, name))) !== undefined) name = next(f);
      return name;
    });

  const make: Places["make"] = (id) =>
    Effect.gen(function* () {
      for (;;) {
        const did = yield* makeNamed(id);
        if (did._tag !== "too_long") return did;
        const p = yield* placeOf(id);
        if (p.state === "made" || !(yield* shorten(id, p, yield* follow(p.folder)))) return did;
      }
    });
  const makeNamed = (id: string): Effect.Effect<Laid | Untaken, unknown> =>
    Effect.gen(function* (): Effect.fn.Return<Laid | Untaken, unknown> {
      const p = yield* placeOf(id);
      const base = yield* follow(p.folder);
      let top = p.top;
      // Made just now, so nothing else is in it.
      let fresh = false;
      const named = (to: string) =>
        sql`UPDATE torrents_places SET top = ${to}, state = 'making' WHERE torrent = ${id}`;
      if (p.alone === 0) {
        const there = yield* look(path.join(base, top)).pipe(
          Effect.catchIf(isTooLong, () => Effect.succeed("too_long" as const)),
        );
        if (there === "too_long") return { _tag: "too_long", file: path.join(base, top) };
        const isOther = there !== undefined && !there.dir;
        if (isOther && p.state === "made") return { _tag: "another", file: path.join(base, top) };
        if (isOther || p.state === "named") {
          const free = yield* freeTop(base, p);
          if (free === undefined) return { _tag: "too_long", file: path.join(base, top) };
          top = free;
          yield* named(top);
          fresh = true;
        }
        if ((yield* files.mkdir(path.join(base, top))) === "too_long")
          return { _tag: "too_long", file: path.join(base, top) };
      }
      const all = yield* filesOf(id);
      const rows = all.filter((f) => f.link === 0);
      const at = (name: string) =>
        p.alone === 1 ? path.join(base, name) : path.join(base, top, name);

      // Those made before: still there, and still the same.
      let another: string | undefined;
      let isStale = false;
      const lost: Array<FileRow> = [];
      const [gone, changed, given]: [Array<number>, Array<number>, Array<number>] = [[], [], []];
      let touched = false;
      yield* Effect.forEach(
        rows.filter(isMade),
        (f) =>
          Effect.map(look(under(path.join(base, top), f.name)), (s) => {
            const isOff = f.priority === "off";
            const same = s !== undefined && isAsItWas(parsed(f.seen), s);
            if (same) return;
            if (s === undefined && f.whole === 1 && !isOff) gone.push(f.n);
            else if (s === undefined) lost.push(f);
            // Nobody wants it, and somebody did something with it: it is theirs.
            else if (isOff && (f.whole === 1 || !isOwn(f, s))) given.push(f.n);
            else if (f.whole === 1 && isTouched(f, s)) touched = true;
            else if (f.whole === 1) changed.push(f.n);
            else if (!isOwn(f, s)) another ??= under(path.join(base, top), f.name);
            isStale = true;
          }),
        { concurrency: AT_ONCE, discard: true },
      );
      if (another !== undefined) return { _tag: "another", file: another };
      // What was finished is never written to or fetched again unasked.
      const inOrder = (a: number, b: number) => a - b;
      if (gone.length > 0) return { _tag: "gone", files: gone.toSorted(inOrder) };
      if (changed.length > 0) return { _tag: "changed", files: changed.toSorted(inOrder) };
      if (given.length > 0) {
        yield* disown(id, given);
        return yield* makeNamed(id);
      }
      if (touched) return { _tag: "touched" };
      if (isStale) yield* stale(id);

      const next = numbering(p, all);
      let tops = 1;
      const nextName = (f: FileRow) =>
        p.alone === 1 ? topName(p.given, true, p.longest, ++tops) : next(f);
      const folders = new Set<string>();
      const folderFor = (file: string) =>
        Effect.suspend((): Effect.Effect<"made" | "too_long", unknown> => {
          const dir = path.dirname(file);
          if (folders.has(dir)) return Effect.succeed("made");
          return Effect.tap(files.mkdir(dir), () => Effect.sync(() => void folders.add(dir)));
        });
      const store = (f: FileRow, name: string) =>
        p.alone === 1 ? named(name) : put(id, [{ n: f.n, name, state: "making" }]);
      // Makes one under the name that is stored for it, or the next where that was
      // taken since.
      const makeOne = (f: FileRow, stored: string) =>
        Effect.gen(function* () {
          for (let name = stored; ;) {
            const file = at(name);
            if ((yield* folderFor(file)) === "too_long") return { _tag: "too_long", file } as const;
            const did = yield* files.createNew(file);
            if (did === "too_long") return { _tag: "too_long", file } as const;
            const is = yield* look(file);
            // An empty one where a crash came between its name and this is the
            // one made then: nothing was there as its name was stored.
            const isMadeThen = f.state === "making" && name === stored;
            if (is !== undefined && (did === "made" || (isMadeThen && is.file && is.size === 0))) {
              if (p.alone === 1) top = name;
              return { _tag: "made", seen: seenOf(is) } as const;
            }
            if (did === "made") continue;
            name = nextName(f);
            yield* store(f, name);
          }
        });
      const wanted = rows.filter((f) => f.priority !== "off" && !isMade(f));
      for (const some of chunks([...lost.filter((f) => f.priority !== "off"), ...wanted])) {
        const names = yield* Effect.forEach(
          some,
          (f) => {
            const own = p.alone === 1 ? top : f.name;
            if (f.state === "making" || fresh) return Effect.succeed(own);
            return freeName(
              p.alone === 1 ? base : path.join(base, top),
              { ...f, name: own },
              nextName,
            );
          },
          { concurrency: p.alone === 1 ? 1 : AT_ONCE },
        ).pipe(Effect.catchIf(isTooLong, () => Effect.succeed(undefined)));
        if (names === undefined) return { _tag: "too_long", file: at(some[0]!.name) };
        yield* sql.withTransaction(
          Effect.gen(function* () {
            yield* put(
              id,
              some.map((f, i) => ({
                n: f.n,
                state: "making",
                ...(p.alone === 1 ? {} : { name: names[i]! }),
              })),
            );
            if (p.alone === 1) yield* named(names[0]!);
          }),
        );
        const now = yield* Effect.forEach(
          some,
          (f, i) => Effect.map(makeOne(f, names[i]!), (did) => ({ f, did })),
          { concurrency: p.alone === 1 ? 1 : AT_ONCE },
        );
        yield* put(
          id,
          now.flatMap(({ f, did }) =>
            did._tag === "made" ? [{ n: f.n, state: "ours" as const, seen: did.seen }] : [],
          ),
        );
        const bad = now.find(({ did }) => did._tag === "too_long");
        if (bad !== undefined && bad.did._tag === "too_long") return bad.did;
      }
      yield* drop(
        id,
        lost.filter((f) => f.priority === "off").map((f) => f.n),
      );
      yield* sql`UPDATE torrents_places SET state = 'made' WHERE torrent = ${id}`;
      return yield* laid(id);
    });

  // Whether something lies where a file would that isn't made, past an empty one of
  // the torrent's own.
  const inItsWay = (f: FileRow, s: FileStat | undefined) =>
    s !== undefined && !(f.state === "making" && s.file && s.size === 0);
  const laid: Places["laid"] = (id) =>
    Effect.gen(function* () {
      const p = yield* placeOf(id);
      const base = yield* follow(p.folder);
      const anew = p.stale === 1;
      if (p.alone === 1) return { _tag: "laid", folder: base, paths: [p.top], anew };
      const top = path.join(base, p.top);
      const rows = yield* filesOf(id);
      const next = numbering(p, rows);
      // The program writes also into a file that is off, where one is there that isn't
      // empty, and reads it.
      const moved = yield* Effect.forEach(
        rows.filter((f) => !isMade(f) && f.link === 0),
        (f) =>
          Effect.gen(function* () {
            if (!inItsWay(f, yield* look(path.join(top, f.name)))) return [];
            return [{ n: f.n, name: yield* freeName(top, f, next), state: "named" as const }];
          }),
        { concurrency: AT_ONCE },
      );
      yield* put(id, moved.flat());
      const names = new Map(moved.flat().map((f) => [f.n, f.name]));
      return {
        _tag: "laid",
        folder: top,
        paths: rows.map((f) => names.get(f.n) ?? f.name),
        anew,
      };
    });

  // What the program noted of it holds no longer.
  const stale = (id: string) => sql`UPDATE torrents_places SET stale = 1 WHERE torrent = ${id}`;
  // Files that went though nobody wants them: there is none of them any more.
  const drop = (id: string, of: ReadonlyArray<number>) =>
    of.length === 0
      ? Effect.void
      : sql.withTransaction(
          Effect.andThen(
            stale(id),
            put(
              id,
              of.map((n) => ({ n, state: "named" as const, whole: 0 as const })),
            ),
          ),
        );

  // A file is either still to go or taken over, never both at once.
  const cleaning = Semaphore.makeUnsafe(1);
  const adopt: Places["adopt"] = (id) =>
    Effect.gen(function* () {
      const p = yield* placeOf(id);
      const base = yield* follow(p.folder);
      const top = path.join(base, p.top);
      if (p.state !== "named")
        return (yield* filesOf(id)).filter((f) => f.state === "theirs").length;
      if (p.alone === 0 && (yield* look(top))?.dir !== true) return 0;
      const all = yield* filesOf(id);
      const next = numbering(p, all);
      // What lies there and can't be the torrent's gets out of its way: it reads
      // whatever has the name of one of its files, also of one that is off.
      const there = yield* Effect.forEach(
        all.filter((f) => f.link === 0),
        (f) =>
          Effect.gen(function* () {
            const s = yield* look(under(top, f.name));
            if (s === undefined) return [];
            if (s.file && s.size === f.size)
              return [{ n: f.n, state: "theirs" as const, whole: 1 as const, seen: seenOf(s) }];
            return p.alone === 1 ? [] : [{ n: f.n, name: yield* freeName(top, f, next) }];
          }),
        { concurrency: AT_ONCE },
      );
      const taken = there.flat();
      const own = taken.filter((f) => "state" in f).length;
      // Nothing in it is the torrent's, so it is somebody else's, and the torrent gets its own.
      if (own === 0) return 0;
      yield* sql.withTransaction(
        Effect.gen(function* () {
          yield* put(id, taken);
          yield* sql`UPDATE torrents_places SET state = 'made', stale = 1 WHERE torrent = ${id}`;
          // What a move left there and was still to go is wanted again.
          const own_ = new Set(
            taken.flatMap((f) => ("state" in f ? [under(top, all[f.n]!.name)] : [])),
          );
          for (const r of yield* sql<LeftRow>`SELECT * FROM torrents_left WHERE seen IS NOT NULL`)
            if (own_.has(path.join(yield* follow(r.folder), r.name)))
              yield* sql`DELETE FROM torrents_left WHERE n = ${r.n}`;
        }),
      );
      return own;
    }).pipe(cleaning.withPermits(1));

  const disown: Places["disown"] = (id, of) =>
    Effect.gen(function* () {
      if (of.length === 0) return;
      const p = yield* placeOf(id);
      const base = yield* follow(p.folder);
      const all = yield* filesOf(id);
      const gone = new Set(of);
      const rows = all.filter((f) => gone.has(f.n) && isMade(f));
      if (rows.length === 0) return;
      if (p.alone === 1) {
        const top = (yield* freeTop(base, p)) ?? p.top;
        yield* sql.withTransaction(
          Effect.andThen(
            put(id, [{ n: 0, state: "named", whole: 0 }]),
            sql`UPDATE torrents_places SET top = ${top}, stale = 1 WHERE torrent = ${id}`,
          ),
        );
        return;
      }
      const next = numbering(p, all);
      const named = yield* Effect.forEach(
        rows,
        (f) =>
          Effect.map(freeName(path.join(base, p.top), f, next), (name) => ({
            n: f.n,
            name,
            state: "named" as const,
            whole: 0 as const,
          })),
        { concurrency: AT_ONCE },
      );
      yield* sql.withTransaction(Effect.andThen(stale(id), put(id, named)));
    });
  // Each file with what is there now.
  const seenNow = (id: string) =>
    Effect.gen(function* () {
      const p = yield* placeOf(id);
      const top = path.join(yield* follow(p.folder), p.top);
      return yield* Effect.forEach(
        (yield* filesOf(id)).filter((f) => f.link === 0),
        (f) => Effect.map(look(under(top, f.name)), (s) => ({ f, s })),
        { concurrency: AT_ONCE },
      );
    });
  const letGo: Places["letGo"] = (id) =>
    Effect.gen(function* () {
      const p = yield* placeOf(id);
      const top = yield* look(path.join(yield* follow(p.folder), p.top));
      const now = (yield* seenNow(id)).filter(({ f }) => isMade(f));
      yield* drop(
        id,
        now.flatMap(({ f, s }) => (s === undefined ? [f.n] : [])),
      );
      // Its own folder went, and something else has its name.
      if (p.alone === 0 && top !== undefined && !top.dir)
        yield* sql`UPDATE torrents_places SET state = 'named' WHERE torrent = ${id}`;
      yield* disown(
        id,
        now.flatMap(({ f, s }) => (s !== undefined && !isOwn(f, s) ? [f.n] : [])),
      );
      // What is left of its own may be mended in its place, but never a file that was
      // there before the torrent.
      const theirs = now.flatMap(({ f, s }) =>
        f.state === "theirs" && s !== undefined && !isAsItWas(parsed(f.seen), s) ? [f.n] : [],
      );
      yield* disown(id, theirs);
      yield* sql`UPDATE torrents_files SET whole = 0 WHERE torrent = ${id} AND state = 'ours'`;
    });

  // Files nobody wants that went, or that somebody did something with, are the
  // torrent's no more.
  const giveUp = (
    id: string,
    now: ReadonlyArray<{ readonly f: FileRow; readonly s: FileStat | undefined }>,
    isLost: (f: FileRow, s: FileStat) => boolean,
  ) =>
    Effect.gen(function* () {
      const off = now.filter(({ f }) => isMade(f) && f.priority === "off");
      const went = off.flatMap(({ f, s }) => (s === undefined ? [f.n] : []));
      const given = off.flatMap(({ f, s }) => (s !== undefined && isLost(f, s) ? [f.n] : []));
      yield* drop(id, went);
      yield* disown(id, given);
      const inWay = now.some(({ f, s }) => !isMade(f) && inItsWay(f, s));
      return went.length + given.length > 0 || inWay;
    });
  const watch: Places["watch"] = (id) =>
    Effect.gen(function* () {
      const now = yield* seenNow(id);
      const of = (is: (f: FileRow, s: FileStat) => boolean) =>
        now.flatMap(({ f, s }) =>
          isMade(f) && f.priority !== "off" && s !== undefined && is(f, s) ? [f.n] : [],
        );
      const isChanged = (f: FileRow, s: FileStat) =>
        f.whole === 1 && !isAsItWas(parsed(f.seen), s) && !isTouched(f, s);
      return {
        touched: of((f, s) => f.whole === 1 && isTouched(f, s)).length > 0,
        another: of((f, s) => !isOwn(f, s)),
        changed: of((f, s) => isOwn(f, s) && isChanged(f, s)),
        dropped: yield* giveUp(id, now, (f, s) => !isOwn(f, s) || isChanged(f, s)),
      };
    });
  const standing: Places["standing"] = (id) =>
    Effect.gen(function* () {
      const now = yield* seenNow(id);
      const isChanged = (f: FileRow, s: FileStat) => !isAsItWas(parsed(f.seen), s);
      const wanted = now.filter(({ f }) => isMade(f) && f.priority !== "off");
      return {
        missing: wanted.flatMap(({ f, s }) => (s === undefined ? [f.n] : [])),
        changed: wanted.flatMap(({ f, s }) => (s !== undefined && isChanged(f, s) ? [f.n] : [])),
        dropped: yield* giveUp(id, now, isChanged),
      };
    });

  const note: Places["note"] = (id) =>
    Effect.gen(function* () {
      const now = yield* seenNow(id);
      yield* sql.withTransaction(
        put(
          id,
          now.flatMap(({ f, s }) =>
            isMade(f) && s !== undefined && f.whole === 0 && isOwn(f, s)
              ? [{ n: f.n, seen: seenOf(s) }]
              : [],
          ),
        ),
      );
    });
  const unfinished: Places["unfinished"] = (id) =>
    Effect.map(seenNow(id), (now) =>
      now.flatMap(({ f, s }) =>
        f.state === "ours" && f.whole === 0 && s !== undefined && isOwn(f, s) ? [f.n] : [],
      ),
    );
  const snapshot: Places["snapshot"] = (id) =>
    Effect.map(
      seenNow(id),
      (now) =>
        new Map(
          now.flatMap(({ f, s }) =>
            isMade(f) && s !== undefined && s.file ? [[f.n, seenOf(s)] as const] : [],
          ),
        ),
    );
  const untouched: Places["untouched"] = (id) =>
    Effect.map(
      seenNow(id),
      (now) =>
        new Set(
          now.flatMap(({ f, s }) =>
            f.whole === 1 && s !== undefined && isAsItWas(parsed(f.seen), s) ? [f.n] : [],
          ),
        ),
    );
  const vouch: Places["vouch"] = (id, right, before, marked) =>
    Effect.gen(function* () {
      const of = new Set(right);
      const now = (yield* seenNow(id)).flatMap(({ f, s }) => {
        const was = before.get(f.n);
        if (!of.has(f.n) || !isMade(f) || s === undefined || was === undefined) return [];
        const same =
          s.file &&
          was.id === s.id &&
          was.size === s.size &&
          (marked === true || was.mtime === s.mtime);
        return same ? [{ n: f.n, whole: 1 as const, seen: seenOf(s) }] : [];
      });
      yield* sql.withTransaction(put(id, now));
      return new Set(now.map((f) => f.n));
    });

  // The name a copy has until it is whole: the torrent's own, so one a crash left
  // is known.
  const copyAt = (id: string, p: PlaceRow, base: string) =>
    path.join(p.alone === 1 ? base : path.join(base, p.to_top!), `.${id}.moving`);
  // Gives a file another name, never one that something has: as a link first, and
  // where the drive knows none, after one more look.
  const give = (from: string, to: string) =>
    Effect.gen(function* () {
      const did = yield* files.link(from, to);
      if (did === "taken") return false;
      if (did === "too_long") return yield* Effect.fail({ code: "ENAMETOOLONG" });
      if (did === "linked") {
        // Where the old name can't go, the new one does; never the last one there is.
        yield* Effect.tapError(files.remove(from), (e) =>
          isOffline(e)
            ? Effect.void
            : Effect.ignore(
                Effect.flatMap(look(from), (s) =>
                  s === undefined ? Effect.void : files.remove(to),
                ),
              ),
        );
        return true;
      }
      if ((yield* look(to)) !== undefined) return false;
      yield* files.rename(from, to);
      return true;
    });
  interface Left {
    readonly name: string;
    readonly seen: Seen | Record<string, never> | null;
  }
  const leftAt = (id: string, folder: string, lefts: ReadonlyArray<Left>) =>
    Effect.forEach(
      chunks(lefts),
      (some) => sql`INSERT INTO torrents_left (torrent, folder, name, seen)
        SELECT ${id}, ${folder}, j.value ->> 'name', j.value ->> 'seen'
        FROM json_each(${JSON.stringify(some)}) AS j ORDER BY j.key`,
      { discard: true },
    );

  const cleanThose = Effect.fnUntraced(function* (rows: ReadonlyArray<{ readonly n: number }>) {
    const held = new Set<string>();
    for (const { n } of rows)
      yield* cleaning.withPermits(1)(
        Effect.gen(function* () {
          const [r] = yield* sql<LeftRow>`SELECT * FROM torrents_left WHERE n = ${n}`;
          if (r === undefined) return;
          const done = yield* Effect.isSuccess(
            Effect.gen(function* () {
              const file = path.join(yield* follow(r.folder), r.name);
              const s = yield* look(file);
              if (s === undefined) return;
              if (r.seen === null) {
                // A folder, which goes once it is empty; what else is in it is the person's.
                if (held.has(r.torrent)) return yield* Effect.fail("waits");
                return yield* files.removeFolderIfEmpty(file);
              }
              const was = parsed(r.seen);
              if (was?.id === undefined || isStill(was, s)) yield* files.remove(file);
            }),
          );
          if (done) yield* sql`DELETE FROM torrents_left WHERE n = ${n}`;
          else held.add(r.torrent);
        }),
      );
    return held.size === 0;
  });
  const clean: Places["clean"] = Effect.flatMap(
    sql<{ readonly n: number }>`SELECT n FROM torrents_left ORDER BY n`,
    cleanThose,
  );

  // Whether the rename of a move is done, and only what is stored of it isn't.
  const isRenamed = (p: PlaceRow) =>
    p.by === "copy"
      ? Effect.succeed(false)
      : Effect.gen(function* () {
          const src = path.join(yield* follow(p.folder), p.top);
          if (yield* files.exists(src)) return false;
          return yield* files.exists(path.join(yield* follow(p.to_folder!), p.to_top!));
        });
  // Takes back a move that can't go on: the torrent stays, and its copies are to go,
  // now or when their drive lets them.
  const takeBack = (id: string, p: PlaceRow) =>
    Effect.gen(function* () {
      const rows = p.by === "copy" ? yield* filesOf(id) : [];
      const below = (name: string) => (name === "" ? p.to_top! : path.join(p.to_top!, name));
      // Its one file may have both names, where the move was cut between them.
      const both =
        p.by !== "copy" && p.alone === 1
          ? yield* Effect.all([
              look(path.join(yield* follow(p.folder), p.top)),
              look(path.join(yield* follow(p.to_folder!), p.to_top!)),
            ])
          : undefined;
      const lefts: ReadonlyArray<Left> =
        p.by !== "copy"
          ? both?.[1] !== undefined && both[0]?.id === both[1].id
            ? [{ name: p.to_top!, seen: seenOf(both[1]) }]
            : []
          : [
              { name: path.relative(p.to_folder!, copyAt(id, p, p.to_folder!)), seen: {} },
              ...rows.flatMap((f) => {
                const c = copiedOf(f);
                return c === undefined ? [] : [{ name: below(f.name), seen: c.copy }];
              }),
              ...(p.alone === 1
                ? []
                : [
                    ...(yield* deps.leaves(id)).map((l) => ({ name: below(l), seen: {} })),
                    ...[...foldersOf(rows.map((f) => f.name)), ""].map((d) => ({
                      name: below(d),
                      seen: null,
                    })),
                  ]),
            ];
      yield* sql.withTransaction(
        Effect.gen(function* () {
          yield* leftAt(id, p.to_folder!, lefts);
          yield* sql`UPDATE torrents_files SET other = NULL
            WHERE torrent = ${id} AND other IS NOT NULL`;
          yield* sql`UPDATE torrents_places SET to_folder = NULL, to_top = NULL, by = NULL
            WHERE torrent = ${id}`;
        }),
      );
      yield* Effect.ignore(clean);
    });

  const goOn: Places["goOn"] = (id, copied = () => Effect.void, mayCopy = true) =>
    Effect.gen(function* (): Effect.fn.Return<Moved, unknown> {
      let p = yield* placeOf(id);
      if (p.to_folder === null) return { _tag: "moved", copied: false };
      const src = path.join(yield* follow(p.folder), p.top);
      const base = yield* follow(p.to_folder);
      const dest = () => path.join(base, p.to_top!);
      // The folder itself, with what the person put in it, where the drive is the
      // same.  At the new place before this is stored: a crash came between.
      const whole = Effect.gen(function* () {
        for (;;) {
          const [here, there] = [yield* look(src), yield* look(dest())];
          if (here === undefined) return there !== undefined;
          // Its one file has both names where a crash came between.
          if (p.alone === 1 && there?.id === here.id) {
            yield* files.remove(src);
            return true;
          }
          if (there === undefined) {
            yield* files.mkdir(base);
            if (p.alone === 1) {
              if (yield* give(src, dest())) return true;
              continue;
            }
            // Something may have come there since: then it takes the next name.
            const did = yield* Effect.catch(Effect.as(files.rename(src, dest()), true), (e) =>
              codeOf(e) === "EXDEV"
                ? Effect.fail(e)
                : Effect.flatMap(look(dest()), (s) =>
                    s === undefined ? Effect.fail(e) : Effect.succeed(false),
                  ),
            );
            if (did) return true;
            continue;
          }
          const top = yield* freeTop(base, p);
          if (top === undefined) return yield* Effect.fail({ code: "ENAMETOOLONG" });
          yield* putOnDrive(
            sql,
            sql`UPDATE torrents_places SET to_top = ${top} WHERE torrent = ${id}`,
          );
          p = { ...p, to_top: top };
        }
      }).pipe(
        Effect.catchIf(
          (e) => codeOf(e) === "EXDEV",
          () => Effect.succeed(false),
        ),
      );
      const renamed = p.by !== "copy" && (yield* whole);
      // It isn't there to be called anything, which its own check says.
      if (!renamed && (yield* isRename(p))) {
        yield* takeBack(id, p);
        return { _tag: "moved", copied: false };
      }
      const leaves: Array<{ readonly name: string; readonly seen: Seen }> = [];
      if (!renamed) {
        if (p.by !== "copy") {
          if (!mayCopy) return yield* Effect.fail(new NeedsCopy());
          yield* sql`UPDATE torrents_places SET by = 'copy' WHERE torrent = ${id}`;
          p = { ...p, by: "copy" };
        }
        if ((yield* files.mkdir(p.alone === 1 ? base : dest())) === "too_long")
          return yield* Effect.fail({ code: "ENAMETOOLONG" });
        let before = 0;
        const part = copyAt(id, p, base);
        // One an earlier try left there has the same name, and is no longer to go.
        yield* cleaning.withPermits(1)(
          sql`DELETE FROM torrents_left WHERE torrent = ${id} AND folder = ${p.to_folder}
            AND name = ${path.relative(base, part)}`,
        );
        // A copy has lost the system's mark, so one that had it gets it again before
        // anything says that the copy is there.  A drive that doesn't answer that once isn't
        // asked for the rest: each would be waited for anew.
        let isMute = false;
        const copyOf = (from: string, isMarked = false) =>
          Effect.gen(function* () {
            yield* files.remove(part);
            yield* files.copyWhole(from, part, (bytes) => copied(before + bytes));
            if (isMarked && !isMute) {
              const at = yield* Clock.currentTimeMillis;
              yield* deps.markDownloaded(part);
              isMute = (yield* Clock.currentTimeMillis) - at >= MARK_MUTE;
            }
            const made = yield* look(part);
            if (made === undefined) return yield* Effect.fail({ code: "ENOENT" });
            return seenOf(made);
          });
        for (const f of (yield* filesOf(id)).filter(isMade)) {
          const from = under(src, f.name);
          const to = under(dest(), f.name);

          const done = copiedOf(f);
          const there = yield* look(to);
          if (!(done !== undefined && there !== undefined && isStill(done.copy, there))) {
            const half = done === undefined ? undefined : yield* look(part);
            if (half === undefined || !isStill(done!.copy, half)) {
              // One that is gone stays so, and somebody else's in its place stays there.
              const is = yield* look(from);
              if (is === undefined || !isOwn(f, is)) continue;
              const copy = yield* copyOf(from, f.whole === 1 && f.state === "ours");
              const source = yield* look(from);
              if (source === undefined) continue;
              const was = parsed(f.seen);
              const same = isAsItWas(was, is) && isAsItWas(was, source);
              // Stored under which identity it is known before it gets its name.
              const other: Copied = {
                copy,
                source: seenOf(source),
                ...(same ? {} : { changed: true }),
              };
              yield* put(id, [{ n: f.n, other }]);
            }
            yield* files.mkdir(path.dirname(to));
            if (!(yield* give(part, to))) {
              // What lies there is not this copy, however much it looks like it.
              yield* sql`UPDATE torrents_files SET other = NULL
                WHERE torrent = ${id} AND n = ${f.n}`;
              yield* takeBack(id, p);
              return { _tag: "another", file: to };
            }
          }
          before += (yield* look(to))?.size ?? 0;
        }
        if (p.alone === 0)
          for (const leaf of yield* deps.leaves(id)) {
            const from = path.join(src, leaf);
            const is = yield* look(from);
            if (is === undefined) continue;
            yield* copyOf(from);
            yield* files.remove(path.join(dest(), leaf));
            yield* files.rename(part, path.join(dest(), leaf));
            leaves.push({ name: leaf, seen: seenOf(is) });
          }
        // Of a name that was given as the crash came.
        yield* files.remove(part);
        yield* files.syncNames(
          (yield* filesOf(id)).filter((f) => f.other !== null).map((f) => under(dest(), f.name)),
        );
      }
      const rows = renamed ? [] : yield* filesOf(id);
      // What is still to go at the old place outlives even the torrent: a drive may be
      // away for long, and a file held open by another program.
      const left = (name: string, seen: Seen | undefined) => ({
        name: name === "" ? p.top : path.join(p.top, name),
        seen: seen ?? null,
      });
      const lefts = renamed
        ? []
        : [
            ...rows.flatMap((f) => {
              const c = copiedOf(f);
              return c === undefined ? [] : [left(f.name, c.source)];
            }),
            ...leaves.map((l) => left(l.name, l.seen)),
            ...(p.alone === 1
              ? []
              : [...foldersOf(rows.map((f) => f.name)), ""].map((d) => left(d, undefined))),
          ];
      yield* putOnDrive(
        sql,
        Effect.gen(function* () {
          yield* put(
            id,
            rows.flatMap((f) => {
              const c = copiedOf(f);
              const was = parsed(f.seen);
              // One that was changed is the torrent's still, and still changed.
              return c === undefined
                ? []
                : [
                    {
                      n: f.n,
                      seen:
                        c.changed === true && was !== undefined
                          ? { ...c.copy, size: was.size, mtime: was.mtime }
                          : c.copy,
                    },
                  ];
            }),
          );
          yield* leftAt(id, p.folder, lefts);
          yield* sql`UPDATE torrents_files SET other = NULL WHERE torrent = ${id} AND other IS NOT NULL`;
          yield* sql`UPDATE torrents_places SET folder = ${p.to_folder}, top = ${p.to_top},
            to_folder = NULL, to_top = NULL, by = NULL WHERE torrent = ${id}`;
        }),
      );
      return { _tag: "moved", copied: !renamed };
    }).pipe(
      Effect.catch((e) =>
        Effect.gen(function* (): Effect.fn.Return<Moved, unknown> {
          const cause = e instanceof CopyFailed ? e.cause : e;
          if (isOffline(cause)) return yield* Effect.fail(e);
          const p = yield* placeOf(id);
          if (p.to_folder !== null && !(yield* isRenamed(p))) yield* takeBack(id, p);
          if (isTooLong(cause) && p.to_folder !== null)
            return { _tag: "too_long", file: path.join(p.to_folder, p.to_top!) };
          return yield* Effect.fail(e);
        }),
      ),
    );

  // Files that were being made, and are empty, go: they are made where the torrent goes.
  // Where none is made and its folder is empty too, it is as if it had only its names.
  const unmake = (id: string) =>
    Effect.gen(function* () {
      const p = yield* placeOf(id);
      const rows = yield* filesOf(id);
      const begun = rows.filter((f) => f.state === "making");
      const top = path.join(yield* follow(p.folder), p.top);
      yield* Effect.forEach(begun, (f) => files.removeIfEmpty(under(top, f.name)), {
        concurrency: AT_ONCE,
        discard: true,
      });
      yield* put(
        id,
        begun.map((f) => ({ n: f.n, state: "named" as const })),
      );
      if (p.state === "named" || rows.some(isMade)) return;
      if (p.alone === 0)
        yield* removeFolders(
          top,
          rows.map((f) => f.name),
        );
      if (p.alone === 1 || (yield* look(top)) === undefined)
        yield* sql`UPDATE torrents_places SET state = 'named' WHERE torrent = ${id}`;
    });
  // Whether what it began is another name where it lies.
  const isRename = (p: PlaceRow) =>
    p.to_folder === null
      ? Effect.succeed(false)
      : Effect.map(
          Effect.all([follow(p.folder), follow(p.to_folder)]),
          ([from, to]) => path.relative(from, to) === "",
        );
  const rename: Places["rename"] = (id, name, o = {}) =>
    Effect.gen(function* (): Effect.fn.Return<Renamed, unknown> {
      const p = yield* placeOf(id);
      if (p.to_folder !== null) return { _tag: "moving" };
      const isAlone = p.alone === 1;
      // Without the number it may have got before it: `a.tar (2).gz`.
      const ending = (
        (isAlone && /(?:\.tar(?: \(\d+\))?)?\.[^.\s]{1,16}$/iu.exec(p.top)?.[0]) ||
        ""
      ).replace(/ \(\d+\)/u, "");
      // Cleaned and cut before the ending comes, with room for a number, or what is left of a
      // long name could end as another kind of file.
      const stem = name.toLowerCase().endsWith(ending.toLowerCase())
        ? name.slice(0, name.length - ending.length)
        : name;
      const room_ = Math.max(8, p.longest - used(ending) - 8);
      const given = isAlone ? `${givenName(stem, { folder: true, max: room_ })}${ending}` : name;
      // Asked of the name as it will be: any dot in it could come to begin an ending.
      if (o.agent === true && isAlone && ending === "" && given.includes("."))
        return { _tag: "kind" };
      if (o.agent === true && !isAlone && PACKAGE.test(topName(given, false, p.longest, 1)))
        return { _tag: "kind" };
      // The same name again isn't to give it the next number.
      const number = Number(/ \((\d+)\)(?=(?:\.[^.]*)?$)/u.exec(p.top)?.[1] ?? 1);
      for (const n of given === p.given ? [1, number] : [1])
        if (clashKey(topName(given, isAlone, p.longest, n)) === clashKey(p.top)) {
          // A name the drive refused since is forgotten.
          if (o.dry !== true && given !== p.given)
            yield* sql`UPDATE torrents_places SET given = ${given} WHERE torrent = ${id}`;
          return { _tag: "as_it_was" };
        }
      const base = yield* follow(p.folder);
      const src = clashKey(path.join(base, p.top));
      const others = yield* sql<{
        readonly folder: string;
        readonly top: string;
        readonly is: number; // whether anything of it is there, so its name is its own
      }>`
        SELECT folder, top, state <> 'named' AS "is" FROM torrents_places WHERE torrent <> ${id}
        UNION SELECT to_folder, to_top, 1 FROM torrents_places
          WHERE torrent <> ${id} AND to_folder IS NOT NULL`;
      // What has the name of one that has made nothing is no matter of its.
      for (const other of p.state === "named" && o.unread !== true ? [] : others) {
        const at = clashKey(path.join(yield* follow(other.folder), other.top));
        if ((at === src && other.is === 1) || at.startsWith(`${src}${path.sep}`))
          return { _tag: "shared" };
      }
      const top = yield* freeTop(base, { ...p, given });
      const room = pathLimit(platform) - used(path.join(base, top ?? p.top)) - 1;
      const long = (yield* filesOf(id)).find((f) => used(f.name) > room);
      if (top === undefined || long !== undefined || room < 0)
        return { _tag: "too_long", file: under(path.join(base, top ?? p.top), long?.name ?? "") };
      if (o.dry === true) return { _tag: "asked" };
      // Where a later move takes it, it is called so too.
      yield* putOnDrive(
        sql,
        sql`UPDATE torrents_places SET given = ${given}, to_folder = folder, to_top = ${top},
          by = 'rename' WHERE torrent = ${id}`,
      );
      return { _tag: "asked" };
    });
  const move: Places["move"] = (id, folder, copied, mayCopy) =>
    Effect.gen(function* (): Effect.fn.Return<Moved, unknown> {
      // One that a drive that left cut short is ended first, whichever way.
      if (yield* isRename(yield* placeOf(id))) yield* unmake(id);
      const begun = yield* placeOf(id);
      // Nothing of it is there, so only what it is to be called changes.
      if (begun.state === "named" && (yield* isRename(begun))) {
        yield* sql`UPDATE torrents_places SET top = to_top, to_folder = NULL, to_top = NULL,
          by = NULL WHERE torrent = ${id}`;
        return { _tag: "moved", copied: false };
      }
      // To where nothing may go any more, or the person no longer wants it, it goes no
      // further; one that is there whole leaves from there.
      if (
        begun.to_folder !== null &&
        (begun.to_folder !== folder || (yield* deps.barred(begun.to_folder))) &&
        !(yield* isRenamed(begun))
      )
        yield* takeBack(id, begun);
      else if (begun.to_folder !== null) {
        const done = yield* goOn(id, copied, mayCopy);
        if (done._tag !== "moved") return done;
      }
      yield* unmake(id);
      const p = yield* placeOf(id);
      const [from, base] = [yield* follow(p.folder), yield* follow(folder)];
      const rows = yield* filesOf(id);
      if (path.relative(from, base) === "" || (!rows.some(isMade) && p.state === "named")) {
        yield* sql`UPDATE torrents_places SET folder = ${folder} WHERE torrent = ${id}`;
        return { _tag: "moved", copied: false };
      }
      if (p.alone === 0) {
        const into = path.relative(path.join(from, p.top), base);
        if (
          into === "" ||
          (into !== ".." && !into.startsWith(`..${path.sep}`) && !path.isAbsolute(into))
        )
          return { _tag: "inside" };
      }
      // Back to where a move of its own left something, it takes its name there again.
      yield* Effect.ignore(
        Effect.flatMap(
          sql<{ readonly n: number }>`SELECT n FROM torrents_left
            WHERE torrent = ${id} AND folder = ${folder} ORDER BY n`,
          cleanThose,
        ),
      );
      const top = yield* freeTop(base, p);
      const room = pathLimit(platform) - used(path.join(base, top ?? p.top)) - 1;
      const long = rows.find((f) => used(f.name) > room);
      if (top === undefined || long !== undefined || room < 0)
        return { _tag: "too_long", file: under(path.join(base, top ?? p.top), long?.name ?? "") };
      yield* putOnDrive(
        sql,
        sql`UPDATE torrents_places SET to_folder = ${folder}, to_top = ${top}, by = 'rename'
          WHERE torrent = ${id}`,
      );
      return yield* goOn(id, copied, mayCopy);
    });

  const trash: Places["trash"] = (id, o = {}) =>
    Effect.gen(function* () {
      const now = yield* placeOf(id);
      if (now.to_folder !== null)
        if (yield* isRenamed(now)) yield* goOn(id);
        else yield* takeBack(id, now);
      const p = yield* placeOf(id);
      const top = path.join(yield* follow(p.folder), p.top);
      const rows = yield* filesOf(id);
      const leaves = p.alone === 1 ? [] : yield* deps.leaves(id);
      const goes = (file: string) =>
        o.forGood === true
          ? Effect.as(files.remove(file), true)
          : Effect.map(deps.trash(file), (did) => did === "trashed");
      const own: Array<FileRow> = [];
      for (const f of rows) {
        const file = under(top, f.name);
        // Named and made, and nothing written to it: an empty file is no loss.
        if (f.state === "making") yield* files.removeIfEmpty(file);
        if (f.state !== "ours" && !(f.state === "theirs" && o.theirs === true)) continue;
        const s = yield* look(file);
        if (s !== undefined && s.file && isOwn(f, s)) own.push(f);
      }
      if (p.alone === 1) {
        const [f] = own;
        return { kept: f === undefined || (yield* goes(top)) ? 0 : 1 };
      }
      // All there is in the folder is the torrent's: it goes whole, as one thing
      // in the trash.
      const known = new Set([...own.map((f) => f.name), ...leaves]);
      const isWhole = (dir: string): Effect.Effect<boolean, unknown> =>
        Effect.gen(function* () {
          for (const e of yield* files.entries(path.join(top, dir))) {
            const at = dir === "" ? e.name : `${dir}/${e.name}`;
            if (
              e.dir ? !(yield* isWhole(at)) : !known.has(at) && !systems.has(e.name.toLowerCase())
            )
              return false;
          }
          return true;
        });
      const there = yield* look(top);
      if (there === undefined || !there.dir) return { kept: 0 };
      if (own.length > 0 && p.state === "made" && (yield* isWhole("")) && (yield* goes(top)))
        return { kept: 0 };
      let kept = 0;
      for (const f of own) if (!(yield* goes(under(top, f.name)))) kept++;
      if (kept === 0) for (const leaf of leaves) yield* files.remove(path.join(top, leaf));
      yield* removeFolders(
        top,
        rows.map((f) => f.name),
      );
      return { kept };
    });

  return {
    name,
    list: (id) =>
      Effect.map(filesOf(id), (rows) =>
        rows.map((f) => ({
          n: f.n,
          name: f.name,
          size: f.size,
          priority: f.priority,
          link: f.link === 1,
          made: isMade(f),
          theirs: f.state === "theirs",
          whole: f.whole === 1,
        })),
      ),
    at: (id) =>
      Effect.flatMap(sql<PlaceRow>`SELECT * FROM torrents_places WHERE torrent = ${id}`, ([p]) =>
        p === undefined
          ? Effect.succeed(undefined)
          : Effect.map(follow(p.folder), (base) => path.join(base, p.top)),
      ),
    folderOf: (id) => Effect.map(placeOf(id), (p) => p.folder),
    tops: Effect.flatMap(
      sql<{ readonly folder: string; readonly top: string }>`
        SELECT folder, top FROM torrents_places WHERE state <> 'named' OR alone = 1
        UNION SELECT to_folder, to_top FROM torrents_places WHERE to_folder IS NOT NULL
        UNION SELECT folder, name FROM torrents_left WHERE seen IS NOT NULL`,
      (rows) =>
        Effect.gen(function* () {
          const now = new Map<string, string>();
          for (const { folder } of rows)
            if (!now.has(folder)) now.set(folder, yield* follow(folder));
          return rows.map((r) => path.join(now.get(r.folder)!, r.top));
        }),
    ),
    prefer: (id, of) =>
      put(
        id,
        of.map(([n, priority]) => ({ n, priority })),
      ),
    adopt,
    disown,
    watch,
    letGo,
    make,
    laid,
    distrust: (id) => Effect.asVoid(stale(id)),
    believed: (id) =>
      Effect.asVoid(sql`UPDATE torrents_places SET stale = 0 WHERE torrent = ${id}`),
    note,
    unfinished,
    snapshot,
    untouched,
    vouch,
    finish: (id) =>
      Effect.asVoid(sql`UPDATE torrents_files SET whole = 1
        WHERE torrent = ${id} AND state IN ('ours', 'theirs') AND priority <> 'off'`),
    standing,
    move,
    rename,
    moving: Effect.map(
      sql<{ readonly torrent: string; readonly to_folder: string }>`
        SELECT torrent, to_folder FROM torrents_places WHERE to_folder IS NOT NULL`,
      (rows) => new Map(rows.map((r) => [r.torrent, r.to_folder])),
    ),
    callOff: (id) =>
      Effect.gen(function* () {
        const p = yield* placeOf(id);
        if (p.to_folder === null) return;
        if (yield* isRenamed(p)) yield* goOn(id);
        else yield* takeBack(id, p);
      }),
    goOn,
    clean,
    trash,
    forget: (id) => Effect.asVoid(sql`DELETE FROM torrents_places WHERE torrent = ${id}`),
  };
};

const chunks = <A>(all: ReadonlyArray<A>): ReadonlyArray<ReadonlyArray<A>> =>
  Array.from({ length: Math.ceil(all.length / CHUNK) }, (_, i) =>
    all.slice(i * CHUNK, (i + 1) * CHUNK),
  );
