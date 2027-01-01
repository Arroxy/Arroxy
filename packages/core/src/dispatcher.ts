// Dispatcher: which ready step is offered next.  Tasks readies each step
// that may run with `ready(step, {turn, lane, hold?, order?, fills?,
// redoes?})`, `hold` being the one a started step ended with, which
// `lastHold` returns, and takes it back with `withdraw`; owners `wake` the
// event keys their holds name; a task's record reads each step's
// `lastHold` and `position`.  It never sees wants, adds or the queue.  It
// hides the lanes' order, the turns' rotation and the give-back of a turn
// that came to nothing, and when each held step is offered again.
//
// It offers the now lane first, then the question lane's steps that open
// a question, then turns, rotating over turn keys (a task's add), which it
// never reads: the key whose last turn is oldest first, one that never had
// a turn counting as oldest, so a new add takes the next turn, and within
// one key by each step's order: its add's inputs in the order they were
// given, a list's entries at their list's input, by their place in the
// walk's listing (Tasks, `turnOrderOf`).  The question lane's steps that
// fill in an open question take turns too, as one more key per turn key,
// though no turn key's waiting step holds them back.  A turn that came to
// nothing, as a fetch whose links expired, is given back: the step that
// redoes it takes none, and the key gets back its place.  So does the key of
// a look-up between two downloaders (`Hold.midway`), whose next start takes its
// turn again: links added one by one are each looked up whole, so a site that
// refuses them is known to after a few, not once each was asked for.  Why: one big add
// never starves the rest, a list's look-ups filling in its question never
// hold back a link added meanwhile nor wait out another add's burst, and a
// download whose links expired never waits behind adds made after it.
//
// A held step is offered again, in turn order, at its hold's time (a hold that
// wakes: see below) or once it is owed an offer.
//
// A step is owed an offer once a key of its hold, which it only compares, woke
// after the offer that brought the hold began: what an offer answered stands
// until the key's owner says otherwise.  Only owners wake keys, never the
// Dispatcher, whatever a step answers, takes or lets go of.  So one wake offers
// each step held on the key once at most, and steps that wait never offer each
// other again without end, though each offer looks at a folder or claims a
// video and lets it go.  An owner that lets go of what another step may have
// been refused for wakes that key, as it must; the one that let go is then
// held on something else.
//
// An owed step isn't offered while others stand for it, as they would get what
// it would: on each of its keys, a step held on no key it isn't, by an offer
// made since any of the owed step's keys last woke, or whose owner is at work on
// it (`wait`).
// So a hold that says nothing of other steps, as a step's own backoff, names a
// key of its own.  Nor does a hold Try now passes stand for others, unless it
// `spends`, since a later step's Try now may get past what an earlier step's
// doesn't.  Once the step that stood starts, ends or is held otherwise, the
// next one owed goes: were it left out, a download would wait for good behind
// one that left.  Once it is withdrawn or readied again, the next goes with
// whatever runs a pass next, half a minute later at most, so that cancelling
// thousands doesn't offer each just before its turn to be cancelled; at once
// where its owner was at work on it.
//
// A key that wakes while a pass runs counts in that pass and never waits for its
// end, a hold that lands after its key woke included; where a step stands no
// more, another pass takes its place at once.  The Dispatcher keeps no hold for
// a step readied again, as after a pause or a lane change, nor across a start.  Why: a lifted hold over 10,000 steps wakes
// one, and a pass that goes on while steps keep being readied, as a list's
// answer readies hundreds of downloads, never keeps a list's own lookups
// waiting for a slot that freed during it.
//
// A hold's time that comes while a pass runs counts in that pass: the steps
// held on the same keys are offered again in order, up to the first held
// after one started, or a few where none does; the others wait for the next time or the next pass.
// Why: a site's spacing lets one step go at a time, which a pass over
// thousands would give to whichever it had come to, and hundreds held for
// one spacing come due together, again and again, so offering them all would
// keep the pass from the steps behind them.
//
// Of the steps held on the same keys by a hold that wakes (`Hold.wakes`), as a
// site's spacing is, only the first in order is offered at its time, and the
// next once that one started.  Held so again for about a minute or less, it stands
// for the others, whose holds `lastHold` answers with its time, or with none
// while it has none, as while one step tries for all, and which hear of it
// (`held`) as that time changes.  Held longer
// (`STANDS_FOR`) or by anything else, as the site's cap or a full resource, it
// says nothing of them, so each is offered; but full look-up slots are such a
// hold too in the question lane, whose steps all wait for the same ones, and
// for the look-ups of one site's line (host.ts, `slotStands`).  A Start now among them whose owner
// answers for it later keeps the others back until then.  Why: a turn that comes every few seconds offered all of
// thousands, and one that needs no answer from its owner took it from the
// Start now each time.
//
// A line (`Hold.line`) is a key its owner gives those who wait for the same
// thing, which it only compares.  What holds a line is asked for each time a
// hold is read (`Lines.now`), so all in it give one answer, and a change
// offers none of them again: the first of the line's own holds stands for the
// others however long it lasts, and a step that waits for something else while
// its line is shut says what shut it.  Once what that step waited for comes
// and its line is held, it joins the line without an offer.  Why: a site that
// closed offered each of the thousands that wait there, to copy one answer
// into each.
//
// A wake from sleep or a jump of the wall clock offers every held step
// again, as the start does, so its owner answers it by the clock as it now
// reads.  Each half minute, on the monotonic clock, it compares how far
// the wall clock moved; a gap of more than `JUMP` is either.  Why: a hold's
// timer runs on the monotonic clock, which stands still while the computer
// sleeps and never follows the wall clock's steps, so without it a step
// would wait past its hold's time after a sleep, and as much longer as the
// clock stepped back.  Electron's power events can't tell the daemon, which
// runs without the shell, and miss a clock set by hand.
//
// An offer may answer that its owner works on the step elsewhere (`wait`),
// as Tasks does while it looks at a step's drive or its task is busy: the
// step is offered again when a key wakes, or its owner answers for it later
// through the offer's `reply`, as the offer would have.  Until the step
// answers otherwise, it stands for those held as it was and, in the turn lane,
// its turn key offers none of its steps ordered after it; those owed an offer
// meanwhile get it once it answered.  Why: the offer never waits on that work,
// while a woken key still lifts one step at a time and a key's steps still go
// in order.
//
// A hold is recorded by the effect it passes `held`, which the step's
// owner runs inside its own marks, since the offer has let the step's lock
// go, and whose record then shows it; so is its lifting, once the step is
// offered again and starts or ends.

import { Clock, Context, Deferred, Duration, Effect, Fiber, Queue, References } from "effect";
import { type Hold, type StepRef, stepId } from "./model.ts";
import { type Micros, now } from "./time.ts";

