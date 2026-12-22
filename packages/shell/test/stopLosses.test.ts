import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { expect, it } from "vitest";
import { speak, spoken } from "../src/say.ts";
import { quitLosses } from "../src/stopLosses.ts";

// What a Quit shows once `after` has passed on a clock the test sets.
const by = (
  held: Effect.Effect<never, unknown> | undefined,
  fresh: Effect.Effect<never, unknown>,
  after: `${number} seconds`,
) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(quitLosses(held, fresh, true));
      yield* TestClock.adjust(after);
      return yield* Fiber.join(fiber);
    }).pipe(Effect.provide(TestClock.layer())),
  );

it("a core that can't be reached has nothing a drain would lose, and one too busy to answer in 2 seconds may be cut short", async () => {
  expect(await Effect.runPromise(quitLosses(undefined, Effect.fail("unreachable"), false))).toEqual(
    [],
  );
  expect(await by(Effect.never, Effect.never, "2 seconds")).toEqual([
    "Downloads may stop and resume at the next start",
  ]);
});

// A loss as the core sends it: its code and count, and the contract's
// English, which reads "1 downloads" and is English in every language.
const loss = (code: string, count: number, english: string, onUpdate: boolean) => ({
  code,
  params: { count },
  message: english.replace("{count}", String(count)),
  onUpdate,
});
const queue = Effect.succeed({
  ifStopped: [
    loss("running", 1, "{count} downloads stop and resume at the next start", true),
    loss(
      "checks_stop",
      2,
      "{count} subscriptions stop being checked until Arroxy runs again",
      false,
    ),
  ],
} as never);

it("a Quit words what it costs in the app's language, one download as one, and a Quit that installs an update shows only what the core marks for it", async () => {
  expect(await Effect.runPromise(quitLosses(undefined, queue, false))).toEqual([
    "1 download stops and resumes at the next start",
    "2 subscriptions stop being checked until Arroxy runs again",
  ]);
  expect(await Effect.runPromise(quitLosses(undefined, queue, true))).toEqual([
    "1 download stops and resumes at the next start",
  ]);
  const was = spoken();
  speak("de", []);
  try {
    expect(await Effect.runPromise(quitLosses(undefined, queue, true))).toEqual([
      "1 Download wird gestoppt und beim nächsten Start fortgesetzt",
    ]);
  } finally {
    speak(was, []);
  }
});

it("a Quit asks over the app's own session, so a session slow to open never reads as a busy core, and with none held it opens one", async () => {
  const slow = Effect.sleep("3 seconds").pipe(Effect.andThen(() => Effect.die("opened")));
  expect(await by(queue, slow, "3 seconds")).toEqual([
    "1 download stops and resumes at the next start",
  ]);
  expect(await by(undefined, queue, "0 seconds")).toEqual([
    "1 download stops and resumes at the next start",
  ]);
});
