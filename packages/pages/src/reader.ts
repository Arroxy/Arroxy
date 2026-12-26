// A site's reader: what a site shows at an address for a person to browse,
// read as data (ARCHITECTURE.md, Site pages).  One reader per site, in a
// package of its own, as an engine is; Sites asks it and owns the rest:
// the route, the pacing, the cooldowns and the cache.  A reader is anonymous
// and gets no sign-in, site key or tool, only the route's own HTTP client,
// so a page that needs an account is a look-up's, never a read's.

import type { Effect } from "effect";
import type { HttpClient, HttpClientError } from "effect/http";

/** What a page is. */
export type PageKind = "search" | "channel" | "playlist" | "watch";

/** A search's filters, as the site offers them. */
export interface SearchFilters {
  readonly type?: "video" | "channel" | "playlist";
  readonly uploaded?: "today" | "week" | "month" | "year";
  readonly duration?: "under_3" | "3_to_20" | "over_20";
  readonly features?: ReadonlyArray<
    "live" | "4k" | "hd" | "subtitles" | "creative_commons" | "hdr"
  >;
  readonly order?: "relevance" | "popularity";
}

/** Why an address has no page: the path names none, or it is of a kind no reader has. */
export type NoPage = "no_page" | "music" | "short";

/**
 * `recognize`'s answer, from the address alone, with no request: the page's
 * canonical address, which keys it, and for a search its words and filters.
 */
export type Recognized =
  | {
      readonly viewable: true;
      readonly kind: PageKind;
      readonly canonical: string;
      readonly search?: { readonly words: string; readonly filters: SearchFilters };
    }
  | { readonly viewable: false; readonly reason: NoPage };

/** A person, channel or list a row or header names. */
export interface Named {
  readonly name: string;
  readonly link?: string;
  readonly avatar?: string;
}

export type RowKind = "video" | "live" | "upcoming" | "channel" | "playlist";

/**
 * One row of a page: a link with what the site shows of it.  Never an offer:
 * what is downloaded or played goes through a look-up.  Counts are numbers;
 * `published` is the site's own words ("3 weeks ago"), the only date a list
 * row gives, and `age` how many seconds ago they say, to their unit, where the
 * video is out and they do.  Every text field is the site's.
 */
export interface Row {
  readonly kind: RowKind;
  readonly link: string;
  readonly title: string;
  readonly channel?: Named;
  readonly length?: number;
  readonly published?: string;
  readonly age?: number;
  readonly views?: number;
  readonly thumbnail?: string;
  /** A playlist's videos, a channel's subscribers. */
  readonly count?: number;
  readonly description?: string;
  /** The site calls the list a podcast. */
  readonly podcast?: true;
}

export interface Chapter {
  readonly title: string;
  readonly start: number;
}

/** The top of a page, by its kind, in Arroxy's terms. */
export type Header =
  | {
      readonly kind: "search";
      readonly words: string;
      readonly filters: SearchFilters;
      readonly estimated?: number;
    }
  | {
      readonly kind: "channel";
      readonly title: string;
      /** The channel's own address, by its id. */
      readonly link: string;
      readonly handle?: string;
      readonly avatar?: string;
      readonly subscribers?: number;
      readonly description?: string;
      readonly tab: string;
      /** The tabs the channel has, as their path segments. */
      readonly tabs: ReadonlyArray<string>;
    }
  | {
      readonly kind: "playlist";
      readonly title: string;
      readonly owner?: Named;
      readonly count?: number;
      readonly updated?: string;
      readonly description?: string;
    }
  | {
      readonly kind: "watch";
      readonly title: string;
      readonly channel?: Named;
      readonly published?: string;
      readonly views?: number;
      readonly description?: string;
      readonly chapters: ReadonlyArray<Chapter>;
      readonly live: boolean;
      /** An upcoming premiere or stream's start, as the site words it. */
      readonly starts?: string;
    };

