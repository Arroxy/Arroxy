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

import type { Request } from "./sites.ts";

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
// One that tries for all and hears nothing makes way for the next after this.
const TRY = 10 * MINUTE;
const PAST_LIMIT = 3; // of Start now's, beside what may run at once
const SHORT_PAUSE = 5 * S; // what a file begins of one no longer, a restart forgets
const SKIPS = 3; // look-ups a person waits on that skip the pause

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

/** What a site's refusals closed on one connection, as those who were refused know it. */
interface Shut {
  readonly since: number;
  readonly until: number;
  /** How long the last refusal closed it for. */
  readonly wait: number;
  /** When it last closed or opened. */
  readonly changed: number;
  readonly opened?: number;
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
  // Whether a person watches their paste for what comes of it.
  const waitedOn = (r: Request) => r.kind === "look_up" && isLookedUp(r.link, r.at);

  // The refusals and openings of every site so far, in the order they came:
  // a refusal of a request sent before the site last closed or opened is part
  // of what is known, and any other is one more in a row.
  let heard = 0;
  const answers: Array<Request> = [];
  const taken = new Set<number>();
  const shuts = new Map<string, Shut>();
  const doorOf = (r: Pick<Request, "site" | "route">) => `${r.site} on ${r.route}`;
  const hear = (r: Request) => {
    const door = doorOf(r);
    const at = r.ended!.at;
    const asked = unsure.get(door);
    if (asked !== undefined && r.as === "account" && r.at >= asked.since && answered(r)) {
      // The account's answer is the site's: what came before it closed nothing.
      unsure.delete(door);
      if (asked.before === undefined) shuts.delete(door);
      else shuts.set(door, asked.before);
    }
    const had = shuts.get(door);
    if (r.ended!.how === "served") {
      if (asked !== undefined && r.at >= asked.since) unsure.delete(door);
      if (had !== undefined && had.opened === undefined && r.at >= had.changed)
        shuts.set(door, { ...had, opened: at, changed: at });
      return;
    }
    if (r.ended!.why !== "slow_down" && r.ended!.why !== "blocked") return;
    if (
      r.ended!.why === "blocked" &&
      r.as === "signed_out" &&
      w.triesAccount(r.site) &&
      (w.signedIn.get(r.site) ?? Infinity) <= at &&
      !unsure.has(door)
    )
      unsure.set(door, { since: at, before: had });
    const named = r.ended!.after;
    const fresh = had === undefined || (had.opened !== undefined && had.opened + had.wait <= at);
    if (fresh) {
      const wait = named ?? GUESS;
      shuts.set(door, { since: at, until: at + wait, wait, changed: at });
    } else if (r.at >= had.changed) {
      const wait =
        named === undefined
          ? Math.min(LONGEST, Math.max(GUESS, 2 * had.wait))
          : Math.max(MINUTE, named);
      shuts.set(door, { since: at, until: at + wait, wait, changed: at });
    } else {
      const wait = named ?? GUESS;
      const longest = Math.max(had.wait, wait);
      if (had.opened !== undefined)
        shuts.set(door, { since: at, until: at + wait, wait: longest, changed: at });
      else if (at + wait > had.until) shuts.set(door, { ...had, until: at + wait, wait: longest });
    }
  };
  // Where a site that has a sign-in refuses the network without a word, the
  // account may ask once before that counts, or not again (ARCHITECTURE.md, Failures, "A bare
  // refusal tries the sign-in once"), which no request tells.  Until the account
  // was answered, the site is closed to all but it, and what a record says of
  // the closing isn't judged.
  const unsure = new Map<string, { readonly since: number; readonly before: Shut | undefined }>();
  const answered = (r: Request) =>
    r.ended!.how === "served" || (r.ended!.how === "refused" && r.ended!.why !== "silent");
  const isShut = (door: string) => {
    const s = shuts.get(door);
    return s !== undefined && s.opened === undefined ? s : undefined;
  };

