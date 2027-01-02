// What one site's pages say that no rule by the shape of links can read.
// `site.ts` holds the one there is.

import type { Thing } from "./kinds.ts";

/** A list as a page shows it: its name, and what of it stands on the page. */
export interface PageList {
  readonly title: string;
  readonly things: ReadonlyArray<Thing>;
}

export interface SiteRule {
  /** Whether this rule is for pages at `host`. */
  readonly at: (host: string) => boolean;
  /** The one address of the video `url` names, on this site or beside another's player; none for any other link. */
  readonly video: (url: URL) => string | undefined;
  /** What `url`'s page is: about one video, a list of them, or neither. */
  readonly page: (url: URL) => "video" | "list" | "other";
  /** The box that stands for the page's player, which hides its video until it plays. */
  readonly box: (doc: Document, video?: Element) => HTMLElement | undefined;
  /** An advert plays in place of the video, so its length is another's. */
  readonly advert: (doc: Document) => boolean;
  /** What the site adds to the end of a page's title. */
  readonly name: string;
  /** The videos a page lists, and the list a video's page is watched in. */
  readonly listed: (doc: Document, url: URL) => ReadonlyArray<Thing>;
  readonly beside: (doc: Document, url: URL) => PageList | undefined;
}
