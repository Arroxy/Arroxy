// The sites a report may name by itself, matched on the person's computer.

import list from "./known-sites.json" with { type: "json" };
import { siteLabel } from "./reports.ts";

// The domains a downloader names in an extractor of its own and a few public
// sites added by hand, made by scripts/tools/known-sites.py, which leaves out
// the programs anyone runs on a server of their own.
const known: ReadonlySet<string> = new Set(list.sites);

/**
 * The name a report may give a site by itself: a ruled site's key, or the
 * main domain on the list of known sites; none for any other host, which may be
 * someone's own server.  Asked of the downloaders' own claims instead, a
 * plain image link would name any host at all.
 */
export const siteSaid = (site: string, ruled: boolean): string | undefined => {
  if (ruled) return site;
  const domain = siteLabel(site, false);
  return known.has(domain) ? domain : undefined;
};
