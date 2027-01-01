// What a person is promised of their downloads (ARCHITECTURE.md, Waits;
// GLOSSARY.md, "Waiting and ending"), as rules a whole queue is held to while
// it plays.  Each is judged by what the sites saw, what the records say and
// what the person did, never by how the core gets there: a site's limits, its
// refusals and how long they last are worked out here anew from its requests.
//
//  1. Never more requests at once, or sooner, than the limits allow.
//  2. Each download that isn't moving says why, and what ends the wait.
//  3. Once the sites answer and nothing is paused, everything ends, and what
//     can be had is had.
//  4. A place is given back when its work ends.
//  5. Another's trouble holds no download up, and none goes another way, or as
//     another person, than it should.
//  6. A site that turned Arroxy away is asked by one at a time, once its time is up.
//  7. What the person pressed holds, and nothing else is stopped or started.
//  8. No file is lost, and none is made twice unasked.
//  9. A list's downloads add up to what was listed.
// 10. The record says what is so, and whoever watches hears of each change.
// 11. A restart changes no choice, wait or limit.
// 12. Work for each request doesn't grow with the queue (simulation.test.ts).
//
// `step` holds whenever nothing is left to do before time moves on; `kept`
// compares the records on both sides of a restart; `ended` holds once all had
// time to end.  Each throws `Broken` with the promise and what was seen.

import { isPost, type Request } from "./sites.ts";

export type Rec = { readonly [k: string]: any };
type Site = Request["site"];

export interface Limits {
  readonly atOnce: number;
  readonly pause: number; // seconds, about
  readonly hour: number; // look-ups; 0: any number
}

/** What the person did, and what a site is told to be, by the link they know it by. */
export interface World {
  readonly now: () => number;
  readonly requests: ReadonlyArray<Request>;
  readonly siteOf: (link: string) => Site;
  /** Whether a site sends its files itself, so that they keep its pause and hear its refusals. */
  readonly ownFiles: (site: Site) => boolean;
  /** How much shorter than "about" a pause may be there. */
  readonly leastOf: (site: Site) => number;
  /** The links its download may ask for: its video's others too, and, of a list, the lists in it. */
  readonly asksFor: (link: string) => ReadonlyArray<string>;
  /** The video a link leads to. */
  readonly videoOf: (link: string) => string;
  readonly limits: ReadonlyMap<Site, ReadonlyArray<Limits & { readonly from: number }>>;
  readonly slots: { readonly look_up: number; readonly download: number };
  /** What an account keeps to there, within the site's own. */
  readonly account: ReadonlyMap<Site, ReadonlyArray<Limits & { readonly from: number }>>;
  /** Whether nothing gets through the route. */
  readonly routeDead: () => boolean;
  readonly route: () => string;
  /** Each route the person set, from when. */
  readonly routes: ReadonlyArray<{ readonly at: number; readonly route: string }>;
  /** Whether a plain refusal there may mean that only an account is let in. */
  readonly triesAccount: (site: Site) => boolean;
  /** Links a person gave, each looked up for them. */
  readonly given: ReadonlySet<string>;
  /** The lists a link is in, at any depth. */
  readonly listsOf: (link: string) => ReadonlyArray<string>;
  readonly startedNow: ReadonlySet<string>;
  /** Try nows; `sure` once written, as a crash may come before that. */
  readonly tries: ReadonlyArray<{
    readonly at: number;
    readonly link: string;
    readonly sure: boolean;
  }>;
  /** Links pasted in the window, which are looked up alone until its Download was pressed. */
  readonly looked: ReadonlyMap<string, { readonly downloaded?: number }>;
  /** Links the person unticked in their paste. */
  readonly unticked: ReadonlySet<string>;
  /** Links whose download was asked for, and is to be there until the person removes it. */
  readonly wanted: ReadonlySet<string>;
  /** What a list lists, videos and lists, by its link. */
  readonly listed: (link: string) => ReadonlyArray<string> | undefined;
  /** Whether a link's video can't be had by anyone. */
  readonly isGone: (link: string) => boolean;
  /** Links whose Pause was pressed and not taken back. */
  readonly pausing: ReadonlySet<string>;
  /** The links of each add of several, in their order. */
  readonly adds: ReadonlyArray<ReadonlyArray<string>>;
  /** The add a link came with, or the list it is in. */
  readonly addOf: (link: string) => number | undefined;
  /** Whether a list goes with its last entries first. */
  readonly isReversed: (list: string) => boolean;
  /** Links the person pressed anything on. */
  readonly pressed: ReadonlySet<string>;
  /** Links the person removed. */
  readonly removed: ReadonlySet<string>;
  /** Links asked for with their picture beside them. */
  readonly pictured: ReadonlySet<string>;
  /** Stopped by the person: from when, and as what.  `not_started`: added without starting. */
  readonly stopped: ReadonlyMap<
    string,
    { readonly from: number; readonly as: "paused" | "cancelled" | "removed" | "not_started" }
  >;
  /** When the queue was paused, while it is. */
  readonly queuePaused: () => number | undefined;
  /** Links whose download may be made anew: tried again by the person. */
  readonly again: ReadonlySet<string>;
  readonly restarts: ReadonlyArray<{ readonly at: number; readonly how: "quit" | "crash" }>;
  /** When each site was given a sign-in. */
  readonly signedIn: ReadonlyMap<Site, number>;
}

/** A promise broken: the rule, in words, and what was seen. */
export class Broken extends Error {
  readonly rule: string;
  constructor(rule: string, seen: string) {
    super(`${rule}\n  ${seen}`);
    this.rule = rule;
  }
}

const S = 1e6;
const MINUTE = 60 * S;
const HOUR = 60 * MINUTE;
// What a clock's rounding and a moment's work may add.
const HAIR = S / 100;
// A site that names no time is asked again after this, twice as long each
// time in a row, up to `LONGEST`.
const GUESS = 15 * MINUTE;
const LONGEST = 6 * HOUR;
// One that asks whether Arroxy is a bot, after this.
const BOT_GUESS = 30 * MINUTE;
// One that tries for all and hears nothing makes way for the next after this.
const TRY = 10 * MINUTE;
// Look-ups a site may refuse in a row without saying why before it is asked by
// one; those already out as it refused the last of them may be refused too.
const UNSAID = 3;
const PAST_LIMIT = 3; // of Start now's, beside what may run at once
const SHORT_PAUSE = 5 * S; // what a file begins of one no longer, a restart forgets
const SKIPS = 3; // look-ups a person waits on that skip the pause
// An add's requests in a site's line while another add waits there for its
// turn: they take turns, one each, but one may be on its way already.
const IN_A_ROW = 2;
// How many turns one download takes: its file, and what is made of that.
const DOWNLOAD_TURNS = 3;

const START = Date.UTC(2026, 11, 31) * 1000;
export const clockOf = (at: number) => `${((at - START) / S).toFixed(1)}s`;
export const said = (r: Request) =>
  `${r.kind} of ${r.link} as ${r.as} on ${r.route} at ${clockOf(r.at)}` +
  (r.ended === undefined
    ? ", still out"
    : `, ${r.ended.how}${r.ended.why === undefined ? "" : ` (${r.ended.why})`} at ${clockOf(r.ended.at)}`);
const linkOf = (r: Rec): string => r["input"]["url"];
export const isOver = (r: Rec) => ["done", "failed", "cancelled"].includes(r["state"]["_tag"]);
const micros = (time: unknown) => (typeof time === "string" ? Date.parse(time) * 1000 : undefined);

/** What a site's refusals closed on one connection, to all or to whoever isn't signed in, as those who were refused know it. */
interface Shut {
  readonly since: number;
  readonly until: number;
  /** How long the last refusal closed it for. */
  readonly wait: number;
  /** When it last closed or opened. */
  readonly changed: number;
  readonly opened?: number;
  /** The computer stopped as the site said so: whether that was written down can't be told, until another is answered. */
  readonly unknown?: true;
  /** When it opens at the earliest, where such a closing before it may count or not: how long it lasts isn't judged then. */
  readonly least?: number;
}

