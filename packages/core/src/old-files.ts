// Files old Arroxy downloaded that no record names.  Its list held only what
// the person hadn't cleared, and it told what else they had by a file's name,
// `Title [id].mp4`.  So each folder it downloaded to is looked in once, two
// folders deep, by names alone, and nothing there is ever changed.
//
// A name says an item's id but not its site, so it counts only once a list's
// entry has that id, whatever the import's question was answered: the file,
// if it is there then and not empty, is recorded as an earlier download's
// result with no task (Library's `recordEarlier`) and its name forgotten
// here.  From there every rule about results holds for it, so it stays had
// while its drive is away, and one the person removes doesn't come back.  An
// item with a result, a clip aside, or one being made is left as it is.  A
// file gone from its drive is forgotten, and one whose drive is away waits
// for a later list.
//
// What a name can't tell is accepted: a video saved without its sound counts
// as the whole video, and so does a sound saved alone as `.webm`; an id two
// sites share counts as whichever is listed first.
// Text that is hardly an id is never taken for one (`hardlyAnId`).
//
// A list waits for all of this two seconds in all, however often it is
// listed, and goes on without it: what is found later still marks the rows a
// question shows and turns away the downloads not begun.  A folder that isn't
// there, may not be read or whose drive is away or silent is looked in again
// at a list after the next start or change of drives; a folder inside it that
// may not be read is passed over.

import * as path from "node:path";
import { Clock, Deferred, Effect, Option, Semaphore } from "effect";
import type { SqlClient } from "effect/sql";
import { isOffline } from "./files.ts";
import type { Host } from "./host.ts";
import { itemKeyOf } from "./hub.ts";
import { randomId } from "./ids.ts";
import { type ItemKey, type Library, passedOver } from "./library.ts";
import { inside, readOldArroxy } from "./old-arroxy.ts";
import { now } from "./time.ts";

/** A listed row, as much of it as records its file. */
export interface OldFileRow {
  readonly leadsTo: ItemKey;
  readonly isList: boolean;
  readonly link: string;
  readonly title?: string;
  readonly englishTitle?: string; // as the engine's `Entry`
}

export interface OldFiles {
  /** Starts the look in the folders still to be looked in, where one is due, and answers at once. */
  readonly look: Effect.Effect<void>;
  /**
   * Records the files of `rows`, just listed in `list`, starting the look
   * first where it is due. Answers once they are recorded or the list has
   * waited its two seconds; the rest is then recorded behind it. Never fails.
   */
  readonly bring: (list: ItemKey, rows: ReadonlyArray<OldFileRow>) => Effect.Effect<void>;
}

// How long one list waits in all, in ms: about what a person takes for a
// site's own pace.
const PATIENCE = 2_000;
// How deep under each folder: a playlist's own folder, or an uploader's with
// the playlist's in it, as old Arroxy's names could ask for.
const DEPTH = 2;
// How many files, or folders, are looked at at once.  Two, since a share that
// hangs holds one of libuv's four threads for each.
const LOOKS = 2;
// How long the look waits for one listing, in ms, before it leaves the folder
// for later: a huge folder's on a share takes long, and so may a person whom
// macOS asks whether Arroxy may see the folder.
const LISTING = 5 * 60_000;
// How many names are written, and how many items recorded, in one transaction,
// which holds the core's thread and every other write.
const NAMES = 1_000;
const BATCH = 50;
// The largest file of old playlists read: a playlist of thousands is under 1 MB there.
const MAX_BYTES = 32 * 1024 * 1024;

// Old Arroxy's files by extension: what it took for a playlist's media.
const kinds: { readonly [extension: string]: "video" | "audio" } = {
  ".mp4": "video",
  ".mkv": "video",
  ".webm": "video",
  ".mov": "video",
  ".avi": "video",
  ".m4v": "video",
  ".mp3": "audio",
  ".flac": "audio",
  ".m4a": "audio",
  ".opus": "audio",
  ".wav": "audio",
  ".ogg": "audio",
};
const kindOf = (file: string) => kinds[path.extname(file).toLowerCase()];

