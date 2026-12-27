// The folders a person added to the Library, and the video and music files
// found in them.  Arroxy looks in a folder only when asked: as it is added,
// at Sync, and to finish such a sync a restart cut short.  It never writes,
// moves, renames or deletes anything there.
//
// A found file is a record of its own, no result: whatever Arroxy does to
// its own files by itself (checks, searches, a list's trash) never reaches it.

import * as path from "node:path";
import { Cause, Effect, Fiber, Scope, Semaphore } from "effect";
import type { SqlClient } from "effect/sql";
import { isOffline } from "./files.ts";
import type { FileStat } from "./files.ts";
import type { Host } from "./host.ts";
import { randomId } from "./ids.ts";
import { type Beside, holdsSubtitles, isSubtitle, pairSubtitles } from "./beside.ts";
import { clashKey } from "./names.ts";
import { type ItemKey, inoOf, type Library, OWN_SITE, passedOver } from "./library.ts";
import { inside } from "./old-arroxy.ts";
import type { Recognized } from "./sites.ts";
import { now } from "./time.ts";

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

const VIDEO = "mp4 m4v mkv webm mov avi wmv flv mpg mpeg ts m2ts mts 3gp ogv";
const AUDIO = "mp3 m4a aac flac opus ogg oga wav aif aiff wma alac ape mka";
const kinds = new Map<string, "video" | "audio">([
  ...VIDEO.split(" ").map((e) => [`.${e}`, "video"] as const),
  ...AUDIO.split(" ").map((e) => [`.${e}`, "audio"] as const),
]);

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
  readonly notFound: number;
  readonly unreadable: number;
  readonly trouble: Trouble | undefined;
}
/** What reading a file found; `later`: nothing can read it yet, as before FFmpeg is set up. */
export type Read =
  | {
      readonly _tag: "read";
      /** Its ending may say otherwise, as a WebM with no picture does. */
      readonly kind: "video" | "audio";
      readonly holds: object;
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
  readonly beside: string;
}
interface FoundRow {
  readonly id: string;
  readonly path: string;
  readonly size: number;
  readonly mtime: number;
  readonly beside: string;
  readonly not_found: number | null;
  readonly item_site: string | null;
  readonly item_id: string | null;
}
// The thing a found file is of, none while it wasn't read.
type Thing = ItemKey | { readonly site: null; readonly id: null };
const isThing = (t: Thing): t is ItemKey => t.site !== null;

