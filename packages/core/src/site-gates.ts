// Site gates: whether a request may go to a site now, and what a site's
// refusal means for all who wait there (ARCHITECTURE.md, Waits, "Sites paces
// each site's requests" and "Try now is `tryAt`").  Sites asks `enter` for
// each request, which takes a place or says what to wait for, and tells the
// place how the site answered.
//
// Those who wait for the same thing are one line, which a wait names by a key.
// What holds a line is never kept by those in it: `standing` says it from
// memory, so they all give one answer.  A line's key is woken when its first
// may go, and `told` hears when its words change.
//
// It hides what a refusal closes and for how long, how that grows as refusals
// follow each other, when unclear ones close anything, and which one request
// tries for the rest; the limits, a person's own numbers among them, which kind
// of request each counts and how; what tells lines apart; what of these is
// saved; and what a clock set back does to them.  It knows no link, no
// download and no order: who goes first is the Dispatcher's, and what an
// answer means is Sites'.

import { asksMoreOf } from "@arroxy/contract/values";
import type { Several } from "@arroxy/engine/values";
import { Clock, Duration, Effect, Fiber, PubSub, Random, Scope, Stream } from "effect";
import type { SqlClient, SqlError } from "effect/sql";
import type { Tried } from "./sites.ts";
// How long one tries for all before the next may too: a download that hangs, or
// a list of thousands still looked up, would hold everyone there.
import { LEASE, SAME_IN_A_ROW, updated, type Versions } from "./site-tries.ts";
import { type Micros, now } from "./time.ts";

/** One site on one connection, by its route's key. */
export interface GateKey {
  readonly site: string;
  readonly route: string;
}
/** Whom a request goes out as: an account's id (`site-accounts.ts`), or `signedOut`. */
export type Account = string;
export const signedOut: Account = "anonymous";
/**
 * What a request is to the site's limits.  Look-ups and a `search`, for a name,
 * keep a pause between them and count in the hour; downloads count at once, and
 * keep the pause only where the site itself serves the files.  An `extra`,
 * subtitles or a picture, has light limits of its own, and may be refused
 * alone.  Two take no place in any: `play`, a video playing, and `page`, which
 * the site itself answers, as one a person opens, or another site's that shows
 * its videos.
 */
export type Kind = "look_up" | "search" | "download" | "extra" | "play" | "page";

export interface Ask {
  /** Who asks, as `GateView` names the one that tries for all. */
  readonly by?: string;
  readonly kind: Kind;
  readonly as: Account;
  /** The downloader a look-up goes out with, whose look-ups alone may be closed. */
  readonly engine?: string | undefined;
  /** When the queue chose it, if earlier than now: a turn that came up since is another's. */
  readonly chosenAt?: Micros;
  /** A person waits on its answer, as on a link they just gave: a few such skip the pause. */
  readonly click?: true;
  /** Start now: a few such go past how many may run at once. */
  readonly startNow?: true;
  /** When a person last had it try now, on the stamp clock: it gets past what closed before. */
  readonly tryAt?: Micros | undefined;
  /**
   * They said yes to that going out as their account, which its site may lock:
   * it gets past what closed the site for that account alone, never signed out.
   */
  readonly accountOk?: true;
}

/** What closed the site, for those `account` and `extras` name, or for all there. */
export interface Refused {
  /**
   * `blocked`: it refuses this network, rather than asking to slow down.
   * `bot_check`: it asks whether this is a bot, which holds neither a video
   * playing nor a page a person opens.  `unclear`: it refused several files in
   * a row and never said why (`Pass.unclear`).
   */
  readonly why: "slow_down" | "blocked" | "bot_check" | "unclear";
  readonly account?: Account | undefined;
  /** Look-ups by this downloader alone. */
  readonly engine?: string | undefined;
  /** What the downloaders it refused ran: a newer version may be let in (`newerTools`). */
  readonly versions?: Versions | undefined;
  /** Extras alone. */
  readonly extras?: true | undefined;
  /** How long it said to wait; none, or 0, and Arroxy guesses. */
  readonly after?: Micros | undefined;
  /** `after` is Arroxy's own reckoning, not the site's word. */
  readonly reckoned?: true | undefined;
  /** The turn of the Try now that met it, which the wait names. */
  readonly tried?: ReadonlyArray<Tried> | undefined;
  /** `Pass.unclear` alone: who with which downloader opens it, too (`unclearKey`). */
  readonly next?: string | undefined;
  /** `Pass.unclear` alone: the account the site has now. */
  readonly siteAccount?: Account | undefined;
}
export type SiteAnswer =
  /** It let it in, which opens what this one tried for all. */
  | { readonly _tag: "served" }
  /** An error, or no answer: a Try now is spent on it, and what is closed stays so. */
  | { readonly _tag: "unanswered"; readonly tried: ReadonlyArray<Tried> }
  /** No request went out after all: its start is counted no more. */
  | { readonly _tag: "not_asked" };

/**
 * What came of a request, as a site's history says it: it let it in, why it
 * refused it, its file's own server did, or it ended in an error or without an
 * answer.
 */
export type Answer = "served" | Refused["why"] | "file_refused" | "error";
/** One request a site was asked, and what came of it. */
export interface Answered extends GateKey {
  /** Higher for a later one. */
  readonly id: number;
  readonly account: Account;
  readonly kind: Kind;
  readonly downloader: string | undefined;
  readonly at: Micros;
  readonly answer: Answer;
  /** When it may be asked again, where the answer has something wait; `named`: the site said so. */
  readonly until: Micros | undefined;
  readonly named: boolean;
  /** The download that asked, while it is there. */
  readonly task: string | undefined;
}
/** A site closed, stays so though a Try now asked it, or lets Arroxy in again, for whom it did. */
export interface GateChange {
  readonly change: "closed" | "still_closed" | "opened";
  readonly site: string;
  readonly why: Refused["why"];
  readonly until: Micros;
  readonly named: boolean;
  readonly who: "all" | "signed_out" | "account" | "extras";
  /** The downloader whose look-ups alone it is about. */
  readonly downloader: string | undefined;
}

/** What holds a request. */
export type Standing =
  | {
      readonly _tag: "closed";
      readonly why: Refused["why"];
      readonly since: Micros;
      readonly until: Micros;
      /** Whether the site named the time, rather than Arroxy guessing it. */
      readonly named: boolean;
      /** A limit that ends when the site said, over an hour off: a try sooner can only fail. */
      readonly resets: boolean;
      /** The Try now that closed it again, by whom it went out as. */
      readonly tried?: ReadonlyArray<Tried> | undefined;
    }
  /** Closed, while one tries for all: until its answer. */
  | { readonly _tag: "trying"; readonly since: Micros }
  /** The pause since the last start, or the look-ups of the last hour: the site's or the account's. */
  | { readonly _tag: "pause" | "hour"; readonly since: Micros; readonly until: Micros }
  /** As many run as may at once: until one ends. */
  | { readonly _tag: "full"; readonly since: Micros };
export interface Wait {
  readonly _tag: "wait";
  /** The line it waits in, by a key that is woken when its first may go. */
  readonly line: string;
  readonly standing: Standing;
}
/** Those who wait for the same thing, as a site's screen tells them apart. */
export interface LineOf extends GateKey {
  readonly kind: Kind;
  readonly as: Account;
  readonly engine?: string | undefined;
}
/** What closed a site to all on a connection, or to one account or extras alone there. */
export interface ClosedPart {
  readonly route: string;
  readonly account: Account | undefined;
  readonly extras: boolean;
  /** The downloader whose look-ups alone it closes. */
  readonly engine: string | undefined;
  readonly why: Refused["why"];
  readonly since: Micros;
  /** When it may be tried again, which is past while one tries. */
  readonly until: Micros;
  readonly named: boolean;
  /** Who tries for all now (`Ask.by`). */
  readonly tries: string | undefined;
}
/** A limit: what holds now, and what Arroxy sets by itself. */
export interface Most {
  readonly most: number;
  readonly own: number;
  /** It asks more of the site than Arroxy would. */
  readonly over?: true;
  /** Whose it is, where it isn't Arroxy's: a person's for this one, or for all other sites. */
  readonly by?: "person" | "other_sites";
}
/** The three numbers of a site, or of one account there, with how much of each is used. */
export interface Numbers {
  readonly atOnce: Most & { readonly used: number };
  /** Milliseconds, about, from one look-up to the next. */
  readonly pause: Most;
  /** 0: any number. */
  readonly hour: Most & { readonly used: number };
}
/** A site's gates, on every connection. */
export interface GateView {
  /** The site's total, its hour on the connection asked for. */
  readonly total: Numbers;
  readonly closed: ReadonlyArray<ClosedPart>;
  /** `current`, those asked as within the last hour, and those with numbers of a person's. */
  readonly accounts: ReadonlyArray<
    Numbers & { readonly account: Account; readonly current?: true }
  >;
  /** By the key a wait names; who waits in each, only the Dispatcher knows. */
  readonly lines: ReadonlyArray<LineOf & { readonly key: string }>;
}

export interface Pass {
  readonly _tag: "pass";
  /** Milliseconds the downloader keeps between its own requests. */
  readonly between: number;
  /** Pieces of one file it may fetch at once. */
  readonly connections: number;
  /**
   * A download's even part of the site's connections, for a tool that can
   * change how many it uses: less at once as another begins there, more only
   * once none has begun or ended for a while, since small files come and go.
   * A site that is said to refuse several (`refused`) gets one from each for an hour.
   */
  readonly several?: Several;
  /**
   * The request goes out now, which counts it from here on.  What the hour
   * or a pause needs of its start after a restart is written first, so a
   * crash counts one too many, never too few: where it can't be, this fails,
   * and nothing may be sent.  Nor where it
   * answers what to wait for: the site closed since it took its place, as
   * while it waited for a slot.
   */
  readonly sending: Effect.Effect<Wait | undefined, SqlError.SqlError>;
  /**
   * A look-up's tool sends one more request, after the one `sending` counted.
   * An account's pause counts from the latest start as it or later request of
   * a look-up, and while one runs the others wait somewhat longer, until it
   * ends or asks again.  But a list may be read for an hour, its tool asking
   * at a pace nothing outside changes.  So once two pauses have passed since
   * the last start, one may go halfway between two of its requests: the others
   * never wait for its end.  Look-ups that skip the pause skip this too.  A
   * download counts by its start alone, as do all in a site's own pause and the hours.
   */
  readonly asksAgain: Effect.Effect<void>;
  /** Whether a Try now let it past what is closed still. */
  readonly pressed: () => boolean;
  /**
   * The site refused it, which closes what `r` names: what waits there from
   * now on.  Where it met a Try now (`r.tried`), that is spent on all it got
   * past.
   */
  readonly refused: (r: Refused) => Effect.Effect<Wait>;
  /**
   * The site refused `item` and didn't say why, which says nothing sure of the
   * rest: the third different item in a row closes that account's look-ups by
   * the downloader it refused, or closes again what they tried for all.  Any
   * look-up of theirs let in starts the count over.  `versions`: each
   * downloader it refused, with what that ran, and `at` when, on the stamp
   * clock: one told before, or from before the last let in, counts for nothing.  `until`: when another account
   * may answer for them, which is how long it then closes.  `siteAccount`: the
   * one the site has now, which `accountCame` tells another from.  Undefined
   * where nothing closed.  A Try now is spent on it, by the turns in `tried`.
   * `next`: the downloader the item goes on to, which can't be asked now: once
   * that lets one in, what these closed is open and they count no more.
   */
  readonly unclear: (
    item: string,
    versions: Versions,
    x: {
      readonly siteAccount: Account | undefined;
      readonly tried: ReadonlyArray<Tried>;
      readonly at: { readonly [engine: string]: Micros };
      readonly until?: Micros;
      readonly next?: string;
    },
  ) => Effect.Effect<Wait | undefined>;
  /** Whether the site is closed to the same look-up by `engine`, but for what it tries itself. */
  readonly closedFor: (engine: string) => boolean;
  /** What closed the site to the same request as another account, but for what it tries itself. */
  readonly closedTo: (as: Account) => Effect.Effect<Wait | undefined>;
  /** Another site refused it, as where a page's video is that one's: what `ask` waits for there. */
  readonly refusedAt: (at: GateKey, ask: Ask, r: Refused) => Effect.Effect<Wait>;
  /** What else came of it. */
  readonly answered: (a: SiteAnswer) => Effect.Effect<void>;
  /** Its file's own server refused it, which says nothing of the site: for the history alone. */
  readonly fileRefused: (until: Micros, named: boolean) => Effect.Effect<void>;
  /** What the history says came of it, where nothing told here has said it: that changes nothing else. */
  readonly ended: (answer: Answer) => Effect.Effect<void>;
  /** It is through with the site, which gives its place back; a try waits on for its answer. */
  readonly over: Effect.Effect<void>;
  /**
   * Start now's counts among those that may run at once from now on, if there
   * is room and `slot` finds one too.  Else it stays past them: what to wait
   * for where there is no room, false where there is no slot.
   */
  readonly backInLine: (slot: Effect.Effect<boolean>) => Effect.Effect<boolean | Wait>;
}

