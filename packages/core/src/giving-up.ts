// When a download that fails the same way every time gives up, and how many
// of a site's try where nothing gets through (ARCHITECTURE.md, Failures, "A
// download that keeps failing gives up").
//
// `key` names downloads that would fail alike: one site, network, sign-in or
// none, kind of request and folder, so a bad drive or network never makes a
// download look like the bad one.
//
// A download that failed goes on at its own times, each longer than the
// last (`waitAfter`).  Once `SAME_IN_A_ROW` or more (`enough`) different ones
// failed since one last finished, those that haven't tried go while one there
// gets bytes, and else are let in one by one (`mayTry`), each after a tenth
// of the time that has lasted, so a site that is down all day is asked by
// some sixty of thousands.  They are called from the head, the end and the
// middle of the line in turn (`turnOf`), and the first that gets through lets
// all go, so forty dead ones at the head hold up the good ones for some
// twenty minutes.  One let in that never says how its try went, as when it is
// paused, holds the next up for no longer than `LEASE`.
//
// `id` names a download, or one part of it, the same however often it is
// started over.  How often it failed is its caller's to keep.  The rest is
// kept in memory alone, so after a start a success seen before it says
// nothing, and `SAME_IN_A_ROW` try before the others wait again.

import { LEASE, SAME_IN_A_ROW } from "./site-tries.ts";
import type { Micros } from "./time.ts";

const MINUTE = 60 * 1_000_000;
// The wait after each failure in a row, the last repeating.
const LONGEST = 60 * MINUTE;
const PACES = [5 / 60, 0.5, 2, 10, 20, 40].map((m) => m * MINUTE);
// The failures in a row that say it is this download, where others got
// through: about 13 minutes.
const OWN = 5;
// The failure that is the last, after an hour, a day or a week of trying.
const LAST = { hour: 7, day: 30, week: 174, never: Infinity } as const;
/** The `give_up_after` setting's value. */
export type GiveUpAfter = keyof typeof LAST;

// The most failures that make the others wait, however many of a site's fail
// while others finish: what a site that then goes down is asked at once.
const MOST = 200;

// The wait until the next is let in, by how long none got through.
const turnAfter = (lasted: Micros): Micros => Math.min(Math.max(lasted / 10, 2 * MINUTE), LONGEST);

const paceOf = (n: number): Micros => PACES[n - 1] ?? LONGEST;
/**
 * The wait after a step's `n`th backoff in a row, `counted` of them alike
 * and counted: never longer than ten minutes until five are.
 */
export const waitAfter = (n: number, counted: number): Micros =>
  paceOf(counted >= OWN ? counted : Math.min(n, OWN - 1));

interface Group {
  // The two newest that finished, different steps: one of them is another's.
  finished: ReadonlyArray<{ readonly id: string; readonly at: Micros }>;
  // The attempts that got bytes and still run.
  readonly flowing: Set<string>;
  // Those that failed since one last finished, and how many make the others
  // wait: `SAME_IN_A_ROW`, twice as many each time one finished all the same,
  // up to `MOST`, so the dead ones of a list that works are soon past, and
  // `SAME_IN_A_ROW` again once two finished with no failure between.
  readonly failed: Set<string>;
  enough: number;
  // From then on: when that was, when the next that hasn't tried is let in,
  // and which was last.
  since: Micros;
  next: Micros;
  let?: string;
  // How many of those that wait were called.
  called: number;
  // When one of them last failed, on the stamp clock.
  last: Micros;
}

