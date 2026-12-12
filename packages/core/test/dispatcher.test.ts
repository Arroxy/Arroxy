import { expect, it } from "@effect/vitest";
import { Clock, Deferred, Effect, Queue } from "effect";
import { TestClock } from "effect/testing";
import { type Dispatcher, type Lane, makeDispatcher, type Offered } from "../src/dispatcher.ts";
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

const slotHold = hold(
  { code: "slot", params: { resource: "network" } },
  { keys: ["slot:network"] },
);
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

// Network slots the test sets: a step starts while one is free.
const slots = (free: { n: number }) => () => {
  if (free.n === 0) return { _tag: "hold", hold: slotHold } as const;
  free.n--;
  return started;
};

it.effect("offers the now lane first, then the question lane, then turns", () =>
  Effect.gen(function* () {
    const { next, readyAll } = yield* harness();
    yield* readyAll([
      ["t1", "A", "turn"],
      ["q1", "A", "question"],
      ["n1", "A", "now"],
    ]);
    expect(yield* next(3)).toEqual(["n1", "q1", "t1"]);
  }),
);

it.effect(
  "offers in the question lane the steps that open a question before those that fill one in",
  () =>
    Effect.gen(function* () {
      const { d, next } = yield* harness();
      const wait = hold({ code: "same_parts", params: { task: "other" } }, { keys: ["go"] });
      yield* d.ready(step("fill"), { turn: "A", lane: "question", hold: wait, fills: true });
      yield* d.ready(step("open"), { turn: "B", lane: "question", hold: wait });
      yield* d.wake("go");
      expect(yield* next(2)).toEqual(["open", "fill"]);
    }),
);

it.effect("offers first the turn key whose last turn is oldest", () =>
  Effect.gen(function* () {
    const { next, readyAll } = yield* harness();
    yield* readyAll([
      ["a1", "A", "turn"],
      ["b1", "B", "turn"],
    ]);
    expect(yield* next(2)).toEqual(["a1", "b1"]);
    // B's turn is newer than A's, so A goes first though b2 was readied first.
    yield* readyAll(
      [
        ["b2", "B", "turn"],
        ["a2", "A", "turn"],
      ],
      "go2",
    );
    expect(yield* next(2)).toEqual(["a2", "b2"]);
  }),
);

it.effect("gives a key that never had a turn the next turn", () =>
  Effect.gen(function* () {
    const free = { n: 1 };
    const { d, next, readyAll } = yield* harness(slots(free));
    yield* readyAll([
      ["a1", "A", "turn"],
      ["a2", "A", "turn"],
    ]);
    expect(yield* next(2)).toEqual(["a1", "a2"]); // a2 waits for a slot
    yield* d.ready(step("b1"), { turn: "B", lane: "turn" });
    expect(yield* next(1)).toEqual(["b1"]); // and so does b1
    free.n = 1;
    yield* d.wake("slot:network");
    expect(yield* next(2)).toEqual(["b1", "a2"]);
    expect(d.isReady(step("b1"))).toBe(false);
    expect(d.isReady(step("a2"))).toBe(true);
  }),
);

it.effect(
  "rotates turns within one pass: a key that never had a turn goes before a second step of one that just had it",
  () =>
    Effect.gen(function* () {
      const { d, next, readyAll } = yield* harness(slots({ n: 2 }));
      yield* readyAll([
        ["a1", "A", "turn"],
        ["a2", "A", "turn"],
        ["b1", "B", "turn"],
      ]);
      expect(yield* next(3)).toEqual(["a1", "b1", "a2"]);
      expect(d.isReady(step("b1"))).toBe(false);
    }),
);

