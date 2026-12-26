// One read of a YouTube page through a session: the requests the page
// takes, the library's parse of each answer, and the page as the reader's
// interface gives it.  Browsing never calls the library's `getInfo` or
// `getBasicInfo`, which ask `/player`, the endpoint YouTube bot-checks: a
// watch page is read from `/next` alone.

import type {
  Comment,
  CommentSort,
  CommentsRead,
  Header,
  Named,
  PageRead,
  SearchFilters,
} from "@arroxy/pages/reader";
import { Parser, YT, YTNodes, type Innertube } from "youtubei.js";
import { countIn } from "./counts.ts";
import { decodeFilters, encodeFilters } from "./filters.ts";
import {
  at,
  channelLink,
  isChannelId,
  listOf,
  MAPPED,
  num,
  rowsOf,
  rowsSaid,
  subscribersIn,
  text,
  typeOf,
  type Found,
} from "./map.ts";

/** The page's own alert: removed, terminated, or private as seen anonymously. */
export class Gone extends Error {
  readonly alert: string;
  constructor(alert: string) {
    super(alert);
    this.alert = alert;
  }
}
/** An answer that held nothing it should have. */
export class Empty extends Error {}

/** A parser event, as the library gives it to its error handler. */
interface ParserEvent {
  readonly classname: string;
  readonly error_type: string;
}
// The library's parser error handler is one for the whole process; reads
// count into the bracket of the parse that is running, which is synchronous,
// so no read's events land in another's.
let bracket: Array<ParserEvent> | undefined;
let installed = false;
const install = () => {
  if (installed) return;
  installed = true;
  Parser.setParserErrorHandler((e: ParserEvent) => {
    bracket?.push(e);
  });
};

/** A parse of one answer, with the failures of the nodes this reader maps. */
const parsed = (json: unknown): { readonly page: Parsed; readonly failed: number } => {
  install();
  const events: Array<ParserEvent> = [];
  bracket = events;
  try {
    const page = Parser.parseResponse(json as never) as unknown as Parsed;
    return {
      page,
      failed: events.filter(
        (e) =>
          (e.error_type === "parse" || e.error_type === "typecheck") && MAPPED.has(e.classname),
      ).length,
    };
  } finally {
    bracket = undefined;
  }
};
type Parsed = { readonly [k: string]: unknown };

/** Channel ids by the path their address names them by, kept by a reader for its life. */
export type Ids = Map<string, string>;

const TABS = {
  videos: "EgZ2aWRlb3PyBgQKAjoA",
  shorts: "EgZzaG9ydHPyBgUKA5oBAA%3D%3D",
  streams: "EgdzdHJlYW1z8gYECgJ6AA%3D%3D",
  playlists: "EglwbGF5bGlzdHPyBgQKAkIA",
  podcasts: "Eghwb2RjYXN0c_IGBQoDugEA",
  releases: "EghyZWxlYXNlc_IGBQoDsgEA",
} as const;
export type Tab = keyof typeof TABS;
export const isTab = (s: string): s is Tab => Object.hasOwn(TABS, s);

const call = async (yt: Innertube, path: string, args: { readonly [k: string]: unknown }) => {
  // Without `parse`, the library hands back the answer's JSON, which is
  // parsed here, in a bracket of its own (see `parsed`).
  const res = (await yt.actions.execute(path, args as never)) as unknown as {
    readonly data: unknown;
  };
  return parsed(res.data);
};

/** The language a session asks the site's pages in. */
const languageOf = (yt: Innertube): string => yt.session.context.client.hl;

/** What a parsed response holds under `key`: the library wraps a page's one node as a result with `item()`. */
const itemOf = (page: unknown, key: string): unknown => {
  const v = at(page, key);
  const f = at(v, "item");
  return typeof f === "function" ? (f as () => unknown).call(v) : v;
};

const alertOf = (page: Parsed): string | undefined => {
  const alert = listOf(page, "alerts").find((a) => at(a, "alert_type") === "ERROR");
  return alert === undefined ? undefined : (text(alert, "text") ?? "unavailable");
};

