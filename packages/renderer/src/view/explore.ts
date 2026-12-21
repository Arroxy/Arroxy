// Explore's address bar: what a person types, as the page it opens; and
// its Home menu, the pages to start from.
import { typedLink } from "@arroxy/client/links";
import type { HomeSite } from "@arroxy/client/names";
import { finishedOf, inDone } from "./done.ts";

// Each engine's search page: old Arroxy's choices, which an upgrade keeps.
export const engines: Readonly<Record<string, string>> = {
  duckduckgo: "https://duckduckgo.com/?q=",
  brave: "https://search.brave.com/search?q=",
  google: "https://www.google.com/search?q=",
  bing: "https://www.bing.com/search?q=",
  youtube: "https://www.youtube.com/results?search_query=",
};

/**
 * Where the address bar's text leads: a web link as typed; a link without
 * its scheme as the add bar reads one (`typedLink`), or one of `hosts`, over
 * https; anything else, a dotted word such as `node.js` included, a search
 * with the user's engine.  `hosts` are those of the sites the core knows,
 * as its sign-in records list them: the client keeps no list of its own.
 */
export const addressOf = (text: string, engine: string, hosts: ReadonlyArray<string>) => {
  const t = text.trim();
  if (/^https?:\/\//i.test(t)) return t;
  const link = typedLink(t);
  if (link?.startsWith("https://")) return link;
  if (hosts.includes(t.toLowerCase())) return `https://${t}`;
  return (engines[engine] ?? engines.duckduckgo!) + encodeURIComponent(t);
};

/** Where Explore opens the first time: the search engine's own home page. */
export const homeOf = (engine: string) =>
  `${new URL(engines[engine] ?? engines.duckduckgo!).origin}/`;

/** The search engine's name for people, as Settings words it: one the window doesn't know is DuckDuckGo, as `homeOf` opens. */
export const engineOf = (engine: string) => (engines[engine] ? engine : "duckduckgo");

/**
 * The downloads Home's sites are counted from: Done's Finished set, so a
 * list's own task and a quiet look-up count none, and Your sites never
 * disagrees with Done's Finished count.
 */
export const finishedDownloads = { _tag: "task", where: finishedOf(inDone) } as const;

/** How many of the sites you download from Home lists. */
export const YOUR_SITES = 5;

/**
 * Explore's Home menu past its start page: the sites you finished most
 * downloads from (`counts`, by site key), most first and a tie by key, at
 * most `YOUR_SITES`, each with its count; then the core's popular sites,
 * in its order, but those already under yours, matched by key. A site with
 * no page to visit (`site` gives no home) is left out and takes no place.
 */
export const homeMenuOf = (
  counts: Readonly<Record<string, number>>,
  popular: ReadonlyArray<HomeSite>,
  site: (key: string) => { readonly name: string; readonly home: string | undefined },
): {
  readonly yours: ReadonlyArray<HomeSite & { readonly count: number }>;
  readonly popular: ReadonlyArray<HomeSite>;
} => {
  const yours = Object.entries(counts)
    .sort(([a, m], [b, n]) => n - m || (a < b ? -1 : a > b ? 1 : 0))
    .flatMap(([key, count]) => {
      const { name, home } = site(key);
      return home === undefined ? [] : [{ site: key, name, home, count }];
    })
    .slice(0, YOUR_SITES);
  const mine = new Set(yours.map((s) => s.site));
  return { yours, popular: popular.filter((p) => !mine.has(p.site)) };
};