/** `at` is the wall clock's; `stamp`, `before` and `pressed` are the stamp clock's. */
export const makeGivingUp = () => {
  const all = new Map<string, Group>();
  const groupOf = (key: string) => {
    const g: Group = all.get(key) ?? {
      finished: [],
      flowing: new Set(),
      failed: new Set(),
      enough: SAME_IN_A_ROW,
      since: 0,
      next: 0,
      called: 0,
      last: 0,
    };
    all.set(key, g);
    return g;
  };
  // How long until the next is let in.  A time further off than any wait lasts
  // was set before the clock went back.
  const left = (g: Group, at: Micros): Micros =>
    at < g.next && g.next <= at + LONGEST ? g.next - at : 0;
  const closed = (g: Group) => g.failed.size >= g.enough && g.flowing.size === 0;
  return {
    /**
     * `id`'s `tries`th failure in a row that counts, the one before it at
     * `before`.  Answers why it ends: `own`, others finished since that one;
     * `alone`, it tried for as long as the user has downloads try.
     */
    failed: (
      key: string,
      id: string,
      f: {
        readonly tries: number;
        readonly before: Micros | undefined;
        readonly at: Micros;
        readonly stamp: Micros;
        /** Its file's server refused it, which lets those it took before run on. */
        readonly refused?: true;
      },
      after: GiveUpAfter,
    ): "own" | "alone" | undefined => {
      const g = groupOf(key);
      const { before } = f;
      g.last = f.stamp;
      // One that got its bytes before says nothing of whom it lets in now.
      if (f.refused === true) g.flowing.clear();
      const were = g.failed.size;
      g.failed.add(id);
      const closes = were < g.enough && g.failed.size === g.enough;
      if (closes) g.since = f.at;
      if (closes || g.let === id) {
        g.next = f.at + turnAfter(f.at - g.since);
        delete g.let;
      }
      const others = before !== undefined && g.finished.some((t) => t.id !== id && t.at > before);
      if (after !== "never" && f.tries >= OWN && others) return "own";
      return f.tries >= LAST[after] ? "alone" : undefined;
    },
    /** A try the user pressed for failed: that press lets no other in. */
    spent: (key: string, stamp: Micros): void => {
      groupOf(key).last = stamp;
    },
    /**
     * Whether `id` may try.  `pressed`: when the user last had it try, which
     * passes the wait until any of them fails after it: `by_press`.
     */
    mayTry: (
      key: string,
      id: string,
      pressed: Micros | undefined,
      at: Micros,
    ): boolean | "by_press" => {
      const g = all.get(key);
      if (g === undefined || !closed(g) || g.failed.has(id) || g.let === id) return true;
      if (pressed !== undefined && pressed > g.last) return "by_press";
      if (left(g, at) > 0) return false;
      // None waited when the turn came, so how long that has lasted says nothing.
      if (at - g.next > LEASE) g.since = at;
      g.let = id;
      g.next = at + LEASE;
      return true;
    },
    /** How long until the next at `key` is let in: 0 once one may be; none while all go. */
    nextIn: (key: string, at: Micros): Micros | undefined => {
      const g = all.get(key);
      return g === undefined || !closed(g) ? undefined : left(g, at);
    },
    /**
     * Whose turn it is of `line`, those that wait at `key`, in order: the
     * first, the last and the middle one in turn, since dead ones often
     * stand together, as a list's.
     */
    turnOf: <A>(key: string, line: ReadonlyArray<A>): A | undefined =>
      line[Math.floor([0, 1, 0.5][groupOf(key).called++ % 3]! * (line.length - 1))],
    /** `id`'s attempt got its first bytes or word, which lets all go while it runs.  Answers whether others waited. */
    flows: (key: string, id: string): boolean => {
      const g = groupOf(key);
      const waited = closed(g);
      g.flowing.add(id);
      return waited;
    },
    /** `id`'s attempt got all it asked for, which lets all go.  Answers whether others may have waited. */
    finished: (key: string, id: string, stamp: Micros): boolean => {
      const g = groupOf(key);
      g.finished = [{ id, at: stamp }, ...g.finished.filter((t) => t.id !== id)].slice(0, 2);
      const waited = g.failed.size >= g.enough;
      if (waited) g.enough = Math.min(2 * g.enough, MOST);
      else if (g.failed.size === 0) g.enough = SAME_IN_A_ROW;
      g.failed.clear();
      delete g.let;
      return waited;
    },
    /** `id`'s attempt runs no more, however it ended. */
    stops: (key: string, id: string): void => {
      all.get(key)?.flowing.delete(id);
    },
  };
};
