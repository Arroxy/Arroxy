// What closed a site, by whom it closes it to, the accounts it may be, the
// look-ups its limits count and a person's own numbers of them
// (`site-gates.ts`, `site-accounts.ts`).  Until now an account was only
// "signed in", so each site where one was counted or refused gets an id whose
// sign-in isn't known yet.  `sites_cooldowns` keeps the downloaders' own
// allowances alone.
export const gates: ReadonlyArray<string> = [
  `CREATE TABLE sites_accounts (
  id        TEXT PRIMARY KEY,
  site      TEXT NOT NULL,
  sign_in   TEXT CHECK (sign_in IS NULL OR json_type(sign_in) = 'array'),  -- its sign-ins' cookies' hashes, a list for each; NULL: not known yet
  source    TEXT,                                         -- where it was last seen; NULL: not known, or another took its place there
  ended     TEXT CHECK (ended IN ('site', 'gone'))        -- 'site': the site signed it out; 'gone': it was gone; NULL: neither seen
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
  wait      INTEGER NOT NULL,                             -- how long the last refusal closed it for
  opened    INTEGER,                                      -- when one got through since; NULL: still closed
  stamp     INTEGER NOT NULL,
  named     INTEGER NOT NULL CHECK (named IN (0, 1)),     -- 1: the site named the time
  resets    INTEGER NOT NULL CHECK (resets IN (0, 1))
) STRICT`,
  `CREATE UNIQUE INDEX sites_gates_by_scope
  ON sites_gates (site, route, coalesce(account, ''), extras)`,
  // Subtitles and pictures refused apart become one, until the later time:
  // beside max(), SQLite takes the other columns from that same row.
  `INSERT INTO sites_gates
    (site, route, account, extras, why, since, until, wait, stamp, named, resets)
  SELECT site, route, account, extras, why, since, until, until - since, stamp, resets, resets FROM (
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
  // The look-ups of the last hour.  Until now an account's downloads were
  // counted too, so its first hour is a little stricter.
  `CREATE TABLE sites_starts (
  site      TEXT NOT NULL,
  route     TEXT,                                         -- as in sites_gates; NULL: not known, counted as the account's alone
  account   TEXT NOT NULL,                                -- an account's id or 'anonymous'
  search    INTEGER NOT NULL CHECK (search IN (0, 1)),    -- 1: for a name
  at        INTEGER NOT NULL
) STRICT`,
  `INSERT INTO sites_starts (site, account, search, at)
  SELECT s.site, a.id, 0, s.at FROM sites_account_starts s JOIN sites_accounts a ON a.site = s.site`,
  `DROP TABLE sites_account_starts`,
  `CREATE INDEX sites_starts_by_time ON sites_starts (at)`,
  // A person's own numbers.  The limits start clean: Go easy on sites, which
  // slowed every site by a factor, has no number to give them.
  `CREATE TABLE sites_limits (
  site      TEXT NOT NULL,
  account   TEXT,                                         -- an account's id; NULL: the site's total
  at_once   INTEGER,                                      -- downloads; this and the next two NULL: Arroxy's own
  pause     INTEGER,                                      -- milliseconds between look-ups, about
  hour      INTEGER,                                      -- look-ups; 0: any number
  stamp     INTEGER NOT NULL
) STRICT`,
  `CREATE UNIQUE INDEX sites_limits_by_scope ON sites_limits (site, coalesce(account, ''))`,
  `DELETE FROM settings_values WHERE key = 'gentle'`,
];
