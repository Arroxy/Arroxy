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
// It hides the cooldowns and blocks, how long each lasts and which one request
// tries for the rest; the request cap, the spacing, the account's own spacing
// and its hour, and how each is counted; what tells lines apart; what of these
// is saved; and what a clock set back does to them.  It knows no link, no
// download and no order: who goes first is the Dispatcher's, and what an
// answer means is Sites'.

import { Clock, Duration, Effect, Fiber, Random, Scope } from "effect";
import type { SqlClient, SqlError } from "effect/sql";
import type { Tried } from "./sites.ts";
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
 * What a request is to the site's limits.  `play`, a video playing, takes no
 * place in them; an `extra`, subtitles or a picture, may be refused alone.
 */
export type Kind = "look_up" | "download" | "extra" | "play";

export interface Ask {
  /** Who asks, as `GateView` names the one that tries for all. */
  readonly by?: string;
  readonly kind: Kind;
  readonly as: Account;
  /** How much slower than the site's rule it goes, by Gentle downloads. */
  readonly slower: number;
  /** When the queue chose it, if earlier than now: a turn that came up since is another's. */
  readonly chosenAt?: Micros;
  /** Someone waits on its answer, as on a link they just gave, or a finished file on its picture: it may go past the cap. */
  readonly click?: true;
  /** Start now: it goes past the cap. */
  readonly startNow?: true;
  /** When a person last had it try now, on the stamp clock: it gets past what closed before. */
  readonly tryAt?: Micros | undefined;
}

/** What closed the site, for those `account` and `extras` name, or for all there. */
export interface Refused {
  /** `blocked`: it refuses this network, rather than asking to slow down. */
  readonly why: "slow_down" | "blocked";
  readonly account?: Account | undefined;
  /** Extras alone. */
  readonly extras?: true | undefined;
  /** How long it said to wait. */
  readonly after?: Micros | undefined;
  /** The turn of the Try now that met it, which the wait names. */
  readonly tried?: ReadonlyArray<Tried> | undefined;
}
export type SiteAnswer =
  | { readonly _tag: "served" }
  /** An error, or no answer: a Try now is spent on it, and what is closed stays so. */
  | { readonly _tag: "unanswered"; readonly tried: ReadonlyArray<Tried> }
  /** No request went out after all: its start is counted no more. */
  | { readonly _tag: "not_asked" };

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
  /** Closed, while one tries for all. */
  | { readonly _tag: "trying"; readonly since: Micros; readonly until: Micros }
  /** The spacing since the last start, the site's or the account's; or the account's hour. */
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
}
/** What closed a site to all on a connection, or to one account or extras alone there. */
export interface ClosedPart {
  readonly route: string;
  readonly account: Account | undefined;
  readonly extras: boolean;
  readonly why: Refused["why"];
  readonly since: Micros;
  readonly until: Micros;
  readonly named: boolean;
  /** Who tries for all now (`Ask.by`). */
  readonly tries: string | undefined;
}
/** A site's gates, on every connection. */
export interface GateView {
  /** Its requests under way, or about to be. */
  readonly running: number;
  readonly closed: ReadonlyArray<ClosedPart>;
  /** The accounts asked as within the last hour, and how often. */
  readonly accounts: ReadonlyArray<{ readonly account: Account; readonly asked: number }>;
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
   * The request goes out now, which counts it from here on.  An account's
   * start is written first, so a crash counts one too many, never too few:
   * where it can't be, this fails, and nothing may be sent.
   */
  readonly sending: Effect.Effect<void, SqlError.SqlError>;
  /** Whether it tries for all who wait, until its answer is told or its scope closes. */
  readonly tries: () => boolean;
  /**
   * The site refused it, which closes what `r` names: what waits there from
   * now on.  Where it met a Try now (`r.tried`), that is spent on all it tried.
   */
  readonly refused: (r: Refused) => Effect.Effect<Wait>;
  /** What else came of it. */
  readonly answered: (a: SiteAnswer) => Effect.Effect<void>;
  /** It is through with the site, which gives its place back; a try waits on for its answer. */
  readonly over: Effect.Effect<void>;
  /**
   * Counts it within the cap from now on, if there is room and `slot` finds
   * one too.  Else it stays past it: what to wait for where there is no room,
   * false where there is no slot.
   */
  readonly backInLine: (slot: Effect.Effect<boolean>) => Effect.Effect<boolean | Wait>;
}

