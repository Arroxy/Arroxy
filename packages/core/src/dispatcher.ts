// Dispatcher: which ready step is offered next.  Tasks readies each step
// that may run with `ready(step, {turn, lane, hold?, order?, fills?,
// redoes?})`, `hold` being the one a started step ended with, which
// `lastHold` returns, and takes it back with `withdraw`; owners `wake` the
// event keys their holds name; a task's record reads each step's
// `lastHold` and `position`.  It never sees wants, adds or the queue.  It
// hides the lanes' order, the turns' rotation and the give-back of a turn
// that came to nothing, and when each held step is offered again.
//
// It offers the now lane first, then the question lane, its steps that
// open a question before those that fill one in, then turns, rotating over
// turn keys (a task's add), which it never reads: the key whose last turn
// is oldest first, one that never had a turn counting as oldest, so a new
// add takes the next turn, and within one key by each step's order: its
// add's inputs in the order they were given, a list's entries at their
// list's input, by their place in the walk's listing (Tasks,
// `turnOrderOf`).  A turn that came to
// nothing, as a fetch whose links expired, is given back: the step that
// redoes it takes none, and the key gets back its place.  Why: one big add
// never starves the rest, and a download whose links expired never waits
// behind adds made after it.
//
// A held step is offered again, in turn order, at its hold's time or when
// an event matches one of its keys, which it only compares, stopping at
// the first that gets the same hold again, a hold Try now passes excepted,
// since a later step's Try now may get past what an earlier step's
// doesn't.  A key that wakes while a pass runs lifts the steps held on it
// in that pass, a hold that lands after its key woke included, and never
// waits for the pass to end.  It keeps no hold for a step readied again,
// as after a pause or a lane change, nor across a start.  Why: a lifted
// hold over 10,000 steps wakes one, and a pass that goes on while steps
// keep being readied, as a list's answer readies hundreds of downloads,
// never keeps a list's own lookups waiting for a slot that freed during
// it.
//
// A wake from sleep or a jump of the wall clock offers every held step
// again, as the start does, so its owner answers it by the clock as it now
// reads.  Each half minute, on the monotonic clock, it compares how far
// the wall clock moved; a gap of more than `JUMP` is either.  Why: a hold's
// timer runs on the monotonic clock, which stands still while the computer
// sleeps and never follows the wall clock's steps, so without it a step
// would wait past its hold's time after a sleep, and forever after the
// clock stepped back, since its timer fires before its time and nothing
// arms it again.  Electron's power events can't tell the daemon, which
// runs without the shell, and miss a clock set by hand.
//
// A hold is recorded by the effect it passes `held`, which the step's
// owner runs inside its own marks, since the offer has let the step's lock
// go, and whose record then shows it; so is its lifting, once the step is
// offered again and starts or ends.

import { Clock, Duration, Effect, Fiber, Queue, References } from "effect";
import { type Hold, type StepRef, stepId } from "./model.ts";
import { now } from "./time.ts";

export type Lane = "now" | "question" | "turn";
export type Offered =
  | { readonly _tag: "started" }
  | { readonly _tag: "ended" }
  | { readonly _tag: "hold"; readonly hold: Hold };

interface Entry {
  readonly step: StepRef;
  readonly turn: string;
  readonly lane: Lane;
  readonly order: number; // within its turn key, lowest first
  readonly fills: boolean; // in the question lane: fills in a question already open
  readonly redo: boolean; // redoes a turn its key already took: starting takes none
  readonly seq: number;
  held?: Hold;
  again?: true; // offered again in the next pass, its hold still shown
  timer?: Fiber.Fiber<void>;
}

const laneOrder: Readonly<Record<Lane, number>> = { now: 0, question: 1, turn: 2 };

// How often the wall clock is compared with the monotonic one, and how far
// apart they may move in that time before it counts as a wake or a jump.
const CLOCK_CHECK = Duration.seconds(30);
const JUMP = 5_000_000; // µs
const monotonic = Effect.map(Clock.monotonicTimeNanos, (ns) => Number(ns / 1000n));

