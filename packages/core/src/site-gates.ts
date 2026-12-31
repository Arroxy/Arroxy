// Site gates: whether a request may go to a site now, and what a site's
// refusal means for all who wait there (ARCHITECTURE.md, Waits, "Sites paces
// each site's requests" and "Try now is `tryAt`").  Sites asks `enter` for
// each request, which takes a place or says what to wait for, and tells the
// place how the site answered.
//
// It hides the cooldowns and blocks, how long each lasts and which one request
// tries for the rest; the request cap, the spacing, the account's own spacing
// and its hour, and how each is counted; what of these is saved; and what a
// clock set back does to them.  It knows no link, no download and no order:
// who goes first is the Dispatcher's, and what an answer means is Sites'.

import { Clock, Duration, Effect, Fiber, Random, Scope } from "effect";
import type { SqlClient, SqlError } from "effect/sql";
import type { Tried } from "./sites.ts";
import { type Micros, now } from "./time.ts";

/** One site on one connection, by its route's key. */
export interface GateKey {
  readonly site: string;
  readonly route: string;
}
/** Whom a request goes out as: an account, or `signedOut`. */
export type Account = string;
export const signedOut: Account = "anonymous";
/**
 * What a request is to the site's limits.  `play`, a video playing, takes no
 * place in them; an `extra`, a file's subtitles or picture beside it, goes
 * past the request cap, as a person's click does.
 */
export type Kind = "look_up" | "download" | "extra" | "play";

export interface Ask {
  readonly kind: Kind;
  /** What it asks for, as a refusal may narrow to (`Refused.request`). */
  readonly request: string;
  readonly as: Account;
  /** How much slower than the site's rule it goes, by Gentle downloads. */
  readonly slower: number;
  /** When the queue chose it, if earlier than now: a turn that came up since is another's. */
  readonly chosenAt?: Micros;
  /** Someone waits on its answer, as on a link they just gave: it may go past the cap. */
  readonly click?: true;
  /** Start now: it goes past the cap. */
  readonly startNow?: true;
  /** When a person last had it try now, on the stamp clock: it gets past what closed before. */
  readonly tryAt?: Micros | undefined;
}

/** What closed the site, for those `account` and `request` name, or for all there. */
export interface Refused {
  /** `blocked`: it refuses this network, rather than asking to slow down. */
  readonly why: "slow_down" | "blocked";
  readonly account?: Account | undefined;
  readonly request?: string | undefined;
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
      /** A limit that ends when the site said, over an hour off: a try sooner can only fail. */
      readonly resets: boolean;
      /** The Try now that closed it again, by whom it went out as. */
      readonly tried?: ReadonlyArray<Tried> | undefined;
    }
  /** Closed, and a Try now let this one up to it while another tries for all. */
  | { readonly _tag: "trying"; readonly since: Micros; readonly until: Micros }
  /** The spacing since the last start, the site's or the account's; or the account's hour. */
  | { readonly _tag: "pause" | "hour"; readonly since: Micros; readonly until: Micros }
  /** As many run as may at once: until one ends. */
  | { readonly _tag: "full"; readonly since: Micros };