// Bug: a pass sorted every ready step again before each offer, so one over
// 10,000 newly readied steps, as a List all answer makes, cost billions of
// comparisons and stalled the core for minutes.  The default time limit is
// the check: both orders are the same, and n is sized so the old pass takes
// minutes where the fixed one takes a tenth of a second.
it.effect("offers 10,000 steps readied at once in one pass without stalling", () =>
  Effect.gen(function* () {
    const { next, readyAll } = yield* harness();
    const n = 10_000;
    yield* readyAll(Array.from({ length: n }, (_, i) => [`s${i}`, `k${i % 100}`, "turn"] as const));
    const got = yield* next(n);
    // Each of the 100 keys takes a turn in arrival order, then again.
    expect(got.slice(0, 101)).toEqual([...Array.from({ length: 100 }, (_, i) => `s${i}`), "s100"]);
    expect(new Set(got).size).toBe(n);
  }),
);

// The order dispatcher.ts gives, over steps readied (some
// redoing a turn, in any lane) and reoffered while a pass offers others, where a pass keeps its order
// between offers and places such steps in it: seeded, hand-made.
it.effect(
  "offers by the documented order whatever is readied, redone or reoffered during a pass",
  () =>
    Effect.gen(function* () {
      for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
        let r = seed;
        const rand = (n: number) => {
          r = (r * 1103515245 + 12345) % 2147483648;
          return Math.floor((r / 2147483648) * n);
        };
        interface M {
          readonly task: string;
          readonly lane: Lane;
          readonly fills: boolean;
          readonly turn: string;
          readonly order: number;
          readonly seq: number;
          readonly redo: boolean;
          lifted: boolean;
        }
        const ready = new Map<string, M>();
        const arrived = new Map<string, number>();
        const lastTurn = new Map<string, number>();
        // Each key's latest turn, by the step that took it, with its turn before.
        const lastStart = new Map<string, { readonly task: string; readonly before?: number }>();
        const startedTurns: Array<M> = [];
        let seq = 0;
        let turns = 0;
        let made = 0;
        const want: Array<string> = [];
        const got: Array<string> = [];
        const offered = yield* Queue.unbounded<void>();
        const rank = (m: M) => [
          ["now", "question", "turn"].indexOf(m.lane),
          Number(m.fills),
          m.lane === "turn" ? (lastTurn.get(m.turn) ?? -1) : 0,
          m.lane === "turn" ? arrived.get(m.turn)! : 0,
          m.lane === "turn" ? m.order : 0,
          m.seq,
        ];
        const before = (a: M, b: M) => {
          const x = rank(a);
          const y = rank(b);
          const i = x.findIndex((v, j) => v !== y[j]);
          return i < 0 ? 0 : x[i]! - y[i]!;
        };
        const d: Dispatcher = yield* makeDispatcher((s) =>
          Effect.gen(function* () {
            want.push([...ready.values()].filter((m) => m.lifted).sort(before)[0]?.task ?? "none");
            got.push(s.task);
            const m = ready.get(s.task)!;
            ready.delete(s.task);
            for (let i = rand(3); i > 0 && made < 60; i--) {
              const held = [...ready.values()].filter((x) => !x.lifted);
              if (rand(4) === 0 && held.length > 0) {
                const h = held[rand(held.length)]!;
                h.lifted = true;
                yield* d.reoffer(step(h.task));
              } else if (rand(4) === 0 && startedTurns.length > 0)
                yield* add(undefined, startedTurns[rand(startedTurns.length)]);
              else yield* add(rand(5) > 0 ? undefined : "x");
            }
            // Its turn counts once the offer returns, as the Dispatcher counts it.
            if (m.lane === "turn" && !m.redo) {
              const before = lastTurn.get(m.turn);
              lastStart.set(m.turn, { task: m.task, ...(before === undefined ? {} : { before }) });
              lastTurn.set(m.turn, ++turns);
              startedTurns.push(m);
            }
            yield* Queue.offer(offered, undefined);
            return started;
          }),
        );
        // `redoes`: a started step whose turn the new one redoes, in any lane.
        const add = (key: string | undefined, redoes?: M) =>
          Effect.gen(function* () {
            const lane = (["now", "question", "turn", "turn"] as const)[rand(4)]!;
            const m: M = {
              task: `s${made++}`,
              lane,
              fills: lane === "question" && rand(2) === 0,
              turn: redoes?.turn ?? "ABCD"[rand(4)]!,
              order: rand(5),
              seq: ++seq,
              redo: redoes !== undefined,
              lifted: key !== "x",
            };
            if (!arrived.has(m.turn)) arrived.set(m.turn, ++seq);
            const took = lastStart.get(m.turn);
            if (redoes !== undefined && took?.task === redoes.task) {
              if (took.before === undefined) lastTurn.delete(m.turn);
              else lastTurn.set(m.turn, took.before);
              lastStart.delete(m.turn);
            }
            ready.set(m.task, m);
            yield* d.ready(step(m.task), {
              turn: m.turn,
              lane: m.lane,
              fills: m.fills,
              order: m.order,
              ...(redoes === undefined ? {} : { redoes: step(redoes.task) }),
              ...(key === undefined
                ? {}
                : {
                    hold: hold({ code: "same_parts", params: { task: "other" } }, { keys: [key] }),
                  }),
            });
          });
        for (let i = 0; i < 12; i++) yield* add(i % 4 === 0 ? "x" : "go");
        yield* d.wake("go");
        while ([...ready.values()].some((m) => m.lifted)) yield* Queue.take(offered);
        expect({ seed, got }).toEqual({ seed, got: want });
      }
    }),
);

