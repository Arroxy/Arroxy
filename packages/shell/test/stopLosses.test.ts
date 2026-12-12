import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { expect, it } from "vitest";
import { quitLosses } from "../src/stopLosses.ts";

// Hand-written, modeled on the contract's `ifStopped` catalog (codes.ts):
// `running` and `live_gap` also cost an update's restart, `checks_stop` doesn't.
const queue = {
  ifStopped: [
    { code: "running", message: "2 downloads stop and resume at the next start", onUpdate: true },
    {
      code: "checks_stop",
      message: "1 subscriptions stop being checked until Arroxy runs again",
      onUpdate: false,
    },
  ],
} as never;

it("a Quit lists every loss, and one that installs an update lists only those the core marks onUpdate", async () => {
  expect(await Effect.runPromise(quitLosses(Effect.succeed(queue), false))).toEqual([
    "2 downloads stop and resume at the next start",
    "1 subscriptions stop being checked until Arroxy runs again",
  ]);
  expect(await Effect.runPromise(quitLosses(Effect.succeed(queue), true))).toEqual([
    "2 downloads stop and resume at the next start",
  ]);
});

it("a core that can't be reached has nothing a drain would lose, and one too busy to answer in 2 seconds may be cut short", async () => {
  expect(await Effect.runPromise(quitLosses(Effect.fail("unreachable"), false))).toEqual([]);
  const busy = await Effect.runPromise(
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(quitLosses(Effect.never, true));
      yield* TestClock.adjust("2 seconds");
      return yield* Fiber.join(fiber);
    }).pipe(Effect.provide(TestClock.layer())),
  );
  expect(busy).toEqual(["Downloads may stop and resume at the next start"]);
});