// Whether text in brackets is more likely a person's or a site's note than an
// id.  Some sites take a file's or a page's name for the id, so `1080p`,
// `trailer` or `20190614` may be the id of a video the person never had, and
// a second download costs less than a video never downloaded.  So it is no id
// when shorter than 5 characters, not plain ASCII without spaces, one word in
// one case or capitalized, with up to two digits after it (`Official`,
// `HDR10`, `part-2`), a number under 7 digits (years, places, and ids so low
// that many sites have them), a date, or a size or rate (`1920x1080`,
// `320kbps`).
// What it keeps, by the big sites' ids: YouTube's and Instagram's 11 mixed
// characters, the numbers of TikTok, X, Facebook, Vimeo and SoundCloud, 7 to
// 19 digits long but for their first years', and the shorter mixes of letters
// and digits of Dailymotion, Twitch, Bilibili, Reddit and Rumble.
const hardlyAnId = (text: string) =>
  text.length < 5 ||
  !/^[!-~]+$/.test(text) ||
  /^(?:[A-Z]?[a-z]+|[A-Z]+)[-_.]?\d{0,2}$/.test(text) ||
  /^\d{1,6}$/.test(text) ||
  /^(?:19|20)\d\d([-_.]?)(?:0[1-9]|1[0-2])\1(?:0[1-9]|[12]\d|3[01])$/.test(text) ||
  /^\d+x\d+$/i.test(text) ||
  /^\d+(?:[pi]\d*|k|fps|[km]bps|k?hz|bits?)$/i.test(text);

// The id a file's name ends with, before its extension.  A dot file is a
// drive's own beside the real one (macOS's `._` on exFAT), and a clip's name
// ends with its times instead.
const idIn = (name: string): string | undefined => {
  if (name.startsWith(".") || kindOf(name) === undefined) return undefined;
  const id = /\[([^[\]]+)\]\.[^.]+$/.exec(name)?.[1];
  return id === undefined || hardlyAnId(id) ? undefined : id;
};

const obj = (v: unknown): { readonly [k: string]: unknown } =>
  v !== null && typeof v === "object" ? (v as { readonly [k: string]: unknown }) : {};