// A step that redoes a turn which came to nothing gives its key back the
// place it had, but only while no later step of that key took a turn.
it.effect("gives back no turn once a later step of the key took one", () =>
  Effect.gen(function* () {
    const free = { n: 3 };
    const probe = (task: string): StepRef => ({ task, epoch: 1, kind: "probe" });
    const { d, next } = yield* harness((s) => (s.kind === "probe" ? started : slots(free)()));
    for (const [task, turn] of [
      ["a1", "A"],
      ["b1", "B"],
      ["a2", "A"],
    ] as const) {
      yield* d.ready(step(task), { turn, lane: "turn" });
      expect(yield* next(1)).toEqual([task]);
    }
    free.n = 0;
    yield* d.ready(step("b2"), { turn: "B", lane: "turn" });
    yield* d.ready(probe("a1"), { turn: "A", lane: "turn", redoes: step("a1") });
    yield* d.ready(step("a1"), { turn: "A", lane: "turn" });
    expect(yield* next(3)).toEqual(["b2", "a1", "a1"]); // b2 and a1 wait for a slot
    free.n = 2;
    yield* d.wake("slot:network");
    expect(yield* next(2)).toEqual(["b2", "a1"]);
  }),
);

it.effect("offers a step held until a time again when the clock passes it, not before", () =>
  Effect.gen(function* () {
    const { d, next } = yield* harness();
    const until = (yield* now) + 10_000_000;
    yield* d.ready(step("held"), {
      turn: "A",
      lane: "turn",
      hold: hold({ code: "cooldown", params: { site: "s" } }, { until }),
    });
    yield* TestClock.adjust("9 seconds");
    // A pass the sentinel triggers would offer the held step before it, had its hold lifted.
    yield* d.ready(step("sentinel"), { turn: "A", lane: "turn" });
    expect(yield* next(1)).toEqual(["sentinel"]);
    expect(d.isReady(step("held"))).toBe(true);
    yield* TestClock.adjust("1 second");
    expect(yield* next(1)).toEqual(["held"]);
    expect(d.isReady(step("held"))).toBe(false);
  }),
);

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
  "offers a step held until a time when its timer fires, though the wall clock reads a moment short of it",
  () =>
    Effect.gen(function* () {
      const { by, clock } = yield* movable;
      yield* Effect.gen(function* () {
        const { d, next } = yield* harness();
        yield* d.ready(step("held"), {
          turn: "A",
          lane: "turn",
          hold: hold(
            { code: "pacing", params: { site: "s" } },
            { until: (yield* now) + 10_000_000, keys: ["pacing:s"] },
          ),
        });
        // A timer on the monotonic clock may fire a hair before the wall
        // clock reaches the hold's time.
        by.us -= 1000;
        yield* TestClock.adjust("10 seconds");
        expect(yield* next(1)).toEqual(["held"]);
      }).pipe(Effect.provideService(Clock.Clock, clock));
    }),
);

