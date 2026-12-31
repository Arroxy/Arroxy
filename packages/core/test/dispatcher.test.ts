import { expect, it } from "@effect/vitest";
import { Clock, Deferred, Duration, Effect, Fiber, Queue } from "effect";
import { TestClock } from "effect/testing";
import {
  type Answer,
  ChosenAt,
  type Lane,
  makeDispatcher,
  type Offered,
  type Reply,
} from "../src/dispatcher.ts";
import type { Hold, HoldReason, StepRef } from "../src/model.ts";
import { now } from "../src/time.ts";

const step = (task: string): StepRef => ({ task, epoch: 1, kind: "fetch" });

// The Dispatcher never reads a hold's code or params.
const hold = (
  coded: HoldReason,
  o: {
    readonly until?: number;
    readonly keys?: ReadonlyArray<string>;
    readonly tryNow?: boolean;
  } = {},
): Hold => ({
  ...coded,
  since: 0,
  ...(o.until === undefined ? {} : { until: o.until }),
  keys: o.keys ?? [],
  startNow: false,
  tryNow: o.tryNow ?? false,
});

const started: Offered = { _tag: "started" };

// A Dispatcher whose offers are answered by `answer` and recorded, in the
// order made, as each step's task.
const harness = (answer: (s: StepRef) => Offered = () => started) =>
  Effect.gen(function* () {
    const offered = yield* Queue.unbounded<string>();
    const d = yield* makeDispatcher((s) => Effect.as(Queue.offer(offered, s.task), answer(s)));
    const next = (n: number) =>
      Effect.forEach(Array.from({ length: n }), () => Queue.take(offered));
    // Readies every step held on one key, then wakes it: one pass offers
    // them all, in the Dispatcher's order.
    const readyAll = (
      steps: ReadonlyArray<readonly [task: string, turn: string, lane: Lane]>,
      key = "go",
    ) =>
      Effect.gen(function* () {
        for (const [task, turn, lane] of steps)
          yield* d.ready(step(task), {
            turn,
            lane,
            hold: hold({ code: "same_parts", params: { task: "other" } }, { keys: [key] }),
          });
        yield* d.wake(key);
      });
    return { d, next, readyAll };
  });

// The test clock with its wall time moved by `by` (µs) and its monotonic
// time not, as the computer's sleep moves them, or a clock set forward or
// back while the daemon runs.
const movable = Effect.map(Clock.clockWith(Effect.succeed), (base) => {
  const by = { us: 0 };
  const wall = () => base.currentTimeNanosUnsafe() + BigInt(by.us) * 1000n;
  const clock: Clock.Clock = {
    ...base,
    currentTimeNanosUnsafe: wall,
    currentTimeNanos: Effect.sync(wall),
    currentTimeMillisUnsafe: () => Number(wall() / 1_000_000n),
    currentTimeMillis: Effect.sync(() => Number(wall() / 1_000_000n)),
  };
  return { by, clock };
});

it.effect(
  "offers every held step again soon after the computer wakes or the wall clock jumps forward or back",
  () =>
    Effect.gen(function* () {
      for (const jump of [3_600_000_000, -3_600_000_000]) {
        const { by, clock } = yield* movable;
        yield* Effect.gen(function* () {
          const { d, next } = yield* harness(() => started);
          // Held until 10 minutes on: forward, its time has passed; back,
          // its owner answers it again as it lasts from now.
          yield* d.ready(step("timed"), {
            turn: "A",
            lane: "turn",
            hold: hold(
              { code: "cooldown", params: { site: "s" } },
              { until: (yield* now) + 600_000_000 },
            ),
          });
          yield* d.ready(step("keyed"), {
            turn: "A",
            lane: "turn",
            hold: hold({ code: "same_parts", params: { task: "other" } }, { keys: ["go"] }),
          });
          by.us += jump;
          yield* TestClock.adjust("1 minute");
          expect((yield* next(2)).toSorted()).toEqual(["keyed", "timed"]);
        }).pipe(Effect.provideService(Clock.Clock, clock));
      }
    }),
);

it.effect(
  "the steps in line are told in the order they then start in: Start now's first, then adds in turns, after one of them took its turn too",
  () =>
    Effect.gen(function* () {
      let open = false;
      const went: Array<string> = [];
      const all = yield* Deferred.make<void>();
      const d = yield* makeDispatcher((s) =>
        Effect.gen(function* () {
          if (!open && s.task !== "a1")
            return {
              _tag: "hold",
              hold: {
                ...hold({ code: "same_parts", params: { task: "other" } }, { keys: [s.task] }),
                line: s.task.endsWith("3") ? "site 2" : "site 1",
              },
            } as const;
          went.push(s.task);
          if (went.length === 9) yield* Deferred.succeed(all, undefined);
          return started;
        }),
      );
      for (const turn of ["a", "b", "c"])
        for (const order of [1, 2, 3]) {
          const s = step(`${turn}${order}`);
          yield* d.ready(s, { turn, lane: "turn", order });
          yield* d.offered(s, "1 minute");
        }
      yield* d.ready(step("c3"), { turn: "c", lane: "now" });
      yield* d.offered(step("c3"), "1 minute");
      const inLine = d.inLines().map((w) => w.step.task);
      expect(inLine).toHaveLength(8);
      open = true;
      yield* Effect.forEach(inLine.toReversed(), d.wake, { discard: true });
      yield* Deferred.await(all);
      expect(went).toEqual(["a1", ...inLine]);
      expect(inLine).toEqual(["c3", "b1", "c1", "a2", "b2", "c2", "a3", "b3"]);
    }),
);