/** How hard a site may be asked. */
export interface Rule {
  readonly requests: number;
  readonly spacing: readonly [min: number, max: number]; // ms
  readonly connections: number;
}
export interface AccountRule {
  readonly spacing: readonly [min: number, max: number]; // ms
  readonly hourly: number;
}

const HOUR = 60 * 60 * 1_000_000;
// How long a site that asks to slow down, or blocks, without saying how long.
const COOLDOWN = 15 * 60 * 1_000_000;
/** A limit set for longer than this is a quota: waiting until it resets is all that helps. */
export const RESETS_FROM: Micros = HOUR;
// How many requests someone waits on may run past a site's cap before the next
// waits for a place under it, as many as Start now runs past the slots
// (ARCHITECTURE.md, Waits, "Start now jumps the queue").
const WAITED_ON_PAST = 3;

// What a refusal closed, until it ends.
interface Closed extends GateKey {
  readonly account?: Account | undefined;
  readonly extras?: true | undefined;
  readonly why: Refused["why"];
  readonly since: Micros;
  readonly until: Micros;
  // When it closed, on the stamp clock, which never goes back: a Try now gets
  // past it only if newer.
  readonly stamp: Micros;
  readonly named: boolean;
  readonly resets: boolean;
  // Not saved: after a restart its wait says only what the site did.
  readonly tried?: ReadonlyArray<Tried> | undefined;
  // The place of the one request that tries for all.
  trial?: Place | undefined;
}
interface Start {
  readonly at: Micros;
  readonly gap: Micros; // drawn for the next, before `Ask.slower`
}
// How a request goes past the cap.
type Past = "start_now" | "waited_on" | undefined;
interface Place extends Start {
  readonly by: string | undefined;
  readonly account: Account;
  readonly accountGap: Micros; // its account's, drawn as `gap` is
  past: Past;
}
interface Line extends LineOf {
  readonly key: string;
  readonly slower: number;
  // How it may go past the cap, `waited_on` while there is room.
  readonly past: Past;
  // Those a Try now lets up to what is closed wait apart: one of them tries
  // next, once no other does and the limits let it.  When the last was pressed:
  // what closed since holds them as it does the rest.
  readonly pressed: boolean;
  pressedAt: Micros;
  // Whether some may wait in it since it last woke.
  waiting: boolean;
  // What those in it were last told, when that is more than a moment's pause.
  told?: string | undefined;
  timer?: { readonly due: Micros; wake?: Fiber.Fiber<void> } | undefined;
}
// A site's requests, on whichever route: those that hold a place, of them
// those not sent yet, and the last start.
interface Paced {
  readonly places: Set<Place>;
  readonly unsent: Set<Place>;
  last?: Start | undefined;
  // How many were turned away for want of a place or a turn.
  turnedAway: number;
}
// An account's starts, by site.
interface AccountStarts {
  last?: Start | undefined;
  // Those of the last hour, soonest first, at the times they are saved with.
  starts: ReadonlyArray<Micros>;
  // When some were first found later than now, made while the clock ran ahead,
  // on the monotonic clock, which no correction moves: they count as made
  // then.  Their times stay as they are, since it may be the clock now that is
  // behind, and a rewrite would let the account past its hour once that is
  // set right.
  aheadSince?: Micros | undefined;
}

const closedKey = (c: GateKey & Pick<Refused, "account" | "extras">) =>
  JSON.stringify([c.site, c.route, c.account ?? null, c.extras === true]);
