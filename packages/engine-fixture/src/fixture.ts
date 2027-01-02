// The fixture site's downloader: Arroxy's own engine for `fixture.test` and its
// siblings (`fixtureSites`), which tests use instead of a real site.  It
// speaks the site's small HTTP API (fixture-site, site.ts) on the attempt's
// route, as any downloader
// goes out, so a deterministic test exercises routes, resume and delivery
// without the real network.  A probe given a walk lists a list link's
// entries page by page, as real listings come, applying a position range
// at the site with the page it starts from.  `http://open.test/embed/<id>`
// is a page at a host no site rule names that embeds the site's item
// `<id>`: its offer links the item's own page, as yt-dlp's generic reader
// gives an embedded video's.

import { Effect, FileSystem, PlatformError, Stream } from "effect";
import { HttpClientRequest, type HttpClientResponse } from "effect/http";
import {
  type Downloader,
  type Left,
  type Instance,
  type Playable,
  type PlayableFile,
  type PlayableList,
  type ProbeReport,
  requestCount,
  subtitlePartId,
} from "@arroxy/engine/downloader";
import { fileOfName } from "@arroxy/engine/files";
import { audioCodec, kindOfPart, languageTag, partId, videoCodec } from "@arroxy/engine/media";
import type {
  Catalog,
  Chapter,
  DownloaderError,
  Entry,
  Fetched,
  Format,
  Json,
  ListHeader,
  ListKind,
  Offer,
  OutputKind,
  Part,
  Range,
  Tab,
  Thumbnail,
  Walk,
} from "@arroxy/engine/values";

/**
 * The fixture site and its siblings, each a site of its own in a dev or test
 * core, whose rules core's `sites.ts` makes from this list: its key, its
 * name for people, the host its API answers on, and a second host for the
 * same site that reads as a real one's, for the dev scenarios whose windows
 * are shown to people.  fixture-site's `HOST`, `SHOWN_HOST` and `SIBLINGS`
 * name the same hosts, and route them to one server, which keeps each
 * site's trouble apart by host.
 */
export const fixtureSites: ReadonlyArray<{
  readonly site: string;
  readonly name: string;
  readonly host: string;
  readonly shown: string;
}> = [
  { site: "fixture", name: "Fixture site", host: "fixture.test", shown: "slowskyfilms.video" },
  { site: "fixture-b", name: "Bramble Clips", host: "b.fixture.test", shown: "brambleclips.video" },
  { site: "fixture-c", name: "Cinder Trail", host: "c.fixture.test", shown: "cindertrail.video" },
  { site: "fixture-d", name: "Dunmoor Films", host: "d.fixture.test", shown: "dunmoorfilms.video" },
  { site: "fixture-e", name: "Ember Quay", host: "e.fixture.test", shown: "emberquay.video" },
  { site: "fixture-f", name: "Fern Hollow", host: "f.fixture.test", shown: "fernhollow.video" },
  { site: "fixture-g", name: "Gullwing TV", host: "g.fixture.test", shown: "gullwingtv.video" },
  { site: "fixture-h", name: "Harrowdale", host: "h.fixture.test", shown: "harrowdale.video" },
];
const HOST = "fixture.test";
// The host a link's site answers on, by either of its hosts: a link at a
// shown host is the same site's, asked at its own host.
const apiHosts = new Map(
  fixtureSites.flatMap((s) => [[s.host, s.host] as const, [s.shown, s.host] as const]),
);
// A path the site's API gives as a link to the site at `host`.
const siteLink = (p: string, host: string) => new URL(p, `http://${host}`).href;
const itemPath = /^\/item\/([A-Za-z0-9_-]+)$/;
const listPath = /^\/list\/([A-Za-z0-9_-]+)$/;
const listId = /^[A-Za-z0-9_-]+$/;
const EMBED_HOST = "open.test";
const embedPath = /^\/embed\/([A-Za-z0-9_-]+)$/;
// `/v/<id>`, a short link to the item `/item/<id>`, which only the downloader reads, as a
// site's short links are (hand-written, modeled on youtu.be): the core can't tell from the link
// alone that it is the same item as `/item/<id>`, so the probe finds it, and a paste holding
// both keeps one of them.
const shortPath = /^\/v\/([A-Za-z0-9_-]+)$/;

// What a link names: an item (`/item/<id>`, `/v/<id>`), a list, or an item and a list it is
// in (`/item/<id>?list=<list>`), and the host of its site's API.  A list is
// its path there: `list/<id>`, or `results?q=<words>` for a search.
const targetOf = (
  link: string,
): { item?: string; list?: string; readonly host: string } | undefined => {
  try {
    const u = new URL(link);
    if (u.hostname === EMBED_HOST) {
      const item = embedPath.exec(u.pathname)?.[1];
      return item === undefined ? undefined : { item, host: HOST };
    }
    const host = apiHosts.get(u.hostname);
    if (host === undefined) return undefined;
    const short = shortPath.exec(u.pathname)?.[1];
    if (short !== undefined) return { item: short, host };
    const item = itemPath.exec(u.pathname)?.[1];
    const inList = u.searchParams.get("list") ?? undefined;
    if (item !== undefined)
      return inList !== undefined && listId.test(inList)
        ? { item, list: `list/${inList}`, host }
        : { item, host };
    const list = listPath.exec(u.pathname)?.[1];
    if (list !== undefined) return { list: `list/${list}`, host };
    const words = u.searchParams.get("q") ?? "";
    return u.pathname === "/results" && words !== ""
      ? { list: `results?${new URLSearchParams({ q: words })}`, host }
      : undefined;
  } catch {
    return undefined;
  }
};

// The downloader's own failure to read what the site answered.
const unreadable = (code: string, raw?: string): DownloaderError => ({
  _tag: "engine_error",
  code,
  class: { _tag: "downloader", why: "unreadable" },
  ...(raw === undefined ? {} : { raw }),
});
// A file that couldn't be written.  A full disk may have room on the next
// attempt: Sites holds the step on its folder while it has none.
const unwritten = (e: unknown): DownloaderError =>
  PlatformError.isPlatformError(e) && (e.cause as { code?: unknown } | undefined)?.code === "ENOSPC"
    ? { _tag: "engine_error", code: "no_space", class: { _tag: "backoff" } }
    : unreadable("write", String(e));
