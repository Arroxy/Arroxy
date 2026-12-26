// YouTube's nodes as Arroxy's rows, from an allow-list of node types
// (ARCHITECTURE.md, Site pages): a type this module doesn't name is dropped
// and counted, so a node the library parses generically but doesn't name
// yet can be read by a fix here without waiting for a release of the
// library.  Shorts (all four shapes) and ad slots are never rows.  The
// nodes are the library's parsed objects, read by their `type` string and
// field names through `at`, never by class: a class is per loaded copy of
// the library.

import type { Named, Row } from "@arroxy/pages/reader";
import { ageIn } from "./ages.ts";
import { countIn } from "./counts.ts";

/** One field deep in a parsed node, or `undefined` where any step is missing. */
export const at = (node: unknown, ...path: ReadonlyArray<string | number>): unknown => {
  let v = node;
  for (const k of path) {
    if (v === null || typeof v !== "object") return undefined;
    v = (v as { readonly [k: string | number]: unknown })[k];
  }
  return v;
};
export const text = (
  node: unknown,
  ...path: ReadonlyArray<string | number>
): string | undefined => {
  const v = at(node, ...path);
  if (typeof v === "string") return v === "" ? undefined : v;
  const t = at(v, "text");
  return typeof t === "string" && t !== "" ? t : undefined;
};
export const num = (node: unknown, ...path: ReadonlyArray<string | number>): number | undefined => {
  const v = at(node, ...path);
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
};
const list = (node: unknown, ...path: ReadonlyArray<string | number>): ReadonlyArray<unknown> => {
  const v = at(node, ...path);
  return Array.isArray(v) ? v : [];
};
export const typeOf = (node: unknown): string | undefined => {
  const t = at(node, "type");
  return typeof t === "string" ? t : undefined;
};

/** "1:02:03" or "4:13" in seconds. */
export const clock = (written: string | undefined): number | undefined => {
  if (written === undefined || !/^\d{1,3}(?::\d{2}){1,2}$/.test(written)) return undefined;
  return written.split(":").reduce((s, p) => s * 60 + Number(p), 0);
};

const BASE = "https://www.youtube.com";
// An id the site gave is a link's part and reaches clients as a key, so one
// of a shape the site never gives is a node that failed to parse.
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const CHANNEL_ID = /^UC[A-Za-z0-9_-]{22}$/;
const LIST_ID = /^[A-Za-z0-9_-]{2,}$/;
export const isChannelId = (id: string) => CHANNEL_ID.test(id);
const checked = (re: RegExp, id: string) => {
  if (!re.test(id)) throw new Error(`an id of a shape the site doesn't give: ${id.slice(0, 40)}`);
  return id;
};
export const videoLink = (id: string) => `${BASE}/watch?v=${checked(VIDEO_ID, id)}`;
export const channelLink = (id: string) => `${BASE}/channel/${checked(CHANNEL_ID, id)}`;
export const playlistLink = (id: string) => `${BASE}/playlist?list=${checked(LIST_ID, id)}`;

const largest = (thumbs: unknown): string | undefined => {
  if (!Array.isArray(thumbs)) return undefined;
  let best: { url: string; w: number } | undefined;
  for (const t of thumbs) {
    const url = at(t, "url");
    const w = num(t, "width") ?? 0;
    if (typeof url === "string" && (best === undefined || w > best.w)) best = { url, w };
  }
  return best?.url;
};

const named = (author: unknown): Named | undefined => {
  const name = text(author, "name");
  if (name === undefined) return undefined;
  const id = text(author, "id");
  const avatar = largest(at(author, "thumbnails"));
  return {
    name,
    ...(id === undefined || !CHANNEL_ID.test(id) ? {} : { link: channelLink(id) }),
    ...(avatar === undefined ? {} : { avatar }),
  };
};