/** How hard a site may be asked, in all or as one account. */
export interface Limits {
  /** Downloads. */
  readonly atOnce: number;
  /**
   * Milliseconds from one look-up to the next, drawn anew each time, since an
   * exact beat looks like a program.  The least is also what a downloader keeps
   * between its own requests.
   */
  readonly pause: readonly [min: number, max: number];
  /** Look-ups; 0: any number. */
  readonly hour: number;
}
/** Arroxy's own numbers for a site. */
export interface Rule extends Limits {
  /** Pieces of one file at once. */
  readonly connections: number;
  /** Its files come from servers other than those that answer its look-ups. */
  readonly filesApart?: true;
  /** What each account keeps to, within the site's own numbers. */
  readonly account: Limits;
}
/** A person's own numbers, each in place of Arroxy's: `pause` in milliseconds, about. */
export interface OwnLimits {
  readonly atOnce?: number | undefined;
  readonly pause?: number | undefined;
  readonly hour?: number | undefined;
}
/** Arroxy's own for a site it has none for, as the setting `other_sites` ships. */
export const OTHER_SITES = { atOnce: 2, pause: 3000, hour: 0 } as const;
/** A change of them: null gives Arroxy's back. */
export type LimitsPatch = { readonly [K in keyof OwnLimits]?: number | null | undefined };

const HOUR = 60 * 60 * 1_000_000;
const MINUTE = 60 * 1_000_000;
// How long a site that asks to slow down, or blocks, without saying how long:
// twice as long each time in a row, up to `LONGEST`.
const COOLDOWN = 15 * MINUTE;
const LONGEST = 6 * HOUR;
const firstWait = (why: Refused["why"]) =>
  why === "bot_check" || why === "unclear" ? 2 * COOLDOWN : COOLDOWN;
// A site that names a shorter time and refuses again after it isn't asked
// sooner than this.
const LEAST_AGAIN = MINUTE;
/**
 * How long a refusal holds what it refused: as `asked`, or a guess, `first` or
 * twice as long as the last one in a row did (`had`).
 */
export const refusedFor = (
  asked: Micros | undefined,
  had: Micros | undefined,
  first: Micros = COOLDOWN,
): Micros => {
  const named = asked !== undefined && asked > 0 ? asked : undefined;
  if (had === undefined) return named ?? first;
  return named === undefined
    ? Math.min(LONGEST, Math.max(first, 2 * had))
    : Math.max(LEAST_AGAIN, named);
};
// How long a site nobody has asked since its wait was over stays one that a
// first request tries.
const KEEP: Micros = 30 * 24 * HOUR;
/** A limit set for longer than this is a quota: waiting until it resets is all that helps. */
export const RESETS_FROM: Micros = HOUR;
// How many of Start now's may run past what may at once, as many as run past
// the slots (ARCHITECTURE.md, Waits, "Start now jumps the queue").
const STARTED_PAST = 3;
// How long a site's downloads stay the same before one gets more connections.
const CALM = Duration.seconds(10);
// How long a site that refused several connections gets one from each download.
const ONE_EACH = Duration.hours(1);
// How many look-ups a person waits on skip the pause, one after another.
const SKIPS = 3;
// What their downloader keeps between its own requests, of the least pause.
const CLICK_SHARE = 1 / 3;
// Searches for a name at one site on one connection.  What a site bears isn't
// known: YouTube refused a connection after some 500 requests in an evening,
// and each name found costs it two more to download.
const SEARCHES_HOURLY = 100;
// How many pauses after the last start as an account another may go between two
// requests of one that still asks.
const PAUSES_FOR_ONE = 2;
// How long after its latest request a look-up that still runs is waited for to ask
// again, of the least its tool keeps between two: one that goes as that time
// comes would go with its next request.
const ASKS_WITHIN = 1.5;
// A pause that may be over by the time a restarted core asks again, in milliseconds:
// what began it isn't saved for it alone.
const SHORT_PAUSE = 5000;
// How long what began a pause is kept: past the longest one a person may set,
// about a day.
const PACE_KEPT: Micros = 48 * HOUR;
// An extra's own limits: at once, and milliseconds from one to the next, where
// the site's pause isn't shorter still.
const EXTRAS = 3;
const EXTRA_PAUSE = [1000, 3000] as const;

// What a refusal closed.  Once its time is up it stays closed until one request
// gets through for all, which opens it; open, it is kept for as long as the last
// wait was, since a refusal in that time is one more in a row.
interface Closed extends GateKey {
  readonly account?: Account | undefined;
  readonly extras?: true | undefined;
  readonly engine?: string | undefined;
  readonly why: Refused["why"];
  readonly versions?: Versions | undefined;
  readonly since: Micros;
  readonly until: Micros;
  // When it closed, on the stamp clock, which never goes back: a Try now gets
  // past it only if newer.
  readonly stamp: Micros;
  // `changes` when it last closed or opened: a request sent before then was
  // refused as part of what is known already.  Not saved, as no request
  // outlives the core.
  readonly changed: number;
  // How long the last refusal closed it for.
  readonly wait: Micros;
  // When one got through since.
  readonly opened?: Micros | undefined;
  readonly named: boolean;
  readonly resets: boolean;
  // Not saved: after a restart its wait says only what the site did.
  readonly tried?: ReadonlyArray<Tried> | undefined;
  // The last account the site was known to have, from when it closed on.
  readonly siteAccount?: Account | undefined;
  // Not saved: `Refused.next`.
  readonly next?: string | undefined;
  // The place of the one request that tries for all.
  trial?: Place | undefined;
}
interface Start {
  readonly at: Micros;
  readonly drawn: number; // where in its range the pause after it ends, 0 to 1
}
// The last start as an account, and what its look-ups asked since.
interface LastAs {
  at: Micros;
  readonly drawn: number; // as a `Start`'s
  // The latest request as the account, that start's or a look-up's later one,
  // and the look-up that made it.
  asked: Micros;
  by?: Place | undefined;
  // Halfway to that look-up's next one, when another may go (`Pass.asksAgain`).
  between?: Micros | undefined;
}
interface Place extends Start {
  readonly by: string | undefined;
  readonly site: string;
  readonly route: string;
  readonly between: number; // `Pass.between`
  readonly kind: Kind;
  readonly account: Account;
  readonly skips: boolean; // the pause
  past: boolean; // of what may run at once
  sent: number; // `changes` as it went out
  asked: Micros; // its latest request, as its tool tells of them
  // `Pass.several`, a download's alone.
  readonly connections?: { now: number; readonly told: PubSub.PubSub<number> } | undefined;
  // The keys of what was closed still when a Try now let it past.
  readonly pressedPast: ReadonlySet<string>;
}
interface Line extends LineOf {
  readonly key: string;
  // A download that may go past what may run at once, and a look-up that may
  // skip the pause.
  readonly startNow: boolean;
  readonly click: boolean;
  // Those a Try now lets up to what is closed wait apart: one of them tries
  // next, once no other does and the limits let it.  When the last was pressed:
  // what closed since holds them as it does the rest.
  readonly pressed: boolean;
  pressedAt: Micros;
  // Whether some may wait in it since it last woke.
  waiting: boolean;
  // What those in it were last told, when that is more than a moment's pause.
  told?: string | undefined;
  // When they last heard of a full hour, or that it let one go.
  toldAt?: Micros | undefined;
  timer?: { readonly due: Micros; wake?: Fiber.Fiber<void> } | undefined;
}
// A site's requests, on whichever route: those that hold a place, of them
// those not sent yet, and the last start that began a pause, an extra's apart.
interface Paced {
  readonly places: Set<Place>;
  readonly unsent: Set<Place>;
  last?: Start | undefined;
  lastExtra?: Start | undefined;
  // How many may skip the pause as of `last`: each pause that passes with none
  // sent after the first gives one back.
  skips: number;
  // How many were turned away for want of a place or a turn.
  turnedAway: number;
  // How often its connections were shared out.
  shared: number;
  // How often it refused several connections within `ONE_EACH`.
  refusedSeveral: number;
}
// The look-ups of the last hour that one limit counts: an account's, on every
// connection; all of a site's on one; or its searches there.
interface Hour {
  readonly of:
    | { readonly account: Account }
    | { readonly site: string; readonly route: string; readonly searches: boolean };
  // Soonest first, at the times they are saved with.
  starts: ReadonlyArray<Micros>;
  // When some were first found later than now, made while the clock ran ahead,
  // on the monotonic clock, which no correction moves: they count as made
  // then.  Their times stay as they are, since it may be the clock now that is
  // behind, and a rewrite would let the account past its hour once that is
  // set right.
  aheadSince?: Micros | undefined;
}

const hourKey = (of: Hour["of"]) =>
  "account" in of ? JSON.stringify([of.account]) : JSON.stringify([of.site, of.route, of.searches]);
const isLimited = (kind: Kind) => kind !== "play" && kind !== "page";
const looksUp = (kind: Kind) => kind === "look_up" || kind === "search";
const middle = ([min, max]: Limits["pause"]) => (min + max) / 2;
const ownKey = (site: string, account: Account | undefined) =>
  JSON.stringify([site, account ?? null]);
/** The range `usual` moved to be about `ms`. */
const about = (usual: Limits["pause"], ms: number): Limits["pause"] => {
  const was = middle(usual);
  return was === 0 ? [ms / 2, ms * 1.5] : [(usual[0] * ms) / was, (usual[1] * ms) / was];
};

/** All three numbers. */
export type AllLimits = { readonly [K in keyof OwnLimits]-?: number };
export const limitNames = ["atOnce", "pause", "hour"] as const;
/** Whether any of `then` asks more of a site than `now` does. */
export const asksMore = (then: AllLimits, now: AllLimits) =>
  limitNames.some((k) => asksMoreOf(k, then[k], now[k]));
/** A person's numbers once `to` changed them. */
const changedBy = (had: OwnLimits | undefined, to: LimitsPatch | null): OwnLimits => {
  const of = (k: keyof OwnLimits) =>
    to === null || to[k] === null ? undefined : (to[k] ?? had?.[k]);
  return { atOnce: of("atOnce"), pause: of("pause"), hour: of("hour") };
};

// How many answers a site's history keeps, for how long, and how many more are
// written before those past it go.
const ANSWERS = { most: 1000, days: 30, slack: 100 };

// None where a drive damaged them.
const versionsIn = (kept: string | null): Versions | undefined => {
  try {
    return kept === null ? undefined : (JSON.parse(kept) as Versions);
  } catch {
    return undefined;
  }
};
const closedKey = (c: GateKey & Pick<Refused, "account" | "extras" | "engine">) =>
  JSON.stringify([c.site, c.route, c.account ?? null, c.extras === true, c.engine ?? null]);