// Bug: Start now on a download the pass had offered before waited until the
// pass had offered every other one, seconds with thousands waiting.
it.effect(
  "a step readied again while a pass runs is offered next, though the pass offered it before",
  () =>
    Effect.gen(function* () {
      const offered: Array<string> = [];
      const all = yield* Deferred.make<void>();
      const d: Effect.Success<ReturnType<typeof makeDispatcher>> = yield* makeDispatcher((s) =>
        Effect.gen(function* () {
          offered.push(s.task);
          if (s.task === "3") yield* d.ready(step("1"), { turn: "A", lane: "now" });
          if (offered.length === 10) yield* Deferred.succeed(all, undefined);
          return offered.length > 1 ? started : ({ _tag: "hold", hold: keyed("other") } as const);
        }),
      );
      for (let i = 1; i <= 9; i++)
        yield* d.ready(step(String(i)), { turn: "A", lane: "turn", order: i });
      yield* Deferred.await(all);
      expect(offered).toEqual(["1", "2", "3", "1", "4", "5", "6", "7", "8", "9"]);
    }),
);

// Bug: a site's turn that came up while a pass ran went to the step the pass
// had come to, so two playlists no longer took turns.
it.effect(
  "the turns of two sites that come up while a pass runs go to each one's steps in order, those the pass offered before first, and don't keep it from the steps behind them",
  () =>
    Effect.gen(function* () {
      const went: Array<string> = [];
      const all = yield* Deferred.make<number>();
      let offers = 0;
      const free: Record<string, number> = { r: 1_300_000, s: 1_000_000 };
      const d = yield* makeDispatcher((s) =>
        Effect.gen(function* () {
          offers++;
          const site = s.task[0]!;
          const next = free[site];
          if (next !== undefined) {
            // The site's turn comes up while this offer is under way.
            if (s.task.endsWith("51")) yield* TestClock.adjust("1 second");
            const at = yield* now;
            if (Math.min(at, (yield* ChosenAt).at ?? at) < next)
              return {
                _tag: "hold",
                hold: hold(
                  { code: "pacing", params: { site, cap: false } },
                  { until: next, keys: [`pacing:${site}`] },
                ),
              } as const;
            free[site] = at + 1_000_000;
          }
          // Of no site that spaces its requests, each of which takes a while.
          else yield* TestClock.adjust("600 millis");
          went.push(s.task);
          if (s.task === "last") yield* Deferred.succeed(all, offers);
          return started;
        }),
      );
      const many = (site: string) => Array.from({ length: 50 }, (_, i) => `${site}${i + 1}`);
      const steps = [...many("s"), ...many("r"), ..."abcdef", "s51", "r51", "last"];
      for (const [order, task] of steps.entries())
        yield* d.ready(step(task), { turn: "A", lane: "turn", order });
      const made = yield* Deferred.await(all);
      expect(went).toEqual(
        ["a", "b", "s1", "c", "r1", "d", "s2", "e", "r2", "f", "s3"].concat(
          // While s51 is offered, then while r51 is.
          ["s4", "r3", "s5", "r4", "last"],
        ),
      );
      // Each once, and for each turn the step that took it and the one behind.
      expect(made).toBeLessThanOrEqual(steps.length + 2 * 9);
    }),
);

// Bug: with thousands waiting for a site that spaces its requests, each of its
// turns asked it about every one, for seconds; and a Start now whose folder was
// looked at again first lost each turn to a link that needs no look.
it.effect(
  "of many steps held for one site's next turn only those at the front are offered at it, the others saying when the next comes, or that the site's cap holds them, and a Start now whose owner answers for it later keeps the turn",
  () =>
    Effect.gen(function* () {
      const went: Array<string> = [];
      let offers = 0;
      let next = 1_000_000;
      let woken = 0;
      let full = false;
      const d: Effect.Success<ReturnType<typeof makeDispatcher>> = yield* makeDispatcher(
        (s, found, reply) =>
          Effect.gen(function* () {
            offers++;
            const at = yield* now;
            const turn = next;
            if (full && at >= turn)
              return {
                _tag: "hold",
                hold: hold(
                  { code: "pacing", params: { site: "s", cap: true } },
                  { keys: ["pacing:s"] },
                ),
              } as const;
            if (at < turn) {
              // As the site does, once for each turn.
              if (woken !== turn)
                yield* Effect.forkDetach(
                  Effect.andThen(
                    Effect.sleep(Duration.micros(BigInt(turn - at))),
                    d.wake("pacing:s"),
                  ),
                );
              woken = turn;
              return {
                _tag: "hold",
                hold: {
                  ...hold(
                    { code: "pacing", params: { site: "s", cap: false } },
                    { until: turn, keys: ["pacing:s"] },
                  ),
                  wakes: true,
                },
              } as const;
            }
            if (s.task === "now" && found === undefined) {
              yield* Effect.forkDetach(
                Effect.andThen(
                  Effect.sleep("1 second"),
                  // Another pass begins before it answers.
                  Effect.andThen(d.wake("other"), reply({ _tag: "again", found: true })),
                ),
              );
              return waitAnswer;
            }
            next = at + 3_000_000;
            went.push(s.task);
            return started;
          }),
      );
      for (let order = 0; order < 100; order++)
        yield* d.ready(step(`${order}`), { turn: "A", lane: "turn", order });
      yield* d.ready(step("now"), { turn: "A", lane: "now" });
      yield* d.caughtUp([], "1 minute");
      const before = offers;
      // Each second's passes are over before the next begins.
      const pass = (seconds: number) =>
        Effect.repeat(Effect.andThen(TestClock.adjust("1 second"), d.caughtUp([], "1 minute")), {
          times: seconds - 1,
        });
      yield* pass(12);
      expect(went).toEqual(["now", "0", "1", "2"]);
      expect(offers - before).toBeLessThan(20);
      expect(d.lastHold(step("99"))?.until).toBe(next);
      full = true;
      yield* pass(3);
      for (const behind of ["3", "50", "99"])
        expect(d.lastHold(step(behind))?.params).toEqual({ site: "s", cap: true });
    }),
);