it.effect("stops offering steps held on a slot once one gets that slot's hold again", () =>
  Effect.gen(function* () {
    const free = { n: 1 };
    const { d, next } = yield* harness(slots(free));
    for (const task of ["a", "b", "c"])
      yield* d.ready(step(task), { turn: "A", lane: "turn", hold: slotHold });
    yield* d.wake("slot:network");
    expect(yield* next(2)).toEqual(["a", "b"]);
    expect(d.lastHold(step("b"))?.code).toBe("slot");
    // Had the pass gone on past b, c would be offered before the sentinel.
    yield* d.ready(step("sentinel"), { turn: "A", lane: "turn" });
    expect(yield* next(1)).toEqual(["sentinel"]);
    expect(d.isReady(step("c"))).toBe(true);
    free.n = 1;
    yield* d.wake("slot:network");
    expect(yield* next(2)).toEqual(["b", "c"]);
  }),
);

// Bug: a step whose hold shared any key with a hold got again in the pass
// was skipped, even one lifted by its own time, whose timer had fired, so
// it waited for an unrelated wake.  Every cooldown carries the route key.
it.effect("skips in a pass only a step woken by a key whose every key got a hold again", () =>
  Effect.gen(function* () {
    const until = (yield* now) + 10_000_000;
    const later = until + 100_000_000;
    const cooldown = (site: string, until: number) =>
      hold(
        { code: "cooldown", params: { site: "s" } },
        { until, keys: [`limit:${site}`, "route"] },
      );
    const { d, next } = yield* harness((s) =>
      s.task === "a" ? { _tag: "hold", hold: cooldown("A", later) } : started,
    );
    yield* d.ready(step("a"), { turn: "A", lane: "turn", hold: cooldown("A", until) });
    yield* d.ready(step("b"), { turn: "A", lane: "turn", hold: cooldown("B", until) });
    yield* d.ready(step("c"), {
      turn: "A",
      lane: "turn",
      hold: hold({ code: "backoff", params: { site: "s" } }, { until }),
    });
    // Their times come in one pass: a is held again, and b, on another
    // site, goes before c.
    yield* TestClock.adjust("10 seconds");
    expect(yield* next(3)).toEqual(["a", "b", "c"]);
    // The route changes: a is held again on both its keys, so x, held on
    // the same ones, would be too, while y's own site's limit may be over.
    yield* d.ready(step("x"), { turn: "A", lane: "turn", hold: cooldown("A", later) });
    yield* d.ready(step("y"), { turn: "A", lane: "turn", hold: cooldown("B", later) });
    yield* d.wake("route");
    yield* d.ready(step("sentinel"), { turn: "A", lane: "turn" });
    expect(yield* next(3)).toEqual(["a", "y", "sentinel"]);
    expect(d.lastHold(step("x"))?.code).toBe("cooldown");
  }),
);

// Bug: when a Try now trial ended, its key woke the steps held on it and the
// pass stopped at the first that got the same hold again, a step earlier in
// turn whose Try now doesn't pass, so a later step whose Try now does waited
// out the whole cooldown (dispatcher.ts, "a hold Try now passes
// excepted").
it.effect("offers a step past one that got the same Try now hold again", () =>
  Effect.gen(function* () {
    const until = (yield* now) + 10_000_000;
    const cooldown = hold(
      { code: "cooldown", params: { site: "s" } },
      { until, keys: ["limit:A", "route"], tryNow: true },
    );
    const { d, next } = yield* harness((s) =>
      s.task === "plain" ? { _tag: "hold", hold: cooldown } : started,
    );
    yield* d.ready(step("plain"), { turn: "A", lane: "turn", hold: cooldown });
    yield* d.ready(step("tries"), { turn: "A", lane: "turn", hold: cooldown });
    // The trial that held the cooldown's Try now ended.
    yield* d.wake("limit:A");
    expect(yield* next(2)).toEqual(["plain", "tries"]);
    expect(d.lastHold(step("plain"))?.code).toBe("cooldown");
    expect(d.isReady(step("tries"))).toBe(false);
  }),
);

