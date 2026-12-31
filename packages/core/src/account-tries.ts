// Whether a download uses a site's account after the site refused it signed
// out with no more than a status (ARCHITECTURE.md, Failures, "A bare refusal
// tries the sign-in").  The person's account is at stake, so one link tries it
// for all, a few links refused in a row end that, and what the account
// answered each link is kept for as long as its download is: neither a
// restart, a Retry nor a pause lets a link ask again what it was told.
//
// A refused link asks `turn` each time it is offered.  Its try ends `opened`,
// `refused` or, saying nothing of the account, `left`.

import { createHash } from "node:crypto";

import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import type { Cookie, Credential } from "./signins.ts";
import type { Tried } from "./sites.ts";
// How long a try that isn't running, as one held on the account's pacing,
// keeps the others waiting before the next takes its turn.
import { LEASE } from "./site-tries.ts";
import type { Micros } from "./time.ts";

// How many different links in a row the account is refused before no other
// tries it: one file's refusal is most often that file's.  A page's is the
// site's, so it counts as all of them.
const IN_A_ROW = 3;
// Of the tries one press gives, those a link the account refused before may
// take: the last is left for one it hasn't answered, so each press gets
// further, whichever is offered first.
const REFUSED_BEFORE = IN_A_ROW - 1;
const KEEP = 30 * 24 * 3600 * 1_000_000;

// What anti-bot services set beside a site's own cookies, anew every hour or
// visit.
const ANTI_BOT =
  /^(?:cf_|__cf|_cfuvid$|datadome$|_abck$|ak_bmsc$|bm_|incap_ses_|visid_incap_|nlbi_|_px|aws-waf-token$)/i;
type Account = Pick<Credential, "cookies">;
const hashOf = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 32);
const hashesOf = (cookies: ReadonlyArray<Cookie>) =>
  cookies.map((c) => hashOf(JSON.stringify([c.domain, c.path, c.name, c.value])));
const ownOf = (c: Account) => c.cookies.filter((k) => !ANTI_BOT.test(k.name));
// What is kept of an account, for `sameSignIn`.
export const keptOf = (c: Account) => {
  const own = ownOf(c);
  return hashesOf(own.length === 0 ? c.cookies : own);
};
// Whether `now` is the sign-in `kept` names.  At a site with no rule no cookie
// is known for the session's, and sites renew theirs on a visit or let some
// run out.  So one kept is enough for the same sign-in, among those page code
// can't read, as sessions are kept, or among all where it has none such: a
// wrong guess then leaves the account alone.
export const sameSignIn = (kept: ReadonlyArray<string>, now: Account): boolean => {
  const own = ownOf(now);
  const hidden = own.filter((c) => c.httpOnly === true);
  const told = hidden.length > 0 ? hidden : own.length > 0 ? own : now.cookies;
  return hashesOf(told).some((h) => kept.includes(h));
};

/** A site on one route, which is where an answer holds. */
export interface Place {
  readonly site: string;
  readonly route: string;
}
/** A task's item, whichever Retry of the task asks. */
export interface Link {
  readonly task: string;
  readonly item: string; // `Who.key`
}
/** Another tries the account: `key` wakes this one, or `until`, when that turn lapses. */
export interface AccountWait {
  readonly _tag: "wait";
  readonly key: string;
  readonly until: Micros;
}
/**
 * `go`: it uses the account now.  `no`: it may not, `told` where the account
 * refused this very link and no one pressed it since, so only a person or
 * another account helps; any other may go on once `keyOf` wakes it.
 */
export type AccountTurn =
  | { readonly _tag: "go" }
  | AccountWait
  | { readonly _tag: "no"; readonly told: boolean };

interface Answer {
  readonly id: number;
  readonly route: string;
  readonly account: ReadonlyArray<string>;
  readonly opened: Micros | null;
  readonly refused: Micros | null;
  readonly over: number;
  readonly page: number;
}
const isRefused = (r: Answer) => r.refused !== null && r.refused > (r.opened ?? -Infinity);
const isOpened = (r: Answer) => r.opened !== null && !isRefused(r);

