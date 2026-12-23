// A step's limit, on a clock the test sets: a step that never ends fails
// rather than hang the journey.  Its limit is its own, or the run's step
// limit when that is shorter, and the download's wait for the core fits
// inside it.  And the rule for what an import must count.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { expect, it, onTestFinished } from "@effect/vitest";
import { Duration, Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { allCounted, deliveredOf, downloadStep, timed } from "../src/journey.ts";

it.effect(
  "a step that never ends fails timed_out once its own limit, or the run's shorter step limit, has passed, and not before",
  () =>
    Effect.gen(function* () {
      const step = yield* Effect.forkChild(timed("quit", Effect.never));
      const capped = yield* Effect.forkChild(timed("quit", Effect.never, Duration.seconds(20)));
      // A step limit longer than the step's own leaves its own.
      const uncapped = yield* Effect.forkChild(timed("quit", Effect.never, Duration.hours(1)));
      yield* TestClock.adjust("19 seconds");
      expect(capped.pollUnsafe()).toBeUndefined();
      yield* TestClock.adjust("1 second");
      // The report says which limit it was.
      expect(yield* Fiber.join(capped)).toMatchObject({
        name: "quit",
        verdict: "failed",
        detail: { code: "timed_out", message: "The quit didn't finish within 20s" },
      });
      yield* TestClock.adjust("159 seconds");
      expect(step.pollUnsafe()).toBeUndefined();
      expect(uncapped.pollUnsafe()).toBeUndefined();
      yield* TestClock.adjust("1 second");
      for (const f of [step, uncapped])
        expect(yield* Fiber.join(f)).toMatchObject({
          name: "quit",
          verdict: "failed",
          detail: { code: "timed_out" },
        });
    }),
);

it.effect(
  "the core's wait inside a download answers within the step's limit, after most of it, so a task still going is reported as what it was doing rather than timed out",
  () =>
    Effect.gen(function* () {
      // A core whose task never settles: its wait answers once its timeout
      // passes, and the answer and the task's record take a moment to arrive.
      const waits = (wait: number) =>
        Effect.as(Effect.sleep(Duration.millis(wait + 100)), { settled: false });
      const capped = yield* Effect.forkChild(downloadStep(waits, Duration.seconds(4)));
      const own = yield* Effect.forkChild(downloadStep(waits));
      yield* TestClock.adjust("1 second");
      expect(capped.pollUnsafe()).toBeUndefined();
      yield* TestClock.adjust("3 seconds");
      expect(yield* Fiber.join(capped)).toMatchObject({
        verdict: "passed",
        detail: { settled: false },
      });
      yield* TestClock.adjust("10 minutes");
      expect(own.pollUnsafe()).toBeUndefined();
      yield* TestClock.adjust("5 minutes");
      expect(yield* Fiber.join(own)).toMatchObject({
        verdict: "passed",
        detail: { settled: false },
      });
    }),
);

// A done task, as far as the delivery check reads it: its outputs, each
// with whether the task requires it, its state and its files.
type Out = { required: boolean; state: string; files: Array<string> };
const done = (...outputs: ReadonlyArray<Out>) =>
  ({
    ref: { id: "t1" },
    state: { _tag: "done" },
    notices: [],
    outputs,
  }) as unknown as Parameters<typeof deliveredOf>[0];

it.effect(
  "a done task whose required output has no delivered file, a file that isn't on disk or an empty one fails the download with no_file, file_missing or file_empty, and a delivered file passes with its size",
  () =>
    Effect.gen(function* () {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-journey-"));
      onTestFinished(() => fs.rmSync(dir, { recursive: true, force: true }));
      const file = path.join(dir, "clip.mp4");
      const empty = path.join(dir, "empty.mp4");
      fs.writeFileSync(file, "abc");
      fs.writeFileSync(empty, "");
      const code = (...o: ReadonlyArray<Out>) =>
        Effect.flip(deliveredOf(done(...o))).pipe(
          Effect.map((e) => (e as unknown as { detail: { code: string } }).detail.code),
        );
      // Outputs not required, or not delivered, count for nothing.
      expect(yield* code({ required: true, state: "failed", files: [file] })).toBe("no_file");
      expect(yield* code({ required: false, state: "delivered", files: [file] })).toBe("no_file");
      expect(yield* code({ required: true, state: "delivered", files: [] })).toBe("no_file");
      expect(
        yield* code({ required: true, state: "delivered", files: [path.join(dir, "gone.mp4")] }),
      ).toBe("file_missing");
      // A folder is no file.
      expect(yield* code({ required: true, state: "delivered", files: [dir] })).toBe(
        "file_missing",
      );
      expect(yield* code({ required: true, state: "delivered", files: [empty] })).toBe(
        "file_empty",
      );
      expect(
        yield* deliveredOf(done({ required: true, state: "delivered", files: [file] })),
      ).toEqual([{ path: file, size: 3 }]);
    }),
);

it.each([
  ["all, with the gone file", { finished: 4, unfinished: 2, missing: 1 }, true, true],
  ["all, but no gone file", { finished: 4, unfinished: 2, missing: 0 }, false, true],
  ["all, with two gone files", { finished: 4, unfinished: 2, missing: 2 }, false, false],
  ["one finished fewer", { finished: 3, unfinished: 2, missing: 1 }, false, false],
  ["one unfinished fewer", { finished: 4, unfinished: 1, missing: 0 }, false, false],
  ["nothing", undefined, false, false],
])(
  "an import that counts %s: whether that is all of 4 finished downloads, one of them gone, and 2 unfinished, and whether it is on an emulated machine",
  (_, came, all, emulated) => {
    const old = { finished: ["a", "b", "c", "d"], unfinished: ["e", "f"], missing: "d" };
    expect(allCounted(old, came, false)).toBe(all);
    expect(allCounted(old, came, true)).toBe(emulated);
  },
);
