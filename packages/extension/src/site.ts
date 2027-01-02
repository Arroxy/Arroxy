// YouTube's pages.  Its links are read by `@arroxy/youtube-links`, as the
// core reads them.

import { parseYoutubeLink } from "@arroxy/youtube-links/links";
import type { Thing } from "./kinds.ts";
import type { PageList, SiteRule } from "./siteRule.ts";
import { one, secondsIn, stamp } from "./page/words.ts";

const watch = (id: string) => `https://www.youtube.com/watch?v=${id}`;
const videoOf = (url: URL): string | undefined => {
  const page = /(^|\.)youtube-nocookie\.com$/.test(url.hostname)
    ? parseYoutubeLink(`https://www.youtube.com${url.pathname}`)?.page
    : parseYoutubeLink(url)?.page;
  return page?.page === "video" && page.video !== undefined ? watch(page.video) : undefined;
};

const WATCH = "a[href*='watch?v=']";
const linkIn = (a: Element): URL | undefined => {
  const href = (a as HTMLAnchorElement).href;
  return typeof href === "string" ? (URL.parse(href) ?? undefined) : undefined;
};
const stampIn = (el: Element): string | undefined => {
  for (const x of el.querySelectorAll("*")) {
    const words = one(x.textContent);
    // A link to a moment is a chapter's.
    if (x.childElementCount === 0 && stamp.test(words) && !x.closest("a[href*='&t=']"))
      return words;
  }
  return undefined;
};
/** The videos the page links to, each once, with the title and length its row says. */
const linked = (doc: Document, want: (u: URL) => boolean): ReadonlyArray<Thing> => {
  const by = new Map<string, { title: string; secs?: number }>();
  for (const a of doc.querySelectorAll(WATCH)) {
    const u = linkIn(a);
    // An advert isn't what the page lists.
    if (!u || !want(u) || u.searchParams.has("t") || a.closest("ytd-ad-slot-renderer")) continue;
    const link = videoOf(u);
    if (link === undefined) continue;
    const was = by.get(link) ?? { title: "" };
    // The length lies on the picture; a playlist's row has it beside the link.
    let time = was.secs === undefined ? stampIn(a) : undefined;
    for (let el = a.parentElement, i = 0; el && i < 5 && !time && !was.secs; i++) {
      const inside = [...el.querySelectorAll(WATCH)].map((x) => {
        const to = linkIn(x);
        return to && videoOf(to);
      });
      if (new Set(inside).size > 1) break;
      time = stampIn(el);
      el = el.parentElement;
    }
    const said =
      one(a.getAttribute("title")) ||
      one(a.querySelector("[title]")?.getAttribute("title")) ||
      one(a.querySelector("h3, #video-title")?.textContent) ||
      one(a.textContent);
    const title = stamp.test(said) || /^\d+$/.test(said) ? "" : said;
    const secs = was.secs ?? (time === undefined ? undefined : secondsIn(time));
    by.set(link, {
      title: title.length > was.title.length ? title : was.title,
      ...(secs === undefined ? {} : { secs }),
    });
  }
  return [...by].flatMap(([link, x]) => (x.title ? [{ link, kind: "video" as const, ...x }] : []));
};
const inList = (list: string) => (u: URL) => u.searchParams.get("list") === list;

export const site: SiteRule = {
  at: (host) => /(^|\.)youtube\.com$/.test(host),
  video: videoOf,
  page: (url) => {
    const page = parseYoutubeLink(url)?.page;
    return page?.page === "video" && page.video !== undefined
      ? "video"
      : page?.page === "playlist"
        ? "list"
        : "other";
  },
  box: (doc, video) =>
    video === undefined
      ? (doc.querySelector<HTMLElement>("#movie_player") ?? undefined)
      : (video.closest<HTMLElement>("#movie_player") ?? undefined),
  advert: (doc) => doc.querySelector(".ad-showing") !== null,
  name: "YouTube",
  listed: (doc, url) => {
    const list = url.searchParams.get("list");
    return linked(doc, list === null ? () => true : inList(list));
  },
  beside: (doc, url): PageList | undefined => {
    const list = url.searchParams.get("list");
    const things = list === null ? [] : linked(doc, inList(list));
    return things.length > 1 ? { title: "", things } : undefined;
  },
};