// An answer that broke off may come whole on the next attempt.
const garbled = (e: unknown): DownloaderError => ({
  _tag: "engine_error",
  code: "connection",
  class: { _tag: "backoff" },
  raw: String(e),
});
// A connection that broke may work on the next attempt.
const broke = (e: unknown): DownloaderError => ({
  _tag: "engine_error",
  code: "connection",
  class: { _tag: "backoff", noAnswer: true },
  raw: String(e),
});
// What a response that isn't the content means: removed at its site, the
// site's rate limit, which holds every request to it, the downloader's own
// shared allowance where the 429 says so (`{"error":"allowance"}`), or a
// refusal, which is the site's own word for a sign-in wall where its answer
// says so (`{"error":"sign_in"}`), the connection turned away where it says
// that (`{"error":"bot"}`), and a refusal with no reason otherwise.
// A subtitle request's 429 is the limit the site keeps on subtitles apart,
// as YouTube does, which holds only them.
const refused = (
  res: HttpClientResponse.HttpClientResponse,
  on: "site" | { readonly request: string } = "site",
): Effect.Effect<DownloaderError> =>
  Effect.gen(function* () {
    if (res.status === 404) return { _tag: "gone" } as const;
    // An ended live stream whose recording the site is still making, which
    // the site serves later: modeled on yt-dlp's "This live stream recording
    // is not available." for YouTube's post_live.
    if (res.status === 425)
      return {
        _tag: "engine_error",
        code: "live_processing",
        class: { _tag: "not_yet", liveRecording: true },
      } as const;
    // A refusal with no reason passes on what the site's page said, where
    // it said something other than JSON: modeled on a tool's line for a
    // refusal, such as yt-dlp's for a 401, which no real tool takes from a
    // page.
    if (res.status === 403) {
      const body = yield* res.text.pipe(Effect.orElseSucceed(() => ""));
      const json = yield* Effect.try(() => JSON.parse(body) as unknown).pipe(
        Effect.orElseSucceed((): unknown => undefined),
      );
      const error =
        typeof json === "object" && json !== null
          ? (json as { readonly error?: unknown }).error
          : undefined;
      if (error === "bot")
        return {
          _tag: "engine_error",
          code: "bot_check",
          class: { _tag: "downloader", why: "turned_away", bot: true },
          // As yt-dlp passes on YouTube's.
          said: "Sign in to confirm you're not a bot.",
        } as const;
      if (error === "sign_in")
        return {
          _tag: "engine_error",
          code: "sign_in",
          class: { _tag: "wall", reason: "sign_in" },
        } as const;
      return {
        _tag: "engine_error",
        code: "sign_in",
        class: { _tag: "downloader", why: "refused" },
        ...(json === undefined && body.trim() !== ""
          ? { raw: body.trim(), said: body.trim().split("\n")[0]!.trim() }
          : {}),
      } as const;
    }
    if (res.status === 429) {
      const said = yield* res.json.pipe(Effect.orElseSucceed((): unknown => undefined));
      if (
        typeof said === "object" &&
        said !== null &&
        (said as { readonly error?: unknown }).error === "allowance"
      ) {
        const until = (said as { readonly until?: unknown }).until;
        return {
          _tag: "engine_error",
          code: "allowance",
          class: {
            _tag: "downloader",
            why: "allowance",
            ...(typeof until === "string" ? { until } : {}),
          },
        } as const;
      }
      const after = Number(res.headers["retry-after"]);
      return {
        _tag: "engine_error",
        code: "rate_limited",
        class: {
          _tag: "cooldown",
          on,
          ...(Number.isFinite(after) && after >= 0 ? { after: after * 1000 } : {}),
        },
      } as const;
    }
    return unreadable("http_status", String(res.status));
  });

// ---- The site's item, as its API describes it (fixture-site, site.ts).

type Obj = { readonly [k: string]: Json };
const isObj = (j: Json | undefined): j is Obj =>
  typeof j === "object" && j !== null && !Array.isArray(j);
const str = (o: Obj, k: string): string | undefined => {
  const v = o[k];
  return typeof v === "string" ? v : undefined;
};
const num = (o: Obj, k: string): number | undefined => {
  const v = o[k];
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
};
const int = (o: Obj, k: string): number | undefined => {
  const v = num(o, k);
  return Number.isSafeInteger(v) ? v : undefined;
};

// Drops the keys whose value is undefined, as exact optional properties want.
const compact = <T extends object>(o: { [K in keyof T]: T[K] | undefined }): T =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

// The fetch's data: each format's and thumbnail's own link and what its
// file is called.  A subtitle format's file is named by its part
// (`subtitle.en-x-auto`); a media format's by its id.
interface KeptFile {
  readonly id: string;
  readonly ext: string;
  readonly size: number;
  readonly url: string;
  readonly subtitle?: string; // the subtitle part a subtitle format carries
  // A picture's size, which playing it names.
  readonly width?: number;
  readonly height?: number;
}
interface Kept {
  readonly id: string;
  readonly host?: string; // its site's API host, when not `HOST`
  readonly duration?: number; // seconds, as the site says
  readonly sections?: boolean; // the site serves a format's stretch
  readonly expiresPlay?: true; // its first played read fails as an expired URL
  readonly live?: true; // a live stream: its formats play as moving playlists
  readonly formats: ReadonlyArray<KeptFile>;
  readonly thumbnails?: ReadonlyArray<KeptFile>;
}

const catalogOf = (title: string, c: Obj): Catalog =>
  compact<Catalog>({
    title,
    artist: str(c, "artist"),
    album: str(c, "album"),
    track: int(c, "track"),
    show: str(c, "show"),
    season: int(c, "season"),
    episode: int(c, "episode"),
    year: int(c, "year"),
    date: str(c, "date"),
    uploader: str(c, "uploader"),
    category: str(c, "category"),
    artists: Array.isArray(c["artists"])
      ? c["artists"].filter((a) => typeof a === "string")
      : undefined,
    albumArtist: str(c, "albumArtist"),
    releaseDate: str(c, "releaseDate"),
    songTitle: str(c, "songTitle"),
    genre: str(c, "genre"),
  });

