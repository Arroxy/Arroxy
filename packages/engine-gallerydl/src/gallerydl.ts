// The gallery-dl downloader: a post's images, and its files as served, on
// the sites that mix images and video, which only gallery-dl sees whole
// (`sites.ts`, "The gallery sites").  Each call
// runs one gallery-dl process: the probe dumps what the link holds as JSON
// lines (`-j`), one per message, which the offer is mapped from; the fetch
// runs the link again with the picked files' indexes (`--range`) into the
// work folder, where gallery-dl resumes a `.part` file and keeps a whole
// one.  It resumes by the file's length alone and compares nothing, so the
// adapter first compares what is kept with the site's file, at the address
// the probe read (`engine/src/sameFile.ts`), and deletes a `.part` that
// can't be compared, which starts that file over.  gallery-dl reads the post
// again and may be given another address, so a file it went on from is
// compared once more, whole.  Within a run it never goes on from a file by
// itself: `--retries 0`.
//
// Facts this module depends on, checked against gallery-dl 1.32.19:
// - `-j -o output.jsonl=true` prints each message on stdout as one JSON
//   line: `[2, kwdict]` a post's metadata, `[3, url, kwdict]` one file,
//   `[6, url, kwdict]` a link for another extractor.  An extraction error
//   stops it and is printed last, `[-1, {error, message}]` (1.32.23, job.py);
//   earlier versions, which a person's own may be, print none here and log
//   nothing.  Plain `-j` prints the run's messages as one JSON array, indented,
//   at the run's end, the error last in every version.  Both exit 0.
// - A profile's extractor (subcategory `user`) prints only `[6, <listing>,
//   {category, subcategory}]`, one for each listing its `include` option
//   names; `-o extractor.<category>.include=<listing>` sets it for one
//   site (captured 2026-11-09 on Bluesky and DeviantArt; the other sites'
//   profile extractors are the same class, `Dispatch`).
// - `--print` turns downloading off; `--Print` prints and downloads.  A
//   format that is a bare word is a field's name.  The `prepare` event
//   comes as each file starts, in the order the extractor yields them;
//   then gallery-dl prints the file's path on stdout, after `# ` when the
//   file was already there, which it keeps.
// - A failed download logs `[downloader.http][warning] '<status> <reason>'
//   for '<url>'` and `[download][error] Failed to download …` on stderr and
//   exits with a bit mask: 4 for a failed extraction or download, 16 for
//   an account's, 64 for a link no extractor takes.  One whose request got
//   no answer logs the error's words in place of the status, then ` (1/1)`
//   (downloader/http.py).
// - An extraction error logs `[<category>][error] <Class>: <message>`; an
//   `HttpError`'s message is `'<status> <reason>' for '<url>'`.
// - `-v` logs at debug level as well: gallery-dl's own lines, each
//   `[<logger>][debug] …`, among them every response the requests library
//   gets, `[urllib3.connectionpool][debug] <scheme>://<host>:<port>
//   "<method> <path> HTTP/<version>" <status> <length>` (urllib3 2's
//   connectionpool.py), and an error's traceback, a debug record whose
//   lines follow it unprefixed, logged just before or after the error's own
//   line (job.py, `Job.run`).  Nothing else in the output changes.
// - On Windows it writes stdout and stderr in the ANSI code page, a letter
//   it lacks as `?`, unless `-o output.stdout=utf-8` and
//   `-o output.stderr=utf-8` say otherwise; its frozen build ignores
//   PYTHONUTF8 and PYTHONIOENCODING (the Windows build pinned 2026-10-31,
//   on Windows 11 x64, console OEM 437, 2026-12-09).
// - Before it sleeps inside its run, gallery-dl says so: a rate limit's
//   wait, which X's, Reddit's, Bluesky's, Tumblr's and Pixiv's readers take
//   until the limit resets (up to an hour), logs `[<category>][info]
//   Waiting for <n> seconds|<n> minutes|<h>h <m>min until <HH:MM:SS>
//   (<reason>)`, its length rounded down; any other sleep, `[<category>]
//   [debug] Sleeping <s.ss> seconds (<reason>)` (extractor/common.py,
//   `wait` and `sleep`).  With `--retries 0` its own requests never wait
//   out a 429.

import * as path from "node:path";
import { promisify } from "node:util";
import { gunzip } from "node:zlib";
import { Duration, Effect, FileSystem, type Scope, Stream } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import {
  type Downloader,
  type Left,
  type Instance,
  type ProbeReport,
  type RequestCount,
  requestCount,
} from "@arroxy/engine/downloader";
import { staleAtOfUrls } from "@arroxy/engine/expiry";
import { continues } from "@arroxy/engine/sameFile";
import { writeLinks, writePrivate } from "@arroxy/engine/privateFile";
import { following, shareAddOn } from "@arroxy/engine/share";
import { unresolvedIn } from "@arroxy/engine/unresolved";
import { partId } from "@arroxy/engine/media";
import {
  dayOf,
  type Catalog,
  type Claim,
  type Coded,
  type Command,
  type DownloaderClass,
  type DownloaderError,
  type Entry,
  type Fetched,
  type Format,
  type HandOff,
  type Json,
  type ListHeader,
  type Offer,
  type Part,
  type Pick,
  type Route,
  type Run,
  Spawner,
  type ThumbnailPick,
  type ToolRef,
} from "@arroxy/engine/values";
import {
  facebookLink,
  type FacebookLink,
  facebookPage,
  type FacebookPage,
  type FacebookPost,
  facebookVideoAt,
} from "./facebook.ts";

type Obj = { readonly [k: string]: Json };
const isObj = (j: unknown): j is Obj => typeof j === "object" && j !== null && !Array.isArray(j);
const str = (o: Obj, k: string): string | undefined => {
  const v = o[k];
  return typeof v === "string" && v.trim() !== "" ? v : undefined;
};
const num = (o: Obj, k: string): number | undefined => {
  const v = o[k];
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
};
// A file's size or pixels, above zero and whole, as `Format` takes them.
const measure = (o: Obj, k: string): number | undefined => {
  const v = num(o, k);
  return v !== undefined && v > 0 ? Math.round(v) : undefined;
};

// ---- Which links it takes.

const IMAGE_EXT = new Set([
  "jpg",
  "jpeg",
  "jpe",
  "png",
  "gif",
  "webp",
  "avif",
  "heic",
  "bmp",
  "jxl",
  "svg",
]);
const VIDEO_EXT = new Set(["mp4", "m4v", "mov", "mkv", "webm", "ogv"]);
const DOCUMENT_EXT = new Set(["pdf", "zip", "cbz", "epub"]);
const extOf = (path: string) => /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase();