// Rows from a continuation's answer: what its actions append.
const appended = (page: Parsed): ReadonlyArray<unknown> =>
  [
    ...listOf(page, "on_response_received_actions"),
    ...listOf(page, "on_response_received_commands"),
    ...listOf(page, "on_response_received_endpoints"),
  ].flatMap((a) => listOf(a, "contents"));

const continued = async (
  yt: Innertube,
  token: string,
  options: Parameters<typeof rowsOf>[2],
): Promise<PageRead> => {
  // `path`, the continuation, and for a channel's tab whose page it is.
  const [path = "", continuation = "", whose] = token.split("\n");
  if (!/^\/(browse|search|next)$/.test(path) || continuation === "")
    throw new Error("a token this reader didn't give");
  const channelOf = whose === undefined ? undefined : (JSON.parse(whose) as Named);
  const { page, failed } = await call(yt, path, { continuation });
  return done(
    rowsOf(appended(page), languageOf(yt), {
      ...options,
      ...(channelOf === undefined ? {} : { channelOf }),
    }),
    failed,
    undefined,
  );
};

const done = (found: Found, failed: number, header: Header | undefined): PageRead => ({
  ...(header === undefined ? {} : { header }),
  rows: found.rows,
  ...(found.next === undefined ? {} : { next: found.next }),
  unread: found.unread + failed,
  unknown: found.unknown,
});

// ---- Search.

const readSearch = async (
  yt: Innertube,
  words: string,
  filters: SearchFilters,
  sp: string | undefined,
  token: string | undefined,
): Promise<PageRead> => {
  if (token !== undefined) return continued(yt, token, {});
  const params = sp ?? encodeFilters(filters);
  const { page, failed } = await call(yt, "/search", {
    query: words,
    ...(params === undefined ? {} : { params: encodeURIComponent(params) }),
  });
  const list = (
    page["contents_memo"] as
      | { getType: (...c: ReadonlyArray<unknown>) => ReadonlyArray<unknown> }
      | undefined
  )?.getType(YTNodes.SectionList)?.[0];
  if (list === undefined) throw new Empty("No contents found in search response");
  const estimated = num(page, "estimated_results");
  return done(rowsOf(listOf(list, "contents"), languageOf(yt)), failed, {
    kind: "search",
    words,
    filters,
    ...(estimated === undefined ? {} : { estimated }),
  });
};

// ---- Channel.

/** A channel's id from the path its address names it by (`@handle`, `c/name`, `user/name`). */
const channelId = async (yt: Innertube, ids: Ids, path: string): Promise<string> => {
  const have = ids.get(path);
  if (have !== undefined) return have;
  const endpoint = await yt.resolveURL(`https://www.youtube.com/${path}`);
  const id = at(endpoint, "payload", "browseId");
  if (typeof id !== "string" || !isChannelId(id)) throw new Gone("This channel doesn't exist");
  if (ids.size > 500) ids.clear();
  ids.set(path, id);
  return id;
};

const readChannel = async (
  yt: Innertube,
  ids: Ids,
  path: string,
  tab: Tab,
  token: string | undefined,
): Promise<PageRead> => {
  if (token !== undefined) return continued(yt, token, { shorts: tab === "shorts" });
  const id = path.startsWith("channel/")
    ? path.slice("channel/".length)
    : await channelId(yt, ids, path);
  const { page, failed } = await call(yt, "/browse", { browseId: id, params: TABS[tab] });
  const gone = alertOf(page);
  if (gone !== undefined) throw new Gone(gone);
  const header = itemOf(page, "header");
  const metadata = itemOf(page, "metadata");
  const title =
    text(header, "page_title") ?? text(header, "author", "name") ?? text(metadata, "title");
  if (title === undefined) throw new Error("a channel page with no title");
  const tabs = listOf(itemOf(page, "contents"), "tabs");
  const here = tabs.find((t) => at(t, "selected") === true);
  const holds = at(here, "content");
  const language = languageOf(yt);
  const meta = rowsSaid(at(header, "content", "metadata"));
  const handle = meta.flat().find((m) => m.startsWith("@")) ?? text(header, "channel_handle");
  const subscribers =
    subscribersIn(meta, language) ?? countIn(language, text(header, "subscribers"));
  const avatar =
    text(at(header, "content", "image", "avatar", "image", 0), "url") ??
    text(at(header, "author", "thumbnails", 0), "url");
  const description = text(metadata, "description");
  const segments = [
    ...new Set(
      tabs.flatMap((t) => {
        const segment = text(t, "endpoint", "metadata", "url")?.split("/").at(-1) ?? "";
        return isTab(segment) ? [segment] : [];
      }),
    ),
  ];
  const body = typeOf(holds) === undefined ? [] : [holds];
  const channelOf: Named = { name: title, link: channelLink(id) };
  const found = rowsOf(body, language, { shorts: tab === "shorts", channelOf });
  // Its next rows are the same channel's.
  if (found.next !== undefined) found.next = `${found.next}\n${JSON.stringify(channelOf)}`;
  return done(found, failed, {
    kind: "channel",
    title,
    link: channelLink(id),
    ...(handle === undefined ? {} : { handle }),
    ...(avatar === undefined ? {} : { avatar }),
    ...(subscribers === undefined ? {} : { subscribers }),
    ...(description === undefined ? {} : { description }),
    tab,
    tabs: segments,
  });
};

