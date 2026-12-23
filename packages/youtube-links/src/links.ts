// YouTube's link shapes, parsed once.  Sites (what a link names), the yt-dlp
// adapter (what it asks its tool) and YouTube's page reader (what page an
// address is) each read a link through `parseYoutubeLink`, so a shape one of
// them learns, all of them know.  Pure: no request, no Effect.
//
// Shapes: a video by its id (`/watch?v=`, `/shorts/`, `/live/`, `/embed/`,
// youtu.be's); a list by its id (`list=`, which a video's link may carry
// too, `/playlist`, `/embed/videoseries`, YouTube Music's `/browse/VL<id>`,
// and its podcast's pages: a show by its playlist's id, `/browse/MPSP<id>`
// or `/show/VL<id>`, an episode by its video's, `/podcast/<id>` or
// `/browse/MPED<id>`); a search (`/results`, `/search`); a channel by its id
// (`/channel/UC…`), its handle (`/@…`) or its old names (`/c/…`, `/user/…`),
// with the tab after it; a hashtag's page (`/hashtag/<tag>`, its Shorts
// `/hashtag/<tag>/shorts`); a clip by its
// own id (`/clip/<id>`).  A page that is none of them is `other`.

/** What a YouTube list is, by the id `list=` or `/browse/` carries. */
export type YoutubeListKind =
  | "album"
  | "mix"
  | "uploads"
  | "liked"
  | "watch_later"
  | "channel"
  | "playlist";

/**
 * What a YouTube list is from the id a `list=` or a `/browse/` link carries
 * (a `/browse/VL<id>`'s without its `VL`): an album (`OLAK5uy_`, or YouTube
 * Music's album page, `MPRE`), a Mix (`RD`, but for YouTube Music's curated
 * playlists, `RDCLAK5uy_`), a channel's uploads (`UU`, and `PU`, its popular
 * uploads), liked videos (`LL`, YouTube Music's `LM`), Watch later (`WL`), a
 * channel (`UC`, as YouTube Music's `/browse/UC…` names one), or a playlist.
 */
export const youtubeListKind = (id: string): YoutubeListKind =>
  id.startsWith("OLAK5uy_") || id.startsWith("MPRE")
    ? "album"
    : id.startsWith("RD") && !id.startsWith("RDCLAK5uy_")
      ? "mix"
      : id.startsWith("UU") || id.startsWith("PU")
        ? "uploads"
        : id === "LL" || id === "LM"
          ? "liked"
          : id === "WL"
            ? "watch_later"
            : id.startsWith("UC")
              ? "channel"
              : "playlist";

const videoId = /^[A-Za-z0-9_-]{11}$/;
const listId = /^[A-Za-z0-9_-]+$/;
/** Whether `id` is shaped like a list's id, as YouTube's are. */
export const isYoutubeListId = (id: string): boolean => listId.test(id);

/** How a channel's link names it. */
export type ChannelVia = "handle" | "channel" | "c" | "user";

/** The page a YouTube address is, before any request. */
export type YoutubePage =
  /** `video` is its id, absent when the link's isn't one. */
  | { readonly page: "video"; readonly video?: string }
  /** `/embed/videoseries`: no video, the list is `list=`. */
  | { readonly page: "videoseries" }
  /** `/playlist`: the list is `list=`. */
  | { readonly page: "playlist" }
  /** `/results` or `/search`: `query` is empty when the link gives none. */
  | { readonly page: "search"; readonly query: string; readonly filter?: string }
  /**
   * `/browse/<id>` or `/show/<id>`, the id without its `VL` or `MPSP`;
   * `show`: a TV show's page, never a podcast's.
   */
  | { readonly page: "browse"; readonly id: string; readonly show: boolean }
  /** `/clip/<id>`: a stretch of a video the link doesn't name. */
  | { readonly page: "clip"; readonly id: string }
  /** `/hashtag/<tag>[/shorts]`: `tag` decoded, as the link writes it. */
  | { readonly page: "hashtag"; readonly tag: string; readonly shorts: boolean }
  /**
   * A channel: `name` as the link writes it (`@Handle`, the id after
   * `/channel/`, the name after `/c/` or `/user/`), `path` its segments
   * (`channel/UC…`), `tab` the segment after it in lower case, and, for a
   * `search` tab, `query`.
   */
  | {
      readonly page: "channel";
      readonly via: ChannelVia;
      readonly name: string;
      readonly path: string;
      readonly tab?: string;
      readonly query: string;
    }
  | { readonly page: "other" };

