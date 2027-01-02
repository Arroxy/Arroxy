// What comes before a download goes out as the person's account: whether it may
// without asking them, and, for the browser extension's sign-in, fresh cookies
// (ARCHITECTURE.md, Sign-ins, "A download the browser extension added asks").
//
// Callers can rely on:
// - **It asks whatever signs the site in,** Explore, a file and the browser
//   included, and judges the site the request goes to, so the one a share or a
//   redirect led to, never the link that was pressed.
// - **Only what the extension added is ever asked about,** its lists' entries
//   included, and what is made of its files later, such as their text.
// - **A yes is to one sign-in, never to a site:** it holds for the whole add, over
//   a restart too, and the same site signed in from another source or place, or
//   anew, asks again.  It is to the very one that was shown (`Credential.surely`),
//   and once a download went out on it, to that account for good
//   (`Credential.account`), so cookies a site renews ask nothing more.
// - **A browser that is there and doesn't say who is signed in makes it ask too,**
//   about the sign-in sent last (`unheard`).  Word that comes late lets the
//   download go by itself, but only as the sign-in it shows.
// - **A question stands until the download goes out** (`goesOut`), whatever else
//   holds or readies it meanwhile, and over a restart: only the person's yes or
//   their own press in the extension answers it, or, of `unheard`, the browser's
//   word for that very sign-in.  Where it would go out as another by then, it asks
//   about that one (`changed`), a yes to the one before included.
// - **Unsure asks.**  Only a page of the site's own, in an ordinary window,
//   spends its sign-in unasked, and the extension's own sign-in only from the
//   place the person turned it on in.

import { getDomain } from "tldts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import type { AskedBecause } from "@arroxy/contract/codes";
import { isExtension } from "./clientKind.ts";
import type { Heard } from "./extensionSignIns.ts";
import type { Hold } from "./model.ts";
import { type Credential, keyOf, pushedKey, type SignInState } from "./signins.ts";
import type { Micros } from "./time.ts";

/** What an add says of where its downloads came from. */
export interface AddedFrom {
  readonly add: string;
  readonly client: string;
  /** Its facts, as the contract's `AddFacts` has them. */
  readonly page?: string;
  readonly privately?: true;
  readonly tookOver?: true;
  readonly place?: string;
  /** The sign-ins the person said yes to, by `Credential.surely` or `Credential.account`. */
  readonly yes: ReadonlyArray<string>;
}
type Because = (typeof AskedBecause.strict.literals)[number];

export interface SpendingDeps {
  /** What the task's add says; none for a task that is gone. */
  readonly cameFrom: (task: string) => Effect.Effect<AddedFrom | undefined>;
  /** The site key a host names (Sites' rules), and whether a rule names it. */
  readonly keyOf: (host: string) => string | undefined;
  readonly ruled: (site: string) => boolean;
  /** Sign-ins' `freshen`. */
  readonly freshen: (site: string) => Effect.Effect<Micros | Heard>;
  readonly sql: SqlClient.SqlClient;
}

/** The key a yes to what an add downloads from a site wakes. */
export const askedKey = (add: string, site: string) => `asked:${add}:${site}`;

/**
 * Whether `page` is the site's own, as far as its address tells: of the same
 * site, and not sent in the clear, since anyone on the way may have written such
 * a page.  At a site no rule names, the page of the domain itself speaks for its
 * subdomains, never one of them for another, which may be another person's.
 */
const isItsOwn = (page: string | undefined, site: string, d: SpendingDeps) => {
  const at = page === undefined ? null : URL.parse(page);
  if (at?.protocol !== "https:") return false;
  const its = d.keyOf(at.hostname);
  if (its === undefined) return false;
  return (
    its === site ||
    (!d.ruled(its) && !d.ruled(site) && getDomain(site, { allowPrivateDomains: true }) === its)
  );
};

/** It waits for the browser's cookies as they are now, until then at most. */
const waits = (site: string, at: Micros, until: Micros): Hold => ({
  code: "browser_sign_in",
  params: { site },
  since: at,
  until,
  keys: [pushedKey(site)],
  startNow: false,
  tryNow: false,
});

