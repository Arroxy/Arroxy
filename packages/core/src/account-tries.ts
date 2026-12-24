// Which download tries a site's sign-in after a bare refusal, and whether one
// may (ARCHITECTURE.md, Failures, "A bare refusal tries the sign-in once"):
// one goes, the rest wait for its answer, and an account the site refused
// isn't tried again on that route.  It is kept in the database, since a
// person's account is at stake: neither a restart in the middle of a try nor
// one after a refusal may let another download use it.  That is what tells it
// from the turns of site-tries.ts, which time or a newer tool gives again.
//
// A download the site refused asks `turn` each time it is offered.  Its try
// ends `refused`, `through`, or, saying nothing of the account, `left`.  One
// that got through lets go every download refused before it, at the account's
// own pacing; one refused later has a turn of its own.

import { createHash } from "node:crypto";

import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import type { Cookie, Credential } from "./signins.ts";
import type { Tried } from "./sites.ts";
// How long a try that isn't running, as one held on the account's pacing,
// keeps the others waiting before the next takes its turn.
import { LEASE } from "./site-tries.ts";
import type { Micros } from "./time.ts";

// What anti-bot services set beside a site's own cookies, anew every hour or
// visit.
const ANTI_BOT =
  /^(?:cf_|__cf|_cfuvid$|datadome$|_abck$|ak_bmsc$|bm_|incap_ses_|visid_incap_|nlbi_|_px|aws-waf-token$)/i;
/** What is kept of a refused sign-in's cookies, for `sameSignIn`. */
export const hashesOf = (cookies: ReadonlyArray<Cookie>) =>
  cookies.map((c) =>
    createHash("sha256")
      .update(JSON.stringify([c.domain, c.path, c.name, c.value]))
      .digest("hex")
      .slice(0, 32),
  );
const ownOf = (c: Pick<Credential, "cookies">) => c.cookies.filter((k) => !ANTI_BOT.test(k.name));
/**
 * Whether `now` is the sign-in `refused`, all its cookies' hashes, names.  At
 * a site with no rule no cookie is known for the session's, and sites renew
 * theirs on a visit or let some run out.  So one kept is enough for the same
 * sign-in, among those page code can't read, as sessions are kept, or among
 * all where it has none such: a wrong guess then leaves the account alone.
 */
export const sameSignIn = (
  refused: ReadonlyArray<string>,
  now: Pick<Credential, "cookies">,
): boolean => {
  const own = ownOf(now);
  const hidden = own.filter((c) => c.httpOnly === true);
  return hashesOf(hidden.length === 0 ? own : hidden).some((h) => refused.includes(h));
};

/** A site on one route, which is where a refusal holds. */
export interface Place {
  readonly site: string;
  readonly route: string;
}
/** Another tries the account: `key` wakes this one, or `until`, when that turn lapses. */
export interface AccountWait {
  readonly _tag: "wait";
  readonly key: string;
  readonly until: Micros;
}
// `go`: it uses the account now.  `refused`: it may not (`mayTry`).
export type AccountTurn = { readonly _tag: "go" } | AccountWait | { readonly _tag: "refused" };

type Mark = { readonly place: Place } & (
  | { readonly _tag: "trying"; readonly step: string; readonly at: Micros }
  // `order`: when, among the look-ups `asked` numbers.
  | {
      readonly _tag: "refused";
      readonly account: ReadonlyArray<string>;
      readonly tried: ReadonlyArray<Tried>;
      readonly order: number;
      readonly at: Micros; // on the stamp clock
    }
);