const ms = (seconds: number | undefined) =>
  seconds === undefined ? undefined : Math.round(seconds * 1000);
const objs = (o: Obj, k: string): ReadonlyArray<Obj> | undefined => {
  const v = o[k];
  return v === undefined ? [] : Array.isArray(v) && v.every(isObj) ? v : undefined;
};

// The site's subtitle tracks as parts, each file type a format of its own
// part, which lands as `<part>.<ext>`.
const subtitlesOf = (
  tracks: ReadonlyArray<Obj>,
): { parts: Array<Part>; formats: Array<Format>; kept: Array<KeptFile> } | undefined => {
  const parts: Array<Part> = [];
  const formats: Array<Format> = [];
  const kept: Array<KeptFile> = [];
  for (const t of tracks) {
    const tid = str(t, "id");
    const files = objs(t, "files");
    if (tid === undefined || files === undefined) return undefined;
    const language = languageTag(str(t, "language"));
    const automatic = t["automatic"] === true;
    const translated = t["translated"] === true;
    const pid = subtitlePartId({ language, automatic, translated });
    parts.push(
      compact<Part>({
        id: pid,
        kind: "subtitle",
        language: language === "und" ? undefined : language,
        title: str(t, "name"),
        automatic,
        translated: translated ? true : undefined,
        inSpokenLanguage: t["spoken"] === true ? true : undefined,
      }),
    );
    for (const f of files) {
      const ext = str(f, "ext");
      const size = int(f, "size");
      const url = str(f, "url");
      if (ext === undefined || size === undefined || url === undefined) return undefined;
      const fid = `sub-${tid}-${ext}`;
      formats.push({ id: fid, carries: [pid], container: ext, size });
      kept.push({ id: fid, ext, size, url, subtitle: pid });
    }
  }
  return { parts, formats, kept };
};

const chaptersOf = (body: Obj): ReadonlyArray<Chapter> | undefined => {
  const list = objs(body, "chapters");
  if (list === undefined || list.length === 0) return undefined;
  return list.flatMap((c) => {
    const start = ms(num(c, "start"));
    return start === undefined
      ? []
      : [compact<Chapter>({ start, end: ms(num(c, "end")), title: str(c, "title") ?? "" })];
  });
};

// The stretch a clip's link names, as the offer's `section`.
const clipOf = (body: Obj): Range | undefined => {
  const c = body["clip"];
  return isObj(c)
    ? compact<Range>({ from: ms(num(c, "start")), to: ms(num(c, "end")) })
    : undefined;
};

