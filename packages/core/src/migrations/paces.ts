// The last request that began a pause, a site's and each account's
// (`site-gates.ts`, `keepPace`), so that it goes on after a restart.  Until now it
// was told from the last hour's look-ups (`sites_starts`), which leave out a
// download, and which a longer pause outlasts.
export const paces: ReadonlyArray<string> = [
  `CREATE TABLE sites_paces (
  site      TEXT NOT NULL,
  account   TEXT,                                         -- an account's id; NULL: the site's own pause
  at        INTEGER NOT NULL,
  drawn     REAL NOT NULL CHECK (drawn BETWEEN 0 AND 1),  -- where in its range the pause ends
  skips     INTEGER                                       -- how many look-ups may still skip it; NULL: an account's
) STRICT`,
  `CREATE UNIQUE INDEX sites_paces_by_scope ON sites_paces (site, coalesce(account, ''))`,
  `INSERT INTO sites_paces (site, account, at, drawn)
  SELECT site, account, max(at), 0 FROM sites_starts WHERE account <> 'anonymous'
  GROUP BY site, account`,
];