/**
 * `stamped`: now, on the stamp clock.
 * `running`: whether a step's attempt runs now, whose turn never lapses.
 * `noted`: writes what is in force in memory already, and never fails.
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
    const { sql } = deps;
    const keyOf = (p: Place) => `account-try:${p.site}:${p.route}`;
    const marks = new Map<string, Mark>();
    // When a try last got through, on the stamp clock, which `since` is on.
    const opened = new Map<string, Micros>();
    let order = 0;
    const began = yield* deps.now;
    for (const r of yield* sql<{
      readonly site: string;
      readonly route: string;
      readonly step: string | null;
      readonly account: string | null;
      readonly tried: string | null;
      readonly refused: number | null;
    }>`SELECT site, route, step, account, tried, refused FROM sites_account_tries`.pipe(
      Effect.orDie,
    )) {
      const place = { site: r.site, route: r.route };
      marks.set(
        keyOf(place),
        r.step === null
          ? {
              _tag: "refused",
              place,
              account: JSON.parse(r.account!) as ReadonlyArray<string>,
              tried: JSON.parse(r.tried!) as ReadonlyArray<Tried>,
              order,
              at: r.refused!,
            }
          : // One a restart cut short goes on, however long the core was off.
            { _tag: "trying", place, step: r.step, at: began },
      );
    }
    const keep = (m: Mark) => {
      marks.set(keyOf(m.place), m);
      const [step, account, tried, refused] =
        m._tag === "trying"
          ? [m.step, null, null, null]
          : [null, JSON.stringify(m.account), JSON.stringify(m.tried), m.at];
      return sql`INSERT OR REPLACE INTO sites_account_tries
        (site, route, step, account, tried, refused)
        VALUES (${m.place.site}, ${m.place.route}, ${step}, ${account}, ${tried}, ${refused})`;
    };
    const drop = (m: Mark) => {
      marks.delete(keyOf(m.place));
      return Effect.andThen(
        deps.noted(sql`DELETE FROM sites_account_tries
          WHERE site = ${m.place.site} AND route = ${m.place.route}`),
        deps.onKey(keyOf(m.place)),
      ).pipe(Effect.uninterruptible);
    };
    // The wait of `step` while another tries the account there.
    const waitOf = (p: Place, step: string) =>
      Effect.map(deps.now, (at): AccountWait | undefined => {
        const key = keyOf(p);
        const m = marks.get(key);
        if (m?._tag !== "trying" || m.step === step) return undefined;
        // A clock set back lengthens no turn.
        if (m.at > at) marks.set(key, { ...m, at });
        const lapses = Math.min(m.at, at) + LEASE;
        if (at < lapses) return { _tag: "wait", key, until: lapses };
        return deps.running(m.step) ? { _tag: "wait", key, until: at + LEASE } : undefined;
      });
    const mayTry = (p: Place, account: Pick<Credential, "cookies">, pressed?: Micros) => {
      const m = marks.get(keyOf(p));
      return (
        ownOf(account).length > 0 &&
        !(
          m?._tag === "refused" &&
          sameSignIn(m.account, account) &&
          !(pressed !== undefined && pressed > m.at)
        )
      );
    };
    return {
      /**
       * Whether `step`, which the site refused signed out at `since` on the
       * stamp clock, uses `account` now.  A turn it takes is written before
       * it is answered, so no account goes out on one a restart would forget.
       * `pressed`: when a person last had it try now, which passes a refusal
       * before it.  So one press on many downloads is one fresh try: the first
       * one's refusal is newer than the press.
       */
      turn: (
        p: Place,
        w: {
          readonly step: string;
          readonly account: Pick<Credential, "cookies">;
          readonly since: Micros;
          readonly pressed?: Micros;
        },
      ): Effect.Effect<AccountTurn> =>
        Effect.gen(function* () {
          const key = keyOf(p);
          if (!mayTry(p, w.account, w.pressed)) return { _tag: "refused" } as const;
          const had = marks.get(key);
          const mine = had?._tag === "trying" && had.step === w.step;
          // Refused before a try that got through: no turn to wait for.
          if (!mine && w.since < (opened.get(key) ?? -Infinity)) return { _tag: "go" } as const;
          const wait = yield* waitOf(p, w.step);
          if (wait !== undefined) return wait;
          const next: Mark = {
            _tag: "trying",
            place: p,
            step: w.step,
            at: yield* deps.now,
          };
          // Another took the turn meanwhile.
          const other = yield* waitOf(p, w.step);
          if (other !== undefined) return other;
          yield* keep(next).pipe(
            Effect.onError(() =>
              Effect.sync(() => {
                if (marks.get(key) !== next) return;
                if (had === undefined) marks.delete(key);
                else marks.set(key, had);
              }),
            ),
            Effect.orDie,
          );
          return { _tag: "go" } as const;
        }),
      waitOf,
      /**
       * Whether `account` may be tried there: not one the site refused, nor
       * cookies that are all an anti-bot service's, which hold no account.
       */
      mayTry: (p: Place, account: Pick<Credential, "cookies">) => mayTry(p, account),
      /** What wakes a step once the account may be tried there again, or a try ends. */
      keyOf,
      /** The turns before the site refused an account there, if it did. */
      triedAt: (p: Place): ReadonlyArray<Tried> | undefined => {
        const m = marks.get(keyOf(p));
        return m?._tag === "refused" ? m.tried : undefined;
      },
      /**
       * The site refused `account` too, after `tried`: no download tries it
       * there again.  `block`: what holds the site from now on, made before
       * those that waited wake, so none of them asks it once more.
       */
      refused: <A>(
        p: Place,
        account: Pick<Credential, "cookies">,
        tried: ReadonlyArray<Tried>,
        block: Effect.Effect<A>,
      ): Effect.Effect<A> =>
        Effect.gen(function* () {
          opened.delete(keyOf(p));
          yield* deps.noted(
            keep({
              _tag: "refused",
              place: p,
              account: hashesOf(account.cookies),
              tried,
              order: ++order,
              at: yield* deps.stamped,
            }),
          );
          return yield* Effect.tap(block, () => deps.onKey(keyOf(p)));
        }).pipe(Effect.uninterruptible),
      /** A look-up goes out: its number, for `through`. */
      asked: () => ++order,
      /**
       * The site let look-up `sent` of `step` through: a refusal before it is
       * over.  One sent before the refusal says nothing of it.
       */
      through: (p: Place, step: string, sent: number) =>
        Effect.gen(function* () {
          const m = marks.get(keyOf(p));
          if (m === undefined) return;
          if (m._tag === "refused" ? sent < m.order : m.step !== step) return;
          if (m._tag === "trying") opened.set(keyOf(p), yield* deps.stamped);
          yield* drop(m);
        }),
      /** The steps `of` names end their tries with no answer about the account: the next has its turn. */
      left: (of: (step: string) => boolean) =>
        Effect.forEach(
          [...marks.values()].filter((m) => m._tag === "trying" && of(m.step)),
          drop,
          { discard: true },
        ),
      /** Forgets every account a site refused, as the person's sign-ins go. */
      forget: Effect.suspend(() =>
        Effect.forEach(
          [...marks.values()].filter((m) => m._tag === "refused"),
          drop,
          { discard: true },
        ),
      ),
      /** Whether `step` tries an account now. */
      tries: (step: string) =>
        [...marks.values()].some((m) => m._tag === "trying" && m.step === step),
    };
  });