// A direct link to an image on any host, which gallery-dl's `directlink`
// takes.  The sites whose posts it takes whole reach it through their site
// rules, which name it for the kinds it serves there.
export const claimsLink = (link: string): boolean => {
  let u: URL;
  try {
    u = new URL(link);
  } catch {
    return false;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return false;
  return IMAGE_EXT.has(extOf(u.pathname) ?? "");
};

// A direct link to a video or a sound file, which yt-dlp's generic reader
// takes with the file's formats, so a direct file's choices are the same as
// before gallery-dl reads any web link; gallery-dl's own `directlink` takes
// such a link too, as a plain file; so does it take a link to an archive or a
// Flash file, which its offer leaves out (`fileKind`): the link stays with
// the catch-all, which says it finds nothing there, as before.  The extensions
// are `directlink`'s, less those `fileKind` offers.
const AUDIO_EXT = new Set(["mp3", "wav", "opus", "ogg", "oga", "m4a", "flac", "aac"]);
const NOT_OFFERED_EXT = new Set(["rar", "7z", "swf"]);
const isDirectMedia = (u: URL) => {
  const ext = extOf(u.pathname) ?? "";
  return VIDEO_EXT.has(ext) || AUDIO_EXT.has(ext) || NOT_OFFERED_EXT.has(ext);
};

// What it says of a link before its probe: a direct link to an image is its
// own, and any other web link it may read, which its own patterns settle at
// the start of the probe: a link none matches ends with "Unsupported URL"
// before any request (`classify`), and Sites goes on to the next downloader.
export const claimOf = (link: string): Claim => {
  if (claimsLink(link)) return "yes";
  if (!URL.canParse(link) || !/^https?:/i.test(link)) return "no";
  return isDirectMedia(new URL(link)) ? "no" : "maybe";
};

// ---- The probe's messages, as the offer is mapped from them.

export interface Message {
  readonly type: number; // 2 a post, 3 a file, 6 a link for another extractor, -1 an error
  readonly url?: string;
  readonly kwdict: Obj;
}
// gallery-dl prints some sites' ids as JSON numbers past 2^53, as X's
// tweet and user ids (captured 2026-11-16), which a double can't hold: such
// an integer is read as its digits, a string, as every id field takes.
const exactIds = (_key: string, v: unknown, context?: { readonly source?: string }) =>
  typeof v === "number" && !Number.isSafeInteger(v) && /^-?\d+$/.test(context?.source ?? "")
    ? context!.source
    : v;
// One JSON line of `-j -o output.jsonl=true`, or none for anything else.
export const messageOf = (line: string): Message | undefined => {
  if (!line.startsWith("[")) return undefined;
  let j: unknown;
  try {
    j = JSON.parse(line, exactIds);
  } catch {
    return undefined;
  }
  if (!Array.isArray(j) || typeof j[0] !== "number") return undefined;
  const [type, a, b] = j as [number, unknown, unknown];
  if (type === 2 || type === -1) return isObj(a) ? { type, kwdict: a } : undefined;
  if ((type === 3 || type === 6) && typeof a === "string" && isObj(b))
    return { type, url: a, kwdict: b };
  return undefined;
};

// What one file is, by its extension: an image, a video or a document;
// anything else is left out of the offer.
type FileKind = "image" | "video" | "document";
const fileKind = (ext: string | undefined): FileKind | undefined =>
  ext === undefined
    ? undefined
    : IMAGE_EXT.has(ext)
      ? "image"
      : VIDEO_EXT.has(ext)
        ? "video"
        : DOCUMENT_EXT.has(ext)
          ? "document"
          : undefined;

// The fetch's data: the post's link, which the fetch runs again, and each
// file's index among the files gallery-dl yields for it (`--range`), with
// the name it had, which the fetch checks it still has: a post edited
// since the probe would otherwise put another file in a part's place.
// `direct`: the files are fetched by their own addresses instead, so the
// post's pages aren't asked for again (`probeFacebook`).
interface Data {
  readonly link: string;
  readonly direct?: true;
  readonly files: ReadonlyArray<{
    readonly index: number;
    readonly ext: string;
    readonly name: string;
    readonly url?: string; // absent for a link that is a page, and in what an older Arroxy kept
  }>;
}

// A post's first line of text, as its title where it has none of its own:
// at most 100 characters, cut at a word.
const firstLine = (text: string) => {
  const line =
    text
      .split(/\r?\n/)
      .find((l) => l.trim() !== "")
      ?.trim() ?? "";
  if (line.length <= 100) return line;
  const cut = line.slice(0, 100);
  const space = cut.lastIndexOf(" ");
  return `${space > 50 ? cut.slice(0, space) : cut}…`;
};
// Who posted it, by the fields the sites' extractors use for it.
const uploaderOf = (k: Obj): string | undefined => {
  for (const key of ["author", "user", "owner", "artist"]) {
    const v = k[key];
    if (typeof v === "string" && v.trim() !== "") return v;
    if (isObj(v)) {
      const name = str(v, "name") ?? str(v, "nick") ?? str(v, "username") ?? str(v, "handle");
      if (name !== undefined) return name;
    }
  }
  return str(k, "username") ?? str(k, "uploader") ?? str(k, "blog_name");
};
// The tabs of an X account that list other posts than its page does, by the
// name X shows for each.
const X_TABS: { readonly [subcategory: string]: string } = {
  "with-replies": "Replies",
  reposts: "Reposts",
  highlights: "Highlights",
  articles: "Articles",
  likes: "Likes",
};
// The title of a list of such a tab, as "jo - Replies": by the tab's owner,
// never by who wrote its first post, and with its tab, so a person sees which
// of the account's posts it holds.  Nothing for any other list, Media among
// them, which is what its page stands for.  By what 1.32.23 lists: `/tweets`
// and `/all` are one list and `/posts` another, all three one extractor's; an
// older version left the replies out of `/tweets`, and the posts in
// `/with_replies`.
const xTabTitle = (k: Obj, link: string): string | undefined => {
  if (str(k, "category") !== "twitter") return undefined;
  const subcategory = str(k, "subcategory") ?? "";
  const tab =
    subcategory === "tweets"
      ? /^https?:\/\/[^/]+\/[^/?#]+\/posts(?!\w)/.test(link)
        ? "Posts"
        : "Posts and replies"
      : X_TABS[subcategory];
  const owner = isObj(k["user"]) ? str(k["user"], "name") : undefined;
  return tab === undefined || owner === undefined ? undefined : `${owner} - ${tab}`;
};
const textOf = (k: Obj) =>
  str(k, "content") ?? str(k, "description") ?? str(k, "caption") ?? str(k, "text");

// A file's extension, as gallery-dl names it, else its link's.
const extOfFile = (m: Message) => {
  const named = str(m.kwdict, "extension")?.toLowerCase();
  if (named !== undefined) return named;
  try {
    return extOf(new URL(m.url!).pathname);
  } catch {
    return undefined;
  }
};

// What a post's site says of one of its videos (read from
// gallery-dl 1.32.19's extractors and yt-dlp 2026.10.26's): its own id at
// the site, where the site's video downloader finds it, and whether it has
// sound, claimed unless the site's fields say it has none.
// - X: a video's media id from its file's path (`ext_tw_video/<id>`,
//   `amplify_video/<id>`), which yt-dlp ids a post's videos by; a GIF
//   (`animated_gif`, `tweet_video/<key>`) is a picture alone, with no
//   hand-off, as yt-dlp's ids can't name it.
// - Bluesky: the post's rkey (`post_id`), yt-dlp's id for a post's video.
// - Reddit: a video post's `ytdl:` file, its permalink with the post's id,
//   which yt-dlp answers as one video; a text post's videos, each a `ytdl:`
//   file with the post's id, its permalink with each video's asset id, which
//   yt-dlp ids the entries it answers it with by (captured 2026-12-02); a
//   gallery's videos by their file's name (its media id), with no hand-off.
// - Instagram: a carousel child's `shortcode`, yt-dlp's id for it among
//   the entries it answers the post's link with, handed off at the post's
//   link.  No field says whether a video has sound (`audio_*` is the post's
//   music, not the video's), so it's claimed, and yt-dlp's probe after the
//   hand-off says (none for the captured carousel's videos).
// - Imgur: its `id`, with `has_sound`, a field of Imgur's API that
//   gallery-dl passes on unnamed (`_prepare`; seen in a capture,
//   2026-11-16).
// - Pinterest: a video pin's `ytdl:` file, its HLS playlist, handed off at
//   the pin's `/pin/<id>/` link by the pin's id, as yt-dlp ids it; a story
//   pin's videos by their `media_id`, with no hand-off.
// - TikTok: a video post's id, yt-dlp's id for its one video, handed off at
//   the post's link.
// - Facebook: a post's one video by its number, handed off at its own page
//   (`probeFacebook`).  Elsewhere: the file's name, else its number in the
//   post.
// X's, Bluesky's and Instagram's ids and links here are the ones yt-dlp
// gives the same videos (captured 2026-11-16, test/captured).
interface Video {
  readonly id: string;
  readonly handOff?: HandOff;
  readonly sound: boolean;
}
const videoOf = (m: Message, index: number): Video => {
  const k = m.kwdict;
  const fallback = str(k, "filename") ?? String(index);
  let path = "";
  try {
    path = new URL(m.url!.replace(/^ytdl:/, "")).pathname;
  } catch {}
  switch (str(k, "category")) {
    case "twitter": {
      const media = /\/(?:ext_tw_video|amplify_video)\/(\d+)\//.exec(path)?.[1];
      const gif = /\/tweet_video\/([^/.]+)/.exec(path)?.[1];
      const tweet = idOf(k, "tweet_id");
      return {
        id: media ?? gif ?? fallback,
        sound: str(k, "type") !== "animated_gif",
        ...(media === undefined || tweet === undefined
          ? {}
          : { handOff: { link: `https://x.com/i/status/${tweet}`, id: media } }),
      };
    }
    case "bluesky": {
      const rkey = idOf(k, "post_id");
      const link = postLinkOf(k);
      return {
        id: rkey ?? fallback,
        sound: true,
        ...(rkey === undefined || link === undefined ? {} : { handOff: { link, id: rkey } }),
      };
    }
    case "reddit": {
      const post = idOf(k, "id");
      const permalink = str(k, "permalink");
      if (!m.url!.startsWith("ytdl:") || post === undefined) return { id: fallback, sound: true };
      // A video in a text post's text, at `v.redd.it/link/<post>/asset/<id>/`.
      const id = /^\/link\/[^/]+\/asset\/([^/]+)\//.exec(path)?.[1] ?? post;
      return {
        id,
        sound: true,
        ...(permalink?.startsWith("/") === true
          ? { handOff: { link: `https://www.reddit.com${permalink}`, id } }
          : {}),
      };
    }
    case "instagram": {
      const code = str(k, "shortcode");
      const link = postLinkOf(k);
      return {
        id: code ?? fallback,
        sound: true,
        ...(code === undefined || link === undefined ? {} : { handOff: { link, id: code } }),
      };
    }
    case "pinterest": {
      const pin = idOf(k, "id");
      // A story pin's videos each have their own `media_id`, which yt-dlp,
      // answering a pin with its first video alone, can't name: no hand-off.
      const media = idOf(k, "media_id");
      if (!m.url!.startsWith("ytdl:") || pin === undefined || media !== undefined)
        return { id: media ?? fallback, sound: true };
      return {
        id: pin,
        sound: true,
        handOff: { link: `https://www.pinterest.com/pin/${pin}/`, id: pin },
      };
    }
    case "imgur":
      return { id: idOf(k, "id") ?? fallback, sound: k["has_sound"] !== false };
    case "tiktok": {
      const id = idOf(k, "id");
      const link = postLinkOf(k);
      return {
        id: id ?? fallback,
        sound: true,
        ...(id === undefined || link === undefined ? {} : { handOff: { link, id } }),
      };
    }
    case "facebook": {
      const id = idOf(k, "id");
      const link = postLinkOf(k);
      return {
        id: id ?? fallback,
        sound: true,
        ...(id === undefined || link === undefined ? {} : { handOff: { link, id } }),
      };
    }
    default:
      return { id: fallback, sound: true };
  }
};

// One of a post's files as the adapter reads it, once for every use: its
// index among all the files gallery-dl yields for the post (`--range`
// counts them all), its name, extension and kind, and, for a video (a
// `ytdl:` link is one), what its site says of it.  A file of no known kind
// is left out, and so is one its data gives no name, unless it is a video
// handed off: the data `-j` prints is the download's own, so its fetch
// would print no name to check either, and would save it as `None`.  The nine sites' extractors and `directlink`
// name every file (gallery-dl 1.32.19; 8muses, 500px, Behance, Seiga and
// Xfolio don't).
// A post's file; a video carries what makes it one.
interface FileBase {
  readonly m: Message;
  readonly index: number;
  readonly name: string;
  readonly ext: string;
}
type VideoFile = FileBase & { readonly kind: "video"; readonly video: Video };
type File = (FileBase & { readonly kind: Exclude<FileKind, "video"> }) | VideoFile;
const filesOf = (messages: ReadonlyArray<Message>): ReadonlyArray<File> =>
  messages
    .filter((m) => m.type === 3)
    .flatMap((m, i): ReadonlyArray<File> => {
      const ext = extOfFile(m);
      const kind = m.url!.startsWith("ytdl:") ? "video" : fileKind(ext);
      if (ext === undefined || kind === undefined) return [];
      const index = i + 1;
      const video = kind === "video" ? videoOf(m, index) : undefined;
      // A video handed off is never saved by gallery-dl, so it goes by its
      // id where its data names no file, as a TikTok video's play address
      // ending in `/` doesn't.
      const name = str(m.kwdict, "filename") ?? video?.handOff?.id;
      if (name === undefined) return [];
      // A `ytdl:` file is fetched by yt-dlp alone, so one with no hand-off
      // would fetch nowhere (gallery-dl's own ytdl downloader is off).
      if (m.url!.startsWith("ytdl:") && video?.handOff === undefined) return [];
      return [
        video !== undefined && kind === "video"
          ? { m, index, name, ext, kind, video }
          : { m, index, name, ext, kind: kind as Exclude<FileKind, "video"> },
      ];
    });

// The names of a post's files `filesOf` leaves out, in the post's order: a
// file's own name and extension, else the last part of its link.
const skippedOf = (messages: ReadonlyArray<Message>): ReadonlyArray<string> => {
  const kept = new Set(filesOf(messages).map((f) => f.m));
  return messages
    .filter((m) => m.type === 3 && !kept.has(m))
    .map((m) => {
      const name = str(m.kwdict, "filename");
      const ext = extOfFile(m);
      if (name !== undefined) return ext === undefined ? name : `${name}.${ext}`;
      try {
        const last = new URL(m.url!).pathname
          .split("/")
          .filter((x) => x !== "")
          .pop();
        return last === undefined ? "file" : decodeURIComponent(last);
      } catch {
        return "file";
      }
    });
};

// Whether a file is the sound a photo post plays, as TikTok's reader marks it
// (tiktok.py's `_extract_audio`, 1.32.23): its name is an id that tells a
// person nothing.  Other sites' readers mark recordings of a post's own so,
// whose names do.
const isPostSound = (m: Message) =>
  m.type === 3 && str(m.kwdict, "category") === "tiktok" && str(m.kwdict, "type") === "audio";

// What a post's messages say of it: its own metadata over its first file's.
const metaOf = (messages: ReadonlyArray<Message>): Obj => ({
  ...messages.find((m) => m.type === 3)?.kwdict,
  ...messages.find((m) => m.type === 2)?.kwdict,
});

// A post's offer from its messages, of the files `keep` takes, each keeping
// its index among all the post's files: each image a part of its own,
// numbered in the post's order; a document likewise; a video its picture,
// with its sound where `videoOf` claims it.  The title is the post's own,
// else its text's first line, else a direct link's file name.
// The size of a deviation's `content`, which DeviantArt's messages carry.
const contentSize = (kwdict: Obj): number | undefined => {
  const c = kwdict["content"];
  return typeof c === "object" && c !== null ? num(c as Obj, "filesize") : undefined;
};

export const offerOf = (
  link: string,
  messages: ReadonlyArray<Message>,
  keep: (f: File) => boolean = () => true,
): { readonly offer: Offer; readonly data: Data; readonly staleAt?: string } => {
  const meta = metaOf(messages);
  const parts: Array<Part> = [];
  const formats: Array<Format> = [];
  const kept: Array<Data["files"][number]> = [];
  const urls: Array<string> = [];
  let images = 0;
  let documents = 0;
  for (const f of filesOf(messages)) {
    if (!keep(f)) continue;
    const { m, index, name, ext } = f;
    const ids =
      f.kind === "video"
        ? f.video.sound
          ? [partId("picture"), partId("sound")]
          : [partId("picture")]
        : f.kind === "image"
          ? [partId("image", { n: ++images })]
          : [partId("document", { n: ++documents })];
    for (const id of ids)
      parts.push({
        id,
        kind: id === "picture" ? "picture" : (id.split(":")[0] as Part["kind"]),
      });
    const width = measure(m.kwdict, "width");
    const height = measure(m.kwdict, "height");
    const size = measure(m.kwdict, "filesize") ?? measure(m.kwdict, "size");
    formats.push({
      id: String(index),
      carries: ids,
      container: ext,
      // gallery-dl saves a video whole, so no part of one is fetched.
      ...(f.kind === "video" ? { noPart: "unsupported" as const } : {}),
      ...(size === undefined ? {} : { size }),
      ...(width === undefined ? {} : { width }),
      ...(height === undefined ? {} : { height }),
    });
    // A `ytdl:` link is a page, not a signed file.
    const page = m.url!.startsWith("ytdl:");
    kept.push({ index, ext, name, ...(page ? {} : { url: m.url! }) });
    if (!page) urls.push(m.url!);
  }
  // The post's own message's: a file's `description` is its alt text, as
  // a Bluesky video's (captured 2026-11-16).
  // A MangaDex chapter's message carries its series' fields beside its own:
  // the series' synopsis is no text of the chapter's, and its author and
  // artist are lists of names.
  const series = str(meta, "category") === "mangadex";
  const text = series ? undefined : textOf(messages.find((m) => m.type === 2)?.kwdict ?? meta);
  const title =
    str(meta, "title") ??
    str(meta, "post_title") ??
    (text === undefined ? undefined : firstLine(text)) ??
    // A direct link's file, which has no title but its name.
    (str(meta, "category") === "directlink" ? str(meta, "filename") : undefined);
  const names = (v: unknown) =>
    Array.isArray(v)
      ? v.find((n): n is string => typeof n === "string" && n.trim() !== "")
      : undefined;
  const uploader =
    uploaderOf(meta) ?? (series ? (names(meta["author"]) ?? names(meta["artist"])) : undefined);
  const date = dayOf(str(meta, "date"));
  const catalog: Catalog = {
    ...(title === undefined ? {} : { title }),
    ...(uploader === undefined ? {} : { uploader }),
    ...(date === undefined ? {} : { date }),
  };
  // The earliest expiry the offered files' own links name (Instagram's
  // and Facebook's CDN `oe`, among others).
  const staleAt = staleAtOfUrls(urls);
  // X's is 0 where it gives none (twitter.py).
  const views = num(meta, "view_count");
  const skipped = skippedOf(messages.filter((m) => !isPostSound(m)));
  // DeviantArt serves a signed-out reader the deviation's preview as its
  // content, with no warning, where a deviation downloadable by its owner's
  // choice is bigger (a video's preview picture, an archive's picture):
  // `download_filesize` says what the original would be.
  const lesser = filesOf(messages).some(
    (f) =>
      keep(f) &&
      f.m.kwdict["is_downloadable"] === true &&
      num(f.m.kwdict, "download_filesize") !== undefined &&
      contentSize(f.m.kwdict) !== undefined &&
      num(f.m.kwdict, "download_filesize") !== contentSize(f.m.kwdict),
  );
  return {
    offer: {
      link,
      catalog,
      parts,
      formats,
      outputs: text === undefined ? ["media"] : ["media", "description"],
      ...(text === undefined ? {} : { description: text }),
      ...(views === undefined || views <= 0 ? {} : { views }),
      ...(skipped.length === 0 ? {} : { skipped }),
      ...(messages.some(isPostSound) ? { soundLeftOut: true as const } : {}),
      ...(lesser ? { signedInGives: ["original" as const] } : {}),
    },
    data: { link, files: kept },
    ...(staleAt === undefined ? {} : { staleAt }),
  };
};

// What a probe keeps from `offerOf`'s answer.
const probedFrom = (r: {
  readonly offer: Offer;
  readonly data: Data;
  readonly staleAt?: string;
}) => ({
  offer: r.offer,
  data: r.data as unknown as Json,
  ...(r.staleAt === undefined ? {} : { staleAt: r.staleAt }),
});

// ---- Errors.

// Who spoke (`DownloaderClass`): a wall only where gallery-dl relays the
// site's own reason, as TikTok's status; its other "log in" is a guess from
// a status or a redirect, so `refused`.
const final: DownloaderClass = { _tag: "final" };
const backoff: DownloaderClass = { _tag: "backoff" };
const reprobe: DownloaderClass = { _tag: "reprobe" };
const blocked: DownloaderClass = { _tag: "cooldown", on: "site", blocked: true };
const refused: DownloaderClass = { _tag: "downloader", why: "refused" };
const noReader: DownloaderClass = { _tag: "downloader", why: "no_reader" };
const answered: DownloaderClass = { _tag: "downloader", why: "answered" };
const unreadable: DownloaderClass = { _tag: "downloader", why: "unreadable" };
const nothing: DownloaderClass = { _tag: "downloader", why: "nothing" };
const engineError = (
  code: string,
  cls: DownloaderClass,
  raw?: string,
  params?: Coded["params"],
  said?: string,
): DownloaderError => ({
  _tag: "engine_error",
  code,
  class: cls,
  ...(raw === undefined ? {} : { raw }),
  ...(params === undefined ? {} : { params }),
  ...(said === undefined || said === "" ? {} : { said }),
});

// Facebook showing this network no more without an account for a while.
const networkLimit = (raw: string, said?: string) =>
  engineError(
    "sign_in",
    { _tag: "downloader", why: "turned_away", limit: true },
    raw,
    undefined,
    said,
  );

// What an HTTP status the site answered means: removed, a refusal with no
// reason given, the site's rate limit, or trouble that may pass.
const byStatus = (status: number, raw: string): DownloaderError =>
  status === 404 || status === 410
    ? { _tag: "gone" }
    : status === 401 || status === 403
      ? engineError("sign_in", refused, raw)
      : status === 429
        ? engineError("rate_limited", { _tag: "cooldown", on: "site" }, raw)
        : status >= 500
          ? engineError("unavailable", backoff, raw, undefined, /'(\d{3} [^']*)'/.exec(raw)?.[1])
          : engineError("http_status", answered, raw, undefined, /'(\d{3} [^']*)'/.exec(raw)?.[1]);

// How long until the time of day Tumblr's daily limit resets at, which
// gallery-dl prints by this machine's clock (`tumblr.py`: `now + reset`), as
// the next such time, and a few seconds more.
const resetOf = (message: string, now: Date): number | undefined => {
  const m = /^Aborting - Rate limit will reset at (\d\d):(\d\d):(\d\d)$/.exec(message);
  if (m === null) return undefined;
  const at = new Date(now);
  at.setHours(Number(m[1]), Number(m[2]), Number(m[3]), 0);
  const ms = at.getTime() - now.getTime();
  return (ms < 0 ? ms + 24 * 60 * 60 * 1000 : ms) + 5000;
};

// An extraction gallery-dl gave up because it couldn't make out a page or
// a reply, which it words so, rather than because of what the site said.  It
// marks neither, so this is a guess from its words, which its next version
// may change.
const BROKE =
  /\b(?:[Ee]xtract|[Pp]arse|[Ll]ocate|find API|load API data|same page|[A-Z]\w*Error)\b/;