export interface YoutubeLink {
  /** The host is youtu.be's. */
  readonly short: boolean;
  /** The host is YouTube Music's. */
  readonly music: boolean;
  /** The link's `list=`, when it has one. */
  readonly list?: string;
  /**
   * The link says its page is a podcast's: YouTube Music's page of a show or
   * of an episode, or a channel's Podcasts tab.  Absent for a podcast's
   * plain playlist or an episode's plain video, whose links don't say.
   */
  readonly podcast?: true;
  readonly page: YoutubePage;
}

const HOSTS = /^(?:www\.|m\.|music\.)?youtube\.com$/i;

/** What page a link is, or `undefined` for a host that isn't YouTube's. */
export const parseYoutubeLink = (link: string | URL): YoutubeLink | undefined => {
  let u: URL;
  try {
    u = typeof link === "string" ? new URL(link) : link;
  } catch {
    return undefined;
  }
  const host = u.hostname.toLowerCase();
  const short = host === "youtu.be";
  if (!short && !HOSTS.test(host)) return undefined;
  const list = u.searchParams.get("list");
  const base = {
    short,
    music: host === "music.youtube.com",
    ...(list === null || list === "" ? {} : { list }),
  };
  const parts = u.pathname.split("/").filter((p) => p !== "");
  const video = (id: string | null | undefined): YoutubePage => ({
    page: "video",
    ...(id !== null && id !== undefined && videoId.test(id) ? { video: id } : {}),
  });
  const done = (page: YoutubePage): YoutubeLink => ({ ...base, page });
  if (short) return done(parts.length === 1 ? video(parts[0]) : { page: "other" });
  const [first = "", second] = parts;
  if (first === "watch" && parts.length === 1) return done(video(u.searchParams.get("v")));
  if ((first === "shorts" || first === "live" || first === "embed") && parts.length === 2)
    return done(second === "videoseries" ? { page: "videoseries" } : video(second));
  if (first === "playlist") return done({ page: "playlist" });
  if ((first === "results" || first === "search") && parts.length === 1) {
    const sp = u.searchParams.get("sp");
    return done({
      page: "search",
      query: u.searchParams.get("search_query") ?? u.searchParams.get("q") ?? "",
      ...(sp === null ? {} : { filter: sp }),
    });
  }
  const podcast = (page: YoutubePage): YoutubeLink => ({ ...done(page), podcast: true });
  if (base.music && second !== undefined) {
    if (first === "podcast") return podcast(video(second));
    if (first === "browse" && second.startsWith("MPED")) return podcast(video(second.slice(4)));
    const show =
      first === "browse" && second.startsWith("MPSP")
        ? second.slice(4)
        : first === "show"
          ? second.replace(/^VL/, "")
          : undefined;
    if (show !== undefined && show !== "")
      return podcast({ page: "browse", id: show, show: false });
  }
  if ((first === "browse" || first === "show") && second !== undefined)
    return done({
      page: "browse",
      id: second.startsWith("VL") ? second.slice(2) : second,
      show: first === "show",
    });
  if (first === "clip" && second !== undefined && parts.length === 2 && listId.test(second))
    return done({ page: "clip", id: second });
  const shorts = parts.length === 3 && parts[2]!.toLowerCase() === "shorts";
  if (first === "hashtag" && second !== undefined && (parts.length === 2 || shorts)) {
    let tag: string;
    try {
      tag = decodeURIComponent(second);
    } catch {
      return done({ page: "other" });
    }
    return done({ page: "hashtag", tag, shorts });
  }
  const via: ChannelVia | undefined = first.startsWith("@")
    ? "handle"
    : (first === "channel" || first === "c" || first === "user") && second !== undefined
      ? first
      : undefined;
  if (via === undefined) return done({ page: "other" });
  const depth = via === "handle" ? 1 : 2;
  const tab = parts[depth]?.toLowerCase();
  return (tab === "podcasts" ? podcast : done)({
    page: "channel",
    via,
    name: via === "handle" ? first : second!,
    path: parts.slice(0, depth).join("/"),
    ...(tab === undefined ? {} : { tab }),
    query: u.searchParams.get("query") ?? "",
  });
};
