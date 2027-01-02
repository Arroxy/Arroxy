// The ends of downloads, for whoever tells the person of them away from
// Arroxy's own screens: each reader hears of each end once.
//
// What callers rely on:
// - An end is written down in the transaction that ends the download, so none
//   is lost to a stop, or to a removal a moment later.  It stays until its
//   reader says it was told.
// - A list is told as one, once nothing of it is to come, its downloads' ends
//   never apart; or each of them as any other, to a reader that asks for it.
// - A download begun again before its end was told isn't told as ended.
// - What a reader hears of is asked as an end is written and again as it is
//   told, so one the person chose meanwhile not to hear of isn't told.
// - A reader that listens to nothing leaves nothing behind.

import { Effect, Queue, type Scope } from "effect";
import type { SqlClient, SqlError as Sql } from "effect/sql";
import type { Hub } from "./hub.ts";
import { now } from "./time.ts";

type SqlError = Sql.SqlError;

/** Who is told. */
export type NewsReader = "telegram" | "webhook";
interface Named {
  readonly task: string;
  readonly epoch: number;
  readonly name: string;
  readonly site?: string;
  readonly link?: string;
}
/** A download's end, as Tasks gives it. */
export interface DownloadEnd extends Named {
  readonly state: "done" | "failed";
  /** A failed one's. */
  readonly code?: string;
  /** The kind of client that added it. */
  readonly client: string;
  /** The outermost lists it came from that are still there. */
  readonly lists: ReadonlyArray<Named>;
}
/** One thing to tell: a download's end, or a list nothing of which is to come. */
export interface News extends Named {
  readonly id: number;
  readonly what: "done" | "failed" | "list";
  readonly code?: string;
  /** The person asked for it where this reader tells them. */
  readonly asked: boolean;
}
/** Which ends a reader hears of now: all, or those the person asked for there; undefined while it listens to none. */
export type Hears = Effect.Effect<"all" | "asked" | undefined, SqlError>;
/** Tells the downloads and lists the person asked for where a reader tells them; `client`: the kind that added it. */
export type Asked = Effect.Effect<
  (of: { readonly task: string; readonly client: string }) => boolean,
  SqlError
>;

export interface Reading {
  /** What there is to tell, oldest first, waiting for the first; the same again until it is `told`. */
  readonly next: Effect.Effect<ReadonlyArray<News>>;
  readonly told: (ids: ReadonlyArray<number>) => Effect.Effect<void>;
  /** Forgets what wasn't told, as where the reader is gone. */
  readonly forget: Effect.Effect<void, SqlError>;
}
export interface NewsDesk {
  /** To be run inside the transaction that ends a download; what it was is read only where someone listens. */
  readonly ended: (end: Effect.Effect<DownloadEnd, unknown>) => Effect.Effect<void, unknown>;
  /** `each`: it hears of every download of a list as of any other, and of no list. */
  readonly reader: (
    name: NewsReader,
    hears: Hears,
    how?: { readonly each?: true; readonly asked?: Asked },
  ) => Reading;
}

/** What it asks of Tasks. */
export interface NewsTasks {
  /** Of these lists, those still there, each with whether something of it is to come. */
  readonly listsGoing: (
    ids: ReadonlyArray<string>,
  ) => Effect.Effect<ReadonlyMap<string, boolean>, unknown>;
  /** The attempt each of these downloads still there is on. */
  readonly epochsOf: (
    ids: ReadonlyArray<string>,
  ) => Effect.Effect<ReadonlyMap<string, number>, unknown>;
}

// A list of thousands ends a download at a time, and asking whether it is over
// reads all of it.
const LOOK = "2 seconds";
/** The most told at once. */
const PAGE = 50;