// What an extraction gave up with, for a person: without the quotes some
// extractors put around a site's words, and the link TikTok's starts with;
// nothing for Python's `None`, a reply that gave no words.
const wordsOf = (message: string) =>
  message === "None"
    ? ""
    : message.replace(/^https?:\/\/\S+: /, "").replace(/^(['"])(.*)\1$/s, "$2");

// The class of an error text of a request that got no answer: a name that
// didn't resolve, as of a host that doesn't exist or with no network, no
// connection, one cut short, a TLS handshake a network intercepted (cut
// short, or signed by a root the computer doesn't know), or a proxy that
// refused the tunnel, as a network that blocks the site does.  A site's own
// TLS fault, such as an expired certificate, is no sign of the network.
const noAnswerIn = (raw: string): DownloaderError | undefined => {
  const unresolved = unresolvedIn(raw);
  if (unresolved !== undefined) return engineError("unresolved", unresolved, raw);
  return /ConnectionError|ConnectTimeout|ReadTimeout|timed out|Connection (?:reset|aborted|broken)|IncompleteRead|Response ended prematurely|self-signed certificate in certificate chain|unable to get local issuer certificate|EOF occurred in violation of protocol|UNEXPECTED_EOF_WHILE_READING|ProxyError/i.test(
    raw,
  )
    ? engineError("connection", { _tag: "backoff", noAnswer: true }, raw)
    : undefined;
};

// An error gallery-dl reported, by its class and message.  One no rule knows
// is the site's answer where gallery-dl gave up on purpose
// (`AbortExtraction`), and its own breakage as any other class, such as
// Python's, or where its words say so (`BROKE`).
export const classify = (
  error: string,
  message: string,
  now: Date = new Date(),
): DownloaderError => {
  const raw = `${error}: ${message}`;
  if (error === "NotFoundError") return { _tag: "gone" };
  // pixiv's API takes only a refresh token, which no cookie stands for, so no
  // sign-in Arroxy has can answer it: gallery-dl's own rule, before any
  // request, which no other downloader or sign-in changes.
  if (error === "AuthenticationError" && /'refresh-token' required/.test(message))
    return engineError("token_sign_in_not_supported_yet", final, raw);
  // X's lock of the account signed in (twitter.py), which its owner lifts
  // there.
  if (error === "AuthorizationError" && message === "Account temporarily locked")
    return engineError("account_check", { _tag: "account_check" }, raw);
  // X's word for a protected account's post, signed out and as an account it
  // doesn't let in, and for an owner that blocked the account (twitter.py).
  if (
    /^Auth(?:Required|orizationError)$/.test(error) &&
    /^Protected Tweet$|'s Tweets are protected$| blocked your account$/.test(message)
  )
    return engineError("private", { _tag: "wall", reason: "private" }, raw);
  // Facebook sending a visitor from a page anyone may see to its sign-in page
  // (facebook.py): it shows a network only so many without an account.  What
  // it keeps from the visitor alone it answers otherwise (`facebookPage`).
  if (error === "AuthRequired" && message.startsWith("You must be logged in to continue viewing"))
    return networkLimit(message);
  // gallery-dl's own "log in", which its extractors raise on a status or a
  // redirect as often as on the site's word.
  if (/^(?:AuthRequired|AuthorizationError|AuthenticationError)$/.test(error))
    return engineError("sign_in", refused, raw);
  // Reddit's older block page, which a session it doesn't know (a stale or
  // damaged one) is answered with (2026-11-29).
  if (error === "AbortExtraction" && /^Blocked\b[\s\S]*redditstatic\.com/.test(message))
    return engineError("sign_in", refused, raw);
  // Reddit's page, which answers its API for an anonymous visitor from any
  // address (2026-11-29, a home and a VPN exit); a signed-in session passes
  // for most of Reddit, not all (`refusedLink`), whatever user agent it came
  // with, so it isn't `bot_check`, which a sign-in passes only with its own.
  if (error === "AbortExtraction" && /blocked by network security/i.test(message))
    return engineError(
      "sign_in",
      { _tag: "downloader", why: "turned_away" },
      raw,
      undefined,
      // The site's words, which gallery-dl quotes.
      message
        .split("\n")[0]
        ?.trim()
        .replace(/^"(.*)"$/, "$1"),
    );
  // Facebook refusing the network or the account for a while (facebook.py),
  // whose words go on with gallery-dl's own advice.
  if (error === "AbortExtraction" && /^You've been temporarily blocked\b/.test(message))
    return networkLimit(raw, message.split("\n")[0]);
  // Any site's limit, and its check that the visitor is a person, as
  // extractors word them.
  if (
    error === "AbortExtraction" &&
    /^(?:(?:API )?rate limit (?:reached|exceeded)|too many requests)\b/i.test(message)
  )
    return byStatus(429, raw);
  if (error === "AbortExtraction" && /^bot check\b/i.test(message))
    return engineError("challenge", { _tag: "downloader", why: "bot_check" }, raw);
  // Tumblr's daily limit, which the API key gallery-dl carries, shared by
  // everyone who uses it, runs out of: the key's allowance, not the site's
  // limit on the user, which only waiting for the reset lifts.
  const reset = resetOf(message, now);
  if (error === "AbortExtraction" && reset !== undefined)
    return engineError(
      "rate_limited",
      {
        _tag: "downloader",
        why: "allowance",
        until: new Date(now.getTime() + reset).toISOString(),
      },
      raw,
    );
  // Instagram's, DeviantArt's, TikTok's and others' extractors abort so on
  // a redirect to the site's sign-in page.
  if (error === "AbortExtraction" && /^HTTP redirect to login page\b/.test(message))
    return engineError("sign_in", refused, raw);
  // X's API, once the cookies it was sent no longer sign in, in its own
  // words, which twitter.py quotes.
  if (error === "AbortExtraction" && /^'could not authenticate you/i.test(message))
    return engineError("sign_in", refused, raw);
  // Bluesky's API, in its error's name and words (bluesky.py): the post, or
  // the account by its handle, isn't there; it takes no cookies, so what it
  // shows only to a session no sign-in Arroxy has can answer; and, answered
  // by a page instead, it refused the network.  900 is gallery-dl's own, for
  // no answer, read below.
  const bluesky = /^API request failed \((?:'(\w+): (.*)'|(?!900)(\d{3}) .*)\)$/s.exec(message);
  if (error === "AbortExtraction" && bluesky !== null) {
    const [, name = "", words = "", status] = bluesky;
    if (status === "403") return engineError("page_refused", blocked, raw);
    if (status !== undefined) return byStatus(Number(status), raw);
    if (
      /^(?:NotFound|AccountTakedown|AccountDeactivated)$/.test(name) ||
      /^(?:Profile not found|Unable to resolve handle)/.test(words)
    )
      return { _tag: "gone" };
    if (/^(?:AuthMissing|AuthenticationRequired)$/.test(name))
      return engineError("token_sign_in_not_supported_yet", final, raw);
    return engineError("api_answered", answered, raw, undefined, words);
  }
  // Tumblr's API, whose whole reply gallery-dl prints (tumblr.py): its limit
  // on the user, or its reason.
  const tumblr = /^\{'meta': \{'status': (\d{3}), 'msg': '([^']*)'/.exec(message);
  if (error === "AbortExtraction" && tumblr !== null)
    return tumblr[1] === "429"
      ? byStatus(429, raw)
      : engineError("api_answered", answered, raw, undefined, tumblr[2]);
  // X's reason for the posts of an account it suspended (twitter.py).
  if (error === "AbortExtraction" && message === "Tweet unavailable ('Suspended')")
    return { _tag: "gone" };
  // Imgur's API, which gallery-dl asks with a key of its own, never as the
  // account, refusing the network.
  if (error === "HttpError" && /^'403 [^']*' for 'https:\/\/api\.imgur\.com\//.test(message))
    return engineError("page_refused", blocked, raw);
  // Instagram's, on a redirect to its challenge page: the account must
  // confirm it's a person there.
  if (error === "AbortExtraction" && /^HTTP redirect to challenge page\b/.test(message))
    return engineError("account_check", { _tag: "account_check" }, raw);
  // A status of TikTok's gallery-dl has no reading of, which is its answer
  // all the same.
  if (error === "AbortExtraction" && /: Received unknown error code \d+/.test(message))
    return engineError("status_code", answered, raw, undefined, /Received .*$/s.exec(message)?.[0]);
  // Pinterest's word for an account that shows its boards to followers.
  if (error === "AbortExtraction" && /^"?This account is private/.test(message))
    return engineError("private", { _tag: "wall", reason: "private" }, raw);
  // TikTok's own status codes, which its reader logs as `<link>: <words>`
  // and goes on from (tiktok.py's `_check_status_code`).  An account that
  // doesn't exist (10221): the site's word that it's gone.
  if (error === "AbortExtraction" && message.endsWith(": User account could not be found"))
    return { _tag: "gone" };
  // 10204, which gallery-dl reads as removed ("Requested post not
  // available") and yt-dlp as this address blocked from the post: no sure
  // word of either.  For a post, classed as yt-dlp's words for the same status
  // are (its error table), so both end the same way.
  if (error === "AbortExtraction" && message.endsWith(": Requested post not available"))
    return engineError("gone_or_closed", { _tag: "downloader", why: "turned_away" }, raw);
  if (error === "AbortExtraction" && message.endsWith(": Requested profile not available"))
    return engineError("post_not_available", unreadable, raw);
  // Not served in this country, which no sign-in or other downloader changes.
  if (error === "AbortExtraction" && /: Region locked\b/.test(message))
    return engineError("geo_restricted", final, raw);
  // Private: TikTok's own status, relayed, so the site's wall, not a guess.
  // Its words ending "…, or this profile has no videos posted" may as well
  // mean an empty profile, so they stay unknown.
  if (
    error === "AbortExtraction" &&
    /: Login required to access this (?:post|profile)$/.test(message)
  )
    return engineError("private", { _tag: "wall", reason: "private" }, raw);
  // An anti-bot challenge refuses the client, not the account, and a
  // run as a browser didn't pass it either.
  if (error === "ChallengeError")
    return engineError("challenge", { _tag: "downloader", why: "bot_check" }, raw);
  const status = /'(\d{3}) /.exec(message)?.[1];
  if (status !== undefined) return byStatus(Number(status), raw);
  const unanswered = noAnswerIn(raw);
  if (unanswered !== undefined) return unanswered;
  if (error === "NoExtractorError" || /Unsupported URL/i.test(message))
    return engineError("unsupported", noReader, raw);
  return error === "AbortExtraction" && !BROKE.test(message)
    ? engineError("gallery_dl", answered, raw, undefined, wordsOf(message))
    : engineError("gallery_dl", unreadable, raw);
};

// An extractor's error line, not a download's or gallery-dl's own.
const extractorError = /^\[(?!download\]|gallery-dl\])[^\]]+\]\[error\] /;

// Whether `e` is the error gallery-dl's words gave Arroxy no reading of.
const isGeneric = (e: DownloaderError) => e._tag === "engine_error" && e.code === "gallery_dl";

// `e`, or what the run's last response says in its place (`runOnce`, `unsaid`):
// where gallery-dl's words say nothing, and where a reader took a 429 for a
// post that isn't there, as SmugMug's does any answer that isn't JSON.
const orUnsaid = (e: DownloaderError, unsaid: DownloaderError | undefined) =>
  isGeneric(e) ||
  (e._tag === "gone" && unsaid?._tag === "engine_error" && unsaid.code === "rate_limited")
    ? (unsaid ?? e)
    : e;

// What a system's error on a file of the run's own means, by its number: any
// other may pass (`write`).  A name the drive can't hold comes from the site.
const driveErrors: Readonly<Record<string, readonly [code: string, class_: DownloaderClass]>> = {
  "Errno 28": ["no_space", backoff],
  "WinError 112": ["no_space", backoff],
  "Errno 27": ["file_too_big", final],
  "Errno 1": ["write_refused", final],
  "Errno 13": ["write_refused", final],
  "Errno 30": ["write_refused", final],
  "WinError 5": ["write_refused", final],
  "WinError 19": ["write_refused", final],
  "Errno 36": ["gallery_dl", unreadable],
  "Errno 63": ["gallery_dl", unreadable],
  "WinError 123": ["gallery_dl", unreadable],
  "WinError 206": ["gallery_dl", unreadable],
};
// A failed run's error from what it logged: the last error line's class
// and message, or the last HTTP status a download met or request of one that
// got no answer.
export const classifyLog = (
  stderr: ReadonlyArray<string>,
  exit: number,
  now: Date = new Date(),
): DownloaderError => {
  // A run that couldn't read its link's file (`linkArgs`), as one held for a moment.
  const unread = stderr.find((l) => l.startsWith("[inputfile][error] "));
  if (unread !== undefined) return engineError("write", backoff, unread);
  // A file another program held too long for Arroxy's add-on to compare it.
  const held = stderr.find((l) => l.startsWith("[arroxy:version] held: "));
  if (held !== undefined) {
    const known = driveErrors[/\[((?:Errno|WinError) \d+)\]/.exec(held)?.[1] ?? ""];
    return engineError(
      ...(known?.[0] === "no_space" ? known : (["write", backoff] as const)),
      held,
    );
  }
  for (const line of stderr.toReversed()) {
    // An error of a file's own, which ends the run (job.py, `run`): it says
    // nothing of the site, whatever an earlier file met there.
    const own =
      /\]\[error\] Unable to download data:\s+(?!Connection|gaierror)\w+: \[((?:Errno|WinError) \d+)\]/.exec(
        line,
      );
    if (own !== null) return engineError(...(driveErrors[own[1]!] ?? ["write", backoff]), line);
    const e = /^\[[^\]]+\]\[error\] (\w+): (.*)$/.exec(line);
    if (e !== null) return classify(e[1]!, e[2]!, now);
    // An extraction that aborts is logged by its message alone, with no class
    // before it (`DownloadJob` logs `AbortExtraction`'s `message`).
    const bare = extractorError.test(line) ? /\]\[error\] (.+)$/.exec(line) : null;
    if (bare !== null) {
      const known = classify("AbortExtraction", bare[1]!, now);
      if (!isGeneric(known)) return known;
    }
    const w = /^\[downloader\.\w+\]\[warning\] (.*'(\d{3}) .*)$/.exec(line);
    if (w !== null) return byStatus(Number(w[2]), w[1]!);
    const silent = /^\[downloader\.\w+\]\[warning\] (.*)$/.exec(line);
    const unanswered = silent === null ? undefined : noAnswerIn(silent[1]!);
    if (unanswered !== undefined) return unanswered;
    // What an extractor only warned of before it gave up (common.py,
    // `request`): the site asking to slow down, in trouble or silent, which
    // its last words, as Pinterest's "API request failed", leave out.
    const warned = /^\[(?!gallery-dl\])[^\]]+\]\[warning\] (.*)$/.exec(line)?.[1];
    if (warned !== undefined && /'(?:429|5\d\d) /.test(warned))
      return classify("HttpError", warned, now);
    const unreached = warned === undefined ? undefined : noAnswerIn(warned);
    if (unreached !== undefined) return unreached;
    if (line.startsWith("[gallery-dl][error] Unsupported URL"))
      return engineError("unsupported", noReader, line);
  }
  return (exit & 16) !== 0
    ? engineError("sign_in", refused, stderr.slice(-5).join("\n"))
    : engineError("gallery_dl", unreadable, stderr.slice(-5).join("\n") || `exit ${exit}`);
};

// Reddit's block page, met on a list it refuses to every account, signed in
// or not (measured 2026-11-29 with the dev cookie store's throwaway: a
// subreddit's `/new/`, `/hot/` and `/rising/`, a search of it, a site-wide
// search, and r/all in every sort were blocked; a bare subreddit,
// `/controversial/`, `/top/`, `/best/`, r/popular and posts passed): no
// sign-in is what it asks for, so the error isn't a sign-in's, and a person
// not signed in is told so at once.  Only a signed-in run can have a
// sign-in gone stale, whose every list meets the same page: one list that
// passes, r/popular's Top, tells the two apart.
const REFUSED_SORTS = new Set(["new", "hot", "rising", "search"]);
const REFERENCE_LIST = "https://www.reddit.com/r/popular/top/";
const refusedLink = (link: string | undefined): boolean => {
  if (link === undefined) return false;
  try {
    const u = new URL(link);
    if (!/(?:^|\.)reddit\.com$/i.test(u.hostname)) return false;
    const [a, sub, sort, ...rest] = u.pathname.split("/").filter((p) => p !== "");
    if (a === "search") return true;
    return (
      a === "r" &&
      rest.length === 0 &&
      (sub?.toLowerCase() === "all" || REFUSED_SORTS.has(sort ?? ""))
    );
  } catch {
    return false;
  }
};
const isRedditBlock = (error: DownloaderError) =>
  error._tag === "engine_error" &&
  error.code === "sign_in" &&
  /blocked by network security/i.test(error.raw ?? "");

// ---- Running it.

// The listing each site's profile stands for, the one its profile extractor
// hops to, by gallery-dl's category: gallery-dl 1.32.19's defaults, the
// profile's own posts that can have files (Bluesky's `media` leaves out
// only posts without any).  Pinned so a profile walks the same posts
// whatever gallery-dl's default, which can change between its versions
// and, on Bluesky, with its other options.  Sites keys a DeviantArt profile
// and its gallery as one list on it (`same` in sites.test.ts).
const PROFILE_LISTINGS = new Map([
  ["twitter", "timeline"],
  ["instagram", "posts"],
  ["deviantart", "gallery"],
  ["pixiv", "artworks"],
  ["bluesky", "media"],
  ["tiktok", "posts"],
]);

// The arguments every call starts with: nothing from the machine's own
// config, nothing that waits for a terminal, no retries of its own (Sites
// backs off), its cache in the downloader's own folder, each site's profile
// listing, and the attempt's own config, sign-in and spacing.

// What no command line may show, as a config file of the run's own in its
// scratch folder, deleted with it: the user's own key for the run's site, and
// the route's proxy, whose address may hold an account.  gallery-dl's
// `extractor.tumblr.api-key` alone is enough to read public posts (its source
// at the pinned commit), and a `proxy` at the top is what `--proxy` sets.
// gallery-dl ends where it can't read the file.  No key for a site this
// adapter has no key setting for, and no file for a run with neither.
const KEYS: { readonly [site: string]: ReadonlyArray<string> } = {
  tumblr: ["extractor", "tumblr", "api-key"],
};
const ownConfig = (run: Run, route: Route) => {
  const key = run.siteKey;
  const where = key === undefined ? undefined : KEYS[key.site];
  if (where === undefined && route._tag === "direct") return Effect.succeed(undefined);
  const file = `${run.scratch}/config.json`;
  const config = {
    ...where
      ?.toReversed()
      .reduce<object>((inner, name, i) => ({ [name]: i === 0 ? key?.key : inner }), {}),
    ...(route._tag === "proxy" ? { proxy: route.url } : {}),
  };
  return writePrivate(file, JSON.stringify(config)).pipe(
    Effect.mapError((e) => engineError("write", backoff, String(e))),
    Effect.as(file),
  );
};
// The arguments that give a run its `link`, in a file of the run's own: a link
// says what the person downloads, and may carry a key its site gave them.
// gallery-dl ends a run whose file it can't read, but a run whose file it
// finds empty as if the link held nothing (`unlinked`).
const linkArgs = (run: Run, ...links: ReadonlyArray<string>) =>
  writeLinks(run.scratch, links).pipe(
    Effect.map((file) => ["--input-file", file]),
    Effect.mapError((e) => engineError("write", backoff, String(e))),
  );

// gallery-dl's TikTok reader answers TikTok's JavaScript challenge with a
// cookie that lives 5 s (its own `expires`, tiktok.py at the pin) and asks
// for the page again only after the run's spacing, so a post read under a
// longer one comes back empty (2026-12-02: 0, 2 and 4 s read; 6, 12 and
// 18 s don't; a profile's walk the same).  Every TikTok request goes at
// most this far apart, a walk's and a list's too (ARCHITECTURE.md, Waits).
// It goes as gallery-dl's TikTok config, which no other site's extractor
// reads, and the run's spacing as config too, since `--sleep-request` would
// win over it.
const TIKTOK_SPACING = 4000;
const spacingArgs = (spacing: number | undefined) =>
  spacing === undefined || spacing === 0
    ? []
    : [
        "-o",
        `extractor.sleep-request=${spacing / 1000}`,
        ...(spacing > TIKTOK_SPACING
          ? ["-o", `extractor.tiktok.sleep-request=${TIKTOK_SPACING / 1000}`]
          : []),
      ];