export interface Wait {
  readonly _tag: "wait";
  /** Woken when it may be over. */
  readonly key: string;
  readonly standing: Standing;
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

export const pacingKey = (site: string) => `pacing:${site}`;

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
  readonly request?: string | undefined;
  readonly why: Refused["why"];
  readonly since: Micros;
  readonly until: Micros;
  // When it closed, on the stamp clock, which never goes back: a Try now gets
  // past it only if newer.
  readonly stamp: Micros;
  // Only its span is saved, so after a restart one whose waits doubled past
  // `RESETS_FROM` reads as one that resets too.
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
interface Place extends Start {
  readonly account: Account;
  // How it goes past the cap.
  past?: "start_now" | "waited_on" | undefined;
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

const closedKey = (c: GateKey & Pick<Refused, "account" | "request">) =>
  [
    "cooldown",
    c.site,
    c.route,
    ...(c.account === undefined ? [] : [`as=${c.account}`]),
    ...(c.request === undefined ? [] : [`request=${c.request}`]),
  ].join(":");
const covers = (c: Closed, at: GateKey, ask: Pick<Ask, "as" | "request">) =>
  c.site === at.site &&
  c.route === at.route &&
  (c.account === undefined || c.account === ask.as) &&
  (c.request === undefined || c.request === ask.request);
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
 */
export const makeSiteGates = Effect.fn(function* (deps: {
  readonly sql: SqlClient.SqlClient;
  readonly stamped: Effect.Effect<Micros>;
  readonly noted: (write: Effect.Effect<unknown, unknown>) => Effect.Effect<void>;
  readonly onKey: (key: string) => Effect.Effect<void>;
  readonly ruleOf: (site: string) => Rule;
  readonly accountRuleOf: (site: string) => AccountRule;
}) {
  const { sql, stamped, noted, onKey, ruleOf, accountRuleOf } = deps;
  const monotonic = Effect.map(Clock.monotonicTimeNanos, (ns) => Number(ns / 1000n));
  const closed = new Map<string, Closed>();
  const paced = new Map<string, Paced>();
  const accounts = new Map<string, AccountStarts>();
  const pacedAt = (site: string) => {
    const had = paced.get(site);
    if (had !== undefined) return had;
    const p: Paced = { places: new Set(), unsent: new Set(), turnedAway: 0 };
    paced.set(site, p);
    return p;
  };
  const accountAt = (site: string) => {
    const had = accounts.get(site);
    if (had !== undefined) return had;
    const a: AccountStarts = { starts: [] };
    accounts.set(site, a);
    return a;
  };
  {
    const at = yield* now;
    yield* sql`DELETE FROM sites_cooldowns WHERE until <= ${at} AND downloader IS NULL`.pipe(
      Effect.orDie,
    );
    yield* sql`DELETE FROM sites_account_starts WHERE at <= ${at - HOUR}`.pipe(Effect.orDie);
    for (const r of yield* sql<{
      readonly site: string;
      readonly route: string;
      readonly identity: string | null;
      readonly request: string | null;
      readonly since: number;
      readonly until: number;
      readonly stamp: number;
      readonly blocked: number;
    }>`SELECT site, route, identity, request, since, until, stamp, blocked
      FROM sites_cooldowns WHERE downloader IS NULL`.pipe(Effect.orDie)) {
      const c: Closed = {
        site: r.site,
        route: r.route,
        account: r.identity ?? undefined,
        request: r.request ?? undefined,
        why: r.blocked === 1 ? "blocked" : "slow_down",
        since: r.since,
        until: r.until,
        stamp: r.stamp,
        resets: r.blocked !== 1 && r.until - r.since > RESETS_FROM,
      };
      closed.set(closedKey(c), c);
    }
    for (const r of yield* sql<{
      readonly site: string;
      readonly at: number;
    }>`SELECT site, at FROM sites_account_starts ORDER BY at`.pipe(Effect.orDie)) {
      const a = accountAt(r.site);
      a.starts = [...a.starts, r.at];
      a.last = { at: r.at, gap: Math.round(accountRuleOf(r.site).spacing[0] * 1000) };
    }
  }

  const save = (c: Closed) =>
    noted(sql`INSERT OR REPLACE INTO sites_cooldowns
      (site, route, identity, request, since, until, stamp, blocked)
      VALUES (${c.site}, ${c.route}, ${c.account ?? null}, ${c.request ?? null},
        ${c.since}, ${c.until}, ${c.stamp}, ${c.why === "blocked" ? 1 : 0})`);
  const unsave = (c: Closed) =>
    noted(sql`DELETE FROM sites_cooldowns WHERE site = ${c.site} AND route = ${c.route}
      AND identity IS ${c.account ?? null} AND request IS ${c.request ?? null}
      AND downloader IS NULL`);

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
  const closedWait = (key: string, c: Closed): Wait => {
    const { why, since, until, resets, tried } = c;
    return { _tag: "wait", key, standing: { _tag: "closed", why, since, until, resets, tried } };
  };
  // What closed state holds `ask`, or those it gets past by its Try now, whose
  // trial it would be: one request at a time.
  const past = (at: GateKey, ask: Pick<Ask, "as" | "request" | "tryAt">): Wait | Array<Closed> => {
    const tries: Array<Closed> = [];
    for (const [key, c] of closed) {
      if (!covers(c, at, ask)) continue;
      // Never signed in: a site that told an account to stop gets no request
      // from it until the time is up.
      const canTry = ask.as === signedOut && !c.resets;
      if (!canTry || ask.tryAt === undefined || ask.tryAt <= c.stamp) {
        return closedWait(key, c);
      }
      if (c.trial !== undefined)
        return {
          _tag: "wait",
          key,
          standing: { _tag: "trying", since: c.since, until: c.until },
        };
      tries.push(c);
    }
    return tries;
  };

  // The account's starts within the hour before `chosenAt`, soonest first, with
  // whether to forget those later than `at` for good: they count as made when
  // they were first found so.
  const hourOf = (a: AccountStarts, at: Micros, mono: Micros, chosenAt: Micros) => {
    const kept = a.starts.filter((s) => s > chosenAt - HOUR);
    const made = kept.filter((s) => s <= at);
    if (made.length === kept.length) {
      a.aheadSince = undefined;
      return { starts: made, forget: false };
    }
    a.aheadSince = Math.min(a.aheadSince ?? mono, mono);
    const since = mono - a.aheadSince;
    if (since >= HOUR) {
      a.starts = a.starts.filter((s) => s <= at);
      return { starts: made, forget: true };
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
  // A start later than now is made now, for good: a clock set back once
  // lengthens the wait no more as it goes on.
  const notAhead = (of: { last?: Start | undefined }, at: Micros) => {
    if (of.last !== undefined && of.last.at > at) of.last = { ...of.last, at };
  };

  // When each site's requests are woken next, on the monotonic clock.
  const wakesAt = new Map<string, { readonly due: Micros; wake?: Fiber.Fiber<void> }>();
  // Wakes every step the site's turn holds once it comes, at `until`, whichever
  // step was told so.  One the cap holds has no time of its own, and a pass of
  // the queue skips it for one that got a time, which may be paused or removed
  // before that comes: only an end of the site's requests would wake it.  One
  // wake waits for each site, the soonest: the steps offered then bring the next.
  const wakeAt = (site: string, until: Micros) =>
    // Whole, so no time stays kept with nothing to wake it.
    Effect.uninterruptible(
      Effect.gen(function* () {
        const wait = Math.max(0, Math.ceil(until - (yield* now)));
        const due = (yield* monotonic) + wait;
        const next = wakesAt.get(site);
        // The two clocks are read a moment apart, so one time never reads as the
        // same twice.
        if (next !== undefined && next.due <= due + 100_000) return;
        const own: { readonly due: Micros; wake?: Fiber.Fiber<void> } = { due };
        wakesAt.set(site, own);
        if (next?.wake !== undefined) yield* Fiber.interrupt(next.wake);
        own.wake = yield* Effect.forkDetach(
          Effect.andThen(
            Effect.sleep(Duration.micros(BigInt(wait))),
            Effect.suspend(() => {
              if (wakesAt.get(site) !== own) return Effect.void;
              wakesAt.delete(site);
              return onKey(pacingKey(site));
            }),
          ),
        );
      }),
    );

  // Closes what `r` names, or closes it for longer: the trial that met it
  // starts it again from now, at least twice as long, under a new stamp; any
  // other request only extends it.
  const close = (at: GateKey, r: Refused, by?: Place): Effect.Effect<Wait> =>
    Effect.gen(function* () {
      const what = { site: at.site, route: at.route, account: r.account, request: r.request };
      const key = closedKey(what);
      const clock = yield* now;
      const stamp = yield* stamped;
      const had = closed.get(key);
      const length = r.after ?? COOLDOWN;
      const tried = r.tried;
      // The latest answer says whether it is a block, which never resets.
      const resets = (before: boolean) => r.why !== "blocked" && (length > RESETS_FROM || before);
      const fails = had !== undefined && had.until > clock && by !== undefined && had.trial === by;
      const next: Closed =
        had === undefined || had.until <= clock
          ? {
              ...what,
              why: r.why,
              since: clock,
              until: clock + length,
              stamp,
              resets: resets(false),
              tried,
            }
          : fails
            ? {
                ...what,
                why: r.why,
                since: clock,
                until: clock + Math.max(length, 2 * (had.until - had.since)),
                stamp,
                resets: resets(had.resets),
                tried,
              }
            : {
                ...had,
                why: r.why,
                until: Math.max(had.until, clock + length),
                resets: resets(had.resets),
              };
      closed.set(key, next);
      yield* save(next);
      // Those who wait on the trial (`trying`) hear at once that it failed, and
      // those it holds when it turns from slowing down to a block or back,
      // whose words change.
      if (fails || (had !== undefined && had.until > clock && had.why !== next.why))
        yield* onKey(key);
      return closedWait(key, next);
    });
  // The Try now that `place` went out on is spent on all it still tries: each
  // stays closed as long as it was, past that press.
  const spend = (place: Place, tried: ReadonlyArray<Tried>) =>
    Effect.gen(function* () {
      for (const [key, c] of closed) {
        if (c.trial !== place) continue;
        const next = { ...c, trial: undefined, stamp: yield* stamped, tried };
        closed.set(key, next);
        yield* save(next);
        yield* onKey(key);
      }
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
        const account = accountAt(site);
        const waitedOnPast = () => [...p.places].filter((x) => x.past === "waited_on").length;
        const mayPassAsWaitedOn = () =>
          (ask.click === true || ask.kind === "extra") && waitedOnPast() < WAITED_ON_PAST;
        const under = () => [...p.places].filter((x) => x.past === undefined).length;
        let forget = false;
        const limit = (goesPast: Place["past"]): Standing | undefined => {
          if (goesPast === undefined && under() >= rule.requests)
            return { _tag: "full", since: clock };
          notAhead(p, clock);
          const next = nextAfter([p.last, ...p.unsent], clock, ask.slower);
          if (next > chosenAt) return { _tag: "pause", since: clock, until: next };
          if (!signedIn) return undefined;
          notAhead(account, clock);
          const mine = [...p.unsent].filter((x) => x.account !== signedOut);
          const own = nextAfter(
            [account.last, ...mine.map((x) => ({ at: x.at, gap: accountGap }))],
            clock,
            ask.slower,
          );
          if (own > chosenAt) return { _tag: "pause", since: clock, until: own };
          const hour = hourOf(account, clock, mono, chosenAt);
          forget = hour.forget;
          const most = Math.max(1, Math.floor(accountRule.hourly / ask.slower));
          const used = [...hour.starts, ...mine.map((x) => x.at)];
          return used.length < most
            ? undefined
            : { _tag: "hour", since: clock, until: used[0]! + HOUR };
        };
        const moved = settledBy(clock);
        const tries = past(at, ask);
        const goesPast: Place["past"] =
          ask.startNow === true ? "start_now" : mayPassAsWaitedOn() ? "waited_on" : undefined;
        const place: Place = { at: clock, gap, account: ask.as, past: goesPast };
        const limited = "_tag" in tries || ask.kind === "play" ? undefined : limit(goesPast);
        if (!("_tag" in tries) && limited === undefined) {
          for (const c of tries) c.trial = place;
          if (ask.kind !== "play") {
            p.places.add(place);
            p.unsent.add(place);
          }
        } else if (limited !== undefined) p.turnedAway++;
        // Decided, so from here on others may ask.
        const kept = Effect.andThen(
          Effect.forEach(moved, save, { discard: true }),
          forget
            ? noted(sql`DELETE FROM sites_account_starts WHERE site = ${site} AND at > ${clock}`)
            : Effect.void,
        );
        if ("_tag" in tries) return yield* Effect.as(kept, tries);
        if (limited !== undefined) {
          yield* kept;
          if (limited._tag === "pause" || limited._tag === "hour")
            yield* wakeAt(site, limited.until);
          return { _tag: "wait", key: pacingKey(site), standing: limited };
        }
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
          return unsent && p.turnedAway === turnedAway ? Effect.void : onKey(pacingKey(site));
        });
        const freeTries = Effect.suspend(() =>
          Effect.forEach(
            [...closed].filter(([, c]) => c.trial === place),
            ([key, c]) => {
              c.trial = undefined;
              return onKey(key);
            },
            { discard: true },
          ),
        );
        yield* Scope.addFinalizer(yield* Effect.scope, Effect.andThen(over, freeTries));
        yield* kept;
        const sending = Effect.gen(function* () {
          if (ask.kind === "play") return;
          const startedAt = yield* now;
          if (signedIn) {
            yield* sql`DELETE FROM sites_account_starts WHERE at <= ${startedAt - HOUR}`;
            yield* sql`INSERT INTO sites_account_starts (site, at) VALUES (${site}, ${startedAt})`;
            accountStart = { at: startedAt, gap: accountGap };
          }
          const start = { at: startedAt, gap };
          sent = {
            start,
            ...(p.last === undefined ? {} : { last: p.last }),
            ...(account.last === undefined ? {} : { account: account.last }),
          };
          p.unsent.delete(place);
          p.last = start;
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
                if (account.last === accountStart) account.last = sent.account;
                const { at: startedAt } = accountStart;
                const i = account.starts.lastIndexOf(startedAt);
                account.starts = account.starts.filter((_, j) => j !== i);
                return yield* noted(
                  sql`DELETE FROM sites_account_starts WHERE site = ${site} AND at = ${startedAt}`,
                );
              }
              case "unanswered":
                return yield* spend(place, a.tried);
              case "served":
                for (const [key, c] of closed) {
                  if (c.trial !== place) continue;
                  closed.delete(key);
                  yield* unsave(c);
                  yield* onKey(key);
                }
            }
          });
        const refused = (r: Refused) =>
          Effect.tap(close(at, r, place), () =>
            r.tried === undefined ? Effect.void : spend(place, r.tried),
          );
        const backInLine = (slot: Effect.Effect<boolean>) =>
          Effect.gen(function* () {
            if (place.past !== "start_now") return true;
            const waitsOn = mayPassAsWaitedOn();
            if (!waitsOn && under() >= rule.requests)
              return {
                _tag: "wait",
                key: pacingKey(site),
                standing: { _tag: "full", since: yield* now },
              } as const;
            if (!(yield* slot)) return false;
            place.past = waitsOn ? "waited_on" : undefined;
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
    closedTo: (
      at: GateKey,
      ask: Pick<Ask, "as" | "request" | "tryAt">,
    ): Effect.Effect<Wait | undefined> =>
      Effect.gen(function* () {
        const moved = settledBy(yield* now);
        const held = past(at, ask);
        yield* Effect.forEach(moved, save, { discard: true });
        return "_tag" in held ? held : undefined;
      }),
    /** A refusal met by a request that has no pass there, as when a page's video is another site's. */
    told: (at: GateKey, r: Refused): Effect.Effect<Wait> => close(at, r),
  };
});
export type SiteGates = Effect.Success<ReturnType<typeof makeSiteGates>>;