  // 6. What went to a closed site: before its time is up only what the person
  // had tried, and one at a time until it lets one in.
  const goesToClosed = (r: Request) => {
    if (!asksSite(r)) return;
    const s = isShut(doorOf(r));
    if (s === undefined || r.at <= s.changed) return;
    if (r.as === "account" && unsure.has(doorOf(r))) return;
    const since = (q: Request) =>
      q.site === r.site && q.route === r.route && asksSite(q) && q.at > s.changed && q.n < r.n;
    if (r.at < s.until - HAIR) {
      const pressed = w.tries.filter((t) => t.at >= s.since && t.at <= r.at);
      if (r.as !== "signed_out" || !pressed.some((t) => t.link === r.link))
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
      // run past it take none from the rest, even once the limit is lowered.
      const now = out.filter(started).length;
      const room = (its: ReadonlyArray<Request>, limit: number) =>
        started(r)
          ? now < PAST_LIMIT + Math.max(0, limit - (its.length - now))
          : its.length - Math.min(PAST_LIMIT, now) < limit;
      if (!room(out, most(r.site, "atOnce", r.at, r.at)))
        over("No more downloads run at once at a site than its limit, but for 3 of Start now", out);
      const its = out.filter((q) => q.as === as);
      if (as !== undefined && !room(its, most(r.site, "atOnce", r.at, r.at, w.account)))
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
  const firsts = new Map<string, { readonly link: string; readonly at: number }>();
  const nextIsStartNow = (r: Request) => {
    const first = firsts.get(`${r.site} ${r.kind} ${r.as}`);
    if (first === undefined || r.route !== w.route()) return;
    if (started(r)) return void firsts.delete(`${r.site} ${r.kind} ${r.as}`);
    if (r.at <= first.at || waitedOn(r)) return;
    throw new Broken(
      "7. A download started now takes its site's next turn",
      `${first.link} waits for it since ${clockOf(first.at)}: ${said(r)}`,
    );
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
  const isTry = (r: Request) =>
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
      !there.some((q) => q.ended?.how === "served" && q.ended.at >= since) &&
      (w.signedIn.get(r.site) ?? 0) < since;
    if (other !== undefined || again)
      throw new Broken(
        "5. A plain refusal tries the account once, one for all",
        `${said((other ?? last)!)}\n  ${said(r)}`,
      );
  };

  // An add's links are looked up in the order they were given.
  const goesInOrder = (r: Request) => {
    const add = r.kind === "look_up" ? w.adds.find((x) => x.includes(r.link)) : undefined;
    if (add === undefined || w.pressed.has(r.link)) return;
    // One whose video another link has brought already is done with.
    const asked = new Set(w.requests.slice(0, r.n).map((q) => w.videoOf(q.link)));
    const waits = add
      .slice(0, add.indexOf(r.link))
      .find((l) => !w.pressed.has(l) && !asked.has(w.videoOf(l)));
    if (waits !== undefined)
      throw new Broken("1. An add's links go in the order they were given", `${waits}, ${said(r)}`);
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
      nextIsStartNow(r);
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
    const s = isShut(`${site} on ${w.route()}`);
    const closes = ["cooldown", "blocked", "after_trial"].includes(hold["code"]);
    const isUnsure = unsure.has(`${site} on ${w.route()}`);
    if (isUnsure && closes) return;
    // A bot check closes the site too, to whoever it asked: how long isn't
    // judged here, only that one tries.
    const byBot =
      hold["code"] === "after_trial" &&
      w.requests.some((q) => q.site === site && q.ended?.why === "bot");
    if (closes && s === undefined && !byBot) lie("the site let the last one in, or refused none");
    if (
      closes &&
      until !== undefined &&
      Math.abs(until - s!.until) > 2 * S &&
      hold["code"] !== "after_trial"
    )
      lie(`its last refusals close it until ${clockOf(s!.until)}`);
    if (
      line !== undefined &&
      !closes &&
      !isUnsure &&
      s !== undefined &&
      s.until > now + S &&
      asksSite({ site, kind: line["kind"] }) &&
      !w.tries.some((t) => t.link === link && t.at >= s.since) &&
      ["pacing", "slot"].includes(hold["code"])
    )
      lie(`the site is closed until ${clockOf(s.until)}`);
    const kindOf = (line?.["kind"] ?? "download") as Request["kind"];
    const signedOut = line === undefined || line["account"] === "anonymous";
    // The first to ask since a press spends it, whatever the site answers.
    const pressed = w.tries.some(
      (t) =>
        t.link === link &&
        t.sure &&
        t.at >= (s?.changed ?? Infinity) &&
        !w.requests.some(
          (q) => q.site === site && asksSite(q) && q.ended !== undefined && q.at >= t.at,
        ),
    );
    if (
      ["cooldown", "blocked"].includes(hold["code"]) &&
      pressed &&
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
            isLookedUp(link) &&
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
        const full = (its: ReadonlyArray<Request>, n: number) =>
          its.length + lost.length >= n &&
          until <= (its.at(-n) ?? its[0] ?? lost[0]!).at + HOUR + S;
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
        const there = w.requests
          .filter((q) => q.site === site && q.ended !== undefined && q.ended.how !== "cut")
          .sort((a, b) => a.ended!.at - b.ended!.at || a.n - b.n);
        const quiet =
          there.length > 1 &&
          there.slice(-2).every((q) => q.ended!.why === "silent") &&
          there.at(-1)!.route === w.route();
        const last = own
          .filter((q) => q.ended !== undefined && q.ended.how !== "cut")
          .sort((a, b) => a.ended!.at - b.ended!.at || a.n - b.n)
          .at(-1);
        if (!quiet && (last === undefined || last.ended!.how === "served"))
          lie("its own last request didn't fail, nor the site's last two");
        if (until !== undefined && until > now + LONGEST) lie("that is too long");
        return;
      }
      case "turned_away":
        if (!w.requests.some((q) => q.site === site && q.ended?.why === "bot"))
          lie("the site turned none away");
        return;
      case "sign_in":
        if (!own.some((q) => q.ended?.how === "refused" || q.ended?.how === "failed"))
          lie("the site refused none of its requests");
        return;
      case "after_trial":
        if (!w.requests.some((q) => q.site === site && asksSite(q) && isOut(q, now)))
          lie("nobody tries it");
        return;
      case "cooldown":
      case "blocked":
        return;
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
    // A step may try again by itself, still running.
    const last = w.requests.findLast((q) => asks.includes(q.link))?.ended?.at ?? -Infinity;
    const steps = r["steps"] as ReadonlyArray<Rec>;
    // And what the last one brought is taken in within the second.
    const trying =
      now - last < S || (now - last < MINUTE && steps.some((x) => x["state"] === "running"));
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
    if (until !== undefined && until < now - S)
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
      for (const [link, r] of records) {
        const hold = r["state"]["wait"]?.["hold"] as Rec | undefined;
        if (r["want"] !== "now" || isOver(r) || hold?.["code"] !== "pacing") continue;
        if (hold["params"]["cap"] === true || hold["line"] === undefined) continue;
        const as = hold["line"]["account"] === "anonymous" ? "signed_out" : "account";
        firsts.set(`${w.siteOf(link)} ${hold["line"]["kind"]} ${as}`, { link, at: w.now() });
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
        // Known: those who wait behind the first for a silent site or proxy
        // aren't told that its next check moved on.
        const untold = ["no_answer", "route_down"].includes(hold?.["code"]);
        const until = untold ? undefined : hold?.["until"];
        const turn = hold?.["code"] === "pacing";
        const held = turn ? ["turn"] : [wait?.["_tag"], hold?.["code"], until];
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