/**
 * `now`: the clock turns lapse on.
 * `stamped`: now, on the stamp clock.
 * `running`: whether a step's attempt runs now, whose turn never lapses.
 * `noted`: a write that logs what the database refuses, and never fails.
 * `onKey`: wakes the steps waiting on a key.
 */
export const makeAccountTries = (deps: {
  readonly sql: SqlClient.SqlClient;
  readonly now: Effect.Effect<Micros>;
  readonly stamped: Effect.Effect<Micros>;
  readonly running: (step: string) => boolean;
  readonly noted: (write: Effect.Effect<unknown, unknown>) => Effect.Effect<void>;
  readonly onKey: (key: string) => Effect.Effect<void>;
}) =>
  Effect.gen(function* () {
    const { sql, noted, onKey } = deps;
    // In memory a place goes by the hash its rows hold.
    const routeOf = (p: Place) => hashOf(p.route);
    const placeKey = (site: string, route: string) => `account-try:${site}:${route}`;
    const keyOf = (p: Place) => placeKey(p.site, routeOf(p));
    const began = yield* deps.now;
    yield* sql`DELETE FROM sites_account_answers
      WHERE max(coalesce(opened, 0), coalesce(refused, 0)) <= ${began - KEEP}`.pipe(Effect.orDie);
    interface Holder {
      readonly site: string;
      readonly route: string;
      readonly step: string;
      readonly at: Micros;
    }
    const holders = new Map<string, Holder>();
    for (const r of yield* sql<{
      readonly site: string;
      readonly route: string;
      readonly step: string;
    }>`SELECT site, route, step FROM sites_account_tries`.pipe(Effect.orDie))
      // One a restart cut short goes on, however long the core was off.
      holders.set(placeKey(r.site, r.route), { ...r, at: began });
    // The places with a refusal that counts, by when the last came among the
    // look-ups `asked` numbers, and, where a page's does, the turns before it.
    const refusals = new Map<string, { order: number; tried?: ReadonlyArray<Tried> }>();
    for (const r of yield* sql<{
      readonly site: string;
      readonly route: string;
      readonly tried: string | null;
    }>`SELECT site, route, tried FROM sites_account_answers
      WHERE refused IS NOT NULL AND over = 0 ORDER BY refused`.pipe(Effect.orDie)) {
      const key = placeKey(r.site, r.route);
      const tried =
        r.tried === null ? refusals.get(key)?.tried : (JSON.parse(r.tried) as ReadonlyArray<Tried>);
      refusals.set(key, { order: 0, ...(tried === undefined ? {} : { tried }) });
    }
    let order = 0;
    // Moves whenever an answer is written, so `turn` never decides on what it
    // read before one.
    let answers = 0;

    const parsed = (r: Omit<Answer, "account"> & { readonly account: string }): Answer => ({
      ...r,
      account: JSON.parse(r.account) as ReadonlyArray<string>,
    });
    const ofLink = (p: Place, l: Link, account: Account) =>
      Effect.map(
        sql<Omit<Answer, "account"> & { readonly account: string }>`SELECT id, route, account,
            opened, refused, over, tried IS NOT NULL AS page FROM sites_account_answers
          WHERE task = ${l.task} AND item = ${hashOf(l.item)} AND site = ${p.site}`,
        (rows) => rows.map(parsed).filter((r) => sameSignIn(r.account, account)),
      );
    // The refusals that count at `p`, of `account` or, with none given, of the
    // one refused last; newest first.  At most `IN_A_ROW` of each account's do.
    const countedAt = (p: Place, account?: Account) =>
      Effect.map(
        sql<Omit<Answer, "account"> & { readonly account: string }>`SELECT id, route, account,
            opened, refused, over, tried IS NOT NULL AS page FROM sites_account_answers
          WHERE site = ${p.site} AND route = ${routeOf(p)} AND refused IS NOT NULL AND over = 0
          ORDER BY refused DESC`,
        (all) => {
          const rows = all.map(parsed);
          return rows.filter((r) =>
            account === undefined
              ? r.account.some((h) => rows[0]!.account.includes(h))
              : sameSignIn(r.account, account),
          );
        },
      );
    const weigh = (rows: ReadonlyArray<Answer>) =>
      rows.reduce((n, r) => n + (r.page === 1 ? IN_A_ROW : 1), 0);
    const isOver = (rows: ReadonlyArray<Answer>) =>
      Effect.forEach(
        rows,
        (r) => sql`UPDATE sites_account_answers SET over = 1 WHERE id = ${r.id}`,
        { discard: true },
      );
    // What memory says of `p`'s refusals, once some may be over.
    const recount = (p: Place) =>
      Effect.map(countedAt(p), (rows) => {
        const had = refusals.get(keyOf(p));
        if (rows.length === 0) refusals.delete(keyOf(p));
        else if (had !== undefined && !rows.some((r) => r.page === 1))
          refusals.set(keyOf(p), { order: had.order });
      });
    // Writes that `account` answered the link now.
    const answered = (
      p: Place,
      l: Link,
      account: Account,
      a: { readonly opened: Micros } | { readonly refused: Micros; readonly tried?: string },
    ) =>
      Effect.gen(function* () {
        const had = (yield* ofLink(p, l, account)).find((r) => r.route === routeOf(p));
        const kept = JSON.stringify(keptOf(account));
        const [opened, refused, tried] =
          "opened" in a
            ? [a.opened, had?.refused ?? null, null]
            : [had?.opened ?? null, a.refused, a.tried ?? null];
        // Cookies that hold no account say nothing of one.
        const over = "opened" in a || ownOf(account).length === 0 ? 1 : 0;
        yield* had === undefined
          ? sql`INSERT INTO sites_account_answers
              (task, item, site, route, account, opened, refused, over, tried)
              VALUES (${l.task}, ${hashOf(l.item)}, ${p.site}, ${routeOf(p)}, ${kept}, ${opened},
                ${refused}, ${over}, ${tried})`
          : sql`UPDATE sites_account_answers SET account = ${kept}, opened = ${opened},
              refused = ${refused}, over = ${over}, tried = ${tried} WHERE id = ${had.id}`;
      });
    const ends = (h: Holder) => {
      const key = placeKey(h.site, h.route);
      holders.delete(key);
      return Effect.andThen(
        noted(sql`DELETE FROM sites_account_tries WHERE site = ${h.site} AND route = ${h.route}`),
        onKey(key),
      ).pipe(Effect.uninterruptible);
    };
    const left = (of: (step: string) => boolean) =>
      Effect.forEach(
        [...holders.values()].filter((h) => of(h.step)),
        ends,
        { discard: true },
      );
    // The wait of `step` at `at` while another tries the account there.
    const waitAt = (p: Place, step: string, at: Micros): AccountWait | undefined => {
      const key = keyOf(p);
      const h = holders.get(key);
      if (h === undefined || h.step === step) return undefined;
      // A clock set back lengthens no turn.
      if (h.at > at) holders.set(key, { ...h, at });
      const lapses = Math.min(h.at, at) + LEASE;
      if (at < lapses) return { _tag: "wait", key, until: lapses };
      return deps.running(h.step) ? { _tag: "wait", key, until: at + LEASE } : undefined;
    };
    return {
      /**
       * Whether `step` uses `account` for the link `w`, which the site refused
       * signed out at `since` on the stamp clock.  Links refused before the
       * account opened another go at once, at its own pacing, as do those it
       * opened before; of any others one goes at a time, and none once it was
       * refused for `IN_A_ROW` of them, until it opens one, the site lets a
       * signed-out look-up through, or a press (`pressed`, when a person last
       * had the link try now), which gives as many tries again, one stamp for
       * however many links it reached.  A link it refused goes by a press alone.
       * `page`: the refusal was the site's, not one file's.
       * A turn it takes is written before it is answered, so no account goes
       * out on one a restart would forget; any other answer gives up the one
       * the step had.
       */
      turn: (
        p: Place,
        account: Account,
        w: Link & {
          readonly step: string;
          readonly since: Micros;
          readonly page: boolean;
          readonly pressed?: Micros | undefined;
        },
      ): Effect.Effect<AccountTurn> =>
        Effect.gen(function* (): Effect.fn.Return<AccountTurn> {
          const key = keyOf(p);
          const pressed = w.pressed ?? -Infinity;
          const no = (told: boolean) =>
            Effect.as(
              left((s) => s === w.step),
              { _tag: "no", told } as const,
            );
          for (;;) {
            const read = answers;
            const its = yield* ofLink(p, w, account).pipe(Effect.orDie);
            const refusal = its.find((r) => r.route === routeOf(p) && isRefused(r));
            const told = refusal !== undefined && refusal.refused! >= pressed;
            // No account is at stake.
            if (ownOf(account).length === 0) {
              if (w.page || told) return yield* no(told);
              return { _tag: "go" };
            }
            const lifted = w.page && refusal?.over === 1;
            if (told && !lifted) return yield* no(true);
            const counted = yield* countedAt(p, account).pipe(Effect.orDie);
            // Closed to those it opened, too, only by links it had opened.
            if (
              its.some(isOpened) &&
              !(weigh(counted) >= IN_A_ROW && counted.every((r) => r.opened !== null))
            )
              return { _tag: "go" };
            if (refusal === undefined && counted.length === 0) {
              const [last] = yield* sql<{ readonly account: string }>`
                SELECT account FROM sites_account_answers
                WHERE site = ${p.site} AND route = ${routeOf(p)} AND opened > ${w.since}
                ORDER BY opened DESC LIMIT 1`.pipe(Effect.orDie);
              if (last !== undefined && sameSignIn(JSON.parse(last.account), account))
                return { _tag: "go" };
            }
            const at = yield* deps.now;
            if (read !== answers) continue;
            const wait = waitAt(p, w.step, at);
            if (wait !== undefined) return wait;
            const newer = weigh(counted.filter((r) => r.refused! > pressed));
            if (newer >= (refusal === undefined || lifted ? IN_A_ROW : REFUSED_BEFORE))
              return yield* no(false);
            // Nothing runs between that look at the holder and this.
            const had = holders.get(key);
            const next: Holder = { site: p.site, route: routeOf(p), step: w.step, at };
            holders.set(key, next);
            yield* sql`INSERT OR REPLACE INTO sites_account_tries (site, route, step)
              VALUES (${next.site}, ${next.route}, ${next.step})`.pipe(
              Effect.onError(() =>
                Effect.sync(() => {
                  if (holders.get(key) !== next) return;
                  if (had === undefined) holders.delete(key);
                  else holders.set(key, had);
                }),
              ),
              Effect.orDie,
            );
            return { _tag: "go" };
          }
        }),
      /** The wait of `step` while another tries the account there. */
      waitOf: (p: Place, step: string) => Effect.map(deps.now, (at) => waitAt(p, step, at)),
      /** What wakes a step once the account may be tried there again, or a try ends. */
      keyOf,
      /** Whether the account was refused there since it last opened a link. */
      wasRefused: (p: Place) => refusals.has(keyOf(p)),
      /** The turns before a page's refusal that stands there, for its block to name. */
      triedAt: (p: Place) => refusals.get(keyOf(p))?.tried,
      /**
       * The site refused the link to `account` too.  `page`: the turns before
       * it, where that is the site's answer, not one file's.  `block`: what
       * holds the site from now on, made before those that waited wake, so
       * none of them asks it once more.
       */
      refused: <A>(
        p: Place,
        account: Account,
        w: Link & { readonly step: string; readonly page?: ReadonlyArray<Tried> | undefined },
        block: Effect.Effect<A>,
      ): Effect.Effect<A> =>
        Effect.gen(function* () {
          const at = yield* deps.stamped;
          answers++;
          if (ownOf(account).length > 0)
            refusals.set(keyOf(p), {
              ...refusals.get(keyOf(p)),
              order: ++order,
              ...(w.page === undefined ? {} : { tried: w.page }),
            });
          yield* noted(
            Effect.gen(function* () {
              yield* answered(p, w, account, {
                refused: at,
                ...(w.page === undefined ? {} : { tried: JSON.stringify(w.page) }),
              });
              yield* isOver((yield* countedAt(p, account)).slice(IN_A_ROW));
            }),
          );
          answers++;
          const made = yield* block;
          yield* left((s) => s === w.step);
          yield* onKey(keyOf(p));
          return made;
        }).pipe(Effect.uninterruptible),
      /** The account opened the link: no refusal before it counts any more. */
      opened: (p: Place, account: Account, w: Link & { readonly step: string }) =>
        Effect.gen(function* () {
          const at = yield* deps.stamped;
          answers++;
          yield* noted(
            Effect.gen(function* () {
              yield* answered(p, w, account, { opened: at });
              yield* isOver(yield* countedAt(p, account));
              yield* recount(p);
            }),
          );
          answers++;
          yield* left((s) => s === w.step);
          yield* onKey(keyOf(p));
        }).pipe(Effect.uninterruptible),
      /** A look-up goes out: its number, for `readSignedOut`. */
      asked: () => ++order,
      /**
       * The site let look-up `sent` through signed out: where links refused in
       * a row had closed it to the account, one more may try, since the site
       * may have refused this network alone.  One sent before the last refusal
       * says nothing of it.
       */
      readSignedOut: (p: Place, sent: number) =>
        Effect.gen(function* () {
          const last = refusals.get(keyOf(p));
          if (last === undefined || sent < last.order) return;
          yield* noted(
            Effect.gen(function* () {
              const rows = yield* countedAt(p);
              if (weigh(rows) < IN_A_ROW) return;
              answers++;
              yield* isOver([rows.find((r) => r.page === 1) ?? rows.at(-1)!]);
              yield* recount(p);
              answers++;
            }),
          );
          yield* onKey(keyOf(p));
        }).pipe(Effect.uninterruptible),
      /** Whether an account last opened the link after `since`, on the stamp clock. */
      openedSince: (l: Link, since: Micros) =>
        Effect.map(
          sql`SELECT 1 FROM sites_account_answers
            WHERE task = ${l.task} AND item = ${hashOf(l.item)}
              AND opened > ${since} AND opened > coalesce(refused, 0) LIMIT 1`.pipe(Effect.orDie),
          (rows) => rows.length > 0,
        ),
      /** The steps `of` names end their tries with no answer about the account: the next has its turn. */
      left,
      /** Whether `step` tries an account now. */
      tries: (step: string) => [...holders.values()].some((h) => h.step === step),
      /** The link is another task's item now: what the account answered it goes with it. */
      moves: (l: Link, to: string) =>
        sql`UPDATE sites_account_answers SET task = ${to}
          WHERE task = ${l.task} AND item = ${hashOf(l.item)}`.pipe(Effect.orDie, Effect.asVoid),
      /** Forgets what accounts answered `task`'s links, as it is removed. */
      removed: (task: string) =>
        Effect.gen(function* () {
          const rows = yield* sql<{ readonly site: string; readonly route: string }>`
            DELETE FROM sites_account_answers WHERE task = ${task} RETURNING site, route`;
          answers++;
          for (const key of new Set(rows.map((r) => placeKey(r.site, r.route)))) yield* onKey(key);
        }).pipe(Effect.orDie),
      /** Forgets what every account answered, as the person's sign-ins go. */
      forget: Effect.gen(function* () {
        yield* noted(sql`DELETE FROM sites_account_answers`);
        answers++;
        const keys = [...refusals.keys()];
        refusals.clear();
        yield* Effect.forEach(keys, onKey, { discard: true });
      }),
    };
  });