export const makeRules = (w: World) => {
  const isOut = (r: Request, at: number) =>
    r.at <= at && (r.ended === undefined || r.ended.at > at);
  // Whether it goes out for a download started now, by whichever of its links.
  const started = (r: Request) => w.asksFor(r.link).some((l) => w.startedNow.has(l));
  // Whether the site itself answers it.
  const asksSite = (r: Pick<Request, "site" | "kind">) =>
    r.kind === "look_up" || w.ownFiles(r.site);
  const limitsIn = (site: Site, from: number, to: number, whose = w.limits) => {
    const all = whose.get(site)!;
    return all.filter((l, i) => l.from <= to && (all[i + 1]?.from ?? Infinity) >= from);
  };
  const most = (site: Site, of: "atOnce" | "hour", from: number, to: number, whose = w.limits) =>
    Math.max(...limitsIn(site, from, to, whose).map((l) => (l[of] === 0 ? Infinity : l[of])));
  const limitNow = (site: Site) => w.limits.get(site)!.at(-1)!;
  const isLookedUp = (link: string, at = w.now()) => {
    const paste = w.looked.get(link);
    return paste !== undefined && at <= (paste.downloaded ?? Infinity);
  };
  // Whether a person watches their paste for what comes of it, or did as its
  // look-up began, which goes on at once as the account.
  const waitedOn = (r: Request): boolean => {
    if (r.kind !== "look_up") return false;
    if (isLookedUp(r.link, r.at)) return true;
    const before =
      r.as === "account" &&
      w.requests.findLast((q) => q.n < r.n && q.kind === "look_up" && q.link === r.link);
    return before !== false && before?.ended?.at === r.at && waitedOn(before);
  };

  // The refusals and openings of every site so far, in the order they came:
  // a refusal of a request sent before the site last closed or opened is part
  // of what is known, and any other is one more in a row.
  let heard = 0;
  const answers: Array<Request> = [];
  const taken = new Set<number>();
  const shuts = new Map<string, Shut>();
  const doorOf = (r: Pick<Request, "site" | "route">) => `${r.site} on ${r.route}`;
  // Whoever isn't signed in, whom a bot check closes it to.
  const outDoorOf = (r: Pick<Request, "site" | "route">) => `${doorOf(r)}, signed out`;
  const cutOff = (at: number) => w.restarts.some((x) => x.how === "crash" && x.at === at);
  const opens = (door: string, r: Request) => {
    const at = r.ended!.at;
    const had = shuts.get(door);
    if (had === undefined || had.opened !== undefined || r.at < had.changed) return;
    if (cutOff(at)) return void shuts.set(door, { ...had, unknown: true });
    const { unknown: _, ...known } = had;
    shuts.set(door, { ...known, opened: at, changed: at });
  };
  const closes = (door: string, r: Request, guess: number) => {
    const at = r.ended!.at;
    const had = shuts.get(door);
    const named = r.ended!.after;
    const isAfter = !w.restarts.some((x) => x.how === "crash" && x.at >= r.at);
    const fresh = had === undefined || (had.opened !== undefined && had.opened + had.wait <= at);
    const wasUnknown = had?.unknown === true && had.opened === undefined;
    const set = (s: Omit<Shut, "unknown" | "least">) =>
      shuts.set(door, {
        ...s,
        ...(cutOff(at) || (wasUnknown && !isAfter) ? { unknown: true } : {}),
        // Refused after the crash, it is closed for sure, and at least this long;
        // one sent since it last changed says anew how long.
        ...((wasUnknown && isAfter) || (had?.least !== undefined && !fresh)
          ? {
              least: Math.max(
                had.opened === undefined && r.at <= had.changed ? (had.least ?? 0) : 0,
                at + (named ?? guess),
              ),
            }
          : {}),
      });
    if (fresh) {
      const wait = named ?? guess;
      set({ since: at, until: at + wait, wait, changed: at });
    } else if (r.at > had.changed) {
      const wait =
        named === undefined
          ? Math.min(LONGEST, Math.max(guess, 2 * had.wait))
          : Math.max(MINUTE, named);
      set({ since: at, until: at + wait, wait, changed: at });
    } else {
      const wait = named ?? guess;
      const longest = Math.max(had.wait, wait);
      if (had.opened !== undefined)
        set({ since: at, until: at + wait, wait: longest, changed: at });
      else if (at + wait > had.until) set({ ...had, until: at + wait, wait: longest });
      else if (wasUnknown && isAfter) set(had);
    }
  };
  const hear = (r: Request) => {
    const door = doorOf(r);
    const at = r.ended!.at;
    const asked = unsure.get(door);
    // Sent before it, a plain refusal is the account's answer all the same.
    const isPlain = r.kind === "look_up" && r.ended!.why === "blocked";
    if (
      asked !== undefined &&
      r.as === "account" &&
      (r.at >= asked.since || isPlain) &&
      answered(r)
    ) {
      // The account's answer is the site's: what came before it closed nothing.
      unsure.delete(door);
      settled.set(door, at);
      if (asked.before === undefined) shuts.delete(door);
      else shuts.set(door, asked.before);
    } else if (asked !== undefined && r.as === "account" && r.at >= asked.since)
      unsure.set(door, { ...asked, gaveUp: true });
    if (
      asked !== undefined &&
      r.as === "account" &&
      r.kind === "look_up" &&
      r.at >= asked.since &&
      r.ended!.why === "unsaid" &&
      w.requests.findLast((q) => q.n < r.n && q.link === r.link && q.as === "signed_out")?.ended
        ?.why === "blocked"
    )
      // Whatever its words, the account's refusal is the block the first one was.
      return closes(door, r, GUESS);
    const had = shuts.get(door);
    if (r.ended!.how === "served") {
      // A picture or a file let in says nothing of who may look up.
      if (asked !== undefined && r.kind === "look_up" && r.at >= asked.since) {
        unsure.delete(door);
        settled.set(door, at);
      }
      opens(door, r);
      if (r.as === "signed_out") opens(outDoorOf(r), r);
      return;
    }
    if (r.ended!.why === "bot") {
      // The site did answer, so it is open to an account.
      opens(door, r);
      return closes(outDoorOf(r), r, BOT_GUESS);
    }
    if (r.ended!.why !== "slow_down" && r.ended!.why !== "blocked") return;
    if (
      r.ended!.why === "blocked" &&
      r.kind === "look_up" &&
      r.as === "signed_out" &&
      w.triesAccount(r.site) &&
      (w.signedIn.get(r.site) ?? Infinity) <= at &&
      !unsure.has(door)
    )
      unsure.set(door, { since: at, turn: at, before: had, links: new Set() });
    const last = unsure.get(door);
    // The account's turn lapsed, and this one, refused too, has the next.
    if (
      last !== undefined &&
      r.ended!.why === "blocked" &&
      r.kind === "look_up" &&
      r.as === "signed_out" &&
      r.at >= last.turn + TRY - HAIR
    )
      unsure.set(door, { ...last, turn: r.at });
    const open = unsure.get(door);
    if (open !== undefined && r.kind !== "look_up") {
      // A download's refusal is a block at once, whatever the account is told.
      if (open.before === undefined) shuts.delete(door);
      else shuts.set(door, open.before);
      closes(door, r, GUESS);
      return void unsure.set(door, { ...open, before: shuts.get(door) });
    }
    if (r.as === "signed_out" && r.kind === "look_up") open?.links.add(r.link);
    closes(door, r, GUESS);
  };
  // Where a site that has a sign-in refuses the network without a word, the
  // account may ask once before that counts, or not again (ARCHITECTURE.md, Failures, "A bare
  // refusal tries the sign-in once"), which no request tells.  Until the account
  // was answered, the site is closed to all but it, and what a record says of
  // the closing isn't judged.  An account that got no answer gives its turn up,
  // as does a link the person stopped, so that nobody waits for an answer that
  // may never come: others may ask then.  `links`: those refused.
  const unsure = new Map<
    string,
    {
      readonly since: number;
      readonly before: Shut | undefined;
      readonly links: Set<string>;
      readonly gaveUp?: true;
      // When the one whose turn of the account it is was refused.
      readonly turn: number;
    }
  >();
  // When the account's answer last settled it.
  const settled = new Map<string, number>();
  // The links whose download was there, and those of them that are still, as
  // the records last said: a new paste takes the one before it away.
  const seen = new Set<string>();
  let present: ReadonlySet<string> = new Set();
  const isStopped = (link: string) =>
    w.removed.has(link) ||
    (seen.has(link) && !present.has(link)) ||
    [link, ...w.listsOf(link)].some((l) => w.stopped.has(l)) ||
    (w.queuePaused() !== undefined && !w.startedNow.has(link));
  const answered = (r: Request) =>
    r.ended!.how === "served" || (r.ended!.how === "refused" && r.ended!.why !== "silent");
  const isShut = (door: string) => {
    const s = shuts.get(door);
    return s !== undefined && s.opened === undefined && s.unknown !== true ? s : undefined;
  };

  // 6. What went to a closed site: before its time is up only what the person
  // had tried, and one at a time until it lets one in.
  const goesToClosed = (r: Request) => {
    if (!asksSite(r)) return;
    const site = isShut(doorOf(r));
    const asked = unsure.get(doorOf(r));
    const free =
      asked !== undefined &&
      (r.as === "account" ||
        // Known: a download already looked up doesn't wait for the account's answer.
        r.kind !== "look_up" ||
        asked.gaveUp === true ||
        // A turn the account can't take, as with its hour full, lapses.
        r.at >= asked.turn + TRY - HAIR ||
        // Known: nor does the one that tries an earlier closing at its time.
        (asked.before !== undefined &&
          asked.before.opened === undefined &&
          r.at >= asked.before.until - HAIR &&
          !w.requests.some(
            (q) =>
              q.n < r.n &&
              q.site === r.site &&
              q.route === r.route &&
              q.as === "signed_out" &&
              q.kind === "look_up" &&
              q.at >= asked.before!.until - HAIR &&
              isOut(q, r.at),
          )) ||
        [...asked.links].every(isStopped));
    if (site !== undefined && !free) triesClosed(r, site, () => true);
    const toOut = r.as === "signed_out" ? isShut(outDoorOf(r)) : undefined;
    if (toOut !== undefined) triesClosed(r, toOut, (q) => q.as === "signed_out");
  };
  const triesClosed = (r: Request, s: Shut, heldBy: (q: Request) => boolean) => {
    if (r.at <= s.changed) return;
    const since = (q: Request) =>
      q.site === r.site &&
      q.route === r.route &&
      asksSite(q) &&
      heldBy(q) &&
      q.at > s.changed &&
      q.n < r.n;
    if (r.at < (s.least ?? s.until) - HAIR) {
      const pressed = w.tries.filter((t) => t.at >= s.since && t.at <= r.at);
      if (
        r.as !== "signed_out" ||
        // On a list it tries what it lists too.
        !pressed.some((t) =>
          [r.link, ...(r.kind === "look_up" ? w.listsOf(r.link) : [])].includes(t.link),
        )
      )
        throw new Broken(
          "6. A site that turned Arroxy away is asked nothing until its time is up, but by a Try now",
          `closed until ${clockOf(s.until)}: ${said(r)}`,
        );
    }
    const other = w.requests.find((q) => since(q) && isOut(q, r.at) && r.at - q.at < TRY);
    if (other !== undefined)
      throw new Broken(
        "6. One request at a time tries a site that turned Arroxy away",
        `${said(other)}\n  ${said(r)}`,
      );
  };

  // One that refuses three different links in a row, and never says why, is
  // closed to whoever asked.  Where an account may be asked, its answer alone
  // counts, so those refused signed out are judged from its third on.
  const closesUnsaid = (r: Request) => {
    if (r.kind !== "look_up") return;
    const inARow = (as: Request["as"], since: number) => {
      const its = w.requests.filter(
        (q) =>
          q.site === r.site &&
          q.route === r.route &&
          q.kind === "look_up" &&
          q.as === as &&
          q.ended !== undefined &&
          q.ended.at <= r.at &&
          q.ended.at > since,
      );
      const row = its.slice(its.findLastIndex((q) => q.ended!.how === "served") + 1);
      const refused = new Map<string, Request>();
      for (const q of row)
        if (q.ended!.why === "unsaid" && !refused.has(q.link)) refused.set(q.link, q);
      return [...refused.values()];
    };
    const signedIn = w.signedIn.get(r.site) ?? Infinity;
    const known = Math.max(r.at - BOT_GUESS, ...w.restarts.map((x) => x.at));
    const third =
      r.as === "signed_out" && signedIn <= r.at
        ? inARow("account", known)[UNSAID - 1]?.ended?.at
        : known;
    if (third === undefined) return;
    const refused = inARow(r.as, third).map((q) => q.link);
    const pressed = w.tries.some((t) => t.link === r.link && t.at <= r.at);
    if (refused.length > UNSAID + w.slots.look_up && !refused.includes(r.link) && !pressed)
      throw new Broken(
        "6. A site that refuses link after link without a word is asked by one",
        `${refused.join(", ")} were refused, and then ${said(r)}`,
      );
  };

  // 1. Never more at once, or sooner, than the limits allow.
  const keepsLimits = (r: Request) => {
    const before = w.requests.filter((q) => q.site === r.site && q.n < r.n);
    const as = r.as === "signed_out" ? undefined : r.as;
    const over = (rule: string, its: ReadonlyArray<Request>) => {
      throw new Broken(`1. ${rule}`, [...its.slice(-6), r].map(said).join("\n  "));
    };
    if (r.kind !== "look_up") {
      const out = before.filter((q) => q.kind === r.kind && isOut(q, r.at));
      if (r.kind === "extra") {
        if (out.length >= 3)
          over("No more than 3 pictures or subtitles are asked for at once", out);
        return;
      }
      // One started now may be past the limit, or in a place under it: those that
      // run past it take none from the rest, even once the limit is lowered, and
      // those let in under a higher one keep their places.
      const now = out.filter(started).length;
      const since = started(r) ? Math.min(r.at, ...out.filter(started).map((q) => q.at)) : r.at;
      const room = (its: ReadonlyArray<Request>, limit: number) =>
        started(r)
          ? now < PAST_LIMIT + Math.max(0, limit - (its.length - now))
          : its.length - Math.min(PAST_LIMIT, now) < limit;
      if (!room(out, most(r.site, "atOnce", since, r.at)))
        over("No more downloads run at once at a site than its limit, but for 3 of Start now", out);
      const its = out.filter((q) => q.as === as);
      if (as !== undefined && !room(its, most(r.site, "atOnce", since, r.at, w.account)))
        over("No more downloads run at once as an account than its limit", its);
    }
    const looks = before.filter((q) => q.kind === "look_up" && q.at > r.at - HOUR);
    if (r.kind === "look_up") {
      const here = looks.filter((q) => q.route === r.route);
      if (here.length + 1 > most(r.site, "hour", r.at, r.at))
        over("No more look-ups go to a site in an hour than its limit", here);
      const its = looks.filter((q) => q.as === as);
      if (as !== undefined && its.length + 1 > most(r.site, "hour", r.at, r.at, w.account))
        over("No more look-ups go out as an account in an hour than its limit", its);
    }
    const paced = (q: Request) =>
      q.kind === "look_up" || (q.kind === "download" && w.ownFiles(q.site));
    if (!paced(r)) return;
    const known = Math.max(0, ...w.restarts.map((x) => x.at));
    const turns = before.filter(paced);
    const pauseHolds = (
      all: ReadonlyArray<Request>,
      of: ReadonlyMap<Site, ReadonlyArray<Limits & { readonly from: number }>>,
      whose: string,
    ) => {
      // The shortest pause that held from then on, within what Arroxy draws about it.
      const least = (from: number) =>
        Math.min(...limitsIn(r.site, from, r.at, of).map((l) => l.pause)) * w.leastOf(r.site) * S;
      // What a restart forgets: when the last file began, where the pause is short.
      const its = all.filter(
        (q) => q.kind === "look_up" || q.at > known || least(q.at) > SHORT_PAUSE,
      );
      const last = its.at(-1);
      const skips = waitedOn(r);
      if (!skips && last !== undefined && r.at - last.at < least(r.at) - HAIR)
        over(`A request no person waits on keeps the pause of ${whose}`, [last]);
      // Those they wait on skip it three times, and once more for each pause that passes.
      if (skips)
        for (let i = its.length - SKIPS - 1; i >= 0 && r.at - its[i]!.at < HOUR / 6; i--) {
          const { at } = its[i]!;
          if (its.length - i > SKIPS + Math.floor((r.at - at + HAIR) / least(at)))
            over(
              `Links a person waits on skip the pause of ${whose} 3 times in a row`,
              its.slice(i),
            );
        }
    };
    pauseHolds(turns, w.limits, "their site");
    if (as !== undefined)
      pauseHolds(
        turns.filter((q) => q.as === as),
        w.account,
        "their account",
      );
  };

  // 7. A Start now that waits for its site's turn gets the very next one.
  // `route`: the one it was set to go by; on another it waits in another line.
  const firsts = new Map<
    string,
    { readonly link: string; readonly at: number; readonly route: string }
  >();
  const nextIsStartNow = (r: Request) => {
    const first = firsts.get(`${r.site} ${r.kind} ${r.as}`);
    if (first === undefined || r.route !== w.route() || r.route !== first.route) return;
    if (started(r)) return void firsts.delete(`${r.site} ${r.kind} ${r.as}`);
    if (r.at <= first.at || waitedOn(r)) return;
    // Refused signed out, a look-up goes on as the account without a new turn.
    const before = w.requests.findLast((q) => q.n < r.n && q.link === r.link && q.kind === r.kind);
    if (r.as === "account" && before?.as === "signed_out" && before.ended?.at === r.at) return;
    // Started again, Arroxy brings those that wait in line one by one.
    if (w.restarts.some((x) => x.at >= first.at)) return;
    throw new Broken(
      "7. A download started now takes its site's next turn",
      `${first.link} waits for it since ${clockOf(first.at)}: ${said(r)}`,
    );
  };

  // The adds that wait in each line for their turn, since when, and with which links.
  const waits = new Map<
    string,
    Map<number, { readonly since: number; readonly links: ReadonlyArray<string> }>
  >();
  // 5.  Adds take turns, so a big one doesn't have the others wait for all of it.
  const takesTurns = (r: Request) => {
    const add = w.addOf(r.link);
    // What a pasted list shows before its Download is looked up as one add
    // more, but where the slots for look-ups are full it may go past them.
    const isShown = (q: Request) => w.listsOf(q.link).some((l) => isLookedUp(l, q.at));
    const isPast = (q: Request) =>
      isShown(q) &&
      w.requests.filter((x) => x.n < q.n && x.kind !== "download" && isOut(x, q.at)).length >=
        w.slots.look_up;
    if (add === undefined || started(r) || waitedOn(r) || isPast(r)) return;
    const its = w.requests.filter(
      (q) => q.n <= r.n && q.site === r.site && q.kind === r.kind && q.as === r.as,
    );
    // A restart begins the turns anew.
    const known = Math.max(0, ...w.restarts.map((x) => x.at));
    for (const [other, { since, links }] of waits.get(`${r.site} ${r.kind} ${r.as}`) ?? []) {
      // What the person left unticked or stopped since waits no more.
      if (links.every((l) => w.unticked.has(l) || isStopped(l))) continue;
      const from = Math.max(since, known);
      // One that had its turn there since may wait no more, which is seen only
      // where the records are read.
      const hadTurn = w.requests.some(
        (q) =>
          q.n <= r.n &&
          q.site === r.site &&
          q.kind === r.kind &&
          w.addOf(q.link) === other &&
          q.at >= from,
      );
      if (other === add || hadTurn) continue;
      const went = its.filter(
        (q) =>
          w.addOf(q.link) === add &&
          q.at > from &&
          !started(q) &&
          !waitedOn(q) &&
          isShown(q) === isShown(r) &&
          !isPast(q) &&
          // Known: read again, as on another route, a link takes no turn.
          !w.requests.some(
            (x) =>
              q.kind === "look_up" &&
              x.n < q.n &&
              x.kind === "look_up" &&
              x.link === q.link &&
              x.ended?.how === "served",
          ),
      );
      // What it did meanwhile took turns too, at whatever site.
      const had = w.requests.filter(
        (q) =>
          q.n < r.n && w.addOf(q.link) === other && (q.ended === undefined || q.ended.at >= from),
      );
      const turns = had.reduce((n, q) => n + (q.kind === "download" ? DOWNLOAD_TURNS : 1), 0);
      if (went.length > IN_A_ROW + turns)
        throw new Broken(
          "5. Adds take turns at a site",
          `one waits since ${clockOf(from)}:\n  ${went.map(said).join("\n  ")}`,
        );
    }
  };

  // Each goes the way the person set, and as their account only where it must.
  const goesAsSet = (r: Request) => {
    const routes = w.routes.filter((x, i) => x.at <= r.at && (w.routes[i + 1]?.at ?? r.at) >= r.at);
    if (!routes.some((x) => x.route === r.route))
      throw new Broken(
        "5. Nothing goes another way than the person set",
        `${routes.at(-1)?.route} is set: ${said(r)}`,
      );
    if (
      r.as === "account" &&
      !w.requests.some(
        (q) =>
          q.site === r.site &&
          // A bot check asks who comes, whatever the video.
          (w.videoOf(q.link) === w.videoOf(r.link) || q.ended?.why === "bot") &&
          q.as === "signed_out" &&
          (q.ended?.how === "refused" || q.ended?.how === "failed") &&
          q.ended.why !== "silent" &&
          q.ended.at <= r.at,
      )
    )
      throw new Broken("5. The account is used only once the site refused without it", said(r));
  };

  // A plain refusal tries the account, one link for all, and once that is
  // refused too, not again until something there is let in or a sign-in comes.
  // A site that asks whether Arroxy is a bot sends them all to the account.
  const isTry = (r: Request) =>
    w.requests.findLast(
      (q) =>
        q.n < r.n &&
        q.site === r.site &&
        q.route === r.route &&
        q.as === "signed_out" &&
        q.ended !== undefined &&
        q.ended.at <= r.at &&
        q.ended.how !== "cut",
    )?.ended?.why !== "bot" &&
    r.as === "account" &&
    r.kind === "look_up" &&
    w.triesAccount(r.site) &&
    w.requests.findLast(
      (q) =>
        q.n < r.n &&
        q.site === r.site &&
        q.route === r.route &&
        q.as === "signed_out" &&
        w.videoOf(q.link) === w.videoOf(r.link) &&
        q.ended?.how !== "cut",
    )?.ended?.why === "blocked" &&
    !w.requests.some(
      (q) =>
        q.n < r.n &&
        q.as === "account" &&
        q.ended?.how === "served" &&
        w.videoOf(q.link) === w.videoOf(r.link),
    );
  const triesOnce = (r: Request) => {
    if (!isTry(r)) return;
    const there = w.requests.filter((q) => q.n < r.n && q.site === r.site && q.route === r.route);
    const other = there.find((q) => isOut(q, r.at) && isTry(q) && r.at - q.at < TRY);
    const last = there.findLast((q) => isTry(q) && q.ended?.why === "blocked");
    const since = last?.ended?.at ?? Infinity;
    const again =
      last !== undefined &&
      // Known: with the one that tried removed, what its try said is forgotten.
      !w.removed.has(last.link) &&
      !w.unticked.has(last.link) &&
      !there.some((q) => q.ended?.how === "served" && q.ended.at >= since) &&
      (w.signedIn.get(r.site) ?? 0) < since;
    if (other !== undefined || again)
      throw new Broken(
        "5. A plain refusal tries the account once, one for all",
        `${said((other ?? last)!)}\n  ${said(r)}`,
      );
  };

  // A list's videos in the order they go in.  A post's files go at its place
  // among them, but only once the post is read: until then the list goes on
  // without them.  Another list in it takes turns with it instead.
  const orderOf = (list: string, r: Request) => {
    const its = w.isReversed(list) ? w.listed(list)!.toReversed() : w.listed(list)!;
    const isRead = (l: string) =>
      w.requests.some((q) => q.link === l && q.ended?.how === "served" && q.ended.at < r.at);
    return its.flatMap((l) =>
      w.listed(l) === undefined
        ? [l]
        : isPost(l) && (isRead(l) || w.listed(l)!.includes(r.link))
          ? w.listed(l)!
          : [],
    );
  };
  // An add's links are looked up in the order they were given, and a list's in
  // the order set for it.
  const goesInOrder = (r: Request) => {
    const [own, outer] = w.listsOf(r.link);
    const list = own !== undefined && isPost(own) ? (outer ?? own) : own;
    const add =
      r.kind === "look_up"
        ? (w.adds.find((x) => x.includes(r.link)) ??
          (list === undefined || w.listed(r.link) !== undefined ? undefined : orderOf(list, r)))
        : undefined;
    if (add === undefined || [r.link, ...w.listsOf(r.link)].some((l) => w.pressed.has(l))) return;
    // One whose video another link has brought already is done with.
    const asked = new Set(w.requests.slice(0, r.n).map((q) => w.videoOf(q.link)));
    const waits = add
      .slice(0, add.indexOf(r.link))
      .find((l) => !w.pressed.has(l) && !asked.has(w.videoOf(l)));
    // Those before it may have been held in the very moment the site let the
    // account in: they go next.
    const door = doorOf(r);
    const isJustLetIn =
      settled.get(door) === r.at || [door, outDoorOf(r)].some((d) => shuts.get(d)?.opened === r.at);
    // Known: a start puts downloads in line as they were made, and the first goes
    // at once: a post's files were made after their list's own videos, and the
    // last of them first where Order is reversed.
    const startedAt = w.restarts.at(-1)?.at ?? -1;
    const isKnown =
      waits !== undefined &&
      (own === list || w.isReversed(list!)) &&
      w.listsOf(waits)[0] !== list &&
      r.at === startedAt &&
      !w.requests.some(
        (q) => q.n < r.n && q.site === r.site && q.kind === r.kind && q.at >= startedAt,
      );
    if (waits !== undefined && !isJustLetIn && !isKnown)
      throw new Broken(
        "1. Links go in the order they were given, and a list's as its Order says",
        `${waits}, ${said(r)}`,
      );
  };

  // 7. What a person stopped stays so.
  const staysStopped = (r: Request) => {
    const stop = w.stopped.get(r.link);
    if (
      stop !== undefined &&
      r.at > stop.from &&
      w.asksFor(r.link).length === 1 &&
      (stop.as !== "not_started" || r.kind !== "look_up")
    )
      throw new Broken(
        `7. What a person ${stop.as === "not_started" ? "added without starting" : stop.as} stays so`,
        `stopped at ${clockOf(stop.from)}: ${said(r)}`,
      );
    const wanted = [...w.wanted].some((l) => w.videoOf(l) === w.videoOf(r.link));
    for (const link of wanted ? [] : [r.link, ...w.listsOf(r.link)]) {
      const paste = w.looked.get(link);
      if (paste === undefined || r.at >= (paste.downloaded ?? Infinity)) continue;
      // A list's first entries are looked up too, for the person to pick from.
      if (r.kind !== "look_up")
        throw new Broken("7. Pasted links are only looked up before their Download", said(r));
    }
    const paused = w.queuePaused();
    if (
      paused !== undefined &&
      r.at > paused &&
      !started(r) &&
      !(
        r.kind === "look_up" &&
        (w.given.has(r.link) || w.listsOf(r.link).some((l) => isLookedUp(l, r.at)))
      )
    )
      throw new Broken(
        "7. While downloads are paused, nothing but Start now and a link just given asks a site",
        `paused at ${clockOf(paused)}: ${said(r)}`,
      );
  };

  let judged = 0;
  const requestsHold = () => {
    // What closed a site is heard in the order it came, each request judged
    // by what was known as it went out.
    for (const r of w.requests)
      if (r.ended !== undefined && !taken.has(r.n)) {
        taken.add(r.n);
        if (asksSite(r)) answers.push(r);
      }
    answers.sort((a, b) => a.ended!.at - b.ended!.at || a.n - b.n);
    for (; judged < w.requests.length; judged++) {
      const r = w.requests[judged]!;
      while (heard < answers.length && answers[heard]!.ended!.at <= r.at) hear(answers[heard++]!);
      goesAsSet(r);
      triesOnce(r);
      staysStopped(r);
      goesInOrder(r);
      keepsLimits(r);
      goesToClosed(r);
      closesUnsaid(r);
      nextIsStartNow(r);
      takesTurns(r);
    }
    while (heard < answers.length) hear(answers[heard++]!);
  };

  // 5 and 10. The reason a record gives is so: whoever reads it could see the
  // same at the site.  A wait for what isn't there would never end, or keeps
  // one download for another's trouble.
  const isTrue = (link: string, r: Rec, hold: Rec, all: ReadonlyArray<Rec>) => {
    const now = w.now();
    const site = w.siteOf(link);
    const line = hold["line"] as Rec | undefined;
    const until = micros(hold["until"]);
    const lie = (seen: string) => {
      throw new Broken(
        "10. What a waiting download says holds it does",
        `${link} at ${clockOf(now)} says ${JSON.stringify(hold["message"])} (${hold["code"]}` +
          `${until === undefined ? "" : ` until ${clockOf(until)}`}), but ${seen}`,
      );
    };
    const out = (kind: Request["kind"], at?: Site) =>
      w.requests.filter(
        (q) => q.kind === kind && isOut(q, now) && (at === undefined || q.site === at),
      ).length;
    const its_ = w.asksFor(link);
    const own = w.requests.filter((q) => its_.includes(q.link));
    const here = { site, route: w.route() };
    const signedOut = line === undefined || line["account"] === "anonymous";
    // What closes it to all, and to whoever isn't signed in.
    const toAll = isShut(doorOf(here));
    const toOut = signedOut ? isShut(outDoorOf(here)) : undefined;
    // Refused without a word, one waits by itself, or for all: how long isn't
    // judged, as whose refusal counts can't be told from outside.  Those who
    // try a closed site may close it again so, for the reason it gave before.
    // Only a look-up let in has the count of them start over.
    const letIn = Math.max(
      -1,
      ...w.requests
        .filter(
          (q) =>
            q.site === site &&
            q.kind === "look_up" &&
            (q.as === "signed_out") === signedOut &&
            q.ended?.how === "served",
        )
        .map((q) => q.ended!.at),
    );
    const refusedUnsaid = w.requests.some(
      (q) =>
        q.site === site &&
        q.ended?.why === "unsaid" &&
        ((["turned_away", "after_trial"].includes(hold["code"]) &&
          (its_.includes(q.link) || q.ended.at >= letIn)) ||
          (toAll !== undefined && q.at >= toAll.changed)),
    );
    const byBot = hold["code"] === "turned_away";
    const closes = ["cooldown", "blocked", "after_trial", "turned_away"].includes(hold["code"]);
    const isUnsure = unsure.has(doorOf(here));
    if (isUnsure && closes && !byBot) return;
    const isUnknown = [doorOf(here), ...(signedOut ? [outDoorOf(here)] : [])].some(
      (d) => shuts.get(d)?.unknown === true,
    );
    if (isUnknown && closes) return;
    const s = byBot ? toOut : (toAll ?? (hold["code"] === "after_trial" ? toOut : undefined));
    if (closes && s === undefined && !refusedUnsaid)
      lie("the site let the last one in, or refused none");
    if (
      closes &&
      s !== undefined &&
      until !== undefined &&
      s.least === undefined &&
      Math.abs(until - s.until) > 2 * S &&
      hold["code"] !== "after_trial" &&
      !refusedUnsaid
    )
      lie(`its last refusals close it until ${clockOf(s.until)}`);
    for (const c of isUnsure ? [toOut] : [toAll, toOut])
      if (
        line !== undefined &&
        c !== undefined &&
        (c.least ?? c.until) > now + S &&
        asksSite({ site, kind: line["kind"] }) &&
        !w.tries.some((t) => t.link === link && t.at >= c.since) &&
        ["pacing", "slot"].includes(hold["code"])
      )
        lie(`the site is closed until ${clockOf(c.until)}`);
    const kindOf = (line?.["kind"] ?? "download") as Request["kind"];
    // The first to ask since a press spends it, whatever the site answers.
    const pressed = w.tries.some(
      (t) =>
        t.link === link &&
        t.sure &&
        t.at >= (s?.changed ?? Infinity) &&
        // Known: closed to all since, it waits for that, but names the time of before.
        !(toAll !== undefined && toAll.changed > t.at && toAll.until > now) &&
        !w.requests.some(
          (q) =>
            q.site === site &&
            asksSite(q) &&
            q.ended !== undefined &&
            // Its own, out as it was pressed, answers the press too.
            (q.at >= t.at || (its_.includes(q.link) && q.ended.at >= t.at)),
        ),
    );
    // Whoever tries it waits out the pause since the site's last request first.
    const lately = w.requests.some(
      (q) => q.site === site && q.at <= now && now < q.at + 2 * limitNow(site).pause * S + S,
    );
    if (
      ["cooldown", "blocked", "turned_away"].includes(hold["code"]) &&
      pressed &&
      !lately &&
      signedOut &&
      asksSite({ site, kind: kindOf }) &&
      out(kindOf, site) === 0
    )
      lie("Try now was pressed since, and nobody tries it");
    switch (hold["code"]) {
      case "pacing": {
        const signedIn = line !== undefined && line["account"] !== "anonymous";
        const mine = signedIn ? w.account.get(site)!.at(-1)! : undefined;
        if (hold["params"]["cap"] === true) {
          const kind = (line?.["kind"] ?? "download") as Request["kind"];
          const may =
            kind === "extra" ? 3 : Math.min(limitNow(site).atOnce, mine?.atOnce ?? Infinity);
          if (out(kind, site) < may) lie(`${out(kind, site)} of ${may} are out there`);
          const past = w.requests.filter(
            (q) => q.kind === kind && q.site === site && isOut(q, now) && started(q),
          ).length;
          if (kind === "download" && r["want"] === "now" && past < PAST_LIMIT)
            lie(`only ${past} of those started now are out there`);
          return;
        }
        if (until === undefined) return lie("it has no time");
        // A start is written down before its request goes, so a crash between
        // them counts one that never went.
        const lost = w.restarts.filter((x) => x.how === "crash" && x.at > now - HOUR);
        const last = Math.max(
          0,
          ...lost.map((x) => x.at),
          ...w.requests.filter((q) => q.site === site && q.at <= now).map((q) => q.at),
        );
        const pause = Math.max(limitNow(site).pause, mine?.pause ?? 0);
        if (until <= last + 2 * pause * S + S) {
          const inHour = w.requests.filter(
            (q) =>
              q.kind === "look_up" && q.site === site && q.route === w.route() && q.at > now - HOUR,
          );
          const hourFull = inHour.length + lost.length >= (limitNow(site).hour || Infinity);
          const lately = w.requests.filter((q) => q.site === site && now - q.at < HOUR / 6);
          if (
            // A Download of this moment ends it.
            isLookedUp(link, now + 1) &&
            signedOut &&
            kindOf === "look_up" &&
            lost.length === 0 &&
            lately.length < SKIPS &&
            !hourFull
          )
            lie(`only ${lately.length} went there lately, and those pasted skip its pause`);
          return;
        }
        // Longer than a pause: the hour is full, until its oldest look-up is out of it.
        const looks = w.requests.filter(
          (q) => q.kind === "look_up" && q.site === site && q.at > now - HOUR && q.at <= now,
        );
        const full = (its: ReadonlyArray<Request>, n: number) => {
          const starts = [...its, ...lost].map((x) => x.at).sort((x, y) => x - y);
          return starts.length >= n && until <= starts.at(-n)! + HOUR + S;
        };
        if (
          !full(
            looks.filter((q) => q.route === w.route()),
            limitNow(site).hour || Infinity,
          ) &&
          !(
            mine !== undefined &&
            full(
              looks.filter((q) => q.as !== "signed_out"),
              mine.hour || Infinity,
            )
          )
        )
          lie(
            `the last request went at ${clockOf(last)} and ${looks.length} look-ups in the hour `,
          );
        return;
      }
      case "slot": {
        const kind = hold["params"]["resource"] === "network" ? "download" : "look_up";
        const n = out(kind) + (kind === "look_up" ? out("extra") : 0);
        if (n < w.slots[kind]) lie(`${n} of ${w.slots[kind]} are taken`);
        return;
      }
      case "backoff":
      case "no_answer": {
        // A site that gave two in a row no answer has gone quiet for all.
        // Known: neither a bot check nor a refusal that says nothing tells
        // Arroxy that it is back, so those that wait go on saying so.
        const there = w.requests
          .filter(
            (q) =>
              q.site === site &&
              asksSite(q) &&
              q.ended !== undefined &&
              q.ended.how !== "cut" &&
              q.ended.why !== "unsaid" &&
              q.ended.why !== "bot",
          )
          .sort((a, b) => a.ended!.at - b.ended!.at || a.n - b.n);
        const quiet =
          there.length > 1 &&
          there.slice(-2).every((q) => q.ended!.why === "silent") &&
          there.at(-1)!.route === w.route();
        // Until the next to ask it is answered, a moment after the first.
        const spoke = there.slice(there.findLastIndex((q) => q.ended!.why === "silent") + 1);
        const before = there.slice(0, there.length - spoke.length);
        const justNow =
          spoke.length > 0 &&
          before.length > 1 &&
          before.slice(-2).every((q) => q.ended!.why === "silent") &&
          before.at(-1)!.route === w.route() &&
          spoke.every((q) => q.ended!.how !== "served" && q.ended!.at > now - 10 * S);
        // It, or another link to its video, on whose try it may wait.
        // What it is made of is asked for one by one, each failing by itself.
        const failed = its_.some((l) =>
          (["look_up", "download", "extra"] as const).some((kind) => {
            const last = own
              .filter((q) => q.link === l && q.kind === kind && q.ended && q.ended.how !== "cut")
              .sort((a, b) => a.ended!.at - b.ended!.at || a.n - b.n)
              .at(-1);
            return last !== undefined && last.ended!.how !== "served";
          }),
        );
        if (!quiet && !justNow && !failed)
          lie("its own last request didn't fail, nor the site's last two");
        if (until !== undefined && until > now + LONGEST) lie("that is too long");
        return;
      }
      case "turned_away":
        // It asks who comes, so an account goes on.
        if (
          !refusedUnsaid &&
          kindOf === "look_up" &&
          toAll === undefined &&
          w.signedIn.has(site) &&
          !own.some((q) => q.as === "account" && q.ended?.how !== "cut")
        )
          lie("the person is signed in there, and the site is open to them");
        return;
      case "sign_in":
        if (!own.some((q) => q.ended?.how === "refused" || q.ended?.how === "failed"))
          lie("the site refused none of its requests");
        return;
      case "after_trial":
        // Known: where the account was refused as well, those behind it say this still.
        if (
          toAll !== undefined &&
          w.triesAccount(site) &&
          w.requests.some(
            (q) =>
              q.site === site &&
              q.route === w.route() &&
              q.as === "account" &&
              q.ended?.why === "blocked" &&
              q.ended.at >= toAll.since,
          )
        )
          return;
        if (!w.requests.some((q) => q.site === site && asksSite(q) && isOut(q, now)))
          lie("nobody tries it");
        return;
      case "cooldown":
      case "blocked":
        return;
      case "site_failing": {
        // Three different downloads failed there since one last finished.
        const files = w.requests.filter(
          (q) => q.site === site && q.kind === "download" && q.ended && q.ended.how !== "cut",
        );
        const at = Math.max(
          0,
          ...files.filter((q) => q.ended!.how === "served").map((q) => q.ended!.at),
        );
        const failed = new Set(files.filter((q) => q.ended!.at > at).map((q) => q.link));
        if (failed.size < 3) lie(`only ${failed.size} downloads failed there in a row`);
        return;
      }
      case "same_parts": {
        const other = all.find((x) => x["ref"]["id"] === hold["params"]["task"]);
        if (other === undefined || isOver(other)) lie("that one has ended");
        return;
      }
      case "proxy_unusable":
      case "route_down":
        // One that answers again is asked at the next check, 5 minutes off at most.
        if (!w.routeDead() && (until === undefined || until > now + 5 * MINUTE + S))
          lie("the route answers");
        return;
      default:
        throw new Broken("0. The rules know each reason", `${link}: ${JSON.stringify(hold)}`);
    }
  };

  // The videos that were downloaded.
  const had = new Set<string>();
  const recordHolds = (link: string, r: Rec, all: ReadonlyArray<Rec>) => {
    const now = w.now();
    const asks = w.asksFor(link);
    const out = w.requests.filter((q) => asks.includes(q.link) && q.ended === undefined);
    const s = r["state"] as Rec;
    if (
      r["unticked"] === true &&
      !w.unticked.has(link) &&
      ![...w.given].some((l) => l !== link && w.videoOf(l) === w.videoOf(link))
    )
      throw new Broken("8. Only a link to what the person has starts unticked", link);
    const stop = w.stopped.get(link);
    if (stop?.as !== "not_started" && stop !== undefined && out.length > 0 && asks.length === 1)
      throw new Broken(`7. What a person ${stop.as} stays so`, said(out[0]!));
    if (stop?.as === "cancelled" && !isOver(r))
      throw new Broken("7. A cancelled download has ended", `${link}: ${JSON.stringify(s)}`);
    if (stop?.as === "paused" && !isOver(r) && r["want"] !== "paused")
      throw new Broken("7. A paused download says so", `${link}: ${r["want"]}`);
    if (r["want"] === "paused" && !isOver(r))
      if (![link, ...w.listsOf(link), ...asks].some((l) => w.pausing.has(l)))
        throw new Broken("7. Only what the person paused is paused", link);
    if (s["_tag"] === "done" && r["summary"]?.["list"] === undefined) had.add(w.videoOf(link));
    if (isOver(r)) {
      if (out.length > 0 && asks.length === 1)
        throw new Broken("10. A download that ended asks its site nothing", said(out[0]!));
      return;
    }
    const wait = s["wait"] as Rec | undefined;
    const hold = wait?.["hold"] as Rec | undefined;
    if (out.length > 0) return;
    const last = w.requests.findLast((q) => asks.includes(q.link))?.ended?.at ?? -Infinity;
    const steps = r["steps"] as ReadonlyArray<Rec>;
    // What the last one brought is taken in within the second.  A step that
    // runs has a request out: a list's own, or one for what it lists.
    const trying =
      now - last < S ||
      (steps.some((x) => x["state"] === "running") &&
        w.requests.some((q) => q.ended === undefined && w.listsOf(q.link).includes(link)));
    // A list looked up to its end goes on while one of its downloads does, and
    // where each was paused by itself they say so.
    const its = all.filter((x) => w.listsOf(linkOf(x)).includes(link) && !isOver(x));
    const stoodFor =
      its.some((x) => x["state"]["wait"] === undefined) ||
      (its.length > 0 && its.every((x) => x["want"] === "paused"));
    // Behind others of its add, which go first.
    if (wait === undefined && !trying && !stoodFor)
      throw new Broken(
        "2. A download that isn't moving says why",
        `${link} at ${clockOf(now)}: ${JSON.stringify(s)}, its steps ` +
          steps.map((x) => `${x["kind"]} ${x["state"]}`).join(", "),
      );
    const until = micros(wait?.["until"] ?? hold?.["until"]);
    // A silent site is asked again at that time, unless a Try now asks it already.
    const there = w.requests.filter((q) => q.site === w.siteOf(link) && asksSite(q));
    const silentAt = Math.max(
      0,
      ...there.filter((q) => q.ended?.why === "silent").map((q) => q.ended!.at),
    );
    const isAsked =
      hold?.["code"] === "no_answer" && there.some((q) => q.at >= silentAt && isOut(q, now));
    if (until !== undefined && until < now - S && !isAsked)
      throw new Broken(
        "2. A wait whose time is up is over",
        `${link} at ${clockOf(now)} waits until ${clockOf(until)}: ${JSON.stringify(wait)}`,
      );
    if (hold === undefined) return;
    if (until === undefined && hold["movedBy"] === "arroxy" && hold["actions"] === undefined)
      throw new Broken("2. A wait names what ends it", `${link}: ${JSON.stringify(wait)}`);
    // A list waits for the download of its that goes on first.
    const first = all.find((x) => String(wait?.["step"]).startsWith(`${x["ref"]["id"]}.`)) ?? r;
    isTrue(linkOf(first), first, hold, all);
  };

  return {
    /** Holds whenever nothing is left to do before time moves on. */
    step: (records: ReadonlyMap<string, Rec>) => {
      // First, since what went out may have waited for one that is gone now.
      present = new Set(records.keys());
      for (const link of present) seen.add(link);
      requestsHold();
      const out = w.requests.filter((q) => isOut(q, w.now()));
      const astray = out.find((q) => q.route !== w.route());
      if (astray !== undefined)
        throw new Broken(
          "5. Nothing goes another way than the person set",
          `${w.route()} is set: ${said(astray)}`,
        );
      const removed = out.find((q) => w.removed.has(q.link) && w.asksFor(q.link).length === 1);
      if (removed !== undefined)
        throw new Broken("7. What a person removed stays so", said(removed));
      for (const [link, r] of records) recordHolds(link, r, [...records.values()]);
      firsts.clear();
      const waited = new Map(waits);
      waits.clear();
      for (const [link, r] of records) {
        const hold = r["state"]["wait"]?.["hold"] as Rec | undefined;
        if (isOver(r) || hold?.["line"] === undefined) continue;
        if (!["pacing", "slot"].includes(hold["code"])) continue;
        const as = hold["line"]["account"] === "anonymous" ? "signed_out" : "account";
        const line = `${w.siteOf(link)} ${hold["line"]["kind"]} ${as}`;
        const add = w.addOf(link);
        // One whose video another link leads to may have it from there.
        if (r["want"] === "go" && add !== undefined && w.asksFor(link).length === 1) {
          const its = waits.get(line) ?? new Map();
          // Once it had a turn there, it waits for its next.
          const since = waited.get(line)?.get(add)?.since;
          const isSame =
            since !== undefined &&
            !w.requests.some(
              (q) =>
                w.addOf(q.link) === add &&
                q.site === w.siteOf(link) &&
                q.kind === hold["line"]!["kind"] &&
                q.at >= since,
            );
          const links = [...(its.get(add)?.links ?? []), link];
          its.set(add, { since: isSame ? since : w.now(), links });
          waits.set(line, its);
        }
        // A list says what the first of its downloads waits for, which goes on
        // as it was added.
        const own = String(r["state"]["wait"]["step"]).startsWith(`${r["ref"]["id"]}.`);
        if (
          r["want"] === "now" &&
          own &&
          hold["code"] === "pacing" &&
          hold["params"]["cap"] !== true
        )
          firsts.set(line, { link, at: w.now(), route: w.route() });
      }
    },
    /** 10. Whoever watches a download hears of each change: `told`, those said to have changed since `before`. */
    watched: (
      before: ReadonlyMap<string, Rec>,
      now: ReadonlyMap<string, Rec>,
      told: ReadonlySet<string>,
    ) => {
      // The pauses between a site's requests come and go untold, and so does
      // the moment a full one has a place.
      const says = (r: Rec) => {
        const { _tag, wait, failure } = r["state"] as Rec;
        const hold = wait?.["hold"] as Rec | undefined;
        const turn = hold?.["code"] === "pacing";
        const held = turn ? ["turn"] : [wait?.["_tag"], hold?.["code"], hold?.["until"]];
        return JSON.stringify([
          _tag,
          ...held.filter((x) => x !== undefined),
          failure?.["code"],
          r["want"],
          r["section"],
          r["quietLookUp"],
          r["unticked"],
          r["downloads"]?.["done"],
          r["downloads"]?.["total"],
        ]);
      };
      for (const [link, r] of now) {
        const b = before.get(link);
        if (b === undefined || told.has(r["ref"]["id"]) || says(b) === says(r)) continue;
        throw new Broken(
          "10. Whoever watches a download hears of each change",
          `${link} at ${clockOf(w.now())} said ${says(b)}\n  and now ${says(r)}`,
        );
      }
    },
    /** 11. A restart changes no choice, wait or end: `before` it, and `after`, at one moment. */
    kept: (before: ReadonlyMap<string, Rec>, after: ReadonlyMap<string, Rec>) => {
      for (const [link, b] of before) {
        const a = after.get(link);
        const what = (r: Rec) => [isOver(r) ? r["state"]["_tag"] : "to come", r["want"]].join();
        const lasts = (r: Rec) => {
          const hold = r["state"]["wait"]?.["hold"] as Rec | undefined;
          return ["cooldown", "blocked", "turned_away", "backoff"].includes(hold?.["code"])
            ? { code: hold!["code"], until: micros(hold!["until"])! }
            : undefined;
        };
        const [was, is] = [lasts(b), a === undefined ? undefined : lasts(a)];
        // One that tried for all as it came tries no more.
        const tried = w.requests.some(
          (q) => q.site === w.siteOf(link) && q.ended?.how === "cut" && q.ended.at === w.now(),
        );
        const soon = is !== undefined && is.until <= w.now() + TRY + S;
        if (was?.code === "turned_away" && (tried || soon)) continue;
        // Of two that hold it, the other may come first now.
        if (
          was !== undefined &&
          (is === undefined || (is.code === was.code && Math.abs(is.until - was.until) > 2 * S))
        )
          throw new Broken(
            "11. A restart changes no choice, wait or end",
            `${link} at ${clockOf(w.now())} waits (${was.code}) until ${clockOf(was.until)}, and then ` +
              (is === undefined ? JSON.stringify(a?.["state"]) : `until ${clockOf(is.until)}`),
          );
        if (a === undefined || what(a) !== what(b))
          throw new Broken(
            "11. A restart changes no choice, wait or end",
            `${link} at ${clockOf(w.now())}: ${what(b)}, and then ${a === undefined ? "nothing" : what(a)}`,
          );
      }
    },
    /** 3. Once the sites answer and nothing is paused, everything ends. */
    ended: (records: ReadonlyMap<string, Rec>) => {
      const makes = (video: string, but?: string) =>
        [...records.keys()].some((l) => l !== but && w.videoOf(l) === video);
      for (const [link, r] of records)
        // A Download leaves a link looked up where another's makes its video,
        // and all of them where every one is unticked.
        if (
          !isOver(r) &&
          !(r["quietLookUp"] === true && (r["unticked"] === true || makes(w.videoOf(link), link)))
        )
          throw new Broken(
            "3. Once the sites answer and nothing is paused, everything ends",
            `${link} at ${clockOf(w.now())}: ${JSON.stringify(r["state"])}`,
          );
      const by = (as: "removed" | "cancelled", link: string) =>
        [link, ...w.listsOf(link)].some(
          (l) => (as === "removed" && w.removed.has(l)) || w.stopped.get(l)?.as === "cancelled",
        );
      const wants = (link: string): ReadonlyArray<string> =>
        by("removed", link) ? [] : (w.listed(link)?.flatMap(wants) ?? [link]);
      for (const link of [...w.wanted].flatMap(wants))
        if (
          !makes(w.videoOf(link)) &&
          ![...w.removed].some((l) => w.videoOf(l) === w.videoOf(link))
        )
          throw new Broken("8. A download asked for is there until the person removes it", link);
      for (const [link, r] of records) {
        const { _tag, failure } = r["state"] as Rec;
        if (
          (_tag === "failed" && !w.isGone(link)) ||
          (_tag === "cancelled" && !w.asksFor(link).some((l) => by("cancelled", l)))
        )
          throw new Broken(
            "3. A download that can be had is had in the end",
            `${link} ended ${_tag}: ${JSON.stringify(failure)}`,
          );
      }
    },
    /**
     * 8. No file is lost, and none is made twice unasked.  `copies`: the
     * files of a video in the person's folders; `pictures`, of its picture.
     */
    files: (
      records: ReadonlyMap<string, Rec>,
      copies: (video: string) => ReadonlyArray<string>,
      pictures: (video: string) => ReadonlyArray<string>,
    ) => {
      for (const video of had)
        if (copies(video).length === 0)
          throw new Broken("8. A download that was done keeps its file", video);
      const crashes = w.restarts.filter((x) => x.how === "crash");
      for (const [link, r] of records) {
        if (r["state"]["_tag"] !== "done" || r["summary"]?.["list"] !== undefined) continue;
        const video = w.videoOf(link);
        // One held as its site closed isn't waited for: the download says so.
        const refused =
          (r["notices"] as ReadonlyArray<Rec>).some(
            (n) =>
              n["code"] === "extra_not_made" &&
              ["cooldown", "blocked", "after_trial", "turned_away", "sign_in"].includes(
                n["params"]["reason"]?.["code"],
              ),
          ) && w.requests.some((q) => q.site === w.siteOf(link) && q.ended?.how === "refused");
        if (w.pictured.has(link) && pictures(video).length === 0 && !refused)
          throw new Broken(
            "8. The picture asked for comes too, unless the site refused it",
            `${link}: ${JSON.stringify(r["notices"])}`,
          );
        const left = copies(video).filter((f) => f.includes(".arroxy-"));
        if (left.length > 0)
          throw new Broken(
            "8. Nothing Arroxy worked with is left in a person's folders",
            `${link}: ${left.join(", ")}`,
          );
        if (copies(video).length !== 1)
          throw new Broken(
            "8. A download that is done has its file, once",
            `${link} has ${copies(video).length}: ${copies(video).join(", ")}`,
          );
        const served = w.requests.filter(
          (q) => q.kind === "download" && q.ended?.how === "served" && w.videoOf(q.link) === video,
        );
        // One that ended as a crash came may not have been written down.
        const lost = (q: Request) => crashes.some((x) => Math.abs(x.at - q.ended!.at) < 2 * S);
        if (
          served.filter((q) => !lost(q)).length > 1 &&
          ![...w.again].some((l) => w.videoOf(l) === video)
        )
          throw new Broken("8. No file is downloaded twice unasked", served.map(said).join("\n  "));
      }
    },
    /**
     * 9. What a list says of its downloads adds up to what was listed.
     * `videos`: those it leads to, at any depth, or none of an unknown link.
     */
    lists: (
      records: ReadonlyMap<string, Rec>,
      videos: (link: string) => ReadonlyArray<string> | undefined,
    ) => {
      for (const [link, r] of records) {
        const its = videos(link);
        const said_ = r["downloads"] as Rec | undefined;
        if (its === undefined || r["state"]["_tag"] !== "done" || said_ === undefined) continue;
        const tags = its.map((v) => records.get(v)?.["state"]["_tag"] as string | undefined);
        const n = (...of: ReadonlyArray<string | undefined>) =>
          tags.filter((t) => of.includes(t)).length;
        // A cancelled one is in no count, and one that isn't there was removed
        // or not listed yet, as in a list inside it.
        const most_ = its.length - n("cancelled");
        const least = most_ - n(undefined);
        const total = said_["total"] as number | undefined;
        if (
          (total !== undefined && (total < least || total > most_)) ||
          said_["done"] < n("done") ||
          said_["done"] > n("done", undefined)
        )
          throw new Broken(
            "9. A list's downloads add up to what was listed",
            `${link} says ${JSON.stringify(said_)} of its ${its.length}: ` +
              its.map((v, i) => `${v} ${tags[i] ?? "not there"}`).join(", "),
          );
      }
    },
  };
};
export type Rules = ReturnType<typeof makeRules>;
