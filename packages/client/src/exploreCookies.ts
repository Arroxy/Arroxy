// Explore's cookies as a list of sites, the way a browser's cookie page
// groups them: by the site a cookie's domain belongs to, each with its
// cookies by name.  Presentation only, and approximate: a host under a shared suffix such as `github.io` groups with its neighbours, so a site's Remove covers every cookie listed under it. Which cookies a site's sign-in reads
// is the core's.

import type { ExploreCookie } from "./explore.ts";

const SECOND_LEVEL = new Set(["ac", "co", "com", "edu", "gov", "ne", "net", "or", "org"]);

/**
 * The site a cookie's domain belongs to, near enough with no public suffix
 * list: an address is its own, a name its last two labels, or three under a
 * country's second level (`bbc.co.uk`).
 */
export const siteOfDomain = (domain: string): string => {
  const host = domain.replace(/^\./, "").toLowerCase();
  if (host.startsWith("[") || /^\d+(\.\d+){3}$/.test(host)) return host;
  const labels = host.split(".");
  const n =
    labels.length > 2 && labels.at(-1)!.length === 2 && SECOND_LEVEL.has(labels.at(-2)!) ? 3 : 2;
  return labels.slice(-n).join(".");
};

export interface CookieSite {
  readonly site: string;
  readonly cookies: ReadonlyArray<ExploreCookie>;
}

/**
 * The sites that hold cookies, by name, each with its cookies by name and
 * domain; with a `query`, only the sites whose name has it (all their
 * cookies), and the sites with a cookie whose name has it (those cookies),
 * case aside.
 */
export const groupCookies = (
  cookies: ReadonlyArray<ExploreCookie>,
  query = "",
): ReadonlyArray<CookieSite> => {
  const q = query.trim().toLowerCase();
  const by = new Map<string, Array<ExploreCookie>>();
  for (const c of cookies) {
    const site = siteOfDomain(c.domain);
    by.set(site, [...(by.get(site) ?? []), c]);
  }
  return [...by.entries()]
    .flatMap(([site, all]) => {
      const named = site.includes(q) ? all : all.filter((c) => c.name.toLowerCase().includes(q));
      return named.length === 0 ? [] : [{ site, cookies: named }];
    })
    .sort((a, b) => a.site.localeCompare(b.site))
    .map((s) => ({
      ...s,
      cookies: [...s.cookies].sort(
        (a, b) => a.name.localeCompare(b.name) || a.domain.localeCompare(b.domain),
      ),
    }));
};
