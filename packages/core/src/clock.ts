// The core's stamp clock: the later of the wall clock and just after
// the last stamp it gave, kept in `core_clock`, so a clock that steps back
// never makes a newer write look older.  Built right after the database
// opens, before every module that stamps, so none depends on another's
// construction for its time.

import { Clock, Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { type Micros, now } from "./time.ts";

/** The next stamp; run inside a transaction, it is that transaction's. */
export const makeStampClock = (sql: SqlClient.SqlClient): Effect.Effect<Micros, unknown> =>
  Effect.gen(function* () {
    const wall = yield* now;
    // One statement, so two writers never take the same stamp.
    const rows = yield* sql<{ last_stamp: number }>`
      UPDATE core_clock SET last_stamp = max(last_stamp + 1, ${wall}) WHERE one = 1
      RETURNING last_stamp`;
    return rows[0]?.last_stamp ?? wall;
  });

/**
 * `clock` with its wall time `ms` milliseconds on, later or earlier: a test
 * core's way to hold a time it isn't.  Its timers and its monotonic time are
 * `clock`'s own, so nothing waits longer or shorter.
 */
export const shiftedClock = (clock: Clock.Clock, ms: number): Clock.Clock => {
  const ns = BigInt(Math.round(ms)) * 1_000_000n;
  // Over `clock` as its prototype, as its timers are methods that reach each other by `this`.
  return Object.assign(Object.create(clock) as Clock.Clock, {
    currentTimeMillisUnsafe: () => clock.currentTimeMillisUnsafe() + ms,
    currentTimeMillis: Effect.map(clock.currentTimeMillis, (t) => t + ms),
    currentTimeNanosUnsafe: () => clock.currentTimeNanosUnsafe() + ns,
    currentTimeNanos: Effect.map(clock.currentTimeNanos, (t) => t + ns),
  });
};
