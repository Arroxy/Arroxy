// What each torrent did, and when, for the log in its details: each time it came to stand
// otherwise, in the words its record has for that.
//
// What lasts a moment isn't told: a torrent that starts, or takes up a change, passes through
// states nobody would see in the list either.

import { Effect, Queue, type Scope } from "effect";
import type { SqlClient } from "effect/sql";
import type { Micros } from "../time.ts";

export interface LogLine {
  readonly at: Micros;
  readonly state: string;
  readonly need?: string;
}
// A state is told that stands at two looks, this far apart.
const SETTLED = "2 seconds";
// The lines kept of each.
const MOST = 100;

export interface TorrentLog {
  /** Something of it changed. */
  readonly changed: (id: string) => Effect.Effect<void>;
  /** The newest first. */
  readonly of: (id: string) => Effect.Effect<ReadonlyArray<LogLine>, unknown>;
}

export const makeTorrentLog = (deps: {
  readonly sql: SqlClient.SqlClient;
  readonly now: Effect.Effect<Micros>;
  /** How it stands; none of one that is gone or only looked at. */
  readonly stands: (id: string) => Effect.Effect<Omit<LogLine, "at"> | undefined, unknown>;
}): Effect.Effect<TorrentLog, never, Scope.Scope> =>
  Effect.gen(function* () {
    const { sql } = deps;
    // When each last changed, how it stood at the last look, and since when.
    interface Waits {
      readonly at: Micros;
      readonly stood?: { readonly is: string; readonly since: Micros };
    }
    const waiting = new Map<string, Waits>();
    const turns = yield* Queue.sliding<void>(1);
    const look = (id: string, was: Waits) =>
      Effect.gen(function* () {
        const is = yield* deps.stands(id);
        if (is === undefined) return;
        const need = is.need ?? null;
        const stands = `${is.state} ${need}`;
        if (was.stood?.is !== stands) {
          const at = waiting.get(id)?.at ?? was.at;
          waiting.set(id, { at, stood: { is: stands, since: was.at } });
          yield* Queue.offer(turns, undefined);
          return;
        }
        // It may have gone meanwhile, and one that stands as before says nothing new.
        yield* sql`INSERT INTO torrents_log (torrent, at, state, need)
          SELECT id, ${was.stood.since}, ${is.state}, ${need} FROM torrents WHERE id = ${id} AND NOT EXISTS (
            SELECT 1 FROM (SELECT state, need FROM torrents_log WHERE torrent = ${id}
              ORDER BY n DESC LIMIT 1) WHERE state = ${is.state} AND need IS ${need})`;
        yield* sql`DELETE FROM torrents_log WHERE torrent = ${id} AND n <= (
          SELECT n FROM torrents_log WHERE torrent = ${id} ORDER BY n DESC LIMIT 1 OFFSET ${MOST})`;
      });
    yield* Effect.forkScoped(
      Effect.forever(
        Effect.gen(function* () {
          yield* Queue.take(turns);
          yield* Effect.sleep(SETTLED);
          const those = [...waiting];
          waiting.clear();
          // A log that can't be written holds up nothing.
          for (const [id, was] of those) yield* Effect.ignoreCause(look(id, was));
        }),
      ),
    );
    return {
      changed: (id) =>
        Effect.flatMap(deps.now, (at) => {
          waiting.set(id, { ...waiting.get(id), at });
          return Effect.asVoid(Queue.offer(turns, undefined));
        }),
      of: (id) =>
        Effect.map(
          sql<{ readonly at: number; readonly state: string; readonly need: string | null }>`
            SELECT at, state, need FROM torrents_log WHERE torrent = ${id} ORDER BY n DESC`,
          (rows) =>
            rows.map(({ at, state, need }) => ({ at, state, ...(need === null ? {} : { need }) })),
        ),
    };
  });