export const makeDispatcher = Effect.fn(function* (
  offer: (s: StepRef) => Effect.Effect<Offered>,
  held: (s: StepRef, record: Effect.Effect<void>) => Effect.Effect<void> = (_, record) => record,
) {
  const entries = new Map<string, Entry>();
  // Each ready step's last hold.
  const lastHolds = new Map<string, Hold>();
  const lastTurn = new Map<string, number>();
  // Each key's latest turn, by the step that took it, with the key's last
  // turn before it: what a step that redoes that turn gives back.
  const lastStart = new Map<string, { readonly step: string; readonly before?: number }>();
  // When each turn key was first readied: keys whose last turns tie, as
  // those that never had one, go in that order, each its steps by order,
  // so the order is total.
  const arrived = new Map<string, number>();
  // When each key last woke.  A hold that lands after its key woke, as a
  // running step's slot hold can when the slot frees in between, is
  // already lifted: no later wake may come for it.
  const lastWake = new Map<string, number>();
  const wakes = yield* Queue.unbounded<string | undefined>();
  let seq = 0;
  let turns = 0;

  const inOrder = (a: Entry, b: Entry) =>
    laneOrder[a.lane] - laneOrder[b.lane] ||
    Number(a.fills) - Number(b.fills) ||
    (a.lane === "turn"
      ? (lastTurn.get(a.turn) ?? -1) - (lastTurn.get(b.turn) ?? -1) ||
        (arrived.get(a.turn) ?? 0) - (arrived.get(b.turn) ?? 0) ||
        a.order - b.order
      : 0) ||
    a.seq - b.seq;

  // Where `list`, sorted by `cmp`, would take `x` from `lo` on: before the
  // first that doesn't go before it.
  const placeOf = <A>(list: ReadonlyArray<A>, x: A, cmp: (a: A, b: A) => number, lo: number) => {
    let hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (cmp(list[mid]!, x) < 0) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };

  interface TurnKey {
    readonly turn: string;
    readonly steps: Entry[]; // by order, then seq
    at: number; // its first step the pass may still offer
  }
  const keyOrder = (a: TurnKey, b: TurnKey) =>
    (lastTurn.get(a.turn) ?? -1) - (lastTurn.get(b.turn) ?? -1) ||
    (arrived.get(a.turn) ?? 0) - (arrived.get(b.turn) ?? 0);

  // A pass's order, sorted once when it starts: the steps outside the turn
  // lane, then each turn key's steps, keys in turn order, each list behind
  // a cursor.  `first` answers the first step `offerable` takes: a step it
  // passes over stays passed, since in a pass a step becomes offerable only
  // by a ready or a reoffer, which `place` puts back in front of the
  // cursor.  `moved` puts a key whose last turn changed (`setTurn`) where
  // a new sort would.
  const passOrder = (ready: ReadonlyArray<Entry>, offerable: (e: Entry) => boolean) => {
    const sorted = [...ready].sort(inOrder);
    const fixed = sorted.filter((x) => x.lane !== "turn");
    const byTurn = new Map<string, TurnKey>();
    const keys: Array<TurnKey> = [];
    for (const x of sorted)
      if (x.lane === "turn") {
        const k = byTurn.get(x.turn);
        if (k !== undefined) k.steps.push(x);
        else {
          const n: TurnKey = { turn: x.turn, steps: [x], at: 0 };
          byTurn.set(x.turn, n);
          keys.push(n);
        }
      }
    let fi = 0;
    let ki = 0; // keys before it have no step left to offer
    // Puts `k` at its place among the keys from `ki` on, by its last turn.
    const seat = (k: TurnKey) => {
      const was = keys.indexOf(k, ki);
      if (was >= 0) keys.splice(was, 1);
      keys.splice(placeOf(keys, k, keyOrder, ki), 0, k);
    };
    return {
      first: (): Entry | undefined => {
        for (; fi < fixed.length; fi++) if (offerable(fixed[fi]!)) return fixed[fi];
        for (; ki < keys.length; ki++) {
          const k = keys[ki]!;
          for (; k.at < k.steps.length; k.at++) if (offerable(k.steps[k.at]!)) return k.steps[k.at];
        }
        return undefined;
      },
      // A key whose last turn changed while the pass runs.
      moved: (turn: string) => {
        const k = byTurn.get(turn);
        if (k !== undefined) seat(k);
      },
      // A step readied or reoffered while the pass runs.
      place: (e: Entry) => {
        if (e.lane !== "turn") {
          const i = placeOf(fixed, e, inOrder, 0);
          if (fixed[i] !== e) fixed.splice(i, 0, e);
          fi = Math.min(fi, i);
          return;
        }
        let k = byTurn.get(e.turn);
        if (k === undefined) {
          k = { turn: e.turn, steps: [], at: 0 };
          byTurn.set(e.turn, k);
        }
        seat(k);
        const i = placeOf(k.steps, e, inOrder, 0);
        if (k.steps[i] !== e) k.steps.splice(i, 0, e);
        k.at = Math.min(k.at, i);
      },
    };
  };
  let running:
    | (ReturnType<typeof passOrder> & { readonly woke: (key: string) => void })
    | undefined;
  // How many wakes were made, and the count at each key's last: an offer
  // that began before a wake of its hold's key answers a hold already lifted.
  let wakeCount = 0;
  const keyWoke = new Map<string, number>();
  // Every write of a key's last turn, so the running pass moves the key.
  const setTurn = (turn: string, last: number | undefined) => {
    if (last === undefined) lastTurn.delete(turn);
    else lastTurn.set(turn, last);
    running?.moved(turn);
  };

  // One pass: offers every step that isn't held, and every held one whose
  // hold a woken key or the clock lifts, each time the first in order, so a
  // turn taken during the pass moves its key behind the others.  A step
  // woken by a key is skipped once holds got in this pass came back on
  // every one of its keys, since it would get the same hold again; holds
  // Try now passes don't count, so a trial that ended offers each step held
  // on its limit.  A step whose own time came is never skipped, since its
  // timer has fired and nothing else may wake it, nor is one with a key no
  // such hold came back on, as a cooldown on another site shares only the
  // route's.  Every other step is offered, so one behind a full resource
  // that waits on another still goes, and at start each ready step gets its
  // own hold.
  const pass = (initial: ReadonlySet<string | undefined>) =>
    Effect.gen(function* () {
      const keys = new Set(initial);
      const at = yield* now;
      const tried = new Set<string>();
      const spent = new Set<string>();
      // In a pass a step only ever stops being lifted: `at` and `keys`
      // stay, `spent` only grows and a hold lands only on the step just
      // offered.  A ready or a reoffer, which may lift one, places it in
      // `order` again.
      const lifted = ({ held: h, again }: Entry) =>
        again === true ||
        h === undefined ||
        (h.until !== undefined && h.until <= at) ||
        (h.keys.some((k) => keys.has(k)) && !h.keys.every((k) => spent.has(k)));
      const order = passOrder([...entries.values()], (x) => {
        const id = stepId(x.step);
        return entries.get(id) === x && !tried.has(id) && lifted(x);
      });
      // A key woken while the pass runs lifts the steps held on it in this
      // pass, which may last as long as steps keep being readied, not in the
      // next: they are offered again, though already tried or skipped.
      const woke = (key: string) => {
        keys.add(key);
        spent.delete(key);
        for (const x of entries.values())
          if (x.held?.keys.includes(key) === true) {
            tried.delete(stepId(x.step));
            order.place(x);
          }
      };
      running = Object.assign(order, { woke });
      for (;;) {
        const e = order.first();
        if (e === undefined) return;
        const id = stepId(e.step);
        tried.add(id);
        const wakesBefore = wakeCount;
        const r = yield* offer(e.step);
        // Unless the step was withdrawn or readied again while it was offered.
        const current = entries.get(id) === e;
        if (r._tag === "hold") {
          // A key woken since the offer began lifted this hold before it
          // landed: the step is offered again, and the key spends nothing.
          const lifted = r.hold.keys.filter((k) => (keyWoke.get(k) ?? 0) > wakesBefore);
          // A hold Try now passes doesn't spend its keys: the next step may
          // carry a Try now that passes it, which the Dispatcher can't see.
          if (!r.hold.tryNow) for (const k of r.hold.keys) if (!lifted.includes(k)) spent.add(k);
          if (current) yield* hold(e, r.hold);
          if (current && lifted.length > 0) {
            for (const k of lifted) keys.add(k);
            tried.delete(id);
            order.place(e);
          }
          continue;
        }
        if (current) entries.delete(id);
        // Its hold, if any, is lifted: recorded as a hold is, so the
        // owner's record stops showing it with the owner's next event.
        if (!entries.has(id) && lastHolds.has(id))
          yield* held(
            e.step,
            Effect.sync(() => void lastHolds.delete(id)),
          );
        if (e.timer !== undefined) yield* Fiber.interrupt(e.timer);
        if (r._tag === "started" && e.lane === "turn" && !e.redo) {
          const before = lastTurn.get(e.turn);
          lastStart.set(e.turn, { step: id, ...(before === undefined ? {} : { before }) });
          setTurn(e.turn, ++turns);
        }
      }
    });

  const hold = (e: Entry, h: Hold) =>
    Effect.gen(function* () {
      e.held = h;
      delete e.again;
      // What the owner's record reads, in the owner's marks.
      yield* held(
        e.step,
        Effect.sync(() => void lastHolds.set(stepId(e.step), h)),
      );
      if (e.timer !== undefined) yield* Fiber.interrupt(e.timer);
      if (h.until !== undefined) {
        const wait = Math.max(0, h.until - (yield* now));
        // Its own fiber yields, though readied where yielding is off, as
        // Tasks readies new tasks.
        // The timer runs on the monotonic clock and may fire a hair before
        // the wall clock reads the hold's time, so the step is marked due
        // instead of leaving the pass to compare the wall clock, which would
        // skip it with nothing left to arm again.
        e.timer = yield* Effect.forkDetach(
          Effect.andThen(
            Effect.sleep(Duration.micros(BigInt(Math.ceil(wait)))),
            Effect.suspend(() => {
              e.again = true;
              running?.place(e);
              return Effect.asVoid(Queue.offer(wakes, undefined));
            }),
          ).pipe(Effect.provideService(References.PreventSchedulerYield, false)),
        );
      }
    });

  const withdraw = (step: StepRef) =>
    Effect.gen(function* () {
      const id = stepId(step);
      const e = entries.get(id);
      entries.delete(id);
      if (e?.timer !== undefined) yield* Fiber.interrupt(e.timer);
      lastHolds.delete(id);
    });

  // Wakes batch: everything queued by the time a pass starts goes into it.
  yield* Effect.forkScoped(
    Effect.forever(
      Effect.gen(function* () {
        const first = yield* Queue.take(wakes);
        const rest = yield* Queue.clear(wakes);
        // A pass that dies is a bug; the next wake still runs one.
        yield* pass(new Set([first, ...rest])).pipe(
          Effect.catchCause((c) => Effect.logError("dispatcher pass failed", c)),
          Effect.ensuring(Effect.sync(() => (running = undefined))),
        );
      }),
    ),
  );

  // Every held step, offered again in the next pass with its hold still
  // shown, as `reoffer` does one.
  const reofferHeld = Effect.suspend(() => {
    for (const e of entries.values())
      if (e.held !== undefined) {
        e.again = true;
        running?.place(e);
      }
    return Queue.offer(wakes, undefined);
  });

  let wall = yield* now;
  let mono = yield* monotonic;
  yield* Effect.forkScoped(
    Effect.gen(function* () {
      for (;;) {
        yield* Effect.sleep(CLOCK_CHECK);
        const [w, m] = [yield* now, yield* monotonic];
        const moved = Math.abs(w - wall - (m - mono));
        [wall, mono] = [w, m];
        if (moved > JUMP) yield* reofferHeld;
      }
    }),
  );

  return {
    // A step that may run; `hold` when a started step ended with one.  A
    // step readied again, as after a pause or a lane change, is offered
    // afresh: the module that runs it answers a backoff or a cooldown it is
    // still under, so neither is escaped that way.
    // `order`: its place among the steps of its turn key, 0 when absent.
    // `fills`: in the question lane, a step that fills in an open question,
    // such as an entry's probe, which waits behind the steps that open one.
    // `redoes`: a started step whose turn came to nothing, such as a fetch
    // whose links expired, which this one redoes: its key gets back the
    // place it had before that turn, while no later step of it took one,
    // and this step takes no turn of its own.
    ready: (
      step: StepRef,
      o: {
        readonly turn: string;
        readonly lane: Lane;
        readonly hold?: Hold;
        readonly order?: number;
        readonly fills?: boolean;
        readonly redoes?: StepRef;
      },
    ) =>
      Effect.gen(function* () {
        const id = stepId(step);
        const old = entries.get(id);
        if (old?.timer !== undefined) yield* Fiber.interrupt(old.timer);
        if (!arrived.has(o.turn)) arrived.set(o.turn, ++seq);
        const took = lastStart.get(o.turn);
        if (o.redoes !== undefined && took?.step === stepId(o.redoes)) {
          setTurn(o.turn, took.before);
          lastStart.delete(o.turn);
        }
        const e: Entry = {
          step,
          turn: o.turn,
          lane: o.lane,
          order: o.order ?? 0,
          fills: o.lane === "question" && o.fills === true,
          redo: o.redoes !== undefined,
          seq: old?.seq ?? ++seq,
        };
        entries.set(id, e);
        running?.place(e);
        const h = o.hold;
        const woke = h?.keys.some((k) => (lastWake.get(k) ?? -1) >= h.since) === true;
        if (h !== undefined && !woke) yield* hold(e, h);
        else {
          lastHolds.delete(id);
          yield* Queue.offer(wakes, undefined);
        }
      }),
    // A held step offered again in the next pass, as after an edit that may
    // have lifted what it holds on: it keeps its place, its lane and the
    // hold its owner shows until the module that runs it answers again.
    reoffer: (step: StepRef) =>
      Effect.gen(function* () {
        const e = entries.get(stepId(step));
        if (e?.held === undefined) return;
        e.again = true;
        running?.place(e);
        yield* Queue.offer(wakes, undefined);
      }),
    withdraw: (step: StepRef) => withdraw(step),
    // Every ready step of one task, whatever its kind or entry, as a pause
    // or a cancel of a list's task withdraws its walk's steps.
    withdrawTask: (task: string) =>
      Effect.forEach(
        [...entries.values()].filter((e) => e.step.task === task),
        (e) => withdraw(e.step),
        { discard: true },
      ),
    // The task's ready steps, in no order.
    readyOf: (task: string): ReadonlyArray<StepRef> =>
      [...entries.values()].filter((e) => e.step.task === task).map((e) => e.step),
    // An event key, such as a resource's slot.
    wake: (key: string) =>
      Effect.flatMap(now, (at) => {
        lastWake.set(key, at);
        keyWoke.set(key, ++wakeCount);
        running?.woke(key);
        return Queue.offer(wakes, key);
      }),
    lastHold: (step: StepRef) =>
      entries.has(stepId(step)) ? lastHolds.get(stepId(step)) : undefined,
    // Its place among the ready steps of its lane, from 1.
    position: (step: StepRef) => {
      const o = [...entries.values()]
        .filter((e) => e.lane === entries.get(stepId(step))?.lane)
        .sort(inOrder);
      const i = o.findIndex((e) => stepId(e.step) === stepId(step));
      return i < 0 ? undefined : i + 1;
    },
    isReady: (step: StepRef) => entries.has(stepId(step)),
    // Whether some ready step holds on `key`: Host sets a tool up only
    // while a step that wasn't withdrawn, by a pause or a cancel, waits on it.
    waitsOn: (key: string) =>
      [...entries.values()].some((e) => e.held?.keys.includes(key) === true),
    // The ready steps held on `key`, in no order.
    heldOn: (key: string): ReadonlyArray<StepRef> =>
      [...entries.values()].filter((e) => e.held?.keys.includes(key) === true).map((e) => e.step),
    laneOf: (step: StepRef) => entries.get(stepId(step))?.lane,
  };
});
export type Dispatcher = Effect.Success<ReturnType<typeof makeDispatcher>>;