// How many offers a pass makes before it lets others have the thread.  Why:
// Effect's own yield counts operations since a fiber last resumed, and an
// offer that waits for a lock restarts that count, so a pass over thousands
// held the thread for seconds.
const OFFERS_A_TURN = 8;
// How many steps held on the same keys a pass offers again when their time
// comes, while none of them starts.  Why: the first may be held for more than
// the turn that came, as a signed-in account's step, and one behind it go.
const HOLDS_A_TURN = 8;
// The longest a hold that wakes may last to stand for the steps behind, in µs:
// well past the minute between two checks of a site that gives no answer, which
// the offer that brings the check counts from a moment later.
// Why: a longer one, as for an account's hour, is news to each, and their owner
// lets go of what they hold meanwhile (`FOUND_FOR`).
const STANDS_FOR = 90_000_000;
/** The longest a hold that tells its time may last, in µs, for its step to keep what its offer found (`Offered`). */
export const FOUND_FOR = 60_000_000;

export type Lane = "now" | "question" | "turn";
/**
 * What an offer answers.  `wait`: its owner works on the step away from the
 * Dispatcher's fiber, as a look at a drive, or its task is busy; the step
 * stays ready, showing the hold it had, and is offered again once `key`
 * wakes or, without one, once its owner answers for it (`Answer`).  Until
 * it answers again, the steps held as it is wait for its answer, so a woken
 * key lifts one step at a time, and in the turn lane so do the steps of its
 * turn key ordered after it, so its order holds.
 */
export type Offered =
  | { readonly _tag: "started" }
  | { readonly _tag: "ended" }
  // `found`: what the offer was given, which its owner keeps across this
  // hold: the step's next offer is given it again.  An owner's later answer
  // may keep it the same way.
  | { readonly _tag: "hold"; readonly hold: Hold; readonly found?: unknown }
  | { readonly _tag: "wait"; readonly key?: string };
/**
 * What an owner answers later, through an offer's `reply`, for a step whose
 * offer answered `wait` without a key: what its offer would have, or
 * `again`, to be offered again with `found`, which that offer alone is
 * given, unless it answers a hold that keeps it.  A reply counts only for the offer it came with: a step withdrawn,
 * readied again or offered again since takes none, and `found` goes with it.
 */
export type Answer =
  | Exclude<Offered, { readonly _tag: "wait" }>
  | { readonly _tag: "again"; readonly found: unknown };
export type Reply = (a: Answer) => Effect.Effect<void>;
/**
 * In an offer, what the clock read as the pass chose its step, and whether a
 * key woke since.  Unset elsewhere, and once the offer answers, so a fiber it
 * started never reads it.
 * A turn that came up since is no step's yet, nor is a look-up slot that came
 * free: whoever gives them out holds the step, and the pass offers the first
 * in order.  Why: with thousands waiting an offer is always under way when a
 * site's turn comes up, and took it from a Start now each time; and a
 * playlist's look-up frees its slot as its last video is offered, which then
 * went before its first.
 */
export const ChosenAt = Context.Reference<{ at?: Micros; woke?: (key: string) => boolean }>(
  "arroxy/core/ChosenAt",
  { defaultValue: () => ({}) },
);

const spends = (h: Hold) => !h.tryNow || h.spends === true;

/** What holds the lines steps wait in, as their owner says it. */
export interface Lines {
  /**
   * The hold of a line now; undefined where its first may go.  `shut`: it
   * holds a step whatever else does.  Read at once, from memory.
   */
  readonly now: (line: string) => { readonly hold: Hold | undefined; readonly shut: boolean };
  /** The same for one more that waits in it from here on, so its key wakes for it. */
  readonly join: (line: string) => Effect.Effect<Hold | undefined>;
  /** One came to wait in it, or left. */
  readonly moved?: (line: string) => void;
}
/** A step that waits in a line. */
export interface InLine {
  readonly step: StepRef;
  readonly line: string;
}
// The steps held on the same keys (`Entry.on`), and those among them that stand
// for the others: see "An owed step isn't offered" above.
interface Alike {
  readonly keys: ReadonlyArray<string>;
  readonly steps: Set<Entry>;
  // How many wakes had been made (`wakeCount`) at the last of one of the keys.
  woke: number;
  // How many of them wait for their owner's answer.
  asking: number;
  // The latest `heldAt` of those whose hold stands for others (`Entry.stands`),
  // -1 for none, and how many have it.
  newest: number;
  atNewest: number;
}

interface Entry {
  readonly step: StepRef;
  readonly turn: string;
  readonly lane: Lane;
  readonly order: number; // within its turn key, lowest first
  // The key it takes turns by: its turn key in the turn lane, its turn
  // key's fill-in key when it fills in an open question; none otherwise.
  readonly rotates?: string;
  readonly redo: boolean; // redoes a turn its key already took: starting takes none
  readonly seq: number;
  held?: Hold;
  // How many wakes had been made (`wakeCount`) when the offer that brought its
  // hold began: a key of the hold woken since is news to it.
  heldAt: number;
  // Whether its hold says what others held alike would get: one an offer
  // answered, never one a run ended with, which began before.
  stands?: boolean;
  // Its hold's keys as one text, by which the steps held alike are found: a
  // pass reads it of every step, so it is made once.
  on?: string;
  alike?: Alike;
  past?: Hold; // what it was readied past, as by Try now, until its owner answers
  again?: true; // offered again in the next pass, its hold still shown
  timer?: Fiber.Fiber<void>;
  // Until it is offered again: the key its `wait` answer named, or `true`
  // for its owner's answer.
  waiting?: string | true;
  askedAt?: number; // the wake count when its last `wait` offer began
  asked?: number; // which offer its owner's reply counts for
  early?: Answer; // that reply, given before its offer's answer was taken
  found?: unknown; // for its next offer, from an `again` answer
  // From its first `wait` answer until it answers otherwise.
  asking?: true;
}

const laneOrder: Readonly<Record<Lane, number>> = { now: 0, question: 1, turn: 2 };

// How often the wall clock is compared with the monotonic one, and how far
// apart they may move in that time before it counts as a wake or a jump.
const CLOCK_CHECK = Duration.seconds(30);
const JUMP = 5_000_000; // µs
const monotonic = Effect.map(Clock.monotonicTimeNanos, (ns) => Number(ns / 1000n));

