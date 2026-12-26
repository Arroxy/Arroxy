// The speed limit shared out among the downloads that run (ARCHITECTURE.md,
// Waits, "A download speed limit is a setting the downloads share").  Each
// begins at the limit divided by the slots, or by the downloads that run where
// Start now made them more.  One whose tool says what it used
// follows its share from then on: twice a second the whole limit is shared out
// anew, a download that uses less than an even part leaving the rest to the
// others.  One whose tool says nothing keeps what it began with, and is counted
// as using it.  Only in memory: nothing here outlives a run.

import { Clock, Effect, Latch, SubscriptionRef } from "effect";
import type { Used } from "@arroxy/engine/share";
import type { Live } from "@arroxy/engine/values";

/** One download's share, in bytes per second; undefined: no limit holds it. */
export interface Share {
  /** Its engine reads it once as it starts its tool, which begins at that. */
  readonly rate: Live<number | undefined>;
  /** Sets the download's own limit, which its share never passes; unset, it has none. */
  readonly own: (limit: number | undefined) => Effect.Effect<void>;
  readonly used: (u: Used) => Effect.Effect<void>;
  /**
   * Whether it stays at what its tool began with though its share is another
   * now.  Answers once the tool has had time to say that it follows.
   */
  readonly stays: Effect.Effect<boolean>;
  readonly leave: Effect.Effect<void>;
}

interface Sharer {
  readonly share: SubscriptionRef.SubscriptionRef<number | undefined>;
  own: number; // Infinity: none
  // Its tool as last started: at which rate, the limit divided by how many.
  began?: { readonly at: number; readonly rate: number; readonly among: number };
  // What it had fetched at its last reports, and its share then, the newest last.
  readonly said: Array<{ readonly at: number; readonly had: number; readonly share: number }>;
  waited: boolean;
}

// All in milliseconds.
const EVERY = 500; // between two sharings
const HEARD = 600; // until a tool has surely read a new share
const SILENT = 1600; // a tool reports each second: past this it stalls
const OVER = 3000; // what a speed is taken over
const ANSWERS = 10_000; // until a tool that follows has said so, its start included

