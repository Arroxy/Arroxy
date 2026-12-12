// The wait before an update's installer runs: the daemon must have let go of
// the data folder (ARCHITECTURE.md, Updates), so nothing runs on the binary
// the installer replaces.

import { expect, it } from "@effect/vitest";
import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { draining, installOnceDrained } from "../src/drain.ts";

// The answers the lock gives in turn, then the last one for good.
const lock = (...answers: Array<boolean | undefined>) => {
  let reads = 0;
  return { held: () => answers[Math.min(reads++, answers.length - 1)], reads: () => reads };
};

it.effect(
  "is true once the lock reads free, and false if it never does in time; a lock that can't be read proves nothing, so the wait goes on",
  () =>
    Effect.gen(function* () {
      const free = lock(true, undefined, true, false);
      const fiber = yield* Effect.forkChild(draining(free.held, "10 seconds"));
      yield* TestClock.adjust("1 second");
      expect(yield* Fiber.join(fiber)).toBe(true);
      expect(free.reads()).toBe(4);
      for (const stuck of [true, undefined] as const) {
        const never = yield* Effect.forkChild(draining(lock(stuck).held, "10 seconds"));
        yield* TestClock.adjust("10 seconds");
        expect(yield* Fiber.join(never)).toBe(false);
      }
    }),
);

it.effect(
  "runs the installer only once the daemon has let go of the data folder, and never under one that still holds it",
  () =>
    Effect.gen(function* () {
      const free = lock(true, false);
      let ran = 0;
      const first = yield* Effect.forkChild(
        installOnceDrained(free.held, () => ran++, "10 seconds"),
      );
      yield* TestClock.adjust("1 second");
      expect(yield* Fiber.join(first)).toBe(true);
      expect([ran, free.reads()]).toEqual([1, 2]);
      const held = yield* Effect.forkChild(
        installOnceDrained(
          () => true,
          () => ran++,
          "10 seconds",
        ),
      );
      yield* TestClock.adjust("10 seconds");
      expect(yield* Fiber.join(held)).toBe(false);
      expect(ran).toBe(1);
    }),
);