const baseArgs = (
  run: Run,
  spacing: number | undefined,
  config: string | undefined,
): ReadonlyArray<string> => [
  "--ignore-config",
  ...(config === undefined ? [] : ["-c", config]),
  "--no-colors",
  // The paths it prints are read back, so in UTF-8 whatever the code page.
  "-o",
  "output.stdout=utf-8",
  "-o",
  "output.stderr=utf-8",
  "--retries",
  "0",
  "--http-timeout",
  "30",
  // One video downloader per site, updated through the manifest: gallery-dl
  // never runs a yt-dlp of its own for a `ytdl:` file.
  "-o",
  "downloader.ytdl.enabled=false",
  "-o",
  `cache.file=${run.cacheDir}/gallery-dl.sqlite3`,
  ...(run.cookies === undefined ? [] : ["--cookies", run.cookies.file]),
  ...(run.cookies?.userAgent === undefined ? [] : ["--user-agent", run.cookies.userAgent]),
  ...spacingArgs(spacing),
  ...[...PROFILE_LISTINGS].flatMap(([category, listing]) => [
    "-o",
    `extractor.${category}.include=${listing}`,
  ]),
  // Reddit answers gallery-dl's own headers and TLS ciphers with a block, a
  // signed-in one too, and a browser's with the page (2026-11-29: a `/top/`
  // listing failed with `browser` unset and passed as Firefox and as Chrome):
  // the family of the browser its sign-in came from, else Firefox.
  "-o",
  `extractor.reddit.browser=${/Chrome\//.test(run.cookies?.userAgent ?? "") ? "chrome" : "firefox"}`,
];

const toolOf = (run: Run): Effect.Effect<ToolRef, DownloaderError> => {
  const tool = run.tools["gallery-dl"];
  return tool === undefined
    ? Effect.fail({ _tag: "spawn_error", tool: "gallery-dl", reason: "not readied for this call" })
    : Effect.succeed(tool);
};

// The command that runs gallery-dl with `args` in `cwd`.  A build whose
// file is `python` (the list's: a Python runtime with gallery-dl and
// its packages where it looks for modules) runs it as a module,
// isolated (`-I`: no PYTHON* variables, user site or working folder on its
// path, so no file in the folder, such as a download, can stand in for a
// module) and compiling it into the engine's cache rather than the tool's
// folder; any other, as a person's own, runs its one file.
const commandOf = (tool: ToolRef, run: Run, args: ReadonlyArray<string>, cwd: string): Command => ({
  tool,
  ...(tool.files["python"] === undefined
    ? { args }
    : {
        file: "python",
        args: ["-I", "-X", `pycache_prefix=${run.cacheDir}/python`, "-m", "gallery_dl", ...args],
      }),
  cwd,
  ...(tool.env === undefined ? {} : { env: tool.env }),
});

// Each message of a plain `-j` run's array, as the line JSON lines would
// have printed it; nothing for output that isn't one.
const arrayLines = (out: ReadonlyArray<string>): ReadonlyArray<string> => {
  try {
    const j: unknown = JSON.parse(out.join("\n"), exactIds);
    return Array.isArray(j) ? j.map((m) => JSON.stringify(m)) : [];
  } catch {
    return [];
  }
};

// gallery-dl's error for an anti-bot challenge (Cloudflare's, DDoS-Guard's),
// as its JSON output or its log reports it.
const isChallenge = (line: string) => {
  if (/\]\[error\] ChallengeError:/.test(line)) return true;
  const m = messageOf(line);
  return m?.type === -1 && str(m.kwdict, "error") === "ChallengeError";
};
// How long a wait gallery-dl announced lasts at most, in ms (the header's
// facts), or undefined for any other line.
export const waitOf = (line: string): number | undefined => {
  const w = /^\[[^\]]+\]\[info\] Waiting for (.+?) until \d\d:\d\d:\d\d \(/.exec(line)?.[1];
  if (w !== undefined) {
    const hm = /^(\d+)h (\d+)min$/.exec(w);
    if (hm !== null) return (Number(hm[1]) * 60 + Number(hm[2]) + 1) * 60_000;
    const n = /^(\d+) (minutes|seconds)$/.exec(w);
    if (n !== null) return (Number(n[1]) + 1) * (n[2] === "minutes" ? 60_000 : 1000);
  }
  const sleep = /^\[[^\]]+\]\[debug\] Sleeping (\d+(?:\.\d+)?) seconds \(/.exec(line)?.[1];
  return sleep === undefined ? undefined : Math.ceil(Number(sleep) * 1000);
};
// A response the requests library got, as `-v` logs it (the header's facts):
// its site's address and its status.
const RESPONSE =
  /^\[urllib3\.connectionpool\]\[debug\] (\S+?)(?::\d+)? "[A-Z]+ \S+ HTTP\/[\d.]+" (\d{3})\b/;
// A request that got no answer, as `-v` logs it: its error, then which try
// it was of how many (extractor/common.py, `request`).
const UNANSWERED = /^\[(?!urllib3\.)[^\]]+\]\[debug\] .+ \(\d+\/\d+\)$/;
// The page a site sends a request to instead of its answer, which answers
// 200: Instagram's, DeviantArt's and VK's (their extractors, 1.32.19).
const AT_A_WALL = /"GET \/(?:accounts\/login\/|users\/login|challenge(?:\/|\.html))/;
// Whether a status refuses the request, where a page past a list's last one
// may well be not found.
const refuses = (status: number) => status >= 400 && status !== 404 && status !== 410;
// A 403 of Pinterest's or Tumblr's API, as `-v` logs it, and its host.  Their
// readers (pinterest.py, tumblr.py) end with words that don't name it, or break
// on the page that came with it.
const REFUSED_BY_API =
  /^\[urllib3\.connectionpool\]\[debug\] https:\/\/(api\.tumblr\.com|(?:[\w-]+\.)?pinterest\.[a-z.]+):\d+ ".*" 403\b/;
// What such a 403 means, `answer` being the first line of what Pinterest sent
// with it: the reason it words, as an error's `message`; a request it no longer
// takes, which a newer gallery-dl may word anew; else a connection turned away,
// which another downloader may still get past.
const refusedByApi = (host: string, answer = ""): DownloaderError => {
  const raw = `'403 Forbidden' for 'https://${host}/'`;
  const words = /"message":\s*"([^"\\]+)/.exec(answer)?.[1];
  if (words !== undefined) return classify("AbortExtraction", words);
  if (answer.startsWith("Invalid Resource Request"))
    return engineError("gallery_dl", unreadable, `${raw}: Invalid Resource Request`);
  return engineError("sign_in", { _tag: "downloader", why: "turned_away" }, raw);
};
// Whether a line is what `-v` adds that is no one's error: a debug line, or
// a traceback's, the last of which names the exception again.  Kept out of
// a run's stderr, so its error reads as without `-v` and no request's URL,
// which may carry a token, reaches an error's `raw`.
const verboseOnly = () => {
  let trace = false;
  return (l: string) => {
    if (/^\[[^\]]+\]\[debug\]/.test(l)) return true;
    if (l.startsWith("Traceback (most recent call last):")) return (trace = true);
    if (/^(?:During handling of the above exception|The above exception was)/.test(l)) return true;
    if (!trace) return false;
    if (l !== "" && !/^\s/.test(l)) trace = false;
    return true;
  };
};
// Runs one process to its exit, handing each stdout line to `onLine` but a
// challenge's, which it holds back, and answers whether anything else was
// printed.  `whole`: stdout is one JSON array, whose messages go on as
// lines once the process ends.  `requests`: a probe's, raised by each
// response its verbose log shows, and told each wait it announces.  `refused`
// says whether the last request of the run was refused or got no answer.
// `unsaid` is what its last response means where the run's own error may not
// say: any site's 429, which a reader that takes every answer for its API's
// loses (oauth.py's `request`, at whose 429 with a page Flickr's reader breaks),
// and a 403 of Pinterest's or Tumblr's API (`refusedByApi`).
const runOnce = <E>(
  spawner: Spawner["Service"],
  command: Command,
  onLine: (line: string) => Effect.Effect<void, E>,
  whole = false,
  requests?: RequestCount,
) =>
  Effect.gen(function* () {
    const p = yield* spawner.spawn(command);
    const stderr: Array<string> = [];
    const verbose = verboseOnly();
    const held: Array<string> = [];
    const out: Array<string> = [];
    let printed = false;
    let refused = false;
    let apiHost: string | undefined;
    let unsaid: DownloaderError | undefined;
    let started = false;
    const take = (l: string) =>
      Effect.suspend(() => {
        if (isChallenge(l)) return Effect.sync(() => void held.push(l));
        printed = true;
        return onLine(l);
      });
    const [, , exit] = yield* Effect.all(
      [
        Stream.runForEach(p.stdout, (l) => (whole ? Effect.sync(() => void out.push(l)) : take(l))),
        Stream.runForEach(p.stderr, (l) => {
          const response = RESPONSE.exec(l);
          if (response !== null) {
            const status = Number(response[2]);
            refused = refuses(status) || AT_A_WALL.test(l);
            apiHost = REFUSED_BY_API.exec(l)?.[1];
            unsaid =
              status === 429
                ? byStatus(status, `'429 Too Many Requests' for '${response[1]}/'`)
                : apiHost === undefined
                  ? undefined
                  : refusedByApi(apiHost);
            return requests === undefined ? Effect.void : requests.one;
          }
          const answer = /^\[pinterest\]\[debug\] Server response: (.*)$/.exec(l)?.[1];
          if (apiHost !== undefined && answer !== undefined) unsaid = refusedByApi(apiHost, answer);
          if (UNANSWERED.test(l)) refused = true;
          started ||= STARTED.test(l);
          const wait = waitOf(l);
          return Effect.andThen(
            requests === undefined || wait === undefined ? Effect.void : requests.wait(wait),
            Effect.sync(() => void (verbose(l) || stderr.push(l))),
          );
        }),
        p.exit,
      ],
      { concurrency: "unbounded" },
    );
    for (const l of arrayLines(out)) yield* take(l);
    return {
      exit,
      stderr,
      held,
      printed,
      refused,
      started,
      ...(unsaid === undefined ? {} : { unsaid }),
    };
  });
// What `-v` logs as gallery-dl starts on a link it read (`main`, at the pinned commit).
const STARTED = /^\[gallery-dl\]\[debug\] Starting \w+ for '/;
// How gallery-dl goes out as a browser: Firefox's headers and TLS ciphers.
const AS_BROWSER = ["-o", "browser=firefox"];

type Ran = {
  readonly exit: number;
  readonly stderr: ReadonlyArray<string>;
  readonly held: ReadonlyArray<string>;
  readonly printed: boolean;
  readonly refused: boolean;
  readonly unsaid?: DownloaderError;
  readonly started: boolean; // on a link, as a verbose run's log says
};
// The failure of a verbose run that found its link's file empty, which ends as
// over a link that holds nothing.
const unlinked = (ran: Ran) =>
  ran.exit === 0 && !ran.started && !ran.printed && ran.held.length === 0
    ? Effect.fail(
        engineError("write", backoff, "gallery-dl found no link in the file it was given"),
      )
    : Effect.void;
const pause = (run: Run) =>
  Effect.gen(function* () {
    const spacing = yield* run.spacing.get;
    if (spacing !== undefined && spacing > 0) yield* Effect.sleep(Duration.millis(spacing));
  });
// Runs `once` with no extra arguments and answers how it ran, but an
// anonymous run a site meets with an anti-bot challenge before it printed
// anything runs once more as a browser, after the run's spacing; a
// challenge met again is the client's.  A signed-in run never does: its
// sign-in's clearance is bound to the user agent it came with.
const withBrowserRetry = <E, R>(
  run: Run,
  once: (extra: ReadonlyArray<string>) => Effect.Effect<Ran, E, R>,
) =>
  Effect.gen(function* () {
    const ran = yield* once([]);
    if (
      ran.printed ||
      run.cookies !== undefined ||
      (ran.held.length === 0 && !ran.stderr.some(isChallenge))
    )
      return ran;
    yield* pause(run);
    return yield* once(AS_BROWSER);
  });

// Runs gallery-dl to its exit, handing each stdout line to `onLine`, and
// answers how it ended: the fetch's run.
const runGalleryDl = <E = never>(
  spawner: Spawner["Service"],
  command: (extra: ReadonlyArray<string>) => Command,
  onLine: (line: string) => Effect.Effect<void, E>,
  run: Run,
) =>
  Effect.gen(function* () {
    const ran = yield* withBrowserRetry(run, (extra) => runOnce(spawner, command(extra), onLine));
    yield* unlinked(ran);
    for (const l of ran.held) yield* onLine(l);
    return ran;
  });

// How much of a listing a run passes over, as `--post-range` and
// `--child-range` count it: posts, and the links handed on before the first
// of them.  A post passed over takes its links with it, uncounted (job.py,
// `dispatch`, at the pinned commit), so the links after a post never add up
// across runs.
interface Passed {
  readonly posts: number;
  readonly links: number;
}
const TOP: Passed = { posts: 0, links: 0 };
// The arguments of a run past `p`; `one`: to the next post or link alone.
const rangesAfter = (p: Passed, one = false): ReadonlyArray<string> => {
  const after = (n: number) => `${n + 1}-${one ? n + 1 : ""}`;
  return [
    ...(one || p.posts > 0 ? ["--post-range", after(p.posts)] : []),
    ...(one || p.links > 0 ? ["--child-range", after(p.links)] : []),
  ];
};

// One `-j` run of `target` (its own options, then its link), past what
// `from` says, handing each message to `onMessage` as gallery-dl prints
// it, with how much of the listing came by then, itself included, an Imgur album's as one post (`albumHeaders`); it fails with
// gallery-dl's error.  Before 1.32.23 its JSON lines never
// print an extraction error (the header's facts), so a run that printed nothing runs
// once more as one array, after the run's spacing and for one post only,
// to say why: its error, if it has one, or else the error its extractor
// logged and went on from, when Arroxy knows its words or gallery-dl says
// it failed to extract (TikTok's post reader, when its page comes back
// without its data, exits 0 having printed nothing; its words for a profile
// with no posts are no failure); a post it finds makes
// the empty answer trouble that may pass; else the answer was empty.  A
// run of a list (`listing`) that ended on a refused request is asked the
// same for the post after its last, since the refusal may have cut the list
// short.  From 1.32.23 on the JSON lines end with the error, so it is never
// asked for again: a run that lost an answer after its first posts fails with
// why, and never passes for one that listed all.  What was gone then is that
// answer, not the list or the post, whose first messages came; a run that goes
// on past earlier ones and finds a page gone says as little of the list, but
// for the extractor's own word that the account or list is (`NotFoundError`).
// A run that never says it started on the link found its file empty, and
// exits 0 as over a link that holds nothing, so it fails.
const runJsonRaw = <E>(
  spawner: Spawner["Service"],
  run: Run,
  route: Route,
  requests: RequestCount,
  target: ReadonlyArray<string>,
  onMessage: (m: Message, at: Passed) => Effect.Effect<void, E>,
  from = TOP,
  listing: () => boolean = () => false,
) =>
  Effect.gen(function* () {
    const tool = yield* toolOf(run);
    const spacing = yield* run.spacing.get;
    const config = yield* ownConfig(run, route);
    const source = yield* linkArgs(run, target.at(-1)!);
    const command = (more: ReadonlyArray<string>): Command =>
      commandOf(
        tool,
        run,
        // Verbose, so each request shows in its log (the header's facts).
        [...baseArgs(run, spacing, config), "-v", "-j", ...more, ...target.slice(0, -1), ...source],
        run.scratch,
      );
    let failed: Message | undefined;
    let gave = false;
    let found = false;
    let emptied = false;
    const once = (extra: ReadonlyArray<string>) =>
      Effect.gen(function* () {
        failed = undefined;
        found = false;
        emptied = false;
        const album = albumHeaders();
        let at = from;
        const ran = yield* runOnce(
          spawner,
          command([...extra, "-o", "output.jsonl=true", ...rangesAfter(from)]),
          (line) => {
            const m = messageOf(line);
            if (m === undefined) return Effect.void;
            if (m.type !== -1) {
              gave = true;
              if (m.type === 2) at = { ...at, posts: at.posts + 1 };
              else if (m.type === 6 && at.posts === 0) at = { ...at, links: at.links + 1 };
              const kept = album(m);
              return kept === undefined ? Effect.void : onMessage(kept, at);
            }
            failed ??= m;
            return Effect.void;
          },
          false,
          requests,
        );
        if (failed !== undefined || ran.held.length > 0 || ran.exit !== 0) return ran;
        yield* unlinked(ran);
        if (ran.printed && !(ran.refused && listing())) return ran;
        // Past posts it printed, the log tells of each of them again.
        emptied = !ran.printed;
        yield* pause(run);
        const next = yield* runOnce(
          spawner,
          command([...extra, ...rangesAfter(at, true)]),
          (line) =>
            Effect.sync(() => {
              const m = messageOf(line);
              if (m?.type === -1) failed ??= m;
              else if (m !== undefined) found = true;
            }),
          true,
          // Past posts it printed, it reads each of them again.
          ran.printed ? { ...requests, one: requests.again } : requests,
        );
        // What the first run printed is the caller's already, so no run may
        // print it again (`withBrowserRetry`).
        return { ...next, printed: next.printed || ran.printed };
      });
    const ran = yield* withBrowserRetry(run, once);
    failed ??= ran.held.map(messageOf).find((m) => m?.type === -1);
    // What the extractor logged, where Arroxy knows its words: read as if
    // the run exited 0, so no exit bits stand in for words.
    const known = classifyLog(ran.stderr, 0);
    // An error gallery-dl's words say nothing of, as TikTok's profile
    // reader's "could not extract rehydration data" after it logged the
    // site's status, is the logged error's, else the refusal's it left out.
    const told = (e: DownloaderError) =>
      orUnsaid(isGeneric(e) && !isGeneric(known) ? known : e, ran.unsaid);
    if (failed !== undefined) {
      const error = str(failed.kwdict, "error") ?? "";
      const message = str(failed.kwdict, "message") ?? "";
      const e = told(classify(error, message));
      return yield* Effect.fail(
        e._tag === "gone" && (gave || (error === "HttpError" && from.posts + from.links > 0))
          ? engineError("gallery_dl", unreadable, `${error}: ${message}`)
          : e,
      );
    }
    if (ran.exit !== 0) return yield* Effect.fail(told(classifyLog(ran.stderr, ran.exit)));
    const logged = emptied ? ran.stderr.findLast((l) => extractorError.test(l)) : undefined;
    if (logged !== undefined && !found) {
      if (!isGeneric(known)) return yield* Effect.fail(known);
      if (/: Failed to extract /.test(logged))
        return yield* Effect.fail(engineError("gallery_dl", unreadable, logged));
    }
    if (found)
      return yield* Effect.fail(
        engineError("unavailable", backoff, "stopped short, then found a post at once"),
      );
  });

