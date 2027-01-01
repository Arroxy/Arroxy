// Arroxy's own id of each account at a site, which stays the same while its
// sign-in does: what the account's limits and refusals are kept by
// (`site-gates.ts`).  A sign-in that shares no cookie with a known one
// (`sameSignIn`) may be the same person's, signing in again, or another
// account, and nothing tells which.  Where one had ended there it goes on as
// that account, the stricter guess, one from the same source before any other;
// else it is another, with an id of its own.

import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { keptOf, sameSignIn } from "./account-tries.ts";
import { afterRead } from "./db.ts";
import { randomId } from "./ids.ts";
import type { Account } from "./site-gates.ts";
import type { Credential, Source } from "./signins.ts";

// How many sign-ins an account is known by: one that comes back, as a
// cookies.txt file put in place again, is still the account another went on as.
const KEPT = 4;

interface Known {
  readonly id: Account;
  // What is kept of each sign-in that went on as it, the newest first.  None
  // for one an older Arroxy counted without keeping whose it was: the next new
  // sign-in there takes it, so its hour goes on.
  signIns: ReadonlyArray<ReadonlyArray<string>>;
  // Where its sign-in was last seen; undefined once another took its place
  // there, which ended nothing Arroxy saw.
  source: Source | undefined;
  // How its sign-in ended: the site said so, or it was gone when looked for.
  ended: "site" | "gone" | undefined;
}

/**
 * `noted`: a write that logs what the database refuses, and never fails.
 * `same`: one account's id goes, and what was counted of it is another's.
 * `standing`: every working sign-in at the site, whichever source holds it.
 * `works`: whether the site has one its downloads may use.
 * `maybeAnother`: a new sign-in is about to go on as `id`, though it may well
 * be another account's; answers what then saves the change that made, if any.
 */
