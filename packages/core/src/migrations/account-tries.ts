// The one try of a site's sign-in a bare refusal leads to (account-tries.ts):
// at `site` on `route`.  `step`: the step trying it now.  Once the site
// refused the account too, `step` is NULL, and `account` is a JSON array of
// hashes, one for each of the refused sign-in's cookies, and `tried` one of
// the turns before the refusal, which came at `refused`, on the stamp clock.
export const accountTries: ReadonlyArray<string> = [
  `CREATE TABLE sites_account_tries (
  site    TEXT NOT NULL,
  route   TEXT NOT NULL,                                   -- 'direct' or the proxy's URL
  step    TEXT,
  account TEXT CHECK (account IS NULL OR json_type(account) = 'array'),
  tried   TEXT CHECK (tried IS NULL OR json_type(tried) = 'array'),
  refused INTEGER,
  PRIMARY KEY (site, route),
  CHECK ((step IS NULL) = (account IS NOT NULL) AND (step IS NULL) = (tried IS NOT NULL)
    AND (step IS NULL) = (refused IS NOT NULL))
) STRICT`,
];