// `runJsonRaw`, but what Reddit's block page means follows from who met it.
// Every anonymous visitor does, on any network, so to one it asks for a
// sign-in.  On a list Reddit refuses to every account it is that list's own
// failure: for a person signed in only when a list that passes still does
// (else the sign-in is stale, and its error stands).
const runJson = <E>(
  spawner: Spawner["Service"],
  run: Run,
  route: Route,
  requests: RequestCount,
  target: ReadonlyArray<string>,
  onMessage: (m: Message, at: Passed) => Effect.Effect<void, E>,
  from = TOP,
  listing?: () => boolean,
) =>
  runJsonRaw(spawner, run, route, requests, target, onMessage, from, listing).pipe(
    Effect.catch((error: E | DownloaderError) =>
      Effect.gen(function* () {
        const e = error as DownloaderError;
        if (!isRedditBlock(e)) return yield* Effect.fail(error);
        if (!refusedLink(target.at(-1)))
          return yield* Effect.fail(
            run.cookies === undefined
              ? { ...e, class: { _tag: "wall", reason: "sign_in" } as const }
              : error,
          );
        const raw = (e as { readonly raw?: string }).raw;
        if (run.cookies === undefined)
          return yield* Effect.fail(engineError("reddit_list_refused", final, raw));
        yield* pause(run);
        // The reference list read: a refused list.  Blocked too: the sign-in
        // is stale, and its error stands.  Failed for any other reason (the
        // network, a rate limit): nothing is known of the sign-in, so that
        // failure is the answer, and Sites tries again.
        const probe = yield* runJsonRaw(
          spawner,
          run,
          route,
          requests,
          ["--range", "1-1", REFERENCE_LIST],
          () => Effect.void,
        ).pipe(
          Effect.as("passes" as const),
          Effect.catch((e: unknown) =>
            Effect.succeed(
              isRedditBlock(e as DownloaderError) ? ("blocked" as const) : (e as DownloaderError),
            ),
          ),
        );
        if (probe !== "passes" && probe !== "blocked") return yield* Effect.fail(probe);
        return yield* Effect.fail(
          probe === "passes" ? engineError("reddit_list_refused", final, raw) : error,
        );
      }),
    ),
  );

// A link's one post, or a list link's own files when given no walk, or
// the one video `own` names.
const probeItem = (
  spawner: Spawner["Service"],
  route: Route,
  link: string,
  run: Run,
  report: ProbeReport,
  own?: string,
) =>
  Effect.gen(function* () {
    const messages: Array<Message> = [];
    const first = firstOfRepeats();
    yield* runJson(spawner, run, route, requestCount(report), [link], (m) =>
      Effect.sync(() => void (first(messages, m) && messages.push(m))),
    );
    return yield* itemOf(link, messages, own);
  });
// ---- Facebook.  A post's page, read here (`facebook.ts`), says what the post
// holds and how many; gallery-dl then reads each picture's page for its file.
// So a post costs a page each for itself, its set and every picture, and its
// fetch none, since it takes the files by the addresses found.

// The least time between two of its pages: it sends a network that asks for
// many to its sign-in page for a while, its videos' pages included.  Some 60
// pages 5 s apart passed from a home line, and four from a VPN's address did
// not (2026-12-26).  A starting value.
const FACEBOOK_SPACING = 3000;
// The most files taken of a post whose page doesn't say how many it has.
const UNCOUNTED_MOST = 200;
const FACEBOOK = "https://www.facebook.com";
const REDIRECTS = 5;
// What Firefox asks a page with; Facebook answers a client it doesn't take
// for a browser with an error.
const pageHeaders = (run: Run) => ({
  "user-agent":
    run.cookies?.userAgent ??
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:159.0) Gecko/20100101 Firefox/159.0",
  accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "accept-language": "en-US,en;q=0.5",
  "accept-encoding": "gzip",
  "sec-fetch-dest": "document",
  "sec-fetch-mode": "navigate",
  "sec-fetch-site": "none",
});
const unzip = promisify(gunzip);

// A post's page, or the video's its link is sent on to.
const facebookPost = (
  run: Run,
  link: string,
  requests: RequestCount,
): Effect.Effect<FacebookPage | { readonly _tag: "video"; readonly id: string }, DownloaderError> =>
  Effect.scoped(
    Effect.gen(function* () {
      const http = HttpClient.withScope(run.http);
      const lost = (e: unknown) =>
        engineError("connection", { _tag: "backoff", noAnswer: true }, String(e));
      const { pathname, search } = new URL(link);
      let at = `${FACEBOOK}${pathname}${search}`;
      for (let hops = 0; hops <= REDIRECTS; hops++) {
        yield* requests.one;
        const res = yield* http
          .execute(HttpClientRequest.get(at).pipe(HttpClientRequest.setHeaders(pageHeaders(run))))
          .pipe(Effect.mapError(lost));
        const to = res.headers["location"];
        if (res.status >= 300 && res.status < 400 && to !== undefined && URL.canParse(to, at)) {
          at = new URL(to, at).href;
          if (/^\/(?:login|checkpoint)\b/.test(new URL(at).pathname)) return { _tag: "sign_in" };
          const video = facebookVideoAt(at);
          if (video !== undefined) return { _tag: "video", id: video };
          continue;
        }
        if (res.status === 404 || res.status === 410) return { _tag: "closed" };
        if (res.status !== 200)
          return yield* Effect.fail(byStatus(res.status, `'${res.status}' for '${at}'`));
        const body = yield* res.arrayBuffer.pipe(Effect.mapError(lost));
        const bytes = /gzip/i.test(res.headers["content-encoding"] ?? "")
          ? yield* Effect.tryPromise({ try: () => unzip(new Uint8Array(body)), catch: lost })
          : new Uint8Array(body);
        return facebookPage(new TextDecoder().decode(bytes));
      }
      return { _tag: "unread" };
    }),
  );

// A picture's address as its page wrote it, in the one form a request sends, or
// undefined for what is no web address.  The download hands it to gallery-dl as
// a line of a file, where one with a line break would be two lines, a space
// before a `#` would end it, and a line that begins with `-` is an option.
const webAddress = (said: string | undefined) => {
  const url = URL.parse(said ?? "");
  return url !== null && /^https?:$/.test(url.protocol) ? url.href : undefined;
};

// Looks up what a Facebook link names.
const probeFacebook = (
  spawner: Spawner["Service"],
  route: Route,
  link: string,
  at: FacebookLink,
  run: Run,
  report: ProbeReport,
) =>
  Effect.gen(function* () {
    if (at._tag === "other") return yield* Effect.fail(engineError("unsupported", noReader, link));
    if (at._tag === "whole")
      return yield* Effect.fail(engineError("whole_page_not_yet", final, link));
    const requests = requestCount(report);
    const spacing = Math.max((yield* run.spacing.get) ?? 0, FACEBOOK_SPACING);
    // The files of the pages gallery-dl reads from `from` on, `most` at most,
    // each at its number there.
    const read = <E = never>(
      from: string,
      most: number,
      onFile: (n: number, m: Message) => Effect.Effect<void, E>,
    ): Effect.Effect<void, E | DownloaderError, Scope.Scope> =>
      runJson(
        spawner,
        run,
        route,
        // Its own spacing is no wait of the site's, as one Sites sets isn't.
        {
          ...requests,
          wait: (ms) => (ms <= spacing + 1 ? requests.again : requests.wait(ms)),
        },
        [
          "-o",
          `extractor.facebook.sleep-request=${spacing / 1000}`,
          // Whether it waits a minute, each time, to ask again for a picture
          // whose page came without its file.
          "-o",
          "extractor.facebook.fallback-retries=0",
          "--range",
          `1-${most}`,
          `${FACEBOOK}/${from}`,
        ],
        (m) => {
          const url = m.type === 3 ? webAddress(m.url) : undefined;
          return url === undefined ? Effect.void : onFile(num(m.kwdict, "num") ?? 1, { ...m, url });
        },
      ).pipe(
        // Facebook has one answer for what was removed and what it keeps from
        // this visitor.
        Effect.mapError((e) => {
          const error = e as DownloaderError;
          return error._tag === "gone"
            ? engineError("sign_in", refused, "HTTP 404")
            : run.cookies === undefined
              ? e
              : asAccount(error);
        }),
      );
    // The offer of `files`, as a post's or a picture's own.
    const offered = (own: Obj, files: ReadonlyArray<Message>, uncounted = false) =>
      Effect.map(
        itemOf(link, [{ type: 2, kwdict: { category: "facebook", ...own } }, ...files]),
        (made) => ({
          ...made,
          probed: {
            ...made.probed,
            offer: { ...made.probed.offer, ...(uncounted ? { uncounted: true as const } : {}) },
            data: { ...(made.probed.data as Obj), direct: true },
          },
        }),
      );
    const said = (post: FacebookPost): Obj => ({
      ...(post.owner === undefined ? {} : { user_id: post.owner }),
      ...(post.author === undefined ? {} : { username: post.author }),
      ...(post.text === undefined ? {} : { description: post.text }),
      ...(post.at === undefined ? {} : { date: new Date(post.at * 1000).toISOString() }),
    });
    // One picture, by its number; `post`, what the post that holds it says.
    const photo = (id: string, post?: FacebookPost) =>
      Effect.gen(function* () {
        let file: Message | undefined;
        yield* read(`photo/?fbid=${id}`, 1, (_, m) => Effect.sync(() => void (file ??= m)));
        if (file === undefined)
          return yield* Effect.fail(engineError("gallery_dl", unreadable, "a photo with no file"));
        // Its album's name, which gallery-dl titles it by, only where it says
        // nothing itself.
        const { title, caption, ...k } = file.kwdict;
        const own = post === undefined ? {} : said(post);
        const words = str(own, "description") ?? str({ caption: caption ?? null }, "caption");
        return yield* offered(
          {
            ...(words === undefined ? { title: title ?? null } : { description: words }),
            ...own,
            subcategory: "photo",
            id,
          },
          [{ ...file, kwdict: k }],
        );
      });
    const video = (id: string, post?: FacebookPost) => {
      const kwdict = { category: "facebook", subcategory: "video", id };
      return offered({ ...(post === undefined ? {} : said(post)), ...kwdict }, [
        {
          type: 3,
          url: `ytdl:${postLinkOf(kwdict)!}`,
          kwdict: { ...kwdict, filename: id, extension: "mp4" },
        },
      ]);
    };
    if (at._tag === "photo") return yield* photo(at.id);

    const page = yield* facebookPost(run, link, requests);
    if (page._tag === "sign_in") {
      const limited = networkLimit("the sign-in page");
      return yield* Effect.fail(run.cookies === undefined ? limited : asAccount(limited));
    }
    if (page._tag === "closed")
      return yield* Effect.fail(
        engineError("sign_in", refused, "This content isn't available right now"),
      );
    if (page._tag === "video") return yield* video(page.id);
    const post = page._tag === "post" ? page.post : undefined;
    if (post?.holds._tag === "unknown")
      return yield* Effect.fail(
        engineError("gallery_dl", unreadable, "a post that shares another"),
      );
    // Read by Arroxy itself, so no other downloader finds more there.
    if (post?.holds._tag === "nothing") return yield* Effect.fail(engineError("no_files", final));
    if (post?.holds._tag === "video") return yield* video(post.holds.id, post);
    yield* Effect.sleep(Duration.millis(spacing));
    if (post?.holds._tag === "photo") return yield* photo(post.holds.id, post);

    // A set, from its first picture on.  A page that says nothing Arroxy knows
    // leaves the link's own word for the post, whose set goes by it, and no
    // number to check what comes against.
    //
    // gallery-dl goes from picture to picture by what each page names next in
    // the set and, where it names none, as at a video or the set's end, by
    // the next one of its owner's, which may be one it had or another post's.
    // A set's pictures share its post's time, to the second, on every page
    // looked at; so the first one's time tells the rest, and the walk ends at
    // one of another time or one it had.  What it missed is told by its place.
    const holds = post?.holds._tag === "set" ? post.holds : undefined;
    const set = holds?.set ?? `pcb.${at.id}`;
    const count = holds?.count;
    const files = new Map<number, Message>();
    const had = new Set<string>();
    let time: string | undefined;
    const onwards = (id: string) => `photo/?fbid=${id}&set=${set}&setextract`;
    let from = holds?.first === undefined ? `media/set/?set=${set}` : onwards(holds.first);
    for (let before = 0; ;) {
      let next: string | undefined;
      const size = files.size;
      yield* read(from, (count ?? UNCOUNTED_MOST) - before, (n, m) =>
        Effect.suspend(() => {
          const id = str(m.kwdict, "id") ?? "";
          const date = str(m.kwdict, "date") ?? "";
          time ??= date;
          if (had.has(id) || date !== time) {
            next = undefined;
            return Effect.fail({ _tag: "strayed" as const });
          }
          had.add(id);
          files.set(before + n, m);
          requests.reach(files.size);
          next = str(m.kwdict, "next_photo_id");
          return report.progress({
            done: files.size,
            ...(count === undefined ? {} : { total: count }),
            unit: "entries",
          });
        }),
      ).pipe(
        Effect.catch((e) =>
          // Trouble that may pass, after some came: asked again from there.
          e._tag === "strayed" ||
          (files.size > size && e._tag === "engine_error" && e.class._tag === "backoff")
            ? Effect.void
            : Effect.fail(
                post === undefined && isRefused(e)
                  ? engineError("gallery_dl", unreadable, "the post's page wasn't understood")
                  : e,
              ),
        ),
      );
      before = Math.max(0, ...files.keys());
      // One that ended early is asked for again from where it stopped: it goes
      // on, or says why, which an earlier gallery-dl doesn't once it printed a
      // file (the header's facts).
      const all = before >= (count ?? UNCOUNTED_MOST);
      if (all || files.size === size || next === undefined || had.has(next)) break;
      from = onwards(next);
      yield* Effect.sleep(Duration.millis(spacing));
    }
    if (files.size === 0)
      return yield* Effect.fail(engineError("gallery_dl", unreadable, "a set with no file"));
    const places = Array.from({ length: Math.max(count ?? 0, ...files.keys()) }, (_, i) => i + 1);
    const first = files.get(Math.min(...files.keys()))!.kwdict;
    return yield* offered(
      {
        ...(post === undefined
          ? { username: first["username"] ?? null, date: first["date"] ?? null }
          : { ...said(post), id: post.id }),
        ...(post?.group === undefined ? {} : { group_id: post.group }),
        // "Photos from <author>'s post".
        ...(post?.text === undefined ? { title: first["title"] ?? null } : {}),
        subcategory: "post",
      },
      // One that didn't come, or a video among the pictures, by its place.
      places.map((n): Message => {
        const m = files.get(n);
        if (m === undefined) return { type: 3, url: "", kwdict: { filename: `#${n}` } };
        const { title: _, id: __, user_id: ___, caption: ____, ...k } = m.kwdict;
        return { ...m, kwdict: k };
      }),
      count === undefined,
    );
  });