const covers = (c: Closed, at: Omit<LineOf, "key">) =>
  c.site === at.site &&
  c.route === at.route &&
  (c.account === undefined || c.account === at.as) &&
  (c.extras !== true || at.kind === "extra");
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
 * `changed`: something a site's `view` says did.
 */
export const makeSiteGates = Effect.fn(function* (deps: {
  readonly sql: SqlClient.SqlClient;
  readonly stamped: Effect.Effect<Micros>;
  readonly noted: (write: Effect.Effect<unknown, unknown>) => Effect.Effect<void>;
  readonly onKey: (key: string) => Effect.Effect<void>;
  readonly told: (line: string) => Effect.Effect<void>;
  readonly changed: (site: string) => Effect.Effect<void>;
  readonly ruleOf: (site: string) => Rule;
  readonly accountRuleOf: (site: string) => AccountRule;
}) {
  const { sql, stamped, noted, onKey, told, changed, ruleOf, accountRuleOf } = deps;
  const monotonic = Effect.map(Clock.monotonicTimeNanos, (ns) => Number(ns / 1000n));
  const clocks = yield* Clock.Clock;
  const closed = new Map<string, Closed>();
  const paced = new Map<string, Paced>();
  const accounts = new Map<Account, AccountStarts>();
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
    const p: Paced = { places: new Set(), unsent: new Set(), turnedAway: 0 };
    paced.set(site, p);
    return p;
  };
  // An account found to be another (`sameAccount`): what still runs or waits as
  // it counts as that one.
  const renamed = new Map<Account, Account>();
  const nowOf = (account: Account) => renamed.get(account) ?? account;
  const accountAt = (as: Account) => {
    const account = nowOf(as);
    const had = accounts.get(account);
    if (had !== undefined) return had;
    const a: AccountStarts = { starts: [] };
    accounts.set(account, a);
    return a;
  };
  {
    const at = yield* now;
    yield* sql`DELETE FROM sites_gates WHERE until <= ${at}`.pipe(Effect.orDie);
    yield* sql`DELETE FROM sites_account_starts WHERE at <= ${at - HOUR}`.pipe(Effect.orDie);
    for (const r of yield* sql<{
      readonly site: string;
      readonly route: string;
      readonly account: string | null;
      readonly extras: number;
      readonly why: Refused["why"];
      readonly since: number;
      readonly until: number;
      readonly stamp: number;
      readonly named: number;
      readonly resets: number;
    }>`SELECT site, route, account, extras, why, since, until, stamp, named, resets
      FROM sites_gates`.pipe(Effect.orDie)) {
      const c: Closed = {
        site: r.site,
        route: r.route,
        account: r.account ?? undefined,
        extras: r.extras === 1 ? true : undefined,
        why: r.why,
        since: r.since,
        until: r.until,
        stamp: r.stamp,
        named: r.named === 1,
        resets: r.resets === 1,
      };
      closed.set(closedKey(c), c);
    }
    for (const r of yield* sql<{
      readonly site: string;
      readonly account: string;
      readonly at: number;
    }>`SELECT site, account, at FROM sites_account_starts ORDER BY at`.pipe(Effect.orDie)) {
      const a = accountAt(r.account);
      a.starts = [...a.starts, r.at];
      asksAs(r.site, r.account);
      a.last = { at: r.at, gap: Math.round(accountRuleOf(r.site).spacing[0] * 1000) };
    }
  }

  const save = (c: Closed) =>
    noted(sql`INSERT OR REPLACE INTO sites_gates
      (site, route, account, extras, why, since, until, stamp, named, resets)
      VALUES (${c.site}, ${c.route}, ${c.account ?? null}, ${c.extras === true ? 1 : 0}, ${c.why},
        ${c.since}, ${c.until}, ${c.stamp}, ${c.named ? 1 : 0}, ${c.resets ? 1 : 0})`);
  const unsave = (c: Closed) =>
    noted(sql`DELETE FROM sites_gates WHERE site = ${c.site} AND route = ${c.route}
      AND account IS ${c.account ?? null} AND extras = ${c.extras === true ? 1 : 0}`);

  // Forgets what ended by `at`, and has what closed later than that, while the
  // clock ran ahead, begin now: the ones to save again.
  const settledBy = (at: Micros): ReadonlyArray<Closed> => {
    const moved: Array<Closed> = [];
    for (const [key, c] of closed) {
      const r = rebased(c, at);
      if (r !== c) {
        closed.set(key, r);
        moved.push(r);
      }
      if (r.until <= at) closed.delete(key);
    }
    return moved;
  };
  const closedStanding = (c: Closed): Extract<Standing, { _tag: "closed" | "trying" }> => {
    const { why, since, until, named, resets, tried } = c;
    return c.trial === undefined
      ? { _tag: "closed", why, since, until, named, resets, tried }
      : { _tag: "trying", since, until };
  };
  // Never signed in: a site that told an account to stop gets no request from
  // it until the time is up.
  const passes = (c: Closed, ask: Pick<Ask, "as" | "tryAt">) =>
    ask.as === signedOut && !c.resets && ask.tryAt !== undefined && ask.tryAt > c.stamp;
  // What closed state holds `ask`, or those it gets past by its Try now, whose
  // trial it would be: one request at a time.
  const past = (at: GateKey, ask: Ask): Closed | Array<Closed> => {
    const tries: Array<Closed> = [];
    for (const c of closed.values()) {
      if (!covers(c, { ...at, ...ask, as: nowOf(ask.as) })) continue;
      if (c.trial !== undefined || !passes(c, ask)) return c;
      tries.push(c);
    }
    return tries;
  };

  // The account's starts within the hour before `chosenAt`, soonest first, with
  // whether to forget those later than `at` for good: they count as made when
  // they were first found so.
  // `asked`: a request asks now, which alone notes and forgets them.
  const hourOf = (a: AccountStarts, at: Micros, mono: Micros, chosenAt: Micros, asked: boolean) => {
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
  // When the next may start after `starts`, whose latest turn holds.  A start
  // the clock has since gone back past counts as made now.
  const nextAfter = (starts: Iterable<Start | undefined>, at: Micros, slower: number) => {
    let next = 0;
    for (const s of starts)
      // Times are whole microseconds (migrations/first.ts).
      if (s !== undefined) next = Math.max(next, Math.ceil(Math.min(s.at, at) + s.gap * slower));
    return next;
  };
  const lastOf = (starts: Iterable<Start | undefined>, at: Micros) => {
    let last = 0;
    for (const s of starts) if (s !== undefined) last = Math.max(last, Math.min(s.at, at));
    return last;
  };
  // A start later than now is made now, for good: a clock set back once
  // lengthens the wait no more as it goes on.
  const notAhead = (of: { last?: Start | undefined }, at: Micros) => {
    if (of.last !== undefined && of.last.at > at) of.last = { ...of.last, at };
  };

  const under = (p: Paced) => [...p.places].filter((x) => x.past === undefined).length;
  const waitedOnPast = (p: Paced) => [...p.places].filter((x) => x.past === "waited_on").length;
  // How one that may go past the cap goes past it now.
  const pastNow = (p: Paced, may: Past): Past =>
    may === "waited_on" && waitedOnPast(p) >= WAITED_ON_PAST ? undefined : may;
  const hourly = (site: string, slower: number) =>
    Math.max(1, Math.floor(accountRuleOf(site).hourly / slower));
  // What of the site's limits holds one in `l`, by the turns that had come up
  // at `chosenAt`, and whether to forget the account's starts later than `at`.
  const limitOf = (
    l: Pick<Line, "site" | "kind" | "as" | "slower" | "past">,
    at: Micros,
    mono: Micros,
    chosenAt: Micros,
    asked = false,
  ): { readonly held?: Standing; readonly forget?: true } => {
    if (l.kind === "play") return {};
    const p = pacedAt(l.site);
    if (pastNow(p, l.past) === undefined && under(p) >= ruleOf(l.site).requests)
      return { held: { _tag: "full", since: Math.max(...[...p.places].map((x) => x.at)) } };
    notAhead(p, at);
    const starts = [p.last, ...p.unsent];
    const next = nextAfter(starts, at, l.slower);
    if (next > chosenAt) return { held: { _tag: "pause", since: lastOf(starts, at), until: next } };
    if (l.as === signedOut) return {};
    const account = accountAt(l.as);
    notAhead(account, at);
    const mine = [...p.unsent].filter((x) => nowOf(x.account) === nowOf(l.as));
    const own = [account.last, ...mine.map((x) => ({ at: x.at, gap: x.accountGap }))];
    const ownNext = nextAfter(own, at, l.slower);
    if (ownNext > chosenAt)
      return { held: { _tag: "pause", since: lastOf(own, at), until: ownNext } };
    const hour = hourOf(account, at, mono, chosenAt, asked);
    const used = [...hour.starts, ...mine.map((x) => x.at)];
    return {
      ...(hour.forget ? { forget: true } : {}),
      ...(used.length < hourly(l.site, l.slower)
        ? {}
        : { held: { _tag: "hour", since: used.at(-1)!, until: used[0]! + HOUR } }),
    };
  };
  const closedTo = (l: Line, at: Micros) => {
    const ask = { as: nowOf(l.as), tryAt: l.pressed ? l.pressedAt : undefined };
    for (const c of closed.values())
      if (covers(c, { ...l, ...ask }) && c.until > at && (c.trial !== undefined || !passes(c, ask)))
        return rebased(c, at);
    return undefined;
  };
  const standingOf = (l: Line, at: Micros, mono: Micros): Standing | undefined => {
    const c = closedTo(l, at);
    return c === undefined ? limitOf(l, at, mono, at).held : closedStanding(c);
  };
  const lineOf = (at: GateKey, ask: Omit<Ask, "chosenAt">, pressed = false): Line => {
    const { site, route } = at;
    const { kind, slower } = ask;
    const as = nowOf(ask.as);
    const pressedAt = ask.tryAt ?? 0;
    const past: Past =
      ask.startNow === true ? "start_now" : ask.click === true ? "waited_on" : undefined;
    const key = `line:${JSON.stringify([site, route, kind, as, slower, past ?? null, pressed])}`;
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
      slower,
      past,
      pressed,
      pressedAt,
      waiting: false,
    };
    lines.set(key, l);
    return l;
  };

  // Those in `l` hear what holds it, once for each thing it says: never for a
  // pause between two starts, nor that a full site had a place for a moment,
  // which thousands would hear every few seconds.
  const tell = (l: Line, s: Standing | undefined) => {
    const passing = s === undefined || s._tag === "pause";
    if (passing && (l.told === undefined || l.told === "full")) return Effect.void;
    const says = passing ? undefined : s._tag === "full" ? "full" : JSON.stringify(s);
    if (says === l.told) return Effect.void;
    l.told = says;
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
      const s = standingOf(l, yield* now, yield* monotonic);
      yield* tell(l, s);
      if (!l.waiting) return;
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
  // Looks again once what closes a site next ends: those something else holds
  // on their way there hear of it, though no one waits for the site itself.
  const ends = new Map<string, Fiber.Fiber<void>>();
  const endsNext = (site: string) =>
    Effect.uninterruptible(
      Effect.gen(function* () {
        const at = yield* now;
        const until = Math.min(
          ...[...closed.values()]
            .filter((c) => c.site === site)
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
              return lookAt(site);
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
      yield* tell(l, standing);
      if (standing._tag === "full") pacedAt(l.site).turnedAway++;
      else yield* wakeAt(l, standing.until);
      return { _tag: "wait", line: l.key, standing } satisfies Wait;
    });

  // Closes what `r` names, or closes it for longer: the trial that met it
  // starts it again from now, at least twice as long, under a new stamp; any
  // other request only extends it.  Answers the wait of `ask`, whom it refused.
  const close = (at: GateKey, ask: Ask, r: Refused, by?: Place): Effect.Effect<Wait> =>
    Effect.gen(function* () {
      const account = r.account === undefined ? undefined : nowOf(r.account);
      const what = { site: at.site, route: at.route, account, extras: r.extras };
      const key = closedKey(what);
      const clock = yield* now;
      const stamp = yield* stamped;
      const had = closed.get(key);
      const length = r.after ?? COOLDOWN;
      const tried = r.tried;
      const named = r.after !== undefined;
      // The latest answer says whether it is a block, which never resets.
      const resets = (before: boolean) => r.why !== "blocked" && (length > RESETS_FROM || before);
      const fails = had !== undefined && had.until > clock && by !== undefined && had.trial === by;
      const again = had === undefined ? 0 : 2 * (had.until - had.since);
      const next: Closed =
        had === undefined || had.until <= clock
          ? {
              ...what,
              why: r.why,
              since: clock,
              until: clock + length,
              stamp,
              named,
              resets: resets(false),
              tried,
            }
          : fails
            ? {
                ...what,
                why: r.why,
                since: clock,
                until: clock + Math.max(length, again),
                stamp,
                named: named && length >= again,
                resets: resets(had.resets),
                tried,
              }
            : {
                ...had,
                why: r.why,
                until: Math.max(had.until, clock + length),
                named: clock + length >= had.until ? named : had.named,
                resets: resets(had.resets),
              };
      closed.set(key, next);
      yield* save(next);
      yield* lookAt(at.site);
      // As it is closed, whatever more the asker's own line says.
      const l = lineOf(at, {
        ...ask,
        as: r.account ?? ask.as,
        kind: r.extras === true ? "extra" : ask.kind,
      });
      return yield* waitIn(l, closedStanding(next));
    });
  // The Try now that `place` went out on is spent on all it still tries: each
  // stays closed as long as it was, past that press.
  const spend = (site: string, place: Place, tried: ReadonlyArray<Tried>) =>
    Effect.gen(function* () {
      const mine = [...closed].filter(([, c]) => c.trial === place);
      for (const [key, c] of mine) {
        const next = { ...c, trial: undefined, stamp: yield* stamped, tried };
        closed.set(key, next);
        yield* save(next);
      }
      if (mine.length > 0) yield* lookAt(site);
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
        const rule = ruleOf(site);
        const accountRule = accountRuleOf(site);
        const drawn = ([min, max]: readonly [number, number]) =>
          Effect.map(Random.nextBetween(min, max), (ms) => Math.round(ms * 1000));
        const gap = yield* drawn(rule.spacing);
        const accountGap = yield* drawn(accountRule.spacing);
        const clock = yield* now;
        const mono = yield* monotonic;
        const chosenAt = Math.min(clock, ask.chosenAt ?? clock);
        const p = pacedAt(site);
        const line = lineOf(at, ask);
        const moved = settledBy(clock);
        const shut = past(at, ask);
        const goesPast = pastNow(p, line.past);
        const place: Place = {
          by: ask.by,
          at: clock,
          gap,
          account: ask.as,
          accountGap,
          past: goesPast,
        };
        const limited = Array.isArray(shut) ? limitOf(line, clock, mono, chosenAt, true) : {};
        const goes = Array.isArray(shut) && limited.held === undefined;
        if (goes) {
          for (const c of shut) c.trial = place;
          if (ask.kind !== "play") {
            p.places.add(place);
            p.unsent.add(place);
          }
        } else if (limited.held !== undefined) p.turnedAway++;
        // Decided, so from here on others may ask.
        yield* Effect.forEach(moved, save, { discard: true });
        if (limited.forget === true)
          yield* noted(
            sql`DELETE FROM sites_account_starts
              WHERE account = ${nowOf(ask.as)} AND at > ${clock}`,
          );
        if (!Array.isArray(shut))
          return yield* waitIn(
            lineOf(at, ask, shut.trial !== undefined && passes(shut, ask)),
            closedStanding(shut),
          );
        if (limited.held !== undefined)
          return yield* waitIn(shut.length === 0 ? line : lineOf(at, ask, true), limited.held);
        const turnedAway = p.turnedAway;
        // What its start took the place of, for a request that never went out.
        let sent:
          | { readonly start: Start; readonly last?: Start; readonly account?: Start }
          | undefined;
        let accountStart: Start | undefined;
        const over = Effect.suspend(() => {
          if (!p.places.delete(place)) return Effect.void;
          const unsent = p.unsent.delete(place);
          // One that never went out frees only what another was turned away for:
          // else the first of those a full resource holds would take a place and
          // give it back without end.
          return unsent && p.turnedAway === turnedAway ? Effect.void : lookAt(site);
        });
        const freeTries = Effect.suspend(() => {
          const mine = [...closed.values()].filter((c) => c.trial === place);
          if (mine.length === 0) return Effect.void;
          for (const c of mine) c.trial = undefined;
          return lookAt(site);
        });
        yield* Scope.addFinalizer(yield* Effect.scope, Effect.andThen(over, freeTries));
        if (shut.length > 0) yield* lookAt(site);
        const sending = Effect.gen(function* () {
          if (ask.kind === "play") return;
          const account = accountAt(ask.as);
          const startedAt = yield* now;
          if (signedIn) {
            yield* sql`DELETE FROM sites_account_starts WHERE at <= ${startedAt - HOUR}`;
            yield* sql`INSERT INTO sites_account_starts (site, account, at)
              VALUES (${site}, ${nowOf(ask.as)}, ${startedAt})`;
            accountStart = { at: startedAt, gap: accountGap };
            asksAs(site, nowOf(ask.as));
          }
          const start = { at: startedAt, gap };
          sent = {
            start,
            ...(p.last === undefined ? {} : { last: p.last }),
            ...(account.last === undefined ? {} : { account: account.last }),
          };
          p.unsent.delete(place);
          p.last = start;
          yield* changed(site);
          if (accountStart === undefined) return;
          account.last = accountStart;
          // A clock set back may have made some of them later than this one.
          account.starts = [
            ...account.starts.filter((s) => s > startedAt - HOUR),
            startedAt,
          ].toSorted((x, y) => x - y);
        });
        const answered = (a: SiteAnswer) =>
          Effect.gen(function* () {
            switch (a._tag) {
              case "not_asked": {
                if (sent === undefined) return;
                if (p.last === sent.start) p.last = sent.last;
                if (accountStart === undefined) return;
                const account = accountAt(ask.as);
                if (account.last === accountStart) account.last = sent.account;
                const { at: startedAt } = accountStart;
                const i = account.starts.lastIndexOf(startedAt);
                account.starts = account.starts.filter((_, j) => j !== i);
                return yield* noted(sql`DELETE FROM sites_account_starts
                  WHERE account = ${nowOf(ask.as)} AND at = ${startedAt}`);
              }
              case "unanswered":
                return yield* spend(site, place, a.tried);
              case "served": {
                const mine = [...closed].filter(([, c]) => c.trial === place);
                for (const [key, c] of mine) {
                  closed.delete(key);
                  yield* unsave(c);
                }
                if (mine.length > 0) yield* lookAt(site);
              }
            }
          });
        const refused = (r: Refused) =>
          Effect.tap(close(at, ask, r, place), () =>
            r.tried === undefined ? Effect.void : spend(site, place, r.tried),
          );
        const backInLine = (slot: Effect.Effect<boolean>) =>
          Effect.gen(function* () {
            if (place.past !== "start_now") return true;
            const { startNow: _, ...inTurn } = ask;
            const l = lineOf(at, inTurn);
            const goesOn = pastNow(p, l.past);
            if (goesOn === undefined && under(p) >= rule.requests)
              return yield* waitIn(l, { _tag: "full", since: yield* now });
            if (!(yield* slot)) return false;
            place.past = goesOn;
            return true;
          });
        return {
          _tag: "pass",
          between: Math.max(rule.spacing[0], signedIn ? accountRule.spacing[0] : 0) * ask.slower,
          connections: rule.connections,
          sending,
          tries: () => [...closed.values()].some((c) => c.trial === place),
          refused,
          answered,
          over,
          backInLine,
        };
      }),
    );

  return {
    enter,
    /**
     * What closed the site to `ask` now, as `enter` would say, if anything.
     * It takes nothing: it only spares work for what can't go.
     */
    closedTo: (at: GateKey, ask: Ask): Effect.Effect<Wait | undefined> =>
      Effect.gen(function* () {
        const moved = settledBy(yield* now);
        const c = past(at, ask);
        yield* Effect.forEach(moved, save, { discard: true });
        if (Array.isArray(c)) return undefined;
        const pressed = c.trial !== undefined && passes(c, ask);
        return yield* waitIn(lineOf(at, ask, pressed), closedStanding(c));
      }),
    /**
     * A refusal met by a request that has no pass there, as when a page's
     * video is another site's: what `ask` waits for there from now on.
     */
    told: (at: GateKey, ask: Ask, r: Refused): Effect.Effect<Wait> => close(at, ask, r),
    /** `from` turned out to be `to`, or may be: what was counted of either holds both. */
    sameAccount: (site: string, from: Account, to: Account): Effect.Effect<void> =>
      Effect.gen(function* () {
        const [a, b] = [accountAt(from), accountAt(to)];
        b.starts = [...a.starts, ...b.starts].toSorted((x, y) => x - y);
        if (a.last !== undefined && a.last.at > (b.last?.at ?? 0)) b.last = a.last;
        accounts.delete(from);
        renamed.set(from, to);
        if (accountsAt.get(site)?.delete(from) === true) asksAs(site, to);
        yield* noted(sql`UPDATE sites_account_starts SET account = ${to} WHERE account = ${from}`);
        const its = [...closed].filter(([, c]) => c.account === from);
        for (const [key, c] of its) {
          closed.delete(key);
          yield* unsave(c);
          const moved = { ...c, account: to, trial: undefined };
          const had = closed.get(closedKey(moved));
          if (had !== undefined && had.until >= moved.until) continue;
          closed.set(closedKey(moved), moved);
          yield* save(moved);
        }
        yield* lookAt(site);
      }),
    /** Offers again the first who waits at `at` as `as`: whether it may ask as that account changed. */
    lookAgain: (at: GateKey, as: Account): Effect.Effect<void> =>
      Effect.forEach(
        [...lines.values()].filter((l) => l.site === at.site && l.as === as),
        (l) => onKey(l.key),
        { discard: true },
      ),
    /** The line `ask` would wait in, for a step something else holds on its way to the site. */
    lineOf: (at: GateKey, ask: Ask): string => lineOf(at, ask).key,
    /** The sites where something is closed or under way. */
    sites: (): ReadonlySet<string> => {
      const at = Number(clocks.currentTimeNanosUnsafe() / 1000n);
      return new Set([
        ...[...closed.values()].filter((c) => rebased(c, at).until > at).map((c) => c.site),
        ...[...paced].filter(([, p]) => p.places.size > 0).map(([site]) => site),
      ]);
    },
    view: (site: string): GateView => {
      const at = Number(clocks.currentTimeNanosUnsafe() / 1000n);
      return {
        running: paced.get(site)?.places.size ?? 0,
        closed: [...closed.values()].flatMap((had) => {
          const c = rebased(had, at);
          const { route, account, extras, why, since, until, named, trial } = c;
          return c.site !== site || until <= at
            ? []
            : [
                {
                  route,
                  account,
                  extras: extras === true,
                  why,
                  since,
                  until,
                  named,
                  tries: trial?.by,
                },
              ];
        }),
        accounts: [...(accountsAt.get(site) ?? [])].flatMap((account) => {
          const asked = accountAt(account).starts.filter((s) => s > at - HOUR).length;
          return asked === 0 ? [] : [{ account, asked }];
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