export const makeOldFiles = (o: {
  readonly sql: SqlClient.SqlClient;
  readonly host: Pick<
    Host,
    "files" | "folderAt" | "homes" | "mountOf" | "mountsSeen" | "volumeNamed"
  >;
  readonly library: Pick<Library, "recordEarlier" | "without">;
  /** Old Arroxy's folder and the folders the import kept (Host's `upgradedFrom`); none looks nowhere. */
  readonly from: Effect.Effect<
    { readonly old?: string; readonly folders: ReadonlyArray<string> } | undefined
  >;
  /** The library type a link's site gives it. */
  readonly typeOf: (link: string) => string | undefined;
  readonly platform: NodeJS.Platform;
}) =>
  Effect.gen(function* () {
    const { sql, host, library } = o;
    // The core's own: a pause of the list that asked ends neither.
    const scope = yield* Effect.scope;
    const behind = (work: Effect.Effect<void, unknown>) =>
      Effect.gen(function* () {
        const done = Deferred.makeUnsafe<void>();
        yield* Effect.forkIn(
          Effect.ensuring(
            Effect.ignoreCause(work, { log: true }),
            Deferred.succeed(done, undefined),
          ),
          scope,
        );
        return Deferred.await(done);
      });

    // ---- Matching names to listed rows, from both sides: as rows are listed,
    // and as a folder's names are in, over the rows listed meanwhile.

    const match = (rows: ReadonlyArray<OldFileRow>) =>
      Effect.gen(function* () {
        const items = rows.filter((r) => !r.isList);
        if (items.length === 0) return;
        const named = yield* sql<{ path: string; id: string }>`SELECT path, id FROM old_files
          WHERE id IN (SELECT value FROM json_each(${JSON.stringify(items.map((r) => r.leadsTo.id))}))
          ORDER BY path`;
        if (named.length === 0) return;
        const byId = Map.groupBy(named, (n) => n.id);
        const asked = items.filter((r) => byId.has(r.leadsTo.id));
        const without = (of: ReadonlyArray<OldFileRow>) =>
          Effect.map(library.without(of.map((r) => r.leadsTo)), (is) => new Set(is.map(itemKeyOf)));
        const free = yield* without(asked);
        const takes = new Map<string, OldFileRow>();
        for (const r of asked)
          if (free.has(itemKeyOf(r.leadsTo)) && !takes.has(r.leadsTo.id))
            takes.set(r.leadsTo.id, r);
        const taking = [...takes.values()];
        for (let i = 0; i < taking.length; i += BATCH) {
          const batch = taking.slice(i, i + BATCH);
          // The item's record holds no title a person's language gave the list.
          const titleOf = (row: OldFileRow) => row.englishTitle ?? row.title;
          const looked = yield* Effect.forEach(
            batch.flatMap((row) => byId.get(row.leadsTo.id)!.map((n) => ({ row, file: n.path }))),
            ({ row, file }) =>
              Effect.map(
                library.recordEarlier({
                  id: randomId("r"),
                  item: row.leadsTo,
                  link: row.link,
                  ...(titleOf(row) === undefined ? {} : { title: titleOf(row) }),
                  kind: kindOf(file) ?? "video",
                  partCopy: false,
                  libraryType: o.typeOf(row.link) ?? "general",
                  files: [{ output: "media", path: file }],
                }),
                (earlier) => ({ row, file, ...earlier }),
              ),
            { concurrency: LOOKS },
          );
          const seen = looked.filter((l) => l.found !== "unseen");
          if (seen.length > 0)
            yield* sql.withTransaction(
              Effect.gen(function* () {
                // One may have been downloaded while its file was looked at.
                const still = yield* without(batch);
                const done: Array<string> = [];
                for (const l of seen) {
                  if (l.found === "there") {
                    if (!still.has(itemKeyOf(l.row.leadsTo))) continue;
                    yield* l.write;
                  }
                  done.push(l.file);
                }
                yield* sql`DELETE FROM old_files
                  WHERE path IN (SELECT value FROM json_each(${JSON.stringify(done)}))`;
              }),
            );
          yield* Effect.yieldNow;
        }
      });

    // ---- The look.

    // The folders old Arroxy keeps each playlist's files in: its file of them
    // names the exact one, and clearing its list took none out.
    const playlistFolders = (place: string) =>
      host.files.read(path.join(place, "playlist-manifests.json"), MAX_BYTES + 1).pipe(
        Effect.map((b): ReadonlyArray<string> => {
          if (b === undefined || b.length > MAX_BYTES) return [];
          try {
            return Object.values(obj(obj(JSON.parse(b.toString("utf8")))["byGroup"])).flatMap(
              (m) => {
                const folder = obj(m)["outputDir"];
                return typeof folder === "string" ? [folder] : [];
              },
            );
          } catch {
            return [];
          }
        }),
        Effect.orElseSucceed((): ReadonlyArray<string> => []),
      );
    // Those, and its download folder and each profile's as its settings are
    // now, else as they were when they came over, else the system's.
    const foldersOf = (place: string, kept: ReadonlyArray<string>) =>
      Effect.gen(function* () {
        const settings = yield* readOldArroxy({
          place,
          platform: o.platform,
          homes: host.homes,
          files: host.files,
          taken: [],
        });
        const set = settings.failed === undefined ? settings.folders : kept;
        const all = [
          ...(set.length > 0 ? set : [(yield* host.homes).downloads]),
          ...(yield* playlistFolders(place)),
        ];
        return [
          ...new Set(all.filter((f) => path.isAbsolute(f)).map((f) => path.resolve(f))),
        ].filter((f) => !inside(f, place, o.platform));
      });

    // The rows listed while a look goes on, by item.
    const listed = new Map<string, OldFileRow>();
    const looking = Semaphore.makeUnsafe(LOOKS);
    // The files named with an id in `top` and `depth` folders below;
    // undefined where it can't all be read now.
    const namesIn = (top: string, depth: number, place: string, home: string) =>
      Effect.gen(function* () {
        const out: Array<{ readonly path: string; readonly id: string }> = [];
        const dirs = [{ dir: top, depth }];
        for (let d = dirs.pop(); d !== undefined; d = dirs.pop()) {
          yield* Effect.yieldNow;
          // Host's own limit is set past the look's, so it never passes: its
          // drive would count as offline for every download, and an open
          // question of macOS's would do that to the system's.
          const names = yield* host.files
            .entries(d.dir, 2 * LISTING)
            .pipe(Effect.result, Effect.timeoutOption(LISTING), looking.withPermits(1));
          if (Option.isNone(names)) return undefined;
          if (names.value._tag === "Failure") {
            if (d.dir === top || isOffline(names.value.failure)) return undefined;
            continue;
          }
          for (const e of names.value.success) {
            const at = path.join(d.dir, e.name);
            if (e.dir) {
              if (d.depth > 0 && !passedOver(d.dir, e.name, home) && !inside(at, place, o.platform))
                dirs.push({ dir: at, depth: d.depth - 1 });
              continue;
            }
            const id = e.file ? idIn(e.name) : undefined;
            if (id !== undefined) out.push({ path: at, id });
          }
        }
        return out;
      });
    const drives = new Map<string, Semaphore.Semaphore>();
    const driveOf = (key: string) => {
      let one = drives.get(key);
      if (one === undefined) drives.set(key, (one = Semaphore.makeUnsafe(1)));
      return one;
    };
    // Marked last, so a look cut short is made again.
    const lookIn = (folder: string, place: string, home: string) =>
      Effect.gen(function* () {
        // By name: a drive never seen here is no empty folder on the system's.
        const v = yield* looking.withPermits(1)(host.volumeNamed(folder));
        yield* driveOf(v.key).withPermits(1)(
          Effect.gen(function* () {
            if ((yield* host.mountOf(v.key)) === undefined) return;
            if ((yield* host.files.stat(folder))?.dir !== true) return;
            // A home folder, one above it and a drive's root hold far more
            // than downloads, so only their own files count.
            const alone = v.within === "" || inside(home, folder, o.platform);
            const names = yield* namesIn(folder, alone ? 0 : DEPTH, place, home);
            if (names === undefined) return;
            for (let i = 0; i < names.length; i += NAMES) {
              yield* sql`INSERT OR IGNORE INTO old_files (path, id)
                SELECT value ->> 'path', value ->> 'id'
                FROM json_each(${JSON.stringify(names.slice(i, i + NAMES))})`;
              yield* Effect.yieldNow;
            }
            if (names.length > 0) yield* match([...listed.values()]);
            yield* sql`UPDATE old_files_folders SET looked = ${yield* now} WHERE folder = ${folder}`;
          }),
        );
      });
    const stillToLook = sql<{ folder: string }>`
      SELECT folder FROM old_files_folders WHERE looked IS NULL ORDER BY rowid`;

    // The look going on, if one is; and how many changes of drives Host had
    // seen as the last began, none before the first, kept while a folder is
    // still to be looked in.
    let going: Effect.Effect<void> | undefined;
    let begun: { readonly drives: number; readonly left: boolean } | undefined;
    const lookAll = Effect.gen(function* () {
      const from = yield* o.from;
      const place = from?.old;
      if (place === undefined) return;
      const home = yield* host.folderAt("~");
      yield* sql`INSERT OR IGNORE INTO old_files_folders (folder)
        SELECT value FROM json_each(${JSON.stringify(yield* foldersOf(place, from!.folders))})`;
      yield* Effect.forEach(
        yield* stillToLook,
        ({ folder }) => Effect.ignoreCause(lookIn(folder, place, home), { log: true }),
        { concurrency: "unbounded", discard: true },
      );
    });
    const look = Effect.suspend(() => {
      const drivesNow = host.mountsSeen();
      if (going !== undefined || (begun !== undefined && !begun.left)) return Effect.void;
      if (begun?.drives === drivesNow) return Effect.void;
      begun = { drives: drivesNow, left: true };
      const ended = Deferred.makeUnsafe<void>();
      going = Deferred.await(ended);
      return Effect.asVoid(
        behind(
          Effect.ensuring(
            Effect.gen(function* () {
              yield* lookAll;
              begun = { drives: drivesNow, left: (yield* stillToLook).length > 0 };
            }),
            Effect.suspend(() => {
              going = undefined;
              listed.clear();
              return Deferred.succeed(ended, undefined);
            }),
          ),
        ),
      );
    });

    // How long each list has waited, in ms.
    const waited = new Map<string, number>();
    const patiently = (list: ItemKey, work: Effect.Effect<void>) =>
      Effect.gen(function* () {
        const key = itemKeyOf(list);
        const before = waited.get(key) ?? 0;
        if (before >= PATIENCE) return;
        const at = yield* Clock.currentTimeMillis;
        yield* Effect.timeoutOption(work, PATIENCE - before);
        waited.set(key, before + (yield* Clock.currentTimeMillis) - at);
      });

    return {
      look,
      bring: (list, rows) =>
        Effect.gen(function* () {
          if ((yield* o.from)?.old === undefined) return;
          yield* look;
          if (going !== undefined) for (const r of rows) listed.set(itemKeyOf(r.leadsTo), r);
          const looked = going ?? Effect.void;
          const matched = yield* behind(match(rows));
          yield* patiently(list, Effect.andThen(looked, matched));
        }),
    } satisfies OldFiles;
  });
