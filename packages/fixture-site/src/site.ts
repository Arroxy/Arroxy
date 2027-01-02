// The fixture site and the deny proxy, which deterministic tests use instead
// of the real network (CONTRIBUTING.md, Tests).  The site serves
// `fixture.test` and its siblings (`SIBLINGS`) only through the proxy (and
// `open.test`, a host no site rule names, for what only a site with no rule
// shows), which refuses every other
// host and records it, so a test that reaches the real network fails, and a request
// that skips the route never reaches the site.
//
// The site's API, which the fixture downloader speaks:
//   GET /item/<id>                 the item, as JSON: { id, title, catalog,
//                                  description?, duration?, views?, chapters?, clip?, sections?, vr?,
//                                  live?,
//                                  formats: [{ id, ext, type, size, url, video?, audio?,
//                                    image?, segmented?, premium?, flaw?, listedSize? }] (its best
//                                    first),
//                                  subtitles: [{ id, language, name?, automatic,
//                                    translated?, spoken?, files: [{ ext, size, url }] }],
//                                  thumbnails: [{ id, ext, width, height, size, url }] }
//   GET /item/<id>/file            its first format's bytes
//   GET /item/<id>/file/<format>   a format's bytes; with `?from=<ms>&to=<ms>`
//                                  on an item with `sections`, only that
//                                  stretch's share of them
//   GET /item/<id>/subtitle/<track>.<ext>   a subtitle track's file
//   GET /item/<id>/thumbnail/<thumbnail>    a thumbnail's bytes
//   GET /list/<id>/thumbnail/<thumbnail>    a list's picture's bytes
//   GET /item/<id>?list=<list>     the same item: a link that names both the
//                                  item and a list it is in
//   GET /account                   200 `{ account }` for a request signed in
//                                  (the `fixture_session` cookie of a live
//                                  session), 401 otherwise
//   GET /results?q=<words>&from=<position>   the page of the list whose
//                                  `words` are these, as the next route
//                                  serves it (404 when none)
//   GET /list/<id>?from=<position> one page of a list, as JSON, from that
//                                  position on (1, the top, when absent):
//                                  { id, kind, title, catalog, newestFirst,
//                                    changes?, total?, tab?, item?,
//                                    entries: [{ position, kind, id, title?,
//                                      date?, duration?, views?, live?, number?,
//                                      tab?, unavailable?, thumbnails?: [{ id,
//                                      ext, width, height, url }] }],
//                                    next? }
//                                  `kind` is the list's (playlist, album, mix,
//                                  channel, tab, search, feed, …) and, on an
//                                  entry, `item` or the kind of the list it
//                                  leads to; `next` is the position the next
//                                  page starts at, absent on the last; `total`
//                                  only on a list whose site says how many;
//                                  `item` names the list's own item, whose
//                                  parts the list has besides its entries (a
//                                  post with an embedded video).  A channel's
//                                  entries are its tabs, each a list of its own,
//                                  and a playlists tab's entries are playlists.
//                                  Positions count from the list's top as it
//                                  stands now.  A list that `changes`, as a Mix
//                                  does, turns one place at each listing from
//                                  the top.
// An item or a list only an account sees answers any other request with
// 403 `{"error":"sign_in"}`, as a site's sign-in wall does, or, an item
// whose wall is quiet, a 403 that names no reason, its page saying only
// "403 Forbidden", as a site that doesn't say why it refuses.
// Durations and chapter times are in seconds, as sites give them.  An
// unknown id answers 404, which the downloader reads as removed at its
// site, and so does an item a list shows as deleted or private; while the
// site is rate limited, every item and list request answers 429, and while
// its subtitles are, every subtitle request does; while its downloader's
// allowance is spent, every item and list request answers 429
// `{"error":"allowance", until?}`, as an API answers a key everyone who
// uses one downloader shares once its allowance runs out.  A test changes a list
// between two of its pages as a real site's lists change (`editList`), and
// holds an item's info or a list's later pages until it releases them
// (`probeStalls`, `laterPagesStall`).
//
// And SponsorBlock's API, as `sponsor.ajay.app/api` serves it, which a
// site rule points at `http://fixture.test/sponsorblock`:
//   GET /sponsorblock/skipSegments/<prefix>?categories=["sponsor",…]
//                                  the segments in those categories (`sponsor`
//                                  alone when none are named) of the item the
//                                  SHA-256 of whose ID begins with <prefix>, as
//                                  [{ videoID, segments: [{ category, actionType,
//                                  segment: [from, to], UUID, videoDuration,
//                                  locked, votes, description }] }], after those
//                                  of a video of no item here, or 404 when it
//                                  has none
//
// And lrclib.net's API (https://lrclib.net/docs), which a site rule points
// at `http://fixture.test/lrclib`; its words are made up:
//   GET /lrclib/get?track_name=<title>&artist_name=<artist>&duration=<s>
//                                  the item's own `lyrics`, for its title,
//                                  its artist and its length within two
//                                  seconds, as { id, trackName, artistName,
//                                  albumName, duration, instrumental,
//                                  plainLyrics, syncedLyrics }, or 404
//
// And a BotGuard for the site proof's minter (botguard.ts): its home page at
// `/botguard/`, its interpreter, and `POST /api/jnn/v1/GenerateIT`.
//
// And static files a test names, as a real site serves them, for the real
// tools: `/media/<path>` from a folder of real media (which yt-dlp's
// generic extractor takes: a direct file, or a DASH manifest and its
// streams) and `/tools/<path>` from a folder holding a manifest and its
// packages.  `/media/feed.xml` is a podcast's RSS feed, when the test
// gives one, whose items enclose files of that folder, newest first, which
// yt-dlp's generic extractor lists.
//
// And a release of Arroxy newer than any build, `UPDATE_VERSION`, as an
// electron-builder generic feed at `http://fixture.test/update/` serves it,
// which a dev core's `app-update.yml` names: `GET /update/<channel>.yml`
// for each OS (`latest.yml`, `latest-mac.yml`, `latest-linux.yml`,
// `latest-linux-arm64.yml`), each listing that OS's release file with its
// size and SHA-512, `GET /update/<file>` its bytes, a few made-up ones
// that install nothing, and `GET /update/releases.atom`, the list of releases
// as GitHub gives it, with what this one brings.
//
// Every file's bytes, an item's or a static one's, carry a strong `ETag`
// and honor one `Range: bytes=<from>-` (an end it names is ignored), unless
// an `If-Range` names another validator, which gets the whole file.  A test
// makes any one of them misbehave as a real site's files do, by its path
// (`misbehave`): stall partway until it releases them, drop the connection
// partway, ignore `Range`, refuse one of its links as expired, or change, serving other bytes under a new
// validator.

import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";
import * as net from "node:net";
import * as path from "node:path";
import { Readable } from "node:stream";
import { botguard } from "./botguard.ts";

export const HOST = "fixture.test";
/** A second name for the same site, which no site rule names. */
export const OPEN_HOST = "open.test";
/**
 * A third name for the same site, which the fixture's site rule names
 * besides `HOST`: a host that reads as a real site's, for the dev scenarios
 * whose windows are shown to people (the README's, packages/dev), where
 * `fixture.test` would read as a test.  Only a dev or test core's rule
 * names it, and only the deny proxy routes it, to this site.
 */
export const SHOWN_HOST = "slowskyfilms.video";
/**
 * Seven more sites like this one, for a dev scenario that meets many sites
 * at once: each its own site rule in a dev or test core (engine-fixture's
 * `fixtureSites` names the same keys and hosts), with its own host, a shown
 * host as `SHOWN_HOST` is, and its own trouble levers.  The deny proxy
 * routes them to this same server, which serves every item at each, and
 * keeps apart by host what `Site` takes a host for: rate limits, a spent
 * allowance, silence and sessions.
 */
export const SIBLINGS: ReadonlyArray<{
  readonly site: string;
  readonly host: string;
  readonly shown: string;
}> = [
  { site: "fixture-b", host: "b.fixture.test", shown: "brambleclips.video" },
  { site: "fixture-c", host: "c.fixture.test", shown: "cindertrail.video" },
  { site: "fixture-d", host: "d.fixture.test", shown: "dunmoorfilms.video" },
  { site: "fixture-e", host: "e.fixture.test", shown: "emberquay.video" },
  { site: "fixture-f", host: "f.fixture.test", shown: "fernhollow.video" },
  { site: "fixture-g", host: "g.fixture.test", shown: "gullwingtv.video" },
  { site: "fixture-h", host: "h.fixture.test", shown: "harrowdale.video" },
];
// Each host the deny proxy routes, by the host whose levers it answers to:
// a site's own.  `OPEN_HOST` and `SHOWN_HOST` are `HOST`'s.
const ownHosts = new Map<string, string>([
  [HOST, HOST],
  [OPEN_HOST, HOST],
  [SHOWN_HOST, HOST],
  ...SIBLINGS.flatMap((s) => [[s.host, s.host] as const, [s.shown, s.host] as const]),
]);
/** The own host of a host the site serves, `HOST` or a sibling's; undefined for any other. */
export const ownHost = (host: string): string | undefined => ownHosts.get(host);
/** The site rule's key of a host the site serves, as a dev core keys its site. */
export const siteKeyOf = (host: string): string | undefined => {
  const own = ownHost(host);
  return own === undefined
    ? undefined
    : own === HOST
      ? "fixture"
      : SIBLINGS.find((s) => s.host === own)?.site;
};

// What an item is, in the site's own words, which the fixture downloader
// maps to Arroxy's catalog fields.
export interface Catalog {
  readonly artist?: string;
  readonly artists?: ReadonlyArray<string>;
  readonly albumArtist?: string;
  readonly releaseDate?: string;
  readonly songTitle?: string;
  readonly genre?: string;
  readonly album?: string;
  readonly track?: number;
  readonly show?: string;
  readonly season?: number;
  readonly episode?: number;
  readonly year?: number;
  readonly date?: string; // RFC 3339 full-date
  readonly uploader?: string;
  readonly category?: string;
}

// One of the site's chapters, in seconds.
export interface Chapter {
  readonly start: number;
  readonly end?: number;
  readonly title: string;
}

// A subtitle track, in each file type the site serves it as.
export interface SubtitleTrack {
  readonly id: string;
  readonly language: string;
  readonly name?: string;
  readonly automatic?: boolean; // made by speech recognition
  readonly translated?: boolean; // machine-translated from another track
  readonly spoken?: boolean; // in the language the item is spoken in, as the site says
  readonly files: ReadonlyArray<{ readonly ext: string; readonly text: string }>;
}

// A picture the site serves for the item: real image bytes, so a pass can
// convert it.
export interface Thumbnail {
  readonly id: string;
  readonly ext: string;
  readonly type: string; // MIME
  readonly width: number;
  readonly height: number;
  readonly bytes: Uint8Array; // may be made on first read, as a format's
}

// A SponsorBlock segment, in seconds.
export interface Segment {
  readonly category: string; // sponsor, selfpromo, intro, outro, …
  readonly segment: readonly [number, number];
  readonly actionType?: string; // `skip` when absent
}

// What lrclib.net knows of a song: words timed line by line (LRC), plain
// ones, or that it has none.
export interface Lyrics {
  readonly timed?: string;
  readonly plain?: string;
  readonly instrumental?: true;
}

// One encoding the site serves.  Codecs are named as sites name them
// (`avc1.640028`, `mp4a.40.2`); a format with neither a picture nor a
// sound is a document, served as is, unless it is one of a post's images
// (`image`).  The labels are as a site marks a format; a flawed one ranks
// below the rest, as YouTube's damaged and TikTok's watermarked copies do.
export interface Format {
  readonly id: string;
  readonly ext: string;
  readonly type: string; // MIME
  // May be a getter that makes them on first read and keeps them, so a
  // catalog of thousands of formats starts at once.  A spread reads it;
  // `Object.assign` onto the object keeps them unmade.
  readonly bytes: Uint8Array;
  readonly segmented?: true; // served in pieces, as HLS is
  readonly premium?: true; // the site's enhanced-bitrate copy
  readonly flaw?: "damaged" | "watermarked";
  // How its listing gives its size, when not exactly its bytes': only an
  // estimate, as HLS's, or none, as YouTube's streamed sound 233 and 234; or
  // a number of bytes it lists as exact, for a dev scenario's format that is
  // shown and never fetched, so a real-looking size keeps its bytes few.
  readonly listedSize?: "estimate" | "none" | number;
  readonly image?: { readonly width: number; readonly height: number };
  readonly video?: {
    readonly width: number;
    readonly height: number;
    readonly fps: number;
    readonly codec: string;
    readonly hdr?: boolean;
    readonly upscaled?: boolean; // AI-upscaled by the site
  };
  readonly audio?: {
    readonly codec: string;
    readonly language?: string;
    readonly original?: boolean; // the site marks this track the original
    readonly channels?: number;
    readonly bitrate?: number; // bits/s
    readonly sampleRate?: number; // Hz
    readonly drc?: true; // the site's copy with loud parts quieter (YouTube's Stable volume)
    readonly spatial?: true; // spatial audio
    readonly aiDubbed?: true; // the site dubbed this track by AI
    readonly described?: true; // an audio description track
  };
}