// Bug: a list whose first download waited for its account's hour read
// Downloading all that time, since only that one was told of the wait.
it.effect("a site's long wait that its first step in line meets is told to each behind it", () =>
  Effect.gen(function* () {
    const turns = [3_000_000, 40 * 60_000_000];
    const told = new Map<string, number>();
    const d: Effect.Success<ReturnType<typeof makeDispatcher>> = yield* makeDispatcher(
      () =>
        Effect.map(now, (at) => ({
          _tag: "hold",
          hold: {
            ...hold(
              { code: "pacing", params: { site: "s", cap: false } },
              { until: turns.find((t) => t > at)!, keys: ["pacing:s"] },
            ),
            wakes: true,
          },
        })),
      (s, record) =>
        Effect.andThen(
          record,
          Effect.sync(() => void told.set(s.task, d.lastHold(s)!.until!)),
        ),
    );
    for (let order = 0; order < 20; order++)
      yield* d.ready(step(`${order}`), { turn: "A", lane: "turn", order });
    yield* TestClock.adjust("3 seconds");
    yield* d.wake("pacing:s");
    yield* d.caughtUp([], "1 minute");
    expect(new Set(told.values())).toEqual(new Set([turns[1]]));
    expect(told.size).toBe(20);
  }),
);

// Bug: behind a site or a proxy that stayed silent, each download but the first
// went on showing the time of a check that was over, for up to five minutes.
it.effect(
  "each check of a silent site that fails tells every download that waits on it its next time",
  () =>
    Effect.gen(function* () {
      const shown = new Map<string, number | undefined>();
      let until = 60_000_000;
      const silent = () => ({
        ...hold({ code: "no_answer", params: { site: "s" } }, { until, keys: ["host"] }),
        wakes: true as const,
      });
      const d: Effect.Success<ReturnType<typeof makeDispatcher>> = yield* makeDispatcher(
        () => Effect.sync(() => ({ _tag: "hold", hold: silent() })),
        (s, record) =>
          Effect.andThen(
            record,
            Effect.sync(() => void shown.set(s.task, d.lastHold(s)?.until)),
          ),
      );
      for (const task of ["a", "b", "c"]) yield* d.ready(step(task), { turn: task, lane: "turn" });
      yield* d.caughtUp([], "1 minute");
      // Checked again as its time comes, a minute later each time; then ahead of
      // its time, for five minutes.
      for (const [after, next] of [
        ["1 minute", 120_000_000],
        ["1 minute", 180_000_000],
        ["30 seconds", 480_000_000],
      ] as const) {
        yield* TestClock.adjust(after);
        until = next;
        yield* d.wake("host");
        yield* d.caughtUp([], "1 minute");
        yield* TestClock.adjust("1 second");
        expect([...shown.values()]).toEqual([next, next, next]);
      }
    }),
);

// Bug: after a route change, a download whose proxy couldn't be used stayed
// held for good when another site's cooldown on the new route came first.
it.effect(
  "a woken key offers a step held on it alone though another step got a hold on it and a key of its own, and skips one held on the same keys as a hold it saw",
  () =>
    Effect.gen(function* () {
      const cooldown = (site: string) =>
        hold({ code: "cooldown", params: { site } }, { keys: ["route", `limit:${site}`] });
      const { d, next } = yield* harness((s) =>
        s.task.startsWith("a") ? { _tag: "hold", hold: cooldown("a") } : started,
      );
      for (const task of ["a1", "a2"])
        yield* d.ready(step(task), { turn: "A", lane: "turn", hold: cooldown("a") });
      yield* d.ready(step("b"), { turn: "A", lane: "turn", hold: keyed("route") });
      yield* d.wake("route");
      expect(yield* next(2)).toEqual(["a1", "b"]);
      // The same where the first says so only later, as a fetch does whose
      // folder is looked at first.
      const later = yield* scripted({ a: [Effect.succeed(waitAnswer)] });
      yield* later.d.ready(step("a"), { turn: "A", lane: "turn", hold: cooldown("a") });
      yield* later.d.ready(step("b"), { turn: "B", lane: "turn", hold: keyed("route") });
      yield* later.d.wake("route");
      expect(yield* later.next(2)).toEqual(["a", "b"]);
    }),
);

// Bug: a Resume of thousands let no one in for seconds while it offered them all.
it.effect("a pass over many steps lets others go on after every few offers", () =>
  Effect.gen(function* () {
    let offered = 0;
    const { readyAll } = yield* harness(() => {
      offered++;
      return { _tag: "hold", hold: keyed("never") };
    });
    const many = 500;
    const most = { inARow: 0 };
    const other = yield* Effect.forkChild(
      Effect.gen(function* () {
        for (let seen = 0; seen < many;) {
          yield* Effect.yieldNow;
          most.inARow = Math.max(most.inARow, offered - seen);
          seen = offered;
        }
      }),
    );
    yield* readyAll(Array.from({ length: many }, (_, i) => [`t${i}`, "A", "turn"] as const));
    yield* Fiber.join(other);
    expect(most.inARow).toBeLessThan(20);
  }),
);

// A Dispatcher whose offers each answer the next of their task's `answers`,
// running it first, then `started`; each offer is recorded, in the order
// made, as its step's task, and what it was given as found, by task;
// `answer` replies for a task's latest offer.
const scripted = (answers: Record<string, Array<Effect.Effect<Offered>>>) =>
  Effect.gen(function* () {
    const offered = yield* Queue.unbounded<string>();
    const found = new Map<string, unknown>();
    const replies = new Map<string, Reply>();
    const d = yield* makeDispatcher((s, f, reply) =>
      Effect.andThen(
        Effect.andThen(
          Effect.sync(() => {
            found.set(s.task, f);
            replies.set(s.task, reply);
          }),
          Queue.offer(offered, s.task),
        ),
        answers[s.task]?.shift() ?? Effect.succeed(started),
      ),
    );
    const answer = (task: string, a: Answer) => Effect.suspend(() => replies.get(task)!(a));
    const next = (n: number) =>
      Effect.forEach(Array.from({ length: n }), () => Queue.take(offered));
    // The offers made until `task`'s, which ends them.
    const upTo = (task: string) =>
      Effect.gen(function* () {
        const seen: Array<string> = [];
        while (seen.at(-1) !== task) seen.push(yield* Queue.take(offered));
        return seen;
      });
    return { d, next, upTo, found, answer, replies };
  });