/** Nodes that are never rows and say nothing about a change: Shorts, shelves, chips, notices. */
const QUIET = new Set([
  "ContinuationItem",
  "ContinuationItemView",
  "ReelShelf",
  "ReelItem",
  "ShortsLockupView",
  "RichShelf",
  "RichSection",
  "ShelfRenderer",
  "Shelf",
  "HorizontalCardList",
  "ChipCloud",
  "RelatedChipCloud",
  "FeedNudge",
  "Message",
  "BackgroundPromo",
  "MerchandiseShelf",
  "ProductList",
  "TicketShelf",
  "SearchRefinementCard",
  "DidYouMean",
  "ShowingResultsFor",
  "HorizontalList",
  "VerticalList",
  "CommentsEntryPointHeader",
  "GridShelfView",
  "ChannelVideoPlayer",
]);
/** Nodes that hold rows: their contents are read in place. */
const HOLDERS = new Set([
  "ItemSection",
  "RichItem",
  "SectionList",
  "RichGrid",
  "Grid",
  "PlaylistVideoList",
]);

const isShort = (node: unknown): boolean => {
  const kind = at(node, "endpoint", "metadata", "page_type");
  return (
    kind === "WEB_PAGE_TYPE_SHORTS" ||
    at(node, "endpoint", "name") === "reelWatchEndpoint" ||
    at(node, "on_tap_endpoint", "name") === "reelWatchEndpoint"
  );
};

// What a lockup's metadata rows say, by their place, which is the same in
// every language: the library gives them as plain text with no field names.
export const rowsSaid = (metadata: unknown): ReadonlyArray<ReadonlyArray<string>> =>
  list(metadata, "metadata_rows")
    .map((row) =>
      list(row, "metadata_parts").flatMap((p) => {
        const t = text(p, "text");
        return t === undefined ? [] : [t];
      }),
    )
    .filter((row) => row.length > 0);

/**
 * A channel's subscribers, from its own rows: its handle, then its subscribers
 * and its videos.  One figure alone may be either, so it is none.
 */
export const subscribersIn = (
  rows: ReadonlyArray<ReadonlyArray<string>>,
  language: string,
): number | undefined => {
  const said = rows.flat();
  const handle = said.findIndex((p) => p.startsWith("@"));
  return handle < 0 || said.length < handle + 3 ? undefined : countIn(language, said[handle + 1]);
};

/** A node that is deliberately no row (a Short, a Mix), apart from `undefined`, a mapped node that gave none. */
const DROPPED = "dropped" as const;
type Made = Row | typeof DROPPED | undefined;

const ofVideo = (n: unknown, language: string, channelOf?: Named): Made => {
  const id = text(n, "video_id") ?? text(n, "id");
  const title = text(n, "title");
  if (isShort(n)) return DROPPED;
  if (id === undefined || title === undefined) return undefined;
  const live = at(n, "is_live") === true;
  const upcoming = at(n, "is_upcoming") === true || at(n, "upcoming") instanceof Date;
  const length =
    num(n, "duration", "seconds") ?? num(n, "length", "seconds") ?? clock(text(n, "length_text"));
  const views = countIn(
    language,
    text(n, "view_count") ?? text(n, "short_view_count") ?? text(n, "views"),
  );
  const published = text(n, "published");
  const age = live || upcoming ? undefined : ageIn(language, published);
  const thumbnail = largest(at(n, "thumbnails"));
  const channel = named(at(n, "author")) ?? channelOf;
  return {
    kind: live ? "live" : upcoming ? "upcoming" : "video",
    link: videoLink(id),
    title,
    ...(channel === undefined ? {} : { channel }),
    ...(length === undefined || length === 0 ? {} : { length }),
    ...(published === undefined ? {} : { published }),
    ...(age === undefined ? {} : { age }),
    ...(views === undefined ? {} : { views }),
    ...(thumbnail === undefined ? {} : { thumbnail }),
  };
};