// The offer and the fetch's data of an item the site described, or
// undefined for a description it doesn't understand.  A format with a
// picture carries the picture part, one with sound its language's sound
// part; one with neither is a document of its own, numbered in order.  An
// item that is one such file, of an ending that names one (`fileOfName`), is
// offered as the file a link leads straight to.
// Subtitle tracks are parts too, a machine translation among them marked
// so the core never takes it.
const probedOf = (
  id: string,
  body: Json,
  host: string,
): { offer: Offer; data: Kept } | undefined => {
  if (!isObj(body) || !Array.isArray(body["formats"])) return undefined;
  const title = str(body, "title");
  if (title === undefined) return undefined;
  const subtitleTracks = objs(body, "subtitles");
  const thumbnailList = objs(body, "thumbnails");
  if (subtitleTracks === undefined || thumbnailList === undefined) return undefined;
  const parts = new Map<string, Part>();
  const formats: Array<Format> = [];
  const kept: Array<KeptFile> = [];
  let documents = 0;
  let images = 0;
  for (const f of body["formats"]) {
    if (!isObj(f)) return undefined;
    const fid = str(f, "id");
    const ext = str(f, "ext");
    const size = int(f, "size");
    const url = str(f, "url");
    if (fid === undefined || ext === undefined || size === undefined || url === undefined)
      return undefined;
    const video = isObj(f["video"]) ? f["video"] : undefined;
    const audio = isObj(f["audio"]) ? f["audio"] : undefined;
    const flaw = f["flaw"] === "damaged" || f["flaw"] === "watermarked" ? f["flaw"] : undefined;
    // A size the site only estimates is offered as one; one it doesn't list
    // is offered as none.
    const listed =
      f["listedSize"] === "estimate" || f["listedSize"] === "none" ? f["listedSize"] : "exact";
    const carries: Array<string> = [];
    if (video !== undefined) {
      carries.push(partId("picture"));
      parts.set(partId("picture"), { id: partId("picture"), kind: "picture" });
    }
    if (audio !== undefined) {
      const language = languageTag(str(audio, "language"));
      const sid = partId("sound", { language });
      carries.push(sid);
      const seen = parts.get(sid);
      parts.set(
        sid,
        compact<Part>({
          id: sid,
          kind: "sound",
          // A described track's tag is `<language>-desc`, as yt-dlp's: its id
          // keeps the tag, its language is the spoken one.
          language: language === "und" ? undefined : language.replace(/-desc$/, ""),
          original: seen?.original === true || audio["original"] === true ? true : undefined,
          aiDubbed: seen?.aiDubbed === true || audio["aiDubbed"] === true ? true : undefined,
          audioDescription:
            seen?.audioDescription === true || audio["described"] === true ? true : undefined,
        }),
      );
    }
    const image = isObj(f["image"]) ? f["image"] : undefined;
    if (image !== undefined) {
      const iid = partId("image", { n: ++images });
      carries.push(iid);
      parts.set(iid, { id: iid, kind: "image", size });
    } else if (video === undefined && audio === undefined) {
      const did = partId("document", { n: ++documents });
      carries.push(did);
      parts.set(did, { id: did, kind: "document", size });
    }
    formats.push(
      compact<Format>({
        id: fid,
        carries,
        container: ext,
        size: listed === "exact" ? size : undefined,
        sizeApprox: listed === "estimate" ? size : undefined,
        width: int(video ?? image ?? {}, "width"),
        height: int(video ?? image ?? {}, "height"),
        frameRate: video === undefined ? undefined : num(video, "fps"),
        hdr: video === undefined ? undefined : video["hdr"] === true,
        videoCodec: video === undefined ? undefined : videoCodec(str(video, "codec")),
        aiUpscaled: video?.["upscaled"] === true ? true : undefined,
        audioCodec: audio === undefined ? undefined : audioCodec(str(audio, "codec")),
        audioBitrate: audio === undefined ? undefined : int(audio, "bitrate"),
        channels: audio === undefined ? undefined : int(audio, "channels"),
        sampleRate: audio === undefined ? undefined : int(audio, "sampleRate"),
        drc: audio?.["drc"] === true ? true : undefined,
        segmented: f["segmented"] === true ? true : undefined,
        enhancedBitrate: f["premium"] === true ? true : undefined,
        flaw: flaw,
        // A flawed format loses to every other, as the site lists it last.
        demoted: flaw === undefined ? undefined : 1,
        spatialAudio: audio?.["spatial"] === true ? true : undefined,
      }),
    );
    const width = video === undefined ? undefined : int(video, "width");
    const height = video === undefined ? undefined : int(video, "height");
    kept.push(compact<KeptFile>({ id: fid, ext, size, url, width, height }));
  }
  const media = parts.size > 0;
  const subtitles = subtitlesOf(subtitleTracks);
  if (subtitles === undefined) return undefined;
  for (const p of subtitles.parts) parts.set(p.id, p);
  // The fixture site lists its best format first; the offer lists the best last.
  formats.reverse();
  formats.push(...subtitles.formats);
  kept.push(...subtitles.kept);
  const thumbnails: Array<Thumbnail> = [];
  const keptThumbnails: Array<KeptFile> = [];
  for (const t of thumbnailList) {
    const tid = str(t, "id");
    const ext = str(t, "ext");
    const size = int(t, "size");
    const url = str(t, "url");
    if (tid === undefined || ext === undefined || size === undefined || url === undefined)
      return undefined;
    thumbnails.push(
      compact<Thumbnail>({
        id: tid,
        ext,
        width: int(t, "width"),
        height: int(t, "height"),
        url: siteLink(url, host),
      }),
    );
    keptThumbnails.push({ id: tid, ext, size, url });
  }
  const description = str(body, "description");
  const outputs: ReadonlyArray<OutputKind> = [
    ...(media ? (["media"] as const) : []),
    ...(subtitles.parts.some((p) => p.translated !== true) ? (["subtitles"] as const) : []),
    ...(thumbnails.length > 0 ? (["thumbnail"] as const) : []),
    ...(description === undefined ? [] : (["description"] as const)),
  ];
  const order = { picture: 0, sound: 1, image: 2, document: 2, file: 2, subtitle: 3 } as const;
  const served = [...parts.keys()];
  const [only, ...others] = kept;
  const file =
    only !== undefined && others.length === 0 && documents === 1
      ? fileOfName(`${title}.${only.ext}`)
      : undefined;
  return {
    offer: compact<Offer>({
      link: `http://${host}/item/${id}`,
      file,
      catalog: catalogOf(title, isObj(body["catalog"]) ? body["catalog"] : {}),
      // The picture, then the original sound before the others, then the
      // images and files in the item's order.
      parts: [...parts.values()].sort(
        (a, b) =>
          order[a.kind] - order[b.kind] ||
          Number(b.original ?? false) - Number(a.original ?? false) ||
          (order[a.kind] === order.image
            ? served.indexOf(a.id) - served.indexOf(b.id)
            : a.id.localeCompare(b.id, "en", { numeric: true })),
      ),
      formats,
      outputs,
      vr: body["vr"] === true ? true : undefined,
      description,
      duration: ms(num(body, "duration")),
      views: int(body, "views"),
      chapters: chaptersOf(body),
      section: clipOf(body),
      thumbnails: thumbnails.length === 0 ? undefined : thumbnails,
      live: body["live"] === true ? "live" : undefined,
    }),
    data: compact<Kept>({
      id,
      host: host === HOST ? undefined : host,
      duration: num(body, "duration"),
      sections: body["sections"] === true ? true : undefined,
      expiresPlay: body["expiresPlay"] === true ? true : undefined,
      live: body["live"] === true ? true : undefined,
      formats: kept,
      thumbnails: keptThumbnails.length === 0 ? undefined : keptThumbnails,
    }),
  };
};

const isKeptFile = (f: Json) =>
  isObj(f) &&
  typeof f["id"] === "string" &&
  typeof f["ext"] === "string" &&
  typeof f["size"] === "number" &&
  typeof f["url"] === "string" &&
  (f["subtitle"] === undefined || typeof f["subtitle"] === "string");
const isKept = (j: Json): j is Json & Kept =>
  isObj(j) &&
  typeof j["id"] === "string" &&
  (j["host"] === undefined || typeof j["host"] === "string") &&
  Array.isArray(j["formats"]) &&
  j["formats"].every(isKeptFile) &&
  (j["thumbnails"] === undefined ||
    (Array.isArray(j["thumbnails"]) && j["thumbnails"].every(isKeptFile)));

// A stretch as the site's query names it.
const sectionQuery = (r: Range) =>
  [
    ...(r.from === undefined ? [] : [`from=${Math.max(0, Math.round(r.from))}`]),
    ...(r.to === undefined ? [] : [`to=${Math.max(0, Math.round(r.to))}`]),
  ].join("&");

// How long the whole of what a response serves is: a resumed one's
// `Content-Range` total, else its length.
const servedSize = (res: HttpClientResponse.HttpClientResponse): number | undefined => {
  const total = /\/(\d+)$/.exec(res.headers["content-range"] ?? "")?.[1];
  const n = Number(total ?? res.headers["content-length"]);
  return Number.isSafeInteger(n) && n >= 0 ? n : undefined;
};

// ---- Lists, as the site's API pages them (fixture-site, site.ts).

const LIST_KINDS: ReadonlySet<string> = new Set<ListKind>([
  "playlist",
  "album",
  "mix",
  "uploads",
  "liked",
  "watch_later",
  "channel",
  "tab",
  "search",
  "show",
  "feed",
  "gallery",
]);
const TABS: ReadonlySet<string> = new Set<Tab>([
  "videos",
  "shorts",
  "streams",
  "podcasts",
  "releases",
  "playlists",
]);
const kindOf = (k: string | undefined): ListKind =>
  k !== undefined && LIST_KINDS.has(k) ? (k as ListKind) : "playlist";