const waitOn = (key: string): Offered => ({ _tag: "wait", key });
const waitAnswer: Offered = { _tag: "wait" };
const keyed = (key: string) =>
  hold({ code: "same_parts", params: { task: "other" } }, { keys: [key] });

it.effect(
  "a step whose offer answers wait on a key keeps showing its hold and is offered again once that key wakes, a wake made while it was offered included",
  () =>
    Effect.gen(function* () {
      const answers: Record<string, Array<Effect.Effect<Offered>>> = {};
      const { d, next } = yield* scripted(answers);
      const shown = keyed("k");
      answers["p"] = [Effect.succeed(waitOn("busy:p"))];
      yield* d.ready(step("p"), { turn: "A", lane: "turn", hold: shown });
      yield* d.wake("k");
      expect(yield* next(1)).toEqual(["p"]);
      // A step readied after it, with no hold, goes past it in the next pass.
      yield* d.ready(step("z"), { turn: "Z", lane: "turn" });
      expect(yield* next(1)).toEqual(["z"]);
      expect(d.lastHold(step("p"))).toEqual(shown);
      yield* d.wake("busy:p");
      expect(yield* next(1)).toEqual(["p"]);
      expect(d.isReady(step("p"))).toBe(false);

      // Its key woke while it was offered: offered again at once.
      answers["q"] = [Effect.as(d.wake("busy:q"), waitOn("busy:q"))];
      yield* d.ready(step("q"), { turn: "A", lane: "turn" });
      expect(yield* next(2)).toEqual(["q", "q"]);
    }),
);

it.effect(
  "a step whose offer answers wait without a key takes its owner's later answer as its offer's: again offers it once more with what its owner found, kept while that offer waits on a key, an answer given while it was still offered included, a hold whose key woke since that offer began offers it again still shown, and a reply for an offer before its last, or for a step withdrawn and readied again since, counts for nothing",
  () =>
    Effect.gen(function* () {
      const answers: Record<string, Array<Effect.Effect<Offered>>> = {};
      const { d, next, upTo, found, answer, replies } = yield* scripted(answers);
      const shown = keyed("k");
      answers["p"] = [Effect.succeed(waitAnswer)];
      yield* d.ready(step("p"), { turn: "A", lane: "turn", hold: shown });
      yield* d.wake("k");
      expect(yield* next(1)).toEqual(["p"]);
      expect(d.lastHold(step("p"))).toEqual(shown);
      yield* answer("p", { _tag: "again", found: "folder p" });
      expect(yield* next(1)).toEqual(["p"]);
      expect(found.get("p")).toBe("folder p");
      expect(d.isReady(step("p"))).toBe(false);

      // Found, then turned away on a key: the offer that key wakes has it.
      answers["o"] = [Effect.succeed(waitAnswer), Effect.succeed(waitOn("busy:o"))];
      yield* d.ready(step("o"), { turn: "O", lane: "now" });
      expect(yield* next(1)).toEqual(["o"]);
      yield* answer("o", { _tag: "again", found: "folder o" });
      expect(yield* next(1)).toEqual(["o"]);
      yield* d.ready(step("after o"), { turn: "After o", lane: "now" });
      expect(yield* upTo("after o")).toEqual(["after o"]);
      yield* d.wake("busy:o");
      expect(yield* next(1)).toEqual(["o"]);
      expect(found.get("o")).toBe("folder o");

      // Answered while its offer was still going on.
      answers["q"] = [Effect.as(answer("q", { _tag: "again", found: "folder q" }), waitAnswer)];
      yield* d.ready(step("q"), { turn: "Q", lane: "turn" });
      expect(yield* next(2)).toEqual(["q", "q"]);
      expect(found.get("q")).toBe("folder q");

      // `k` woke after its offer began, before the hold its owner met landed.
      let seen: Hold | undefined;
      answers["r"] = [
        Effect.as(d.wake("k"), waitAnswer),
        Effect.sync(() => (seen = d.lastHold(step("r")))).pipe(Effect.as(started)),
      ];
      yield* d.ready(step("r"), { turn: "R", lane: "now" });
      expect(yield* next(1)).toEqual(["r"]);
      // The pass `k`'s wake made has gone by.
      yield* d.ready(step("after r"), { turn: "After r", lane: "now" });
      expect(yield* upTo("after r")).toEqual(["after r"]);
      yield* answer("r", { _tag: "hold", hold: shown });
      expect(yield* next(1)).toEqual(["r"]);
      expect(seen).toEqual(shown);

      // Withdrawn, then readied again held: the answer meant for before.
      answers["u"] = [Effect.succeed(waitAnswer)];
      yield* d.ready(step("u"), { turn: "U", lane: "turn" });
      expect(yield* next(1)).toEqual(["u"]);
      yield* d.withdraw(step("u"));
      yield* d.ready(step("u"), { turn: "U", lane: "turn", hold: keyed("never") });
      yield* answer("u", { _tag: "ended" });
      expect(d.isReady(step("u"))).toBe(true);
      expect(d.lastHold(step("u"))).toEqual(keyed("never"));

      // Offered again, and waiting again: its first offer's reply.
      answers["v"] = [Effect.succeed(waitAnswer), Effect.succeed(waitAnswer)];
      yield* d.ready(step("v"), { turn: "V", lane: "now" });
      expect(yield* next(1)).toEqual(["v"]);
      const first = replies.get("v")!;
      yield* answer("v", { _tag: "again", found: "folder v" });
      expect(yield* next(1)).toEqual(["v"]);
      yield* first({ _tag: "ended" });
      yield* d.ready(step("after v"), { turn: "After v", lane: "now" });
      expect(yield* upTo("after v")).toEqual(["after v"]);
      expect(d.isReady(step("v"))).toBe(true);
    }),
);