const isRefused = (e: DownloaderError) =>
  e._tag === "engine_error" && e.class._tag === "downloader" && e.class.why === "refused";
// Facebook's limit on a network without an account (`networkLimit`), met with
// one: its sign-in page then means that it no longer knows the account.
const asAccount = (e: DownloaderError): DownloaderError =>
  e._tag !== "engine_error" || e.class._tag !== "downloader" || e.class.why !== "turned_away"
    ? e
    : e.said === undefined
      ? engineError("sign_in", refused, e.raw)
      : { ...e, class: { _tag: "downloader", why: "turned_away" } };

// Whether a message is kept, given those kept so far, for a post whose header
// is printed again alike (Wikimedia Commons prints a file page's header once
// for each older version of the file): one post, whose first files are its
// current ones, so the repeated header and every message after it, up to a
// different header, are left out.
const firstOfRepeats = () => {
  let again = false;
  return (kept: ReadonlyArray<Message>, m: Message) => {
    if (m.type === 2) {
      const text = JSON.stringify(m.kwdict);
      again = kept.some((x) => x.type === 2 && JSON.stringify(x.kwdict) === text);
    }
    return !again;
  };
};
// A message as one post's, for a post whose header is printed again before
// each file: an Imgur album's, each time the image's own data with the
// album's under `album` (imgur.py, `ImgurAlbumExtractor`; captured
// 2026-12-02).  Its first header stands for the album, with the album's
// title, text and date, and the headers after it are left out (undefined).
// Every other message passes as printed.
const albumHeaders = () => {
  let current: string | undefined;
  return (m: Message): Message | undefined => {
    if (m.type !== 2) return m;
    const album = str(m.kwdict, "category") === "imgur" ? m.kwdict["album"] : undefined;
    const id = isObj(album) ? idOf(album, "id") : undefined;
    const last = current;
    current = id;
    if (id === undefined || !isObj(album)) return m;
    if (id === last) return undefined;
    return {
      ...m,
      kwdict: {
        ...m.kwdict,
        title: album["title"] ?? null,
        description: album["description"] ?? null,
        date: album["date"] ?? null,
      },
    };
  };
};
// What a post is (ARCHITECTURE.md, Engines, "A post's video hosted at the
// post's own site"), from its messages: `files` for images and documents
// alone, `video` for one video alone, else `post`, a link gallery-dl hands
// on to another extractor counting as a video the post embeds.
type Shape = "files" | "video" | "post";
const shapeOf = (messages: ReadonlyArray<Message>): Shape => {
  const files = filesOf(messages);
  const videos = files.filter((f) => f.kind === "video").length;
  const handed = messages.some((m) => m.type === 6);
  if (handed || (videos > 0 && files.length > videos) || videos > 1) return "post";
  return videos === 1 ? "video" : "files";
};
// One video of a post, as gallery-dl serves it, with where the site's
// video downloader finds it.  The files the post leaves out are said by
// the offer that stands for the post (`whole`), never by one of its
// videos', or each would say them again.
const videoOffer = (
  link: string,
  messages: ReadonlyArray<Message>,
  file: VideoFile,
  whole = false,
) => {
  const made = offerOf(link, messages, (f) => f.index === file.index);
  const { skipped: _, soundLeftOut: _sound, ...rest } = made.offer;
  const { data, staleAt } = made;
  const offer: Offer = whole ? made.offer : rest;
  const v = file.video;
  return {
    offer: v.handOff === undefined ? offer : { ...offer, handOff: v.handOff },
    data,
    ...(staleAt === undefined ? {} : { staleAt }),
    video: v,
  };
};
const videosOf = (messages: ReadonlyArray<Message>) =>
  filesOf(messages).filter((f): f is VideoFile => f.kind === "video");
const probedOf = (r: { readonly offer: Offer; readonly data: Data; readonly staleAt?: string }) =>
  Effect.succeed({
    _tag: "probed" as const,
    probed: probedFrom(r),
    appliedAtSite: [],
  });
// A post's probe from its messages without a walk: its one video where it
// is all the post holds, else what it holds of its own, its images and
// documents; given `own`, that video alone, `gone` when the post no longer
// has it.  Its offer goes by the post's own link (`ownLinkOf`).
const itemOf = (asked: string, messages: ReadonlyArray<Message>, own?: string) =>
  Effect.gen(function* () {
    const link = ownLinkOf(asked, messages);
    const videos = videosOf(messages);
    if (own !== undefined) {
      const file = videos.find((f) => f.video.id === own);
      if (file === undefined) return yield* Effect.fail<DownloaderError>({ _tag: "gone" });
      return yield* probedOf(videoOffer(link, messages, file));
    }
    if (shapeOf(messages) === "video") {
      return yield* probedOf(videoOffer(link, messages, videos[0]!, true));
    }
    const images = offerOf(link, messages, (f) => f.kind !== "video");
    // A direct link to a document or an archive, read without a request: a
    // whole file is the catch-all's, which shows how much of it has come.
    if (
      str(metaOf(messages), "category") === "directlink" &&
      images.offer.parts.some((p) => p.kind === "document")
    )
      return yield* Effect.fail(engineError("unsupported", noReader, "a direct link to a file"));
    // gallery-dl read the post and found no file, or none Arroxy can make
    // anything of: its own answer, which says nothing sure about the site
    // (yt-dlp reads TikTok's posts while TikTok's challenge gives gallery-dl
    // nothing), so the next downloader has its turn; the code names the
    // failure where none reads the post.
    if (images.offer.formats.length === 0) {
      const skipped = skippedOf(messages);
      return yield* Effect.fail(
        skipped.length === 0
          ? engineError("no_files", nothing)
          : engineError("files_unsupported", nothing, undefined, {
              names: skipped.slice(0, 3).join(", "),
              count: skipped.length,
            }),
      );
    }
    return yield* probedOf(images);
  });
// A post's own entries, from its position: each video, by its own id, with
// the offer gallery-dl gives it, then each link it hands on.
const postEntries = (link: string, messages: ReadonlyArray<Message>): Array<Entry> => {
  const videos = videosOf(messages).map((file): Entry => {
    const { video, ...made } = videoOffer(link, messages, file);
    const { offer } = made;
    return {
      link,
      id: video.id,
      isList: false,
      position: 0,
      ...(offer.catalog.title === undefined ? {} : { title: offer.catalog.title }),
      ...(offer.catalog.date === undefined ? {} : { date: offer.catalog.date }),
      probed: probedFrom(made),
    };
  });
  const handed = messages
    .filter((m) => m.type === 6)
    .map((m): Entry => ({ link: m.url!, isList: false, position: 0 }));
  return [...videos, ...handed].map((e, i) => ({ ...e, position: i + 1 }));
};

// A post that is a list of kind `post` (see docs/adr/0010-items-keyed-by-site-id.md), by its own link: its header,
// its own offer of its images and documents, and its entries, its videos
// and the links it hands on.
const postListOf = (own: string, messages: ReadonlyArray<Message>) => {
  const made = offerOf(own, messages, (f) => f.kind !== "video");
  const { offer } = made;
  const list: ListHeader = {
    link: own,
    kind: "post",
    newestFirst: false,
    ...(offer.catalog.title === undefined ? {} : { title: offer.catalog.title }),
  };
  return {
    list,
    probed: probedFrom({ ...made, offer: { ...offer, list } }),
    entries: postEntries(own, messages),
  };
};

// ---- Lists: a profile, a blog, a gallery or a manga.

// A post's own link, as its site's extractor names it, else the link it
// was asked by: the link an offer and a post's list go by, which Sites
// keys them by, so a Bluesky post asked by its author's handle is keyed
// by the DID (see docs/adr/0010-items-keyed-by-site-id.md).
const ownLinkOf = (asked: string, messages: ReadonlyArray<Message>) => {
  return postLinkOf(metaOf(messages)) ?? asked;
};

// A post's own link, from what its site's extractor says of it, which
// Sites keys the entry by; none for a site whose posts it can't link.
const idOf = (k: Obj, key: string) => {
  const v = k[key];
  return typeof v === "string" && v !== "" ? v : typeof v === "number" ? String(v) : undefined;
};
export const postLinkOf = (k: Obj): string | undefined => {
  const at = (key: string) => idOf(k, key);
  switch (str(k, "category")) {
    case "instagram": {
      const code = at("post_shortcode") ?? at("shortcode");
      return code === undefined ? undefined : `https://www.instagram.com/p/${code}/`;
    }
    case "twitter": {
      const id = at("tweet_id");
      return id === undefined ? undefined : `https://x.com/i/status/${id}`;
    }
    case "reddit": {
      const permalink = at("permalink");
      if (permalink?.startsWith("/") === true) return `https://www.reddit.com${permalink}`;
      const id = at("id");
      return id === undefined ? undefined : `https://www.reddit.com/comments/${id}/`;
    }
    // A post by its number: its `pfbid…` differs from link to link.  A post
    // of one picture or video is that one, so its links lead to one item.
    case "facebook": {
      const id = at("id");
      if (id === undefined) return undefined;
      const of = str(k, "subcategory");
      if (of === "video") return `https://www.facebook.com/watch/?v=${id}`;
      if (of === "photo") return `https://www.facebook.com/photo/?fbid=${id}`;
      const group = at("group_id");
      if (group !== undefined) return `https://www.facebook.com/groups/${group}/posts/${id}`;
      const user = at("user_id");
      return user === undefined ? undefined : `https://www.facebook.com/${user}/posts/${id}`;
    }
    // By its author's DID, which a handle change keeps (see docs/adr/0010-items-keyed-by-site-id.md).
    case "bluesky": {
      const author = k["author"];
      const did = isObj(author) ? str(author, "did") : undefined;
      const id = at("post_id");
      return did === undefined || id === undefined
        ? undefined
        : `https://bsky.app/profile/${did}/post/${id}`;
    }
    case "tumblr": {
      const blog = at("blog_name");
      const id = at("id");
      return blog === undefined || id === undefined
        ? undefined
        : `https://${blog}.tumblr.com/post/${id}`;
    }
    case "pixiv": {
      const id = at("id");
      return id === undefined ? undefined : `https://www.pixiv.net/artworks/${id}`;
    }
    // Its `user` is its author's name, which a link to it needs a place
    // for but no one reads: the post's id names it.
    case "tiktok": {
      const id = at("id");
      const kind = str(k, "post_type") === "image" ? "photo" : "video";
      return id === undefined
        ? undefined
        : `https://www.tiktok.com/@${at("user") ?? ""}/${kind}/${id}`;
    }
    case "deviantart":
      return at("url");
    case "imgur": {
      const album = k["album"];
      const albumId = isObj(album) ? idOf(album, "id") : undefined;
      if (albumId !== undefined) return `https://imgur.com/a/${albumId}`;
      const id = at("id");
      return id === undefined ? undefined : `https://imgur.com/${id}`;
    }
    // A wiki's page lists its pictures, each of which has a page of its own.
    default:
      return at("post_url") ?? at("descriptionurl");
  }
};
// The page of a wiki a listing is of, as people read it; `""` for a whole
// wiki's files, and none where the site is no wiki, whose every message says
// where its pictures are kept.
const wikiPage = (k: Obj): string | undefined =>
  str(k, "imagerepository") === undefined ? undefined : (str(k, "page") ?? "").replaceAll("_", " ");

// The site's own id for the account whose page a listing is (see docs/adr/0010-items-keyed-by-site-id.md), from
// a post's data or a profile's own (`info`), on the sites that let an
// account's name change and give that id on every post of a user's page
// (gallery-dl 1.32.19): X's `user` (the page's owner, where `author` is
// a post's, as a like's or a retweet's), Instagram's `user` (where
// `owner_id` is a collab post's author), Bluesky's `user` with its
// `metadata=user` option (a like's `author` is the liked post's), and
// TikTok's `author` on a profile's or its stories' posts, which are the
// account's own, or its `avatar` extractor's data.  Tumblr,
// DeviantArt and Imgur give none on every post, so their pages keep names.
const accountOf = (k: Obj): string | undefined => {
  const tiktok = str(k, "category") === "tiktok";
  const own =
    str(k, "subcategory") === (tiktok ? "avatar" : "info") ? k : k[tiktok ? "author" : "user"];
  if (!isObj(own)) return undefined;
  switch (str(k, "category")) {
    case "tiktok":
    case "twitter":
    case "instagram":
      return idOf(own, "id");
    case "bluesky":
      return str(own, "did");
    default:
      return undefined;
  }
};
// The link to the profile data gallery-dl's `info` extractor prints for
// the account whose page `link` is, as Sites' rules name such a page
// (`Walk.account`): X's and Instagram's user segment (a user's stories'
// second), X's `i/user/<id>` as `id:<id>`, Bluesky's `profile/<handle>`,
// TikTok's `@<user>`.
export const infoLinkOf = (link: string): string | undefined => {
  let u: URL;
  try {
    u = new URL(link);
  } catch {
    return undefined;
  }
  const host = u.hostname.replace(/^(?:www|mobile)\./, "");
  const [a, b, c] = u.pathname.split("/").filter((p) => p !== "");
  if (a === undefined) return undefined;
  if (host === "x.com" || host === "twitter.com")
    return a === "i" && b === "user" && c !== undefined
      ? `https://x.com/id:${c}/info`
      : `https://x.com/${a}/info`;
  if (host === "instagram.com") {
    const user = a === "stories" ? b : a;
    return user === undefined ? undefined : `https://www.instagram.com/${user}/info/`;
  }
  if (host === "bsky.app" && a === "profile" && b !== undefined)
    return `https://bsky.app/profile/${b}/info`;
  // TikTok has no `info` extractor; its `avatar` one prints the profile.
  if (host === "tiktok.com" && a.startsWith("@")) return `https://www.tiktok.com/${a}/avatar`;
  return undefined;
};

// The extractors gallery-dl names a listing by (its `subcategory`), which
// show a list link at its first message, even one holding a single post:
// every listing of posts among the extractors of Tumblr, DeviantArt, pixiv,
// Reddit and Instagram (`gallery-dl --list-extractors`, 1.32.21; the lists
// of people, `followers` and `following`, and of one picture, `avatar`, are
// not).  Other sites' extractors are not audited: a listing missing here is
// still a list once it yields a second post, where one post taken for a list
// would stay a list of it.  So a name that another site's extractor gives to
// one post is a listing only at the sites `SITE_LISTINGS` names (`gallery`,
// gallery-dl's own class for one gallery of pictures, which BBC's and dozens
// of others' are; `media`, one file at Bunkr, Cyberdrop or Newgrounds), or
// left out (`status`, Weibo's; `journal`, Fur Affinity's).
const LIST_SUBCATEGORIES = new Set([
  "user",
  "posts",
  "timeline",
  "tweets",
  "subreddit",
  "home",
  "feed",
  "blog",
  "manga",
  "artworks",
  "favorite",
  "likes",
  "tag",
  "hashtag",
  "search",
  "folder",
  "collection",
  "day",
  "scraps",
  "gallery-search",
  "watch",
  "watch-posts",
  "followed",
  "ranking",
  "series",
  "photos",
  "reels",
  "reposts",
  "with-replies",
  "articles",
  "saved",
  "stories",
  "highlights",
  "tagged",
]);
const SITE_LISTINGS = new Set(["deviantart:gallery", "twitter:media", "bluesky:media"]);
// The listings that are a site's own search, a list of kind `search`
// (gallery-dl's `TwitterSearchExtractor` and `BlueskySearchExtractor`).
const SEARCH_LISTINGS = new Set(["twitter:search", "bluesky:search"]);
// Whether a message's extractor is a listing's.  A DeviantArt group's
// listings are named as a person's after `group-` (`group-folder`), a
// Reddit user's by what of theirs it lists (`user-submitted`), a
// subreddit's and the home feed's by their sort (`redditListing`); captured
// 2026-12-02.
const isListing = (k: Obj) => {
  const site = str(k, "category") ?? "";
  const sub = str(k, "subcategory") ?? "";
  const name =
    site === "deviantart"
      ? sub.replace(/^group-/, "")
      : site === "reddit"
        ? sub.replace(/^user-.*$/, "user")
        : sub;
  return LIST_SUBCATEGORIES.has(name) || SITE_LISTINGS.has(`${site}:${name}`) || redditListing(k);
};
// The listings of many accounts' posts that a term picks, not one account's
// page: the list is named by that term, which its link holds.
const BY_TERM = new Set(["tag", "hashtag", "search", "subreddit"]);
// What a link names such a list by: a query (`?q=`, `?tags=`), else the segment
// after the path's last marker (`/tag/landscape`, `/BLOG/tagged/TAG`,
// `/en/tags/TAG/artworks`, `/hashtag/cats`, `/r/aww/top/`).  `undefined` when
// it names none.
const termOf = (link: string): string | undefined => {
  try {
    const u = new URL(link);
    for (const key of ["q", "query", "word", "tags"]) {
      const q = u.searchParams.get(key);
      if (q !== null && q.trim() !== "") return q;
    }
    const parts = u.pathname.split("/").filter((x) => x !== "");
    // One with a segment after it, since a tag can be named as a marker is.
    const at = parts.findLastIndex(
      (x, i) =>
        i < parts.length - 1 && ["tag", "tagged", "tags", "hashtag", "search", "r"].includes(x),
    );
    const term = at < 0 ? undefined : parts[at + 1];
    return term === undefined ? undefined : decodeURIComponent(term);
  } catch {
    return undefined;
  }
};
// A subreddit is walked as `subreddit` (Reddit's hot), or `subreddit-<sort>`
// for a link with a sort or a search, and the user's home feed likewise as
// `home` (the best sort) or `home-<sort>`.  Every sort but `new`, and a
// search that isn't asked for by date (`sort=new` in its link), is a ranking,
// which shows posts out of date order (a capture's `/top/` runs 11-28, 11-28,
// 11-29, 11-28) and changes as votes come in.
const redditListing = (k: Obj) => {
  const sub = str(k, "subcategory") ?? "";
  return str(k, "category") === "reddit" && /^(?:subreddit|home)(?:-|$)/.test(sub);
};
// The home feed (`home`, `home-best` and the like), not a site-wide search
// (`home-search`) or `popular`, which the same extractor takes.
const redditHome = (k: Obj) =>
  str(k, "category") === "reddit" &&
  /^home(?:-(?:best|hot|new|top|rising|controversial))?$/.test(str(k, "subcategory") ?? "");
