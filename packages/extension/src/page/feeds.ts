// Two large sites whose feeds say a post's address nowhere that the rule in
// `own.ts` can read it.  They may change their pages any day: then their posts
// are as any other site's.

import { up } from "./tree.ts";

interface Feed {
  /** The link of a video that the site's own player numbers. */
  readonly numbered?: (p: Element) => string | undefined;
  /** Of a post's links to single things, the one that names the post itself. */
  readonly posts?: (links: ReadonlyArray<HTMLAnchorElement>) => ReadonlyArray<HTMLAnchorElement>;
}

/** TikTok's feed links to the one who made a video, and its player carries the video's number. */
const numbered = (p: Element): string | undefined => {
  let id: string | undefined;
  for (let at: Element | null = p; at; at = up(at)) {
    id ??= /(?:^|-)(\d{17,20})$/.exec(at.id)?.[1];
    const who =
      id === undefined
        ? undefined
        : [...at.querySelectorAll<HTMLAnchorElement>("a[href]")].find((a) =>
            /^\/@[^/]+\/?$/.test(a.pathname),
          );
    if (who) return `${who.origin}${who.pathname.replace(/\/$/, "")}/video/${id}`;
  }
  return undefined;
};
/** X's newer pages mark no time, and name the post itself before what it speaks of. */
const posts: Feed["posts"] = (links) =>
  links.filter((a) => /^\/[^/]+\/status\/\d+\/?$/.test(a.pathname)).slice(0, 1);

export const feedOf = (host: string): Feed =>
  /(^|\.)tiktok\.com$/.test(host)
    ? { numbered }
    : /(^|\.)(x|twitter)\.com$/.test(host)
      ? { posts }
      : {};
