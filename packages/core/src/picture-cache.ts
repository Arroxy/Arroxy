// The pictures clients show, kept in the data folder's `thumbnails` folder, one
// file each, within one budget, past which the least recently served go: those
// of sites' items (sites.ts) and those made of a person's own files
// (own-pictures.ts).  No time ends one.  The folder is the core's own, so it is
// read with no guard (files.ts, `dataFolderFiles`): a slow disk makes the start
// wait, and never fails it.
//
// Each is kept under a key of its owner's with what it was made `from`, a link
// or a file's version, by which the owner tells an old one.  A file a crash left
// behind, or one no row names any more, goes as the core starts.

import { createHash } from "node:crypto";
import * as path from "node:path";
import { Cause, Deferred, Effect, Exit, Random } from "effect";
import type { SqlClient, Statement } from "effect/sql";
import { dataFolderFiles as files } from "./files.ts";
import { now } from "./time.ts";

// What the folder may hold, in bytes.
const BUDGET = 100 * 1024 * 1024;

/** Whose a picture is: an item, by its site and id, or what its owner names in a site's place. */
export interface PictureKey {
  readonly site: string;
  readonly id: string;
}
/** A picture as it is served; `revision`: its bytes' SHA-256. */
export interface Picture {
  readonly type: string;
  readonly bytes: Uint8Array;
  readonly revision: string;
}

export const makePictureCache = (o: {
  readonly sql: SqlClient.SqlClient;
  readonly dataFolder: string;
  /** A stamp later than each before it: what orders the pictures by when they were served. */
  readonly stamp: Effect.Effect<number, unknown>;
  readonly budget?: number | undefined;
}) =>
  Effect.gen(function* () {
    const { sql } = o;
    // A picture is served all the same where the stamp can't be taken.
    const stamped = Effect.catch(o.stamp, () => now);
    const dir = path.join(o.dataFolder, "thumbnails");
    const budget = o.budget ?? BUDGET;
    const removeFile = (name: string) => Effect.ignore(files.remove(path.join(dir, name)));

    yield* Effect.orDie(files.mkdir(dir));
    const named = new Set(
      (yield* sql<{ readonly file: string }>`SELECT file FROM sites_thumbnails`.pipe(
        Effect.orDie,
      )).map((r) => r.file),
    );
    for (const name of yield* Effect.orDie(files.readdir(dir)))
      if (!named.has(name)) yield* removeFile(name);

    // Past the budget, the least recently served go, never `keep`.
    const evict = (keep: PictureKey) =>
      Effect.gen(function* () {
        const total =
          (yield* sql<{ readonly total: number | null }>`
          SELECT sum(size) AS total FROM sites_thumbnails`)[0]?.total ?? 0;
        if (total <= budget) return;
        let left = total;
        const rows = yield* sql<{
          readonly site: string;
          readonly id: string;
          readonly file: string;
          readonly size: number;
        }>`SELECT site, id, file, size FROM sites_thumbnails ORDER BY served`;
        for (const r of rows) {
          if (left <= budget) break;
          if (r.site === keep.site && r.id === keep.id) continue;
          yield* sql`DELETE FROM sites_thumbnails WHERE site = ${r.site} AND id = ${r.id}`;
          yield* removeFile(r.file);
          left -= r.size;
        }
      }).pipe(Effect.orDie);

    return {
      /** The picture kept under `key`, if it was made `from` this; with no `from`, whatever it was made from. */
      get: (key: PictureKey, from: string | undefined): Effect.Effect<Picture | undefined> =>
        Effect.gen(function* () {
          const [kept] = yield* sql<{
            readonly url: string;
            readonly file: string;
            readonly type: string;
            readonly size: number;
            readonly revision: string;
          }>`SELECT url, file, type, size, revision FROM sites_thumbnails
            WHERE site = ${key.site} AND id = ${key.id}`;
          if (kept === undefined || (from !== undefined && from !== kept.url)) return undefined;
          const bytes = yield* files
            .read(path.join(dir, kept.file))
            .pipe(Effect.orElseSucceed(() => undefined));
          if (bytes === undefined || bytes.length !== kept.size) {
            // Gone from the folder.
            yield* sql`DELETE FROM sites_thumbnails WHERE site = ${key.site} AND id = ${key.id}`;
            return undefined;
          }
          yield* sql`UPDATE sites_thumbnails SET served = ${yield* stamped}
            WHERE site = ${key.site} AND id = ${key.id}`;
          return { type: kept.type, bytes, revision: kept.revision };
        }).pipe(Effect.orDie),

      /**
       * Keeps a picture in place of the last under its key, and answers it as it is
       * served.  One that can't be written is still served, only not kept; nor is
       * one whose owner is gone by then, as `owned`, a condition in SQL, says.
       */
      keep: (
        key: PictureKey,
        from: string,
        type: string,
        bytes: Uint8Array,
        owned: Statement.Fragment = sql`TRUE`,
      ): Effect.Effect<Picture> =>
        Effect.gen(function* () {
          const revision = createHash("sha256").update(bytes).digest("hex");
          const picture = { type, bytes, revision };
          const file = createHash("sha256")
            .update(JSON.stringify([key.site, key.id]))
            .digest("hex");
          const dest = path.join(dir, file);
          const part = `${dest}.${yield* Random.nextIntBetween(0, 2 ** 31)}.part`;
          const written = yield* Effect.result(
            Effect.gen(function* () {
              yield* files.mkdir(dir);
              const w = yield* files.writer(part, false);
              yield* Effect.ensuring(w.write(bytes), w.close);
              yield* files.rename(part, dest);
            }),
          );
          if (written._tag === "Failure") {
            yield* Effect.ignore(files.remove(part));
            yield* Effect.logWarning("a thumbnail couldn't be kept", written.failure);
            return picture;
          }
          const rows = yield* sql`INSERT INTO sites_thumbnails
              (site, id, url, file, type, size, revision, served)
            SELECT ${key.site}, ${key.id}, ${from}, ${file}, ${type}, ${bytes.length}, ${revision},
              ${yield* stamped} WHERE ${owned}
            ON CONFLICT (site, id) DO UPDATE SET url = excluded.url, file = excluded.file,
              type = excluded.type, size = excluded.size, revision = excluded.revision,
              served = excluded.served
            RETURNING file`.pipe(Effect.orDie);
          if (rows.length === 0) yield* removeFile(file);
          else yield* evict(key);
          return picture;
          // Stopped between the file and its row, the two would differ.
        }).pipe(Effect.uninterruptible),

      /** Lets go of the pictures kept under `site` whose id isn't among `ids`, a query of them. */
      keepOnly: (site: string, ids: Statement.Fragment): Effect.Effect<void> =>
        Effect.gen(function* () {
          const gone = yield* sql<{ readonly file: string }>`DELETE FROM sites_thumbnails
            WHERE site = ${site} AND id NOT IN (${ids}) RETURNING file`;
          for (const { file } of gone) yield* removeFile(file);
        }).pipe(Effect.orDie),

      /** A path in the folder to make a picture at, which goes with the scope. */
      scratch: Effect.acquireRelease(
        Effect.gen(function* () {
          yield* Effect.ignore(files.mkdir(dir));
          return path.join(dir, `${yield* Random.nextIntBetween(0, 2 ** 31)}.made`);
        }),
        (file) => Effect.ignore(files.remove(file)),
      ),
    };
  });