const redditRanking = (k: Obj, link: string) => {
  if (!redditListing(k)) return false;
  const sub = str(k, "subcategory") ?? "";
  if (sub.endsWith("-new")) return false;
  if (!sub.endsWith("-search")) return true;
  try {
    return new URL(link).searchParams.get("sort") !== "new";
  } catch {
    return true;
  }
};
// DeviantArt's tag listing is the site's ranking, whose first posts are not
// its newest (a capture's dates run 2020, 2017, 2022) and which differs at
// each listing; Reddit's sorts and searches are rankings too (below); other
// sites' tags and searches are not checked.
const rankedList = (k: Obj, link: string) =>
  (str(k, "category") === "deviantart" && str(k, "subcategory") === "tag") ||
  redditRanking(k, link);
// Whether a run's first message only hops to the listing its link stands
// for: a profile's (PROFILE_LISTINGS), or an X hashtag's, which gallery-dl
// reads by X's search for the tag.
const isHop = (m: Message) => {
  const site = str(m.kwdict, "category") ?? "";
  const sub = str(m.kwdict, "subcategory");
  return (
    m.type === 6 &&
    ((sub === "user" && PROFILE_LISTINGS.has(site)) || (site === "twitter" && sub === "hashtag"))
  );
};
// How many rows a walk's batch holds before the core is asked whether to
// go on.
const BATCH = 20;
// Why a listing stopped before gallery-dl ended it: the walk had enough.
class Enough {}

// Where a continued walk goes on: past `at`, whose posts and links made
// `rows` rows, reading again and leaving out the rows after them up to
// `position`, the last one given, as those of a post cut in its middle.
interface Place extends Passed {
  readonly rows: number;
}
interface Cursor {
  readonly position: number;
  readonly at: Place;
}
// None for a cursor with a position alone, which an older Arroxy kept: that
// counts posts and links together, and no post that made no row, so it says
// of neither how many to pass.  The walk then gives the list again from its
// top, and with it what an earlier one passed over unseen.
const cursorOf = (j: Json | undefined): Cursor | undefined => {
  const at = isObj(j) ? j["at"] : undefined;
  if (!isObj(j) || !isObj(at)) return undefined;
  const [position, posts, links, rows] = [
    num(j, "position"),
    num(at, "posts"),
    num(at, "links"),
    num(at, "rows"),
  ];
  return position === undefined || posts === undefined || links === undefined || rows === undefined
    ? undefined
    : { position, at: { posts, links, rows } };
};

// A link walked, which may still be one post: it is a list once gallery-dl
// yields a second post, a link for another extractor before any post, or
// names its extractor as a listing's; then each post, with its files, is an
// item entry whose whole offer the listing gave, or a list entry of kind
// `post` where it is one (`shapeOf`), and each link handed on, as a manga's
// chapters, an entry its own probe reads.  One post that is a `post` lists
// its videos and the links it hands on, and its offer holds its images.
// A profile's or an X hashtag's run only hops to its listing (`isHop`), which
// is walked in a second run, under the link's own name and kind: a hashtag
// is no search, though X's search lists it.
// Positions count from the list's top.  `cursor` says where the last row is
// (`Cursor`) and, after a hop, the listing hopped to, which a continued
// walk runs from there.
// The listing stops as soon as the walk has enough.
const probeList = (
  spawner: Spawner["Service"],
  route: Route,
  link: string,
  run: Run,
  report: ProbeReport,
  cursor: Json | undefined,
  // An account's page (`Walk.account`), whose header names its account.
  accountPage: boolean,
) =>
  Effect.gen(function* () {
    const went = cursorOf(cursor);
    const given = went?.position ?? 0;
    const from: Place = went?.at ?? { ...TOP, rows: 0 };
    // gallery-dl reads the posts before `from` again to pass them.
    const requests = requestCount(report);
    requests.reach(given);
    // The listing hopped to, once a run showed it.
    let listing = isObj(cursor) ? str(cursor, "listing") : undefined;
    // Each with where a walk goes on after it.
    const rows: Array<{ readonly entry: Entry; at: Place }> = [];
    let position = from.rows;
    // The latest place no post was open at.
    let place = from;
    let listed = false;
    let title: string | undefined;
    let post: { readonly meta: Obj; readonly files: Array<Message> } | undefined;
    // The header the listing reported, which its probe's offer carries too.
    let reported: ListHeader | undefined;
    const header = (k: Obj, account: string | undefined): ListHeader => {
      return {
        link,
        kind:
          listing === undefined &&
          SEARCH_LISTINGS.has(`${str(k, "category")}:${str(k, "subcategory")}`)
            ? "search"
            : "gallery",
        // A profile lists its newest posts first; a manga its chapters and a
        // wiki's page its pictures in order, a tag or a search as the site
        // ranks them.
        newestFirst:
          str(k, "category") !== "mangadex" && wikiPage(k) === undefined && !rankedList(k, link),
        ...(rankedList(k, link) ? { changes: true } : {}),
        ...(account === undefined ? {} : { account }),
        ...(title === undefined ? {} : { title }),
      };
    };
    const send = (force: boolean, last = force) =>
      Effect.gen(function* () {
        // A full batch waits for the row after it, so the last is known.
        if (rows.length === 0 || (!force && rows.length <= BATCH)) return;
        const batch = rows.splice(0, force ? rows.length : BATCH);
        // `last`: the tool has listed all, so no row follows the batch.
        const answer = yield* report.entries(
          batch.map((r) => r.entry),
          {
            position: batch.at(-1)!.entry.position,
            at: { ...batch.at(-1)!.at },
            ...(listing === undefined ? {} : { listing }),
          },
          last,
        );
        if (answer === "enough") return yield* Effect.fail(new Enough());
      });
    // The list's next row, but one an earlier walk gave.
    const row = (entry: Omit<Entry, "position">) =>
      Effect.suspend(() => {
        position++;
        requests.reach(position);
        if (position <= given) return Effect.void;
        rows.push({ entry: { ...entry, position }, at: place });
        return send(false);
      });
    const begin = (k: Obj) =>
      Effect.gen(function* () {
        if (listed) return;
        listed = true;
        title =
          (redditHome(k) ? "Home" : undefined) ??
          (BY_TERM.has(str(k, "subcategory") ?? "") || redditListing(k)
            ? termOf(link)
            : undefined) ??
          xTabTitle(k, link) ??
          uploaderOf(k) ??
          str(k, "manga") ??
          (wikiPage(k) === undefined ? str(k, "title") : wikiPage(k) || undefined);
        // An account's page names its account by its first message, else
        // by the profile's own data.
        const account =
          accountOf(k) ??
          (page === undefined ? undefined : accountOf(yield* Effect.scoped(infoOf(page))));
        reported = header(k, account);
        yield* report.list(reported);
      });
    // The post being read ends: an entry, with the offer its files give.
    const close = Effect.gen(function* () {
      const p = post;
      post = undefined;
      if (p === undefined || !p.files.some((m) => m.type === 3)) return;
      const meta = { ...p.files[0]!.kwdict, ...p.meta };
      const own = postLinkOf(meta);
      // A post its site's extractor gives no link of has nothing an entry
      // could be read by again: its row leads nowhere, which Sites counts.
      if (own === undefined) return yield* row({ link: "", isList: false });
      const messages: ReadonlyArray<Message> = [{ type: 2, kwdict: p.meta }, ...p.files];
      const shape = shapeOf(messages);
      const made =
        shape === "video"
          ? videoOffer(own, messages, videosOf(messages)[0]!, true)
          : offerOf(own, messages);
      const { offer } = made;
      // A post of nothing Arroxy can download still gets its row, with no
      // offer, so its task probes it and fails naming its files.
      const nothing = offer.formats.length === 0;
      if (nothing && (offer.skipped ?? []).length === 0 && offer.soundLeftOut !== true) return;
      const shown = {
        link: own,
        ...(offer.catalog.title === undefined ? {} : { title: offer.catalog.title }),
        ...(offer.catalog.date === undefined ? {} : { date: offer.catalog.date }),
        catalog: offer.catalog,
      };
      // A post list carries what the listing gave of it, so its own walk
      // runs no listing again.
      const postListing = (): NonNullable<Entry["listed"]> => {
        const p = postListOf(own, messages);
        return { probed: p.probed, entries: p.entries, cursor: { position: p.entries.length } };
      };
      yield* row(
        shape === "post"
          ? { ...shown, isList: true, listKind: "post", listed: postListing() }
          : {
              ...shown,
              isList: false,
              ...(nothing ? {} : { probed: probedFrom(made) }),
            },
      );
    });
    // Until the output shows a list, the link may name one post: its
    // messages wait here, and the probe ends as an item's if no list shows.
    // One that goes on is a list, however little of it is left.
    let held: Array<Message> | undefined =
      listing === undefined && went === undefined ? [] : undefined;
    const heldAt: Array<Passed> = [];
    // Where an account's page finds its account when its listing names
    // none: the profile's own data.
    const page = accountPage ? infoLinkOf(link) : undefined;
    const posts = () => held?.filter((x) => x.type === 2).length ?? 0;
    const first = firstOfRepeats();
    const onMessage = (m: Message, at: Passed) =>
      Effect.gen(function* () {
        if (held !== undefined) {
          if (!first(held, m)) return;
          if (isHop(m)) {
            listing = m.url!;
            held = undefined;
            return;
          }
          held.push(m);
          heldAt.push(at);
          const list =
            (m.type === 6 && posts() === 0) || (m.type === 2 && posts() > 1) || isListing(m.kwdict);
          if (!list) return;
          const seen = held;
          held = undefined;
          for (const [i, x] of seen.entries()) yield* listMessage(x, heldAt[i]!);
          return;
        }
        yield* listMessage(m, at);
      });
    const listMessage = (m: Message, at: Passed) =>
      Effect.gen(function* () {
        yield* begin(m.kwdict);
        if (m.type === 2) {
          yield* close;
          // All before this post has ended, the last row's post too.
          place = { ...at, posts: at.posts - 1, rows: position };
          const last = rows.at(-1);
          if (last !== undefined) last.at = place;
          post = { meta: m.kwdict, files: [] };
        } else if (m.type === 3) {
          post ??= { meta: {}, files: [] };
          post.files.push(m);
        } else {
          yield* close;
          if (at.posts === 0) place = { ...at, rows: position + 1 };
          const chapter = str(m.kwdict, "chapter") ?? idOf(m.kwdict, "chapter");
          const name = str(m.kwdict, "title");
          yield* row({
            link: m.url!,
            isList: false,
            ...(name === undefined ? {} : { title: name }),
            ...(chapter === undefined ? {} : { siteNumber: chapter }),
          });
        }
      });
    // One run over `target`, reading its messages; a failure ends the walk.
    // Each Bluesky post's `user` is its page's owner (`accountOf`).
    const runOn = (target: string) =>
      runJson(
        spawner,
        run,
        route,
        requests,
        ["-o", "extractor.bluesky.metadata=user", target],
        onMessage,
        from,
        () => listed,
      ).pipe(
        // The rows read before it failed are kept, but the post it was
        // reading, whose files may not all be there.
        // Where they are all the walk wants, it has ended well.
        Effect.tapError((e) => (e instanceof Enough ? Effect.void : send(true, false))),
      );
    // A user's page that listed no post: its account, from the profile
    // data `info` prints, which its header needs (see docs/adr/0010-items-keyed-by-site-id.md); nothing for any
    // other link.
    const infoOf = (target: string | undefined) =>
      Effect.gen(function* () {
        if (target === undefined) return {};
        const seen: Array<Message> = [];
        yield* runJson(spawner, run, route, requests, [target], (m) =>
          Effect.sync(() => void seen.push(m)),
        );
        return seen.find((m) => m.type === 2)?.kwdict ?? {};
      });
    const walk = Effect.gen(function* () {
      if (listing !== undefined) yield* runOn(listing);
      else {
        yield* runOn(link);
        if (listing !== undefined) yield* runOn(listing);
      }
      // Nothing printed at all for an account's page: an empty list, not
      // a post.
      if (held !== undefined && !(held.length === 0 && accountPage)) return held;
      yield* close;
      // One that goes on and finds no more has its header already, but an
      // account's page is known by the account its header names.
      if (!listed && (went === undefined || accountPage)) yield* begin({});
      yield* send(true);
      return undefined;
    }).pipe(Effect.scoped);
    const one = yield* walk.pipe(
      Effect.catch((e) => (e instanceof Enough ? Effect.succeed(undefined) : Effect.fail(e))),
    );
    // No list showed: the link's one post, as an item's probe gives it, or
    // the `post` it is.
    if (one !== undefined && shapeOf(one) !== "post") return yield* itemOf(link, one);
    if (one !== undefined) {
      const { list, probed, entries } = postListOf(ownLinkOf(link, one), one);
      yield* report.list(list);
      if (entries.length > 0) yield* report.entries(entries, { position: entries.length }, true);
      return { _tag: "probed" as const, probed, appliedAtSite: [] };
    }
    const h = reported ?? header({}, undefined);
    return {
      _tag: "probed" as const,
      probed: {
        offer: {
          link,
          catalog: title === undefined ? {} : { title },
          parts: [],
          formats: [],
          outputs: [],
          list: h,
        },
        data: { link, files: [] } satisfies Data as unknown as Json,
      },
      appliedAtSite: [],
    };
  });