const ofLockup = (n: unknown, language: string, channelOf?: Named): Made => {
  const id = text(n, "content_id");
  const type = text(n, "content_type");
  const title = text(n, "metadata", "title");
  if (id === undefined || title === undefined) return undefined;
  const image = at(n, "content_image");
  const primary = at(image, "primary_thumbnail") ?? image;
  const thumbnail = largest(at(primary, "image"));
  const badges = list(primary, "overlays").flatMap((o) => list(o, "badges"));
  const said = badges.flatMap((b) => text(b, "text") ?? []);
  const rows = rowsSaid(at(n, "metadata", "metadata"));
  const avatar = largest(at(n, "metadata", "image", "avatar", "image"));
  // On no channel's own page, a row before the others names whose it is.
  const who = rows.length > 1 ? rows[0]![0] : undefined;
  const from: Named | undefined =
    channelOf ??
    (who === undefined ? undefined : { name: who, ...(avatar === undefined ? {} : { avatar }) });
  if (type === "VIDEO") {
    const live = badges.some((b) => text(b, "badge_style")?.endsWith("_LIVE") === true);
    const length = said.map(clock).find((l) => l !== undefined);
    // One still to come has a badge that says so where others have their length.
    const upcoming = !live && length === undefined && said.length > 0;
    // Its views, then when it came out; one on now says who watches, and one to
    // come who waits, then when it starts.
    const facts = rows.at(-1) ?? [];
    const published = live ? undefined : facts.at(-1);
    const age = live || upcoming ? undefined : ageIn(language, published);
    const views = live || upcoming || facts.length < 2 ? undefined : countIn(language, facts[0]);
    return {
      kind: live ? "live" : upcoming ? "upcoming" : "video",
      link: videoLink(id),
      title,
      ...(from === undefined ? {} : { channel: from }),
      ...(length === undefined ? {} : { length }),
      ...(published === undefined ? {} : { published }),
      ...(age === undefined ? {} : { age }),
      ...(views === undefined ? {} : { views }),
      ...(thumbnail === undefined ? {} : { thumbnail }),
    };
  }
  if (type === "PLAYLIST" || type === "PODCAST") {
    if (/^(RD|LL|WL)/.test(id)) return DROPPED;
    // Its badge: "12 videos".
    const count = said.map((t) => countIn(language, t)).find((c) => c !== undefined);
    return {
      kind: "playlist",
      link: playlistLink(id),
      title,
      ...(type === "PODCAST" ? { podcast: true as const } : {}),
      ...(from === undefined ? {} : { channel: from }),
      ...(count === undefined ? {} : { count }),
      ...(thumbnail === undefined ? {} : { thumbnail }),
    };
  }
  if (type === "CHANNEL") {
    const count = subscribersIn(rows, language);
    return {
      kind: "channel",
      link: channelLink(id),
      title,
      ...(count === undefined ? {} : { count }),
      ...(avatar === undefined ? {} : { thumbnail: avatar }),
    };
  }
  return DROPPED;
};

const ofChannel = (n: unknown, language: string): Made => {
  const id = text(n, "id") ?? text(n, "author", "id");
  const title = text(n, "author", "name");
  if (id === undefined || title === undefined) return undefined;
  // The site puts the handle where its subscribers were, and them where its
  // videos were.
  const first = text(n, "subscriber_count") ?? text(n, "short_byline");
  const count = countIn(language, first?.startsWith("@") === true ? text(n, "video_count") : first);
  const thumbnail = largest(at(n, "author", "thumbnails"));
  const description = text(n, "description_snippet");
  return {
    kind: "channel",
    link: channelLink(id),
    title,
    ...(count === undefined ? {} : { count }),
    ...(thumbnail === undefined ? {} : { thumbnail }),
    ...(description === undefined ? {} : { description }),
  };
};

const ofPlaylist = (n: unknown, language: string): Made => {
  const id = text(n, "id");
  const title = text(n, "title");
  if (id !== undefined && /^(RD|LL|WL)/.test(id)) return DROPPED;
  if (id === undefined || title === undefined) return undefined;
  const channel = named(at(n, "author"));
  const count = countIn(language, text(n, "video_count") ?? text(n, "video_count_short"));
  const thumbnail = largest(at(n, "thumbnails"));
  return {
    kind: "playlist",
    link: playlistLink(id),
    title,
    ...(channel === undefined ? {} : { channel }),
    ...(count === undefined ? {} : { count }),
    ...(thumbnail === undefined ? {} : { thumbnail }),
  };
};

