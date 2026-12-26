// The speed limit shared out among running downloads, on a clock the test
// moves: each download here fetches as fast as its site and its share let it,
// and reports once a second, as the add-on in the real tools does.

import { expect, it } from "@effect/vitest";
import { Effect, Fiber, Stream } from "effect";
import { TestClock } from "effect/testing";
import { makeShares, type Share } from "../src/shares.ts";

const LIMIT = 900_000;

// A download whose site gives `site` bytes a second at most, and what it got.
const downloading = (share: Share, site: number) => {
  const run = { got: 0, rate: Infinity };
  const follow = Stream.runForEach(share.rate.changes, (rate) =>
    Effect.sync(() => void (run.rate = rate ?? Infinity)),
  );
  const fetch = Effect.forever(
    Effect.gen(function* () {
      let bytes = 0;
      let waited = false;
      for (let i = 0; i < 10; i++) {
        waited ||= run.rate < site;
        bytes += Math.min(run.rate, site) / 10;
        run.got += Math.min(run.rate, site) / 10;
        yield* Effect.sleep("100 millis");
      }
      yield* share.used({ bytes, waited });
    }),
  );
  return Effect.map(
    Effect.andThen(
      share.rate.get,
      Effect.forkChild(Effect.all([follow, fetch], { concurrency: "unbounded" })),
    ),
    (fiber) => ({
      got: () => run.got,
      ended: Effect.andThen(Fiber.interrupt(fiber), share.leave),
    }),
  );
};

it.effect(
  "the running downloads together use the whole speed limit and never more: one alone gets all of it, what a slow one leaves goes to the others, and one that says nothing is counted",
  () =>
    Effect.gen(function* () {
      let limit: number | undefined = LIMIT;
      const shares = makeShares(() => ({ limit, slots: 3 }));
      const begin = (site: number) =>
        Effect.flatMap(shares.join, (share) => downloading(share, site));
      type Run = Effect.Success<ReturnType<typeof begin>>;
      // What each gets a second, over 10 s, once the shares have settled.
      const speeds = (runs: ReadonlyArray<Run>) =>
        Effect.gen(function* () {
          yield* TestClock.adjust("8 seconds");
          const before = runs.map((r) => r.got());
          yield* TestClock.adjust("10 seconds");
          return runs.map((r, i) => (r.got() - before[i]!) / 10);
        });
      const near = (x: number) => [x * 0.95, x * 1.05] as const;
      const within = (x: number, [low, high]: readonly [number, number]) => {
        expect(x).toBeGreaterThanOrEqual(low);
        expect(x).toBeLessThanOrEqual(high);
      };
      const sum = (xs: ReadonlyArray<number>) => xs.reduce((a, b) => a + b, 0);

      const fast = yield* begin(5_000_000);
      within((yield* speeds([fast]))[0]!, near(LIMIT));

      const slow = yield* begin(100_000);
      const [f, s] = yield* speeds([fast, slow]);
      within(s!, near(100_000));
      within(f! + s!, near(LIMIT));

      // Past the slots, as Start now's.
      const more = [yield* begin(5_000_000), yield* begin(5_000_000)];
      const four = yield* speeds([fast, slow, ...more]);
      within(sum(four), near(LIMIT));
      within(four[0]!, near(four[2]!));

      // One whose tool can't say what it uses keeps what it began with, whatever the limit is then.
      const silent = yield* shares.join;
      expect(yield* silent.rate.get).toBe(LIMIT / 5);
      within(sum(yield* speeds([fast, slow, ...more])), near((LIMIT * 4) / 5));
      limit = (LIMIT * 2) / 3;
      yield* shares.moved;
      within(sum(yield* speeds([fast, slow, ...more])), near((LIMIT * 2) / 3 - LIMIT / 5));
      expect(yield* silent.stays).toBe(true);
      yield* silent.leave;

      // Nor do those that take all of a lower limit stop the others.
      limit = LIMIT;
      const three = [yield* shares.join, yield* shares.join, yield* shares.join];
      for (const s of three) yield* s.rate.get;
      limit = LIMIT / 4;
      yield* shares.moved;
      for (const got of yield* speeds([fast, ...more])) expect(got).toBeGreaterThan(LIMIT / 100);
      for (const s of three) yield* s.leave;

      limit = LIMIT / 3;
      yield* shares.moved;
      within(sum(yield* speeds([fast, slow, ...more])), near(LIMIT / 3));
      for (const r of [slow, ...more]) yield* r.ended;
      within((yield* speeds([fast]))[0]!, near(LIMIT / 3));

      limit = undefined;
      yield* shares.moved;
      within((yield* speeds([fast]))[0]!, near(5_000_000));
      yield* fast.ended;
    }),
);