// ---- Playlist.

const readPlaylist = async (
  yt: Innertube,
  id: string,
  token: string | undefined,
): Promise<PageRead> => {
  if (token !== undefined) return continued(yt, token, {});
  const { page, failed } = await call(yt, "/browse", { browseId: `VL${id}` });
  const gone = alertOf(page);
  if (gone !== undefined) throw new Gone(gone);
  const list = new YT.Playlist(yt.actions, page as never, true);
  const info = list.info as unknown;
  const title = text(info, "title");
  if (title === undefined) throw new Error("a playlist page with no title");
  // "by Redlist" is one text, and another language's word before the name can't
  // be told from it: the channel's handle stands for it there.
  const named = text(info, "author", "name");
  const handle = /\/(@[^/?]+)$/.exec(text(info, "author", "url") ?? "")?.[1];
  const author = languageOf(yt).startsWith("en")
    ? named?.replace(/^by\s+/i, "")
    : handle === undefined
      ? named
      : decodeURIComponent(handle);
  const authorId = text(info, "author", "id");
  const avatar = text(at(info, "author", "thumbnails", 0), "url");
  const count = countIn(languageOf(yt), text(info, "total_items"));
  const updated = text(info, "last_updated");
  const description = text(info, "description");
  const found = rowsOf(list.items as ReadonlyArray<unknown>, languageOf(yt));
  const continuation = (
    page["contents_memo"] as
      | { getType: (...c: ReadonlyArray<unknown>) => ReadonlyArray<unknown> }
      | undefined
  )?.getType(YTNodes.ContinuationItem, YTNodes.ContinuationItemView);
  const last = continuation?.at(0);
  const more = last === undefined ? undefined : rowsOf([last], languageOf(yt)).next;
  if (more !== undefined) found.next = more;
  return done(found, failed, {
    kind: "playlist",
    title,
    ...(author === undefined
      ? {}
      : {
          owner: {
            name: author,
            ...(authorId === undefined || !isChannelId(authorId)
              ? {}
              : { link: channelLink(authorId) }),
            ...(avatar === undefined ? {} : { avatar }),
          },
        }),
    ...(count === undefined ? {} : { count }),
    ...(updated === undefined ? {} : { updated }),
    ...(description === undefined ? {} : { description }),
  });
};

// ---- Watch.

/** The words a watch page dates its video with. */
const datedOf = (page: Parsed): string | undefined => {
  const results = at(itemOf(page, "contents"), "results") as
    | { firstOfType: (c: unknown) => unknown }
    | undefined;
  return text(results?.firstOfType(YTNodes.VideoPrimaryInfo), "published");
};