const ofShort = (n: unknown, language: string): Made => {
  const id = text(n, "on_tap_endpoint", "payload", "videoId") ?? text(n, "video_id");
  const title = text(n, "overlay_metadata", "primary_text") ?? text(n, "headline");
  if (id === undefined || title === undefined) return undefined;
  const views = countIn(language, text(n, "overlay_metadata", "secondary_text"));
  const thumbnail = largest(at(n, "thumbnail")) ?? largest(at(n, "thumbnails"));
  return {
    kind: "video",
    link: videoLink(id),
    title,
    ...(views === undefined ? {} : { views }),
    ...(thumbnail === undefined ? {} : { thumbnail }),
  };
};

/**
 * The node types this module turns into rows, which the parser's `typecheck`
 * and `parse` events are counted for: a failure of one of these is a page
 * partly read.
 */
export const MAPPED = new Set([
  "Video",
  "GridVideo",
  "CompactVideo",
  "PlaylistVideo",
  "LockupView",
  "Channel",
  "GridChannel",
  "Playlist",
  "GridPlaylist",
]);

/** What reading a list of nodes found. */
export interface Found {
  rows: Array<Row>;
  next?: string;
  /** Mapped nodes that threw. */
  unread: number;
  /** Types dropped for want of a mapping. */
  unknown: Array<string>;
}

/**
 * The rows of `nodes`, in order, with the page's continuation token where
 * one ends them.  `shorts`: this is a channel's Shorts tab, where a Short
 * is a row.  `channelOf`: whose page it is, for rows that name no channel.
 * `language`: the page's, which its counts are written in.
 */
export const rowsOf = (
  nodes: ReadonlyArray<unknown>,
  language: string,
  options: { readonly shorts?: boolean; readonly channelOf?: Named } = {},
): Found => {
  const found: Found = { rows: [], unread: 0, unknown: [] };
  const visit = (n: unknown): void => {
    const type = typeOf(n);
    if (n === null || n === undefined || type === undefined) return;
    if (type === "ContinuationItem" || type === "ContinuationItemView") {
      const token = at(n, "endpoint", "payload", "token");
      const into = at(n, "endpoint", "metadata", "api_url");
      if (typeof token === "string" && typeof into === "string")
        found.next = `/${into.replace(/^\//, "")}\n${token}`;
      return;
    }
    if (HOLDERS.has(type)) {
      const inside = at(n, "contents") ?? at(n, "content") ?? at(n, "videos");
      if (Array.isArray(inside)) inside.forEach(visit);
      else visit(inside);
      return;
    }
    if (type === "ShortsLockupView" || type === "ReelItem") {
      if (options.shorts === true) push(() => ofShort(n, language));
      return;
    }
    if (QUIET.has(type)) return;
    switch (type) {
      case "Video":
      case "GridVideo":
      case "CompactVideo":
      case "PlaylistVideo":
        return push(() => ofVideo(n, language, options.channelOf));
      case "LockupView":
        if (text(n, "content_type") === "SHORT") {
          if (options.shorts === true) push(() => ofShort(n, language));
          return;
        }
        return push(() => ofLockup(n, language, options.channelOf));
      case "Channel":
      case "GridChannel":
        return push(() => ofChannel(n, language));
      case "Playlist":
      case "GridPlaylist":
        return push(() => ofPlaylist(n, language));
      default:
        found.unknown.push(type);
    }
  };
  const push = (make: () => Made) => {
    try {
      const row = make();
      if (row === undefined) found.unread++;
      else if (row !== DROPPED) found.rows.push(row);
    } catch {
      found.unread++;
    }
  };
  nodes.forEach(visit);
  return found;
};

export const listOf = list;