export type PictureCache = Effect.Success<ReturnType<typeof makePictureCache>>;

/**
 * Makes each key's answer once however many ask at once: a second ask waits
 * for the first's answer, and asks again itself (`again`) only if the first was
 * stopped.
 */
export const onceEach = <A, E = never>() => {
  const going = new Map<string, Deferred.Deferred<A, E>>();
  return <R>(
    key: string,
    make: Effect.Effect<A, E, R>,
    again: Effect.Effect<A, E, R>,
  ): Effect.Effect<A, E, R> =>
    // The look for one going, its entry and its end go in together, so no stop
    // between them leaves the next ask waiting on an answer that never comes, and
    // no two asks both make it.
    Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const one = going.get(key);
        if (one !== undefined)
          return yield* restore(Deferred.await(one)).pipe(
            Effect.catchCause((c) =>
              Cause.hasInterruptsOnly(c) ? restore(again) : Effect.failCause(c),
            ),
          );
        const answer = Deferred.makeUnsafe<A, E>();
        going.set(key, answer);
        return yield* restore(make).pipe(
          Effect.onExit((exit) =>
            Effect.andThen(
              Effect.sync(() => {
                if (going.get(key) === answer) going.delete(key);
              }),
              Exit.isSuccess(exit)
                ? Deferred.succeed(answer, exit.value)
                : Cause.hasInterruptsOnly(exit.cause)
                  ? Deferred.interrupt(answer)
                  : Deferred.failCause(answer, exit.cause),
            ),
          ),
        );
      }),
    );
};