const tabOf = (t: string | undefined): Tab | undefined =>
  t !== undefined && TABS.has(t) ? (t as Tab) : undefined;
const LIVE = new Set(["live", "upcoming", "was_live"]);

interface Page {
  readonly header: ListHeader;
  readonly item?: string;
  // The list's own pictures, as its offer's thumbnails and its fetch's data.
  readonly thumbnails: ReadonlyArray<Thumbnail>;
  readonly kept: ReadonlyArray<KeptFile>;
  readonly rows: ReadonlyArray<Entry & { readonly id: string }>;
  readonly next?: number;
}
// A row's pictures as the listing shows them, any it gives incomplete
// left out; none when it gives none.
const rowPictures = (r: Obj, host: string): ReadonlyArray<Thumbnail> | undefined => {
  const pictures = (objs(r, "thumbnails") ?? []).flatMap((t) => {
    const tid = str(t, "id");
    const url = str(t, "url");
    return tid === undefined || url === undefined
      ? []
      : [
          compact<Thumbnail>({
            id: tid,
            ext: str(t, "ext"),
            width: int(t, "width"),
            height: int(t, "height"),
            url: siteLink(url, host),
          }),
        ];
  });
  return pictures.length === 0 ? undefined : pictures;
};
const pageOf = (path: string, body: Json, host: string): Page | undefined => {
  if (!isObj(body)) return undefined;
  const title = str(body, "title");
  const rows = objs(body, "entries");
  if (title === undefined || rows === undefined) return undefined;
  const parsed: Array<Entry & { readonly id: string }> = [];
  for (const r of rows) {
    const rid = str(r, "id");
    const position = int(r, "position");
    const kind = str(r, "kind");
    if (rid === undefined || position === undefined || kind === undefined) return undefined;
    const isList = kind !== "item";
    const live = str(r, "live");
    parsed.push({
      id: rid,
      ...compact<Entry>({
        link: `http://${host}/${isList ? "list" : "item"}/${rid}`,
        isList,
        position,
        listKind: isList ? kindOf(kind) : undefined,
        tab: tabOf(str(r, "tab")),
        siteNumber: str(r, "number"),
        date: str(r, "date"),
        title: str(r, "title"),
        duration: ms(num(r, "duration")),
        views: int(r, "views"),
        live: live !== undefined && LIVE.has(live) ? (live as Entry["live"]) : undefined,
        thumbnails: rowPictures(r, host),
      }),
    });
  }
  const catalog = catalogOf(title, isObj(body["catalog"]) ? body["catalog"] : {});
  const thumbnails: Array<Thumbnail> = [];
  const kept: Array<KeptFile> = [];
  for (const t of objs(body, "thumbnails") ?? []) {
    const tid = str(t, "id");
    const ext = str(t, "ext");
    const size = int(t, "size");
    const url = str(t, "url");
    if (tid === undefined || ext === undefined || size === undefined || url === undefined)
      return undefined;
    thumbnails.push(
      compact<Thumbnail>({
        id: tid,
        ext,
        width: int(t, "width"),
        height: int(t, "height"),
        url: siteLink(url, host),
      }),
    );
    kept.push({ id: tid, ext, size, url });
  }
  return compact<Page>({
    thumbnails,
    kept,
    header: compact<ListHeader>({
      link: `http://${host}/${path}`,
      kind: kindOf(str(body, "kind")),
      newestFirst: body["newestFirst"] === true,
      changes: body["changes"] === true ? true : undefined,
      total: int(body, "total"),
      title,
      catalog,
      tab: tabOf(str(body, "tab")),
    }),
    item: str(body, "item"),
    rows: parsed,
    next: int(body, "next"),
  });
};

// Where a batch's last row is: its position and the site's id for it.
interface Cursor {
  readonly position: number;
  readonly id: string;
}
const cursorOf = (j: Json | undefined): Cursor | undefined =>
  isObj(j) && typeof j["position"] === "number" && typeof j["id"] === "string"
    ? { position: j["position"], id: j["id"] }
    : undefined;

// The position range the walk's filters keep, which the site applies by
// the page the listing starts from and where it stops, and the filters
// that made it.
const positionRange = (walk: Walk) => {
  let from = 1;
  let to = Infinity;
  const applied: Array<number> = [];
  walk.filters.forEach((f, i) => {
    if (f.field !== "position" || typeof f.value !== "number" || !Number.isSafeInteger(f.value))
      return;
    if (f.op === "at_least") from = Math.max(from, f.value);
    else if (f.op === "at_most") to = Math.min(to, f.value);
    else if (f.op === "is") {
      from = Math.max(from, f.value);
      to = Math.min(to, f.value);
    } else return;
    applied.push(i);
  });
  return { from, to, applied };
};

// Lists the list page by page into the report: the header once, then each
// page's rows within the position range as one batch, until the core
// answers `enough`, the range ends or the list does.  Resuming from a
// cursor lists from its row's page and goes on after that row when it is
// still the row there; otherwise, or for a list that changes at each
// listing, it lists from the top.
const listing = (
  path: string,
  walk: Walk | undefined,
  get: (p: string) => Effect.Effect<Json, DownloaderError>,
  report: ProbeReport,
  host: string,
) =>
  Effect.gen(function* () {
    const range = walk === undefined ? { from: 1, to: Infinity, applied: [] } : positionRange(walk);
    const page = (from: number) =>
      Effect.gen(function* () {
        const body = yield* get(`/${path}${path.includes("?") ? "&" : "?"}from=${from}`);
        const p = pageOf(path, body, host);
        if (p === undefined)
          return yield* Effect.fail(unreadable("bad_list", JSON.stringify(body)));
        return p;
      });
    const cursor = cursorOf(walk?.cursor);
    let first = yield* page(cursor === undefined ? range.from : Math.max(cursor.position, 1));
    let rows = first.rows;
    if (cursor !== undefined) {
      const at = rows[0];
      if (first.header.changes !== true && at?.position === cursor.position && at.id === cursor.id)
        rows = rows.slice(1);
      else {
        first = yield* page(range.from);
        rows = first.rows;
      }
    }
    const header = first.header;
    const result = {
      header,
      item: first.item,
      applied: range.applied,
      thumbnails: first.thumbnails,
      kept: first.kept,
    };
    if (walk === undefined) return result;
    yield* report.list(header);
    let next = first.next;
    for (;;) {
      const kept = rows.filter((r) => r.position >= range.from && r.position <= range.to);
      const last = kept.at(-1);
      if (last !== undefined) {
        const answer = yield* report.entries(
          kept.map(({ id: _id, ...e }) => e),
          { position: last.position, id: last.id },
          next === undefined || next > range.to,
        );
        if (answer === "enough") return result;
      }
      if (next === undefined || next > range.to) return result;
      const p = yield* page(next);
      rows = p.rows;
      next = p.next;
    }
  });