/** Lives as long as the scope. */
export const makeNews = (core: {
  readonly sql: SqlClient.SqlClient;
  readonly hub: Pick<Hub, "moved">;
  readonly tasks: NewsTasks;
}): Effect.Effect<NewsDesk, never, Scope.Scope> =>
  Effect.gen(function* () {
    const { sql, hub, tasks } = core;
    const readers = new Map<
      NewsReader,
      { hears: Hears; asked: Asked; fresh: Queue.Queue<void>; each: boolean }
    >();
    // Something may be ready to tell, or a list may wait.
    const begun = yield* Queue.sliding<void>(1);
    const ring = (name: string) => {
      const r = readers.get(name as NewsReader);
      if (r !== undefined) Queue.offerUnsafe(r.fresh, undefined);
    };

    const ended: NewsDesk["ended"] = (read) =>
      Effect.gen(function* () {
        let end: DownloadEnd | undefined;
        for (const [name, { hears, asked, each }] of readers) {
          const wants = yield* hears;
          if (wants === undefined) continue;
          end ??= yield* read;
          const { client } = end;
          const asks = yield* asked;
          const at = yield* now;
          const rows =
            each || end.lists.length === 0
              ? [{ ...end, what: end.state }]
              : end.lists.map((l) => ({ ...l, what: "list" as const, code: undefined }));
          for (const r of rows) {
            const own = asks({ task: r.task, client });
            if (wants === "asked" && !own) continue;
            // A later end takes the place of one being told now under an id of its
            // own, so what its reader then says was told isn't this one.
            yield* sql`INSERT OR REPLACE INTO news (reader, task, asked, epoch, what, code, name, site, link, at, waits)
              VALUES (${name}, ${r.task}, ${own ? 1 : 0}, ${r.epoch}, ${r.what}, ${r.code ?? null}, ${r.name},
                ${r.site ?? null}, ${r.link ?? null}, ${at}, ${r.what === "list" ? 1 : 0})`;
          }
          // Read once the transaction is over, as every read waits for it.
          if (each || end.lists.length === 0) ring(name);
          else Queue.offerUnsafe(begun, undefined);
        }
      });

    // Lets go of each waiting list that is over, and drops one that is gone.
    const look = Effect.gen(function* () {
      const waiting = yield* sql<{ task: string }>`SELECT DISTINCT task FROM news WHERE waits = 1`;
      if (waiting.length === 0) return false;
      const ids = waiting.map((w) => w.task);
      const going = yield* tasks.listsGoing(ids);
      const gone = ids.filter((id) => !going.has(id));
      const over = ids.filter((id) => going.get(id) === false);
      if (gone.length > 0)
        yield* sql`DELETE FROM news WHERE waits = 1
          AND task IN (SELECT value FROM json_each(${JSON.stringify(gone)}))`;
      if (over.length > 0) {
        yield* sql`UPDATE news SET waits = 0
          WHERE task IN (SELECT value FROM json_each(${JSON.stringify(over)}))`;
        for (const name of readers.keys()) ring(name);
      }
      return gone.length + over.length < ids.length;
    });
    yield* Effect.forkScoped(
      Effect.gen(function* () {
        // A list may have ended just before the last stop.
        for (let waits = true; ;) {
          if (!waits) yield* Queue.take(begun);
          const moved = hub.moved("task");
          waits = yield* Effect.catchCause(look, (c) =>
            Effect.as(Effect.logError("news_look_failed", c), true),
          );
          // Nothing of a list changes unless a download does.
          do yield* Effect.sleep(LOOK);
          while (waits && hub.moved("task") === moved);
        }
      }),
    );

    return {
      ended,
      reader: (name, hears, { each = false, asked = Effect.succeed(() => true) } = {}) => {
        const fresh = Effect.runSync(Queue.sliding<void>(1));
        readers.set(name, { hears, asked, fresh, each });
        const ready = Effect.gen(function* () {
          const rows = yield* sql<{
            readonly id: number;
            readonly task: string;
            readonly asked: 0 | 1;
            readonly epoch: number;
            readonly what: News["what"];
            readonly code: string | null;
            readonly name: string;
            readonly site: string | null;
            readonly link: string | null;
          }>`SELECT id, task, asked, epoch, what, code, name, site, link FROM news
            WHERE reader = ${name} AND waits = 0 ORDER BY at, id LIMIT ${PAGE}`;
          if (rows.length === 0) return undefined;
          const wants = yield* hears;
          const epochs = yield* tasks.epochsOf(rows.map((r) => r.task));
          const stale = rows.filter(
            (r) =>
              wants === undefined ||
              (wants === "asked" && r.asked === 0) ||
              (epochs.get(r.task) ?? r.epoch) > r.epoch,
          );
          if (stale.length > 0) yield* drop(stale.map((r) => r.id));
          return rows.flatMap((r): ReadonlyArray<News> =>
            stale.includes(r)
              ? []
              : [
                  {
                    id: r.id,
                    task: r.task,
                    epoch: r.epoch,
                    what: r.what,
                    asked: r.asked === 1,
                    name: r.name,
                    ...(r.code === null ? {} : { code: r.code }),
                    ...(r.site === null ? {} : { site: r.site }),
                    ...(r.link === null ? {} : { link: r.link }),
                  },
                ],
          );
        });
        const drop = (ids: ReadonlyArray<number>) =>
          sql`DELETE FROM news WHERE id IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`;
        return {
          next: Effect.gen(function* () {
            for (;;) {
              const rows = yield* ready;
              if (rows === undefined) yield* Queue.take(fresh);
              else if (rows.length > 0) return rows;
            }
          }).pipe(Effect.orDie),
          told: (ids) => Effect.asVoid(Effect.orDie(drop(ids))),
          forget: Effect.asVoid(sql`DELETE FROM news WHERE reader = ${name}`),
        };
      },
    };
  });