it.effect(
  "while a woken step waits for its owner's answer, the other steps held on that key wait behind it: the same hold again leaves them held, and any other answer offers the next",
  () =>
    Effect.gen(function* () {
      const answers: Record<string, Array<Effect.Effect<Offered>>> = {};
      const { d, next, upTo, answer } = yield* scripted(answers);
      const slot = keyed("slot");
      answers["x"] = [Effect.succeed(waitAnswer), Effect.succeed(waitAnswer)];
      // The slot `x` took is never free for `y`.
      answers["y"] = Array.from({ length: 5 }, () =>
        Effect.succeed<Offered>({ _tag: "hold", hold: slot }),
      );
      for (const task of ["x", "y", "w"])
        yield* d.ready(step(task), { turn: task, lane: "turn", hold: slot });
      yield* d.wake("slot");
      // The slot woke once: `x` takes the look, `y` and `w` aren't offered.
      expect(yield* next(1)).toEqual(["x"]);
      yield* d.ready(step("s1"), { turn: "s1", lane: "turn" });
      expect(yield* next(1)).toEqual(["s1"]);
      // Its look found the slot taken again: the others stay held.
      yield* answer("x", { _tag: "hold", hold: slot });
      yield* d.ready(step("s2"), { turn: "s2", lane: "turn" });
      expect(yield* next(1)).toEqual(["s2"]);
      // The slot wakes again; this time `x` starts once looked at, and the
      // next held on the slot is offered, which finds it taken: `w` waits.
      yield* d.wake("slot");
      expect(yield* next(1)).toEqual(["x"]);
      yield* answer("x", { _tag: "again", found: undefined });
      expect(yield* next(2)).toEqual(["x", "y"]);
      yield* d.ready(step("s3"), { turn: "s3", lane: "turn" });
      expect(yield* upTo("s3")).not.toContain("w");
      expect(d.lastHold(step("w"))).toEqual(slot);
    }),
);

it.effect(
  "while a step in its turn waits for its owner's answer, its turn key's steps ordered after it wait behind it, those whose key wakes meanwhile included, while those ordered before it and other keys' go, and once it answers they go in order, past a next step of the turn that waits too",
  () =>
    Effect.gen(function* () {
      const answers: Record<string, Array<Effect.Effect<Offered>>> = {
        a1: [Effect.succeed(waitAnswer)],
        a2: [Effect.succeed(waitAnswer)],
      };
      const { d, next, upTo, answer } = yield* scripted(answers);
      yield* d.ready(step("a1"), { turn: "A", lane: "turn", order: 0 });
      yield* d.ready(step("a2"), { turn: "A", lane: "turn", order: 1 });
      yield* d.ready(step("a3"), { turn: "A", lane: "turn", order: 2, hold: keyed("k") });
      yield* d.ready(step("b1"), { turn: "B", lane: "turn" });
      yield* d.ready(step("z"), { turn: "Z", lane: "turn" });
      expect(yield* next(3)).toEqual(["a1", "b1", "z"]);
      // Its list's walk, say, which comes before it.
      yield* d.ready(step("a0"), { turn: "A", lane: "turn", order: -1 });
      expect(yield* next(1)).toEqual(["a0"]);
      yield* d.wake("k");
      yield* d.ready(step("z2"), { turn: "Z2", lane: "turn" });
      expect(yield* next(1)).toEqual(["z2"]);
      yield* answer("a1", { _tag: "again", found: undefined });
      // `a2` waits too, past the pass the woken key's replay makes.
      expect(yield* next(2)).toEqual(["a1", "a2"]);
      yield* d.ready(step("z3"), { turn: "Z3", lane: "turn" });
      expect(yield* upTo("z3")).toEqual(["z3"]);
      yield* answer("a2", { _tag: "again", found: undefined });
      expect(yield* next(2)).toEqual(["a2", "a3"]);

      // Keys woken behind `c1`, replayed once it goes on, which `c2`, lifted
      // by one of them, waits on in turn: `c3` takes the other after it.
      answers["c1"] = [Effect.succeed(waitAnswer)];
      answers["c2"] = [Effect.succeed(waitAnswer)];
      yield* d.ready(step("c1"), { turn: "C", lane: "turn", order: 0 });
      yield* d.ready(step("c2"), { turn: "C", lane: "turn", order: 1, hold: keyed("j") });
      yield* d.ready(step("c3"), { turn: "C", lane: "turn", order: 2, hold: keyed("k2") });
      expect(yield* next(1)).toEqual(["c1"]);
      yield* d.wake("j");
      yield* d.wake("k2");
      yield* d.ready(step("z4"), { turn: "Z4", lane: "turn" });
      expect(yield* upTo("z4")).toEqual(["z4"]);
      yield* answer("c1", { _tag: "again", found: undefined });
      expect(yield* next(2)).toEqual(["c1", "c2"]);
      yield* d.ready(step("z5"), { turn: "Z5", lane: "turn" });
      expect(yield* upTo("z5")).toEqual(["z5"]);
      yield* answer("c2", { _tag: "again", found: undefined });
      expect(yield* next(2)).toEqual(["c2", "c3"]);
    }),
);

