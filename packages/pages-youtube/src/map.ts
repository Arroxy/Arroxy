// YouTube's nodes as Arroxy's rows, from an allow-list of node types
// (ARCHITECTURE.md, Site pages): a type this module doesn't name is dropped
// and counted, so a node the library parses generically but doesn't name
// yet can be read by a fix here without waiting for a release of the
// library.  Shorts (all four shapes) and ad slots are never rows.  The
// nodes are the library's parsed objects, read by their `type` string and
// field names through `at`, never by class: a class is per loaded copy of
// the library.

import type { Named, Row } from "@arroxy/pages/reader";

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

/** A count as the site writes it: "107,902 views", "21.5M subscribers", "No views". */
export const countOf = (written: string | undefined): number | undefined => {
  if (written === undefined) return undefined;
  if (/^no\b/i.test(written)) return 0;
  const m = /([\d.,]+)\s*([KMB])?/i.exec(written);
  if (m === null) return undefined;
  const n = Number(m[1]!.replace(/,/g, ""));
  if (!Number.isFinite(n)) return undefined;
  const scale = { K: 1e3, M: 1e6, B: 1e9 }[(m[2] ?? "").toUpperCase() as "K" | "M" | "B"] ?? 1;
  return Math.round(n * scale);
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

// What a metadata row's text parts say, by their wording: the library gives
// them as a flat list of strings with no field names.
const partsOf = (metadata: unknown): ReadonlyArray<string> =>
  list(metadata, "metadata_rows").flatMap((row) =>
    list(row, "metadata_parts").flatMap((p) => {
      const t = text(p, "text");
      return t === undefined ? [] : [t];
    }),
  );
const AGE =
  /\b(ago|streamed|premiered|premieres|scheduled|watching)\b|^\d+\s+(second|minute|hour|day|week|month|year)/i;
const VIEWS = /\bviews?\b|\bwatching\b/i;

/** A node that is deliberately no row (a Short, a Mix), apart from `undefined`, a mapped node that gave none. */
const DROPPED = "dropped" as const;
type Made = Row | typeof DROPPED | undefined;

const ofVideo = (n: unknown, channelOf?: Named): Made => {
  const id = text(n, "video_id") ?? text(n, "id");
  const title = text(n, "title");
  if (isShort(n)) return DROPPED;
  if (id === undefined || title === undefined) return undefined;
  const live = at(n, "is_live") === true;
  const upcoming = at(n, "is_upcoming") === true || at(n, "upcoming") instanceof Date;
  const length =
    num(n, "duration", "seconds") ?? num(n, "length", "seconds") ?? clock(text(n, "length_text"));
  const views = countOf(text(n, "view_count") ?? text(n, "short_view_count") ?? text(n, "views"));
  const published = text(n, "published");
  const thumbnail = largest(at(n, "thumbnails"));
  const channel = named(at(n, "author")) ?? channelOf;
  return {
    kind: live ? "live" : upcoming ? "upcoming" : "video",
    link: videoLink(id),
    title,
    ...(channel === undefined ? {} : { channel }),
    ...(length === undefined || length === 0 ? {} : { length }),
    ...(published === undefined ? {} : { published }),
    ...(views === undefined ? {} : { views }),
    ...(thumbnail === undefined ? {} : { thumbnail }),
  };
};

const ofLockup = (n: unknown, channelOf?: Named): Made => {
  const id = text(n, "content_id");
  const type = text(n, "content_type");
  const title = text(n, "metadata", "title");
  if (id === undefined || title === undefined) return undefined;
  const image = at(n, "content_image");
  const primary = at(image, "primary_thumbnail") ?? image;
  const thumbnail = largest(at(primary, "image"));
  const badges = list(primary, "overlays").flatMap((o) => list(o, "badges"));
  const badge = (re: RegExp) =>
    badges.map((b) => text(b, "text")).find((t) => t !== undefined && re.test(t));
  const parts = partsOf(at(n, "metadata", "metadata"));
  const avatar = largest(at(n, "metadata", "image", "avatar", "image"));
  const who = text(n, "metadata", "image", "a11y_label")?.replace(/^Go to channel /, "");
  const from: Named | undefined =
    who !== undefined ? { name: who, ...(avatar === undefined ? {} : { avatar }) } : channelOf;
  if (type === "VIDEO") {
    const views = parts.find((p) => VIEWS.test(p) && !/watching/i.test(p));
    const live =
      badges.some((b) => /^live$/i.test(text(b, "text") ?? "")) ||
      parts.some((p) => /watching/i.test(p));
    const published = parts.find((p) => AGE.test(p) && !/watching/i.test(p));
    const clockText = badge(/^\d{1,3}(?::\d{2}){1,2}$/);
    const length = clock(clockText);
    const channel = parts.find((p) => p !== views && p !== published && !/watching/i.test(p));
    const upcoming = parts.some((p) => /^(premieres|scheduled)/i.test(p));
    return {
      kind: live ? "live" : upcoming ? "upcoming" : "video",
      link: videoLink(id),
      title,
      ...(from !== undefined
        ? { channel: from }
        : channel === undefined
          ? {}
          : { channel: { name: channel } }),
      ...(length === undefined ? {} : { length }),
      ...(published === undefined ? {} : { published }),
      ...(views === undefined ? {} : { views: countOf(views)! }),
      ...(thumbnail === undefined ? {} : { thumbnail }),
    };
  }
  if (type === "PLAYLIST" || type === "PODCAST") {
    if (/^(RD|LL|WL)/.test(id)) return DROPPED;
    const count = badges
      .map((b) => text(b, "text"))
      .find((t) => t !== undefined && /\bvideos?\b|\bepisodes?\b/i.test(t));
    const n2 = countOf(count);
    return {
      kind: "playlist",
      link: playlistLink(id),
      title,
      ...(type === "PODCAST" ? { podcast: true as const } : {}),
      ...(from === undefined ? {} : { channel: from }),
      ...(n2 === undefined ? {} : { count: n2 }),
      ...(thumbnail === undefined ? {} : { thumbnail }),
    };
  }
  if (type === "CHANNEL") {
    const subs = parts.find((p) => /subscribers?/i.test(p));
    const count = countOf(subs);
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

const ofChannel = (n: unknown): Made => {
  const id = text(n, "id") ?? text(n, "author", "id");
  const title = text(n, "author", "name");
  if (id === undefined || title === undefined) return undefined;
  const count = countOf(text(n, "subscriber_count") ?? text(n, "short_byline"));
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

const ofPlaylist = (n: unknown): Made => {
  const id = text(n, "id");
  const title = text(n, "title");
  if (id !== undefined && /^(RD|LL|WL)/.test(id)) return DROPPED;
  if (id === undefined || title === undefined) return undefined;
  const channel = named(at(n, "author"));
  const count = countOf(text(n, "video_count") ?? text(n, "video_count_short"));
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

const ofShort = (n: unknown): Made => {
  const id = text(n, "on_tap_endpoint", "payload", "videoId") ?? text(n, "video_id");
  const title = text(n, "overlay_metadata", "primary_text") ?? text(n, "headline");
  if (id === undefined || title === undefined) return undefined;
  const views = countOf(text(n, "overlay_metadata", "secondary_text"));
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
 */
export const rowsOf = (
  nodes: ReadonlyArray<unknown>,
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
      if (options.shorts === true) push(() => ofShort(n));
      return;
    }
    if (QUIET.has(type)) return;
    switch (type) {
      case "Video":
      case "GridVideo":
      case "CompactVideo":
      case "PlaylistVideo":
        return push(() => ofVideo(n, options.channelOf));
      case "LockupView":
        if (text(n, "content_type") === "SHORT") {
          if (options.shorts === true) push(() => ofShort(n));
          return;
        }
        return push(() => ofLockup(n, options.channelOf));
      case "Channel":
      case "GridChannel":
        return push(() => ofChannel(n));
      case "Playlist":
      case "GridPlaylist":
        return push(() => ofPlaylist(n));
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