export interface Item {
  readonly id: string;
  readonly title: string;
  readonly catalog?: Catalog;
  readonly formats: ReadonlyArray<Format>; // the best first; a post's in its own order
  // The first whole-file request of any of its formats sends this many
  // bytes, then nothing more until its connection closes: a download cut
  // off mid-fetch.
  readonly stallAt?: number;
  // Its info requests get no answer until the test releases them: a probe
  // that takes as long as the test wants.
  readonly probeStalls?: boolean;
  readonly description?: string;
  readonly duration?: number; // seconds
  readonly views?: number;
  readonly chapters?: ReadonlyArray<Chapter>;
  // A clip of it, in seconds: the stretch its link names, as a video site's
  // clip link names one of the video it is cut from.
  readonly clip?: { readonly start: number; readonly end: number };
  readonly subtitles?: ReadonlyArray<SubtitleTrack>;
  readonly thumbnails?: ReadonlyArray<Thumbnail>; // the best last
  readonly vr?: true; // a 360° picture
  // Whether a format's request may name a stretch (`from`, `to`), which the
  // site answers with that stretch's share of the bytes.  Only for bytes
  // that are no real media: real media can't be cut by bytes.
  readonly sections?: boolean;
  // The first read of its played file after the daemon starts fails as an
  // expired URL does, so its playback probes again and goes on.
  readonly expiresPlay?: true;
  // A live stream, which only a probe for watching takes, its segmented
  // formats playing as a moving playlist.
  readonly live?: true;
  // What SponsorBlock knows of it at the start, under its id.
  readonly segments?: ReadonlyArray<Segment>;
  // What lrclib.net knows of it, under its artist, title and `duration`.
  readonly lyrics?: Lyrics;
  // Only a signed-in request sees it (`true`, as an age gate), or only one
  // signed in to one of these accounts (members-only); any other answers
  // 403 `{"error":"sign_in"}`.
  readonly signIn?: true | ReadonlyArray<string>;
  // Its sign-in wall answers a bare 403 that names no reason, its page
  // saying only "403 Forbidden".
  readonly quietWall?: true;
  // Its page answers something no downloader reads, as one a site changed.
  readonly changedPage?: true;
  // The site takes a signed-out request's connection for a bot's: 403
  // `{"error":"bot"}`, modeled on YouTube's "Sign in to confirm you're not a bot".
  readonly turnsAway?: true;
  // A live stream that has ended, whose recording the site is still making:
  // every request for it answers 425 `{"error":"processing"}`.
  readonly recording?: "processing";
}
// An item that is one opaque file, delivered as served with no pass.
export interface DocumentItem extends Item {
  readonly bytes: Uint8Array;
}

// The feedback intake's screenshot limits and its one check, as the
// maintainers' intake has them (its `src/image.ts`: the shape of a still
// picture read from chunk headers, no metadata, no animation, no trailing
// bytes).  The core's own rule is stricter in one thing only, the picture's
// side.
const MAX_IMAGE_BYTES = 2_000_000;
const MAX_IMAGES = 3;

const asciiAt = (bytes: Uint8Array, at: number, text: string): boolean =>
  [...text].every((char, i) => bytes[at + i] === char.charCodeAt(0));

/**
 * Whether `bytes` is one of the two shapes a browser's `toBlob("image/webp")`
 * makes, and nothing more:
 * - simple: `RIFF`, a size equal to the length minus 8, `WEBP`, then exactly one
 *   `VP8 ` or `VP8L` chunk that ends at the end of the file;
 * - extended: the same, with a `VP8X` chunk first (10 bytes, flags 0 or alpha
 *   only, reserved bytes 0), then `VP8L`, or an optional `ALPH` and `VP8 `,
 *   the last chunk ending at the end of the file.
 * The picture chunk holds at least its 10 (`VP8 `) or 5 (`VP8L`) header bytes.
 * A chunk of size s takes 8 + s + (s & 1) bytes. A shape check, not proof the
 * file decodes.
 */
function isWebp(bytes: Uint8Array): boolean {
  const length = bytes.byteLength;
  if (length < 20 || !asciiAt(bytes, 0, "RIFF") || !asciiAt(bytes, 8, "WEBP")) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, length);
  if (view.getUint32(4, true) !== length - 8) return false;
  // Where the chunk at `at` ends, or -1 when its header or body runs past the file.
  const endOf = (at: number): number => {
    if (at + 8 > length) return -1;
    const size = view.getUint32(at + 4, true);
    const end = at + 8 + size + (size % 2);
    return end > length ? -1 : end;
  };
  // The picture chunk: it ends the file, and holds the header a decoder reads
  // first (10 bytes for `VP8 `, 5 for `VP8L`), which the reader needs too.
  const picture = (at: number): boolean => {
    const min = asciiAt(bytes, at, "VP8 ") ? 10 : asciiAt(bytes, at, "VP8L") ? 5 : -1;
    return min >= 0 && endOf(at) === length && view.getUint32(at + 4, true) >= min;
  };
  if (asciiAt(bytes, 12, "VP8 ") || asciiAt(bytes, 12, "VP8L")) return picture(12);
  if (!asciiAt(bytes, 12, "VP8X") || length < 30 || view.getUint32(16, true) !== 10) return false;
  const flags = bytes[20];
  if ((flags !== 0 && flags !== 0x10) || bytes[21] !== 0 || bytes[22] !== 0 || bytes[23] !== 0)
    return false;
  let at = 30;
  if (asciiAt(bytes, at, "VP8L")) return picture(at);
  if (asciiAt(bytes, at, "ALPH")) {
    at = endOf(at);
    if (at < 0) return false;
  }
  return asciiAt(bytes, at, "VP8 ") && picture(at);
}

// Deterministic content: `size` bytes derived from the id, so a test can
// check what arrived without keeping a copy.
export const contentOf = (id: string, size: number): Uint8Array => {
  const out = new Uint8Array(size);
  let block = createHash("sha256").update(id).digest();
  for (let i = 0; i < size; i += block.length) {
    out.set(block.subarray(0, Math.min(block.length, size - i)), i);
    block = createHash("sha256").update(block).digest();
  }
  return out;
};

// A post of `count` images, as an image site serves one: each a small
// JPEG-typed file of its own bytes, 800×600, in the post's order.
export const post = (id: string, count = 3): Item => ({
  id,
  title: `Post ${id}`,
  catalog: { uploader: "poster" },
  formats: Array.from({ length: count }, (_, i) => ({
    id: `img${i + 1}`,
    ext: "jpg",
    type: "image/jpeg",
    bytes: contentOf(`${id}-${i + 1}`, 4096),
    image: { width: 800, height: 600 },
  })),
});

// Bytes made on first read and kept (`Format`'s `bytes`).
const madeLater = (id: string, size: number): (() => Uint8Array) => {
  let made: Uint8Array | undefined;
  return () => (made ??= contentOf(id, size));
};

// Its bytes are made on first read (`Format`'s `bytes`).
export const item = (id: string, size = 256 * 1024, stallAt?: number): DocumentItem => {
  const bytes = madeLater(id, size);
  return {
    id,
    title: `Fixture ${id}`,
    formats: [
      {
        id: "original",
        ext: "mp4",
        type: "video/mp4",
        get bytes() {
          return bytes();
        },
      },
    ],
    get bytes() {
      return bytes();
    },
    ...(stallAt === undefined ? {} : { stallAt }),
  };
};

// ---- Media items.  Their bytes are no real media, so a pass can't read
// them: tests assert what the core plans and offers, or deliver what needs
// no pass.  Sizes grow with quality, so a plan's sizes tell formats apart.

const KiB = 1024;
const picture = (
  item: string,
  id: string,
  ext: string,
  kib: number,
  video: NonNullable<Format["video"]>,
  audio?: Format["audio"],
): Format => {
  const bytes = madeLater(`${item}/${id}`, kib * KiB);
  return {
    id,
    ext,
    type: ext === "webm" ? "video/webm" : "video/mp4",
    get bytes() {
      return bytes();
    },
    video,
    ...(audio === undefined ? {} : { audio }),
  };
};
const sound = (
  item: string,
  id: string,
  ext: string,
  kib: number,
  audio: NonNullable<Format["audio"]>,
): Format => {
  const bytes = madeLater(`${item}/${id}`, kib * KiB);
  return {
    id,
    ext,
    type: ext === "webm" ? "audio/webm" : ext === "mp3" ? "audio/mpeg" : "audio/mp4",
    get bytes() {
      return bytes();
    },
    audio,
  };
};
const opus = (language?: string) => ({
  codec: "opus",
  channels: 2,
  bitrate: 160_000,
  ...(language === undefined ? {} : { language, original: true }),
});
const aac = (language?: string) => ({
  codec: "mp4a.40.2",
  channels: 2,
  bitrate: 128_000,
  ...(language === undefined ? {} : { language, original: true }),
});

// A video in every height from 2160p to 144p, as a big site serves one,
// hand-written (modeled on YouTube's ladder, not recorded from it): AV1,
// VP9 and H.264 up to 1080p with H.264 alone at 240p and 144p, HDR AV1 and
// VP9 at 2160p, 1440p and 1080p, 60 fps at 2160p and 1440p, an AI-upscaled
// 1080p H.264 and a muxed 360p, with English sound in Opus and AAC.  Its
// formats' ids are `<height>-<codec>[-hdr]`, and the old ones, such as
// `2160-vp9-hdr` and `720-h264`, are the same formats as before.  Each
// height's formats come best first, so the first of a height is the one a
// plan reads for it, and a bigger height or codec has a bigger size.
// General.
type Rung = {
  readonly height: number;
  readonly width: number;
  readonly fps: number;
  readonly kib: number; // the VP9 size; AV1's is 4 less, H.264's 8 more
  readonly avc: string;
  readonly codecs: ReadonlyArray<"vp9" | "av1" | "h264">;
  readonly hdr: boolean;
};
const ladder: ReadonlyArray<Rung> = [
  { height: 2160, width: 3840, fps: 60, kib: 96, avc: "", codecs: ["vp9", "av1"], hdr: true },
  { height: 1440, width: 2560, fps: 60, kib: 72, avc: "", codecs: ["vp9", "av1"], hdr: true },
  {
    height: 1080,
    width: 1920,
    fps: 30,
    kib: 48,
    avc: "avc1.640028",
    codecs: ["vp9", "av1", "h264"],
    hdr: true,
  },
  {
    height: 720,
    width: 1280,
    fps: 30,
    kib: 22,
    avc: "avc1.4d401f",
    codecs: ["vp9", "av1", "h264"],
    hdr: false,
  },
  {
    height: 480,
    width: 854,
    fps: 30,
    kib: 14,
    avc: "avc1.4d401e",
    codecs: ["vp9", "av1", "h264"],
    hdr: false,
  },
  {
    height: 360,
    width: 640,
    fps: 30,
    kib: 9,
    avc: "avc1.42001e",
    codecs: ["vp9", "av1", "h264"],
    hdr: false,
  },
  { height: 240, width: 426, fps: 30, kib: 4, avc: "avc1.42000d", codecs: ["h264"], hdr: false },
  { height: 144, width: 256, fps: 30, kib: 2, avc: "avc1.42000b", codecs: ["h264"], hdr: false },
];
const ladderFormats = (id: string): Array<Format> =>
  ladder.flatMap((r) => {
    const one = (codec: "vp9" | "av1" | "h264", hdr: boolean) => {
      const name = `${r.height}-${codec}${hdr ? "-hdr" : ""}`;
      // A height's older id kept as it was: 720p H.264 was 28 KiB, 1080p
      // H.264 56, 1080p VP9 48 and 2160p VP9 HDR 96.
      const kib = r.kib + (codec === "av1" ? -4 : codec === "h264" ? 8 : 0) + (hdr ? 4 : 0);
      const old: { readonly [name: string]: number } = {
        "2160-vp9-hdr": 96,
        "1080-vp9": 48,
        "1080-h264": 56,
        "720-h264": 28,
      };
      return picture(id, name, codec === "vp9" ? "webm" : "mp4", old[name] ?? kib, {
        width: r.width,
        height: r.height,
        fps: r.fps,
        codec:
          codec === "h264"
            ? r.avc
            : codec === "av1"
              ? hdr
                ? "av01.0.13M.10"
                : "av01.0.12M.08"
              : hdr
                ? "vp09.02.51.10"
                : "vp09.00.40.08",
        ...(hdr ? { hdr: true } : {}),
      });
    };
    // A rung that has HDR lists it first at 2160p and 1440p, whose best is
    // HDR, and after the plain ones at 1080p, which most of a plan's picks
    // reach for.
    const plain = r.codecs.map((c) => one(c, false));
    const hdr = r.hdr ? r.codecs.filter((c) => c !== "h264").map((c) => one(c, true)) : [];
    return r.height >= 1440 ? [...hdr, ...plain] : [...plain, ...hdr];
  });
export const video = (id = "video"): Item => {
  const formats = ladderFormats(id);
  // The AI-upscaled 1080p H.264 follows the plain one; the muxed 360p comes
  // after the 360p streams, whose sound it carries.
  const at = (f: string) => formats.findIndex((x) => x.id === f);
  formats.splice(
    at("1080-h264") + 1,
    0,
    picture(id, "1080-h264-sr", "mp4", 60, {
      width: 1920,
      height: 1080,
      fps: 30,
      codec: "avc1.640028",
      upscaled: true,
    }),
  );
  formats.splice(
    at("360-h264") + 1,
    0,
    picture(
      id,
      "360-muxed",
      "mp4",
      16,
      { width: 640, height: 360, fps: 30, codec: "avc1.42001e" },
      aac("en"),
    ),
  );
  return {
    id,
    title: `Fixture ${id}`,
    catalog: {
      uploader: "Fixture Channel",
      date: "2026-10-29",
      category: "Science & Technology",
    },
    formats: [
      ...formats,
      sound(id, "audio-opus-en", "webm", 8, opus("en")),
      sound(id, "audio-aac-en", "m4a", 6, aac("en")),
    ],
  };
};