const readWatch = async (
  yt: Innertube,
  id: string,
  token: string | undefined,
  english: () => Promise<Innertube>,
): Promise<PageRead> => {
  if (token !== undefined) return continued(yt, token, {});
  const { page, failed } = await call(yt, "/next", { videoId: id });
  const two = itemOf(page, "contents");
  const results = at(two, "results") as { firstOfType: (c: unknown) => unknown } | undefined;
  const secondary = at(two, "secondary_results") as
    | { firstOfType: (c: unknown) => unknown }
    | undefined;
  const primary = results?.firstOfType(YTNodes.VideoPrimaryInfo);
  const info = results?.firstOfType(YTNodes.VideoSecondaryInfo);
  if (primary === undefined || info === undefined) {
    const gone = alertOf(page);
    if (gone !== undefined) throw new Gone(gone);
    throw new Error("a watch page with no video details");
  }
  const title = text(primary, "title");
  if (title === undefined) throw new Error("a watch page with no title");
  const owner = at(info, "owner");
  const ownerName = text(owner, "author", "name") ?? text(owner, "title");
  const ownerId = text(owner, "author", "id");
  const avatar = text(at(owner, "author", "thumbnails", 0), "url");
  const published = text(primary, "published");
  const live = at(primary, "view_count", "is_live") === true;
  // The count the page writes; the site sends originalViewCount as "0"
  // beside it on most videos, so that number is read only where no words are.
  const viewed = text(primary, "view_count", "view_count");
  const views =
    viewed === undefined
      ? num(primary, "view_count", "original_view_count")
      : countIn(languageOf(yt), viewed);
  const description = text(info, "description");
  // Only the date's words tell one still to come from one on now, so a live
  // page in another language is asked for once more in English.
  const told =
    live && languageOf(yt) !== "en"
      ? datedOf((await call(await english(), "/next", { videoId: id })).page)
      : published;
  const starts =
    told !== undefined && /^(premieres|scheduled|starts)/i.test(told) ? published : undefined;
  const bar = at(itemOf(page, "player_overlays"), "decorated_player_bar", "player_bar");
  const chapters = listOf(bar, "markers_map")
    .flatMap((m) => listOf(m, "value", "chapters"))
    .flatMap((c) => {
      const t = text(c, "title");
      const start = num(c, "time_range_start_millis");
      return t === undefined || start === undefined ? [] : [{ title: t, start: start / 1000 }];
    });
  const feed =
    (
      secondary?.firstOfType(YTNodes.ItemSection) as
        | { contents?: ReadonlyArray<unknown> }
        | undefined
    )?.contents ??
    (secondary as unknown as ReadonlyArray<unknown> | undefined) ??
    [];
  const related = rowsOf(feed, languageOf(yt));
  return done(related, failed, {
    kind: "watch",
    title,
    ...(ownerName === undefined
      ? {}
      : {
          channel: {
            name: ownerName,
            ...(ownerId === undefined || !isChannelId(ownerId)
              ? {}
              : { link: channelLink(ownerId) }),
            ...(avatar === undefined ? {} : { avatar }),
          },
        }),
    ...(published === undefined ? {} : { published }),
    ...(views === undefined ? {} : { views }),
    ...(description === undefined ? {} : { description }),
    chapters,
    live,
    ...(starts === undefined ? {} : { starts }),
  });
};

export { decodeFilters };
// ---- Comments.

// The comments section's continuation for a video, as YouTube.js's
// `getComments` makes it (its `GetCommentsSectionParams`, protos/misc/params,
// which it doesn't export), so the first read needs no other request:
//
//   { 2: { 2: videoId }, 3: 6,
//     6: { 4: { 4: videoId, 6: sort (1 newest), 15: 2, 16: "" },
//          8: "comments-section" } }
const varint = (n: number): Array<number> => {
  const out: Array<number> = [];
  let v = n;
  while (v > 0x7f) {
    out.push((v & 0x7f) | 0x80);
    v = Math.floor(v / 128);
  }
  out.push(v);
  return out;
};
const int = (no: number, v: number) => [...varint(no << 3), ...varint(v)];
const bytes = (no: number, b: ReadonlyArray<number>) => [
  ...varint((no << 3) | 2),
  ...varint(b.length),
  ...b,
];
const str = (no: number, s: string) => bytes(no, [...Buffer.from(s, "utf8")]);
export const commentsToken = (video: string, sort: CommentSort): string => {
  const options = [
    ...str(4, video),
    ...(sort === "newest" ? int(6, 1) : []),
    ...int(15, 2),
    ...str(16, ""),
  ];
  const message = [
    ...bytes(2, str(2, video)),
    ...int(3, 6),
    ...bytes(6, [...bytes(4, options), ...str(8, "comments-section")]),
  ];
  return encodeURIComponent(Buffer.from(message).toString("base64"));
};