export const makeDispatcher = Effect.fn(function* (
  // `found`: what its owner's last `again` answer gave, if anything.
  // `reply`: its owner's later answer, for a `wait` without a key.
  offer: (s: StepRef, found: unknown, reply: Reply) => Effect.Effect<Offered>,
  // `line`: its hold didn't come or go, but its line, or the step that stands
  // for it, says something else;
  // `lets_go`: which lasts too long to keep what its last offer found.
  held: (
    s: StepRef,
    record: Effect.Effect<void>,
    line?: "said" | "lets_go",
  ) => Effect.Effect<void> = (_, record) => record,
  // A hold as it is kept and shown, its times and keys unchanged.
  worded: (h: Hold) => Effect.Effect<Hold> = Effect.succeed,
  lines: Lines = {
    now: () => ({ hold: undefined, shut: false }),
    join: () => Effect.succeed(undefined),
  },
) {
  const entries = new Map<string, Entry>();
  // The same by task, since each record of a task, of a list above it and of
  // the queue reads its own, among 10,000 waiting.
  const ofTask = new Map<string, Set<Entry>>();
  // The ready steps by `turnOrder`, until one joins, leaves or takes a turn.
  let ordered: ReadonlyArray<Entry> | undefined;
  // Answers whether those it stood for have nobody now.
  const drop = (id: string): boolean => {
    const e = entries.get(id);
    if (e === undefined) return false;
    entries.delete(id);
    ordered = undefined;
    const line = e.held?.line;
    const lapsed = answers(e);
    const own = ofTask.get(e.step.task)!;
    own.delete(e);
    if (own.size === 0) ofTask.delete(e.step.task);
    if (line !== undefined) lines.moved?.(line);
    return lapsed;
  };
  // Whether a step was withdrawn or readied again that stood for others, so none
  // does now: they go with the next pass, which the check of the clocks brings
  // at the latest.
  let leftBehind = false;
  const put = (e: Entry) => {
    if (drop(stepId(e.step))) leftBehind = true;
    entries.set(stepId(e.step), e);
    ordered = undefined;
    const own = ofTask.get(e.step.task);
    if (own === undefined) ofTask.set(e.step.task, new Set([e]));
    else own.add(e);
  };
  // Each ready step's last hold, and by its keys the last hold that wakes
  // (`Hold.wakes`), whose time holds for each step such a hold holds on them.
  const lastHolds = new Map<string, Hold>();
  const latest = new Map<string, Hold>();
  // The keys a line's own hold came with last, by the line and the lane, whose
  // steps wake on more: what one that joins the line is held on.
  const lineKeys = new Map<string, ReadonlyArray<string>>();
  const lineKey = (line: string, lane: Lane) => `${lane}:${line}`;
  const lastTurn = new Map<string, number>();
  // Each key's latest turn, by the step that took it, with the key's last
  // turn before it: what a step that redoes that turn gives back.
  const lastStart = new Map<string, { readonly step: string; readonly before?: number }>();
  // When each turn key was first readied, or named by `arrive`: keys whose
  // last turns tie, as those that never had one, go in that order, each its
  // steps by order, so the order is total.
  const arrived = new Map<string, number>();
  // When each key last woke.  A hold that lands after its key woke, as a
  // running step's slot hold can when the slot frees in between, is
  // already lifted: no later wake may come for it.
  const lastWake = new Map<string, number>();
  const wakes = yield* Queue.unbounded<undefined>();
  // Who waits for each step's next answer (`answered`): told once it is
  // held, started, ended or withdrawn.
  const waiting = new Map<string, Array<Deferred.Deferred<void>>>();
  // Who waits for the wakes made so far (`caughtUp`): each is told once a
  // pass that began after it asked is over.
  let behind: Array<Deferred.Deferred<void>> = [];
  const settle = (id: string) =>
    Effect.suspend(() => {
      const ds = waiting.get(id) ?? [];
      waiting.delete(id);
      return Effect.forEach(ds, (d) => Deferred.succeed(d, undefined), { discard: true });
    });
  // Waits until step `id` is next held, started, ended or withdrawn.
  const answered = (id: string) =>
    Effect.gen(function* () {
      const d = yield* Deferred.make<void>();
      waiting.set(id, [...(waiting.get(id) ?? []), d]);
      yield* Effect.ensuring(
        Deferred.await(d),
        Effect.sync(() => {
          const rest = (waiting.get(id) ?? []).filter((x) => x !== d);
          if (rest.length === 0) waiting.delete(id);
          else waiting.set(id, rest);
        }),
      );
    });
  let seq = 0;
  let turns = 0;
  // Every hold's keys, by `Entry.on`, and by each key.
  const alike = new Map<string, Alike>();
  const alikeOn = new Map<string, Set<Alike>>();
  // By turn key, the steps in the turn lane that answered `wait`, which hold
  // back the steps of theirs ordered after them.
  const waitingIn = new Map<string, Set<Entry>>();
  // By wait key, the steps waiting on it.
  const waiters = new Map<string, Set<Entry>>();
  const inSet = <K, V>(m: Map<K, Set<V>>, k: K, e: V, add: boolean) => {
    const s = m.get(k) ?? new Set<V>();
    if (add) s.add(e);
    else s.delete(e);
    if (s.size > 0) m.set(k, s);
    else m.delete(k);
  };

  const rank = (e: Entry) => (e.rotates === undefined ? laneOrder[e.lane] : laneOrder.turn);
  const inOrder = (a: Entry, b: Entry) =>
    rank(a) - rank(b) ||
    (a.rotates !== undefined && b.rotates !== undefined
      ? (lastTurn.get(a.rotates) ?? -1) - (lastTurn.get(b.rotates) ?? -1) ||
        (arrived.get(a.rotates) ?? 0) - (arrived.get(b.rotates) ?? 0) ||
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

  // A key steps take turns by (`Entry.rotates`): a turn key, or a turn
  // key's fill-in key, which no step ever waits in.
  interface TurnKey {
    readonly key: string;
    readonly steps: Entry[]; // by order, then seq
    at: number; // its first step the pass may still offer
  }
  const keyOrder = (a: TurnKey, b: TurnKey) =>
    (lastTurn.get(a.key) ?? -1) - (lastTurn.get(b.key) ?? -1) ||
    (arrived.get(a.key) ?? 0) - (arrived.get(b.key) ?? 0);

  // A pass's order, sorted once when it starts: the steps outside the turn
  // lane, then each turn key's steps, keys in turn order, each list behind
  // a cursor.  `first` answers the first step `offerable` takes: a step it
  // passes over stays passed, since in a pass a step becomes offerable only
  // by a ready, a reoffer, a wake or its hold's time, which `place` puts back
  // in front of the cursor, or once others stand for it no more, for which
  // another pass takes this one's place (`again`).  `moved` puts a key whose last turn changed (`setTurn`) where
  // a new sort would.
  const passOrder = (ready: ReadonlyArray<Entry>, offerable: (e: Entry) => boolean) => {
    const sorted = [...ready].sort(inOrder);
    const fixed = sorted.filter((x) => x.rotates === undefined);
    const byTurn = new Map<string, TurnKey>();
    const keys: Array<TurnKey> = [];
    for (const x of sorted)
      if (x.rotates !== undefined) {
        const k = byTurn.get(x.rotates);
        if (k !== undefined) k.steps.push(x);
        else {
          const n: TurnKey = { key: x.rotates, steps: [x], at: 0 };
          byTurn.set(x.rotates, n);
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
        for (let i = ki; i < keys.length; i++) {
          const k = keys[i]!;
          // A key a step of which waits offers its steps up to the first
          // that waits, and the steps that wait once woken: none after.
          // Only a turn key's steps wait in it.
          const waiting = waitingIn.get(k.key);
          if (waiting !== undefined) {
            const head = [...waiting].sort(inOrder)[0]!;
            for (let j = k.at; j < k.steps.length && inOrder(k.steps[j]!, head) <= 0; j++)
              if (offerable(k.steps[j]!)) return k.steps[j];
            const due = [...waiting].filter(offerable).sort(inOrder)[0];
            if (due !== undefined) return due;
            continue;
          }
          for (; k.at < k.steps.length; k.at++) if (offerable(k.steps[k.at]!)) return k.steps[k.at];
          if (i === ki) ki++;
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
        if (e.rotates === undefined) {
          const i = placeOf(fixed, e, inOrder, 0);
          if (fixed[i] !== e) fixed.splice(i, 0, e);
          fi = Math.min(fi, i);
          return;
        }
        let k = byTurn.get(e.rotates);
        if (k === undefined) {
          k = { key: e.rotates, steps: [], at: 0 };
          byTurn.set(e.rotates, k);
        }
        seat(k);
        const i = placeOf(k.steps, e, inOrder, 0);
        if (k.steps[i] !== e) k.steps.splice(i, 0, e);
        k.at = Math.min(k.at, i);
      },
    };
  };
  let running:
    | (ReturnType<typeof passOrder> & {
        readonly retry: (e: Entry) => void;
        readonly heldUntil: (until: number) => void;
        // It went past steps that may go now: another takes its place.
        stale: boolean;
      })
    | undefined;
  let offers = 0;
  // How many wakes were made, and the count at each key's last.
  let wakeCount = 0;
  const keyWoke = new Map<string, number>();

  // Whether a key of its hold woke since the offer that brought it began.
  const owed = (e: Entry) => e.alike !== undefined && e.alike.woke > e.heldAt;
  // Whether one of `a` has what a step held on those keys, and maybe others,
  // would get: it was held after `woke`, or its owner is at work on it.
  const stands = (a: Alike, woke: number) => a.asking > 0 || a.newest >= woke;
  // Whether others stand for `e`, which is owed an offer: for each key of its
  // hold, one held on that key and on none that `e` isn't.
  const stoodFor = (e: Entry) => {
    const { keys, woke } = e.alike!;
    if (stands(e.alike!, woke)) return true;
    return keys.every((k) => {
      for (const a of alikeOn.get(k)!)
        if (stands(a, woke) && a.keys.every((x) => keys.includes(x))) return true;
      return false;
    });
  };
  // Whether any step is held on all of its keys, so may have been behind it.
  // Why: each of thousands that wait by themselves, as for their own backoffs,
  // would else end the pass as it goes.
  const othersOn = (a: Alike) => {
    if (a.steps.size > 0) return true;
    const [first, ...rest] = a.keys;
    for (const o of alikeOn.get(first!) ?? [])
      if (rest.every((k) => o.keys.includes(k))) return true;
    return false;
  };
  const count = (a: Alike, e: Entry) => {
    if (e.stands !== true || e.heldAt < a.newest) return;
    if (e.heldAt > a.newest) a.atNewest = 0;
    a.newest = e.heldAt;
    a.atNewest++;
  };
  // Has a pass run soon.
  const soon = () => void Queue.offerUnsafe(wakes, undefined);
  // A pass looks again at every step, the one under way ending for it: those
  // it went past may go now.
  const again = () => {
    if (running !== undefined) running.stale = true;
    soon();
  };
  // `e` answers other than `wait`, held as `hold` from an offer begun at `at`
  // wakes, or it goes: its turn key goes on.  Answers whether those it stood
  // for have nobody now.
  const answers = (e: Entry, hold?: Hold, at = wakeCount, stood = false): boolean => {
    endWaiting(e);
    delete e.again;
    const { on, alike: was } = e;
    const stoodBefore = was !== undefined && stands(was, was.woke);
    const { asking } = e;
    if (asking === true) {
      delete e.asking;
      if (was !== undefined) was.asking--;
      if (e.lane === "turn") inSet(waitingIn, e.turn, e, false);
    }
    if (was !== undefined) {
      was.steps.delete(e);
      if (e.stands === true && e.heldAt === was.newest && --was.atNewest === 0) {
        was.newest = -1;
        for (const x of was.steps) count(was, x);
      }
    }
    delete e.held;
    delete e.on;
    delete e.alike;
    delete e.stands;
    if (hold !== undefined) {
      e.held = hold;
      e.heldAt = at;
      e.on = JSON.stringify(hold.keys);
      e.stands = stood && spends(hold);
      let a = alike.get(e.on);
      if (a === undefined) {
        const woke = Math.max(0, ...hold.keys.map((k) => keyWoke.get(k) ?? 0));
        a = { keys: hold.keys, steps: new Set(), woke, asking: 0, newest: -1, atNewest: 0 };
        alike.set(e.on, a);
        for (const k of hold.keys) inSet(alikeOn, k, a, true);
      }
      e.alike = a;
      a.steps.add(e);
      count(a, e);
    }
    if (was !== undefined && was.steps.size === 0) {
      alike.delete(on!);
      for (const k of was.keys) inSet(alikeOn, k, was, false);
    }
    const lapsed = stoodBefore && !stands(was!, was!.woke) && othersOn(was!);
    // Those behind it in its turn, which no pass went past, and those that
    // waited for its answer.
    if (asking === true) (lapsed ? again : soon)();
    return lapsed;
  };
  // `e` answered `wait` on `key`, or on its owner's answer, to an offer begun
  // at `asked` wakes.
  const startWait = (e: Entry, key: string | undefined, asked: number) => {
    e.waiting = key ?? true;
    e.askedAt = asked;
    delete e.again;
    if (key !== undefined) inSet(waiters, key, e, true);
    if (e.asking === true) return;
    e.asking = true;
    if (e.alike !== undefined) e.alike.asking++;
    if (e.lane === "turn") inSet(waitingIn, e.turn, e, true);
  };
  // Its wait key woke, or its owner answered `again`: offered again.
  const endWaiting = (e: Entry) => {
    if (e.waiting === undefined) return;
    if (e.waiting !== true) inSet(waiters, e.waiting, e, false);
    delete e.waiting;
    e.again = true;
  };

  // An event key: something it names changed.  Only its owner says so: the
  // Dispatcher never wakes one by itself.
  const wake = (key: string) =>
    Effect.flatMap(now, (at) => {
      lastWake.set(key, at);
      keyWoke.set(key, ++wakeCount);
      for (const e of waiters.get(key) ?? []) {
        endWaiting(e);
        running?.retry(e);
      }
      for (const a of alikeOn.get(key) ?? []) {
        a.woke = wakeCount;
        if (running !== undefined) for (const e of a.steps) running.retry(e);
      }
      return Queue.offer(wakes, undefined);
    });
  // Every write of a key's last turn, so the running pass moves the key.
  const setTurn = (turn: string, last: number | undefined) => {
    if (last === undefined) lastTurn.delete(turn);
    else lastTurn.set(turn, last);
    ordered = undefined;
    running?.moved(turn);
  };
  // The order they would start in, were nothing to hold them: one of each turn
  // key, then the next of each, as every start takes its key's turn.
  const turnOrder = (): ReadonlyArray<Entry> => {
    if (ordered !== undefined) return ordered;
    const took = new Map<string, number>();
    ordered = [...entries.values()]
      .sort(inOrder)
      .map((e) => {
        if (e.rotates === undefined) return { e, round: -1 };
        const round = took.get(e.rotates) ?? 0;
        if (!e.redo) took.set(e.rotates, round + 1);
        return { e, round };
      })
      .sort((a, b) => a.round - b.round)
      .map(({ e }) => e);
    return ordered;
  };

  // One pass: offers every step that isn't held, every held one that is owed an
  // offer and that no other stands for, and every one whose hold's time came,
  // each time the first in order, so a turn taken during the pass moves its
  // key behind the others.  A step whose own time came is offered whoever
  // stands for it, since its timer has fired and nothing else may wake it,
  // unless its hold wakes.
  // `each`: the keys on which each step is offered though its hold wakes.
  // Answers whether it ended for another to take its place, which goes on with
  // these.
  const pass = (each: Set<string>) =>
    Effect.gen(function* () {
      let at = yield* now;
      const tried = new Set<string>();
      const lifted = (x: Entry) =>
        x.waiting === undefined &&
        (x.again === true ||
          x.held === undefined ||
          (x.held.until !== undefined &&
            x.held.until <= at &&
            (x.held.wakes !== true || each.has(x.on!))) ||
          (owed(x) && !stoodFor(x)));
      const order = passOrder([...entries.values()], (x) => {
        const id = stepId(x.step);
        return entries.get(id) === x && !tried.has(id) && (lifted(x) || isNext(x));
      });
      // Offered though the pass tried it or went past it.
      const retry = (e: Entry) => {
        tried.delete(stepId(e.step));
        order.place(e);
      };
      // The earliest time a hold ends at after `at`.
      let nextDue = Infinity;
      const heldUntil = (until: number) => {
        if (until > at) nextDue = Math.min(nextDue, until);
      };
      // The steps whose hold's time came, by the keys they are held on.
      // `next`, the one of them offered again now; `left`, how many more may
      // answer a hold before the rest wait.
      interface Due {
        readonly steps: Set<Entry>;
        next?: Entry | undefined;
        left: number;
      }
      let due = new Map<string, Due>();
      const isNext = (x: Entry) => {
        for (const d of due.values()) if (d.next === x) return true;
        return false;
      };
      let dueUpTo = at;
      // The clock came to `nextDue`: keys on which no step came due since the
      // last time go on where they were.  Or the pass starts, whose order has
      // every step that is due but those whose holds wake: of these it gets
      // the first on each keys.
      const comeDue = (starts = false) => {
        nextDue = Infinity;
        const now_ = new Map<string, Due>();
        const fresh = new Set<string>();
        // Keys on which such a hold still holds one step, so all of them, or
        // a Start now waits for its owner's answer.
        const still = new Set<string>();
        for (const x of entries.values()) {
          const until = x.held?.until;
          const wakes_ = x.held?.wakes === true;
          if (until === undefined && !wakes_) continue;
          const on = x.on!;
          if (wakes_ && ((until ?? Infinity) > at || (x.waiting !== undefined && x.lane === "now")))
            still.add(on);
          if (until === undefined) continue;
          if (x.waiting !== undefined) continue;
          heldUntil(until);
          if (until > at || (starts && !wakes_)) continue;
          const d = now_.get(on);
          if (d === undefined) now_.set(on, { steps: new Set([x]), left: HOLDS_A_TURN });
          else d.steps.add(x);
          if (until <= dueUpTo && !starts) continue;
          fresh.add(on);
          if (!starts && !tried.has(stepId(x.step))) order.place(x);
        }
        for (const [on, d] of due) if (!fresh.has(on)) now_.set(on, d);
        if (!starts) for (const on of fresh) each.delete(on);
        due = now_;
        dueUpTo = at;
        for (const on of fresh) if (!still.has(on)) offerNext(due.get(on)!);
      };
      // Offers the first in order of `d` that is still due and behind no step
      // that waits, each once.
      const offerNext = (d: Due) => {
        d.next = undefined;
        for (const x of d.steps) {
          if (entries.get(stepId(x.step)) !== x || x.waiting !== undefined) continue;
          if (x.held?.until === undefined || x.held.until > at) continue;
          if (d.next !== undefined && inOrder(d.next, x) < 0) continue;
          const waits = x.lane === "turn" ? waitingIn.get(x.turn) : undefined;
          if (![...(waits ?? [])].some((w) => inOrder(w, x) < 0)) d.next = x;
        }
        if (d.next === undefined) return;
        d.steps.delete(d.next);
        retry(d.next);
      };
      // `e` was offered: the next of its due steps goes, up to the first held
      // after one started, whose hold says when the turn after comes, or held
      // by a hold that wakes, or a Start now that waits for its owner's answer.
      const offeredDue = (e: Entry, started: boolean) => {
        for (const d of due.values()) {
          if (d.next !== e) continue;
          d.next = undefined;
          if (started) d.left = 1;
          else if (
            e.waiting !== undefined
              ? e.lane === "now"
              : e.held?.wakes === true && (e.held.until ?? Infinity) > at
          )
            d.left = 0;
          else if (entries.get(stepId(e.step)) === e) d.left--;
          if (d.left > 0) offerNext(d);
        }
      };
      const self = (running = Object.assign(order, { retry, heldUntil, stale: false }));
      comeDue(true);
      // The step offered last, and whether it started.
      let last: Entry | undefined;
      let took = false;
      for (;;) {
        if (offers % OFFERS_A_TURN === 0) yield* Effect.yieldNow;
        at = Math.max(at, yield* now);
        if (last !== undefined) offeredDue(last, took);
        if (nextDue <= at) comeDue();
        if (self.stale) return true;
        const e = order.first();
        if (e === undefined) return self.stale;
        last = e;
        took = false;
        const id = stepId(e.step);
        tried.add(id);
        // Its owner has nothing to answer it but what its line says, unless it
        // keeps something its owner lets go of meanwhile (`found`).
        const line = e.held === undefined || e.held.byLine === true ? undefined : e.held.line;
        const on = line === undefined ? undefined : lineKeys.get(lineKey(line, e.lane));
        if (
          on !== undefined &&
          e.again !== true &&
          e.found === undefined &&
          e.waiting === undefined
        ) {
          const own = e.held!;
          const joinsAt = wakeCount;
          const joins = yield* lines.join(line!);
          if (joins !== undefined) {
            // Unless it was withdrawn or readied again meanwhile.
            if (entries.get(id) === e && e.held === own) {
              const { followsUse } = own;
              yield* hold(
                e,
                { ...joins, keys: on, ...(followsUse ? { followsUse } : {}) },
                joinsAt,
              );
            }
            continue;
          }
        }
        const wakesBefore = wakeCount;
        const found = e.found;
        delete e.found;
        delete e.early;
        const asked = ++offers;
        e.asked = asked;
        // Taken at once while it waits on it, else when its offer answers;
        // a withdrawn entry waits on nothing and is offered no more.
        const reply: Reply = (a) =>
          Effect.suspend(() => {
            if (e.asked !== asked) return Effect.void;
            if (e.waiting === true) return answerTo(e, a);
            if (e.waiting === undefined) e.early = a;
            return Effect.void;
          });
        const chosen: (typeof ChosenAt)["Service"] = {
          at,
          woke: (key) => (keyWoke.get(key) ?? 0) > wakesBefore,
        };
        const r = yield* Effect.provideService(offer(e.step, found, reply), ChosenAt, chosen);
        delete chosen.at;
        delete chosen.woke;
        const early = e.early;
        delete e.early;
        // Unless the step was withdrawn or readied again while it was offered.
        const current = entries.get(id) === e;
        const before = e.held;
        const beforeOn = e.on;
        if (r._tag === "wait") {
          if (!current) continue;
          // Kept for the offer its key wakes.
          if (r.key !== undefined && found !== undefined) e.found = found;
          startWait(e, r.key, wakesBefore);
          // Its owner answered, or its key woke, since the offer began.
          if (r.key === undefined) {
            if (early !== undefined) yield* answerTo(e, early);
          } else if ((keyWoke.get(r.key) ?? 0) > wakesBefore) {
            endWaiting(e);
            retry(e);
          }
          continue;
        }
        if (r._tag === "hold") {
          if (current) yield* hold(e, r.hold, wakesBefore);
          // Its turn came, and what holds it now doesn't stand for those
          // behind it.
          if (before?.wakes === true && before.until! <= at) {
            const on = beforeOn!;
            if (
              r.hold.wakes === true &&
              (r.hold.byLine === true || (r.hold.until ?? at) - at <= STANDS_FOR)
            )
              each.delete(on);
            else if (!each.has(on)) {
              each.add(on);
              for (const x of entries.values())
                if (x.held?.wakes === true && x.on === on && !tried.has(stepId(x.step)))
                  order.place(x);
            }
          }
          if (current && r.found !== undefined) e.found = r.found;
          continue;
        }
        took = r._tag === "started";
        yield* gone(e, took);
      }
    });

  // The step's hold, if any, lifted, whichever way: recorded as a hold is, so
  // the owner's record stops showing it with the owner's next event.
  const lift = (step: StepRef) =>
    Effect.suspend(() =>
      lastHolds.has(stepId(step))
        ? held(
            step,
            Effect.sync(() => void lastHolds.delete(stepId(step))),
          )
        : Effect.void,
    );

  // `e` started, taking its turn key's turn, or ended: no longer ready.
  const gone = (e: Entry, started: boolean) =>
    Effect.gen(function* () {
      const id = stepId(e.step);
      if (entries.get(id) === e && drop(id)) again();
      if (!entries.has(id)) yield* lift(e.step);
      if (e.timer !== undefined) yield* Fiber.interrupt(e.timer);
      if (started && e.rotates !== undefined && !e.redo) {
        const before = lastTurn.get(e.rotates);
        lastStart.set(e.rotates, { step: id, ...(before === undefined ? {} : { before }) });
        setTurn(e.rotates, ++turns);
      }
      yield* settle(id);
    });

  // Its owner's answer for `e`, which waits on it, taken as its offer's
  // would have been, the wakes made since that offer began included.
  const answerTo = (e: Entry, a: Answer) =>
    Effect.gen(function* () {
      if (a._tag === "again") {
        e.found = a.found;
        endWaiting(e);
        running?.retry(e);
        return yield* Queue.offer(wakes, undefined);
      }
      if (a._tag !== "hold") return yield* gone(e, a._tag === "started");
      if (a.found !== undefined) e.found = a.found;
      yield* hold(e, a.hold, e.askedAt!);
    });

  // `e` is held, by an offer that began at `at` wakes, or, as `ended` says, by
  // how its run ended, when `at` wakes had been made.
  const hold = (e: Entry, answered: Hold, at: number, ended = false) =>
    Effect.gen(function* () {
      const h = yield* worded(answered);
      // Withdrawn or readied again meanwhile.
      if (entries.get(stepId(e.step)) !== e) return;
      for (const line of new Set([e.held?.line, h.line]))
        if (line !== undefined && e.held?.line !== h.line) lines.moved?.(line);
      if (answers(e, h, at, !ended)) again();
      delete e.past;
      // Lifted before it landed: offered again, whoever stands for it, since
      // `offered` and `caughtUp` wait for that.
      if (owed(e)) {
        e.again = true;
        running?.retry(e);
        soon();
      }
      // What the owner's record reads, in the owner's marks.
      yield* held(
        e.step,
        Effect.sync(() => {
          lastHolds.set(stepId(e.step), h);
          if (h.byLine === true) lineKeys.set(lineKey(h.line!, e.lane), h.keys);
          else if (h.wakes === true) {
            const on = JSON.stringify(h.keys);
            const said = latest.get(on);
            latest.set(on, h);
            // The others' holds read its time from now on.
            if (said !== undefined && said.until !== h.until) tellSoon(on, tellAlike(on));
          }
        }),
      );
      yield* settle(stepId(e.step));
      if (e.timer !== undefined) yield* Fiber.interrupt(e.timer);
      if (h.until !== undefined) running?.heldUntil(h.until);
      if (h.until !== undefined && h.wakes !== true) {
        const wait = Math.max(0, h.until - (yield* now));
        // Its own fiber yields, though readied where yielding is off, as
        // Tasks readies new tasks.
        // A timer may fire a hair before the wall clock reads the hold's
        // time, so it then sleeps what is left.  Why: many steps wait for one
        // moment, as for a site's spacing, and a step offered a hair early
        // is offered alone, so it would start ahead of those ordered before
        // it.  The step is marked due rather than left to the pass's own
        // reading of the clock, which may have been set back since, with
        // nothing left to arm again.
        const rest = Effect.map(now, (at) => Math.ceil(h.until! - at));
        e.timer = yield* Effect.forkDetach(
          Effect.andThen(
            Effect.gen(function* () {
              for (let us = Math.ceil(wait); us > 0; us = yield* rest)
                yield* Effect.sleep(Duration.micros(BigInt(us)));
            }),
            Effect.suspend(() => {
              e.again = true;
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
      if (drop(id)) leftBehind = true;
      if (e?.timer !== undefined) yield* Fiber.interrupt(e.timer);
      yield* lift(step);
      yield* settle(id);
    });

  // Those whose hold reads as something else though none of them got another,
  // by what they share, are told soon, each once however often that came
  // meanwhile.
  const tellings = new Map<string, Effect.Effect<void>>();
  const toTell = yield* Queue.unbounded<string>();
  const tellSoon = (shared: string, all: Effect.Effect<void>) => {
    if (tellings.has(shared)) return;
    tellings.set(shared, all);
    Queue.offerUnsafe(toTell, shared);
  };
  // The steps held on the same keys (`Entry.on`) by a hold that wakes.
  const tellAlike = (on: string) =>
    Effect.gen(function* () {
      let n = 0;
      // As they are now: those held again meanwhile join the set anew.
      const all = [...(alike.get(on)?.steps ?? [])];
      for (const e of all) {
        if (e.on !== on || e.held?.wakes !== true) continue;
        yield* held(e.step, Effect.void, "said");
        if (++n % OFFERS_A_TURN === 0) yield* Effect.yieldNow;
      }
    });
  const tellLine = (line: string) =>
    Effect.gen(function* () {
      let n = 0;
      const all = [...entries.values()];
      for (const e of all) {
        if (e.held?.line !== line || entries.get(stepId(e.step)) !== e) continue;
        const s = lines.now(line).hold;
        const lets =
          e.found !== undefined &&
          e.waiting === undefined &&
          s?.until !== undefined &&
          s.until - (yield* now) > FOUND_FOR;
        if (lets) delete e.found;
        yield* held(e.step, Effect.void, lets ? "lets_go" : "said");
        if (++n % OFFERS_A_TURN === 0) yield* Effect.yieldNow;
      }
    });
  yield* Effect.forkScoped(
    Effect.forever(
      Effect.gen(function* () {
        const shared = yield* Queue.take(toTell);
        const all = tellings.get(shared)!;
        tellings.delete(shared);
        yield* all.pipe(
          Effect.catchCause((c) => Effect.logError("dispatcher told steps in vain", c)),
        );
      }),
    ),
  );

  // Wakes batch: everything queued by the time a pass starts goes into it.
  let each = new Set<string>();
  yield* Effect.forkScoped(
    Effect.forever(
      Effect.gen(function* () {
        yield* Queue.take(wakes);
        yield* Queue.clear(wakes);
        const asked = behind;
        behind = [];
        // A pass that dies is a bug; the next wake still runs one.
        const goesOn = yield* pass(each).pipe(
          Effect.catchCause((c) => Effect.as(Effect.logError("dispatcher pass failed", c), false)),
          Effect.ensuring(Effect.sync(() => (running = undefined))),
        );
        if (goesOn) {
          behind = [...asked, ...behind];
          return soon();
        }
        each = new Set();
        yield* Effect.forEach(asked, (d) => Deferred.succeed(d, undefined), { discard: true });
      }),
    ),
  );

  // Every held step, offered again in the next pass with its hold still
  // shown, as `reoffer` does one.
  const reofferHeld = Effect.suspend(() => {
    for (const e of entries.values())
      if (e.held !== undefined && e.waiting === undefined) {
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
        if (leftBehind) soon();
        leftBehind = false;
      }
    }),
  );

  return {
    // Turn keys arrive in this order, before any step of theirs is readied, so
    // none loses its place to one that arrives before its steps are.
    arrive: (turns: Iterable<string>) =>
      Effect.sync(() => {
        for (const turn of turns) if (!arrived.has(turn)) arrived.set(turn, ++seq);
      }),
    // A step that may run; `hold` when a started step ended with one.  A
    // step readied again, as after a pause or a lane change, is offered
    // afresh: the module that runs it answers a backoff or a cooldown it is
    // still under, so neither is escaped that way.
    // `order`: its place among the steps of its turn key, 0 when absent.
    // `fills`: in the question lane, a step that fills in an open question,
    // such as an entry's probe, which takes turns with the turn keys.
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
        const rotates =
          o.lane === "turn"
            ? o.turn
            : o.lane === "question" && o.fills === true
              ? `${o.turn}\0fills`
              : undefined;
        const key = rotates ?? o.turn;
        if (!arrived.has(key)) arrived.set(key, ++seq);
        const took = lastStart.get(key);
        const again = o.redoes ?? (o.hold?.midway === true ? step : undefined);
        if (again !== undefined && took?.step === stepId(again)) {
          setTurn(key, took.before);
          lastStart.delete(key);
        }
        const e: Entry = {
          step,
          turn: o.turn,
          lane: o.lane,
          order: o.order ?? 0,
          ...(rotates === undefined ? {} : { rotates }),
          redo: o.redoes !== undefined,
          seq: old?.seq ?? ++seq,
          heldAt: wakeCount, // read with `lastWake` below, before anything else runs
        };
        const h = o.hold;
        const past = h ?? lastHolds.get(id) ?? old?.past;
        if (past !== undefined) e.past = past;
        put(e);
        const woke = h?.keys.some((k) => (lastWake.get(k) ?? -1) >= h.since) === true;
        if (h !== undefined && !woke) yield* hold(e, h, e.heldAt, true);
        else {
          // In the running pass, though it offered the step before: a Start
          // now would else wait until a pass over thousands ends.
          running?.retry(e);
          yield* lift(step);
          yield* Queue.offer(wakes, undefined);
        }
      }),
    // A held step offered again in the next pass, as after an edit that may
    // have lifted what it holds on: it keeps its place, its lane and the
    // hold its owner shows until the module that runs it answers again.
    reoffer: (step: StepRef) =>
      Effect.gen(function* () {
        const e = entries.get(stepId(step));
        if (e?.held === undefined || e.waiting !== undefined) return;
        e.again = true;
        running?.place(e);
        yield* Queue.offer(wakes, undefined);
      }),
    // A held step held on `h` instead, with no offer: for an owner that knows
    // what one would answer now.  One due another offer still gets it.
    holdOn: (step: StepRef, h: Hold) =>
      Effect.gen(function* () {
        const e = entries.get(stepId(step));
        if (e?.held === undefined || e.waiting !== undefined) return;
        const due = e.again === true;
        yield* hold(e, h, wakeCount);
        if (!due || entries.get(stepId(step)) !== e) return;
        e.again = true;
        running?.place(e);
        yield* Queue.offer(wakes, undefined);
      }),
    withdraw: (step: StepRef) => withdraw(step),
    // Every ready step of one task, whatever its kind or entry, as a pause
    // or a cancel of a list's task withdraws its walk's steps.
    withdrawTask: (task: string) =>
      Effect.forEach([...(ofTask.get(task) ?? [])], (e) => withdraw(e.step), { discard: true }),
    // The tasks with a ready step, in no order.
    readyTasks: (): Iterable<string> => ofTask.keys(),
    // The task's ready steps, in no order.
    readyOf: (task: string): ReadonlyArray<StepRef> =>
      [...(ofTask.get(task) ?? [])].map((e) => e.step),
    // An event key, such as a resource's slot.
    wake,
    // Waits, at most `within`, until `step` is next held, started, ended or
    // withdrawn, so its owner's record shows it running, ended or held; at
    // once when it isn't ready, shows a hold no offer is lifting, or waits
    // behind a step of its turn key whose offer answered wait.  A write
    // that readies a step answers after it, so the record a client reads
    // back says what the write did, never "in line" for a step about to
    // start.
    offered: (step: StepRef, within: Duration.Input) =>
      Effect.gen(function* () {
        const id = stepId(step);
        const e = entries.get(id);
        if (e === undefined || (e.held !== undefined && e.again !== true)) return;
        // Behind a step of its turn key that waits, it is offered no sooner
        // than that one answers.
        const ahead = e.lane === "turn" ? waitingIn.get(e.turn) : undefined;
        if (ahead !== undefined && !ahead.has(e) && [...ahead].some((w) => inOrder(e, w) > 0))
          return;
        yield* Effect.timeoutOption(answered(id), within);
      }),
    // Waits, at most `within`, until every wake made before the call has
    // been acted on, and those of `steps` still to be offered again, as behind
    // others of their turn key, or whose offer then answered wait have their
    // answer: none of them shows a hold that is already gone.
    caughtUp: (steps: ReadonlyArray<StepRef>, within: Duration.Input) =>
      Effect.gen(function* () {
        const d = yield* Deferred.make<void>();
        behind.push(d);
        yield* Queue.offer(wakes, undefined);
        yield* Deferred.await(d);
        yield* Effect.forEach(
          steps.map(stepId).filter((id) => {
            const e = entries.get(id);
            return e?.waiting !== undefined || e?.again === true;
          }),
          answered,
          { concurrency: "unbounded", discard: true },
        );
      }).pipe(Effect.timeoutOption(within), Effect.asVoid),
    /** The steps in `line` say something else now, and hear so soon. */
    lineTold: (line: string) => Effect.sync(() => tellSoon(line, tellLine(line))),
    /**
     * Offers again each step in a line `of` names, whatever holds it: another
     * line may be its own now, as once the route or the account changed.
     */
    offerLines: (of: (line: string) => boolean) =>
      Effect.suspend(() => {
        let any = false;
        for (const e of entries.values()) {
          if (e.held?.line === undefined || e.waiting !== undefined || !of(e.held.line)) continue;
          e.again = true;
          running?.retry(e);
          any = true;
        }
        return any ? Effect.asVoid(Queue.offer(wakes, undefined)) : Effect.void;
      }),
    /** The keys the step is held on, whatever its hold reads as now. */
    keysOf: (step: StepRef) => lastHolds.get(stepId(step))?.keys,
    /** The code of the hold it last got, whatever it reads as now; asks no line, so it costs the same for thousands. */
    codeOf: (step: StepRef) => lastHolds.get(stepId(step))?.code,
    /** The steps that wait in a line, whatever holds them on their way there, the next to go first. */
    inLines: (): ReadonlyArray<InLine> =>
      turnOrder().flatMap(({ step, held }) =>
        held?.line === undefined ? [] : [{ step, line: held.line }],
      ),
    // The hold the step last got; what its line says now, where that holds it
    // or is shut; one that wakes with the time of the last such hold on its
    // keys, whichever step got it.
    lastHold: (step: StepRef): Hold | undefined => {
      const h = entries.has(stepId(step)) ? lastHolds.get(stepId(step)) : undefined;
      if (h?.line !== undefined) {
        const { hold: now_, shut } = lines.now(h.line);
        if (h.byLine === true || shut)
          return now_ === undefined
            ? undefined
            : { ...now_, keys: h.keys, ...(h.followsUse ? { followsUse: true } : {}) };
      }
      if (h?.wakes !== true) return h;
      const { until: _, ...own } = h;
      const { since, until } = latest.get(JSON.stringify(h.keys)) ?? h;
      return { ...own, since, ...(until === undefined ? {} : { until }) };
    },
    // The hold a ready step was offered again without, as by Try now, while
    // it waits for its turn.
    pastHold: (step: StepRef) => entries.get(stepId(step))?.past,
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
    // The holds of `code` ready steps wait on now.
    holdsOf: (code: string): ReadonlyArray<Hold> =>
      [...entries.values()].flatMap((e) => (e.held?.code === code ? [e.held] : [])),
    // The ready steps held on `key`, those readied first ahead.
    heldOn: (key: string): ReadonlyArray<StepRef> =>
      [...entries.values()].filter((e) => e.held?.keys.includes(key) === true).map((e) => e.step),
    /** The steps held with any of `codes`. */
    heldFor: (codes: ReadonlySet<string>): ReadonlyArray<StepRef> =>
      [...entries.values()]
        .filter((e) => e.held !== undefined && codes.has(e.held.code))
        .map((e) => e.step),
    laneOf: (step: StepRef) => entries.get(stepId(step))?.lane,
  };
});
export type Dispatcher = Effect.Success<ReturnType<typeof makeDispatcher>>;
