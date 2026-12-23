// The wait before an update's installer runs: the daemon must have let go of
// the data folder (ARCHITECTURE.md, Updates), so nothing runs on the binary
// the installer replaces.

import { expect, it } from "@effect/vitest";
import { ConnectError } from "@arroxy/client/session";
import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { installOnceDrained, stopHeld } from "../src/drain.ts";

// The answers the lock gives in turn, then the last one for good.
const lock = (...answers: Array<boolean | undefined>) => {
  let reads = 0;
  return { held: () => answers[Math.min(reads++, answers.length - 1)], reads: () => reads };
};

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

// A stop that fails with each of `codes` in turn, then goes through.
const stops = (...codes: ReadonlyArray<ConnectError["code"]>) => {
  let sent = 0;
  const stop = Effect.suspend(() => {
    const code = codes[sent++];
    return code === undefined
      ? Effect.succeed("stopped")
      : Effect.fail(new ConnectError({ code, message: code }));
  });
  return { stop, sent: () => sent };
};

it.effect(
  "Quit stops a daemon it couldn't reach at once while one holds the data folder, and waits on none that is gone or hung",
  () =>
    Effect.gen(function* () {
      const quit = (stop: ReturnType<typeof stops>, held: boolean) =>
        Effect.gen(function* () {
          const fiber = yield* Effect.forkChild(Effect.exit(stopHeld(stop.stop, () => held)));
          yield* TestClock.adjust("30 seconds");
          return [(yield* Fiber.join(fiber))._tag, stop.sent()];
        });
      expect({
        "its file unreadable, then its connections full": yield* quit(
          stops("none_running", "closed"),
          true,
        ),
        gone: yield* quit(stops("unreachable"), false),
        hung: yield* quit(stops("not_answering"), true),
      }).toEqual({
        "its file unreadable, then its connections full": ["Success", 3],
        gone: ["Failure", 1],
        hung: ["Failure", 1],
      });
    }),
);