// Bug: a pass ended at the first slot hold, whatever its resource, so a
// step behind it that waits on another resource, or a step readied at
// start, waited for an unrelated wake and showed its turn, not its hold.
it.effect("offers every step a pass lifts once, past a slot hold on another resource", () =>
  Effect.gen(function* () {
    const offline = hold(
      { code: "folder_offline", params: { path: "/x" } },
      { keys: ["folder:/x"] },
    );
    const { d, next, readyAll } = yield* harness((s) =>
      s.task.startsWith("net")
        ? { _tag: "hold", hold: slotHold }
        : s.task === "folder"
          ? { _tag: "hold", hold: offline }
          : started,
    );
    yield* readyAll([
      ["net1", "A", "turn"],
      ["net2", "A", "turn"],
      ["cpu", "A", "turn"],
      ["folder", "A", "turn"],
    ]);
    expect(yield* next(1)).toEqual(["net1"]);
    yield* d.ready(step("sentinel"), { turn: "A", lane: "turn" });
    expect(yield* next(1)).toEqual(["net2"]);
    expect(yield* next(3)).toEqual(["cpu", "folder", "sentinel"]);
    expect(d.lastHold(step("net2"))?.code).toBe("slot");
    expect(d.lastHold(step("folder"))?.code).toBe("folder_offline");
    expect(d.isReady(step("cpu"))).toBe(false);
  }),
);

it.effect("leaves a step held on a slot when another key wakes", () =>
  Effect.gen(function* () {
    const { d, next } = yield* harness();
    yield* d.ready(step("held"), { turn: "A", lane: "turn", hold: slotHold });
    yield* d.wake("slot:cpu");
    yield* d.ready(step("sentinel"), { turn: "A", lane: "turn" });
    expect(yield* next(1)).toEqual(["sentinel"]);
    expect(d.isReady(step("held"))).toBe(true);
  }),
);

it.effect("never offers a withdrawn step, by its time or its keys", () =>
  Effect.gen(function* () {
    const { d, next } = yield* harness();
    const until = (yield* now) + 10_000_000;
    yield* d.ready(step("held"), {
      turn: "A",
      lane: "turn",
      hold: hold({ code: "cooldown", params: { site: "s" } }, { until, keys: ["k"] }),
    });
    yield* d.withdraw(step("held"));
    expect(d.isReady(step("held"))).toBe(false);
    expect(d.lastHold(step("held"))).toBeUndefined();
    yield* TestClock.adjust("10 seconds");
    yield* d.wake("k");
    yield* d.ready(step("sentinel"), { turn: "A", lane: "turn" });
    expect(yield* next(1)).toEqual(["sentinel"]);
  }),
);

it.effect("reports a step's place among its lane's ready steps", () =>
  Effect.gen(function* () {
    const { d } = yield* harness();
    const wait = hold({ code: "same_parts", params: { task: "other" } });
    for (const [task, turn, lane] of [
      ["a1", "A", "turn"],
      ["a2", "A", "turn"],
      ["b1", "B", "turn"],
      ["n1", "A", "now"],
    ] as const)
      yield* d.ready(step(task), { turn, lane, hold: wait });
    expect(["a1", "a2", "b1", "n1"].map((t) => d.position(step(t)))).toEqual([1, 2, 3, 1]);
    yield* d.withdraw(step("a1"));
    expect(d.position(step("a1"))).toBeUndefined();
    expect(d.position(step("a2"))).toBe(1);
  }),
);

it.effect("offers a step at once when its hold's key woke after the hold began", () =>
  Effect.gen(function* () {
    // A slot freed between a running step's failed lease and its hold
    // landing: the wake came first, so the hold must not wait for another.
    const { d, next } = yield* harness();
    yield* d.wake("slot:cpu");
    // Once t0 is offered, the Dispatcher has handled the wake before it.
    yield* d.ready(step("t0"), { turn: "A", lane: "turn" });
    expect(yield* next(1)).toEqual(["t0"]);
    yield* d.ready(step("t1"), {
      turn: "A",
      lane: "turn",
      hold: hold({ code: "slot", params: { resource: "cpu" } }, { keys: ["slot:cpu"] }),
    });
    expect(yield* next(1)).toEqual(["t1"]);
  }),
);