// Bug: a list waiting for its answer filled in its 97 shown entries in the
// question lane, ahead of every turn, so a link added meanwhile waited 7.7
// minutes for a turn of the site's spacing.  The look-ups that fill in a
// list's question take turns with the turn keys as one key of their own,
// while a step that opens a question still goes first.
it.effect(
  "a list's look-ups that fill in its question take turns with the turn keys, as one key per add that no waiting step of its add holds back, so a new add's step goes next, a burst of another add's steps lets them through every other turn, and a step that opens a question goes first",
  () =>
    Effect.gen(function* () {
      // The site's spacing: one start each time its key wakes, every other
      // offer held on it again.
      const spacing = hold(
        { code: "pacing", params: { site: "youtube", cap: false } },
        { keys: ["go"] },
      );
      let turns = 0;
      const startedQ = yield* Queue.unbounded<string>();
      // `own`, a step of the list's own add in its turn, waits on its owner.
      const d = yield* makeDispatcher((s) =>
        s.task === "own"
          ? Effect.succeed({ _tag: "wait" } as const)
          : turns > 0
            ? Effect.as(
                Effect.andThen(
                  Effect.sync(() => void turns--),
                  Queue.offer(startedQ, s.task),
                ),
                started,
              )
            : Effect.succeed({ _tag: "hold", hold: spacing } as const),
      );
      const turn = Effect.gen(function* () {
        turns = 1;
        yield* d.wake("go");
        return yield* Queue.take(startedQ);
      });
      const fill = (task: string, turn: string, order: number) =>
        d.ready(step(task), { turn, lane: "question", fills: true, order, hold: spacing });
      for (const [i, f] of ["f1", "f2", "f3", "f4"].entries()) yield* fill(f, "list", i + 1);
      for (const b of ["b1", "b2", "b3", "b4"])
        yield* d.ready(step(b), { turn: "big", lane: "turn", hold: spacing });
      yield* d.ready(step("paste"), { turn: "look", lane: "question", hold: spacing });
      const order: Array<string> = [];
      for (let i = 0; i < 3; i++) order.push(yield* turn);
      expect(order).toEqual(["paste", "f1", "b1"]);
      yield* d.ready(step("add"), { turn: "new", lane: "turn", hold: spacing });
      for (let i = 0; i < 5; i++) order.push(yield* turn);
      expect(order.slice(3)).toEqual(["add", "f2", "b2", "f3", "b3"]);
      yield* d.ready(step("own"), { turn: "list", lane: "turn", order: 0, hold: spacing });
      order.push(yield* turn);
      expect(order.slice(8)).toEqual(["f4"]);
      // Another list's fill-ins take turns of their own.
      for (const [i, f] of ["f5", "f6"].entries()) yield* fill(f, "list", i + 5);
      for (const g of ["g1", "g2"]) yield* fill(g, "list2", 1);
      for (let i = 0; i < 5; i++) order.push(yield* turn);
      expect(order.slice(9)).toEqual(["g1", "b4", "f5", "g2", "f6"]);
    }),
);

// An owner keeps what its look found across a hold that lifts soon, as
// Tasks does a work folder across the site's spacing.
it.effect(
  "a hold that keeps what the offer was given gives it to the step's next offer, and an answer that doesn't keep it takes it away",
  () =>
    Effect.gen(function* () {
      const answers: Record<string, Array<Effect.Effect<Offered>>> = {};
      const { d, next, found, answer } = yield* scripted(answers);
      const shown = keyed("k");
      answers["s"] = [
        Effect.succeed(waitAnswer),
        Effect.succeed<Offered>({ _tag: "hold", hold: shown, found: "folder" }),
        Effect.succeed<Offered>({ _tag: "hold", hold: shown }),
      ];
      yield* d.ready(step("s"), { turn: "A", lane: "turn" });
      expect(yield* next(1)).toEqual(["s"]);
      yield* answer("s", { _tag: "again", found: "folder" });
      expect(yield* next(1)).toEqual(["s"]);
      expect(found.get("s")).toBe("folder");
      yield* d.wake("k");
      expect(yield* next(1)).toEqual(["s"]);
      expect(found.get("s")).toBe("folder");
      yield* d.wake("k");
      expect(yield* next(1)).toEqual(["s"]);
      expect(found.get("s")).toBeUndefined();
    }),
);

// A write that readies a step answers after its offer (front.ts, `edit`),
// and never waits on a dispatcher that doesn't offer it.
it.effect(
  "offered waits for a ready step's next answer, its owner's later one when its offer answers wait, and no longer than its limit, and returns at once for a step not ready or held",
  () =>
    Effect.gen(function* () {
      const gate = yield* Deferred.make<void>();
      const looking = yield* Deferred.make<Reply>();
      const d = yield* makeDispatcher((s, _found, reply) =>
        s.task === "first"
          ? Effect.as(Deferred.await(gate), started)
          : s.task === "looked"
            ? Effect.as(Deferred.succeed(looking, reply), { _tag: "wait" } as const)
            : Effect.succeed(started),
      );
      yield* d.offered(step("none"), "2 seconds");
      yield* d.ready(step("held"), {
        turn: "A",
        lane: "turn",
        hold: hold({ code: "same_parts", params: { task: "other" } }, { keys: ["go"] }),
      });
      yield* d.offered(step("held"), "2 seconds");
      // The pass offers `first` and waits on it: `second`, readied behind
      // it, isn't offered until it ends.
      yield* d.ready(step("first"), { turn: "A", lane: "now" });
      yield* d.ready(step("second"), { turn: "B", lane: "now" });
      const waited = yield* Effect.forkChild(d.offered(step("second"), "2 seconds"));
      yield* TestClock.adjust("1 second");
      expect(waited.pollUnsafe()).toBeUndefined();
      yield* TestClock.adjust("1 second");
      yield* Fiber.join(waited);
      // Offered, it is told at once.
      const told = yield* Effect.forkChild(d.offered(step("second"), "1 minute"));
      yield* Deferred.succeed(gate, undefined);
      yield* Fiber.join(told);
      expect(d.isReady(step("second"))).toBe(false);
      // Its offer answered wait: told once its owner answers, here a hold.
      yield* d.ready(step("looked"), { turn: "C", lane: "now" });
      const looked = yield* Effect.forkChild(d.offered(step("looked"), "1 minute"));
      const reply = yield* Deferred.await(looking);
      yield* TestClock.adjust("30 seconds");
      expect(looked.pollUnsafe()).toBeUndefined();
      yield* reply({
        _tag: "hold",
        hold: hold({ code: "same_parts", params: { task: "other" } }, { keys: ["go"] }),
      });
      yield* Fiber.join(looked);
    }),
);

