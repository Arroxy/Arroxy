// Which of a site's waiting downloads tries again first (ARCHITECTURE.md,
// Failures, "A wait a newer downloader or time may lift"): one goes, the
// rest wait for how it ends, so hundreds waiting at one site ask it once.
//
// A download that waits asks `turn` each time it is offered, and tells
// `ended` how its try ended.  A try that gets through, one the user pressed
// Try now for included, lets go every download whose wait began before it,
// at the site's own pacing.  With a version it hasn't tried yet, the third
// such try in a row that fails the same way passes those versions over for
// the rest, which wait for the next.  With versions it has tried, only time
// lets one go, at `paces`, and its failure counts toward no such three.
//
// A refusal of the connection itself, as when a site asks whether this is a bot,
// is told here too (`refusedAll`), and spares downloads that haven't asked their
// own (`spares`): they wait with the one refused, or, where they can go out with
// an account instead, do so until a pace has passed and one asks for all.
// Let go and not out yet, they wait again once another is refused so.
//
// The paces begin again once no download waits there.  Its caller keeps them
// over a restart, with a refusal of them all (`pace`, `resume`), so opening
// Arroxy asks a site no sooner than its gap says; the rest is in memory alone,
// so the count of failures begins again.  A try that never says how it ended
// passes its turn on after `LEASE`.  Two at once then do no harm: the site's
// pacing still holds.

import { type Check, taskOfStepId } from "./model.ts";
import type { Micros } from "./time.ts";

const MINUTE = 60 * 1_000_000;
export const LEASE = 10 * MINUTE;
export const SAME_IN_A_ROW = 3;

/** The version of each downloader's tool, by the downloader's id; empty for one that runs none. */
export type Versions = Readonly<Record<string, string>>;

/** Whether `now` has a version `tried` doesn't, that of a downloader it never had included. */
export const untried = (tried: Versions, now: Versions): boolean =>
  Object.entries(now).some(([d, version]) => tried[d] !== version);

/**
 * Whether a downloader in both, one of `of` where given, has another version
 * in `now`.  One only `now` has, as another identity's order brings, is no
 * newer version.
 */
export const updated = (tried: Versions, now: Versions, of?: ReadonlyArray<string>): boolean =>
  Object.entries(now).some(
    ([d, version]) =>
      (of === undefined || of.includes(d)) && tried[d] !== undefined && tried[d] !== version,
  );

export type Turn =
  // It tries now, telling `ended` how it went.
  | { readonly _tag: "go" }
  // Another tries, or its time hasn't come; `until` absent, as with no
  // paces, only a newer version or another's success lets it go.
  | { readonly _tag: "wait"; readonly until?: Micros }
  // Others tried these versions and failed: they count as tried for it too.
  | { readonly _tag: "passed_over" };

/** Where a group's paces stand after a try: when one of them last tried, when time lets the next one go, and how many timed waits came before. */
export interface Pace {
  readonly last: Micros;
  readonly at: Micros;
  readonly waits: number;
}

interface Waiters {
  // The newest versions any of them asked with, which `failed` counts on.
  versions: Versions;
  failed: number;
  // When a try last got through, on the stamp clock.
  opened?: Micros;
  // `fresh`: with a version, or a route, new to it.
  trial?: {
    readonly id: string;
    readonly at: Micros;
    readonly pressed: boolean;
    readonly fresh: boolean;
  };
  // When one of them last tried.
  last?: Micros;
  // When time lets the next one go, and how many timed waits came before;
  // over once none waits.
  next?: { readonly at: Micros; readonly waits: number };
  // The site's last refusal of them all: when, on the stamp clock, with which
  // versions, and of which one it was, unknown after a start.
  refusal?: { readonly stamp: Micros; readonly versions: Versions; readonly by?: string };
  // For those that go another way while it lasts: when one of them asks again,
  // how many such waits came before, and which one asks now.
  again?: {
    readonly at: Micros;
    readonly waits: number;
    readonly asks?: { readonly id: string; readonly at: Micros };
  };
  // Each with when it began to.
  waiting: Map<string, Micros>;
}

/**
 * `paces`: how long each wait in a row lasts before time lets one try, the
 * last repeating; none, and time never does.  `key` names downloads that
 * wait for the same thing: one site, route and set of downloaders.  Times
 * are the wall clock's, but for those said to be the stamp clock's, which
 * never goes back, so a clock set back reorders no wait and its success.
 */
