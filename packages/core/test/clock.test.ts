import { expect, it } from "@effect/vitest";
import { Clock, Effect } from "effect";
import { shiftedClock } from "../src/clock.ts";
import { now } from "../src/time.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

it.live(
  "a core run on a clock shifted back a day reads the time of a day earlier and still sleeps",
  () =>
    Effect.gen(function* () {
      const real = yield* now;
      const earlier = yield* Clock.clockWith((clock) =>
        Effect.provideService(
          Effect.gen(function* () {
            const at = yield* now;
            // A timer of the clock the core runs on still runs.
            yield* Effect.sleep("1 millis");
            return at;
          }),
          Clock.Clock,
          shiftedClock(clock, -DAY_MS),
        ),
      );
      // Within a second of a day back, whichever of the two reads came first.
      expect(Math.abs(real - earlier - DAY_MS * 1000)).toBeLessThan(1_000_000);
    }),
);