// Bug: the Dispatcher recorded a hold after the offer that got it
// returned, so its owner's event for the step went out before the hold
// could be read, and a watcher saw it only with the next event.
it.effect("hands its owner each hold to record, and tells it once recorded", () =>
  Effect.gen(function* () {
    const seen = yield* Queue.unbounded<string | undefined>();
    const busy = hold({ code: "looking_up", params: { site: "s" } }, { keys: ["k"] });
    const d: Dispatcher = yield* makeDispatcher(
      () => Effect.succeed({ _tag: "hold", hold: busy } as const),
      (s, record) =>
        Effect.gen(function* () {
          // Recorded by `record` alone, which the owner runs in its marks.
          expect(d.lastHold(s)).toBeUndefined();
          yield* record;
          yield* Queue.offer(seen, d.lastHold(s)?.code);
        }),
    );
    yield* d.ready(step("offered"), { turn: "A", lane: "turn" });
    expect(yield* Queue.take(seen)).toBe("looking_up");
    yield* d.ready(step("ended"), {
      turn: "A",
      lane: "turn",
      hold: hold({ code: "cooldown", params: { site: "s" } }),
    });
    expect(yield* Queue.take(seen)).toBe("cooldown");
  }),
);

// Bug: a held step that started dropped its hold without telling its
// owner, so a watcher kept seeing the task held, and in Needs you for a
// sign-in, until the task's next change.
it.effect("tells its owner once a held step's hold lifts as it starts", () =>
  Effect.gen(function* () {
    const seen = yield* Queue.unbounded<string | undefined>();
    let first = true;
    const d: Dispatcher = yield* makeDispatcher(
      () => {
        if (!first) return Effect.succeed(started);
        first = false;
        return Effect.succeed({
          _tag: "hold",
          hold: hold(
            { code: "sign_in", params: { site: "s", why: "unknown", tried: [] } },
            { keys: ["k"] },
          ),
        } as const);
      },
      (s, record) =>
        Effect.andThen(
          record,
          Effect.suspend(() => Queue.offer(seen, d.lastHold(s)?.code)),
        ),
    );
    yield* d.ready(step("x"), { turn: "A", lane: "turn" });
    expect(yield* Queue.take(seen)).toBe("sign_in");
    yield* d.wake("k");
    expect(yield* Queue.take(seen)).toBeUndefined();
    expect(d.isReady(step("x"))).toBe(false);
  }),
);

// Bug: a hold was recorded on a step readied again while it was offered,
// so its owner was told the new entry waited on the old offer's hold.
it.effect("records no hold on a step readied again while it was offered", () =>
  Effect.gen(function* () {
    const offered = yield* Queue.unbounded<string>();
    const seen = yield* Queue.unbounded<string>();
    let first = true;
    const d: Dispatcher = yield* makeDispatcher(
      (s) =>
        Effect.gen(function* () {
          yield* Queue.offer(offered, s.task);
          if (s.task !== "x" || !first) return started;
          first = false;
          yield* d.ready(s, { turn: "A", lane: "turn" });
          return {
            _tag: "hold",
            hold: hold({ code: "looking_up", params: { site: "s" } }, { keys: ["k"] }),
          } as const;
        }),
      (s, record) => Effect.andThen(record, Queue.offer(seen, s.task)),
    );
    yield* d.ready(step("x"), { turn: "A", lane: "turn" });
    expect(yield* Effect.forEach([1, 2], () => Queue.take(offered))).toEqual(["x", "x"]);
    expect(d.isReady(step("x"))).toBe(false);
    expect(yield* Queue.size(seen)).toBe(0);
  }),
);