export const makeSiteAccounts = Effect.fn(function* (deps: {
  readonly sql: SqlClient.SqlClient;
  readonly noted: (write: Effect.Effect<unknown, unknown>) => Effect.Effect<void>;
  readonly same: (site: string, from: Account, to: Account) => Effect.Effect<void>;
  readonly standing: (site: string) => Effect.Effect<ReadonlyArray<Credential>>;
  readonly works: (site: string) => Effect.Effect<boolean>;
  readonly maybeAnother: (site: string, id: Account) => Effect.Effect<unknown, unknown> | undefined;
}) {
  const { sql, noted, same } = deps;
  // Each site's, the one last signed in as or ended at the end.
  const known = new Map<string, Array<Known>>();
  for (const r of yield* sql<{
    readonly id: string;
    readonly site: string;
    readonly sign_in: string | null;
    readonly source: Source | null;
    readonly ended: "site" | "gone" | null;
  }>`SELECT id, site, sign_in, source, ended FROM sites_accounts ORDER BY rowid`.pipe(Effect.orDie))
    known.set(r.site, [
      ...(known.get(r.site) ?? []),
      {
        id: r.id,
        signIns:
          r.sign_in === null ? [] : (JSON.parse(r.sign_in) as ReadonlyArray<ReadonlyArray<string>>),
        source: r.source ?? undefined,
        // What became of it while the core was off, nobody saw.
        ended: r.ended ?? (r.source === null ? undefined : "gone"),
      },
    ]);
  // Each site's sign-in as last asked for, which nearly every ask names again.
  const last = new Map<string, { readonly hash: string; readonly id: Account }>();
  // What is still to be saved, in order, by what it is of: each writes what holds
  // as it runs.  A record's read may be the first to see a sign-in, as a window
  // that shows its site, and can't write: it is saved once the read has answered.
  // What no write has committed, as where the read was cut off or the disk was
  // full, the next ask saves.  Else the account would have another id after a
  // restart, and nothing kept by this one would hold it.
  const unsaved = new Map<Known | Account, Effect.Effect<unknown, unknown>>();
  const flush = afterRead(
    Effect.suspend(() =>
      unsaved.size === 0
        ? Effect.void
        : noted(
            sql.withTransaction(
              Effect.gen(function* () {
                const writes = [...unsaved];
                for (const [, write] of writes) yield* write;
                yield* sql.afterCommit(
                  Effect.sync(() => {
                    for (const [of, write] of writes)
                      if (unsaved.get(of) === write) unsaved.delete(of);
                  }),
                );
              }),
            ),
          ),
    ).pipe(Effect.uninterruptible),
  );
  // Puts `k` at the end, in the database too, where a replaced row goes there.
  const save = (site: string, k: Known) => {
    known.set(site, [...(known.get(site) ?? []).filter((o) => o !== k), k]);
    unsaved.delete(k);
    unsaved.set(
      k,
      Effect.suspend(
        () => sql`INSERT OR REPLACE INTO sites_accounts (id, site, sign_in, source, ended)
          VALUES (${k.id}, ${site}, ${k.signIns.length === 0 ? null : JSON.stringify(k.signIns)},
            ${k.source ?? null}, ${k.ended ?? null})`,
      ),
    );
    return flush;
  };
  const isOf = (k: Known, c: Credential) => k.signIns.some((s) => sameSignIn(s, c));
  const knownAs = (c: Credential) => known.get(c.site)?.find((k) => isOf(k, c));
  // Its cookies change one by one, so a sign-in is known by the newest.
  const renewed = (k: Known, c: Credential) =>
    [keptOf(c), ...k.signIns.filter((s) => !sameSignIn(s, c))].slice(0, KEPT);
  // `replaces`: it took the place of one nobody saw end, so it is another's.
  const named = (c: Credential, replaces: boolean): Effect.Effect<Account> =>
    Effect.gen(function* () {
      const asked = last.get(c.site);
      if (asked?.hash === c.hash) {
        yield* flush;
        return asked.id;
      }
      let warned: Account | undefined;
      for (;;) {
        const standing = yield* deps.standing(c.site);
        // Nothing runs between this look at `known` and its change.
        const there = known.get(c.site) ?? [];
        let account = knownAs(c);
        // An attempt that read it before it ended revives nothing.
        if (account?.ended !== undefined && !standing.some((o) => o.hash === c.hash))
          return account.id;
        // An earlier sign-in is back, perhaps not whose the numbers are now.
        let unsure = account !== undefined && !sameSignIn(account.signIns[0] ?? [], c);
        account ??= there.find((k) => k.signIns.length === 0);
        if (account === undefined && !replaces) {
          const others = standing.filter((o) => o.hash !== c.hash);
          const over = there.filter(
            (k) => k.ended !== undefined && !others.some((o) => isOf(k, o)),
          );
          const here = over.filter((k) => k.source === c.source);
          account = here.at(-1) ?? over.at(-1);
          unsure = account !== undefined && !(here.length === 1 && account.ended === "site");
        }
        // Before anyone goes out as it.
        if (unsure && account !== undefined && account.id !== warned) {
          warned = account.id;
          const saves = deps.maybeAnother(c.site, account.id);
          // Before the sign-in is saved as this account's.
          if (saves !== undefined) unsaved.set(account.id, saves);
          continue;
        }
        account ??= { id: randomId("account"), signIns: [], source: undefined, ended: undefined };
        account.signIns = renewed(account, c);
        account.source = c.source;
        account.ended = undefined;
        last.set(c.site, { hash: c.hash, id: account.id });
        yield* save(c.site, account);
        return account.id;
      }
    }).pipe(Effect.uninterruptible);
  const idOf = (c: Credential) => named(c, false);
  const ends = (site: string, k: Known, how: "site" | "gone") => {
    k.ended = how;
    if (last.get(site)?.id === k.id) last.delete(site);
    return save(site, k);
  };
  const changed = (site: string): Effect.Effect<void> =>
    Effect.gen(function* () {
      if (!known.has(site)) return;
      const standing = yield* deps.standing(site);
      const works = yield* deps.works(site);
      // Known by its newest cookies even where nothing asked as it meanwhile.
      for (const c of standing) {
        const k = knownAs(c);
        const newest = JSON.stringify(keptOf(c));
        if (k === undefined || k.signIns.some((s) => JSON.stringify(s) === newest)) continue;
        k.signIns = k.signIns.map((s) => (sameSignIn(s, c) ? keptOf(c) : s));
        yield* save(site, k);
      }
      const left = known
        .get(site)!
        .filter(
          (k) =>
            k.ended === undefined &&
            k.source !== undefined &&
            !(works && standing.some((c) => isOf(k, c))),
        );
      // Those in another source are other accounts: named before any has ended.
      for (const c of standing)
        if (left.length > 0 && !left.some((k) => k.source === c.source)) yield* idOf(c);
      for (const k of left) {
        const its = works ? standing.find((c) => c.source === k.source) : undefined;
        if (its === undefined) {
          yield* ends(site, k, "gone");
          continue;
        }
        k.source = undefined;
        yield* noted(sql`UPDATE sites_accounts SET source = NULL WHERE id = ${k.id}`);
        yield* named(its, true);
      }
    }).pipe(Effect.uninterruptible);
  return {
    /** Whether `id` is one of the site's. */
    knows: (site: string, id: Account): boolean =>
      known.get(site)?.some((k) => k.id === id) === true,
    /** The account `c` signs in to. */
    idOf,
    /** The site's sign-ins changed: call it before another change can come. */
    changed,
    /**
     * The site signed `c` out, and Sign-ins knows.  Said late, once a newer
     * sign-in went on as the account, it changes nothing.
     */
    ended: (c: Credential): Effect.Effect<void> =>
      Effect.gen(function* () {
        yield* changed(c.site);
        const standing = yield* deps.standing(c.site);
        const its = knownAs(c);
        if (its !== undefined && !standing.some((o) => isOf(its, o)))
          yield* ends(c.site, its, "site");
      }).pipe(Effect.uninterruptible),
    /**
     * Drops what is kept of the sign-ins themselves.  What was counted stays,
     * as one account's for each site: whose it was can't be told any more, and
     * none may go past its hour for that.
     */
    forget: Effect.gen(function* () {
      last.clear();
      for (const [site, [first, ...others]] of known) {
        if (first === undefined) continue;
        first.signIns = [];
        first.source = undefined;
        first.ended = undefined;
        known.set(site, [first]);
        unsaved.delete(first.id);
        for (const o of others) {
          const { id } = o;
          unsaved.delete(o);
          unsaved.delete(id);
          yield* same(site, id, first.id);
          yield* noted(sql`DELETE FROM sites_accounts WHERE id = ${id}`);
        }
      }
      yield* flush;
      yield* noted(sql`UPDATE sites_accounts SET sign_in = NULL, source = NULL, ended = NULL`);
    }),
  };
});