/**
 * One read of a page: its first read has `header`; the rows follow in order
 * and `next` is the token that reads the rows after them (a page's own
 * continuation, valid only in the daemon's life).  `unread`: mapped nodes that
 * failed to parse, which Sites reports as the page partly read; `unknown`:
 * the node types the reader dropped because it maps none of them, counted
 * for the nightly canary.
 */
export interface PageRead {
  readonly header?: Header;
  readonly rows: ReadonlyArray<Row>;
  readonly next?: string;
  readonly unread: number;
  readonly unknown: ReadonlyArray<string>;
}

/** The order a watch page's comments are read in. */
export type CommentSort = "top" | "newest";

/**
 * A comment of a watch page as the site shows it; every text field is the
 * site's.  `link` opens the video at the comment; `published` is the
 * site's words ("3 days ago"); `replies` counts its replies, which a read of
 * the comments doesn't give.
 */
export interface Comment {
  readonly id: string;
  readonly link: string;
  readonly author: Named;
  readonly text: string;
  readonly published?: string;
  readonly likes?: number;
  readonly replies?: number;
  /** Pinned by the video's channel. */
  readonly pinned: boolean;
  /** Hearted by the video's channel. */
  readonly hearted: boolean;
}

/**
 * One read of a watch page's comments, as `PageRead` is of its rows: `next`
 * reads the ones after them; `off`: the video's channel turned its
 * comments off, and there are none; `count`: how many comments the site
 * says the video has, its replies counted, which a first read gives where
 * the site shows it.
 */
export interface CommentsRead {
  readonly comments: ReadonlyArray<Comment>;
  readonly next?: string;
  readonly count?: number;
  readonly off?: true;
  readonly unread: number;
  readonly unknown: ReadonlyArray<string>;
}

/** Why a read didn't give a page, as the reader knows it. */
export type PageFailure =
  /** HTTP 403 or 429: the site refuses this connection. `after`: its Retry-After, in seconds. */
  | { readonly _tag: "refused"; readonly status: 403 | 429; readonly after?: number }
  /** An answer the site didn't mark that held nothing it should: rate limiting, as far as known. */
  | { readonly _tag: "empty" }
  /** The page's own alert: removed, terminated, or private as seen anonymously. */
  | { readonly _tag: "gone"; readonly text: string }
  /** The site changed the page: the reader's version and what broke. */
  | { readonly _tag: "unreadable"; readonly version: string; readonly why: string }
  /** The route failed. */
  | { readonly _tag: "network"; readonly cause: HttpClientError.HttpClientError };

export interface Reader {
  /** The site it reads, as the site rules name it. */
  readonly site: string;
  /** The reader's own version, which `unreadable` reports. */
  readonly version: string;
  readonly recognize: (address: string) => Recognized;
  /**
   * Reads `canonical` (a `recognize`d address), or the rows after `token`, in
   * `language` where the user picked one for titles, by the site's own code.
   * Every request goes through `http`, anonymous, and none through any
   * other path.
   */
  readonly read: (
    canonical: string,
    token: string | undefined,
    http: HttpClient.HttpClient,
    language?: string,
  ) => Effect.Effect<PageRead, PageFailure>;
  /**
   * The comments of the watch page at `canonical`, in `sort`'s order, or
   * the ones after `token`, through `http` as `read`.
   */
  readonly comments: (
    canonical: string,
    sort: CommentSort,
    token: string | undefined,
    http: HttpClient.HttpClient,
  ) => Effect.Effect<CommentsRead, PageFailure>;
  /** The address `suggestions` asks, on a host of its own where the site has one. */
  readonly suggestionsFrom: string;
  /** What the site's search box suggests for `words` typed so far, best first, through `http`. */
  readonly suggestions: (
    words: string,
    http: HttpClient.HttpClient,
  ) => Effect.Effect<ReadonlyArray<string>, PageFailure>;
}