it.effect(
  "offered is told when its step is withdrawn while offered, and returns at once for a step behind one of its turn key whose offer answered wait",
  () =>
    Effect.gen(function* () {
      const slow = yield* Deferred.make<void>();
      const slowAsked = yield* Deferred.make<void>();
      const later = yield* Deferred.make<void>();
      const d = yield* makeDispatcher((s) =>
        s.task === "slow"
          ? Effect.as(
              Effect.andThen(Deferred.succeed(slowAsked, undefined), Deferred.await(slow)),
              started,
            )
          : s.task === "head"
            ? Effect.succeed<Offered>({ _tag: "wait" })
            : s.task === "later"
              ? Effect.as(Deferred.succeed(later, undefined), started)
              : Effect.succeed(started),
      );
      yield* d.ready(step("slow"), { turn: "D", lane: "now" });
      yield* Deferred.await(slowAsked);
      const withdrawn = yield* Effect.forkChild(d.offered(step("slow"), "1 minute"), {
        startImmediately: true,
      });
      yield* d.withdraw(step("slow"));
      yield* Fiber.join(withdrawn);
      yield* Deferred.succeed(slow, undefined);
      yield* d.ready(step("head"), { turn: "W", lane: "turn", order: 0 });
      yield* d.ready(step("behind"), { turn: "W", lane: "turn", order: 1 });
      // Another key's step, offered after the head's: its wait is recorded by then.
      yield* d.ready(step("later"), { turn: "L", lane: "turn" });
      yield* Deferred.await(later);
      yield* d.offered(step("behind"), "1 minute");
      expect(d.isReady(step("behind"))).toBe(true);
    }),
);

it.effect(
  "two adds whose first downloads wait for different things are each looked at once as both may go, never in turns without end",
  () =>
    Effect.gen(function* () {
      const offers: Array<string> = [];
      const holds: Record<string, Hold> = { a: keyed("slot"), b: keyed("site") };
      const d = yield* makeDispatcher((s, _found, reply) => {
        offers.push(s.task);
        // Its folder is looked at beside the pass, and then it is held as before;
        // a look that never ends stops a Dispatcher that would go on for ever.
        return offers.length > 20
          ? Effect.succeed(waitAnswer)
          : Effect.as(
              Effect.forkDetach(
                Effect.andThen(
                  Effect.sleep("10 millis"),
                  reply({ _tag: "hold", hold: holds[s.task]! }),
                ),
              ),
              waitAnswer,
            );
      });
      yield* d.ready(step("a"), { turn: "A", lane: "turn", hold: holds["a"]! });
      yield* d.ready(step("b"), { turn: "B", lane: "turn", hold: holds["b"]! });
      yield* Effect.andThen(d.wake("slot"), d.wake("site"));
      // Each look that ends lets a pass run, which may begin the next.
      yield* Effect.forEach(Array.from({ length: 30 }), () => TestClock.adjust("10 millis"));
      expect(offers).toEqual(["a", "b"]);
    }),
);

// A Dispatcher whose offers wait for the answer the test gives each step
// (`answer`), but a step's first ones, which `first` answers.
const answered = (first: { readonly [task: string]: ReadonlyArray<Effect.Effect<Offered>> } = {}) =>
  Effect.gen(function* () {
    const offers: Array<string> = [];
    const replies = new Map<string, Parameters<Parameters<typeof makeDispatcher>[0]>[2]>();
    const d = yield* makeDispatcher((s, _found, reply) =>
      Effect.suspend(() => {
        offers.push(s.task);
        replies.set(s.task, reply);
        const nth = offers.filter((o) => o === s.task).length - 1;
        return first[s.task]?.[nth] ?? Effect.succeed(waitAnswer);
      }),
    );
    // As long as it takes the passes one thing sets off to end.
    const rest = Effect.forEach(Array.from({ length: 10 }), () => TestClock.adjust("10 millis"), {
      discard: true,
    });
    type A = Parameters<NonNullable<ReturnType<typeof replies.get>>>[0];
    const answer = (task: string, a: A) =>
      Effect.andThen(
        Effect.suspend(() => replies.get(task)!(a)),
        rest,
      );
    return { d, offers, rest, answer };
  });

it.effect(
  "two steps that wait for the same drive, each looked at as it changes, are offered again once for it, never in turns without end",
  () =>
    Effect.gen(function* () {
      const { d, offers, rest, answer } = yield* answered();
      const away = keyed("mounts");
      yield* d.ready(step("a"), { turn: "A", lane: "turn", hold: away });
      yield* d.ready(step("b"), { turn: "B", lane: "turn", hold: away });
      yield* Effect.andThen(d.reoffer(step("a")), rest);
      yield* Effect.andThen(d.reoffer(step("b")), rest);
      yield* Effect.andThen(d.wake("mounts"), rest);
      for (let i = 0; i < 10; i++) {
        yield* answer("a", { _tag: "hold", hold: away });
        yield* answer("b", { _tag: "hold", hold: away });
      }
      expect(offers.length).toBeLessThan(8);
    }),
);

it.effect(
  "two downloads of one video whose site has no place come to rest, each held on its site, though each claims the video as it is looked at and lets it go again",
  () =>
    Effect.gen(function* () {
      // One goes signed in, one signed out, so each waits in a line of its own.
      const site = (task: string) =>
        hold(
          { code: "same_parts", params: { task: "other" } },
          { keys: [`line ${task}`, "route"] },
        );
      const offers: Array<string> = [];
      let claim: string | undefined;
      const h: { d?: Effect.Success<ReturnType<typeof makeDispatcher>> } = {};
      const d = yield* makeDispatcher((s, found, reply) =>
        Effect.gen(function* () {
          offers.push(s.task);
          // One that would go on for ever is stopped, so that the test ends.
          if (offers.length > 100) return waitAnswer;
          if (found !== undefined) {
            // The other's look ends while this one asks its site.
            yield* Effect.sleep("10 millis");
            claim = undefined;
            yield* h.d!.wake("making");
            return { _tag: "hold", hold: site(s.task) } as const;
          }
          yield* Effect.forkDetach(
            Effect.gen(function* () {
              yield* Effect.sleep("10 millis");
              if (claim !== undefined && claim !== s.task)
                return yield* reply({ _tag: "hold", hold: keyed("making") });
              claim = s.task;
              yield* reply({ _tag: "again", found: "folder" });
            }),
          );
          return waitAnswer;
        }),
      );
      h.d = d;
      for (const task of ["a", "b"])
        yield* d.ready(step(task), { turn: task, lane: "turn", hold: site(task) });
      yield* d.wake("route");
      yield* Effect.forEach(Array.from({ length: 300 }), () => TestClock.adjust("10 millis"));
      expect(offers.length).toBeLessThan(10);
      for (const task of ["a", "b"]) expect(d.lastHold(step(task))).toEqual(site(task));
    }),
);

