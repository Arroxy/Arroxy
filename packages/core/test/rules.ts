// The site rules of a test core, which has the fixture site, as a core
// started with `--fixture-site` does.

import { siteKeysOf, siteRules } from "../src/sites.ts";

export const rules = siteRules({ fixture: true });
/** The site keys a site filter's words pick, as a test core reads them. */
export const siteKeys = (words: ReadonlyArray<string>) => siteKeysOf(rules, words);