const commentOf = (video: string, view: unknown): Comment | undefined => {
  const id = text(view, "comment_id");
  const body = text(view, "content");
  const name = text(view, "author", "name");
  if (id === undefined || body === undefined || name === undefined) return undefined;
  const author = text(view, "author", "id");
  const avatar = text(at(view, "author", "thumbnails", 0), "url");
  const published = text(view, "published_time");
  const likes = countIn("en", text(view, "like_count") ?? "0");
  const replies = countIn("en", text(view, "reply_count") ?? "0");
  return {
    id,
    link: `https://www.youtube.com/watch?v=${video}&lc=${encodeURIComponent(id)}`,
    author: {
      name,
      ...(author === undefined || !isChannelId(author) ? {} : { link: channelLink(author) }),
      ...(avatar === undefined ? {} : { avatar }),
    },
    text: body,
    ...(published === undefined ? {} : { published }),
    ...(likes === undefined ? {} : { likes }),
    ...(replies === undefined ? {} : { replies }),
    pinned: at(view, "is_pinned") === true,
    hearted: at(view, "is_hearted") === true,
  };
};

/**
 * A video's comments in `sort`'s order, or the ones after `token`: the
 * section's threads, each one's comment, and the continuation after them.
 * YouTube answers a first read with no section at all, not even its
 * header, alike for a video whose comments are turned off, one that doesn't
 * exist and a token it can't read (seen 2026-12-08), so the video's own page
 * tells them apart: its comments' place holds the site's notice where they
 * are off, an alert or no video where it is gone, and otherwise the read is
 * one this reader can't make.
 */
const readComments = async (
  yt: Innertube,
  video: string,
  sort: CommentSort,
  token: string | undefined,
): Promise<CommentsRead> => {
  if (token === "") throw new Error("a token this reader didn't give");
  const { page, failed } = await call(yt, "/next", {
    continuation: token ?? commentsToken(video, sort),
  });
  const items = appended(page);
  const comments: Array<Comment> = [];
  const unknown: Array<string> = [];
  let unread = failed;
  let next: string | undefined;
  // The section's header, on a first read: "10,640,992 Comments", replies
  // counted.  A shortened figure ("1.2K Comments") is no exact count, so none.
  let count: number | undefined;
  for (const n of items) {
    const type = typeOf(n);
    if (type === "CommentsHeader") {
      const written = text(n, "count");
      count =
        written !== undefined && /^[\d,]+ /.test(written) ? countIn("en", written) : undefined;
    } else if (type === "CommentThread") {
      const view = at(n, "comment");
      const c = commentOf(video, view);
      if (c !== undefined) comments.push(c);
      // A comment that is only a picture has no text to give, and is left out.
      else if (at(view, "image_attachment") == null) unread++;
    } else if (type === "ContinuationItem") {
      const t =
        at(n, "endpoint", "payload", "token") ?? at(n, "button", "endpoint", "payload", "token");
      if (typeof t === "string") next = t;
    } else if (type !== undefined) unknown.push(type);
  }
  if (token === undefined && listOf(page, "on_response_received_endpoints").length === 0) {
    const { page: watch } = await call(yt, "/next", { videoId: video });
    const results = at(itemOf(watch, "contents"), "results");
    const nodes: ReadonlyArray<unknown> = Array.isArray(results) ? results : [];
    const off = nodes.some(
      (n) =>
        typeOf(n) === "ItemSection" &&
        at(n, "target_id") === "comment-item-section" &&
        listOf(n, "contents").some((c) => typeOf(c) === "Message"),
    );
    if (off) return { comments: [], off: true, unread, unknown };
    const gone = alertOf(watch);
    if (gone !== undefined) throw new Gone(gone);
    if (!nodes.some((n) => typeOf(n) === "VideoPrimaryInfo"))
      throw new Gone("This video isn't available");
    throw new Error("a video's comments read that answered nothing");
  }
  return {
    comments,
    ...(next === undefined ? {} : { next }),
    ...(count === undefined ? {} : { count }),
    unread,
    unknown,
  };
};

export const reads = { readSearch, readChannel, readPlaylist, readWatch, readComments };
