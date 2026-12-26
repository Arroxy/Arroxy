// What a site answered a list's entries with the person's account, so a list
// of hundreds spends little of that account's hour to learn that it doesn't
// help (ARCHITECTURE.md, Failures, "A list stops asking with an account that
// doesn't help").  `sites.ts` asks before an entry it sent signed out goes on
// to the account, and tells here what the account got.
//
// In memory alone: after a restart a list may spend as many tries again.

import type { Micros } from "./time.ts";

// How many different entries in a row the account is refused by name before
// it asks for no other: one is most often that entry's own, as a removed post.
const IN_A_ROW = 3;

/** One list's account at a site, on one route. */
export interface ListAccount {
  readonly list: string;
  readonly site: string;
  readonly route: string;
  readonly account: string;
}

const keyOf = (l: ListAccount) => JSON.stringify([l.list, l.site, l.route, l.account]);
/** What wakes the entries that wait with a list's account (`ListAccount`). */
export const listAccountKey = (l: ListAccount) => `list-account:${keyOf(l)}`;

/** Every time is on the stamp clock, which never goes back. */
export const makeListAccounts = () => {
  interface Answers {
    // The entries refused last, by when; no more than count.
    readonly refused: Map<string, Micros>;
    // When the site last turned the connection away.
    away?: Micros;
    // The entries it opened, and when it last did.
    readonly opened: Set<string>;
    openedAt?: Micros;
  }
  const all = new Map<string, Answers>();
  const answersOf = (l: ListAccount) => {
    const a: Answers = all.get(keyOf(l)) ?? { refused: new Map(), opened: new Set() };
    all.set(keyOf(l), a);
    return a;
  };
  return {
    /**
     * Whether `entry` is left without the account: `away`, the site takes no
     * connection with it now; `refused`, it refuses this list's entries by
     * name.  Only answers after `asked` count, when a person last asked for
     * the entry or its own try began, 0 for neither.  Never one it opened.
     */
    helpless: (l: ListAccount, entry: string, asked: Micros): "away" | "refused" | undefined => {
      const a = all.get(keyOf(l));
      if (a === undefined || a.opened.has(entry)) return undefined;
      const since = [...a.refused.values()].filter((at) => at > asked);
      if (since.length >= IN_A_ROW) return "refused";
      return a.away !== undefined && a.away > asked ? "away" : undefined;
    },
    /** Whether the account opened any entry after `at`. */
    openedSince: (l: ListAccount, at: Micros): boolean =>
      (all.get(keyOf(l))?.openedAt ?? -Infinity) > at,
    /** The site refused `entry` by name.  Answers whether that ends the account's tries. */
    refused: (l: ListAccount, entry: string, at: Micros): boolean => {
      const a = answersOf(l);
      // It answered, so it takes the connection.
      delete a.away;
      a.refused.delete(entry);
      a.refused.set(entry, at);
      for (const e of a.refused.keys()) {
        if (a.refused.size <= IN_A_ROW) break;
        a.refused.delete(e);
      }
      return a.refused.size === IN_A_ROW;
    },
    /** The site turned the connection away. */
    away: (l: ListAccount, at: Micros) => void (answersOf(l).away = at),
    /** The account opened `entry`, which those that wait are to be told (`listAccountKey`). */
    opened: (l: ListAccount, entry: string, at: Micros) => {
      const a = answersOf(l);
      delete a.away;
      a.refused.clear();
      a.opened.add(entry);
      a.openedAt = at;
    },
  };
};
