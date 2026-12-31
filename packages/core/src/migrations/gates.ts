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
  downloader TEXT,                                        -- its look-ups alone; NULL: any downloader's
  why       TEXT NOT NULL,                                -- 'slow_down', 'blocked', 'bot_check' or 'unclear'
  versions  TEXT CHECK (versions IS NULL OR json_type(versions) = 'object'),  -- of the downloaders it refused
  since     INTEGER NOT NULL,
  until     INTEGER NOT NULL,
  wait      INTEGER NOT NULL,                             -- how long the last refusal closed it for
  opened    INTEGER,                                      -- when one got through since; NULL: still closed
  stamp     INTEGER NOT NULL,
  named     INTEGER NOT NULL CHECK (named IN (0, 1)),     -- 1: the site named the time
  resets    INTEGER NOT NULL CHECK (resets IN (0, 1)),
  site_account TEXT                                       -- the account the site had then; NULL: none, or not noted
) STRICT`,
  `CREATE UNIQUE INDEX sites_gates_by_scope
  ON sites_gates (site, route, coalesce(account, ''), extras, coalesce(downloader, ''))`,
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
  // A site that asked whether this is a bot, kept until now with each download
  // it asked signed out, in `pace.key` as 'again:turned_away:<site>:…'.  A row a
  // drive damaged is no JSON any more.
  `INSERT OR IGNORE INTO sites_gates
    (site, route, account, extras, why, versions, since, until, wait, stamp, named, resets)
  SELECT site, route, 'anonymous', 0, 'bot_check', versions, since, max(until), wait, stamp, 0, 0 FROM (
    SELECT substr(rest, 1, instr(rest, ':') - 1) AS site, route, since, until, stamp, versions,
      -- The gap it was on: a Try now moved when it last tried, never the gap.
      CASE waits WHEN 0 THEN 30 WHEN 1 THEN 60 WHEN 2 THEN 120 WHEN 3 THEN 240 ELSE 360 END
        * 60000000 AS wait FROM (
      SELECT substr(json_extract(why, '$.wait.pace.key'), 19) AS rest,
        json_extract(why, '$.wait.route') AS route, json_extract(why, '$.wait.pace.last') AS since,
        json_extract(why, '$.wait.pace.at') AS until, json_extract(why, '$.wait.stamp') AS stamp,
        json_extract(why, '$.wait.pace.waits') AS waits,
        CASE json_type(why, '$.wait.tools') WHEN 'object'
          THEN json_extract(why, '$.wait.tools') END AS versions
      FROM (SELECT CASE WHEN json_valid(why) THEN why ELSE '{}' END AS why FROM sites_identities)
      WHERE json_extract(why, '$.wait.pace.key') LIKE 'again:turned_away:%'
        AND json_extract(why, '$.wait.account') IS NULL
        AND EXISTS (SELECT 1 FROM json_each(why, '$.tried') WHERE json_extract(value, '$.bot') = 1)))
  WHERE site <> '' AND route IS NOT NULL AND until > since
  GROUP BY site, route`,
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
  // What came of each request to a site, for a person to read; nothing is
  // decided by it.  The newest are those with the highest ids, whatever the
  // clock said.
  `CREATE TABLE sites_answers (
  id        INTEGER PRIMARY KEY,
  site      TEXT NOT NULL,
  route     TEXT NOT NULL,                                -- as in sites_gates
  account   TEXT NOT NULL,                                -- an account's id or 'anonymous'
  kind      TEXT NOT NULL,                                -- a request's \`Kind\` (site-gates.ts)
  downloader TEXT,
  at        INTEGER NOT NULL,
  answer    TEXT NOT NULL,                                -- \`Answer\` (site-gates.ts)
  until     INTEGER,                                      -- when it may be asked again; NULL: nothing waits for that
  named     INTEGER NOT NULL CHECK (named IN (0, 1)),     -- 1: the site named that time
  task      TEXT                                          -- NULL: of no download, or of one removed since
) STRICT`,
  `CREATE INDEX sites_answers_by_site ON sites_answers (site)`,
  `CREATE INDEX sites_answers_by_task ON sites_answers (task) WHERE task IS NOT NULL`,
];