// A video with two sound languages: English, the original, and a German
// dub.  General.
export const dubbed = (id = "dubbed"): Item => ({
  id,
  title: `Fixture ${id}`,
  catalog: { uploader: "Fixture Channel", date: "2026-10-30" },
  formats: [
    picture(id, "1080-h264", "mp4", 56, {
      width: 1920,
      height: 1080,
      fps: 30,
      codec: "avc1.640028",
    }),
    picture(id, "720-h264", "mp4", 28, {
      width: 1280,
      height: 720,
      fps: 30,
      codec: "avc1.4d401f",
    }),
    sound(id, "audio-aac-en", "m4a", 6, aac("en")),
    sound(id, "audio-aac-de", "m4a", 6, {
      codec: "mp4a.40.2",
      language: "de",
      channels: 2,
      bitrate: 128_000,
    }),
  ],
});

// Hand-written, modeled on yt-dlp's offer of a YouTube live stream: muxed
// HLS formats at 360p and 720p (YouTube's 93 and 95), with no length.  General.
export const live = (id = "live"): Item => ({
  id,
  title: `Fixture ${id}`,
  catalog: { uploader: "Fixture Channel", date: "2026-12-08" },
  live: true,
  formats: [
    {
      ...picture(
        id,
        "95",
        "mp4",
        28,
        { width: 1280, height: 720, fps: 30, codec: "avc1.4d401f" },
        aac(),
      ),
      segmented: true,
      listedSize: "none",
    },
    {
      ...picture(
        id,
        "93",
        "mp4",
        8,
        { width: 640, height: 360, fps: 30, codec: "avc1.4d401e" },
        aac(),
      ),
      segmented: true,
      listedSize: "none",
    },
  ],
});

// Hand-written, modeled on the labels yt-dlp notes on YouTube's formats and
// tracks and on TikTok's watermarked copy: a 360° video whose formats carry
// every label a site marks, its best first: a premium 1080p, a file and its
// streamed copy (sized by an estimate), a watermarked 720p and a damaged
// 1080p, and sound in English with spatial audio and a streamed copy with no
// size listed, an English audio description and an AI-dubbed German.  General.
export const labelled = (id = "labelled"): Item => {
  const p1080 = { width: 1920, height: 1080, fps: 30, codec: "avc1.640028" };
  return {
    id,
    title: `Fixture ${id}`,
    catalog: { uploader: "Fixture Channel", date: "2026-10-30" },
    vr: true,
    formats: [
      { ...picture(id, "1080-premium", "mp4", 64, p1080), segmented: true, premium: true },
      picture(id, "1080-h264", "mp4", 56, p1080),
      { ...picture(id, "1080-hls", "mp4", 60, p1080), segmented: true, listedSize: "estimate" },
      {
        ...picture(id, "720-watermarked", "mp4", 28, {
          width: 1280,
          height: 720,
          fps: 30,
          codec: "avc1.4d401f",
        }),
        flaw: "watermarked",
      },
      { ...picture(id, "1080-damaged", "mp4", 56, p1080), flaw: "damaged" },
      sound(id, "audio-aac-en", "m4a", 6, aac("en")),
      sound(id, "audio-spatial-en", "m4a", 12, { ...aac("en"), channels: 4, spatial: true }),
      { ...sound(id, "audio-hls-en", "m4a", 6, aac("en")), segmented: true, listedSize: "none" },
      sound(id, "audio-desc-en", "m4a", 6, {
        codec: "mp4a.40.2",
        language: "en-desc",
        channels: 2,
        bitrate: 128_000,
        described: true,
      }),
      sound(id, "audio-aac-de", "m4a", 6, {
        codec: "mp4a.40.2",
        language: "de",
        channels: 2,
        bitrate: 128_000,
        aiDubbed: true,
      }),
    ],
  };
};

// Hand-written, modeled on the sound a streaming site lists beside its
// stereo: English in Opus and AAC stereo, Dolby Digital (AC-3) 5.1 at 384
// kbit/s, Dolby Digital Plus (E-AC-3) 5.1 at 640 kbit/s and its copy with
// loud parts quieter, under the codec names yt-dlp notes, `ac-3` and `ec-3`.
// A 1080p and a 720p H.264 picture.  General.
export const dolbySound = (id = "dolby-sound"): Item => {
  const english = { language: "en", original: true };
  const dolby = (codec: string, bitrate: number, more: Partial<Format["audio"]> = {}) => ({
    codec,
    channels: 6,
    bitrate,
    sampleRate: 48_000,
    ...english,
    ...more,
  });
  return {
    id,
    title: `Fixture ${id}`,
    catalog: { uploader: "Fixture Channel", date: "2026-11-05" },
    formats: [
      picture(id, "1080-h264", "mp4", 56, {
        width: 1920,
        height: 1080,
        fps: 30,
        codec: "avc1.640028",
      }),
      picture(id, "720-h264", "mp4", 28, {
        width: 1280,
        height: 720,
        fps: 30,
        codec: "avc1.4d401f",
      }),
      sound(id, "audio-opus-en", "webm", 10, opus("en")),
      sound(id, "audio-aac-en", "m4a", 6, aac("en")),
      sound(id, "audio-ac3-en", "m4a", 20, dolby("ac-3", 384_000)),
      sound(id, "audio-eac3-en", "m4a", 32, dolby("ec-3", 640_000)),
      sound(id, "audio-eac3-drc-en", "m4a", 32, dolby("ec-3", 640_000, { drc: true })),
    ],
  };
};

// Hand-written, modeled on yt-dlp's offer of an archive.org film: two MP4
// files, each with picture and sound together, and no format with only one
// of them, as most sites other than the big ones serve.  General.
export const muxedOnly = (id = "muxed-only"): Item => ({
  id,
  title: `Fixture ${id}`,
  catalog: { uploader: "Fixture Channel", date: "2026-10-31" },
  formats: [
    picture(
      id,
      "480p",
      "mp4",
      24,
      { width: 640, height: 480, fps: 30, codec: "avc1.4d401e" },
      aac(),
    ),
    picture(
      id,
      "240p",
      "mp4",
      12,
      { width: 320, height: 240, fps: 30, codec: "avc1.42c00d" },
      aac(),
    ),
  ],
});

// Sound only, with no music fields: a recording.  General.
export const soundOnly = (id = "sound"): Item => ({
  id,
  title: `Fixture ${id}`,
  catalog: { uploader: "Fixture Channel", date: "2026-10-31" },
  formats: [sound(id, "audio-opus", "webm", 8, opus()), sound(id, "audio-aac", "m4a", 6, aac())],
});

// A music track with a still picture, an album and a track number, as a
// release's track video is.  Music.
export const musicVideoTrack = (id = "track"): Item => ({
  id,
  title: "First Light",
  catalog: {
    artist: "Fixture Artist",
    album: "Morning Records",
    track: 3,
    year: 2024,
    date: "2024-03-15",
    uploader: "Fixture Artist - Topic",
    category: "Music",
  },
  formats: [
    picture(id, "1080-h264", "mp4", 12, {
      width: 1920,
      height: 1080,
      fps: 1,
      codec: "avc1.640028",
    }),
    sound(id, "audio-opus", "webm", 8, opus()),
    sound(id, "audio-aac", "m4a", 6, aac()),
  ],
});

// A music track with no picture: artist, album and track.  Music.
export const song = (id = "song"): Item => ({
  id,
  title: "Second Wind",
  catalog: {
    artist: "Fixture Artist",
    album: "Morning Records",
    track: 4,
    year: 2024,
    date: "2024-03-15",
    uploader: "Fixture Artist",
  },
  formats: [
    sound(id, "mp3-320", "mp3", 10, { codec: "mp3", channels: 2, bitrate: 320_000 }),
    sound(id, "flac", "flac", 24, { codec: "flac", channels: 2 }),
  ],
});

// A podcast's episode: no picture, a show and an episode number.  Podcasts.
export const podcastEpisode = (id = "podcast"): Item => ({
  id,
  title: "On Fixtures",
  catalog: {
    show: "Fixture Talk",
    episode: 12,
    date: "2026-10-28",
    uploader: "Fixture Talk",
  },
  formats: [sound(id, "mp3-128", "mp3", 6, { codec: "mp3", channels: 2, bitrate: 128_000 })],
});

// A show's episode: a picture, a season and an episode number.  Shows.
export const showEpisode = (id = "episode"): Item => ({
  id,
  title: "The Pilot",
  catalog: {
    show: "Fixture Show",
    season: 2,
    episode: 5,
    year: 2025,
    date: "2025-09-12",
    uploader: "Fixture Network",
  },
  formats: [
    picture(id, "1080-h264", "mp4", 56, {
      width: 1920,
      height: 1080,
      fps: 25,
      codec: "avc1.640028",
    }),
    picture(id, "720-h264", "mp4", 28, {
      width: 1280,
      height: 720,
      fps: 25,
      codec: "avc1.4d401f",
    }),
    sound(id, "audio-aac-en", "m4a", 6, aac("en")),
  ],
});

// ---- Extras: subtitles, chapters, thumbnails and SponsorBlock segments.