// Which of `files` the name `n` in a work folder may be, whole or `.part`, as
// `-f` names it, two of one name both; it writes `_` for what no file name
// holds.
const filesAt = (files: Data["files"], n: string) => {
  const own = n.replace(/^\d+_/, "");
  return files.filter((f) => {
    const name = `${f.name.replace(/["*:<>?|/\\]/g, "_")}.`;
    return [n, own].some((x) => x.replace(/["*:<>?|\\]/g, "_").startsWith(name));
  });
};

// Removes a file gallery-dl would go on from, or keep, and may not.  Windows
// refuses while another program has it open, as antivirus does for a moment:
// the fetch then waits, since the file is still there.
const clear = (fs: FileSystem.FileSystem, file: string) =>
  fs.remove(file, { force: true }).pipe(
    Effect.andThen(fs.exists(file)),
    Effect.flatMap((still) => (still ? Effect.fail("still there") : Effect.void)),
    Effect.mapError((e) => engineError("write", backoff, String(e))),
  );

const stemOf = (name: string) => name.replace(/\.[^.]*$/, "");

// Compares the file at `path`, whole or not, with the site's at `url`.
const compared = (fs: FileSystem.FileSystem, run: Run, path: string, url: string | undefined) =>
  Effect.gen(function* () {
    if (url === undefined || !/^https?:/i.test(url)) return "cannot";
    const size = Number((yield* fs.stat(path)).size);
    if (size === 0) return "yes";
    const read = (from: number, length: number) =>
      Stream.runCollect(fs.stream(path, { offset: from, bytesToRead: length })).pipe(
        Effect.map((chunks) => new Uint8Array(Buffer.concat([...chunks]))),
      );
    const headers = { accept: "*/*", "user-agent": run.cookies?.userAgent ?? "Mozilla/5.0" };
    return (yield* continues({ http: run.http, url, headers }, { size, read })).is;
  });
// What the adapter notes in a work folder, in one file.  `tried`: the `.part`
// files whose last check didn't get through (`goesOn`).  `goneOn`: the files
// gone on from and not yet compared whole, by their names without the ending,
// which gallery-dl may put right as it finishes one, with the address each was
// the same at.  `spent`: the `.part` files whose address serves gallery-dl
// alone, or a single request: from then on each is gallery-dl's alone to use,
// where it is held to their version (`heldToVersion`).  `once`: those it isn't
// held to whose address agreed but serves a single request: gone on from once.
// Notes there but not to be read, as while antivirus holds them, are waited
// for: without `goneOn` a file joined from two addresses would be kept.
interface Notes {
  readonly tried: ReadonlyArray<string>;
  readonly spent: ReadonlyArray<string>;
  readonly once: ReadonlyArray<string>;
  readonly goneOn: { readonly [stem: string]: string };
}
const NOTES = "compared.json";
// What the site said of each `.part`'s version as gallery-dl began it, which
// Arroxy's add-on in gallery-dl writes, and holds each later answer to
// (`arroxy_version_gallerydl.py`).
const VERSIONS = "versions.json";
const PART = ".part";
// The `.part` files in `folder` whose version `addOn` holds gallery-dl to, since
// it noted them; none for a gallery-dl whose build carries no such add-on.  Notes
// there but not to be read, as while antivirus holds them, are waited for.
const heldToVersion = (
  fs: FileSystem.FileSystem,
  folder: string,
  addOn: string | undefined,
): Effect.Effect<ReadonlySet<string>, DownloaderError> =>
  Effect.gen(function* () {
    if (addOn === undefined) return new Set<string>();
    if (!(yield* fs.exists(path.join(addOn, "gallerydl", "arroxy_version_gallerydl.py"))))
      return new Set<string>();
    const text = yield* fs.readFileString(`${folder}/${VERSIONS}`);
    try {
      const noted = JSON.parse(text) as unknown;
      return new Set(isObj(noted) ? Object.keys(noted) : []);
    } catch {
      return new Set<string>(); // cut off by a crash
    }
  }).pipe(
    Effect.catch((e) =>
      e.reason._tag === "NotFound"
        ? Effect.succeed(new Set<string>())
        : Effect.fail(engineError("write", backoff, String(e))),
    ),
  );
const notesIn = (fs: FileSystem.FileSystem, folder: string) =>
  Effect.gen(function* () {
    const file = `${folder}/${NOTES}`;
    const text = yield* fs
      .readFileString(file)
      .pipe(
        Effect.catch((e) =>
          e.reason._tag === "NotFound"
            ? Effect.succeed("")
            : Effect.fail(engineError("write", backoff, String(e))),
        ),
      );
    let read: Partial<Notes> = {};
    try {
      read = JSON.parse(text) as Partial<Notes>;
    } catch {
      // None, or one cut off by a crash: as none.
    }
    const tried = new Set(read.tried ?? []);
    const spent = new Set(read.spent ?? []);
    const once = new Set(read.once ?? []);
    const goneOn = new Map(Object.entries(read.goneOn ?? {}));
    // Fails when it can't be written.  Written beside it and renamed over it,
    // or in place where Windows refuses that, as yt-dlp's adapter does, so a
    // crash mid-write never loses a note made before.
    const write = Effect.suspend(() => {
      if (tried.size + spent.size + once.size + goneOn.size === 0)
        return fs.remove(file, { force: true });
      const text = JSON.stringify({
        tried: [...tried],
        spent: [...spent],
        once: [...once],
        goneOn: Object.fromEntries(goneOn),
      });
      return Effect.andThen(
        fs.writeFileString(`${file}.new`, text),
        Effect.catch(fs.rename(`${file}.new`, file), () => fs.writeFileString(file, text)),
      );
    }).pipe(Effect.mapError((e) => engineError("write", backoff, String(e))));
    return { tried, spent, once, goneOn, write, keep: Effect.ignore(write) };
  });

// Whether a refusal is the address's, not a busy site's.
const usedUp = (status: number) =>
  status >= 400 && status < 500 && status !== 408 && status !== 429;
// Whether gallery-dl may go on from the `.part` named `n`.  A check that
// doesn't get through says nothing of the file, and deletes nothing.  The first
// time, the post is looked up again, which fails by itself on a network that
// lets nothing through.  The second time in a row the site serves gallery-dl
// alone, whose own headers the check doesn't carry: from then on (`spent`) the
// file goes on where gallery-dl is held to its version (`held`), so its own
// answer tells of a change, and starts over where it isn't, since nothing would
// tell then.  One whose address serves a single request, which the check used
// up after it agreed, goes on as well.
const goesOn = (
  fs: FileSystem.FileSystem,
  run: Run,
  folder: string,
  { tried, spent, once, keep }: Effect.Success<ReturnType<typeof notesIn>>,
  n: string,
  url: string | undefined,
  held: boolean,
): Effect.Effect<boolean, DownloaderError> => {
  const passing = (error: DownloaderError, then = true) =>
    Effect.suspend(() => {
      if (!tried.has(n)) {
        tried.add(n);
        return Effect.andThen(keep, Effect.fail(error));
      }
      if (then && held) spent.add(n);
      return Effect.as(keep, then && held);
    });
  if ((held && spent.has(n)) || once.delete(n)) return Effect.succeed(true);
  return compared(fs, run, `${folder}/${n}`, url).pipe(
    Effect.map((is) => {
      tried.delete(n);
      return is === "yes";
    }),
    // The drive's own error reading it: another program may hold it.
    Effect.catchTag("PlatformError", (e) => Effect.fail(engineError("write", backoff, String(e)))),
    Effect.catchTag("NotServed", ({ status, agreed }) => {
      const refused = engineError(
        "unavailable",
        usedUp(status) ? reprobe : backoff,
        `HTTP ${status}`,
      );
      if (agreed !== true) return passing(refused);
      // All it told was the kept file's, and the address still serves it.
      if (!usedUp(status)) return Effect.succeed(true);
      (held ? spent : once).add(n);
      return Effect.andThen(keep, Effect.fail(refused));
    }),
    Effect.catchTag("NoAnswer", ({ reason, reached, packed }) =>
      reached
        ? // What a site packs can't be gone on from.
          passing(engineError("connection", reprobe, reason), packed !== true)
        : Effect.fail(engineError("connection", { _tag: "backoff", noAnswer: true }, reason)),
    ),
  );
};

// The line a fetch prints as each picked file starts.
const FILE_MARK = "@@arroxy-file:";

const instance = (
  spawner: Spawner["Service"],
  fs: FileSystem.FileSystem,
  route: Route,
): Instance => ({
  probe: ({ link, walk, own, run, report }) => {
    const facebook = facebookLink(link);
    if (facebook !== undefined) return probeFacebook(spawner, route, link, facebook, run, report);
    return walk === undefined
      ? probeItem(spawner, route, link, run, report, own)
      : probeList(spawner, route, link, run, report, walk.cursor, walk.account === true);
  },

  // The picked files, in one run, each landing in the folder under its
  // number in the post and its own name.  Each starts with a marker line
  // (`--Print`, which downloads as well), then gallery-dl prints its path,
  // after `# ` when it was already whole there.
  fetch: ({ data, picks, folder, run, report }) =>
    Effect.gen(function* () {
      const d = data as unknown as Data;
      const tool = yield* toolOf(run);
      const wanted = [
        ...new Set(picks.map((p: Pick | ThumbnailPick) => ("format" in p ? p.format : ""))),
      ];
      if (wanted.some((f) => !d.files.some((x) => String(x.index) === f)))
        return yield* Effect.fail(engineError("bad_pick", unreadable));
      const indexes = wanted.map(Number).toSorted((a, b) => a - b);
      // A file that isn't the one the probe saw at its place, or missing:
      // the post changed, and is probed again.
      const changed = (i: number, got: string | undefined) => {
        const name = d.files.find((x) => x.index === indexes[i])!.name;
        return got === name
          ? undefined
          : engineError("files_changed", reprobe, `${indexes[i]}: ${name} -> ${got ?? "none"}`);
      };
      const picked = d.files.filter((x) => wanted.includes(String(x.index)));
      const notes = yield* notesIn(fs, folder);
      // A folder not made yet holds nothing; one that can't be read isn't empty.
      const names = fs
        .readDirectory(folder)
        .pipe(
          Effect.catch((e) =>
            e.reason._tag === "NotFound"
              ? Effect.succeed<ReadonlyArray<string>>([])
              : Effect.fail(engineError("write", backoff, String(e))),
          ),
        );
      // What was noted of files the core let go says nothing of the new ones.
      const there: ReadonlyArray<string> = yield* names;
      for (const noted of [notes.tried, notes.spent, notes.once])
        for (const n of noted) if (!there.includes(n)) noted.delete(n);
      for (const stem of notes.goneOn.keys())
        if (!there.some((n) => n.startsWith(`${stem}.`))) notes.goneOn.delete(stem);
      // Of each `.part` found, its length, and whether its address answered.
      const had = new Map<string, number>();
      const answered = new Set<string>();
      const addOn = shareAddOn(tool);
      const held = yield* heldToVersion(fs, folder, addOn);
      const sizeOf = (file: string) =>
        fs.stat(file).pipe(
          Effect.map((i) => Number(i.size)),
          Effect.orElseSucceed(() => 0),
        );
      for (const n of yield* names) {
        const files = n.endsWith(PART) ? filesAt(picked, n) : [];
        if (files.length === 0) continue;
        const name = n.slice(0, -PART.length);
        const stem = stemOf(name);
        notes.goneOn.delete(stem);
        const http = HttpClient.tap(run.http, (res) =>
          Effect.sync(() => void (res.status < 300 && answered.add(n))),
        );
        const size = sizeOf(`${folder}/${n}`);
        had.set(n, yield* size);
        for (const { url } of files)
          if (yield* goesOn(fs, { ...run, http }, folder, notes, n, url, held.has(n))) {
            notes.goneOn.set(stem, url ?? "");
            break;
          }
        // It goes before its file is fetched again, so nothing can join the two.
        if (!notes.goneOn.has(stem)) yield* clear(fs, `${folder}/${n}`);
      }
      // Nothing is gone on from unnoted, nor compared by a note of a file since cleared.
      yield* notes.write;
      const spacing = yield* run.spacing.get;
      const config = yield* ownConfig(run, route);
      // The picked files' own addresses for a direct one, in their order.
      const source = yield* linkArgs(
        run,
        ...(d.direct === true
          ? indexes.map((i) => d.files.find((x) => x.index === i)!.url!)
          : [d.link]),
      );
      const rate = yield* run.rate.get;
      const paths: Array<string> = [];
      let started = 0;
      const ran = yield* runGalleryDl(
        following({ spawner, fs, run, used: report.used }),
        (extra) => {
          const command = commandOf(
            tool,
            run,
            [
              ...extra,
              ...baseArgs(run, spacing, config),
              // The folder comes beside its own sites, which `null` names.
              ...(addOn === undefined
                ? []
                : [
                    "-o",
                    `extractor.module-sources=${JSON.stringify([path.join(addOn, "gallerydl"), null])}`,
                  ]),
              // Its log alone says that it read its link (`unlinked`), and a
              // refusal its error leaves out (`runOnce`).
              "-v",
              ...(rate === undefined
                ? []
                : ["--limit-rate", String(Math.max(1, Math.floor(rate)))]),
              "-D",
              folder,
              "-f",
              "{num:?/_/}{filename}.{extension}",
              "--Print",
              `prepare:${FILE_MARK}{filename}`,
              // Given several, it names each on stderr, among its errors, unless told not to.
              ...(d.direct === true
                ? ["-o", "output.progress=false"]
                : ["--range", indexes.join(",")]),
              ...source,
            ],
            folder,
          );
          return { ...command, env: { ...command.env, ARROXY_VERSIONS: `${folder}/${VERSIONS}` } };
        },
        (line) =>
          Effect.suspend(() => {
            if (line.startsWith(FILE_MARK)) {
              // At the first changed file, as gallery-dl reports it: its
              // `--Print` isn't flushed, so the mark comes once that file
              // has downloaded, and the run stops before the rest.
              const e = changed(started, line.slice(FILE_MARK.length));
              if (e !== undefined) return Effect.fail(e);
              started++;
            } else if (started > 0 && paths[started - 1] === undefined && line.trim() !== "")
              paths[started - 1] = line.startsWith("# ") ? line.slice(2) : line;
            else return Effect.void;
            return report.progress({
              done: Math.round(
                (100 * paths.filter((p) => p !== undefined).length) / indexes.length,
              ),
              total: 100,
              unit: "percent",
            });
          }),
        run,
      );
      if (ran.exit !== 0) {
        const logged = classifyLog(ran.stderr, ran.exit);
        const error = orUnsaid(logged, ran.unsaid);
        // A file's address, never the site's API, which `unsaid` is of.
        const refused =
          error === logged &&
          (error._tag === "gone" ||
            (error._tag === "engine_error" && ["sign_in", "http_status"].includes(error.code)));
        // An address of its own that is no longer good says nothing of the post.
        if (d.direct === true && refused)
          return yield* Effect.fail(engineError("files_changed", reprobe, String(error._tag)));
        // Of a file that changed, the add-on emptied what was kept, and its address
        // served no second request.
        for (const n of refused ? held : [])
          if ((had.get(n) ?? 0) > 0 && (yield* sizeOf(`${folder}/${n}`)) === 0)
            return yield* Effect.fail(
              engineError(
                "files_changed",
                reprobe,
                "changed, at an address that served one request",
              ),
            );
        let once = false;
        for (const n of refused ? answered : [])
          if ((yield* sizeOf(`${folder}/${n}`)) === had.get(n)) {
            (held.has(n) ? notes.spent : notes.once).add(n);
            once = true;
          }
        if (!once) return yield* Effect.fail(error);
        yield* notes.keep;
        return yield* Effect.fail(
          engineError("files_changed", reprobe, "an address that served one request only"),
        );
      }
      for (let i = started; i < indexes.length; i++) {
        const e = changed(i, undefined);
        if (e !== undefined) return yield* Effect.fail(e);
      }
      if (paths.length !== indexes.length || paths.some((p) => p === undefined))
        return yield* Effect.fail(
          engineError("files_missing", backoff, ran.stderr.slice(-5).join("\n")),
        );
      // A file it says it wrote that isn't there is its own failure, as
      // yt-dlp's is: no wait brings it, so it is never the site's backoff.
      for (const p of paths)
        if (!(yield* fs.exists(p).pipe(Effect.orElseSucceed(() => false))))
          return yield* Effect.fail(engineError("files_missing", unreadable, p));
      for (const [i, p] of paths.entries()) {
        const stem = stemOf(p!.split(/[/\\]/).at(-1)!);
        const url = notes.goneOn.get(stem);
        if (url === undefined) continue;
        // A site that gives no answer says nothing against it; a drive that
        // gives none, as while antivirus holds the file, is waited for.
        const is = yield* compared(fs, run, p!, url).pipe(
          Effect.catchTag("PlatformError", (e) =>
            Effect.fail(engineError("write", backoff, String(e))),
          ),
          Effect.catchTag(["NotServed", "NoAnswer"], () => Effect.succeed("yes" as const)),
        );
        if (is === "another") yield* clear(fs, p!);
        notes.goneOn.delete(stem);
        yield* notes.keep;
        if (is === "another")
          return yield* Effect.fail(
            engineError("files_changed", reprobe, `${indexes[i]}: joined from two addresses`),
          );
      }
      return indexes.map((index, i): Fetched => {
        const format = String(index);
        const parts = picks
          .filter((p): p is Pick => "format" in p && p.format === format)
          .flatMap((p) => p.parts);
        return { format, parts: [...new Set(parts)], path: paths[i]! };
      });
    }),
});

export const gallerydl: Downloader = {
  id: "gallery-dl",
  // Each picked file under its number and its own name, `.part` until it is whole.
  leaves: ({ data, picks }) => {
    const wanted = new Set(picks.map((p) => ("format" in p ? p.format : "")));
    const files = (data as unknown as Data).files.filter((f) => wanted.has(String(f.index)));
    return (names) =>
      names.flatMap((n): ReadonlyArray<Left> =>
        n === NOTES || n === VERSIONS
          ? [{ file: n, state: "note" }]
          : filesAt(files, n).length === 0
            ? []
            : [{ file: n, state: n.endsWith(PART) ? "partial" : "whole" }],
      );
  },
  claims: claimOf,
  routes: ["direct", "http_proxy", "socks_proxy"],
  tools: { probe: ["gallery-dl"], fetch: ["gallery-dl"] },
  live: { spacing: false },
  seeds: false,
  filtersAtSite: [],
  ownKeys: Object.keys(KEYS),
  open: ({
    route,
  }): Effect.Effect<Instance, never, Scope.Scope | Spawner | FileSystem.FileSystem> =>
    Effect.gen(function* () {
      return instance(yield* Spawner, yield* FileSystem.FileSystem, route);
    }),
};