it.effect(
  "a key that wakes while one step is offered still brings the next step held on it, once the first is held again and then on something else",
  () =>
    Effect.gen(function* () {
      const h: { d?: Effect.Success<ReturnType<typeof makeDispatcher>> } = {};
      const { d, offers, rest, answer } = yield* answered({
        b: [
          Effect.as(
            Effect.suspend(() => h.d!.wake("slot")),
            waitAnswer,
          ),
          Effect.succeed({ _tag: "hold", hold: keyed("site") }),
        ],
      });
      h.d = d;
      yield* d.ready(step("b"), { turn: "B", lane: "turn", hold: keyed("slot") });
      yield* d.ready(step("c"), { turn: "C", lane: "turn", hold: keyed("slot") });
      yield* Effect.andThen(d.reoffer(step("b")), rest);
      yield* answer("b", { _tag: "hold", hold: keyed("slot") });
      expect(offers).toContain("c");
    }),
);

it.effect(
  "of two steps held on one key that woke, the second goes once the first, held on it again, starts, is withdrawn or waits for something else, and at once where Try now passes what holds the first",
  () =>
    Effect.gen(function* () {
      const key = keyed("route");
      const same = { _tag: "hold", hold: key } as const;
      const leaves: ReadonlyArray<readonly [string, Answer | undefined]> = [
        ["starts", { _tag: "started" }],
        ["is withdrawn", undefined],
        ["waits for something else", { _tag: "hold", hold: keyed("site") }],
      ];
      // Whether the first was looked at away from its offer, or answered at once.
      for (const first of [{ a: [Effect.succeed<Offered>(same)] }, {}])
        for (const [how, leave] of leaves) {
          const { d, offers, rest, answer } = yield* answered(first);
          yield* d.ready(step("a"), { turn: "A", lane: "turn", hold: key });
          yield* d.ready(step("b"), { turn: "B", lane: "turn", hold: key });
          yield* Effect.andThen(d.wake("route"), rest);
          // How another's run just ended says nothing of what an offer meets now.
          const since = (yield* now) + 1;
          yield* d.ready(step("ran"), { turn: "R", lane: "turn", hold: { ...key, since } });
          if (first.a === undefined) yield* answer("a", same);
          expect(offers, how).toEqual(["a"]);
          if (leave === undefined)
            yield* Effect.andThen(d.withdraw(step("a")), TestClock.adjust("30 seconds"));
          else {
            yield* Effect.andThen(d.reoffer(step("a")), rest);
            yield* answer("a", leave);
          }
          expect(offers.at(-1), how).toBe("b");
        }
      const { d, offers, rest, answer } = yield* answered();
      const passes = hold(
        { code: "same_parts", params: { task: "other" } },
        { keys: ["route"], tryNow: true },
      );
      yield* d.ready(step("a"), { turn: "A", lane: "turn", hold: passes });
      yield* d.ready(step("b"), { turn: "B", lane: "turn", hold: passes });
      yield* Effect.andThen(d.wake("route"), rest);
      yield* answer("a", { _tag: "hold", hold: passes });
      yield* answer("b", { _tag: "hold", hold: passes });
      expect(offers).toEqual(["a", "b"]);
    }),
);

it.effect(
  "a key that wakes while two steps of an add are looked at one after another still brings the add's third, held on it",
  () =>
    Effect.gen(function* () {
      const gate = yield* Deferred.make<void>();
      const { d, offers, rest, answer } = yield* answered({
        gate: [Effect.as(Deferred.await(gate), started)],
        third: [Effect.succeed(started)],
      });
      const add = { turn: "A", lane: "turn" as const };
      yield* d.ready(step("first"), { ...add, order: 0 });
      yield* d.ready(step("second"), { ...add, order: 1 });
      yield* d.ready(step("third"), { ...add, order: 2, hold: keyed("k") });
      yield* rest;
      yield* Effect.andThen(d.wake("k"), rest);
      // The first ends while a pass is under way, so that pass comes to the second.
      yield* d.ready(step("gate"), { turn: "G", lane: "now" });
      yield* rest;
      yield* answer("first", { _tag: "ended" });
      yield* Effect.andThen(Deferred.succeed(gate, undefined), rest);
      yield* answer("second", { _tag: "ended" });
      expect(offers).toEqual(["first", "gate", "second", "third"]);
    }),
);

// A clock whose sleeps end on whole milliseconds, a fraction early, as
// Node's timers do.
const wholeMillis = Effect.map(Clock.clockWith(Effect.succeed), (base): Clock.Clock => ({
  ...base,
  sleep: (d) => base.sleep(Duration.millis(Math.max(1, Math.trunc(Duration.toMillis(d))))),
}));

it.effect(
  "offers the steps held until one moment in their order, whichever of their timers fires first",
  () =>
    Effect.gen(function* () {
      const clock = yield* wholeMillis;
      yield* Effect.gen(function* () {
        const { d, next } = yield* harness();
        const paced = {
          turn: "A",
          lane: "turn" as const,
          hold: hold(
            { code: "pacing", params: { site: "s", cap: false } },
            { until: (yield* now) + 79_300, keys: ["pacing:s"] },
          ),
        };
        yield* d.ready(step("first"), { ...paced, order: 1 });
        // Set later, its timer is cut shorter and fires first.
        yield* TestClock.adjust(Duration.micros(18_700n));
        yield* d.ready(step("second"), { ...paced, order: 2 });
        yield* TestClock.adjust(Duration.micros(60_000n));
        yield* TestClock.adjust("2 millis");
        expect(yield* next(2)).toEqual(["first", "second"]);
      }).pipe(Effect.provideService(Clock.Clock, clock));
    }),
);