interface Cue {
  readonly from: number; // seconds
  readonly to: number;
  readonly text: string;
}
const clock = (t: number, sep: "." | ",") => {
  const ms = Math.round(t * 1000);
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${p(Math.floor(ms / 3_600_000))}:${p(Math.floor(ms / 60_000) % 60)}:${p(Math.floor(ms / 1000) % 60)}${sep}${p(ms % 1000, 3)}`;
};
const vtt = (cues: ReadonlyArray<Cue>) =>
  `WEBVTT\n\n${cues.map((c) => `${clock(c.from, ".")} --> ${clock(c.to, ".")}\n${c.text}\n`).join("\n")}`;
const srt = (cues: ReadonlyArray<Cue>) =>
  cues
    .map((c, i) => `${i + 1}\n${clock(c.from, ",")} --> ${clock(c.to, ",")}\n${c.text}\n`)
    .join("\n");
// A styled track: its own font, colour and a positioned line.
const ass = (cues: ReadonlyArray<Cue>) => {
  const t = (s: number) => clock(s, ".").slice(1, -1); // H:MM:SS.cc
  return [
    "[Script Info]",
    "ScriptType: v4.00+",
    "PlayResX: 1920",
    "PlayResY: 1080",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    "Style: Default,Georgia,64,&H0000FFFF,&H000000FF,&H00000000,&H64000000,-1,0,0,0,100,100,0,0,1,3,1,8,40,40,60,1",
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ...cues.map((c) => `Dialogue: 0,${t(c.from)},${t(c.to)},Default,,0,0,0,,{\\an8}${c.text}`),
    "",
  ].join("\n");
};

const base64 = (lines: ReadonlyArray<string>) =>
  new Uint8Array(Buffer.from(lines.join(""), "base64"));
// A 160×90 WebP and a 96×54 JPEG of FFmpeg's test pattern.
export const webp160 = base64([
  "UklGRnYFAABXRUJQVlA4IGoFAABQHQCdASqgAFoAPyWEuFMuL6WiqBiN2fAkiWwA0IiKRP/Mf0j9rvxu+Yu3P4jiiTndpnMB8JPV",
  "55g3+L6KXmA/Yn1jf9J6r/9V6gH+w9Gn1N/QA/XfrVv7p5vDRbni/4eVLGvyZuRt1bsxhG5/iSS2LTcZYtwX5vCoo62sUgDFcJWA",
  "21E/i0xRBZRd0Qj4wewPje77BF3hBIDCOMOn2OFBhNlBydJ7jCVdHWyCDkmg2r3UgWSGL4fdvTCzSydV8SlTgciG+iU4TRehaFj0",
  "gUYrTJLyWDun4DDPFs+0XbcMTmn4ziRgqaiyc9JJShrbsMr990AA/s7PKBYceVif4n8CLnxhnpU/Asx6kiFNGyLCOYIS+64E0KF3",
  "yHJ4GqUHFYR5k340f8lxhFforw7k23Qun3B6USTi8qrueFYvVrrxMCzPaQ9+pYcq+roNFQ4jdReDkzVcHMITICdRJLTYwyIha4zA",
  "+pi6YkfqEhlfC3UzRgR/+Rc1W9rPjYoY88P2Qsa8CaFFWBKXu/zQe2nYPSeUfaYLOHJFsgac6VuExvp1ylubgGqk5OW3Qk1ndrFb",
  "gkBUHl21hmX7HHbI0fdbbREjP+kJoUi4BL3dtlH2oNFfNnUKT+zlKMMQm90yxMvG4a6WoR+uxj7/lbVj0iRNP8EE4HjliGB22M0N",
  "8sviIkNPc81LnT7u41VsLVRXCCIPxqu+gBmxLVrleIbw2Ue+ZcWn+vZ1OWwsmP3E8t8DjLNOnlRcn5ep4gb4HtbVFD/1uwavh3Wk",
  "kL/Ytx7oINM1jUBu1aCLn99uDZ6StrH60NusYl7vv5eB7S9fkBQM/niKjL6ruuM/HMnLN3fijy2x5sByWYnmn/GXErZmzBASrQd5",
  "umBop6Rdmkiq5+R3T+ptT22g48fQD7bknsz3+tKIEtTPwMhvbhgGy+V0TZGly3SB57NnyVps1eezZ/ZTo1Hv23VNYcrc5UfZ0qIV",
  "7OlQ9cuMM0YAjx/6HindsCswBs24x7QUNQOCTubariZTVIOuFPHZK8mrLnOcAXGMJbw2HRj0r2HTNaPzBz+X7BpkKqjCVcjmMH0F",
  "CyOD4tYPti9xjUKKGSVxZHDf+NmuWTV8H3aQCXWZ76m8Sta1855+JhP9QprNJHk/jl2DzmwN4QuyWB/nHZr3w/kF4aMRX9hrU60N",
  "dy+H6nYa1U8oJYSRypYfvpqhrJEAyYvDwDcC8NJry19Ra4JjylF8Pd1YzjxRnWfQB9I68xIPdQ3swFU0QajeCPqAtCIIC8aSnO6+",
  "H2aF0xfoQVpxNq6Di5dBF7SQfhfYHiO0xl6Z6qCd80izHAobfDaHNDb+90F0CGmfwvQCjH6FJ3+I3IFMjaezqcNcgRG+yBmpNI0+",
  "gpMzjfmz2eQTJF23wOtT1iqA4ZUmXkRQZaAu3YJ6Ufhs/lPoJbY9rurONRZIKHJ3VzvfNH4uJqA1R94a1YkRj9P++FgiA4fax+86",
  "erqi0eMLLDQhojF72tCR0gozAQO+L82l36m0Gr/g3GfwBfEF5MURvp/nImV9Th2Tf85NXAiM8u1OQtgAMZlYdPkRF1xg9Ges79Lf",
  "W5dNN2t5kFGq1cyzdgB+f4WA1W0ySYo5R9RYut3CscP+a5pC379QfkvZeqsfp2a/FrSTnMqCr8Hdh/jkC/LvDC/S3/f2HFovXacb",
  "cy4ZqfuSuk6sk/wcrHCt+XknlSu/Q09P+AEZ/E85S5mfS3KsvOo7esQ2v0ho8XOgezGQ1mk/NgmElq/gdkcKGpbA/E4zGkgmEdZc",
  "3gBMkq8HrfNthazxgbXsB1mgPR/uUAzUM6kakrBvqZi3+yqBAOGh92LeBVIF4eXC5ipNZMQMAAA=",
]);
export const jpeg96 = base64([
  "/9j/4AAQSkZJRgABAgAAAQABAAD//gAPTGF2YzYzLjEuMTAyAP/bAEMACBgYHBgcISEhISEhJyQnKCgoJycnJygoKCsrKzMzMysr",
  "KygoKyswMDMzNzk3NDQzNDk5PDw8SEhFRVRUV2dnfP/EAI8AAQADAQEBAQAAAAAAAAAAAAAFBwQGAwgCAQADAQEBAQAAAAAAAAAA",
  "AAAFBggHBAMCEAABAwIDBgQGAwEAAAAAAAABEQACEgMhURNBBGExMhQigaJS0dJTcTOhsRVC4REAAQIEAwYFBAMBAAAAAAAAAQIA",
  "ETEDElEUITLRoZFhgUEEcVITYjPwQnKxopL/wAARCAA2AGADASIAAhEAAxEA/9oADAMBAAIRAxEAPwCrjqyuGMNgXYgAGJJOAH3f",
  "7TeKqdtNX+Up91XSnFUcpAg68EqMtMiHIyESsgOKeeTl1j2+jT4+vRUrTqVUrnTs6uDHeY80qsqJTpHQExtCoGPhoJSA6t1CVU1K",
  "AWoamRIkSIOKnvO8wKSkmC8oEEHaCAhaG87zMpGS4LygAANpJCB+l0oLEQkJRMihPRVJY1E8M8c2tFRfiUnKRiUB66ZLKkjhljkw",
  "0E2xsTyGMI+njN5zlqV8LU/8j2xhKMY6SfRd7vypXsq6baJmqInFX4y3/fYFDc49NvEZgiKF+qjS008XVprildSLmnm4u4U0YhIS",
  "BJQ/4qkoX/rHBKCfto8f1GE/RtSkACZkDxl6/kHXkBcuFI44EnkAAOZJOAH3enSvVUpjTVzjTSi1VLSnFUc1ZNQ3mBS5OUoyQH8l",
  "MyZUkZjkmOQc+se30afH16KmqnUqpXOnZ1cHoy/O10qgFKmBtGRAN+0NBKQHV8iaKSOxPcHZkdT+B87O7ftlJFMARhEgg7QRgR9m",
  "hdv3CkSuBJwiAANpJwA+713wsbNsBJLPwLjGuSxBJ2pnjm1gJG9bIWSw8C4yoksgCNqZY5P4zFT47rjGOJldC6coazh1Z+5d0L18",
  "zhGDmu53yqmrFKuVtEzVETirdzvlVNWKVcraJmqInFXtWOjpU+Lq01xprqpXOnZz4MsdHSp8XVprjTXVSudOznwYTM1P9Q7e/alw",
  "+ppWRoYJ2btkT9mztcfpdcXvyHy/h4XuvfkPl/Dwv0TIegbnV+4v+Sv7ckzM/F5y5NmZ8jPvjmZm/vmcmzM+Rn3JP3jCUygC4Lkg",
  "G0k4B+DnrCGF2KVE0ER5VCJUgeXmxq1FKYjpxM+02nU0hSoHrwEYd5OBuW5ymSBltGTyaNzL9j4vq2a4KhGD3dXk6alEkq1JMx49",
  "nk7O/wCz1R+Ldnf9nqj8XarMHmV4J473KObqYJ5He+M/rd7+l6ofM39bvf0vVD5nf7MBnamCOR3vXLQ/iqktSXIM63yVPFfMbmCu",
  "Lke3u+39j4t2932/sfF92zAZZGKuG565lKeKuY3OE7Hefp+qHzN2O8/T9UPmdyswXxjq5WztTBHI73TDMzzR227KZmas4UdmMzNU",
  "dAP46Zmd/tWdmMzNUdAOymZmrOFH/9k=",
]);

// A video with everything a download can take beside its media: subtitles
// uploaded in English (VTT and SRT) and German (a styled ASS), YouTube-style
// automatic English captions (VTT), and a machine translation of those into
// French, which is never taken; both English tracks marked as in the
// language it is spoken in; a description; three chapters; two thumbnails, the best a
// WebP; a two-minute duration; and SponsorBlock segments: a sponsor read, a
// self-promotion and an intro.  Its formats are a 1080p and a 720p
// H.264 picture and English AAC sound, whose bytes may be fetched by
// stretch (`sections`); pass `formats` to serve real media instead, which
// can't be, unless `sections` says otherwise.  General.
export const subtitled = (
  id = "subtitled",
  media: { readonly formats?: ReadonlyArray<Format>; readonly sections?: boolean } = {},
): Item => {
  const en: ReadonlyArray<Cue> = [
    { from: 1, to: 4, text: "Welcome to the workshop." },
    { from: 60, to: 64, text: "Measure twice, cut once." },
    { from: 110, to: 115, text: "Thanks for watching." },
  ];
  const de: ReadonlyArray<Cue> = [
    { from: 1, to: 4, text: "Willkommen in der Werkstatt." },
    { from: 60, to: 64, text: "Zweimal messen, einmal schneiden." },
  ];
  const spoken: ReadonlyArray<Cue> = [
    { from: 1.2, to: 3.9, text: "welcome to the workshop" },
    { from: 60.1, to: 63.8, text: "measure twice cut once" },
  ];
  const fr: ReadonlyArray<Cue> = [
    { from: 1.2, to: 3.9, text: "bienvenue dans l'atelier" },
    { from: 60.1, to: 63.8, text: "mesurer deux fois couper une fois" },
  ];
  return {
    id,
    title: `Fixture ${id}`,
    catalog: { uploader: "Fixture Channel", date: "2026-11-01", category: "Howto & Style" },
    description: "Measuring, cutting and finishing a shelf.\nTools listed below.",
    duration: 120,
    chapters: [
      { start: 0, end: 20, title: "Intro" },
      { start: 20, end: 90, title: "Workshop" },
      { start: 90, end: 120, title: "Outro" },
    ],
    subtitles: [
      {
        id: "en",
        language: "en",
        name: "English",
        spoken: true,
        files: [
          { ext: "vtt", text: vtt(en) },
          { ext: "srt", text: srt(en) },
        ],
      },
      { id: "de", language: "de", name: "Deutsch", files: [{ ext: "ass", text: ass(de) }] },
      {
        id: "en-asr",
        language: "en",
        name: "English (auto-generated)",
        automatic: true,
        spoken: true,
        files: [{ ext: "vtt", text: vtt(spoken) }],
      },
      {
        id: "fr-asr",
        language: "fr",
        name: "French (auto-translated)",
        automatic: true,
        translated: true,
        files: [{ ext: "vtt", text: vtt(fr) }],
      },
    ],
    thumbnails: [
      { id: "small", ext: "jpg", type: "image/jpeg", width: 96, height: 54, bytes: jpeg96 },
      { id: "large", ext: "webp", type: "image/webp", width: 160, height: 90, bytes: webp160 },
    ],
    sections: media.sections ?? media.formats === undefined,
    segments: [
      { category: "intro", segment: [0, 8] },
      { category: "sponsor", segment: [30, 45] },
      { category: "selfpromo", segment: [95, 105] },
    ],
    formats: media.formats ?? [
      picture(id, "1080-h264", "mp4", 56, {
        width: 1920,
        height: 1080,
        fps: 30,
        codec: "avc1.640028",
      }),
      picture(id, "720-h264", "mp4", 28, {
        width: 1280,
        height: 720,
        fps: 30,
        codec: "avc1.4d401f",
      }),
      sound(id, "audio-aac-en", "m4a", 6, aac("en")),
    ],
  };
};

// Hand-written, modeled on a YouTube video with many AI and human dubs (its
// Opus 251/250/249 and AAC 140/139 per track, a streamed copy with no codec
// named and no size listed as 233/234 are, and `-drc` Stable volume copies)
// and many subtitle tracks: seven sound languages in the site's order Korean
// (AI-dubbed, listed first), English (the original), German, Spanish,
// French, Hindi and Japanese; English and German with Stable volume twins of
// their Opus 251 and AAC 140, English with a 5.1 AAC at 384 kbit/s; every
// AAC 139 at 22.05 kHz, English's mono; twelve subtitle tracks by people,
// automatic English, and a machine translation into French, which is never
// offered.  33:19 long.  General.
export const dubbedMany = (id = "dubbed-many"): Item => {
  type Audio = NonNullable<Format["audio"]>;
  const langs: ReadonlyArray<readonly [string, number, Partial<Audio>]> = [
    ["ko", 0, { aiDubbed: true }],
    ["en", 2, { original: true }],
    ["de", -1, {}],
    ["es", 1, {}],
    ["fr", -2, {}],
    ["hi", 3, {}],
    ["ja", -3, {}],
  ];
  // About a second of each at its bitrate, so sizes follow bitrates.
  const kib = (bps: number) => Math.max(1, Math.round(bps / 16_000));
  const sounds = langs.flatMap(([lang, d, extra]): ReadonlyArray<Format> => {
    const a = (codec: string, bitrate: number, more: Partial<Audio> = {}): Audio => ({
      codec,
      language: lang,
      channels: 2,
      bitrate,
      sampleRate: codec === "opus" ? 48_000 : 44_100,
      ...extra,
      ...more,
    });
    const twins = lang === "en" || lang === "de";
    return [
      sound(id, `251-${lang}`, "webm", kib(128_000 + d * 1000), a("opus", 128_000 + d * 1000)),
      ...(twins
        ? [
            sound(id, `251-drc-${lang}`, "webm", kib(126_000 + d * 1000), {
              ...a("opus", 126_000 + d * 1000),
              drc: true,
            }),
            sound(id, `140-drc-${lang}`, "m4a", kib(128_000), {
              ...a("mp4a.40.2", 128_000),
              drc: true,
            }),
          ]
        : []),
      sound(id, `250-${lang}`, "webm", kib(64_000 + d * 1000), a("opus", 64_000 + d * 1000)),
      sound(id, `249-${lang}`, "webm", kib(49_000 + d * 500), a("opus", 49_000 + d * 500)),
      sound(id, `140-${lang}`, "m4a", kib(129_000), a("mp4a.40.2", 129_000)),
      ...(lang === "en"
        ? [sound(id, `380-${lang}`, "m4a", kib(384_000), a("mp4a.40.2", 384_000, { channels: 6 }))]
        : []),
      sound(
        id,
        `139-${lang}`,
        "m4a",
        kib(49_000),
        a("mp4a.40.5", 49_000, { sampleRate: 22_050, ...(lang === "en" ? { channels: 1 } : {}) }),
      ),
      {
        ...sound(id, `234-${lang}`, "mp4", kib(128_000), a("none", 128_000)),
        segmented: true,
        listedSize: "none",
      },
    ];
  });
  const people = ["en", "ar", "de", "es", "fr", "hi", "it", "ja", "ko", "pt", "ru", "zh-Hans"];
  const cue = (text: string): ReadonlyArray<Cue> => [{ from: 1, to: 4, text }];
  return {
    id,
    title: "Fixture dubbed video",
    catalog: { uploader: "Fixture Channel", date: "2026-11-02", category: "Education" },
    duration: 1999,
    formats: [
      ...ladderFormats(id).filter((f) => (f.video?.height ?? 0) <= 1080 && f.video?.hdr !== true),
      ...sounds,
    ],
    subtitles: [
      ...people.map((l) => ({
        id: l,
        language: l,
        files: [
          { ext: "vtt", text: vtt(cue(`[${l}] hello`)) },
          { ext: "srt", text: srt(cue(`[${l}] hello`)) },
        ],
      })),
      {
        id: "en-asr",
        language: "en",
        name: "English (auto-generated)",
        automatic: true,
        files: [{ ext: "vtt", text: vtt(cue("hello")) }],
      },
      {
        id: "fr-asr",
        language: "fr",
        name: "French (auto-translated)",
        automatic: true,
        translated: true,
        files: [{ ext: "vtt", text: vtt(cue("bonjour")) }],
      },
    ],
  };
};

// The share of `bytes` a stretch of the item covers, as a site serving
// sections would cut it.
export const sectionOf = (
  bytes: Uint8Array,
  duration: number, // seconds
  from = 0, // ms
  to?: number, // ms
): Uint8Array => {
  const whole = duration * 1000;
  const at = (ms: number) =>
    Math.min(bytes.length, Math.max(0, Math.round((bytes.length * ms) / whole)));
  return bytes.subarray(at(from), to === undefined ? bytes.length : at(Math.min(to, whole)));
};

export const link = (id: string, host = HOST) => `http://${host}/item/${id}`;

// ---- Lists.

export type ListKind =
  | "playlist"
  | "album"
  | "mix"
  | "uploads"
  | "channel"
  | "tab"
  | "search"
  | "show"
  | "feed";
export type Tab = "videos" | "shorts" | "streams" | "podcasts" | "releases" | "playlists";

// One row of a list: an item of the site's or another of its lists, with
// what the listing shows of it.  A field left out is one the listing
// doesn't show, as real listings often show no date.
export interface ListEntry {
  readonly item?: string;
  readonly list?: string;
  readonly title?: string;
  readonly date?: string; // RFC 3339 full-date
  readonly duration?: number; // seconds
  readonly views?: number;
  readonly live?: "live" | "upcoming" | "was_live";
  readonly number?: string; // the site's own, such as an episode's
  // Listed as removed or made private, as a playlist keeps such rows: the
  // row shows only that, and the item's own requests answer 404.
  readonly unavailable?: "deleted" | "private";
}
export interface List {
  readonly id: string;
  readonly kind: ListKind;
  readonly title: string;
  readonly catalog?: Catalog;
  readonly newestFirst?: boolean;
  readonly counted?: boolean; // the listing says how many entries it has
  readonly pageSize?: number; // rows per page, 2 when absent
  readonly tab?: Tab; // for a channel's tab
  readonly item?: string; // its own item, whose parts it has besides its entries
  readonly changes?: boolean; // turns one place at each listing from the top, as a Mix
  // Its pictures, as a show's poster or an album's cover, the best last.
  readonly thumbnails?: ReadonlyArray<Thumbnail>;
  readonly entries: ReadonlyArray<ListEntry>;
  // Only a request signed in to this account sees it, as a Watch Later
  // list; any other answers 403 `{"error":"sign_in"}`.
  readonly account?: string;
  // Its pages after the first get no answer until the test releases them
  // (`release` with its id): a listing that stops partway for as long as
  // the test wants, its title and total already served.
  readonly laterPagesStall?: boolean;
  // A search's results: `/results?q=` serves it for these words, as
  // `/list/<id>` does.
  readonly words?: string;
}
export const listLink = (id: string) => `http://${HOST}/list/${id}`;
export const searchLink = (words: string) =>
  `http://${HOST}/results?${new URLSearchParams({ q: words })}`;
// A link that names both an item and a list it is in.
export const inListLink = (item: string, list: string) =>
  `http://${HOST}/item/${item}?list=${encodeURIComponent(list)}`;

// How a test changes a list between two of its pages: rows inserted at a
// position (1, the top, when absent), the row leading to an item or a
// list removed, or the list renamed, as its owner renames it.
export type ListEdit =
  | { readonly _tag: "insert"; readonly entries: ReadonlyArray<ListEntry>; readonly at?: number }
  | { readonly _tag: "remove"; readonly id: string }
  | { readonly _tag: "rename"; readonly title: string };

// A channel with the four tabs a channel's listing shows, each a list of
// its own (`<id>-videos`, …), and the tab lists themselves, newest first;
// the playlists tab's entries are the playlists given.
export const channel = (
  id: string,
  tabs: {
    readonly videos?: ReadonlyArray<ListEntry>;
    readonly shorts?: ReadonlyArray<ListEntry>;
    readonly streams?: ReadonlyArray<ListEntry>;
    readonly playlists?: ReadonlyArray<string>;
  },
  title = `Fixture ${id}`,
): ReadonlyArray<List> => {
  const tab = (t: Tab, entries: ReadonlyArray<ListEntry>): List => ({
    id: `${id}-${t}`,
    kind: "tab",
    title: `${title} - ${t[0]!.toUpperCase()}${t.slice(1)}`,
    catalog: { uploader: title },
    newestFirst: true,
    tab: t,
    entries,
  });
  const lists = [
    tab("videos", tabs.videos ?? []),
    tab("shorts", tabs.shorts ?? []),
    tab("streams", tabs.streams ?? []),
    tab(
      "playlists",
      (tabs.playlists ?? []).map((p) => ({ list: p })),
    ),
  ];
  return [
    {
      id,
      kind: "channel",
      title,
      catalog: { uploader: title },
      entries: lists.map((l) => ({ list: l.id, title: l.title })),
    },
    ...lists,
  ];
};

// ---- A podcast's RSS feed, as `/media/feed.xml` serves it: each item
// encloses a file of the media folder.
export interface FeedItem {
  readonly file: string; // in the media folder
  readonly title: string;
  readonly date: string; // RFC 3339 full-date
  readonly duration?: number; // seconds
  readonly episode?: number;
}
export interface Feed {
  readonly title: string;
  readonly items: ReadonlyArray<FeedItem>; // newest first, as feeds list them
}
export const feedLink = `http://${HOST}/media/feed.xml`;
const xml = (t: string) =>
  t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const rssOf = (feed: Feed, size: (file: string) => number) => {
  const items = feed.items.map((i) => {
    const day = new Date(`${i.date}T12:00:00Z`).toUTCString();
    const url = mediaLink(i.file);
    return [
      "<item>",
      `<title>${xml(i.title)}</title>`,
      `<guid isPermaLink="false">${xml(`fixture-${i.file}`)}</guid>`,
      `<pubDate>${day}</pubDate>`,
      `<enclosure url="${xml(url)}" length="${size(i.file)}" type="${types[path.extname(i.file)] ?? "application/octet-stream"}"/>`,
      ...(i.duration === undefined ? [] : [`<itunes:duration>${i.duration}</itunes:duration>`]),
      ...(i.episode === undefined ? [] : [`<itunes:episode>${i.episode}</itunes:episode>`]),
      "</item>",
    ].join("");
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">',
    `<channel><title>${xml(feed.title)}</title><link>http://${HOST}/</link>`,
    `<description>${xml(feed.title)}</description>`,
    ...items,
    "</channel></rss>",
  ].join("\n");
};

/** How often a stall that trickles sends a byte, in ms: well inside the minute a core waits for one. */
const TRICKLE_MS = 10_000;

// How one file misbehaves.  `stall` and `drop` meet only the next request
// that would send past byte `at` of the file, sending the bytes before it;
// the others last.
export type Misbehavior =
  // Then nothing more until `unstall`, or until the connection closes.  The
  // core closes it after a minute of silence, and its next request isn't
  // stalled.  With `trickle`, then one byte every `TRICKLE_MS` until
  // `unstall`, so the download runs for as long as the file has bytes.
  | { readonly _tag: "stall"; readonly at: number; readonly trickle?: true }
  // Then the connection closes, short of the length it promised.
  | { readonly _tag: "drop"; readonly at: number }
  // Every request gets the whole file, answered 200, whatever its `Range`.
  | { readonly _tag: "ignore_range" }
  // Every request is answered 302 to this path of the site, as a CDN sends a
  // media playlist to where it is kept.
  | { readonly _tag: "redirect"; readonly to: string }
  // Every request whose address ends in this query is answered 403, or 200
  // with a web page that says so (`page`), as a download link that expired;
  // the file's other links still lead to it.
  | { readonly _tag: "expire"; readonly query: string; readonly page?: true }
  // Every request gets these bytes instead, under their own validator: the
  // file changed at its site.  An item's info gives their size.  `date`: said
  // of them in `Last-Modified`, which an `If-Range` may then name too.
  | { readonly _tag: "change"; readonly bytes: Uint8Array; readonly date?: string };

export interface Site {
  readonly proxy: string; // the deny proxy's URL, for the proxy setting
  readonly denied: ReadonlyArray<string>; // hosts the proxy refused
  readonly requests: ReadonlyArray<string>; // what the site served: "GET /item/one/file bytes=100-"
  // Each of those requests' headers, as they arrived: names and values in turn.
  readonly heard: ReadonlyArray<ReadonlyArray<string>>;
  // Resolves once the site has sent a stalled item's first bytes.
  readonly stalled: (id: string) => Promise<void>;
  // Resolves once the site holds a request for the info of an item whose
  // probe stalls, or for a later page of a list whose later pages stall;
  // `release` answers every held one, and later ones at once.
  readonly held: (id: string) => Promise<void>;
  readonly release: (id: string) => void;
  // A `host` below is any host the site serves (`ownHost`), `HOST` when
  // absent, and stands for its own host's site; any other throws.
  // While on, every item request answers 429, with `Retry-After` when given.
  readonly rateLimit: (on: boolean, retryAfterSeconds?: number, host?: string) => void;
  // While on, every item and list request answers that the downloader's
  // shared allowance is spent, until `until` (RFC 3339) when given.
  readonly allowance: (on: boolean, until?: string, host?: string) => void;
  // The same for subtitle requests alone, as YouTube limits them apart.
  readonly rateLimitSubtitles: (on: boolean, retryAfterSeconds?: number, host?: string) => void;
  // While on, the host answers nothing, as when the network is down or
  // blocks it: the proxy closes a tunnel asked for to it, or a request
  // through it, without a word, and the site closes a request at it that
  // comes through a tunnel already open.
  readonly silence: (on: boolean, host?: string) => void;
  // How SponsorBlock answers: with the segments it knows (the default), as
  // having none for any video (404), or as down (503).
  readonly sponsorBlock: (mode: "answers" | "none" | "down") => void;
  // How lrclib.net answers: with the songs it knows (the default), as
  // knowing none (404), or as down (503).
  readonly lrclib: (mode: "answers" | "none" | "down") => void;
  // The stand-in for the maintainers' feedback intake (`POST /feedback`, a
  // hand-written wire: JSON, the `x-arroxy-upload: feedback-v1` marker, 201
  // once stored, 429 with `Retry-After` when limiting): the bodies it
  // stored, and how it answers from the next report on: storing (the
  // default), limiting, down (503), or `full`: storing reports but refusing
  // screenshots with 507, as the intake does once its day's budget is spent.
  readonly feedback: ReadonlyArray<string>;
  // The screenshots the same stand-in stored (`POST /feedback/image`: the
  // marker, `content-type: image/webp`, `x-arroxy-report` and
  // `x-arroxy-image` 1 to 3, at most `MAX_IMAGE_BYTES`, a still WebP in the
  // intake's own layout), each as
  // base64 under its report id and number, and answering as `feedbackIntake`
  // says.
  readonly feedbackImages: ReadonlyArray<{
    readonly report: string;
    readonly image: number;
    readonly bytes: string;
  }>;
  readonly feedbackIntake: (
    mode: "stores" | "limits" | "full" | "down",
    retryAfterSeconds?: number,
  ) => void;
  // Replaces what SponsorBlock knows of a video, as when viewers report
  // segments after it appeared.
  readonly segments: (videoId: string, segments: ReadonlyArray<Segment>) => void;
  // Makes the file at a request path (`/media/clip.mp4`, `/item/one/file`,
  // `/item/one/file/<format>`) misbehave from its next request on.
  readonly misbehave: (path: string, how: Misbehavior) => void;
  // Resolves once the stall or the drop last set on the path has sent its bytes.
  readonly reached: (path: string) => Promise<void>;
  // Ends a stall on the path: the request stalled there, if it is still open,
  // sends the rest, and one that hasn't come yet meets no stall.
  readonly unstall: (path: string) => void;
  // Closes the connection of the request stalled on the path, short of the
  // length it promised.
  readonly cut: (path: string) => void;
  // Ends what `misbehave` set on the path that is still to come or lasting:
  // its next requests get the file as it is.  A stall already met stays
  // until `unstall`.
  readonly behave: (path: string) => void;
  // Changes a list from its next page on, as when its site adds or removes
  // a row while a downloader pages through it.
  readonly editList: (id: string, edit: ListEdit) => void;
  // Signs in to an account at the host's site, as a browser would: the
  // session cookie it gets, which signs every request to that site carrying
  // it in until `signOut` ends it.
  readonly signIn: (account: string, host?: string) => SessionCookie;
  readonly signOut: (cookie: SessionCookie) => void;
  // The request paths a signed-in request asked for, with its account.
  readonly signedIn: ReadonlyArray<string>;
  readonly close: () => Promise<void>;
}
// The site's sign-in cookie, for its own host and those below it.
export interface SessionCookie {
  readonly name: string;
  readonly value: string;
  readonly domain: string;
  readonly path: string;
}

const listen = (server: net.Server) =>
  new Promise<number>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve((server.address() as net.AddressInfo).port));
  });