const devOf = (id: string) => id.slice(0, id.indexOf(":"));
/** A file ID's steady part; none where the drive gives none, which every file there would share. */
const steadyOf = (id: string) => {
  const ino = inoOf(id);
  return ino === "0" ? null : ino;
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
  readonly host: Pick<Host, "files" | "folderAt" | "volumeOf" | "at">;
  readonly platform: NodeJS.Platform;
  /** Reads one file, which only a sync asks for. */
  readonly read: (file: ToRead) => Effect.Effect<Read>;
  readonly library: Pick<Library, "foundOf" | "foundMoved">;
  /** Tells clients that the folder's record changed, once for each step. */
  readonly told: (folder: string) => Effect.Effect<void>;
}) =>
  Effect.gen(function* () {
    const { sql, host } = o;
    const scope = yield* Scope.Scope;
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

    // Records `batch`, files the sync `f.sync` saw, and answers what of it was new or changed.
    const record = (f: FolderRow, top: string, batch: ReadonlyArray<Seen>, counts: Counts) =>
      Effect.gen(function* () {
        const at = yield* now;
        const within = JSON.stringify(batch.map((s) => path.join(f.path, s.path)));
        const paths = JSON.stringify(batch.map((s) => s.path));
        const had = new Map(
          (yield* sql<FoundRow>`SELECT id, path, size, mtime, beside, not_found,
              item_site, item_id
            FROM library_found WHERE folder = ${f.id}
              AND path IN (SELECT value FROM json_each(${paths}))`).map((r) => [r.path, r]),
        );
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
        // One at a new path may be one renamed: the same file, whose old
        // path is empty, since two names of one file share its ID, or is the
        // new one but for its case, which a case-blind drive answers for.
        const renamed = new Map<string, FoundRow>();
        const taken = new Set<string>();
        for (const s of batch) {
          const steady = steadyOf(s.stat.id);
          if (had.has(s.path) || steady === null || own.has(path.join(f.path, s.path))) continue;
          const same = yield* sql<FoundRow>`SELECT id, path, size, mtime, beside, not_found,
              item_site, item_id
            FROM library_found WHERE folder = ${f.id} AND file_id = ${steady}
              AND size = ${s.stat.size} AND mtime = ${s.stat.mtime}`;
          for (const r of same) {
            if (taken.has(r.id)) continue;
            const there = yield* looked(path.join(top, r.path));
            if (there._tag === "Failure") continue;
            if (there.success !== undefined && clashKey(r.path) !== clashKey(s.path)) continue;
            renamed.set(s.path, r);
            taken.add(r.id);
            break;
          }
        }
        const next = { ...counts };
        const left: Array<string> = [];
        const seen: Array<string> = [];
        const moved: Array<ItemKey> = [];
        const writes: Array<Effect.Effect<unknown, unknown>> = [];
        for (const s of batch) {
          const r = had.get(s.path) ?? renamed.get(s.path);
          if (own.has(path.join(f.path, s.path))) {
            if (r !== undefined) left.push(r.id);
            continue;
          }
          const { size, mtime } = s.stat;
          next.seen++;
          if (r === undefined) {
            next.new++;
            writes.push(sql`INSERT INTO library_found
              (id, folder, path, size, mtime, file_id, kind, beside, since, seen_in)
              VALUES (${randomId("f")}, ${f.id}, ${s.path}, ${size}, ${mtime},
                ${steadyOf(s.stat.id)}, ${s.kind}, ${s.beside}, ${at}, ${f.sync})`);
            continue;
          }
          const same = r.size === size && r.mtime === mtime;
          if (same && r.beside === s.beside && r.path === s.path && r.not_found === null) {
            seen.push(r.id);
            continue;
          }
          if (!(same && r.beside === s.beside)) next.changed++;
          if (r.item_id !== null) moved.push({ site: r.item_site!, id: r.item_id });
          writes.push(sql`UPDATE library_found SET path = ${s.path}, size = ${size},
              mtime = ${mtime}, file_id = ${steadyOf(s.stat.id)},
              kind = CASE WHEN ${same ? 1 : 0} = 1 THEN kind ELSE ${s.kind} END,
              beside = ${s.beside}, seen_in = ${f.sync}, not_found = NULL,
              inspect = CASE WHEN ${same ? 1 : 0} = 1 THEN inspect ELSE 'due' END,
              text = CASE WHEN ${same && r.beside === s.beside ? 1 : 0} = 1 THEN text ELSE 'due' END
            WHERE id = ${r.id}`);
        }
        yield* sql.withTransaction(
          Effect.gen(function* () {
            yield* sql`UPDATE library_found SET seen_in = ${f.sync}
              WHERE id IN (SELECT value FROM json_each(${JSON.stringify(seen)}))`;
            yield* Effect.forEach(writes, (w) => w, { discard: true });
            yield* drop(left);
            if (moved.length > 0) yield* o.library.foundMoved(moved);
            yield* sql`UPDATE library_folders SET counts = ${JSON.stringify(next)}
              WHERE id = ${f.id}`;
          }),
        );
        yield* o.told(f.id);
        return next;
      });
    // Forgets these found files, and their things what they held of them.
    const drop = (ids: ReadonlyArray<string>) =>
      Effect.gen(function* () {
        if (ids.length === 0) return;
        const items = yield* sql<Thing>`
          DELETE FROM library_found WHERE id IN (SELECT value FROM json_each(${JSON.stringify(ids)}))
          RETURNING item_site AS site, item_id AS id`;
        yield* o.library.foundMoved(items.filter(isThing));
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
        const dev = devOf(root.id);
        const unread: Array<string> = [];
        const drives: Array<string> = [];
        const from = (at: string) => path.relative(top, at);
        let counts: Counts = { ...NONE, ...parsed<Partial<Counts>>(f.counts, {}) };
        let batch: Array<Seen> = [];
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
          const media: Array<string> = [];
          const subtitles: Array<string> = [];
          for (const e of names) {
            const at = path.join(dir, e.name);
            if (e.dir) {
              if (passedOver(dir, e.name, home)) continue;
              const st = yield* orUnread(at, yield* looked(at));
              if (st === undefined) continue;
              if (devOf(st.id) !== dev) {
                drives.push(from(at));
                continue;
              }
              dirs.push(at);
              if (holdsSubtitles(e.name))
                for (const s of (yield* orUnread(at, yield* listing(at))) ?? [])
                  if (s.file && !s.name.startsWith(".") && isSubtitle(s.name))
                    subtitles.push(path.join(e.name, s.name));
            } else if (e.file && !e.name.startsWith(".")) {
              if (kinds.has(path.extname(e.name).toLowerCase())) media.push(e.name);
              else if (isSubtitle(e.name)) subtitles.push(e.name);
            }
          }
          const pairs = pairSubtitles(
            media.filter((m) => kinds.get(path.extname(m).toLowerCase()) === "video"),
            subtitles,
          );
          const lookAt = (name: string) =>
            Effect.gen(function* () {
              const at = path.join(dir, name);
              const stat = yield* orUnread(at, yield* looked(at));
              // No path names one whose name isn't text; any other just went.
              if (stat === undefined && name.includes("\uFFFD")) unread.push(from(at));
              if (stat?.file !== true) return undefined;
              const beside: Array<object> = [];
              for (const b of pairs.get(name) ?? ([] as ReadonlyArray<Beside>)) {
                const s = yield* orUnread(
                  path.join(dir, b.file),
                  yield* looked(path.join(dir, b.file)),
                );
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
                beside: JSON.stringify(beside),
              } satisfies Seen;
            });
          for (let i = 0; i < media.length; i += BATCH) {
            const some = yield* Effect.forEach(media.slice(i, i + BATCH), lookAt, {
              concurrency: LOOKS,
            });
            batch.push(...some.filter((s) => s !== undefined));
            if (batch.length < BATCH) continue;
            counts = yield* record(f, top, batch, counts);
            batch = [];
          }
        }
        if (batch.length > 0) counts = yield* record(f, top, batch, counts);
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
        return trouble;
      });

    // Reads the files a sync found new or changed, until none is left or
    // nothing can read them yet; answers whether it got to the end.
    const readAll = (f: FolderRow, top: string) =>
      Effect.gen(function* () {
        for (;;) {
          const due = yield* sql<{
            readonly id: string;
            readonly path: string;
            readonly kind: ToRead["kind"];
          }>`SELECT id, path, kind FROM library_found WHERE folder = ${f.id}
            AND inspect = 'due' AND not_found IS NULL LIMIT ${8 * READS}`;
          if (due.length === 0) return true;
          const read = yield* Effect.forEach(
            due,
            (d) =>
              Effect.gen(function* () {
                const file = path.join(top, d.path);
                const r = yield* o.read({ id: d.id, kind: d.kind, file });
                // Nothing reads one whose drive left, nor one that went.
                const st = r._tag === "unreadable" ? yield* looked(file) : undefined;
                if (st?._tag === "Failure" && isOffline(st.failure))
                  return yield* Effect.fail(st.failure);
                const went = st?._tag === "Success" && st.success === undefined;
                const name = path.basename(d.path, path.extname(d.path));
                return { id: d.id, name, r, went };
              }),
            { concurrency: READS },
          );
          const told = read.filter(({ r }) => r._tag !== "later");
          yield* sql.withTransaction(
            Effect.gen(function* () {
              const items = new Map<string, ItemKey>();
              for (const { id, name, r, went } of told) {
                if (went) {
                  yield* sql`UPDATE library_found SET not_found = ${yield* now} WHERE id = ${id}`;
                  continue;
                }
                const [was] = yield* sql<{ readonly site: string | null; readonly id: string }>`
                  SELECT item_site AS site, item_id AS id FROM library_found WHERE id = ${id}`;
                const said = r._tag === "read" ? r : undefined;
                // Also one that can't be read is a thing by itself, by its name.
                const item: ItemKey = said?.item ?? { site: OWN_SITE, id };
                yield* o.library.foundOf(item, said?.item?.link ?? "", {
                  title: name,
                  ...said?.catalog,
                });
                yield* sql`UPDATE library_found SET item_site = ${item.site}, item_id = ${item.id},
                    kind = coalesce(${said?.kind ?? null}, kind), holds = ${r._tag === "read" ? JSON.stringify(r.holds) : null},
                    inspect = ${r._tag === "read" ? "done" : "failed"} WHERE id = ${id}`;
                for (const i of [was, item])
                  if (i !== undefined && i.site !== null)
                    items.set(JSON.stringify([i.site, i.id]), { site: i.site, id: i.id });
              }
              yield* o.library.foundMoved([...items.values()]);
            }),
          );
          yield* o.told(f.id);
          if (told.length < read.length) return false;
        }
      });

    // One folder's sync, to its end; what stops it leaves it to go on later.
    const run = (id: string) =>
      Effect.gen(function* () {
        const f = yield* rowOf(id);
        if (f === undefined || f.state !== "syncing") return;
        const at = yield* host.at(f.volume, f.path, yield* now);
        const ended = (trouble: Trouble | undefined) =>
          sql`UPDATE library_folders SET state = 'idle',
            trouble = ${trouble === undefined ? null : JSON.stringify(trouble)} WHERE id = ${id}`;
        const whole = Effect.gen(function* () {
          if (at._tag === "offline") return yield* ended({ code: "drive_away" });
          if (f.walked !== f.sync) {
            const trouble = yield* walk(id, at.path);
            yield* sql`UPDATE library_folders
              SET trouble = ${trouble === undefined ? null : JSON.stringify(trouble)}
              WHERE id = ${id}`;
            if (trouble !== undefined && trouble.code !== "parts_unseen")
              return yield* ended(trouble);
          }
          if (yield* readAll(f, at.path))
            yield* sql`UPDATE library_folders SET state = 'idle' WHERE id = ${id}`;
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
      }).pipe(
        Effect.catchCause((c) =>
          Cause.hasInterruptsOnly(c)
            ? Effect.failCause(c)
            : Effect.logError("A sync of a person's folder couldn't be ended", c),
        ),
        Effect.ensuring(Effect.sync(() => void going.delete(id))),
        Effect.andThen(o.told(id)),
      ) as Effect.Effect<void>;
    const start = (id: string, work = run(id)) =>
      Effect.gen(function* () {
        if (going.has(id)) return;
        going.set(id, yield* Effect.forkIn(work, scope));
      });
    const halt = (id: string) =>
      Effect.suspend(() => {
        const fiber = going.get(id);
        going.delete(id);
        return fiber === undefined ? Effect.void : Effect.asVoid(Fiber.interrupt(fiber));
      });

    // Takes a folder's records out step by step, and the folder last.
    const leave = (id: string) =>
      Effect.gen(function* () {
        for (;;) {
          const some = yield* sql<{ readonly id: string }>`
            SELECT id FROM library_found WHERE folder = ${id} LIMIT ${BATCH}`;
          if (some.length === 0) break;
          yield* sql.withTransaction(drop(some.map((s) => s.id)));
          yield* o.told(id);
          yield* Effect.yieldNow;
        }
        yield* sql`DELETE FROM library_folders WHERE id = ${id}`;
        yield* o.told(id);
      }).pipe(
        Effect.ignoreCause({ log: true }),
        Effect.ensuring(Effect.sync(() => void going.delete(id))),
      );

    const viewOf = (f: FolderRow) =>
      Effect.gen(function* () {
        const at = yield* host.at(f.volume, f.path, yield* now, false);
        const [n] = yield* sql<{
          readonly files: number;
          readonly toRead: number;
          readonly notFound: number;
          readonly unreadable: number;
        }>`SELECT count(*) AS files,
            count(*) FILTER (WHERE inspect = 'due' AND not_found IS NULL) AS toRead,
            count(*) FILTER (WHERE not_found IS NOT NULL) AS notFound,
            count(*) FILTER (WHERE inspect = 'failed' AND not_found IS NULL) AS unreadable
          FROM library_found WHERE folder = ${f.id}`;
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
        } satisfies Folder;
      });

    return {
      /**
       * Adds the folder at `dir`, whole or from `~`, and starts its first
       * sync, or says why not; `dry` adds none.  It may wait as long as the
       * person takes to answer whether Arroxy may see the folder.
       */
      add: (dir: string, dry = false) =>
        Effect.gen(function* () {
          const given = yield* host.folderAt(dir);
          if (!path.isAbsolute(given)) return { _tag: "unreadable" } as const;
          const real = yield* Effect.result(host.files.realpath(given));
          if (real._tag === "Failure") return { _tag: "unreadable" } as const;
          const listed = yield* listing(real.success);
          const st = yield* looked(real.success);
          if (listed._tag === "Failure" || st._tag === "Failure" || st.success?.dir !== true)
            return { _tag: "unreadable" } as const;
          const v = yield* host.volumeOf(real.success);
          // One just taken out may be added again once its records are gone.
          for (const f of yield* sql<FolderRow>`SELECT * FROM library_folders WHERE leaving = 1`) {
            const leaves = going.get(f.id);
            if (leaves !== undefined) yield* Fiber.await(leaves);
          }
          return yield* presses.withPermits(1)(
            Effect.gen(function* () {
              const top = path.resolve(path.sep, v.within);
              for (const f of yield* sql<FolderRow>`
              SELECT * FROM library_folders WHERE volume = ${v.key}`) {
                const other = path.resolve(path.sep, f.path);
                const within = inside(top, other, o.platform);
                const holds = inside(other, top, o.platform);
                if (within && holds) return { _tag: "listed", folder: f.id } as const;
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
       * Looks through the folder, nothing while a sync goes on.  After one
       * the person stopped it goes through the whole of it again, but counts
       * what that one found with its own, and reads what it left.
       */
      sync: (id: string) =>
        presses.withPermits(1)(
          Effect.gen(function* () {
            const f = yield* rowOf(id);
            if (f === undefined || f.leaving === 1) return false;
            if (f.state !== "syncing") {
              yield* sql`UPDATE library_folders SET sync = sync + 1,
                  counts = CASE state WHEN 'stopped' THEN counts ELSE '{}' END, state = 'syncing'
                WHERE id = ${id}`;
              yield* o.told(id);
            }
            yield* start(id);
            return true;
          }),
        ),
      /** Stops the folder's sync; what it found stays, and the next Sync goes on from there. */
      stop: (id: string) =>
        presses.withPermits(1)(
          Effect.gen(function* () {
            yield* halt(id);
            yield* sql`UPDATE library_folders SET state = 'stopped'
              WHERE id = ${id} AND state = 'syncing'`;
            yield* o.told(id);
          }),
        ),
      /** Reads again the folder's files that couldn't be read; nothing while a sync goes on. */
      readAgain: (id: string) =>
        presses.withPermits(1)(
          Effect.gen(function* () {
            const f = yield* rowOf(id);
            if (f === undefined || f.leaving === 1 || f.state === "syncing") return;
            yield* sql.withTransaction(
              Effect.andThen(
                sql`UPDATE library_found SET inspect = 'due'
                  WHERE folder = ${id} AND inspect = 'failed' AND not_found IS NULL`,
                sql`UPDATE library_folders SET state = 'syncing' WHERE id = ${id}`,
              ),
            );
            yield* o.told(id);
            yield* start(id);
          }),
        ),
      /** Where one of the folder's files lies, or was last; none for one it doesn't hold. */
      fileAt: (id: string, file: string) =>
        Effect.gen(function* () {
          const [f] = yield* sql<{ readonly volume: string; readonly path: string }>`
            SELECT volume, path FROM library_found_files WHERE folder = ${id} AND id = ${file}`;
          if (f === undefined) return undefined;
          const at = yield* host.at(f.volume, path.normalize(f.path), yield* now);
          return { path: at.path, driveAway: at._tag === "offline" };
        }),
      /** Forgets the folder's files that weren't there when last looked for. */
      forgetNotFound: (id: string) =>
        Effect.gen(function* () {
          for (;;) {
            const some = yield* sql<{ readonly id: string }>`SELECT id FROM library_found
              WHERE folder = ${id} AND not_found IS NOT NULL LIMIT ${BATCH}`;
            if (some.length === 0) return;
            yield* sql.withTransaction(drop(some.map((s) => s.id)));
            yield* o.told(id);
          }
        }),
      /**
       * Takes the folder out of the Library with all that was found in it, in
       * steps behind its answer; its files stay as they are.
       */
      remove: (id: string) =>
        presses.withPermits(1)(
          Effect.gen(function* () {
            yield* halt(id);
            yield* sql`UPDATE library_folders SET leaving = 1, state = 'idle' WHERE id = ${id}`;
            yield* o.told(id);
            yield* start(id, leave(id));
          }),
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
          for (const f of yield* sql<FolderRow>`SELECT * FROM library_folders WHERE leaving = 1`)
            yield* start(f.id, leave(f.id));
          for (const f of yield* sql<FolderRow>`
            SELECT * FROM library_folders WHERE state = 'syncing'`)
            yield* start(f.id);
        }),
      ),
      folder: (id: string) =>
        Effect.flatMap(rowOf(id), (f) =>
          f === undefined || f.leaving === 1 ? Effect.succeed(undefined) : viewOf(f),
        ),
      folders: Effect.flatMap(
        sql<FolderRow>`SELECT * FROM library_folders WHERE leaving = 0 ORDER BY added, id`,
        (fs) => Effect.forEach(fs, viewOf),
      ),
      /** Waits until no sync or removal goes on; a test's. */
      settled: Effect.suspend(() => Effect.forEach([...going.values()], Fiber.await)).pipe(
        Effect.asVoid,
      ),
    };
  });
export type OwnFolders = Effect.Success<ReturnType<typeof makeOwnFolders>>;

/**
 * Hides what a person's own folders hold from every reader of the database
 * this start, for a release with the area off: `library_has` and
 * `library_found_files` answer as if there were none.  Nothing stored changes.
 */
export const hideOwnFolders = (sql: SqlClient.SqlClient) =>
  Effect.gen(function* () {
    yield* sql`CREATE TEMP VIEW library_found_files AS
      SELECT * FROM main.library_found_files WHERE 0`;
    yield* sql`CREATE TEMP VIEW library_has AS
      SELECT item_site, item_id, made AS at, library_type, kind FROM library_results
      WHERE deleted IS NULL`;
  });