// ---- Playing an item.
//
// Hand-written, modeled on no real file: its bytes are no media a player
// reads, only bytes a test can check at any offset, and its index is made up
// to match.  Each picked media format plays as a file of an `init` of 16
// bytes and five entries of 1024 bytes, 2 s each (so 16 + 5 * 1024 bytes),
// the same for every item, with `duration` the item's own or 10 s.  Byte
// `i` of a file is `(i * 7 + salt) mod 251`, the salt 17 for a format
// carrying the picture and 91 for any other.  A picture plays at its
// format's own size, so a player's ladder lists the item's heights.

//
// A live item's formats play as HLS media playlists instead, with no end:
// a window of `LIVE_WINDOW` segments of `PLAY_ENTRY_BYTES` bytes and 2 s
// each, at `liveUri`, which moves on by one segment at each read of the
// playlist (its media sequence the reads so far), so a test sees it move
// without waiting.

export const PLAY_SALT = { picture: 17, sound: 91 } as const;
const PLAY_INIT = 16;
const PLAY_ENTRIES = 5;
const PLAY_ENTRY_BYTES = 1024;
const PLAY_ENTRY_SECONDS = 2;
const PLAY_SIZE = PLAY_INIT + PLAY_ENTRIES * PLAY_ENTRY_BYTES;

const LIVE_WINDOW = 3;
/** The URI of a live item's format's segment `n`, as its playlist names it. */
export const liveUri = (item: string, format: string, n: number) =>
  `http://${HOST}/item/${item}/live/${format}/${n}.ts`;

/** Byte `at` of a played file with this salt. */
export const playByte = (salt: number, at: number) => (at * 7 + salt) % 251;

// What a test controls of the reads a played file answers, and sees of them.
// Shared by every instance in the process: a test resets it first.
let reads = 0;
let failing: number | undefined;
// The items whose first played read an `expiresPlay` item failed.
const expired = new Set<string>();
export const playControl = {
  /** How many `read` streams have started since the last reset. */
  reads: () => reads,
  /**
   * The `n`th read from now on (1 is the next) fails once with the `reprobe`
   * class, as a site refusing an expired URL does; the read after it works.
   */
  failRead: (n: number) => {
    failing = reads + n;
  },
  reset: () => {
    reads = 0;
    failing = undefined;
  },
};

