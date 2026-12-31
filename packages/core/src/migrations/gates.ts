// What closed a site, by whom it closes it to, and the accounts it may be
// (`site-gates.ts`, `site-accounts.ts`).  Until now an account was only
// "signed in", so each site where one was counted or refused gets an id whose
// sign-in isn't known yet.  `sites_cooldowns` keeps the downloaders' own
// allowances alone.
export const gates: ReadonlyArray<string> = [
  `CREATE TABLE sites_accounts (
  id        TEXT PRIMARY KEY,
  site      TEXT NOT NULL,
  sign_in   TEXT CHECK (sign_in IS NULL OR json_type(sign_in) = 'array')  -- its cookies' hashes; NULL: not known yet
) STRICT`,
  `INSERT INTO sites_accounts (id, site)
  SELECT lower(hex(randomblob(16))), site FROM (
    SELECT site FROM sites_account_starts
    UNION SELECT site FROM sites_cooldowns WHERE identity = 'signed_in' AND downloader IS NULL)`,
  `CREATE TABLE sites_gates (
  site      TEXT NOT NULL,
  route     TEXT NOT NULL,                                -- 'direct' or the proxy's URL
  account   TEXT,                                         -- an account's id or 'anonymous'; NULL: all on the connection
  extras    INTEGER NOT NULL CHECK (extras IN (0, 1)),    -- 1: subtitles and pictures alone
  why       TEXT NOT NULL,                                -- 'slow_down' or 'blocked'
  since     INTEGER NOT NULL,
  until     INTEGER NOT NULL,
  stamp     INTEGER NOT NULL,
  named     INTEGER NOT NULL CHECK (named IN (0, 1)),     -- 1: the site named the time
  resets    INTEGER NOT NULL CHECK (resets IN (0, 1))
) STRICT`,
  `CREATE UNIQUE INDEX sites_gates_by_scope
  ON sites_gates (site, route, coalesce(account, ''), extras)`,
  // Subtitles and pictures refused apart become one, until the later time:
  // beside max(), SQLite takes the other columns from that same row.
  `INSERT INTO sites_gates (site, route, account, extras, why, since, until, stamp, named, resets)
  SELECT site, route, account, extras, why, since, until, stamp, resets, resets FROM (
    SELECT c.site, c.route,
      CASE c.identity WHEN 'signed_in' THEN a.id ELSE c.identity END AS account,
      c.request IS NOT NULL AS extras,
      CASE c.blocked WHEN 1 THEN 'blocked' ELSE 'slow_down' END AS why,
      c.since, max(c.until) AS until, c.stamp,
      c.blocked = 0 AND c.until - c.since > 3600000000 AS resets
    FROM sites_cooldowns c LEFT JOIN sites_accounts a ON a.site = c.site
    WHERE c.downloader IS NULL
    GROUP BY c.site, c.route, c.identity, c.request IS NOT NULL)`,
  `DELETE FROM sites_cooldowns WHERE downloader IS NULL`,
  `DROP INDEX sites_account_starts_by_site`,
  `ALTER TABLE sites_account_starts RENAME TO sites_account_starts_old`,
  `CREATE TABLE sites_account_starts (
  site      TEXT NOT NULL,
  account   TEXT NOT NULL,
  at        INTEGER NOT NULL
) STRICT`,
  `INSERT INTO sites_account_starts (site, account, at)
  SELECT s.site, a.id, s.at FROM sites_account_starts_old s JOIN sites_accounts a ON a.site = s.site`,
  `DROP TABLE sites_account_starts_old`,
  `CREATE INDEX sites_account_starts_by_account ON sites_account_starts (account, at)`,
];
