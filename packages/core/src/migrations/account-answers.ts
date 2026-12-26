// What a site's account answered each link (account-tries.ts).
// `sites_account_answers`: on `route`, a hash as `item` is.  `account`: a JSON
// array of hashes, one for each cookie of the sign-in.  `opened`, `refused`:
// when the account last did either, on the stamp clock; the later one is its
// answer.  `over`: the refusal no longer counts for the site.  `tried`: a
// page's refusal alone, a JSON array of the turns before it.
// `sites_account_tries`: the step that tries the account at a site now.  Which
// accounts were refused before an update isn't kept: it says of no link.
export const accountAnswers: ReadonlyArray<string> = [
  `CREATE TABLE sites_account_answers (
  id        INTEGER PRIMARY KEY,
  task      TEXT NOT NULL,
  item      TEXT NOT NULL,
  site      TEXT NOT NULL,
  route     TEXT NOT NULL,
  account   TEXT NOT NULL CHECK (json_type(account) = 'array'),
  opened    INTEGER,
  refused   INTEGER,
  over      INTEGER NOT NULL DEFAULT 0,
  tried     TEXT CHECK (tried IS NULL OR json_type(tried) = 'array'),
  CHECK (opened IS NOT NULL OR refused IS NOT NULL)
) STRICT`,
  `CREATE INDEX sites_account_answers_by_link ON sites_account_answers (task, item)`,
  `CREATE INDEX sites_account_answers_counted ON sites_account_answers (site, route, refused)
    WHERE refused IS NOT NULL AND over = 0`,
  `CREATE INDEX sites_account_answers_opened ON sites_account_answers (site, route, opened)
    WHERE opened IS NOT NULL`,
  `DROP TABLE sites_account_tries`,
  `CREATE TABLE sites_account_tries (
  site    TEXT NOT NULL,
  route   TEXT NOT NULL,
  step    TEXT NOT NULL,
  PRIMARY KEY (site, route)
) STRICT`,
];