export const makeTries = (paces: ReadonlyArray<Micros>) => {
  const all = new Map<string, Waiters>();
  const waitersOf = (key: string) => {
    const s = all.get(key) ?? { versions: {}, failed: 0, waiting: new Map<string, Micros>() };
    all.set(key, s);
    return s;
  };
  // The key each waits at: it waits at one only.
  const waitsAt = new Map<string, string>();
  // Those of each task, as many tasks may end at once.
  const ofTask = new Map<string, Set<string>>();
  const leave = (id: string) => {
    const s = all.get(waitsAt.get(id) ?? "");
    waitsAt.delete(id);
    if (s === undefined) return;
    const task = taskOfStepId(id);
    const own = ofTask.get(task);
    own?.delete(id);
    if (own?.size === 0) ofTask.delete(task);
    s.waiting.delete(id);
    if (s.waiting.size > 0) return;
    delete s.next;
    delete s.last;
  };
  const enter = (key: string, id: string, since: Micros) => {
    if (waitsAt.get(id) === key) return;
    leave(id);
    waitsAt.set(id, key);
    const own = ofTask.get(taskOfStepId(id));
    if (own === undefined) ofTask.set(taskOfStepId(id), new Set([id]));
    else own.add(id);
    waitersOf(key).waiting.set(id, since);
  };
  const paceOf = (waits: number) => paces[Math.min(waits, paces.length - 1)];
  // Whether `next` is still to come: one further off than its pace was set
  // before the clock went back.
  const ahead = (next: { readonly at: Micros; readonly waits: number }, at: Micros) =>
    at < next.at && next.at <= at + (paceOf(next.waits) ?? 0);
  const schedule = (s: Waiters, waits: number, at: Micros) => {
    const pace = paceOf(waits);
    if (pace !== undefined) s.next = { at: at + pace, waits };
  };
  // When time lets one go: before any wait here is known, as after a start
  // that kept none, `since` its own began.  A time further off than any wait
  // lasts was set before the clock went back: it begins again.
  const due = (s: Waiters, since: Micros, at: Micros): Micros | undefined => {
    const first = paceOf(0);
    if (first === undefined) return undefined;
    const next = s.next ?? { at: since + first, waits: 0 };
    if (next.at <= at + paceOf(next.waits)!) return next.at;
    schedule(s, next.waits, at);
    return s.next!.at;
  };
  return {
    /**
     * `since`: when its wait began, `stamp` the same on the stamp clock;
     * `versions`: those set up now; `fresh`: whether it has something new to
     * try; `pressed`: the user asks for this one.
     */
    turn: (
      key: string,
      w: {
        readonly id: string;
        readonly since: Micros;
        readonly stamp: Micros;
        readonly versions: Versions;
        readonly fresh: boolean;
        readonly pressed: boolean;
      },
      at: Micros,
    ): Turn => {
      const s = waitersOf(key);
      enter(key, w.id, w.since);
      if (updated(s.versions, w.versions)) {
        s.failed = 0;
        delete s.trial;
      }
      s.versions = { ...s.versions, ...w.versions };
      const go = () => {
        s.trial = { id: w.id, at, pressed: w.pressed, fresh: w.fresh };
        return { _tag: "go" } as const;
      };
      if (w.pressed) return go();
      if (s.opened !== undefined && w.stamp < s.opened) return { _tag: "go" };
      if (w.fresh && s.failed >= SAME_IN_A_ROW) return { _tag: "passed_over" };
      if (!w.fresh) {
        const next = due(s, w.since, at);
        if (next === undefined || next > at)
          return { _tag: "wait", ...(next === undefined ? {} : { until: next }) };
      }
      const t = s.trial;
      if (t !== undefined && t.id !== w.id && at < t.at + LEASE && t.at <= at)
        return { _tag: "wait", until: t.at + LEASE };
      return go();
    },
    /** Where their paces stand; none before one has waited, or with no paces. */
    pace: (key: string): Pace | undefined => {
      const { last, next } = all.get(key) ?? {};
      return last === undefined || next === undefined ? undefined : { last, ...next };
    },
    /** Drops a pace resumed for downloads none of which is left; any that waits keeps it. */
    forget: (key: string) => {
      const s = all.get(key);
      if (s === undefined || s.waiting.size > 0) return;
      delete s.next;
      delete s.last;
      delete s.refusal;
      delete s.again;
    },
    /** Since when `id` waits at `key`, if it does. */
    waitsSince: (key: string, id: string): Micros | undefined => all.get(key)?.waiting.get(id),
    /**
     * Goes on at `pace`, as an earlier start kept it for downloads that still
     * wait; `refused`: the site's refusal of them all, if that is what they
     * wait on (`refusedAll`).
     */
    resume: (
      key: string,
      { last, at, waits }: Pace,
      refused?: { readonly stamp: Micros; readonly versions: Versions },
    ) => {
      const s = waitersOf(key);
      s.last = last;
      s.next = { at, waits };
      if (refused === undefined) return;
      s.refusal = refused;
      s.again = { at, waits };
    },
    /**
     * The site refused `id` in a way that holds for all that would ask as it
     * did, with `versions`; `stamp`: `at` on the stamp clock.
     */
    refusedAll: (key: string, id: string, versions: Versions, at: Micros, stamp: Micros) => {
      const s = waitersOf(key);
      s.refusal = { stamp, versions, by: id };
      if (s.again === undefined || !ahead(s.again, at)) {
        const waits = s.again === undefined ? 0 : s.again.waits + 1;
        s.again = { at: at + (paceOf(waits) ?? 0), waits };
      }
      // Those let go since the last success wait for the next one.
      delete s.opened;
    },
    /**
     * Whether the site refused them all at `key`, or, without one, at any, and
     * let none in there since.
     */
    refusesAll: (key?: string): boolean =>
      key === undefined
        ? [...all.values()].some((s) => s.refusal !== undefined)
        : all.get(key)?.refusal !== undefined,
    /**
     * The site's last refusal of them all at `key`: when, on the stamp clock,
     * and with which versions, as a newer one may ask.
     */
    refusalAt: (key: string): { readonly stamp: Micros; readonly versions: Versions } | undefined =>
      all.get(key)?.refusal,
    /**
     * Whether that refusal spares `id`, which hasn't asked since `since` on the
     * stamp clock, from asking: while another waits there; or, for one that can
     * go another way (`elsewhere`), until a pace has passed, when the first to
     * come here is the one that asks for all.  Never the one whose try it is.
     */
    spares: (
      key: string,
      w: { readonly id: string; readonly since: Micros; readonly elsewhere: boolean },
      at: Micros,
    ): boolean => {
      const s = all.get(key);
      if (s?.refusal === undefined || s.refusal.stamp <= w.since) return false;
      if (s.trial?.id === w.id) return false;
      if (!w.elsewhere) return s.next !== undefined;
      const { again } = s;
      if (again === undefined) return false;
      if (ahead(again, at)) return true;
      const { asks } = again;
      if (asks !== undefined && asks.id !== w.id && at < asks.at + LEASE && asks.at <= at)
        return true;
      s.again = { ...again, asks: { id: w.id, at } };
      return false;
    },
    /** Whether `id` is the one of those that go another way which asks for all. */
    asksForAll: (key: string, id: string): boolean => all.get(key)?.again?.asks?.id === id,
    /**
     * The site let one in there that wasn't let go for it, as one already out
     * when another was refused, which ends its refusal of them all.  Answers
     * whether there was one.
     */
    letIn: (key: string, stamp: Micros): boolean => {
      const s = all.get(key);
      if (s?.refusal === undefined) return false;
      delete s.refusal;
      delete s.again;
      delete s.next;
      s.failed = 0;
      s.opened = stamp;
      return true;
    },
    /**
     * Where `id`'s wait, which began at `since`, stands: when one of them
     * last tried, when time lets the next, and whether one does now, when
     * there is no next.
     */
    check: (key: string, id: string, since: Micros, at: Micros): Check => {
      const s = waitersOf(key);
      const { trial, last = since } = s;
      const next = due(s, since, at);
      return trial !== undefined && trial.id !== id && at < trial.at + LEASE
        ? { last, now: true }
        : { last, ...(next === undefined ? {} : { next }) };
    },
    /**
     * How an attempt of `id`, its try or its first, ended: `through`;
     * `same`, the wait again; or `other`, which says nothing of what they
     * wait for.  `stamp`: `at` on the stamp clock.  Answers whether the
     * others are to be offered again.
     */
    ended: (
      key: string,
      id: string,
      how: "through" | "same" | "other",
      at: Micros,
      stamp: Micros,
    ): boolean => {
      const s = waitersOf(key);
      const { trial } = s;
      const mine = trial?.id === id;
      if (mine) delete s.trial;
      if (how === "through" && mine) {
        s.failed = 0;
        s.opened = stamp;
        delete s.next;
        delete s.refusal;
        delete s.again;
      }
      if (how === "same") {
        // One kept for those with an account is no reason for this wait, nor
        // for others to join it.
        if (s.waiting.size === 0 && s.refusal?.by !== id) {
          delete s.refusal;
          delete s.again;
        }
        enter(key, id, at);
        s.last = at;
        // A try the user pressed for says nothing of the next one's time.
        const counts = mine && !trial.pressed;
        if (counts && trial.fresh) s.failed++;
        if (counts || s.next === undefined || s.next.at <= at)
          schedule(s, s.next === undefined ? 0 : s.next.waits + 1, at);
      }
      return mine;
    },
    /** `id` waits no more: read, or on with a sign-in. */
    leave,
    /** Nor does any step of `task`, which ended. */
    taskEnded: (task: string) => {
      for (const id of ofTask.get(task) ?? []) leave(id);
    },
  };
};