export const makeSpending = (deps: SpendingDeps) => {
  const { sql } = deps;
  const whyAsks = (
    from: AddedFrom,
    site: string,
    state: Exclude<SignInState, { readonly _tag: "none" }>,
  ): Because | undefined => {
    if (!isExtension(from.client)) return undefined;
    const its = state._tag === "expired" ? state : state.credential;
    if (agreed(from, its)) return undefined;
    if (from.privately === true) return "private";
    if (from.tookOver === true) return "took_over";
    if (!isItsOwn(from.page, site, deps)) return "elsewhere";
    return its.source === "extension" && (its.place === undefined || its.place !== from.place)
      ? "container"
      : undefined;
  };
  const agreed = (from: AddedFrom, its: { readonly account: string; readonly surely?: string }) =>
    from.yes.includes(its.account) || (its.surely !== undefined && from.yes.includes(its.surely));
  interface Asked {
    /** The sign-in it showed, by `Credential.surely`. */
    readonly account: string;
    readonly because: Because;
  }
  /** What the task asks the person about the site's sign-in, until it goes out. */
  const askedOf = (task: string, site: string): Effect.Effect<Asked | undefined> =>
    Effect.map(
      sql<Asked>`SELECT account, because FROM spending_asked
        WHERE task = ${task} AND site = ${site}`.pipe(Effect.orDie),
      ([r]) => r,
    );
  /** Notes a yes of the person's to a sign-in, by either of its names, for all the add's downloads. */
  const says = (from: AddedFrom, account: string) =>
    from.yes.includes(account)
      ? Effect.void
      : sql`UPDATE tasks_adds
          SET account_yes = json_insert(coalesce(account_yes, '[]'), '$[#]', ${account})
          WHERE key = ${from.add}`.pipe(Effect.orDie, Effect.asVoid);
  const asksFor = (task: string, site: string, { account, because }: Asked) =>
    sql`INSERT INTO spending_asked (task, site, account, because)
      VALUES (${task}, ${site}, ${account}, ${because})
      ON CONFLICT (task, site) DO UPDATE
        SET account = excluded.account, because = excluded.because`.pipe(Effect.orDie);
  return {
    /** Whether the person would be asked before a step of `task` goes out as `site`'s account, as `state` stands. */
    asks: (task: string, site: string, state: SignInState): Effect.Effect<boolean> =>
      state._tag === "none"
        ? Effect.succeed(false)
        : Effect.map(
            deps.cameFrom(task),
            (from) => from !== undefined && whyAsks(from, site, state) !== undefined,
          ),
    /** What holds a step that is about to go out as `site`'s account, as `state` stands at `at`; none where it may go. */
    holds: (
      task: string,
      site: string,
      state: SignInState,
      at: Micros,
    ): Effect.Effect<Hold | undefined> =>
      Effect.gen(function* (): Effect.fn.Return<Hold | undefined> {
        if (state._tag === "none") return undefined;
        const from = yield* deps.cameFrom(task);
        if (from === undefined || !isExtension(from.client)) return undefined;
        const because = whyAsks(from, site, state);
        if (state._tag === "expired") {
          // What it waits for is a sign-in, as its start says; no cookies are
          // asked for before the person said yes.
          const until = because === undefined ? yield* deps.freshen(site) : undefined;
          return typeof until === "number" ? waits(site, at, until) : undefined;
        }
        const { source, surely: account } = state.credential;
        const before = yield* askedOf(task, site);
        const ask = (why: Because) =>
          Effect.gen(function* (): Effect.fn.Return<Hold> {
            // It stays what the person is asked, until it is about another.
            const asks: Because =
              before === undefined || source !== "extension"
                ? why
                : before.account === account
                  ? before.because
                  : "changed";
            if (before?.account !== account || before.because !== asks)
              yield* asksFor(task, site, { account, because: asks });
            const page = URL.parse(from.page ?? "")?.hostname;
            return {
              code: "sign_in",
              params: {
                site,
                why: "ask_first",
                tried: [],
                because: asks,
                source,
                ...(page === undefined || page === "" ? {} : { page }),
                account,
              },
              since: at,
              keys: [
                keyOf(site),
                askedKey(from.add, site),
                ...(because === undefined ? [pushedKey(site)] : []),
              ],
              startNow: false,
              tryNow: false,
              tryAsAccount: true,
            };
          });
        if (because !== undefined) return yield* ask(because);
        const heard = yield* deps.freshen(site);
        const isAgreed = agreed(from, state.credential);
        const asked = source === "extension" && !isAgreed ? before : undefined;
        if (asked === undefined) {
          if (typeof heard === "number") return waits(site, at, heard);
          return source !== "extension" || isAgreed || heard !== "silent"
            ? undefined
            : yield* ask("unheard");
        }
        const isConfirmed =
          heard === "fresh" && asked.because === "unheard" && asked.account === account;
        if (heard === "pressed") yield* says(from, account);
        return heard === "pressed" || isConfirmed ? undefined : yield* ask("unheard");
      }),
    /** The task goes out as `site`'s account now, so what it asked about that is over, and a yes it goes out on is to the account from now on. */
    goesOut: (task: string, site: string, its: Credential): Effect.Effect<void> =>
      Effect.gen(function* () {
        const from = yield* deps.cameFrom(task);
        if (from === undefined || !isExtension(from.client)) return;
        if (from.yes.includes(its.surely)) yield* says(from, its.account);
        if ((yield* askedOf(task, site)) !== undefined)
          yield* sql`DELETE FROM spending_asked WHERE task = ${task} AND site = ${site}`.pipe(
            Effect.orDie,
          );
      }),
  };
};
export type Spending = ReturnType<typeof makeSpending>;
