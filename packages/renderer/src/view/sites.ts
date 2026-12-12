// Done browsed by site: the list of sites a tally makes, the search that
// finds one, and the places last opened, which this window remembers.
import type { Tally } from "@/store";

export type SiteRow = {
  readonly site: string;
  readonly count: number;
  /** When the site's last download ended. */
  readonly latest: string | undefined;
};

/** The sites of a tally, the one with most downloads first, ties in name order. */
export const sitesOf = (
  tally: Readonly<Record<string, Tally>>,
  nameOf: (site: string) => string,
): ReadonlyArray<SiteRow> =>
  Object.entries(tally)
    .map(([site, t]) => ({ site, count: t.count, latest: t.latest }))
    .sort((a, b) => b.count - a.count || nameOf(a.site).localeCompare(nameOf(b.site)));

/** The sites whose name or key holds `text`, ignoring case; all of them for none. */
export const matching = (
  rows: ReadonlyArray<SiteRow>,
  text: string,
  nameOf: (site: string) => string,
): ReadonlyArray<SiteRow> => {
  const q = text.trim().toLowerCase();
  return q === ""
    ? rows
    : rows.filter(
        (r) => nameOf(r.site).toLowerCase().includes(q) || r.site.toLowerCase().includes(q),
      );
};

const key = "arroxy.done.recentSites";
const most = 5;

/** The sites last opened, newest first, as this window kept them. */
export const readRecent = (): ReadonlyArray<string> => {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(kept)
      ? kept.filter((s): s is string => typeof s === "string").slice(0, most)
      : [];
  } catch {
    return [];
  }
};

/** `recent` with `site` opened now, at its front, and at most 5 of them. */
export const opened = (recent: ReadonlyArray<string>, site: string): ReadonlyArray<string> =>
  [site, ...recent.filter((s) => s !== site)].slice(0, most);

/** Keeps the places last opened in this window's storage, a convenience that may not be kept. */
export const keepRecent = (recent: ReadonlyArray<string>) => {
  try {
    localStorage.setItem(key, JSON.stringify(recent));
  } catch {
    // Not kept: the next window starts with none.
  }
};