const covers = (c: Closed, at: Omit<LineOf, "key">) =>
  c.site === at.site &&
  c.route === at.route &&
  (c.account === undefined || c.account === at.as) &&
  (c.extras !== true || at.kind === "extra") &&
  (c.engine === undefined || (looksUp(at.kind) && at.engine === c.engine)) &&
  (c.why !== "bot_check" || isLimited(at.kind));
// Whether it holds anyone at `at`, or one tries it for all.
const isClosed = (c: Closed, at: Micros) =>
  c.opened === undefined && (c.trial !== undefined || c.until > at);
/**
 * A wait begun while the clock ran ahead, as a wrong RTC or a restored
 * snapshot sets it, begins at `at` instead, for as long as it was to last
 * (ARCHITECTURE.md, Waits, "A held step is offered again").
 */
export const rebased = <S extends { readonly since: Micros; readonly until: Micros }>(
  s: S,
  at: Micros,
): S => (s.since > at ? { ...s, since: at, until: at + (s.until - s.since) } : s);

/**
 * `stamped`: now, on the stamp clock.
 * `noted`: a write that logs what the database refuses, and never fails.
 * `onKey`: wakes the steps waiting on a key.
 * `told`: those in a line would now say something else, other than a pause
 * that comes and goes.
 * `goOn`: each who waits at a site as an account may go out as another now:
 * `signedOut`, with an account; or as an account a bot check sent them on to,
 * signed out again.
 * `changed`: something a site's `view` says did.
 * `log`: a site closed or opened, for the log a person reads.
 */
