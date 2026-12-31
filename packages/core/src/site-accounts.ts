// Arroxy's own id of each account at a site, which stays the same while its
// sign-in does: what the account's limits and refusals are kept by
// (`site-gates.ts`).  A sign-in that keeps none of the old one's cookies is
// another account, with an id of its own (`sameSignIn`).

import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { keptOf, sameSignIn } from "./account-tries.ts";
import { randomId } from "./ids.ts";
import type { Account } from "./site-gates.ts";
import type { Credential } from "./signins.ts";

interface Known {
  readonly id: Account;
  // Undefined for one an older Arroxy counted without keeping whose it was:
  // the next new sign-in there takes it, so its hour goes on.
  signIn: ReadonlyArray<string> | undefined;
}

/**
 * `noted`: a write that logs what the database refuses, and never fails.
 * `same`: one account's id goes, and what was counted of it is another's.
 */
export const makeSiteAccounts = Effect.fn(function* (deps: {
  readonly sql: SqlClient.SqlClient;
  readonly noted: (write: Effect.Effect<unknown, unknown>) => Effect.Effect<void>;
  readonly same: (site: string, from: Account, to: Account) => Effect.Effect<void>;
}) {
  const { sql, noted, same } = deps;
  const known = new Map<string, Array<Known>>();
  for (const r of yield* sql<{
    readonly id: string;
    readonly site: string;
    readonly sign_in: string | null;
  }>`SELECT id, site, sign_in FROM sites_accounts`.pipe(Effect.orDie))
    known.set(r.site, [
      ...(known.get(r.site) ?? []),
      {
        id: r.id,
        signIn: r.sign_in === null ? undefined : (JSON.parse(r.sign_in) as ReadonlyArray<string>),
      },
    ]);
  // Each site's sign-in as last asked for, which nearly every ask names again.
  const last = new Map<string, { readonly hash: string; readonly id: Account }>();
  return {
    /** Whether `id` is one of the site's. */
    knows: (site: string, id: Account): boolean =>
      known.get(site)?.some((k) => k.id === id) === true,
    /** The account `c` signs in to. */
    idOf: (c: Credential): Effect.Effect<Account> =>
      Effect.suspend(() => {
        const asked = last.get(c.site);
        if (asked?.hash === c.hash) return Effect.succeed(asked.id);
        const there = known.get(c.site) ?? [];
        const had =
          there.find((k) => k.signIn !== undefined && sameSignIn(k.signIn, c)) ??
          there.find((k) => k.signIn === undefined);
        const account: Known = had ?? { id: randomId("account"), signIn: undefined };
        // Its cookies change one by one, so it is known by the newest.
        account.signIn = keptOf(c);
        if (had === undefined) known.set(c.site, [...there, account]);
        last.set(c.site, { hash: c.hash, id: account.id });
        return Effect.as(
          noted(sql`INSERT OR REPLACE INTO sites_accounts (id, site, sign_in)
            VALUES (${account.id}, ${c.site}, ${JSON.stringify(account.signIn)})`),
          account.id,
        );
      }),
    /**
     * Drops what is kept of the sign-ins themselves.  What was counted stays,
     * as one account's for each site: whose it was can't be told any more, and
     * none may go past its hour for that.
     */
    forget: Effect.gen(function* () {
      last.clear();
      for (const [site, [first, ...others]] of known) {
        if (first === undefined) continue;
        first.signIn = undefined;
        known.set(site, [first]);
        for (const { id } of others) {
          yield* same(site, id, first.id);
          yield* noted(sql`DELETE FROM sites_accounts WHERE id = ${id}`);
        }
      }
      yield* noted(sql`UPDATE sites_accounts SET sign_in = NULL`);
    }),
  };
});