const instance = (fs: FileSystem.FileSystem): Instance => ({
  // A link that names a list is listed only when the probe is given a
  // walk; without one, an item link (one naming a list too included) gives
  // its item, and a list link the list's offer with nothing listed.
  probe: ({ link, walk, watching, run, report }) =>
    Effect.gen(function* () {
      const target = targetOf(link);
      // Read before any request, so no request went out.
      if (target === undefined)
        return yield* Effect.fail<DownloaderError>({
          _tag: "engine_error",
          code: "not_an_item",
          class: { _tag: "downloader", why: "no_reader" },
        });
      const requests = requestCount(report);
      const get = (p: string) =>
        Effect.gen(function* () {
          const res = yield* run.http
            .execute(HttpClientRequest.get(`http://${target.host}${p}`))
            .pipe(Effect.mapError(broke));
          yield* requests.one;
          if (res.status !== 200) return yield* Effect.fail(yield* refused(res));
          return (yield* res.json.pipe(Effect.mapError(garbled))) as Json;
        });
      const itemOf = (id: string) =>
        Effect.gen(function* () {
          const body = yield* get(`/item/${id}`);
          const probed = probedOf(id, body, target.host);
          if (probed === undefined)
            return yield* Effect.fail({
              ...unreadable("bad_item", JSON.stringify(body)),
              // Modeled on yt-dlp's for a page its extractor no longer knows.
              said: "Unable to extract the item",
            });
          if (probed.offer.live === "live" && watching !== true)
            return yield* Effect.fail<DownloaderError>({
              _tag: "engine_error",
              code: "live_not_supported_yet",
              class: { _tag: "final" },
            });
          return probed;
        });
      const alone = Effect.gen(function* () {
        const probed = yield* itemOf(target.item ?? "");
        return {
          _tag: "probed" as const,
          probed: { offer: probed.offer, data: probed.data as unknown as Json },
          appliedAtSite: [],
        };
      });
      if (target.list === undefined || (walk === undefined && target.item !== undefined))
        return yield* alone;
      // A list the site doesn't serve, in a link that names its item too, is no list there: as
      // yt-dlp does for a Mix YouTube doesn't build, the item is what the link leads to.
      const listed = yield* listing(target.list, walk, get, report, target.host).pipe(
        Effect.catchIf(
          (e) => e._tag === "gone" && target.item !== undefined,
          () => Effect.succeed(undefined),
        ),
      );
      if (listed === undefined) return yield* alone;
      // The list's own item's parts, when it has some.
      const own = listed.item === undefined ? undefined : yield* itemOf(listed.item);
      // A list's own pictures, which its fetch gets as an item's thumbnail.
      const pictures = listed.thumbnails.length === 0 ? {} : { thumbnails: listed.thumbnails };
      const offer: Offer = {
        ...(own?.offer ?? { parts: [], formats: [], outputs: [], ...pictures }),
        link: listed.header.link,
        catalog: listed.header.catalog ?? {},
        list: listed.header,
      };
      const data: Kept = compact<Kept>({
        id: target.list,
        host: target.host === HOST ? undefined : target.host,
        formats: [],
        thumbnails: listed.kept,
      });
      return {
        _tag: "probed" as const,
        probed: { offer, data: (own?.data ?? data) as unknown as Json },
        appliedAtSite: listed.applied,
      };
    }),

  // Each distinct picked format is one file, fetched one after another,
  // written as `<file>.part` and renamed when whole; a format picked twice
  // is fetched once, for the union of its parts.  A partial file left by a
  // pause or a crash is resumed with a range, and a whole one is kept,
  // since a file's name says what it holds: a section's names its range.  The
  // resume names the `ETag` the partial started under, kept beside it as
  // `<file>.part.etag`, in `If-Range`, so a file that changed at its site
  // since comes whole instead of stitched to the old bytes; a partial with
  // none starts over.  A file is as long as the site serves it, which a
  // change may have made other than the probe said.  A
  // media format's file is `<format>.<ext>`, or `<format>.<from>-<to>.<ext>`
  // for a section, in ms, `to` `end` when open; a subtitle format's
  // `<part>.<ext>`, a thumbnail's `thumbnail.<ext>`.  Given a range, a
  // media format of an item whose site serves sections is fetched for that
  // stretch alone; any other part's file is whole.  `run.connections` is
  // accepted and unused: each file comes over one.
  fetch: ({ data, picks, folder, range, run, report }) =>
    Effect.gen(function* () {
      if (!isKept(data)) return yield* Effect.fail(unreadable("bad_data", JSON.stringify(data)));
      if (data.live === true)
        return yield* Effect.fail<DownloaderError>({
          _tag: "engine_error",
          code: "live_not_supported_yet",
          class: { _tag: "final" },
        });
      const wanted = new Map<string, Set<string>>();
      const thumbnails: Array<KeptFile> = [];
      for (const p of picks) {
        if ("thumbnail" in p) {
          const t = data.thumbnails?.find((x) => x.id === p.thumbnail);
          if (t === undefined) return yield* Effect.fail(unreadable("bad_pick", JSON.stringify(p)));
          if (!thumbnails.includes(t)) thumbnails.push(t);
          continue;
        }
        const set = wanted.get(p.format) ?? new Set<string>();
        for (const part of p.parts) set.add(part);
        wanted.set(p.format, set);
      }
      const formats = [...wanted.keys()].map((id) => data.formats.find((f) => f.id === id));
      if (formats.length + thumbnails.length === 0 || formats.some((f) => f === undefined))
        return yield* Effect.fail(unreadable("bad_pick", JSON.stringify(picks)));

      interface Download {
        readonly file: KeptFile;
        readonly path: string;
        readonly url: string;
        readonly fetched: Fetched;
        size: number; // a stretch's, once the site says
      }
      const downloads: ReadonlyArray<Download> = [
        ...(formats as ReadonlyArray<KeptFile>).map((f): Download => {
          const ranged =
            range === undefined ? undefined : f.subtitle === undefined && data.sections === true;
          const stem =
            f.subtitle === undefined
              ? ranged === true
                ? `${f.id}.${range?.from ?? 0}-${range?.to ?? "end"}`
                : f.id
              : f.subtitle.replace(/:/g, ".");
          const path = `${folder}/${stem}.${f.ext}`;
          const query = ranged === true ? sectionQuery(range ?? {}) : "";
          return {
            file: f,
            path,
            url: query === "" ? f.url : `${f.url}?${query}`,
            fetched: {
              format: f.id,
              parts: [...(wanted.get(f.id) ?? [])],
              path,
              ...(ranged === true ? { starts: range?.from ?? 0 } : {}),
            },
            size: f.size,
          };
        }),
        ...thumbnails.map((t): Download => {
          const path = `${folder}/thumbnail.${t.ext}`;
          return {
            file: t,
            path,
            url: t.url,
            fetched: { format: t.id, parts: [], path },
            size: t.size,
          };
        }),
      ];
      const total = () => downloads.reduce((s, d) => s + d.size, 0);

      // Progress counts bytes written, never bytes received, so what a stop
      // leaves on disk is at least what the last report said.
      let before = 0;
      for (const d of downloads) {
        const done = yield* fs.stat(d.path).pipe(
          Effect.map((i) => Number(i.size)),
          Effect.orElseSucceed(() => undefined),
        );
        if (done !== undefined) {
          d.size = done;
          before += done;
          continue;
        }
        const partial = `${d.path}.part`;
        const validator = `${partial}.etag`;
        const etag = yield* fs
          .readFileString(validator)
          .pipe(Effect.orElseSucceed(() => undefined));
        const have =
          etag === undefined
            ? 0
            : yield* fs.stat(partial).pipe(
                Effect.map((i) => Number(i.size)),
                Effect.orElseSucceed(() => 0),
              );
        const req = HttpClientRequest.get(`http://${data.host ?? HOST}${d.url}`).pipe(
          have > 0 && etag !== undefined
            ? HttpClientRequest.setHeaders({ range: `bytes=${have}-`, "if-range": etag })
            : (r) => r,
        );
        const res = yield* run.http.execute(req).pipe(Effect.mapError(broke));
        const resumed = have > 0 && res.status === 206;
        if (!resumed && res.status !== 200)
          return yield* Effect.fail(
            yield* refused(res, d.file.subtitle === undefined ? "site" : { request: "subtitles" }),
          );
        d.size = servedSize(res) ?? d.size;

        let got = resumed ? have : 0;
        yield* Effect.scoped(
          Effect.gen(function* () {
            const file = yield* fs
              .open(partial, { flag: resumed ? "a" : "w" })
              .pipe(Effect.mapError(unwritten));
            // The new version's validator only once its old bytes are gone,
            // so a stop between the two never leaves old bytes under it.
            if (!resumed) {
              const served = res.headers["etag"];
              yield* served === undefined || served.startsWith("W/")
                ? fs.remove(validator, { force: true }).pipe(Effect.mapError(unwritten))
                : fs.writeFileString(validator, served).pipe(Effect.mapError(unwritten));
            }
            yield* res.stream.pipe(
              Stream.mapError(broke),
              Stream.runForEach((chunk) =>
                Effect.gen(function* () {
                  yield* file.writeAll(chunk).pipe(Effect.mapError(unwritten));
                  got += chunk.length;
                  const size = downloads.length === 1 ? servedSize(res) : undefined;
                  yield* report.progress({
                    done: before + got,
                    total: total(),
                    unit: "bytes",
                    ...(size === undefined ? {} : { served: size }),
                  });
                }),
              ),
            );
          }),
        );
        if (got !== d.size) return yield* Effect.fail(broke(`got ${got} of ${d.size} bytes`));
        yield* fs.rename(partial, d.path).pipe(Effect.mapError(unwritten));
        yield* fs.remove(validator, { force: true }).pipe(Effect.ignore);
        before += d.size;
      }
      return downloads.map((d) => d.fetched);
    }),

  // A media format of the item, each as a made-up file (see "Playing an
  // item" above); a subtitle format has none.
  play: ({ data, picks }) =>
    Effect.gen(function* () {
      if (!isKept(data)) return yield* Effect.fail(unreadable("bad_data", JSON.stringify(data)));
      const found = picks.map((p) => ({
        pick: p,
        file: data.formats.find((f) => f.id === p.format),
      }));
      if (found.some((x) => x.file === undefined))
        return yield* Effect.fail(unreadable("bad_pick", JSON.stringify(picks)));
      if (found.some((x) => x.file?.subtitle !== undefined))
        return yield* Effect.fail<DownloaderError>({
          _tag: "engine_error",
          code: "play_unsupported",
          class: { _tag: "downloader", why: "nothing" },
        });
      return found.map(({ pick, file }): Playable => {
        const picture = pick.parts.some((p) => kindOfPart(p) === "picture");
        const salt = picture ? PLAY_SALT.picture : PLAY_SALT.sound;
        const language = pick.parts.find((p) => kindOfPart(p) === "sound")?.split(":")[1];
        if (data.live === true) {
          let read = 0;
          return compact<PlayableList>({
            _tag: "list",
            format: pick.format,
            parts: pick.parts,
            mime: "video/mp2t",
            codecs: "avc1.42E01E,mp4a.40.2",
            bandwidth: (file?.height ?? 360) * 3000,
            width: file?.width,
            height: file?.height,
            fps: 30,
            duration: 0,
            playlist: Effect.sync(() => {
              const first = read++;
              return [
                "#EXTM3U",
                "#EXT-X-VERSION:3",
                `#EXT-X-TARGETDURATION:${PLAY_ENTRY_SECONDS}`,
                `#EXT-X-MEDIA-SEQUENCE:${first}`,
                ...Array.from({ length: LIVE_WINDOW }, (_, i) => [
                  `#EXTINF:${PLAY_ENTRY_SECONDS}.000,`,
                  liveUri(data.id, pick.format, first + i),
                ]).flat(),
                "",
              ].join("\n");
            }),
            fetch: ({ from, to }) =>
              Stream.suspend(() => {
                reads++;
                const start = from ?? 0;
                const end = Math.min(to ?? PLAY_ENTRY_BYTES - 1, PLAY_ENTRY_BYTES - 1);
                return Stream.succeed(
                  Uint8Array.from({ length: Math.max(0, end - start + 1) }, (_, k) =>
                    playByte(salt, start + k),
                  ),
                );
              }),
          });
        }
        return compact<PlayableFile>({
          _tag: "file",
          format: pick.format,
          parts: pick.parts,
          mime: picture ? "video/mp4" : "audio/mp4",
          codecs: picture
            ? pick.parts.some((p) => kindOfPart(p) === "sound")
              ? "avc1.42E01E,mp4a.40.2"
              : "avc1.42E01E"
            : "mp4a.40.2",
          bandwidth: picture ? 1_000_000 : 128_000,
          width: picture ? (file?.width ?? 640) : undefined,
          height: picture ? (file?.height ?? 360) : undefined,
          fps: picture ? 30 : undefined,
          language: language === undefined || language === "und" ? undefined : language,
          duration: data.duration ?? 10,
          size: PLAY_SIZE,
          index: {
            _tag: "pieces",
            init: PLAY_INIT,
            entries: Array.from({ length: PLAY_ENTRIES }, (_, i) => ({
              start: PLAY_INIT + i * PLAY_ENTRY_BYTES,
              size: PLAY_ENTRY_BYTES,
              time: i * PLAY_ENTRY_SECONDS,
              duration: PLAY_ENTRY_SECONDS,
            })),
          },
          read: ({ from, to }) =>
            Stream.suspend(() => {
              const n = ++reads;
              if (data.expiresPlay === true && !expired.has(data.id)) {
                expired.add(data.id);
                return Stream.fail<DownloaderError>({
                  _tag: "engine_error",
                  code: "url_expired",
                  class: { _tag: "reprobe" },
                });
              }
              if (n === failing) {
                failing = undefined;
                return Stream.fail<DownloaderError>({
                  _tag: "engine_error",
                  code: "url_expired",
                  class: { _tag: "reprobe" },
                });
              }
              const end = Math.min(to, PLAY_SIZE - 1);
              return Stream.succeed(
                Uint8Array.from({ length: Math.max(0, end - from + 1) }, (_, k) =>
                  playByte(salt, from + k),
                ),
              );
            }),
        });
      });
    }),
});

export const fixture: Downloader = {
  // `<file>.part`, its validator beside it, until it is whole.
  leaves:
    ({ picks }) =>
    (names) =>
      names.flatMap((n): ReadonlyArray<Left> =>
        picks.some((p) =>
          "thumbnail" in p
            ? n.startsWith("thumbnail.")
            : [p.format, ...p.parts.map((x) => x.replace(/:/g, "."))].some((x) =>
                n.startsWith(`${x}.`),
              ),
        )
          ? [
              {
                file: n,
                state: n.endsWith(".part") ? "partial" : n.endsWith(".etag") ? "note" : "whole",
              },
            ]
          : [],
      ),
  id: "fixture",
  claims: (link) => (targetOf(link) === undefined ? "no" : "yes"),
  routes: ["direct", "http_proxy"],
  tools: { probe: [], fetch: [] },
  live: { spacing: false },
  plays: true,
  seeds: false,
  filtersAtSite: ["position"],
  open: () =>
    Effect.gen(function* () {
      return instance(yield* FileSystem.FileSystem);
    }),
};