// Within a turn key its steps go by their order (a list's entries by their
// place in the walk's listing), and the keys rotate as before: the order
// is total, whichever steps the pass compares (dispatcher.ts).
it.effect(
  "orders steps by order within their turn key, keys in arrival order before any turn",
  () =>
    Effect.gen(function* () {
      const ended: Offered = { _tag: "ended" };
      const { d, next } = yield* harness(() => ended);
      const held = hold({ code: "same_parts", params: { task: "other" } }, { keys: ["go"] });
      yield* d.ready(step("a5"), { turn: "A", lane: "turn", hold: held, order: 5 });
      yield* d.ready(step("b0"), { turn: "B", lane: "turn", hold: held, order: 0 });
      yield* d.ready(step("a1"), { turn: "A", lane: "turn", hold: held, order: 1 });
      yield* d.wake("go");
      expect(yield* next(3)).toEqual(["a1", "a5", "b0"]);
    }),
);

it.effect("withdraws every ready step of one task, and only its", () =>
  Effect.gen(function* () {
    const { d, next } = yield* harness();
    const held = hold({ code: "same_parts", params: { task: "other" } }, { keys: ["go"] });
    yield* d.ready({ task: "l", epoch: 1, kind: "probe" }, { turn: "A", lane: "turn", hold: held });
    yield* d.ready(
      { task: "l", epoch: 1, kind: "probe", on: "e1" },
      { turn: "A", lane: "turn", hold: held },
    );
    yield* d.ready(step("other"), { turn: "A", lane: "turn", hold: held });
    yield* d.withdrawTask("l");
    expect(d.readyOf("l")).toEqual([]);
    yield* d.wake("go");
    expect(yield* next(1)).toEqual(["other"]);
  }),
);

// Bug: a key woken while a pass ran lifted the steps held on it only in the
// next pass, which comes when the running one ends, and a pass that goes on
// as long as new steps are readied, as a list's answer makes hundreds of
// downloads, never ended: a list's own lookups, held for a probe slot, got
// none for tens of seconds on a slow machine.
it.effect("a key woken while a pass runs lifts the steps held on it in that pass", () =>
  Effect.gen(function* () {
    const offered = yield* Queue.unbounded<string>();
    const latch = yield* Deferred.make<void>();
    const d = yield* makeDispatcher((s) =>
      Effect.gen(function* () {
        yield* Queue.offer(offered, s.task);
        if (s.task === "busy") yield* Deferred.await(latch);
        return started;
      }),
    );
    yield* d.ready(step("walk"), { turn: "A", lane: "turn", order: 0, hold: slotHold });
    yield* d.ready(step("busy"), { turn: "A", lane: "turn", order: 1 });
    yield* d.ready(step("later"), { turn: "A", lane: "turn", order: 2 });
    // The pass is inside the offer of "busy" when the slot frees.
    expect(yield* Queue.take(offered)).toBe("busy");
    yield* d.wake("slot:network");
    yield* Deferred.succeed(latch, undefined);
    expect([yield* Queue.take(offered), yield* Queue.take(offered)]).toEqual(["walk", "later"]);
  }),
);

// A hold the owner answered before a wake of its key, landing after it,
// is lifted already: the step is offered again in the pass that runs.
it.effect(
  "a hold that lands after its key woke during the offer is offered again in that pass",
  () =>
    Effect.gen(function* () {
      const offered = yield* Queue.unbounded<string>();
      const latch = yield* Deferred.make<void>();
      let answers = 0;
      const d = yield* makeDispatcher((s) =>
        Effect.gen(function* () {
          yield* Queue.offer(offered, s.task);
          if (s.task === "walk" && answers++ === 0) {
            yield* Deferred.await(latch);
            return { _tag: "hold", hold: slotHold } as const;
          }
          return started;
        }),
      );
      yield* d.ready(step("walk"), { turn: "A", lane: "turn", order: 0 });
      yield* d.ready(step("later"), { turn: "A", lane: "turn", order: 1 });
      expect(yield* Queue.take(offered)).toBe("walk");
      yield* d.wake("slot:network");
      yield* Deferred.succeed(latch, undefined);
      expect([yield* Queue.take(offered), yield* Queue.take(offered)]).toEqual(["walk", "later"]);
    }),
);