export const makeShares = (
  now: () => { readonly limit: number | undefined; readonly slots: number },
) => {
  const all = new Set<Sharer>();
  const moved = Latch.makeUnsafe(false);
  let sharing = false;

  const shareOf = (s: Sharer) => SubscriptionRef.getUnsafe(s.share) ?? Infinity;
  const tell = (s: Sharer, to: number) =>
    SubscriptionRef.set(s.share, to === Infinity ? undefined : to);
  const among = () => Math.max(now().slots, all.size);
  const first = (s: { readonly own: number }, many = among()) =>
    Math.min((now().limit ?? Infinity) / many, s.own);

  // How fast one goes, and the lowest share it had meanwhile: 0 while it
  // stalls, none after a single report.
  const speedOf = (s: Sharer, at: number) => {
    const last = s.said.at(-1);
    if (last === undefined) return undefined;
    if (at - last.at > SILENT) return { speed: 0, under: shareOf(s) };
    let from = last;
    let under = shareOf(s);
    for (const x of s.said.toReversed()) {
      if (last.at - from.at >= OVER || from.at - x.at > SILENT) break;
      from = x;
      under = Math.min(under, x.share);
    }
    if (from.at === last.at) return undefined;
    return { speed: ((last.had - from.had) * 1000) / (last.at - from.at), under };
  };

  // What each may go at now.
  const shareOut = (at: number): ReadonlyMap<Sharer, number> => {
    const { limit, slots } = now();
    const to = new Map([...all].map((s) => [s, first(s)] as const));
    const following = [...all].filter((s) => s.said.length > 0);
    if (limit === undefined || following.length === 0) return to;
    // One that began with no limit goes at nobody knows what.
    const silent = [...all]
      .filter((s) => s.said.length === 0)
      .reduce((n, s) => n + (Number.isFinite(s.began?.rate) ? s.began!.rate : first(s)), 0);
    // However much the silent ones take, the others keep half their part by
    // number, so none stands still for them.
    const room = Math.max(limit - silent, (limit * following.length) / among() / 2);
    // One that stalls keeps enough to show that it could go faster again.
    const least = Math.min(room / following.length, Math.max(limit / (slots * 10), 4096));
    // What one uses, with some more.  A site may send in bursts, so waiting
    // alone says little: only one that also used up the share it had could go
    // faster, and takes all it gets.
    const uses = (s: Sharer, more: number) => {
      const seen = speedOf(s, at);
      if (seen === undefined) return first(s);
      const faster = s.waited && seen.speed > 0 && seen.speed >= 0.9 * seen.under;
      return Math.min(s.own, faster ? Infinity : Math.max(least, seen.speed * more));
    };
    let left = room;
    let open = following;
    for (;;) {
      const even = left / open.length;
      const less = open.filter((s) => uses(s, 1.05) <= even);
      if (less.length === 0) break;
      for (const s of less) {
        // Told more than it uses, so that it can speed up, though the total may
        // then pass the limit for a moment.
        to.set(s, uses(s, 1.25));
        left -= uses(s, 1.05);
      }
      open = open.filter((s) => !less.includes(s));
    }
    for (const s of open) to.set(s, left / open.length);
    // Nobody asked for the rest: it is there for whoever speeds up next.
    if (open.length === 0)
      for (const s of following)
        to.set(s, Math.min(s.own, uses(s, 1.05) + left / following.length));
    return to;
  };

  const turn = Effect.gen(function* () {
    const at = yield* Clock.currentTimeMillis;
    const to = shareOut(at);
    const slowing = [...to].some(([s, rate]) => (speedOf(s, at)?.speed ?? 0) > rate * 1.02);
    for (const [s, rate] of to) if (rate < shareOf(s)) yield* tell(s, rate);
    // Nobody goes faster until those that must slow down have heard of it, so
    // the total stays within the limit.
    if (slowing) yield* Effect.sleep(HEARD);
    if (moved.isOpen()) return;
    // A small change isn't worth a word, but to one that must know what it would begin with.
    for (const [s, rate] of to)
      if (rate > shareOf(s) * (s.said.length > 0 ? 1.02 : 1)) yield* tell(s, rate);
  });
  // Shares out while anyone downloads, and rests while no limit is set.
  const keepSharing = Effect.gen(function* () {
    while (all.size > 0) {
      moved.closeUnsafe();
      yield* turn;
      yield* now().limit === undefined
        ? moved.await
        : Effect.raceFirst(moved.await, Effect.sleep(EVERY));
    }
    sharing = false;
  });

  return {
    /** The limit or the slots are others now. */
    moved: Effect.sync(() => void moved.openUnsafe()),
    join: Effect.gen(function* () {
      const mine = first({ own: Infinity });
      const s: Sharer = {
        share: yield* SubscriptionRef.make(mine === Infinity ? undefined : mine),
        own: Infinity,
        said: [],
        waited: false,
      };
      all.add(s);
      moved.openUnsafe();
      if (!sharing) {
        sharing = true;
        yield* Effect.forkDetach(keepSharing);
      }
      const follows = () => s.said.length > 0;
      return {
        rate: {
          get: Effect.gen(function* () {
            const at = yield* Clock.currentTimeMillis;
            const rate = follows() ? shareOf(s) : first(s);
            s.began = { at, rate, among: among() };
            yield* tell(s, rate);
            return SubscriptionRef.getUnsafe(s.share);
          }),
          changes: SubscriptionRef.changes(s.share),
        },
        own: (limit) =>
          Effect.suspend(() => {
            s.own = limit ?? Infinity;
            moved.openUnsafe();
            return follows() ? Effect.void : tell(s, first(s));
          }),
        used: ({ bytes, waited }) =>
          Effect.gen(function* () {
            const at = yield* Clock.currentTimeMillis;
            const had = (s.said.at(-1)?.had ?? 0) + bytes;
            s.said.push({ at, had, share: shareOf(s) });
            if (s.said.length > 5) s.said.shift();
            s.waited = waited;
            // Said again as it begins to follow, for whoever asks `stays`.
            if (s.said.length === 1) yield* tell(s, shareOf(s));
          }),
        stays: Effect.gen(function* () {
          while (!follows()) {
            const at = yield* Clock.currentTimeMillis;
            if (s.began !== undefined && at >= s.began.at + ANSWERS)
              return first(s, s.began.among) !== s.began.rate;
            yield* Effect.sleep(1000);
          }
          return false;
        }),
        leave: Effect.sync(() => {
          all.delete(s);
          moved.openUnsafe();
        }),
      } satisfies Share;
    }),
  };
};