export const makeSiteGates = Effect.fn(function* (deps: {
  readonly sql: SqlClient.SqlClient;
  readonly stamped: Effect.Effect<Micros>;
  readonly noted: (write: Effect.Effect<unknown, unknown>) => Effect.Effect<void>;
  readonly onKey: (key: string) => Effect.Effect<void>;
  readonly told: (line: string) => Effect.Effect<void>;
  readonly goOn: (at: GateKey, as: Account) => Effect.Effect<void>;
  readonly changed: (site: string) => Effect.Effect<void>;
  readonly log: (change: GateChange) => Effect.Effect<void>;
  /** Arroxy's own numbers for a site, and whether they are for all without a rule. */
  readonly ruleOf: (site: string) => Rule & { readonly shared?: true };
}) {
  const { sql, stamped, noted, onKey, told, goOn, changed, log, ruleOf } = deps;
  const monotonic = Effect.map(Clock.monotonicTimeNanos, (ns) => Number(ns / 1000n));
  const clocks = yield* Clock.Clock;
  const closed = new Map<string, Closed>();
  // How often any of them closed or opened.
  let changes = 0;
  const paced = new Map<string, Paced>();
  // Each account's last start that began its pause.
  const lastAs = new Map<Account, LastAs>();
  const hours = new Map<string, Hour>();
  // A person's own numbers, by `ownKey`, with the stamp of their last change.
  const own = new Map<string, OwnLimits & { readonly stamp: Micros }>();
  // Those for every site without a rule.
  let others: OwnLimits = {};
  // The accounts each site was asked as.
  const accountsAt = new Map<string, Set<Account>>();
  const asksAs = (site: string, account: Account) => {
    const there = accountsAt.get(site);
    if (there === undefined) accountsAt.set(site, new Set([account]));
    else there.add(account);
  };
  const lines = new Map<string, Line>();
  const pacedAt = (site: string) => {
    const had = paced.get(site);
    if (had !== undefined) return had;
    const p: Paced = {
      places: new Set(),
      unsent: new Set(),
      skips: SKIPS,
      turnedAway: 0,
      shared: 0,
      refusedSeveral: 0,
    };
    paced.set(site, p);
    return p;
  };
  // An account found to be another (`sameAccount`): what still runs or waits as
  // it counts as that one.
  const renamed = new Map<Account, Account>();
  const nowOf = (account: Account) => renamed.get(account) ?? account;
  const hourAt = (of: Hour["of"]) => {
    const key = hourKey(of);
    const had = hours.get(key);
    if (had !== undefined) return had;
    const h: Hour = { of, starts: [] };
    hours.set(key, h);
    return h;
  };
  // Every hour a look-up counts in.
  const hoursOf = (l: GateKey & { readonly kind: Kind; readonly as: Account }) => {
    const { site, route } = l;
    return !looksUp(l.kind)
      ? []
      : [
          hourAt({ site, route, searches: false }),
          ...(l.kind === "search" ? [hourAt({ site, route, searches: true })] : []),
          ...(l.as === signedOut ? [] : [hourAt({ account: nowOf(l.as) })]),
        ];
  };
  // The numbers that hold at a site, in all or for one account there: now, or
  // with `mine` as the person's.
  const limitsAt = (
    site: string,
    account?: Account,
    mine: OwnLimits | undefined = own.get(ownKey(site, account)),
  ): Limits => {
    const rule = ruleOf(site);
    const usual = account === undefined ? rule : rule.account;
    const shared = account === undefined && rule.shared === true ? others : undefined;
    const pause = mine?.pause ?? shared?.pause;
    return {
      atOnce: mine?.atOnce ?? shared?.atOnce ?? usual.atOnce,
      pause: pause === undefined ? usual.pause : about(usual.pause, pause),
      hour: mine?.hour ?? shared?.hour ?? usual.hour,
    };
  };
  {
    const at = yield* now;
    yield* sql`DELETE FROM sites_gates
      WHERE CASE WHEN opened IS NULL THEN until <= ${at - KEEP}
        ELSE opened + wait <= ${at} END`.pipe(Effect.orDie);
    yield* sql`DELETE FROM sites_starts WHERE at <= ${at - HOUR}`.pipe(Effect.orDie);
    yield* sql`DELETE FROM sites_paces WHERE at <= ${at - PACE_KEPT}`.pipe(Effect.orDie);
    for (const r of yield* sql<{
      readonly site: string;
      readonly route: string;
      readonly account: string | null;
      readonly extras: number;
      readonly downloader: string | null;
      readonly why: Refused["why"];
      readonly versions: string | null;
      readonly since: number;
      readonly until: number;
      readonly wait: number;
      readonly opened: number | null;
      readonly stamp: number;
      readonly named: number;
      readonly resets: number;
      readonly site_account: string | null;
    }>`SELECT site, route, account, extras, downloader, why, versions, since, until, wait, opened,
        stamp, named, resets, site_account
      FROM sites_gates`.pipe(Effect.orDie)) {
      const c: Closed = {
        site: r.site,
        route: r.route,
        account: r.account ?? undefined,
        extras: r.extras === 1 ? true : undefined,
        engine: r.downloader ?? undefined,
        why: r.why,
        versions: versionsIn(r.versions),
        since: r.since,
        until: r.until,
        wait: r.wait,
        opened: r.opened ?? undefined,
        stamp: r.stamp,
        changed: changes,
        named: r.named === 1,
        resets: r.resets === 1,
        siteAccount: r.site_account ?? undefined,
      };
      closed.set(closedKey(c), c);
    }
    for (const r of yield* sql<{
      readonly site: string;
      readonly route: string | null;
      readonly account: string;
      readonly search: number;
      readonly at: number;
    }>`SELECT site, route, account, search, at FROM sites_starts ORDER BY at`.pipe(Effect.orDie)) {
      const { site, route, account: as } = r;
      const its =
        // An older Arroxy didn't keep which connection it went out on.
        route === null
          ? [hourAt({ account: as })]
          : hoursOf({ site, route, kind: r.search === 1 ? "search" : "look_up", as });
      for (const h of its) h.starts = [...h.starts, r.at];
      if (as !== signedOut) asksAs(site, as);
    }
    for (const r of yield* sql<{
      readonly site: string;
      readonly account: string | null;
      readonly at: number;
      readonly drawn: number;
      readonly skips: number | null;
    }>`SELECT site, account, at, drawn, skips FROM sites_paces`.pipe(Effect.orDie)) {
      // As if made now where the clock ran ahead.
      const last = { at: Math.min(r.at, at), drawn: r.drawn };
      if (r.account !== null) lastAs.set(r.account, { ...last, asked: last.at });
      else {
        const p = pacedAt(r.site);
        p.last = last;
        p.skips = r.skips ?? SKIPS;
      }
    }
    for (const r of yield* sql<{
      readonly site: string;
      readonly account: string | null;
      readonly at_once: number | null;
      readonly pause: number | null;
      readonly hour: number | null;
      readonly stamp: number;
    }>`SELECT site, account, at_once, pause, hour, stamp FROM sites_limits`.pipe(Effect.orDie))
      own.set(ownKey(r.site, r.account ?? undefined), {
        atOnce: r.at_once ?? undefined,
        pause: r.pause ?? undefined,
        hour: r.hour ?? undefined,
        stamp: r.stamp,
      });
  }

  const save = (c: Closed) =>
    noted(sql`INSERT OR REPLACE INTO sites_gates
      (site, route, account, extras, downloader, why, versions, since, until, wait, opened, stamp,
        named, resets, site_account)
      VALUES (${c.site}, ${c.route}, ${c.account ?? null}, ${c.extras === true ? 1 : 0},
        ${c.engine ?? null}, ${c.why},
        ${c.versions === undefined ? null : JSON.stringify(c.versions)}, ${c.since}, ${c.until}, ${c.wait}, ${c.opened ?? null}, ${c.stamp}, ${c.named ? 1 : 0},
        ${c.resets ? 1 : 0}, ${c.siteAccount ?? null})`);
  const unsave = (c: Closed) =>
    noted(sql`DELETE FROM sites_gates WHERE site = ${c.site} AND route = ${c.route}
      AND account IS ${c.account ?? null} AND extras = ${c.extras === true ? 1 : 0}
      AND downloader IS ${c.engine ?? null}`);

  // Saves what began the pause of `site`, or of `account` there, as it stands now.
  const keepPace = (site: string, account?: Account) =>
    Effect.suspend(() => {
      const p = pacedAt(site);
      const own = account === undefined ? undefined : lastAs.get(account);
      // What asks as an account ends with the core: its latest request alone counts then.
      const last = account === undefined ? p.last : own && { ...own, at: own.asked };
      return last === undefined
        ? sql`DELETE FROM sites_paces WHERE site = ${site} AND account IS ${account ?? null}`
        : sql`INSERT OR REPLACE INTO sites_paces (site, account, at, drawn, skips)
            VALUES (${site}, ${account ?? null}, ${last.at}, ${last.drawn},
              ${account === undefined ? p.skips : null})`;
    });

  // Forgets what has been open by `at` for as long as its last wait, and has
  // what closed or opened later than that, while the clock ran ahead, do so now:
  // the ones to save again.
  const settledBy = (at: Micros): ReadonlyArray<Closed> => {
    const moved: Array<Closed> = [];
    for (const [key, c] of closed) {
      const began = rebased(c, at);
      const r = began.opened !== undefined && began.opened > at ? { ...began, opened: at } : began;
      if (r !== c) {
        closed.set(key, r);
        moved.push(r);
      }
      if (r.opened !== undefined && r.opened + r.wait <= at) closed.delete(key);
    }
    return moved;
  };
  const closedStanding = (c: Closed): Extract<Standing, { _tag: "closed" | "trying" }> => {
    const { why, since, until, named, resets, tried } = c;
    return c.trial === undefined
      ? { _tag: "closed", why, since, until, named, resets, tried }
      : { _tag: "trying", since };
  };
  // Signed in only on the person's yes to it: their account is theirs to risk.
  const passes = (c: Closed, ask: Pick<Ask, "as" | "tryAt" | "accountOk">) =>
    (ask.as === signedOut) !== (ask.accountOk === true) &&
    !c.resets &&
    ask.tryAt !== undefined &&
    ask.tryAt > c.stamp;
  // Whether the answer to a request of `kind` is one of what closed `c`.  Its
  // files' own servers say nothing of a site.
  const answersFor = (c: Closed, kind: Kind) =>
    c.extras === true
      ? kind === "extra"
      : c.engine !== undefined
        ? looksUp(kind)
        : asksSite(c.site, kind);
  // Whether `c` holds `ask` at `at`.  Its time up, or by a Try now, one request
  // at a time tries it for all, and those it can't be told by go on.
  const holdsBack = (
    c: Closed,
    l: GateKey & Pick<Ask, "kind" | "as" | "tryAt" | "accountOk">,
    at: Micros,
  ): boolean =>
    c.opened === undefined &&
    covers(c, l) &&
    ((c.until > at && !passes(c, l)) || (c.trial !== undefined && answersFor(c, l.kind)));
  // What closed state holds `ask`, or those it gets past.  `mine`: a place whose
  // tries don't hold it.
  const past = (key: GateKey, ask: Ask, at: Micros, mine?: Place): Closed | Array<Closed> => {
    const l = { ...key, ...ask, as: nowOf(ask.as) };
    const its = [...closed.values()].filter(
      (c) => c.opened === undefined && covers(c, l) && (c.trial === undefined || c.trial !== mine),
    );
    return its.find((c) => holdsBack(c, l, at)) ?? its;
  };

  // The starts `a` counts within the hour before `chosenAt`, soonest first, with
  // whether to forget those later than `at` for good: they count as made when
  // they were first found so.
  // `asked`: a request asks now, which alone notes and forgets them.
  const hourOf = (a: Hour, at: Micros, mono: Micros, chosenAt: Micros, asked: boolean) => {
    const kept = a.starts.filter((s) => s > chosenAt - HOUR);
    const made = kept.filter((s) => s <= at);
    if (made.length === kept.length) {
      if (asked) a.aheadSince = undefined;
      return { starts: made, forget: false };
    }
    const aheadSince = Math.min(a.aheadSince ?? mono, mono);
    if (asked) a.aheadSince = aheadSince;
    const since = mono - aheadSince;
    if (since >= HOUR) {
      if (asked) a.starts = a.starts.filter((s) => s <= at);
      return { starts: made, forget: asked };
    }
    const found = kept.slice(made.length).map(() => at - since);
    return { starts: [...made, ...found].toSorted((x, y) => x - y), forget: false };
  };
  // When the next may start after `starts`, whose latest turn holds, by the
  // pause of now.  A start the clock has since gone back past counts as made now.
  const nextAfter = (
    starts: Iterable<Start | undefined>,
    at: Micros,
    [min, max]: readonly [min: number, max: number],
  ) => {
    let next = 0;
    for (const s of starts)
      // Times are whole microseconds (migrations/first.ts).
      if (s !== undefined)
        next = Math.max(next, Math.ceil(Math.min(s.at, at) + (min + (max - min) * s.drawn) * 1000));
    return next;
  };
  const lastOf = (starts: Iterable<Start | undefined>, at: Micros) => {
    let last = 0;
    for (const s of starts) if (s !== undefined) last = Math.max(last, Math.min(s.at, at));
    return last;
  };
  // A start later than now is made now, for good: a clock set back once
  // lengthens the wait no more as it goes on.
  const notAhead = (s: Start | undefined, at: Micros) =>
    s !== undefined && s.at > at ? { ...s, at } : s;

  // Whether a start of `kind` begins the pause and waits it out.
  const paces = (site: string, kind: Kind) =>
    looksUp(kind) || (kind === "download" && ruleOf(site).filesApart !== true);
  // How many downloads run under what may at once, in all or as `account`.
  const under = (p: Paced, account?: Account) =>
    [...p.places].filter(
      (x) =>
        x.kind === "download" &&
        !x.past &&
        (account === undefined || nowOf(x.account) === nowOf(account)),
    ).length;
  // Gives each download that went out its part of the site's connections: more
  // only where `more`.  In one go, or another's share-out could come between and
  // leave parts of both.  Says whether one has less than its part.
  const shareNow = (site: string, p: Paced, more: boolean) => {
    const most = p.refusedSeveral > 0 ? 1 : ruleOf(site).connections;
    const all = [...p.places].flatMap((x) => (p.unsent.has(x) ? [] : (x.connections ?? [])));
    let less = false;
    for (const [i, c] of all.entries()) {
      const part = Math.max(1, Math.floor((most + all.length - 1 - i) / all.length));
      if (part > c.now && !more) less = true;
      else if (part !== c.now) {
        c.now = part;
        PubSub.publishUnsafe(c.told, part);
      }
    }
    return less;
  };
  const shareOut = (site: string): Effect.Effect<void> =>
    Effect.suspend(() => {
      const p = pacedAt(site);
      const turn = ++p.shared;
      return shareNow(site, p, false)
        ? Effect.asVoid(
            Effect.forkDetach(
              Effect.andThen(
                Effect.sleep(CALM),
                Effect.sync(() => void (p.shared === turn && shareNow(site, p, true))),
              ),
            ),
          )
        : Effect.void;
    });
  const extrasNow = (p: Paced) => [...p.places].filter((x) => x.kind === "extra").length;
  // Whether one more of Start now's goes past what may run at once.
  const goesPast = (p: Paced, may: boolean) =>
    may && [...p.places].filter((x) => x.past).length < STARTED_PAST;
  // How many more may skip the pause, but for those not sent yet.  As an
  // account they come back at its pause, where that is the longer: at the
  // site's, a long paste would ask as the account several times too fast.
  const skipsAt = (site: string, as: Account, p: Paced, at: Micros) => {
    if (p.last === undefined) return SKIPS;
    const own = as === signedOut ? 0 : middle(limitsAt(site, nowOf(as)).pause);
    const pause = Math.max(1, Math.max(middle(limitsAt(site).pause), own) * 1000);
    const passed = Math.floor((at - Math.min(p.last.at, at)) / pause);
    return Math.min(SKIPS, p.skips + Math.max(0, passed - 1));
  };
  const skipsNow = (l: Pick<Line, "site" | "as" | "click">, p: Paced, at: Micros) =>
    l.click && skipsAt(l.site, l.as, p, at) > [...p.unsent].filter((x) => x.skips).length;
  // The pause an extra keeps to.
  const extraPause = (site: string): readonly [number, number] => {
    const [min, max] = limitsAt(site).pause;
    return [Math.min(min, EXTRA_PAUSE[0]), Math.min(max, EXTRA_PAUSE[1])];
  };
  // Whether the site itself answers a request of `kind`, which so begins an
  // account's pause and waits it out: an extra's too where the site serves the
  // files, since a downloader may read the whole page again for it.
  const asksSite = (site: string, kind: Kind) =>
    paces(site, kind) || kind === "page" || (kind === "extra" && ruleOf(site).filesApart !== true);
  // The last start as `as`, as if made now where the clock has gone back past it.
  const lastOwnAt = (as: Account, at: Micros) => {
    const last = lastAs.get(as);
    if (last !== undefined && Math.max(last.at, last.asked) > at) {
      last.at = last.asked = at;
      last.between = undefined;
    }
    return last;
  };
  const accountPause = (
    p: Paced,
    site: string,
    as: Account,
    mine: Limits,
    at: Micros,
    chosenAt: Micros,
  ): Standing | undefined => {
    const last = lastOwnAt(as, at);
    const soon = [...p.unsent].filter((x) => asksSite(site, x.kind) && nowOf(x.account) === as);
    const asked = last && { at: last.asked, drawn: last.drawn };
    const starts = [asked, ...soon];
    const after = nextAfter(starts, at, mine.pause);
    const asker = last?.by;
    let until = after;
    if (last !== undefined && asker !== undefined && pacedAt(asker.site).places.has(asker)) {
      // What its tool was told to keep, or less where the limits are lower since.
      const least = Math.min(asker.between, Math.max(limitsAt(site).pause[0], mine.pause[0]));
      until = Math.max(after, last.asked + Math.ceil(least * ASKS_WITHIN * 1000));
      if (last.between !== undefined)
        until = Math.max(Math.min(last.between, until), nextAfter(soon, at, mine.pause));
    }
    const since = lastOf(starts, at);
    return until > chosenAt ? { _tag: "pause", since, until } : undefined;
  };
  // What of the site's limits holds one in `l`, by the turns that had come up
  // at `chosenAt`: the site's own, then the account's.  `forget`: the hours
  // whose starts later than `at` count no more.
  const limitOf = (
    l: Pick<Line, "site" | "route" | "kind" | "as" | "startNow" | "click">,
    at: Micros,
    mono: Micros,
    chosenAt: Micros,
    asked = false,
  ): { readonly held?: Standing; readonly forget: ReadonlyArray<Hour> } => {
    const { site, route, kind } = l;
    if (!isLimited(kind)) return { forget: [] };
    const p = pacedAt(site);
    const as = l.as === signedOut ? undefined : nowOf(l.as);
    const total = limitsAt(site);
    const mine = as === undefined ? undefined : limitsAt(site, as);
    const full = () =>
      ({ _tag: "full", since: Math.max(...[...p.places].map((x) => x.at)) }) as const;
    if (kind === "extra") {
      if (extrasNow(p) >= EXTRAS) return { held: full(), forget: [] };
      p.lastExtra = notAhead(p.lastExtra, at);
      const starts = [p.lastExtra, ...[...p.unsent].filter((x) => x.kind === "extra")];
      const until = nextAfter(starts, at, extraPause(site));
      if (until > chosenAt)
        return { held: { _tag: "pause", since: lastOf(starts, at), until }, forget: [] };
      const held =
        as === undefined || !asksSite(site, kind)
          ? undefined
          : accountPause(p, site, as, mine!, at, chosenAt);
      return { ...(held === undefined ? {} : { held }), forget: [] };
    }
    if (
      kind === "download" &&
      !goesPast(p, l.startNow) &&
      (under(p) >= total.atOnce || (mine !== undefined && under(p, as) >= mine.atOnce))
    )
      return { held: full(), forget: [] };
    const forget: Array<Hour> = [];
    for (const h of hoursOf(l)) {
      const { of } = h;
      const most = "account" in of ? mine!.hour : of.searches ? SEARCHES_HOURLY : total.hour;
      if (most === 0) continue;
      const hour = hourOf(h, at, mono, chosenAt, asked);
      if (hour.forget) forget.push(h);
      const soon = [...p.unsent].filter(
        (x) =>
          looksUp(x.kind) &&
          ("account" in of
            ? nowOf(x.account) === of.account
            : x.route === route && (!of.searches || x.kind === "search")),
      );
      const used = [...hour.starts, ...soon.map((x) => x.at)];
      if (used.length >= most)
        return {
          held: { _tag: "hour", since: used.at(-1)!, until: used[used.length - most]! + HOUR },
          forget,
        };
    }
    if (!paces(site, kind) || skipsNow(l, p, at)) return { forget };
    p.last = notAhead(p.last, at);
    const pausing = [...p.unsent].filter((x) => paces(site, x.kind));
    const starts = [p.last, ...pausing];
    const next = nextAfter(starts, at, total.pause);
    if (next > chosenAt)
      return { held: { _tag: "pause", since: lastOf(starts, at), until: next }, forget };
    const held = as === undefined ? undefined : accountPause(p, site, as, mine!, at, chosenAt);
    return { ...(held === undefined ? {} : { held }), forget };
  };
  const closedTo = (l: Line, at: Micros) => {
    // Only those a Try now lets past wait in a pressed line.
    const press = !l.pressed
      ? {}
      : { tryAt: l.pressedAt, ...(l.as === signedOut ? {} : { accountOk: true as const }) };
    const its = { ...l, as: nowOf(l.as), ...press };
    for (const c of closed.values()) {
      const now_ = rebased(c, at);
      if (holdsBack(now_, its, at)) return now_;
    }
    return undefined;
  };
  const standingOf = (l: Line, at: Micros, mono: Micros): Standing | undefined => {
    const c = closedTo(l, at);
    return c === undefined ? limitOf(l, at, mono, at).held : closedStanding(c);
  };
  const lineOf = (at: GateKey, ask: Omit<Ask, "chosenAt">, pressed = false): Line => {
    const { site, route } = at;
    const { kind } = ask;
    const as = nowOf(ask.as);
    const pressedAt = ask.tryAt ?? 0;
    const startNow = ask.startNow === true && kind === "download";
    const click = ask.click === true && looksUp(kind);
    const engine = looksUp(kind) ? ask.engine : undefined;
    const key = `line:${JSON.stringify([site, route, kind, as, engine ?? null, startNow, click, pressed])}`;
    const had = lines.get(key);
    if (had !== undefined) {
      had.pressedAt = Math.max(had.pressedAt, pressedAt);
      return had;
    }
    const l: Line = {
      key,
      site,
      route,
      kind,
      as,
      engine,
      startNow,
      click,
      pressed,
      pressedAt,
      waiting: false,
    };
    lines.set(key, l);
    return l;
  };

  // Those in `l` hear what holds it, once for each thing it says: never for a
  // pause between two starts, nor that a full site had a place for a moment,
  // which thousands would hear every few seconds.  A full hour lets one go each
  // time its oldest look-up is an hour old, so it is told at most once a minute.
  const tell = (l: Line, s: Standing | undefined, at: Micros): Effect.Effect<void> => {
    const passing = s === undefined || s._tag === "pause";
    if (passing && (l.told === undefined || l.told === "full")) return Effect.void;
    const says = passing ? undefined : s._tag === "full" ? "full" : JSON.stringify(s);
    if (says === l.told) return Effect.void;
    const ofHour = s?._tag === "hour" || (passing && l.toldAt !== undefined);
    // Looked at again then, so what it says last is always told.
    if (ofHour && l.toldAt !== undefined && at >= l.toldAt && at - l.toldAt < MINUTE)
      return wakeAt(l, l.toldAt + MINUTE);
    l.told = says;
    l.toldAt = ofHour ? at : undefined;
    return told(l.key);
  };
  // Wakes `l` at `until`, if its first may go by then: what holds it may have
  // changed meanwhile, which costs no one in it an offer.
  const wakeAt = (l: Line, until: Micros) =>
    // Whole, so no time stays kept with nothing to wake it.
    Effect.uninterruptible(
      Effect.gen(function* () {
        const wait = Math.max(0, Math.ceil(until - (yield* now)));
        const due = (yield* monotonic) + wait;
        const next = l.timer;
        // The two clocks are read a moment apart, so one time never reads as the
        // same twice.
        if (next !== undefined && next.due <= due + 100_000) return;
        const own: { readonly due: Micros; wake?: Fiber.Fiber<void> } = { due };
        l.timer = own;
        if (next?.wake !== undefined) yield* Fiber.interrupt(next.wake);
        own.wake = yield* Effect.forkDetach(
          Effect.andThen(
            Effect.sleep(Duration.micros(BigInt(wait))),
            Effect.suspend(() => {
              if (l.timer !== own) return Effect.void;
              l.timer = undefined;
              return look(l);
            }),
          ),
        );
      }),
    );
  // What holds `l` may have changed: tells those in it, and wakes it now, or
  // once its time comes.  One a full site holds has no time: an end of the
  // site's requests looks again.
  const look = (l: Line): Effect.Effect<void> =>
    Effect.gen(function* () {
      const at = yield* now;
      const s = standingOf(l, at, yield* monotonic);
      yield* tell(l, s, at);
      // The end of a try looks again.
      if (!l.waiting || s?._tag === "trying") return;
      if (s !== undefined && s._tag !== "full") return yield* wakeAt(l, s.until);
      // Its last place may be one not sent yet, which goes unused.
      if (s !== undefined) return void pacedAt(l.site).turnedAway++;
      l.waiting = false;
      yield* onKey(l.key);
    });
  const lookAt = (site: string): Effect.Effect<void> =>
    Effect.gen(function* () {
      yield* Effect.forEach(settledBy(yield* now), save, { discard: true });
      for (const l of [...lines.values()].filter((l) => l.site === site)) yield* look(l);
      yield* changed(site);
      yield* endsNext(site);
    });
  // Those a bot check keeps from going signed out may go on with an account
  // once nothing holds that: so once any of `its` opens, or its time is up and
  // none tries it.
  const mayGoOn = (its: ReadonlyArray<Closed>): Effect.Effect<void> =>
    Effect.gen(function* () {
      const at = yield* now;
      const kept = [...closed.values()].filter(
        (c) => c.account === signedOut && c.why === "bot_check" && isClosed(c, at),
      );
      const ends = its.filter((c) => c.account !== signedOut && !isClosed(c, at));
      for (const c of kept)
        if (ends.some((e) => e.site === c.site && e.route === c.route)) yield* goOn(c, signedOut);
      // And those it sent on to an account may go signed out again.
      for (const c of its)
        if (c.account === signedOut && c.why === "bot_check" && !isClosed(c, at))
          for (const as of new Set([...lines.values()].map((l) => l.as)))
            if (as !== signedOut) yield* goOn(c, as);
    });
  // Looks again once what closes a site next ends: those something else holds
  // on their way there hear of it, though no one waits for the site itself.
  const ends = new Map<string, Fiber.Fiber<void>>();
  const endsNext = (site: string) =>
    Effect.uninterruptible(
      Effect.gen(function* () {
        const at = yield* now;
        const until = Math.min(
          ...[...closed.values()]
            .filter((c) => c.site === site && c.opened === undefined)
            .map((c) => rebased(c, at).until)
            .filter((t) => t > at),
        );
        const before = ends.get(site);
        ends.delete(site);
        if (before !== undefined) yield* Effect.forkDetach(Fiber.interrupt(before));
        if (until === Infinity) return;
        const own: Fiber.Fiber<void> = yield* Effect.forkDetach(
          Effect.andThen(
            Effect.sleep(Duration.micros(BigInt(Math.ceil(until - at)))),
            Effect.suspend(() => {
              if (ends.get(site) !== own) return Effect.void;
              ends.delete(site);
              return Effect.andThen(
                lookAt(site),
                Effect.suspend(() => mayGoOn([...closed.values()].filter((c) => c.site === site))),
              );
            }),
          ),
        );
        ends.set(site, own);
      }),
    );
  yield* Effect.forEach(new Set([...closed.values()].map((c) => c.site)), endsNext, {
    discard: true,
  });
  // One waits in `l`, held by `standing`.
  const waitIn = (l: Line, standing: Standing) =>
    Effect.gen(function* () {
      l.waiting = true;
      yield* tell(l, standing, yield* now);
      if (standing._tag === "full") pacedAt(l.site).turnedAway++;
      // The try may have ended while this one was on its way here.
      else if (standing._tag === "trying") yield* look(l);
      else yield* wakeAt(l, standing.until);
      return { _tag: "wait", line: l.key, standing } satisfies Wait;
    });

  const logs = (change: GateChange["change"], c: Closed) =>
    log({
      change,
      site: c.site,
      why: c.why,
      until: c.until,
      named: c.named,
      who:
        c.extras === true
          ? "extras"
          : c.account === undefined
            ? "all"
            : c.account === signedOut
              ? "signed_out"
              : "account",
      downloader: c.engine,
    });
  const keptFrom = Effect.map(now, (at) => at - ANSWERS.days * 24 * HOUR);
  yield* noted(sql`DELETE FROM sites_answers WHERE at < ${yield* keptFrom}`);
  // How many answers each site was given since those past the most went.
  const unswept = new Map<string, number>();
  const answers = (
    at: GateKey,
    ask: Ask,
    answer: Answer,
    waits?: { readonly until: Micros; readonly named: boolean },
  ) =>
    Effect.gen(function* () {
      const { site, route } = at;
      // A page that asks for another site's videos is looked up there too.
      const kind = ask.kind === "page" && ask.engine !== undefined ? "look_up" : ask.kind;
      const n = unswept.get(site) ?? ANSWERS.slack;
      unswept.set(site, n >= ANSWERS.slack ? 1 : n + 1);
      yield* noted(sql`INSERT INTO sites_answers
        (site, route, account, kind, downloader, at, answer, until, named, task)
        VALUES (${site}, ${route}, ${nowOf(ask.as)}, ${kind}, ${ask.engine ?? null},
          ${yield* now}, ${answer}, ${waits?.until ?? null}, ${waits?.named === true ? 1 : 0},
          ${ask.by ?? null})`);
      if (n >= ANSWERS.slack)
        yield* noted(sql`DELETE FROM sites_answers WHERE site = ${site} AND id <= (
          SELECT id FROM sites_answers WHERE site = ${site}
          ORDER BY id DESC LIMIT 1 OFFSET ${ANSWERS.most})`);
    });

  // Closes what `r` names, or closes it for longer.  Answers the wait of `ask`,
  // whom it refused.  A refusal of the one that tried for all, or of one sent
  // since it opened, is one more in a row; any other, as of one sent before it
  // last closed or opened, is part of what is known: it may lengthen the wait,
  // but never doubles it nor ends a try.
  const close = (at: GateKey, ask: Ask, r: Refused, by: Place): Effect.Effect<Wait> =>
    Effect.gen(function* () {
      const account = r.account === undefined ? undefined : nowOf(r.account);
      const { extras, engine } = r;
      const what = { site: at.site, route: at.route, account, extras, engine };
      const key = closedKey(what);
      const clock = yield* now;
      const stamp = yield* stamped;
      // Whether it is one more in a row goes by when it comes.
      const moved = settledBy(clock);
      const had = closed.get(key);
      const asked = r.after !== undefined && r.after > 0 ? r.after : undefined;
      const isNew =
        had === undefined ||
        (had.trial !== undefined && had.trial === by) ||
        (!isClosed(had, clock) && by.sent >= had.changed);
      // The latest answer says whether it is a block, which never resets.
      const named = asked !== undefined && r.reckoned !== true;
      const resets = r.why !== "blocked" && named && asked > RESETS_FROM;
      // Only what a newer downloader may change: never a cooldown or a block.
      const versions =
        r.why !== "bot_check" && r.why !== "unclear" ? undefined : (r.versions ?? had?.versions);
      const first = firstWait(r.why);
      const closes = (length: Micros, wait: Micros, named: boolean): Closed => ({
        ...what,
        why: r.why,
        versions,
        since: clock,
        until: clock + length,
        wait,
        stamp,
        changed: ++changes,
        named,
        resets,
        tried: r.tried,
        next: r.next,
        siteAccount: r.siteAccount ?? (had?.opened === undefined ? had?.siteAccount : undefined),
      });
      const next = ((): Closed => {
        if (had === undefined || isNew) {
          const length = refusedFor(asked, had?.wait, first);
          return closes(length, length, named && asked === length);
        }
        const length = asked ?? first;
        const wait = Math.max(had.wait, length);
        // It let one in since: closed again, but not as one more in a row.
        if (had.opened !== undefined) return closes(length, wait, named);
        if (clock + length < had.until) return had;
        return {
          ...had,
          why: r.why,
          versions,
          until: clock + length,
          wait,
          named,
          // The limit it named before hasn't reset yet.
          resets: resets || (had.resets && had.until > clock),
        };
      })();
      closed.set(key, next);
      yield* Effect.forEach(moved, save, { discard: true });
      yield* save(next);
      if (next.changed !== had?.changed) yield* logs("closed", next);
      yield* lookAt(at.site);
      if (r.why === "bot_check" && account !== undefined) yield* goOn(at, account);
      // As it is closed, whatever more the asker's own line says.
      const l = lineOf(at, {
        ...ask,
        as: r.account ?? ask.as,
        kind: r.extras === true ? "extra" : ask.kind,
      });
      return yield* waitIn(l, closedStanding(next));
    });
  // The files a site refused in a row without saying why, by who asked with
  // which downloader.  In memory alone: a restart counts anew, and each file
  // keeps its own wait.
  // `from`: when one was last let in or the count last closed them, so what
  // was refused by then is no part of it.
  // `next`: the key of the downloader whose answer one of them was counted without.
  const unclears = new Map<
    string,
    {
      readonly from: Micros;
      readonly items: ReadonlySet<string>;
      readonly next?: string | undefined;
    }
  >();
  const unclearKey = (at: GateKey, as: Account, engine: string | undefined) =>
    JSON.stringify([at.site, at.route, nowOf(as), engine ?? null]);
  // Changes each closed state `which` says, by its key, as it stands once the
  // stamp is there, and tells its site's lines: whole, so none is left unwoken
  // by a try that is over.
  const change = (
    which: (key: string, c: Closed) => boolean,
    to: (c: Closed, at: Micros, stamp: Micros) => Closed,
    says?: GateChange["change"],
  ) =>
    Effect.gen(function* () {
      if (![...closed].some(([key, c]) => which(key, c))) return;
      const at = yield* now;
      const stamp = yield* stamped;
      const next = [...closed].flatMap(([key, c]) => (which(key, c) ? [to(c, at, stamp)] : []));
      for (const c of next) closed.set(closedKey(c), c);
      yield* Effect.forEach(next, save, { discard: true });
      if (says !== undefined) yield* Effect.forEach(next, (c) => logs(says, c), { discard: true });
      yield* Effect.forEach(new Set(next.map((c) => c.site)), lookAt, { discard: true });
      yield* mayGoOn(next);
    }).pipe(Effect.uninterruptible);
  // One may try those closed ones `which` says at once.
  const due = (which: (c: Closed) => boolean) =>
    change(
      (_, c) => c.opened === undefined && c.trial === undefined && which(c),
      (c, at) => ({ ...c, since: Math.min(c.since, at), until: Math.min(c.until, at) }),
    );
  // The Try now that `place` went out on is spent on all it got past: each
  // stays closed as long as it was, past that press.
  const spend = (place: Place, tried: ReadonlyArray<Tried>) =>
    change(
      (key, c) =>
        c.trial === place ||
        (place.pressedPast.has(key) && c.opened === undefined && c.changed <= place.sent),
      (c, _, stamp) => ({ ...c, trial: c.trial === place ? undefined : c.trial, stamp, tried }),
      "still_closed",
    );
  // The site let one in, which opens those `which` says.
  const opens = (which: (c: Closed) => boolean) =>
    change(
      (_, c) => which(c),
      (c, at, stamp) => ({ ...c, trial: undefined, opened: at, stamp, changed: ++changes }),
      "opened",
    );

  // The time a refusal closed its site for, of the wait it answered with.
  const closedBy = (w: Wait | undefined) =>
    w?.standing._tag === "closed" ? w.standing : undefined;
  // One that `c` holds back waits for it.
  const waitsFor = (at: GateKey, ask: Ask, c: Closed) =>
    waitIn(lineOf(at, ask, c.trial !== undefined && passes(c, ask)), closedStanding(c));
  const shutTo = (at: GateKey, ask: Ask, mine?: Place): Effect.Effect<Wait | undefined> =>
    Effect.gen(function* () {
      const clock = yield* now;
      const moved = settledBy(clock);
      const c = past(at, ask, clock, mine);
      yield* Effect.forEach(moved, save, { discard: true });
      return Array.isArray(c) ? undefined : yield* waitsFor(at, ask, c);
    });

  /**
   * Takes a place, or says what to wait for: what closed the site, then the
   * limits.  Decided at once, from memory, so no two requests get one place;
   * a place not sent yet counts as sent.  The place, and any try with it, is
   * given back when the scope closes, all of it if nothing was sent.
   */
  const enter = (at: GateKey, ask: Ask): Effect.Effect<Pass | Wait, never, Scope.Scope> =>
    // Whole, so no place is taken with nothing to give it back.
    Effect.uninterruptible(
      Effect.gen(function* () {
        const { site } = at;
        const signedIn = ask.as !== signedOut;
        const drawn = yield* Random.next;
        const connections =
          ask.kind === "download"
            ? {
                now: ruleOf(site).connections,
                told: yield* PubSub.unbounded<number>({ replay: 1 }),
              }
            : undefined;
        const clock = yield* now;
        const mono = yield* monotonic;
        const chosenAt = Math.min(clock, ask.chosenAt ?? clock);
        const p = pacedAt(site);
        const line = lineOf(at, ask);
        const moved = settledBy(clock);
        const shut = past(at, ask, clock);
        const got = Array.isArray(shut) ? shut : [];
        const waitedOn = ask.kind === "play" || line.click;
        const place: Place = {
          by: ask.by,
          site,
          between:
            Math.max(
              limitsAt(site).pause[0],
              signedIn ? limitsAt(site, nowOf(ask.as)).pause[0] : 0,
            ) * (waitedOn ? CLICK_SHARE : 1),
          at: clock,
          drawn,
          route: at.route,
          kind: ask.kind,
          account: ask.as,
          skips: skipsNow(line, p, clock),
          past: goesPast(p, line.startNow),
          sent: changes,
          asked: clock,
          connections,
          pressedPast: new Set(got.filter((c) => c.until > clock).map(closedKey)),
        };
        const limited = Array.isArray(shut)
          ? limitOf(line, clock, mono, chosenAt, true)
          : { forget: [] };
        const goes = Array.isArray(shut) && limited.held === undefined;
        const takesTries = (its: ReadonlyArray<Closed>) => {
          const mine = its.filter((c) => c.trial === undefined && answersFor(c, ask.kind));
          for (const c of mine) c.trial = place;
          return mine.length > 0;
        };
        const tries = goes && takesTries(got);
        if (goes) {
          if (isLimited(ask.kind)) {
            p.places.add(place);
            p.unsent.add(place);
          }
        } else if (limited.held !== undefined) p.turnedAway++;
        // Decided, so from here on others may ask.
        const turnedAway = p.turnedAway;
        yield* Effect.forEach(moved, save, { discard: true });
        for (const { of } of limited.forget)
          yield* noted(
            "account" in of
              ? sql`DELETE FROM sites_starts WHERE account = ${of.account} AND at > ${clock}`
              : sql`DELETE FROM sites_starts WHERE site = ${of.site} AND route = ${of.route}
                  AND at > ${clock} AND search >= ${of.searches ? 1 : 0}`,
          );
        if (!Array.isArray(shut)) return yield* waitsFor(at, ask, shut);
        if (limited.held !== undefined)
          return yield* waitIn(
            place.pressedPast.size === 0 ? line : lineOf(at, ask, true),
            limited.held,
          );
        // Puts back what its start changed, for a request that never went out.
        let unsend: Effect.Effect<void> | undefined;
        const over = Effect.suspend(() => {
          if (!p.places.delete(place)) return Effect.void;
          const unsent = p.unsent.delete(place);
          // One that never went out frees only what another was turned away for:
          // else the first of those a full resource holds would take a place and
          // give it back without end.
          return Effect.andThen(
            connections === undefined || unsent ? Effect.void : shareOut(site),
            unsent && p.turnedAway === turnedAway ? Effect.void : lookAt(site),
          );
        });
        const freeTries = Effect.suspend(() => {
          const mine = [...closed.values()].filter((c) => c.trial === place);
          if (mine.length === 0) return Effect.void;
          for (const c of mine) c.trial = undefined;
          return Effect.andThen(lookAt(site), mayGoOn(mine));
        });
        const scope = yield* Effect.scope;
        yield* Scope.addFinalizer(scope, Effect.andThen(over, freeTries));
        // Its Try now is spent, as on one that got no answer.
        const lapses = change(
          (_, c) => c.trial === place,
          (c, _, stamp) => ({ ...c, trial: undefined, stamp }),
        );
        const trying = Effect.andThen(
          lookAt(site),
          Effect.forkIn(
            Effect.andThen(Effect.sleep(Duration.micros(BigInt(LEASE))), lapses),
            scope,
          ),
        );
        if (tries) yield* trying;
        const sending = Effect.gen(function* () {
          if (isLimited(ask.kind)) yield* counts;
          // Read once and at once, so nothing closes between the look and the
          // start; its time may have come since, which makes this one the try.
          const clock = yield* now;
          const moved = settledBy(clock);
          const got = past(at, ask, clock, place);
          place.sent = changes;
          if (!Array.isArray(got)) {
            yield* Effect.forEach(moved, save, { discard: true });
            yield* unsend ?? Effect.void;
            return yield* waitsFor(at, ask, got);
          }
          const isTry = takesTries(got);
          yield* Effect.forEach(moved, save, { discard: true });
          if (isTry) yield* trying;
          if (connections !== undefined) yield* shareOut(site);
          return undefined;
        });
        const counts = Effect.gen(function* () {
          const as = nowOf(ask.as);
          const startedAt = yield* now;
          const search = ask.kind === "search" ? 1 : 0;
          const counted = hoursOf({ ...at, kind: ask.kind, as });
          if (counted.length > 0) {
            yield* sql`DELETE FROM sites_starts WHERE at <= ${startedAt - HOUR}`;
            yield* sql`INSERT INTO sites_starts (site, route, account, search, at)
              VALUES (${site}, ${at.route}, ${as}, ${search}, ${startedAt})`;
          }
          if (signedIn) asksAs(site, as);
          const start: Start = { at: startedAt, drawn };
          // The pauses it begins, by whose each is.  They are saved for a look-up, a
          // row of which is written anyway, and where one outlasts a restart: then
          // both, since the site's says how many may skip the account's too.
          const begins = [
            ...(paces(site, ask.kind) ? [undefined] : []),
            ...(signedIn && asksSite(site, ask.kind) ? [as] : []),
          ];
          const saves =
            counted.length > 0 || begins.some((of) => limitsAt(site, of).pause[0] > SHORT_PAUSE);
          const { last, lastExtra, skips } = p;
          const lastOwn = lastAs.get(as);
          p.unsent.delete(place);
          if (ask.kind === "extra") p.lastExtra = start;
          if (paces(site, ask.kind)) {
            p.skips = Math.max(0, skipsAt(site, as, p, startedAt) - (place.skips ? 1 : 0));
            p.last = start;
          }
          place.asked = startedAt;
          const own: LastAs = {
            ...start,
            asked: startedAt,
            by: looksUp(ask.kind) ? place : undefined,
          };
          if (signedIn && asksSite(site, ask.kind)) lastAs.set(as, own);
          for (const h of counted)
            // A clock set back may have made some of them later than this one.
            h.starts = [...h.starts.filter((x) => x > startedAt - HOUR), startedAt].toSorted(
              (x, y) => x - y,
            );
          unsend = Effect.gen(function* () {
            unsend = undefined;
            if (p.last === start) [p.last, p.skips] = [last, skips];
            if (p.lastExtra === start) p.lastExtra = lastExtra;
            const asNow = nowOf(as);
            if (lastAs.get(asNow) === own) {
              if (lastOwn === undefined) lastAs.delete(asNow);
              else {
                lastAs.set(asNow, lastOwn);
                // What another asked meanwhile counts still.
                if (own.by !== undefined && own.by !== place)
                  Object.assign(lastOwn, { ...own, at: lastOwn.at });
              }
            }
            // Saved or not: a longer pause set meanwhile may have saved it (`limitsMoved`).
            for (const of of begins)
              yield* noted(keepPace(site, of === undefined ? undefined : asNow));
            if (counted.length === 0) return;
            for (const h of hoursOf({ ...at, kind: ask.kind, as })) {
              const i = h.starts.lastIndexOf(startedAt);
              h.starts = h.starts.filter((_, k) => k !== i);
            }
            yield* noted(sql`DELETE FROM sites_starts WHERE rowid IN (
              SELECT rowid FROM sites_starts WHERE site = ${site} AND route = ${at.route}
                AND account = ${asNow} AND search = ${search} AND at = ${startedAt} LIMIT 1)`);
          });
          if (saves)
            yield* Effect.onError(
              Effect.forEach(begins, (of) => keepPace(site, of), { discard: true }),
              () => unsend ?? Effect.void,
            );
          yield* changed(site);
        });
        // Each answer once: one is told as its first bytes come and as it ends.
        let last: Answer | undefined;
        const history = (
          answer: Answer,
          waits?: { readonly until: Micros; readonly named: boolean },
        ) =>
          Effect.suspend(() => {
            if (answer === last) return Effect.void;
            last = answer;
            return answers(at, ask, answer, waits);
          });
        const answered = (a: SiteAnswer) =>
          Effect.gen(function* () {
            switch (a._tag) {
              case "not_asked":
                last = "error"; // nothing to tell of it
                return yield* unsend ?? Effect.void;
              case "unanswered":
                yield* last === undefined ? history("error") : Effect.void;
                return yield* spend(place, a.tried);
              case "served":
                yield* history("served");
                if (looksUp(ask.kind)) {
                  const key = unclearKey(at, ask.as, ask.engine);
                  const begins = { from: yield* stamped, items: new Set<string>() };
                  for (const [k, { next }] of unclears) if (next === key) unclears.set(k, begins);
                  unclears.set(key, begins);
                  yield* opens((c) => c.next === key && c.opened === undefined);
                }
                return yield* opens((c) => c.trial === place);
            }
          });
        const refused = (r: Refused) =>
          Effect.gen(function* () {
            const wait = yield* close(at, ask, r, place);
            yield* history(r.why, closedBy(wait));
            // One refused as who it went out as was answered by the site, which
            // so takes this connection.  Else nobody could go and try it while
            // that account stays closed.
            if (r.account !== undefined && r.extras !== true && r.why !== "unclear")
              yield* opens(
                (c) => c.trial === place && c.account === undefined && c.extras !== true,
              );
            if (r.tried !== undefined) yield* spend(place, r.tried);
            return wait;
          });
        const unclear: Pass["unclear"] = (
          item,
          versions,
          { siteAccount, tried, at: when, until, next: then },
        ) =>
          Effect.gen(function* () {
            const stamp = yield* stamped;
            const next = then === undefined ? undefined : unclearKey(at, ask.as, then);
            const third = new Map<string, string | undefined>();
            for (const engine of Object.keys(versions)) {
              const key = unclearKey(at, ask.as, engine);
              const had = unclears.get(key) ?? { from: 0, items: new Set<string>() };
              const { from } = had;
              if ((when[engine] ?? stamp) <= from) continue;
              const all = new Set(had.items).add(item);
              const without = next ?? had.next;
              const closes = all.size >= SAME_IN_A_ROW;
              if (closes) third.set(engine, without);
              unclears.set(
                key,
                closes ? { from: stamp, items: new Set() } : { from, items: all, next: without },
              );
            }
            // What it tried for all: the whole site's, or that downloader's own.
            const mine =
              third.size === 0
                ? []
                : [...closed.values()].filter(
                    (c) => c.trial === place && (c.engine === undefined || third.has(c.engine)),
                  );
            const others = [...third].filter(
              ([e]) => !mine.some((c) => c.engine === undefined || c.engine === e),
            );
            const closes: ReadonlyArray<Refused> = [
              ...mine.map(({ why, account, extras, engine }) => ({
                why,
                account,
                extras,
                engine,
                versions,
                siteAccount,
                next: engine === undefined ? undefined : third.get(engine),
              })),
              ...others.map(([engine, next]) => ({
                why: "unclear" as const,
                account: ask.as,
                engine,
                versions: { [engine]: versions[engine]! },
                siteAccount,
                next,
              })),
            ];
            const reckoned =
              until === undefined ? {} : { after: until - (yield* now), reckoned: true as const };
            let wait: Wait | undefined;
            for (const c of closes)
              wait = yield* close(at, ask, c.why === "unclear" ? { ...c, ...reckoned } : c, place);
            // What its Try now got past, in each downloader's turn, stays closed
            // past that press: else it would go by it each time its own wait ends.
            const its = { ...at, ...ask, as: nowOf(ask.as) };
            yield* change(
              (_, c) =>
                c.opened === undefined &&
                passes(c, its) &&
                Object.keys(versions).some((engine) => covers(c, { ...its, engine })),
              (c, _, stamp) => ({
                ...c,
                trial: c.trial === place ? undefined : c.trial,
                stamp,
                tried,
              }),
            );
            yield* history("unclear", closedBy(wait));
            return wait;
          });
        let inTurn = ask.startNow !== true;
        const backInLine = (slot: Effect.Effect<boolean>) =>
          Effect.gen(function* () {
            if (inTurn) return true;
            const most = limitsAt(site).atOnce;
            const mine = signedIn ? limitsAt(site, nowOf(ask.as)).atOnce : Infinity;
            if (place.past && (under(p) >= most || under(p, ask.as) >= mine)) {
              const { startNow: _, ...its } = ask;
              return yield* waitIn(lineOf(at, its), { _tag: "full", since: yield* now });
            }
            if (!(yield* slot)) return false;
            inTurn = true;
            place.past = false;
            return true;
          });
        const asksAgain = Effect.gen(function* () {
          const as = nowOf(ask.as);
          const at = yield* now;
          const last = lastOwnAt(as, at);
          if (last === undefined || !p.places.has(place)) return;
          const { pause } = limitsAt(site, as);
          // Some tools keep less at a site than they are told to.
          const gap = Math.min(place.between * 1000, Math.max(0, at - place.asked));
          last.asked = place.asked = at;
          last.by = place;
          // One to come stays, or two lists read at once would move it on for ever.
          if (last.between === undefined || last.between <= at)
            last.between =
              at < nextAfter([last], at, [pause[0] * PAUSES_FOR_ONE, pause[1] * PAUSES_FOR_ONE])
                ? undefined
                : at + Math.ceil(gap / 2);
          if (pause[0] > SHORT_PAUSE) yield* noted(keepPace(site, as));
          // It may be sooner than those in line were told.
          yield* lookAt(site);
        }).pipe(Effect.uninterruptible);
        return {
          _tag: "pass",
          between: place.between,
          connections: ruleOf(site).connections,
          ...(connections === undefined
            ? {}
            : {
                several: {
                  get: Effect.sync(() => connections.now),
                  changes: Stream.fromPubSub(connections.told),
                  refused: Effect.gen(function* () {
                    p.refusedSeveral++;
                    yield* shareOut(site);
                    yield* Effect.forkDetach(
                      Effect.gen(function* () {
                        yield* Effect.sleep(ONE_EACH);
                        p.refusedSeveral--;
                        yield* shareOut(site);
                      }),
                    );
                  }).pipe(Effect.uninterruptible),
                },
              }),
          sending,
          asksAgain: signedIn && looksUp(ask.kind) ? asksAgain : Effect.void,
          pressed: () =>
            [...place.pressedPast].some((key) => {
              const c = closed.get(key);
              return c !== undefined && c.opened === undefined;
            }),
          refused,
          unclear,
          closedFor: (engine) =>
            !Array.isArray(
              past(
                at,
                { ...ask, engine, tryAt: undefined },
                Number(clocks.currentTimeNanosUnsafe() / 1000n),
                place,
              ),
            ),
          closedTo: (as) => shutTo(at, { ...ask, as }, place),
          refusedAt: (other, as, r) =>
            Effect.tap(close(other, as, r, place), (wait) =>
              answers(other, as, r.why, closedBy(wait)),
            ),
          answered,
          fileRefused: (until, named) => history("file_refused", { until, named }),
          ended: (answer) =>
            Effect.suspend(() => (last === undefined ? history(answer) : Effect.void)),
          over,
          backInLine,
        };
      }),
    );
  // A person changed what holds there: those who wait hear it at once, however
  // lately they last heard of a full hour.  A pause that outlasts a restart only
  // now is saved.
  const limitsMoved = (site: string, account?: Account) =>
    Effect.gen(function* () {
      for (const l of lines.values()) if (l.site === site) l.toldAt = undefined;
      if (limitsAt(site, account).pause[0] > SHORT_PAUSE) yield* noted(keepPace(site, account));
      yield* lookAt(site);
    });
  const othersMoved = Effect.suspend(() =>
    Effect.forEach(
      // Every site a client may have read is among those paced.
      [...paced.keys()].filter((s) => ruleOf(s).shared === true),
      (s) => limitsMoved(s),
      { discard: true },
    ),
  );
  // Saves a person's own numbers there, as they stand when it runs.
  const saveLimits = (site: string, as: Account | undefined) =>
    Effect.suspend(() => {
      const mine = own.get(ownKey(site, as));
      return mine === undefined
        ? Effect.void
        : Effect.asVoid(sql`INSERT OR REPLACE INTO sites_limits (site, account, at_once, pause, hour, stamp)
            VALUES (${site}, ${as ?? null}, ${mine.atOnce ?? null}, ${mine.pause ?? null},
              ${mine.hour ?? null}, ${mine.stamp})`);
    });
  // Never cut off halfway.  Where the write fails the change is taken back, unless
  // another has built on it meanwhile.
  const setLimits = (site: string, account: Account | undefined, to: LimitsPatch | null) =>
    Effect.uninterruptible(
      Effect.gen(function* () {
        const as = account === undefined ? undefined : nowOf(account);
        const key = ownKey(site, as);
        const stamp = yield* stamped;
        // Before the write, which may wait: what changes them meanwhile, as
        // `dropRaised` does, goes by these.
        const had = own.get(key);
        const next = { ...changedBy(had, to), stamp };
        own.set(key, next);
        yield* saveLimits(site, as).pipe(
          Effect.onError(() =>
            Effect.sync(() => {
              if (own.get(key) !== next) return;
              if (had === undefined) own.delete(key);
              else own.set(key, had);
            }),
          ),
        );
        yield* limitsMoved(site, as);
      }),
    );

  return {
    enter,
    /**
     * What closed the site to `ask` now, as `enter` would say, if anything.
     * It takes nothing: it only spares work for what can't go.
     */
    closedTo: (at: GateKey, ask: Ask) => shutTo(at, ask),
    /** `from` turned out to be `to`, or may be: what was counted of either holds both. */
    sameAccount: (site: string, from: Account, to: Account): Effect.Effect<void> =>
      Effect.gen(function* () {
        // All in one go, a try under way included, so nobody asks meanwhile.
        const at = Number(clocks.currentTimeNanosUnsafe() / 1000n);
        const gone = [...closed.values()].filter((c) => c.account === from);
        const ends = (c: Closed) => (c.opened === undefined ? c.until : 0);
        const kept = gone.map((c): Closed => {
          closed.delete(closedKey(c));
          const moved = { ...c, account: to };
          const had = closed.get(closedKey(moved));
          const stays = had === undefined || ends(had) < ends(moved) ? moved : had;
          // Both due, whoever tries either tries what they are now.
          const next =
            stays.opened === undefined && stays.until <= at
              ? { ...stays, trial: had?.trial ?? moved.trial }
              : stays;
          closed.set(closedKey(next), next);
          return next;
        });
        const [a, b] = [hourAt({ account: from }), hourAt({ account: to })];
        b.starts = [...a.starts, ...b.starts].toSorted((x, y) => x - y);
        hours.delete(hourKey(a.of));
        const last = lastAs.get(from);
        if (last !== undefined && last.asked > (lastAs.get(to)?.asked ?? 0)) lastAs.set(to, last);
        lastAs.delete(from);
        renamed.set(from, to);
        if (accountsAt.get(site)?.delete(from) === true) asksAs(site, to);
        yield* noted(keepPace(site, from));
        yield* noted(keepPace(site, to));
        yield* noted(sql`UPDATE sites_starts SET account = ${to} WHERE account = ${from}`);
        yield* noted(sql`UPDATE sites_answers SET account = ${to} WHERE account = ${from}`);
        yield* Effect.forEach(gone, unsave, { discard: true });
        yield* Effect.forEach(kept, save, { discard: true });
        yield* lookAt(site);
      }),
    /**
     * Offers again the first of each line at `at` as `as`: whether it may ask
     * as that account changed, and the rest follow as it leaves.
     */
    lookAgain: (at: GateKey, as: Account): Effect.Effect<void> =>
      Effect.forEach(
        [...lines.values()].filter(
          (l) => l.site === at.site && l.route === at.route && l.as === nowOf(as),
        ),
        (l) => onKey(l.key),
        { discard: true },
      ),
    /** Why the site is closed to `ask` now, for each thing that holds it.  Read at once, from memory. */
    closedNow: (at: GateKey, ask: Ask): ReadonlyArray<Refused["why"]> => {
      const clock = Number(clocks.currentTimeNanosUnsafe() / 1000n);
      const l = { ...at, ...ask, as: nowOf(ask.as) };
      return [...closed.values()].flatMap((c) =>
        holdsBack(rebased(c, clock), l, clock) ? [c.why] : [],
      );
    },
    /**
     * `versions` are set up now: what refused an older one of them is due, so
     * one tries it at once.
     */
    newerTools: (versions: Versions): Effect.Effect<void> =>
      due((c) => !c.resets && c.versions !== undefined && updated(c.versions, versions)),
    /**
     * The account `site` has now.  Another than it had, or the first, may
     * answer for look-ups the site refused signed out without saying why, which
     * that refusal then says nothing of: one tries at once, or as soon as that
     * account may be asked.  One that went and came back is no other.
     */
    accountCame: (site: string, as: Account): Effect.Effect<void> =>
      change(
        (_, c) =>
          c.site === site &&
          c.account === signedOut &&
          c.why === "unclear" &&
          c.siteAccount !== as &&
          c.opened === undefined,
        (c, at) => {
          const held = standingOf(
            lineOf(c, { kind: "look_up", as, engine: c.engine }),
            at,
            Number(clocks.monotonicTimeNanosUnsafe() / 1000n),
          );
          const from =
            held?._tag === "closed" || held?._tag === "hour"
              ? held.until
              : held?._tag === "trying"
                ? c.until
                : at;
          return {
            ...c,
            siteAccount: as,
            since: Math.min(c.since, from),
            until: Math.min(c.until, from),
          };
        },
      ),
    /** What a site answered lately, the newest first: at most `most` from before `before`. */
    history: (
      site: string,
      most: number,
      before: number = Number.MAX_SAFE_INTEGER,
    ): Effect.Effect<ReadonlyArray<Answered>, SqlError.SqlError> =>
      Effect.map(
        Effect.flatMap(
          keptFrom,
          (from) => sql<{
            readonly id: number;
            readonly route: string;
            readonly account: string;
            readonly kind: Kind;
            readonly downloader: string | null;
            readonly at: number;
            readonly answer: Answer;
            readonly until: number | null;
            readonly named: number;
            readonly task: string | null;
          }>`SELECT id, route, account, kind, downloader, at, answer, until, named, task
          FROM sites_answers WHERE site = ${site} AND id < ${before} AND at >= ${from}
          ORDER BY id DESC LIMIT ${most}`,
        ),
        (rows) =>
          rows.map((r) => ({
            ...r,
            site,
            downloader: r.downloader ?? undefined,
            until: r.until ?? undefined,
            named: r.named === 1,
            task: r.task ?? undefined,
          })),
      ),
    /** Its answers stay, as no download's. */
    taskRemoved: (task: string): Effect.Effect<void> =>
      noted(sql`UPDATE sites_answers SET task = NULL WHERE task = ${task}`),
    /** The line `ask` would wait in, for a step something else holds on its way to the site. */
    lineOf: (at: GateKey, ask: Ask): string => lineOf(at, ask).key,
    /** The sites where something is closed or under way. */
    sites: (): ReadonlySet<string> => {
      const at = Number(clocks.currentTimeNanosUnsafe() / 1000n);
      return new Set([
        ...[...closed.values()].filter((c) => isClosed(rebased(c, at), at)).map((c) => c.site),
        ...[...paced].filter(([, p]) => p.places.size > 0).map(([site]) => site),
      ]);
    },
    /** Changes a person's own numbers of a site's total, or of one account there; null: all are Arroxy's again. */
    setLimits,
    /**
     * Drops the numbers of every account, once whose each is can't be told any
     * more: raised for one, they would be the next one's.  A site's own stay.
     */
    forgetAccountLimits: Effect.uninterruptible(
      Effect.gen(function* () {
        yield* sql`DELETE FROM sites_limits WHERE account IS NOT NULL`;
        const sites = new Set<string>();
        for (const key of own.keys()) {
          const [site, account] = JSON.parse(key) as [string, Account | null];
          if (account === null) continue;
          own.delete(key);
          sites.add(site);
        }
        yield* Effect.forEach(sites, (s) => limitsMoved(s), { discard: true });
      }),
    ),
    /**
     * Drops an account's own numbers that ask more of the site than Arroxy's:
     * it may be another person's now, for whom nobody chose them.  Answers what
     * saves those left, as they are when it runs; none where it dropped none.
     */
    dropRaised: (site: string, account: Account): Effect.Effect<unknown, unknown> | undefined => {
      const key = ownKey(site, nowOf(account));
      const mine = own.get(key);
      if (mine === undefined) return undefined;
      const { atOnce, pause, hour } = limitsAt(site, account, {});
      const usual = { atOnce, pause: middle(pause), hour };
      const raised = limitNames.filter((k) => {
        const set = mine[k];
        return set !== undefined && asksMoreOf(k, set, usual[k]);
      });
      if (raised.length === 0) return undefined;
      const to = Object.fromEntries(raised.map((k) => [k, null]));
      // At once, whether or not the database takes it.
      own.set(key, { ...changedBy(mine, to), stamp: mine.stamp });
      const as = nowOf(account);
      return Effect.andThen(saveLimits(site, as), sql.afterCommit(limitsMoved(site, as)));
    },
    /** A person's own numbers there, only those they set. */
    ownLimits: (site: string, account: Account | undefined): OwnLimits => {
      const { atOnce, pause, hour } = own.get(ownKey(site, account)) ?? {};
      return { atOnce, pause, hour };
    },
    /** The numbers that would hold there once a person changed theirs by `to`; by none, those of now. */
    limitsWith: (site: string, account: Account | undefined, to: LimitsPatch | null): AllLimits => {
      const mine = changedBy(own.get(ownKey(site, account)), to);
      const { atOnce, pause, hour } = limitsAt(site, account, mine);
      return { atOnce, pause: Math.round(middle(pause)), hour };
    },
    /** The same for every site without a rule, whose own numbers go before them. */
    setOthers: (to: OwnLimits): Effect.Effect<void> =>
      Effect.andThen(
        Effect.sync(() => void (others = to)),
        othersMoved,
      ),
    /** Every site and account with numbers of a person's, and those. */
    limitsSet: (): ReadonlyArray<{
      readonly site: string;
      readonly account: Account | undefined;
      readonly limits: OwnLimits;
    }> =>
      [...own].flatMap(([key, { atOnce, pause, hour }]) => {
        const limits = { atOnce, pause, hour };
        const [site, account] = JSON.parse(key) as [string, Account | null];
        return Object.values(limits).every((n) => n === undefined)
          ? []
          : [{ site, account: account ?? undefined, limits }];
      }),
    /** The stamp of the last change of a site's numbers by a person; 0 where none was made. */
    limitsChanged: (site: string): Micros =>
      Math.max(
        0,
        ...[...own]
          .filter(([k]) => (JSON.parse(k) as [string])[0] === site)
          .map(([, o]) => o.stamp),
      ),
    /** `current`: the account signed in as there now, if any. */
    view: ({ site, route }: GateKey, current?: Account): GateView => {
      const at = Number(clocks.currentTimeNanosUnsafe() / 1000n);
      const p = pacedAt(site);
      const rule = ruleOf(site);
      const numbers = (account?: Account): Numbers => {
        const now_ = limitsAt(site, account);
        const usual = account === undefined ? rule : rule.account;
        const mine = own.get(ownKey(site, account));
        const most = (which: keyof OwnLimits, holds: number, usually: number) => ({
          most: holds,
          own: usually,
          ...(asksMoreOf(which, holds, usually) ? { over: true as const } : {}),
          ...(mine?.[which] !== undefined
            ? { by: "person" as const }
            : account === undefined && rule.shared === true && others[which] !== undefined
              ? { by: "other_sites" as const }
              : {}),
        });
        const hour = hourAt(
          account === undefined ? { site, route, searches: false } : { account: nowOf(account) },
        );
        return {
          atOnce: {
            used: [...p.places].filter(
              (x) =>
                x.kind === "download" &&
                (account === undefined || nowOf(x.account) === nowOf(account)),
            ).length,
            ...most("atOnce", now_.atOnce, usual.atOnce),
          },
          pause: most("pause", Math.round(middle(now_.pause)), Math.round(middle(usual.pause))),
          hour: {
            used: hour.starts.filter((s) => s > at - HOUR).length,
            ...most("hour", now_.hour, usual.hour),
          },
        };
      };
      const signedIn = current === undefined ? undefined : nowOf(current);
      const shown = new Set([
        ...(signedIn === undefined ? [] : [signedIn]),
        ...(accountsAt.get(site) ?? []),
        ...[...own.keys()]
          .map((k) => JSON.parse(k) as [string, Account | null])
          .flatMap(([s, account]) => (s === site && account !== null ? [account] : [])),
      ]);
      return {
        total: numbers(),
        closed: [...closed.values()].flatMap((had) => {
          const c = rebased(had, at);
          const { route, account, extras, engine, why, since, until, named, trial } = c;
          return c.site !== site || !isClosed(c, at)
            ? []
            : [
                {
                  route,
                  account,
                  extras: extras === true,
                  engine,
                  why,
                  since,
                  until,
                  named,
                  tries: trial?.by,
                },
              ];
        }),
        accounts: [...shown].flatMap((account) => {
          const its = numbers(account);
          const set = own.get(ownKey(site, account));
          return account !== signedIn &&
            its.hour.used === 0 &&
            its.atOnce.used === 0 &&
            (set?.atOnce ?? set?.pause ?? set?.hour) === undefined
            ? []
            : [{ account, ...(account === signedIn ? { current: true as const } : {}), ...its }];
        }),
        lines: [...lines.values()].filter((l) => l.site === site),
      };
    },
    /** Puts one more in a line, by its key, unless its first may go. */
    join: (line: string): Effect.Effect<Wait | undefined> =>
      Effect.gen(function* () {
        const l = lines.get(line)!;
        const s = standingOf(l, yield* now, yield* monotonic);
        return s === undefined ? undefined : yield* waitIn(l, s);
      }),
    /**
     * What holds a line now, by the key a wait named, the same for all in it;
     * undefined where its first may go.  Read at once, from memory.
     */
    standing: (line: string): { readonly of: LineOf; readonly now: Standing | undefined } => {
      const l = lines.get(line)!;
      return {
        of: l,
        now: standingOf(
          l,
          Number(clocks.currentTimeNanosUnsafe() / 1000n),
          Number(clocks.monotonicTimeNanosUnsafe() / 1000n),
        ),
      };
    },
  };
});
export type SiteGates = Effect.Success<ReturnType<typeof makeSiteGates>>;