const types: Readonly<Record<string, string>> = {
  ".mp4": "video/mp4",
  ".m4a": "audio/mp4",
  ".webm": "video/webm",
  ".mp3": "audio/mpeg",
  ".opus": "audio/ogg",
  ".mpd": "application/dash+xml",
  ".m3u8": "application/vnd.apple.mpegurl",
  ".json": "application/json",
  ".xml": "application/xml",
  ".html": "text/html; charset=utf-8",
  ".vtt": "text/vtt; charset=utf-8",
  ".srt": "application/x-subrip",
  ".ass": "text/x-ssa",
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
};

// Where the site serves an item's format: its first at `/item/<id>/file`.
const formatPath = (item: string, format: string, index: number) =>
  index === 0 ? `/item/${item}/file` : `/item/${item}/file/${format}`;

export const mediaLink = (file: string) => `http://${HOST}/media/${file}`;
/** A file of the media folder as a site with no rule serves it. */
export const openMediaLink = (file: string) => `http://${OPEN_HOST}/media/${file}`;
export const toolsLink = (file: string) => `http://${HOST}/tools/${file}`;

/** The version of Arroxy the site's update feed offers, newer than any build. */
export const UPDATE_VERSION = "99.0.0";
/** The feed's address, as an `app-update.yml`'s generic `url` names it. */
export const updateFeed = `http://${HOST}/update/`;
// Windows' portable file, which our build lists apart (packages/shell/package/feed.ts);
// every feed here does, so a dev core taken for a portable has it on any OS.
const PORTABLE = "Arroxy-win-x64-Portable.exe";
// Each OS's release file, as electron-builder names them; its bytes install nothing.
const releaseFiles = [
  `Arroxy-${UPDATE_VERSION}-arm64-mac.zip`,
  `Arroxy-${UPDATE_VERSION}-mac.zip`,
  `Arroxy-${UPDATE_VERSION}.AppImage`,
  `Arroxy-${UPDATE_VERSION}-arm64.AppImage`,
  `Arroxy-Setup-${UPDATE_VERSION}.exe`,
  PORTABLE,
];
const releaseBytes = (name: string) => new TextEncoder().encode(`fixture release ${name}\n`);
// GitHub's list of releases, which the core reads beside the feed for what the
// release brings (packages/core/src/offered-notes.ts).  Hand-written, modeled
// on github.com/Arroxy/Arroxy/releases.atom: more points than a small card
// shows at once.
const page = [
  "<h2>Download</h2><p>Not news.</p><h2>What's new</h2>",
  "<p>A release for trying the update.</p><ul>",
  "<li><strong>Sorts by size:</strong> the largest downloads come first, so you see at once what fills a drive</li>",
  ...Array.from(
    { length: 12 },
    (_, i) =>
      `<li><strong>Point ${i + 1}:</strong> what it changes, in a sentence long enough to take a second line of the card</li>`,
  ),
  "</ul><h2>Fixed</h2><ul><li>A paused download goes on where it stopped</li></ul>",
  "<details><summary>Full changelog</summary><ul><li>fix: not news</li></ul></details>",
].join("\n");
const releasesAtom = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="en-US">
  <entry>
    <link rel="alternate" type="text/html" href="https://github.com/Arroxy/Arroxy/releases/tag/v${UPDATE_VERSION}"/>
    <title>Arroxy ${UPDATE_VERSION}</title>
    <content type="html">${page.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")}</content>
  </entry>
</feed>
`;
// A `latest*.yml` as electron-builder writes it (hand-written, modeled on
// its generic feed): the `files:` list, then the fields older updaters read.
const feedOf = (names: ReadonlyArray<string>) => {
  const sha512 = (name: string) => createHash("sha512").update(releaseBytes(name)).digest("base64");
  const listed = (n: string) => [
    `  - url: ${n}`,
    `    sha512: ${sha512(n)}`,
    `    size: ${releaseBytes(n).length}`,
  ];
  return [
    `version: ${UPDATE_VERSION}`,
    "files:",
    ...names.flatMap(listed),
    `path: ${names[0]}`,
    `sha512: ${sha512(names[0]!)}`,
    "releaseDate: '2026-11-14T00:00:00.000Z'",
    "portable:",
    ...listed(PORTABLE),
    "",
  ].join("\n");
};
const feeds: Record<string, string> = {
  "latest.yml": feedOf([`Arroxy-Setup-${UPDATE_VERSION}.exe`]),
  "latest-mac.yml": feedOf(releaseFiles.filter((n) => n.endsWith(".zip"))),
  "latest-linux.yml": feedOf([`Arroxy-${UPDATE_VERSION}.AppImage`]),
  "latest-linux-arm64.yml": feedOf([`Arroxy-${UPDATE_VERSION}-arm64.AppImage`]),
};

// A file under `root` for a request path, never outside it.
const under = (root: string | undefined, rel: string) => {
  if (root === undefined) return undefined;
  const p = path.resolve(root, decodeURIComponent(rel));
  return p.startsWith(path.resolve(root) + path.sep) && fs.existsSync(p) && fs.statSync(p).isFile()
    ? p
    : undefined;
};

// One file's bytes, wherever they live, and their validator.
interface Body {
  readonly type: string; // MIME
  readonly size: number;
  readonly etag: string; // strong
  // The bytes from `from` up to, not including, `to`.
  readonly read: (from: number, to: number) => Readable;
}
const etagOf = (hash: Buffer) => `"${hash.toString("hex", 0, 16)}"`;
const memoryEtags = new WeakMap<Uint8Array, string>();
const inMemory = (type: string, bytes: Uint8Array): Body => {
  let etag = memoryEtags.get(bytes);
  if (etag === undefined) {
    etag = etagOf(createHash("sha256").update(bytes).digest());
    memoryEtags.set(bytes, etag);
  }
  return {
    type,
    size: bytes.length,
    etag,
    read: (from, to) => Readable.from([Buffer.from(bytes.subarray(from, to))]),
  };
};
// Keyed by path, modification time and size, which a rewrite changes.
const diskEtags = new Map<string, string>();
const onDisk = (file: string): Body => {
  const st = fs.statSync(file);
  const key = `${file}\0${st.mtimeMs}\0${st.size}`;
  let etag = diskEtags.get(key);
  if (etag === undefined) {
    etag = etagOf(createHash("sha256").update(fs.readFileSync(file)).digest());
    diskEtags.set(key, etag);
  }
  return {
    type: types[path.extname(file)] ?? "application/octet-stream",
    size: st.size,
    etag,
    read: (from, to) =>
      to > from ? fs.createReadStream(file, { start: from, end: to - 1 }) : Readable.from([]),
  };
};
const collect = async (r: Readable) => {
  const chunks: Array<Buffer> = [];
  for await (const c of r) chunks.push(Buffer.from(c as Uint8Array));
  return Buffer.concat(chunks);
};

// A stall or a drop waiting for the request it meets.  `reached` is told
// once its bytes are sent; a stall's `release`, when the test lets it go,
// which may come before those bytes are out (`released`).
interface Shot {
  readonly _tag: "stall" | "drop";
  readonly at: number;
  readonly trickle?: true;
  readonly reached: () => void;
  release?: () => void;
  released?: boolean;
  cut?: () => void;
}

// What the site serves besides its items: the folders static files come
// from, its lists and the media folder's feed.
export interface Options {
  /** Other servers of a test's on this machine, each by the host name the deny proxy lets through to it, and its port. */
  readonly beside?: Readonly<Record<string, number>>;
  readonly media?: string;
  readonly tools?: string;
  readonly lists?: ReadonlyArray<List>;
  readonly feed?: Feed;
}

export const start = async (items: ReadonlyArray<Item>, folders: Options = {}): Promise<Site> => {
  const byId = new Map(items.map((i) => [i.id, i]));
  for (const l of folders.lists ?? [])
    for (const e of l.entries)
      if ((e.item === undefined) === (e.list === undefined))
        throw new Error(`list ${l.id}: each entry leads to one item or one list`);
  // Each list as it stands now, and how many listings from its top it had.
  const lists = new Map(
    (folders.lists ?? []).map((l) => [l.id, { ...l, entries: [...l.entries] }]),
  );
  const listings = new Map<string, number>();
  // An item a list shows as deleted or private is gone at the site.
  const hidden = (id: string) =>
    [...lists.values()].some((l) =>
      l.entries.some((e) => e.item === id && e.unavailable !== undefined),
    );
  const sizeOf = (file: string) => {
    const f = under(folders.media, file);
    return f === undefined ? 0 : fs.statSync(f).size;
  };
  const requests: Array<string> = [];
  const heard: Array<ReadonlyArray<string>> = [];
  const denied: Array<string> = [];
  // Each live session's account and own host, by its cookie's value.
  const sessions = new Map<string, { readonly account: string; readonly host: string }>();
  const signedIn: Array<string> = [];
  let sessionSeq = 0;
  const SESSION = "fixture_session";
  const accountOf = (req: http.IncomingMessage) => {
    const cookie = req.headers.cookie ?? "";
    for (const part of cookie.split(";")) {
      const [k, ...v] = part.trim().split("=");
      if (k !== SESSION) continue;
      const session = sessions.get(v.join("="));
      return session?.host === hostOf(req) ? session.account : undefined;
    }
    return undefined;
  };
  const refuseSignIn = (res: http.ServerResponse) =>
    res.writeHead(403, { "content-type": "application/json" }).end('{"error":"sign_in"}');
  const tunnels = new Set<net.Socket>();
  // A host as `Site` takes it: its own host, `HOST` when absent.
  const own = (host: string | undefined) => {
    const h = ownHost(host ?? HOST);
    if (h === undefined) throw new Error(`the fixture site doesn't serve ${host}`);
    return h;
  };
  // The own host a request at the site was sent to, by its Host header.
  const hostOf = (req: http.IncomingMessage) =>
    ownHost((req.headers.host ?? HOST).replace(/:\d+$/, "")) ?? HOST;
  const silent = new Set<string>();
  // Each file's misbehavior, by request path.
  const shots = new Map<string, Shot>();
  const reaches = new Map<
    string,
    { readonly promise: Promise<void>; readonly resolve: () => void; used?: boolean }
  >();
  const reachOf = (p: string) => {
    let r = reaches.get(p);
    if (r === undefined) {
      let resolve = () => {};
      const promise = new Promise<void>((ok) => (resolve = ok));
      r = { promise, resolve };
      reaches.set(p, r);
    }
    return r;
  };
  const stalls = new Map<string, Shot>();
  const ignoring = new Set<string>();
  const redirected = new Map<string, string>();
  // By a path with its query, `/media/a.iso?key=1`: whether it answers with a page.
  const expired = new Map<string, boolean>();
  const changed = new Map<string, Uint8Array>();
  const dates = new Map<string, string>();
  const bodyOf = (p: string, own: Body) => {
    const bytes = changed.get(p);
    return bytes === undefined ? own : inMemory(own.type, bytes);
  };

  // Answers a request for the file at `p`, as the file's misbehavior says.
  // `own`: a stall the item itself declares, which takes the place of one
  // the test set.
  const send = (
    req: http.IncomingMessage,
    res: http.ServerResponse,
    p: string,
    file: Body,
    own?: Shot,
  ) => {
    const body = bodyOf(p, file);
    const range = req.headers.range;
    const ifRange = req.headers["if-range"];
    const date = dates.get(p);
    const ranged =
      range !== undefined &&
      !ignoring.has(p) &&
      (ifRange === undefined || ifRange === body.etag || ifRange === date);
    const asked = ranged ? /^bytes=(\d+)-(\d*)$/.exec(range) : null;
    const from = ranged ? Number(asked?.[1] ?? NaN) : 0;
    // An end the range names, inclusive; none means the file's end.
    const to =
      asked?.[2] === undefined || asked[2] === ""
        ? body.size
        : Math.min(body.size, Number(asked[2]) + 1);
    if (
      !Number.isInteger(from) ||
      from > body.size ||
      (ranged && from === body.size) ||
      (ranged && asked?.[2] !== "" && to <= from)
    ) {
      res.writeHead(416, { "content-range": `bytes */${body.size}` }).end();
      return;
    }
    res.writeHead(ranged ? 206 : 200, {
      "content-type": body.type,
      "content-length": String(to - from),
      etag: body.etag,
      ...(date === undefined ? {} : { "last-modified": date }),
      ...(ignoring.has(p) ? {} : { "accept-ranges": "bytes" }),
      ...(ranged ? { "content-range": `bytes ${from}-${to - 1}/${body.size}` } : {}),
    });
    if (req.method === "HEAD") {
      res.end();
      return;
    }
    const set = shots.get(p);
    const shot = own ?? (set !== undefined && set.at > from ? set : undefined);
    if (shot === undefined || shot.at <= from || shot.at >= to) {
      body.read(from, to).pipe(res);
      return;
    }
    if (shot === set) {
      shots.delete(p);
      if (shot._tag === "stall") stalls.set(p, shot);
    }
    const held = Promise.all([
      collect(body.read(from, shot.at)),
      shot.trickle === true ? collect(body.read(shot.at, to)) : undefined,
    ]);
    held.then(
      ([head, slow]) =>
        res.write(head, () => {
          shot.reached();
          if (shot._tag === "drop") res.destroy();
          else {
            shot.cut = () => res.destroy();
            let sent = 0;
            let trickling: NodeJS.Timeout | undefined;
            const rest = () => {
              clearInterval(trickling);
              if (res.destroyed) return;
              if (slow === undefined) body.read(shot.at, to).pipe(res);
              else res.end(slow.subarray(sent));
            };
            if (shot.released === true) return rest();
            shot.release = rest;
            if (slow === undefined || res.destroyed) return;
            trickling = setInterval(() => {
              // The last byte is left for `unstall`.
              if (sent + 1 < slow.length) res.write(slow.subarray(sent, ++sent));
            }, TRICKLE_MS);
            res.once("close", () => clearInterval(trickling));
          }
        }),
      () => res.destroy(),
    );
  };
  const stalled = new Map<
    string,
    { promise: Promise<void>; resolve: () => void; used?: boolean }
  >();
  const stallOf = (id: string) => {
    let s = stalled.get(id);
    if (s === undefined) {
      let resolve = () => {};
      const promise = new Promise<void>((r) => (resolve = r));
      s = { promise, resolve };
      stalled.set(id, s);
    }
    return s;
  };
  const holds = new Map<
    string,
    {
      readonly promise: Promise<void>;
      readonly resolve: () => void;
      readonly waiting: Array<() => void>;
      released: boolean;
    }
  >();
  const holdOf = (id: string) => {
    let h = holds.get(id);
    if (h === undefined) {
      let resolve = () => {};
      const promise = new Promise<void>((r) => (resolve = r));
      h = { promise, resolve, waiting: [], released: false };
      holds.set(id, h);
    }
    return h;
  };
  // Answers with the JSON `body` makes now, or, under the id of an item or
  // a list not yet released, once `release` lets it go.  A held request
  // whose client gave up gets no answer.
  const hold = (id: string | undefined, res: http.ServerResponse, body: () => string) => {
    const answer = () => {
      if (!res.destroyed) res.writeHead(200, { "content-type": "application/json" }).end(body());
    };
    const h = id === undefined ? undefined : holdOf(id);
    if (h === undefined || h.released) answer();
    else {
      h.waiting.push(answer);
      h.resolve();
    }
  };
  // Each by the own host it holds.
  const limits = new Map<string, { readonly retryAfter?: number }>();
  const spents = new Map<string, { readonly until?: string }>();
  const subtitlesLimits = new Map<string, { readonly retryAfter?: number }>();
  let sponsorMode: "answers" | "none" | "down" = "answers";
  let lrclibMode: "answers" | "none" | "down" = "answers";
  const reports: Array<string> = [];
  const imagesStored: Array<{ report: string; image: number; bytes: string }> = [];
  let intake:
    | { readonly _tag: "stores" }
    | { readonly _tag: "limits"; readonly retryAfter?: number }
    | { readonly _tag: "full" }
    | { readonly _tag: "down" } = { _tag: "stores" };
  const segments = new Map(
    items.flatMap((i) => (i.segments === undefined ? [] : [[i.id, i.segments] as const])),
  );

  const tooMany = (res: http.ServerResponse, l: { readonly retryAfter?: number }) =>
    res
      .writeHead(429, l.retryAfter === undefined ? {} : { "retry-after": String(l.retryAfter) })
      .end();
  const allowanceSpent = (res: http.ServerResponse, a: { readonly until?: string }) =>
    res
      .writeHead(429, { "content-type": "application/json" })
      .end(JSON.stringify({ error: "allowance", ...a }));

  // lrclib.net's get: one song by its title, artist and length.
  const lyricsOf = (q: URLSearchParams, res: http.ServerResponse) => {
    const json = (status: number, body: unknown) =>
      res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    if (lrclibMode === "down") return json(503, { message: "Service Unavailable" });
    const fold = (x: string | null | undefined) => (x ?? "").trim().toLowerCase();
    const it = [...byId.values()].find(
      (i) =>
        i.lyrics !== undefined &&
        fold(i.catalog?.songTitle ?? i.title) === fold(q.get("track_name")) &&
        fold(i.catalog?.artist) === fold(q.get("artist_name")) &&
        Math.abs((i.duration ?? 0) - Number(q.get("duration"))) <= 2,
    );
    if (lrclibMode === "none" || it?.lyrics === undefined)
      return json(404, {
        message: "Failed to find specified track",
        name: "TrackNotFound",
        statusCode: 404,
      });
    return json(200, {
      id: 1,
      trackName: it.catalog?.songTitle ?? it.title,
      artistName: it.catalog?.artist,
      albumName: it.catalog?.album ?? "",
      duration: it.duration,
      instrumental: it.lyrics.instrumental === true,
      plainLyrics: it.lyrics.plain ?? it.lyrics.timed?.replace(/^\[[^\]]*\] ?/gm, "") ?? null,
      syncedLyrics: it.lyrics.timed ?? null,
    });
  };

  // SponsorBlock's skipSegments: the categories as a JSON array or repeated
  // `category`, `sponsor` alone by default, and `skip` segments unless
  // `actionTypes` names others.
  const skipSegments = (prefix: string, q: URLSearchParams, res: http.ServerResponse) => {
    const list = (json: string, one: string, fallback: ReadonlyArray<string>) => {
      const raw = q.get(json);
      if (raw !== null) {
        try {
          const v: unknown = JSON.parse(raw);
          if (Array.isArray(v)) return v.map(String);
        } catch {
          return undefined;
        }
        return undefined;
      }
      const each = q.getAll(one);
      return each.length > 0 ? each : fallback;
    };
    const categories = list("categories", "category", ["sponsor"]);
    const actions = list("actionTypes", "actionType", ["skip"]);
    if (!/^[0-9a-f]{4,32}$/.test(prefix) || categories === undefined || actions === undefined) {
      res.writeHead(400).end("Bad Request");
      return;
    }
    if (sponsorMode === "down") {
      res.writeHead(503).end("Service Unavailable");
      return;
    }
    const video = [...byId.keys()].find((id) =>
      createHash("sha256").update(id).digest("hex").startsWith(prefix),
    );
    const duration = (video === undefined ? undefined : byId.get(video)?.duration) ?? 0;
    const found =
      sponsorMode === "none" || video === undefined
        ? []
        : (segments.get(video) ?? [])
            .filter(
              (g) => categories.includes(g.category) && actions.includes(g.actionType ?? "skip"),
            )
            .map((g, i) => ({
              category: g.category,
              actionType: g.actionType ?? "skip",
              segment: g.segment,
              UUID: createHash("sha256").update(`${video}/${i}/${g.category}`).digest("hex"),
              videoDuration: duration,
              locked: 0,
              votes: 3,
              description: "",
            }));
    if (found.length === 0) {
      res.writeHead(404).end("Not Found");
      return;
    }
    const other = { ...found[0], segment: [0, 1], videoDuration: 0 };
    res.writeHead(200, { "content-type": "application/json" }).end(
      JSON.stringify([
        { videoID: "another", segments: [other] },
        { videoID: video, segments: found },
      ]),
    );
  };

  // One page of a list from a position on.  A listing from the top turns a
  // list that changes one place further than the last one did.
  const pageOf = (l: List, from: number) => {
    if (from === 1) listings.set(l.id, (listings.get(l.id) ?? 0) + 1);
    const turn =
      l.changes === true && l.entries.length > 0
        ? ((listings.get(l.id) ?? 1) - 1) % l.entries.length
        : 0;
    const rows = [...l.entries.slice(turn), ...l.entries.slice(0, turn)];
    const size = l.pageSize ?? 2;
    const page = rows.slice(from - 1, from - 1 + size);
    const rowOf = (e: ListEntry, position: number) => {
      const target = e.list === undefined ? undefined : lists.get(e.list);
      const kind = e.item !== undefined ? "item" : (target?.kind ?? "playlist");
      const id = e.item ?? e.list ?? "";
      // An item row shows its item's pictures, as a video site's listing does.
      const shown = e.item === undefined ? undefined : byId.get(e.item)?.thumbnails;
      const pictures = shown?.map((t) => ({
        id: t.id,
        ext: t.ext,
        width: t.width,
        height: t.height,
        url: `/item/${e.item}/thumbnail/${t.id}`,
      }));
      if (e.unavailable !== undefined)
        return {
          position,
          kind,
          id,
          title: e.unavailable === "deleted" ? "[Deleted item]" : "[Private item]",
          unavailable: e.unavailable,
        };
      return {
        position,
        kind,
        id,
        ...(e.title === undefined ? {} : { title: e.title }),
        ...(e.date === undefined ? {} : { date: e.date }),
        ...(e.duration === undefined ? {} : { duration: e.duration }),
        ...(e.views === undefined ? {} : { views: e.views }),
        ...(e.live === undefined ? {} : { live: e.live }),
        ...(e.number === undefined ? {} : { number: e.number }),
        ...(target?.tab === undefined ? {} : { tab: target.tab }),
        ...(pictures === undefined ? {} : { thumbnails: pictures }),
      };
    };
    return {
      id: l.id,
      kind: l.kind,
      title: l.title,
      catalog: l.catalog ?? {},
      newestFirst: l.newestFirst === true,
      ...(l.changes === true ? { changes: true } : {}),
      ...(l.counted === true ? { total: rows.length } : {}),
      ...(l.tab === undefined ? {} : { tab: l.tab }),
      ...(l.item === undefined ? {} : { item: l.item }),
      ...(l.thumbnails === undefined
        ? {}
        : {
            thumbnails: l.thumbnails.map((t) => ({
              id: t.id,
              ext: t.ext,
              width: t.width,
              height: t.height,
              size: t.bytes.length,
              url: `/list/${l.id}/thumbnail/${t.id}`,
            })),
          }),
      entries: page.map((e, i) => rowOf(e, from + i)),
      ...(from - 1 + size < rows.length ? { next: from + size } : {}),
    };
  };

  const site = http.createServer((req, res) => {
    const at = hostOf(req);
    if (silent.has(at)) {
      req.socket.destroy();
      return;
    }
    const limited = limits.get(at);
    const spent = spents.get(at);
    const subtitlesLimited = subtitlesLimits.get(at);
    const range = req.headers.range;
    requests.push(`${req.method} ${req.url}${range === undefined ? "" : ` ${range}`}`);
    heard.push(req.rawHeaders);
    const url = new URL(req.url ?? "/", `http://${HOST}`);
    const account = accountOf(req);
    if (account !== undefined) signedIn.push(`${url.pathname} ${account}`);
    if (url.pathname === "/account") {
      if (account === undefined) res.writeHead(401).end();
      else
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ account }));
      return;
    }
    if (url.pathname === "/media/feed.xml" && folders.feed !== undefined) {
      if (req.method !== "GET" && req.method !== "HEAD") {
        res.writeHead(404).end();
        return;
      }
      const rss = Buffer.from(rssOf(folders.feed, sizeOf));
      send(req, res, url.pathname, inMemory("application/rss+xml; charset=utf-8", rss));
      return;
    }
    const lt = /^\/list\/([^/]+)\/thumbnail\/([^/]+)$/.exec(url.pathname);
    if (lt !== null) {
      const t = lists
        .get(decodeURIComponent(lt[1] ?? ""))
        ?.thumbnails?.find((x) => x.id === decodeURIComponent(lt[2] ?? ""));
      if (t === undefined || (req.method !== "GET" && req.method !== "HEAD")) {
        res.writeHead(404).end();
        return;
      }
      send(req, res, url.pathname, inMemory(t.type, t.bytes));
      return;
    }
    const lm = /^\/list\/([^/]+)$/.exec(url.pathname);
    if (lm !== null || url.pathname === "/results") {
      if (limited !== undefined) {
        tooMany(res, limited);
        return;
      }
      if (spent !== undefined) {
        allowanceSpent(res, spent);
        return;
      }
      const l =
        lm !== null
          ? lists.get(decodeURIComponent(lm[1] ?? ""))
          : [...lists.values()].find((x) => x.words === url.searchParams.get("q"));
      const from = Number(url.searchParams.get("from") ?? "1");
      if (l === undefined || req.method !== "GET") {
        res.writeHead(404).end();
        return;
      }
      if (!Number.isSafeInteger(from) || from < 1) {
        res.writeHead(400).end("Bad Request");
        return;
      }
      if (l.account !== undefined && l.account !== account) {
        refuseSignIn(res);
        return;
      }
      hold(l.laterPagesStall === true && from > 1 ? l.id : undefined, res, () =>
        JSON.stringify(pageOf(l, from)),
      );
      return;
    }
    const update = /^\/update\/([^/]+)$/.exec(url.pathname);
    if (update !== null && req.method === "GET") {
      const name = update[1] ?? "";
      const feed = feeds[name];
      if (feed !== undefined) {
        res.writeHead(200, { "content-type": "text/yaml" }).end(feed);
        return;
      }
      if (name === "releases.atom") {
        res.writeHead(200, { "content-type": "application/atom+xml; charset=utf-8" });
        res.end(releasesAtom);
        return;
      }
      if (releaseFiles.includes(name)) {
        send(req, res, url.pathname, inMemory("application/octet-stream", releaseBytes(name)));
        return;
      }
      res.writeHead(404).end();
      return;
    }
    if (url.pathname === "/feedback" && req.method === "POST") {
      let body = "";
      req.setEncoding("utf8");
      req.on("data", (c: string) => (body += c));
      req.on("end", () => {
        if (req.headers["x-arroxy-upload"] !== "feedback-v1") {
          res.writeHead(400).end();
          return;
        }
        if (intake._tag === "stores" || intake._tag === "full") {
          reports.push(body);
          res.writeHead(201).end();
        } else if (intake._tag === "limits") tooMany(res, intake);
        else res.writeHead(503).end();
      });
      return;
    }
    if (url.pathname === "/feedback/image" && req.method === "POST") {
      const chunks: Array<Buffer> = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        const body = Buffer.concat(chunks);
        const report = String(req.headers["x-arroxy-report"] ?? "");
        const n = Number(req.headers["x-arroxy-image"]);
        if (req.headers["x-arroxy-upload"] !== "feedback-v1") res.writeHead(400).end();
        else if (
          !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(report)
        )
          res.writeHead(400).end();
        else if (!Number.isInteger(n) || n < 1 || n > MAX_IMAGES) res.writeHead(400).end();
        else if (req.headers["content-type"] !== "image/webp") res.writeHead(415).end();
        else if (body.length > MAX_IMAGE_BYTES) res.writeHead(413).end();
        else if (!isWebp(body)) res.writeHead(415).end();
        else if (intake._tag === "full") res.writeHead(507).end();
        else if (intake._tag === "stores") {
          imagesStored.push({ report, image: n, bytes: body.toString("base64") });
          res.writeHead(201).end();
        } else if (intake._tag === "limits") tooMany(res, intake);
        else res.writeHead(503).end();
      });
      return;
    }
    const stat = /^\/(media|tools)\/(.+)$/.exec(url.pathname);
    if (stat !== null) {
      const to = redirected.get(url.pathname);
      if (to !== undefined) {
        res.writeHead(302, { location: to }).end();
        return;
      }
      const page = expired.get(`${url.pathname}${url.search}`);
      if (page !== undefined) {
        if (page)
          res
            .writeHead(200, { "content-type": "text/html; charset=utf-8" })
            .end("<!doctype html><title>This link expired</title>");
        else res.writeHead(403).end("This link expired");
        return;
      }
      const file = under(stat[1] === "media" ? folders.media : folders.tools, stat[2] ?? "");
      if (file === undefined || (req.method !== "GET" && req.method !== "HEAD")) {
        res.writeHead(404).end();
        return;
      }
      send(req, res, url.pathname, onDisk(file));
      return;
    }
    if (botguard(req, res, url.pathname)) return;
    const hashed = /^\/sponsorblock\/skipSegments\/([^/]*)$/.exec(url.pathname)?.[1];
    if (hashed !== undefined && req.method === "GET") {
      skipSegments(hashed, url.searchParams, res);
      return;
    }
    if (url.pathname === "/lrclib/get" && req.method === "GET") {
      lyricsOf(url.searchParams, res);
      return;
    }
    const m =
      /^\/item\/([^/]+)(?:\/(file)(?:\/([^/]+))?|\/subtitle\/([^/]+)\.([a-z0-9]+)|\/thumbnail\/([^/]+))?$/.exec(
        url.pathname,
      );
    const it = m === null || hidden(m[1] ?? "") ? undefined : byId.get(m[1] ?? "");
    if (m !== null && limited !== undefined) {
      tooMany(res, limited);
      return;
    }
    if (m !== null && spent !== undefined) {
      allowanceSpent(res, spent);
      return;
    }
    if (m !== null && m[4] !== undefined && subtitlesLimited !== undefined) {
      tooMany(res, subtitlesLimited);
      return;
    }
    if (m === null || it === undefined || req.method !== "GET") {
      res.writeHead(404).end();
      return;
    }
    if (it.changedPage === true) {
      res.writeHead(200, { "content-type": "application/json" }).end('{"changed":true}');
      return;
    }
    if (it.turnsAway === true && account === undefined) {
      res.writeHead(403, { "content-type": "application/json" }).end('{"error":"bot"}');
      return;
    }
    if (it.recording === "processing") {
      res.writeHead(425, { "content-type": "application/json" }).end('{"error":"processing"}');
      return;
    }
    if (
      it.signIn !== undefined &&
      (account === undefined || (it.signIn !== true && !it.signIn.includes(account)))
    ) {
      if (it.quietWall === true)
        res.writeHead(403, { "content-type": "text/plain" }).end("403 Forbidden");
      else refuseSignIn(res);
      return;
    }
    if (m[2] === undefined && m[4] === undefined && m[6] === undefined) {
      const body = JSON.stringify({
        id: it.id,
        title: it.title,
        catalog: it.catalog ?? {},
        ...(it.description === undefined ? {} : { description: it.description }),
        ...(it.duration === undefined ? {} : { duration: it.duration }),
        ...(it.views === undefined ? {} : { views: it.views }),
        ...(it.chapters === undefined ? {} : { chapters: it.chapters }),
        ...(it.clip === undefined ? {} : { clip: it.clip }),
        ...(it.sections === true ? { sections: true } : {}),
        ...(it.expiresPlay === true ? { expiresPlay: true } : {}),
        ...(it.live === true ? { live: true } : {}),
        formats: it.formats.map((f, i) => ({
          id: f.id,
          ext: f.ext,
          type: f.type,
          size:
            typeof f.listedSize === "number"
              ? f.listedSize
              : (changed.get(formatPath(it.id, f.id, i)) ?? f.bytes).length,
          url: formatPath(it.id, f.id, i),
          ...(f.video === undefined ? {} : { video: f.video }),
          ...(f.audio === undefined ? {} : { audio: f.audio }),
          ...(f.image === undefined ? {} : { image: f.image }),
          ...(f.segmented === undefined ? {} : { segmented: true }),
          ...(typeof f.listedSize === "string" ? { listedSize: f.listedSize } : {}),
          ...(f.premium === undefined ? {} : { premium: true }),
          ...(f.flaw === undefined ? {} : { flaw: f.flaw }),
        })),
        ...(it.vr === undefined ? {} : { vr: true }),
        subtitles: (it.subtitles ?? []).map((t) => ({
          id: t.id,
          language: t.language,
          ...(t.name === undefined ? {} : { name: t.name }),
          automatic: t.automatic === true,
          ...(t.translated === true ? { translated: true } : {}),
          ...(t.spoken === true ? { spoken: true } : {}),
          files: t.files.map((f) => ({
            ext: f.ext,
            size: Buffer.byteLength(f.text),
            url: `/item/${it.id}/subtitle/${t.id}.${f.ext}`,
          })),
        })),
        thumbnails: (it.thumbnails ?? []).map((t) => ({
          id: t.id,
          ext: t.ext,
          width: t.width,
          height: t.height,
          size: t.bytes.length,
          url: `/item/${it.id}/thumbnail/${t.id}`,
        })),
      });
      hold(it.probeStalls === true ? it.id : undefined, res, () => body);
      return;
    }
    const served = ((): { readonly type: string; readonly bytes: Uint8Array } | undefined => {
      if (m[4] !== undefined) {
        const file = it.subtitles?.find((t) => t.id === m[4])?.files.find((f) => f.ext === m[5]);
        return file === undefined
          ? undefined
          : { type: types[`.${file.ext}`] ?? "text/plain", bytes: Buffer.from(file.text) };
      }
      if (m[6] !== undefined) return it.thumbnails?.find((t) => t.id === m[6]);
      const format = m[3] === undefined ? it.formats[0] : it.formats.find((f) => f.id === m[3]);
      if (format === undefined) return undefined;
      const from = url.searchParams.get("from");
      const to = url.searchParams.get("to");
      return it.sections === true && it.duration !== undefined && (from !== null || to !== null)
        ? {
            type: format.type,
            bytes: sectionOf(
              format.bytes,
              it.duration,
              from === null ? undefined : Number(from),
              to === null ? undefined : Number(to),
            ),
          }
        : format;
    })();
    if (served === undefined) {
      res.writeHead(404).end();
      return;
    }
    const stallAt =
      m[2] !== undefined && it.stallAt !== undefined && range === undefined && !stallOf(it.id).used
        ? it.stallAt
        : undefined;
    if (stallAt !== undefined) stallOf(it.id).used = true;
    send(
      req,
      res,
      url.pathname,
      inMemory(served.type, served.bytes),
      stallAt === undefined
        ? undefined
        : { _tag: "stall", at: stallAt, reached: () => stallOf(it.id).resolve() },
    );
  });
  const sitePort = await listen(site);

  // CONNECT for tunnels, which undici's proxy agent uses for every request,
  // and absolute-form requests for plain HTTP proxies.
  const proxy = http.createServer((req, res) => {
    const url = new URL(req.url ?? "", "http://invalid");
    const beside = folders.beside?.[url.hostname];
    const to = beside === undefined ? ownHost(url.hostname) : url.hostname;
    if (to === undefined) {
      denied.push(url.hostname);
      res.writeHead(403).end();
      return;
    }
    if (silent.has(to)) {
      req.socket.destroy();
      return;
    }
    const upstream = http.request(
      {
        host: "127.0.0.1",
        port: beside ?? sitePort,
        path: url.pathname + url.search,
        method: req.method,
        // The host the request named, as the site keeps its hosts apart by it.
        headers: { ...req.headers, host: url.host },
      },
      (up) => {
        res.writeHead(up.statusCode ?? 502, up.headers);
        up.pipe(res);
        // A response the site cut short is cut short here too, once what
        // arrived has gone out.
        up.on("error", () => {});
        up.on("close", () => {
          const socket = res.socket;
          if (!up.complete) res.end(() => socket?.destroy());
        });
      },
    );
    upstream.on("error", () => res.destroy());
    // A client that left takes its request at the site with it.
    res.on("close", () => {
      if (!res.writableFinished) upstream.destroy();
    });
    req.pipe(upstream);
  });
  proxy.on("connect", (req, client: net.Socket, head) => {
    const host = (req.url ?? "").replace(/:\d+$/, "");
    const beside = folders.beside?.[host];
    const to = beside === undefined ? ownHost(host) : host;
    if (to === undefined) {
      // No network has a name under `.invalid`: the core asks a proxy for one to
      // learn whether it lets Arroxy in.
      if (!host.endsWith(".invalid")) denied.push(host);
      client.end("HTTP/1.1 403 Forbidden\r\n\r\n");
      return;
    }
    if (silent.has(to)) {
      client.destroy();
      return;
    }
    tunnels.add(client);
    client.on("close", () => tunnels.delete(client));
    const upstream = net.connect(beside ?? sitePort, "127.0.0.1", () => {
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      upstream.write(head);
      upstream.pipe(client);
      client.pipe(upstream);
    });
    upstream.on("error", () => client.destroy());
    client.on("error", () => upstream.destroy());
    client.on("close", () => upstream.destroy());
  });
  const proxyPort = await listen(proxy);

  const closeAll = (s: http.Server) =>
    new Promise<void>((resolve) => {
      s.closeAllConnections();
      s.close(() => resolve());
    });
  return {
    proxy: `http://127.0.0.1:${proxyPort}`,
    denied,
    requests,
    heard,
    stalled: (id) => stallOf(id).promise,
    held: (id) => holdOf(id).promise,
    release: (id) => {
      const h = holdOf(id);
      h.released = true;
      for (const answer of h.waiting.splice(0)) answer();
    },
    rateLimit: (on, retryAfter, host) => {
      if (!on) limits.delete(own(host));
      else limits.set(own(host), retryAfter === undefined ? {} : { retryAfter });
    },
    allowance: (on, until, host) => {
      if (!on) spents.delete(own(host));
      else spents.set(own(host), until === undefined ? {} : { until });
    },
    rateLimitSubtitles: (on, retryAfter, host) => {
      if (!on) subtitlesLimits.delete(own(host));
      else subtitlesLimits.set(own(host), retryAfter === undefined ? {} : { retryAfter });
    },
    silence: (on, host) => {
      if (on) silent.add(own(host));
      else silent.delete(own(host));
    },
    sponsorBlock: (mode) => {
      sponsorMode = mode;
    },
    lrclib: (mode) => {
      lrclibMode = mode;
    },
    feedback: reports,
    feedbackImages: imagesStored,
    feedbackIntake: (mode, retryAfter) => {
      intake =
        mode === "limits"
          ? retryAfter === undefined
            ? { _tag: "limits" }
            : { _tag: "limits", retryAfter }
          : { _tag: mode };
    },
    segments: (videoId, s) => {
      segments.set(videoId, s);
    },
    misbehave: (p, how) => {
      if (how._tag === "ignore_range") ignoring.add(p);
      else if (how._tag === "redirect") redirected.set(p, how.to);
      else if (how._tag === "expire") expired.set(`${p}${how.query}`, how.page === true);
      else if (how._tag === "change") {
        changed.set(p, how.bytes);
        if (how.date === undefined) dates.delete(p);
        else dates.set(p, how.date);
      } else {
        if (reaches.get(p)?.used === true) reaches.delete(p);
        const reach = reachOf(p);
        const reached = () => {
          reach.used = true;
          reach.resolve();
        };
        shots.set(p, { ...how, reached });
      }
    },
    reached: (p) => reachOf(p).promise,
    behave: (p) => {
      ignoring.delete(p);
      redirected.delete(p);
      for (const link of expired.keys()) if (link.split("?")[0] === p) expired.delete(link);
      changed.delete(p);
      dates.delete(p);
      shots.delete(p);
    },
    unstall: (p) => {
      if (shots.get(p)?._tag === "stall") shots.delete(p);
      const met = stalls.get(p);
      if (met !== undefined) met.released = true;
      met?.release?.();
      stalls.delete(p);
    },
    cut: (p) => {
      stalls.get(p)?.cut?.();
      stalls.delete(p);
    },
    editList: (id, edit) => {
      const l = lists.get(id);
      if (l === undefined) throw new Error(`no list ${id}`);
      if (edit._tag === "insert")
        l.entries.splice(Math.max(0, (edit.at ?? 1) - 1), 0, ...edit.entries);
      else if (edit._tag === "rename") l.title = edit.title;
      else l.entries = l.entries.filter((e) => e.item !== edit.id && e.list !== edit.id);
    },
    signIn: (account, host) => {
      const at = own(host);
      const value = `${account}-${++sessionSeq}`;
      sessions.set(value, { account, host: at });
      return { name: SESSION, value, domain: `.${at}`, path: "/" };
    },
    signOut: (cookie) => void sessions.delete(cookie.value),
    signedIn,
    close: async () => {
      for (const t of tunnels) t.destroy();
      await Promise.all([closeAll(proxy), closeAll(site)]);
    },
  };
};
