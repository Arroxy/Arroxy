// How often Host asks its hosts whether something newer is out: the tools'
// list (tools.ts) and Arroxy itself (update.ts).

import { Duration, Effect, Random } from "effect";
import type { Micros } from "./time.ts";

/**
 * How long after a look ends the next comes: about an hour, drawn anew each
 * time, so installs an outage or a release brought into step drift apart
 * again.  The wait starts once a look ends, so a computer that slept through
 * several wakes to one.
 */
export const untilHourlyLook: Effect.Effect<Duration.Duration> = Effect.map(
  Random.nextBetween(54, 66),
  (m) => Duration.millis(Math.round(m * 60_000)),
);

/**
 * How long after a look one asked for does nothing: ten minutes after one that
 * was `answered`, a minute after any other.
 */
export const askedGap = (answered: boolean): Micros => (answered ? 600_000_000 : 60_000_000);
