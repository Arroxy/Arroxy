// The daemon's playback server: it shows a watched video to the app's player
// from `Playable`s, the engine's byte reads, over HTTP on the daemon's
// loopback server, with no file on disk (ARCHITECTURE.md, Site pages,
// "Playback").  The player is shaka, so the offer is served as a static DASH
// stream written from each format's index; or, for formats the site serves as
// HLS, the site's own playlists rewritten to this server's paths.
//
// What a caller can rely on:
// - `open` gives a playback an unguessable id (128 random bits, hex) and the
//   paths under `/play/<id>/`; `end` and `endSession` stop it, cutting its
//   requests in flight.  The id is never logged or echoed in a body.
// - `handle` answers GET, HEAD and OPTIONS of any `/play/` path and returns
//   true, or returns false for a path that is not under `/play/`, which the
//   caller answers.  Unknown ids and routes answer an empty 404, the same for
//   an id that once existed.
// - `manifest.mpd`: the offer's pictures in one AdaptationSet and its sounds
//   in one per language, each format a Representation of `media/<n>` by its
//   position in the playables.  An offer with a muxed file (a `whole` index)
//   or with no format that has entries has no manifest (404): its caller
//   plays `media/<n>` as a progressive file in a `<video>` element.
// - `media/<n>`: the playable's file byte for byte, with `Range` (`a-b`,
//   `a-`, `-n`) answered 206, an unsatisfiable one 416 and a malformed one,
//   as RFC 9110 allows, ignored.  The bytes are read from the engine in
//   pieces of at most 4 MiB, to the client's pace; the read is interrupted
//   when the client closes.
// - An HLS playback (`PlaySource.kind` "hls", whose playables are all lists)
//   has no `manifest.mpd` and no `media/<n>`, and a DASH playback none of the
//   following three (404).  `manifest.m3u8`: a master playlist of one variant
//   per playable with a picture, `list/<n>.m3u8` by its position, and a
//   playable of sound alone as the audio rendition each of them names.
//   `list/<n>.m3u8`: the playable's playlist as the site serves it at that
//   moment, every URI replaced by `../seg/<token>`.  A token names a position, never a URI: a
//   list's segment by its media sequence number, and the key or init section
//   in force from that segment on by it too, so a position keeps its token as
//   a live window moves or the site's URLs renew, and a key that rotates is a
//   token of its own.  Tokens are 128 random bits.  A list remembers the
//   URIs of its last two reads, so a player may still ask a segment that just
//   left the window; a position in neither read has no token (404), so what
//   a playback holds is bounded by two reads of each list, however long the
//   item.  Only those URIs are ever fetched.  Tags whose URIs the core does
//   not rewrite (`#EXT-X-PART`, `#EXT-X-PRELOAD-HINT`,
//   `#EXT-X-RENDITION-REPORT`, `#EXT-X-SESSION-KEY` and a `#EXT-X-DATERANGE`
//   with an `X-ASSET-URI` or `X-ASSET-LIST`) are dropped, so a low-latency
//   playlist plays by whole segments.  A playlist that does not start
//   `#EXTM3U` answers 502.  `seg/<token>`: the bytes of that URI as the
//   engine fetches them, to the client's pace, typed as the first bytes of
//   its list's segments show (MPEG-TS, or packed AAC after an ID3 tag), else
//   by the URI's extension; a HEAD reads the first chunk of a segment only
//   while no segment of its list has been read; `Range: bytes=a-b` is answered 206 `bytes a-b/*`, any other
//   Range form ignored (200), and an unknown token is 404.  After a refresh,
//   the first request on a token reads its list again (once, however many
//   ask) and finds its position in that playlist, so tokens a player holds go
//   on working; a position that is no longer there is 404.
// - `captions/<id>.vtt`: the caption's text, by its id in the source.
// - A read that fails with the `reprobe` class before its response's first
//   byte makes the playback take `source.refresh`, whose playables replace the
//   old ones (the same formats and sizes, or the refresh fails), and retries
//   that read once; the refresh is shared by requests that fail together.  A
//   refresh that fails, or a second failure, answers 502 and ends the
//   playback.  A failure after the first byte cuts the connection.
// - A request whose Host `allowedHost` refuses (DNS rebinding) is answered
//   421.  A request with an Origin other than `origin` is answered 403 and
//   one with `origin` gets CORS headers, its preflight a 204; a request with
//   no Origin, as a media element's own, is served.
// - A playback answers at most `MAX_INFLIGHT` requests at once, the next 429
//   (a player needs a few; more would be reads the site's own limits never
//   see), and a response that moves no byte for `stall` ms (a client that
//   stopped reading, a read that never answers) is cut.
// - Every answer has `Cache-Control: no-store`.

import { randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Playable, PlayableFile, PlayableList } from "@arroxy/engine/downloader";
import type { DownloaderError } from "@arroxy/engine/values";
import { Effect, Option, Result, Stream } from "effect";

export interface Caption {
  // Distinct within a source (a language's manual and automatic tracks
  // differ), and the caption's name in its path.
  readonly id: string;
  readonly language: string;
  readonly label: string;
  readonly vtt: Effect.Effect<string, DownloaderError>;
}

export interface PlaySource {
  // How the playables are served: "dash", a manifest written from the files'
  // indexes, or "hls", the site's playlists rewritten (all playables lists).
  readonly kind: "dash" | "hls";
  // The current offer's formats: one picture ladder and one sound.  Ready
  // when the engine has read their indexes, which the first request that
  // needs them waits for; failing ends the playback.
  readonly ready: Effect.Effect<ReadonlyArray<Playable>, DownloaderError>;
  readonly duration: number; // seconds
  readonly captions: ReadonlyArray<Caption>;
  // Probes again after a read failed with the `reprobe` class, and gives the
  // new playables of the same formats; failing ends the playback.
  readonly refresh: Effect.Effect<ReadonlyArray<Playable>, DownloaderError>;
  // Run once when the playback ends, by `end` or by its own failure, for
  // whatever the source holds open.
  readonly closed: Effect.Effect<void>;
}

export interface Playback {
  // Starts serving `source` to `session`.
  readonly open: (
    session: string,
    source: PlaySource,
  ) => {
    readonly id: string;
    readonly paths: {
      readonly manifest: string;
      readonly captions: ReadonlyArray<{
        readonly language: string;
        readonly label: string;
        readonly path: string;
      }>;
    };
  };
  readonly end: (id: string) => void;
  readonly endSession: (session: string) => void; // every playback of that session
  readonly handle: (req: IncomingMessage, res: ServerResponse) => boolean;
}

const PIECE = 4 * 1024 * 1024;
export const MAX_INFLIGHT = 12;
const STALL_MS = 60_000;

type Headers = Record<string, string>;
type Span = readonly [first: number, last: number];

interface Live {
  readonly session: string;
  readonly source: PlaySource;
  playables: ReadonlyArray<Playable> | undefined;
  loading: Promise<ReadonlyArray<Playable> | undefined> | undefined;
  generation: number; // counts refreshes, so a failed read knows another request already renewed
  refreshing: Promise<boolean> | undefined;
  readonly inflight: Set<ServerResponse>;
  // HLS: each list's remembered URIs, the token of each position, and the
  // list reads in flight.
  readonly lists: Map<number, ListState>;
  readonly tokens: Map<string, { readonly n: number; readonly slot: string }>;
  readonly reading: Map<number, Promise<boolean>>;
}

// What a list gave in its last two reads, by slot (`seg:<sequence>`,
// `map:<sequence>`, `key:<sequence>`), and the refresh generation that was
// current before the latest read started, which says whether the URIs are
// from before the source was refreshed.
interface ListState {
  gen: number;
  current: ReadonlyMap<string, string>;
  previous: ReadonlyMap<string, string>;
  readonly tokens: Map<string, string>; // slot -> token
  // What its segments are, as a segment's bytes showed (`sniffed`, then
  // `bytes`), else as the latest one read had for its extension, which only
  // says that a segment was read: a HEAD reads none while there is one.
  type?: string;
  bytes?: true;
}

const MPEGURL = "application/vnd.apple.mpegurl";

const escapeXml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// DASH's FrameRateType is an integer or a fraction, never a decimal.
const frameRate = (fps: number): string => {
  if (Number.isInteger(fps)) return String(fps);
  const ntsc = Math.round((fps * 1001) / 1000);
  return Math.abs((ntsc * 1000) / 1001 - fps) < 0.01
    ? `${ntsc * 1000}/1001`
    : `${Math.round(fps * 1000)}/1000`;
};

interface Placed {
  readonly p: PlayableFile;
  readonly n: number;
  readonly index: Extract<PlayableFile["index"], { _tag: "pieces" }>;
}

const representation = ({ p, n, index }: Placed): string => {
  const ms = (s: number) => Math.round(s * 1000);
  const attrs = [
    `id="${escapeXml(p.format)}"`,
    `mimeType="${escapeXml(p.mime)}"`,
    `codecs="${escapeXml(p.codecs)}"`,
    `bandwidth="${Math.round(p.bandwidth)}"`,
    ...(p.width === undefined ? [] : [`width="${p.width}"`]),
    ...(p.height === undefined ? [] : [`height="${p.height}"`]),
    ...(p.fps === undefined ? [] : [`frameRate="${frameRate(p.fps)}"`]),
  ];
  return [
    `      <Representation ${attrs.join(" ")}>`,
    `        <BaseURL>media/${n}</BaseURL>`,
    `        <SegmentList timescale="1000">`,
    ...(index.init > 0 ? [`          <Initialization range="0-${index.init - 1}"/>`] : []),
    `          <SegmentTimeline>`,
    ...index.entries.map((e) => {
      const t = ms(e.time);
      return `            <S t="${t}" d="${ms(e.time + e.duration) - t}"/>`;
    }),
    `          </SegmentTimeline>`,
    ...index.entries.map(
      (e) => `          <SegmentURL mediaRange="${e.start}-${e.start + e.size - 1}"/>`,
    ),
    `        </SegmentList>`,
    `      </Representation>`,
  ].join("\n");
};

// undefined: the offer can't be shown as a stream.
const manifestOf = (playables: ReadonlyArray<Playable>, duration: number): string | undefined => {
  const placed = playables.flatMap((p, n): ReadonlyArray<Placed> => {
    if (p._tag !== "file") return [];
    const index = p.index;
    return index._tag === "pieces" && index.entries.length > 0 ? [{ p, n, index }] : [];
  });
  if (placed.length === 0 || placed.length !== playables.length) return undefined;
  // One set per container: a player can't switch between them as it does
  // among one container's sizes.
  const pictures = new Map<string, Array<Placed>>();
  for (const x of placed.filter(({ p }) => p.mime.startsWith("video/"))) {
    const group = pictures.get(x.p.mime) ?? [];
    group.push(x);
    pictures.set(x.p.mime, group);
  }
  const sounds = new Map<string | undefined, Array<Placed>>();
  for (const x of placed.filter(({ p }) => p.mime.startsWith("audio/"))) {
    const group = sounds.get(x.p.language) ?? [];
    group.push(x);
    sounds.set(x.p.language, group);
  }
  const sets: Array<string> = [];
  const set = (kind: "video" | "audio", lang: string | undefined, members: Array<Placed>) =>
    sets.push(
      [
        `    <AdaptationSet id="${sets.length}" contentType="${kind}"${
          lang === undefined ? "" : ` lang="${escapeXml(lang)}"`
        } segmentAlignment="true">`,
        ...members.map(representation),
        `    </AdaptationSet>`,
      ].join("\n"),
    );
  for (const members of pictures.values()) set("video", undefined, members);
  for (const [lang, members] of sounds) set("audio", lang, members);
  if (sets.length === 0) return undefined;
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" profiles="urn:mpeg:dash:profile:isoff-on-demand:2011" minBufferTime="PT2S" mediaPresentationDuration="PT${duration.toFixed(3)}S">`,
    `  <Period id="0">`,
    ...sets,
    `  </Period>`,
    `</MPD>`,
    ``,
  ].join("\n");
};

// The master playlist of an HLS playback's lists: each list with a picture
// a variant, and a list of sound alone the audio rendition every variant
// plays beside its picture, its bandwidth and codecs counted in each.
const masterOf = (playables: ReadonlyArray<Playable>): string | undefined => {
  if (playables.length === 0 || !playables.every((p) => p._tag === "list")) return undefined;
  const sound = playables.findIndex((p) => !p.parts.includes("picture"));
  const heard = sound < 0 ? undefined : playables[sound]!;
  const media =
    heard === undefined
      ? []
      : [
          `#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="sound",NAME="${heard.language ?? "sound"}",${
            heard.language === undefined ? "" : `LANGUAGE="${heard.language}",`
          }DEFAULT=YES,AUTOSELECT=YES,URI="list/${sound}.m3u8"`,
        ];
  return [
    "#EXTM3U",
    "#EXT-X-INDEPENDENT-SEGMENTS",
    ...media,
    ...playables.flatMap((p, n) => {
      if (n === sound) return [];
      const codecs = [p.codecs, heard?.codecs ?? ""].filter((c) => c !== "").join(",");
      return [
        `#EXT-X-STREAM-INF:BANDWIDTH=${Math.round(p.bandwidth + (heard?.bandwidth ?? 0))}${
          codecs === "" ? "" : `,CODECS="${codecs}"`
        }${
          p.width !== undefined && p.height !== undefined
            ? `,RESOLUTION=${p.width}x${p.height}`
            : ""
        }${p.fps === undefined ? "" : `,FRAME-RATE=${p.fps.toFixed(3)}`}${
          heard === undefined ? "" : `,AUDIO="sound"`
        }`,
        `list/${n}.m3u8`,
      ];
    }),
    "",
  ].join("\n");
};

// A media playlist's URIs, in order, each with its slot: `seg:<media sequence
// number>`, and `map:<n>:<k>` or `key:<n>:<k>` for the k-th init
// section or key before the segment of sequence number n; `change` gives what
// replaces each.  Tags whose URIs the core does not rewrite are dropped; any
// other line stays as it is.
const DROPPED = /^#EXT-X-(?:PART|PRELOAD-HINT|RENDITION-REPORT|SESSION-KEY):/;
const walkPlaylist = (text: string, change: (uri: string, slot: string) => string): string => {
  const sequence = Number(/^#EXT-X-MEDIA-SEQUENCE:(\d+)/m.exec(text)?.[1] ?? 0);
  let segments = 0;
  const seen = new Map<string, number>();
  return text
    .split(/\r?\n/)
    .flatMap((line) => {
      if (line.trim() === "") return [line];
      if (!line.startsWith("#")) return [change(line.trim(), `seg:${sequence + segments++}`)];
      if (
        DROPPED.test(line) ||
        (line.startsWith("#EXT-X-DATERANGE:") && /X-ASSET-(?:URI|LIST)=/.test(line))
      )
        return [];
      const kind = /^#EXT-X-(MAP|KEY):/.exec(line)?.[1];
      if (kind === undefined) return [line];
      return [
        line.replace(/URI="([^"]*)"/, (_, uri: string) => {
          // Each of several before one segment has a slot of its own.
          const at = `${kind.toLowerCase()}:${sequence + segments}`;
          const k = seen.get(at) ?? 0;
          seen.set(at, k + 1);
          return `URI="${change(uri, `${at}:${k}`)}"`;
        }),
      ];
    })
    .join("\n");
};

// What a segment's first bytes say it is: an MPEG-TS packet, or ADTS AAC
// after any ID3 tag (HLS's packed audio, which YouTube names `.ts` too);
// else nothing, and its URI's extension says.
const sniffed = (b: Uint8Array): string | undefined => {
  if (b[0] === 0x47) return "video/mp2t";
  const id3 = b.length >= 10 && b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33;
  const at = id3
    ? 10 +
      (((b[6]! & 0x7f) << 21) | ((b[7]! & 0x7f) << 14) | ((b[8]! & 0x7f) << 7) | (b[9]! & 0x7f))
    : 0;
  if (b.length > at + 1 && b[at] === 0xff && (b[at + 1]! & 0xf6) === 0xf0) return "audio/aac";
  return undefined;
};

const segmentType = (uri: string): string => {
  let path = "";
  try {
    path = new URL(uri).pathname.toLowerCase();
  } catch {
    // an unparsable URI has no extension
  }
  if (path.endsWith(".ts")) return "video/mp2t";
  if (path.endsWith(".m4s") || path.endsWith(".mp4")) return "video/mp4";
  if (path.endsWith(".aac")) return "audio/aac";
  return "application/octet-stream";
};

// undefined: no usable Range header, so the whole file.
const byteRange = (
  header: string | undefined,
  size: number,
): Span | "unsatisfiable" | undefined => {
  const m = header === undefined ? null : /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (m === null || (m[1] === "" && m[2] === "")) return undefined;
  if (m[1] === "") {
    const n = Number(m[2]);
    return n === 0 || size === 0 ? "unsatisfiable" : [Math.max(0, size - n), size - 1];
  }
  const first = Number(m[1]);
  if (m[2] !== "" && Number(m[2]) < first) return undefined;
  if (first >= size) return "unsatisfiable";
  return [first, m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1)];
};

const isReprobe = (e: DownloaderError) => e._tag === "engine_error" && e.class._tag === "reprobe";

// Succeeds with the effect's outcome, or with undefined when it was
// interrupted or died.
const settle = async <A>(
  e: Effect.Effect<A, DownloaderError>,
  signal?: AbortSignal,
): Promise<Result.Result<A, DownloaderError> | undefined> => {
  try {
    return await Effect.runPromise(Effect.result(e), { signal });
  } catch {
    return undefined;
  }
};

const drained = (res: ServerResponse) =>
  Effect.callback<void>((resume) => {
    const off = () => {
      res.off("drain", done);
      res.off("close", done);
    };
    const done = () => {
      off();
      resume(Effect.void);
    };
    res.once("drain", done);
    res.once("close", done);
    return Effect.sync(off);
  });

const reply = (res: ServerResponse, status: number, headers: Headers, body?: string) => {
  const bytes = body === undefined ? undefined : Buffer.from(body);
  res.writeHead(status, {
    ...headers,
    ...(status === 204 ? {} : { "Content-Length": String(bytes?.length ?? 0) }),
  });
  res.end(bytes);
};

export const makePlayback = (a: {
  readonly allowedHost: (host: string | undefined) => boolean;
  readonly origin: string;
  readonly stall?: number; // ms; the default is 60 s
}): Playback => {
  const live = new Map<string, Live>();

  const end = (id: string) => {
    const s = live.get(id);
    if (s === undefined) return;
    live.delete(id);
    for (const res of s.inflight) res.destroy();
    s.inflight.clear();
    void Effect.runPromise(s.source.closed).catch(() => {});
  };

  // A source that never had its playables: 502, and the playback is over.
  const failed = (s: Live, id: string, res: ServerResponse, headers: Headers) => {
    s.inflight.delete(res);
    reply(res, 502, headers);
    end(id);
  };

  // The playables, once the source has them; undefined when it couldn't,
  // which the caller answers and ends the playback for (`failed`).
  const loaded = (s: Live): Promise<ReadonlyArray<Playable> | undefined> => {
    if (s.playables !== undefined) return Promise.resolve(s.playables);
    s.loading ??= (async () => {
      const r = await settle(s.source.ready);
      if (r !== undefined && Result.isSuccess(r)) {
        s.playables = r.success;
        return r.success;
      }
      return undefined;
    })();
    return s.loading;
  };

  // True when `s` has playables newer than the failed read's generation.
  const renewed = (s: Live, id: string, generation: number): Promise<boolean> => {
    if (s.generation !== generation) return Promise.resolve(true);
    s.refreshing ??= (async () => {
      const r = await settle(s.source.refresh);
      const same =
        r !== undefined &&
        Result.isSuccess(r) &&
        s.playables !== undefined &&
        r.success.length === s.playables.length &&
        r.success.every((p, i) => {
          const old = s.playables![i]!;
          return (
            p._tag === old._tag &&
            p.format === old.format &&
            (p._tag === "file" ? p.size === (old as PlayableFile).size : true)
          );
        });
      if (same && live.get(id) === s) {
        s.playables = r.success;
        s.generation++;
      }
      s.refreshing = undefined;
      return same && live.get(id) === s;
    })();
    return s.refreshing;
  };

  const media = async (
    s: Live,
    id: string,
    n: number,
    req: IncomingMessage,
    res: ServerResponse,
    headers: Headers,
    signal: AbortSignal,
  ) => {
    const playables = await loaded(s);
    if (signal.aborted) return;
    if (playables === undefined) return failed(s, id, res, headers);
    const first = playables[n];
    if (first?._tag !== "file") return reply(res, 404, headers);
    const size = first.size;
    const range = byteRange(req.headers.range, size);
    if (range === "unsatisfiable") {
      return reply(res, 416, { ...headers, "Content-Range": `bytes */${size}` });
    }
    const [from, to] = range ?? [0, size - 1];
    const length = to - from + 1;
    const status = range === undefined ? 200 : 206;
    const head: Headers = {
      ...headers,
      "Content-Type": first.mime,
      "Accept-Ranges": "bytes",
      "Content-Length": String(length),
      ...(range === undefined ? {} : { "Content-Range": `bytes ${from}-${to}/${size}` }),
    };
    if (req.method === "HEAD" || length === 0) {
      res.writeHead(status, head);
      res.end();
      return;
    }

    let started = false;
    let sent = 0;
    let retried = false;
    const emit = (chunk: Uint8Array) =>
      Effect.suspend(() => {
        const part = chunk.length > length - sent ? chunk.subarray(0, length - sent) : chunk;
        if (part.length === 0) return Effect.void;
        if (!started) {
          res.writeHead(status, head);
          started = true;
        }
        sent += part.length;
        return res.write(part) ? Effect.void : drained(res);
      });
    while (sent < length) {
      const at = from + sent;
      const last = Math.min(to, at + PIECE - 1);
      const generation = s.generation;
      const r = await settle(
        Stream.runForEach((s.playables![n] as PlayableFile).read({ from: at, to: last }), emit),
        signal,
      );
      if (signal.aborted) return;
      if (r !== undefined && Result.isSuccess(r) && from + sent === last + 1) continue;
      if (started) {
        // What was sent reaches the client before the connection is cut,
        // so it sees a response that ended short, not none.
        await new Promise<void>((done) => res.write("", () => done()));
        return res.destroy();
      }
      if (r !== undefined && Result.isFailure(r) && isReprobe(r.failure) && !retried) {
        retried = true;
        if (await renewed(s, id, generation)) continue;
      }
      s.inflight.delete(res);
      reply(res, 502, headers);
      if (retried) end(id);
      return;
    }
    res.end();
  };

  // Takes a playlist read that started in refresh generation `gen`: its URIs
  // become the list's latest read (the one before it the previous, none if
  // the source was refreshed since), each position keeps or is given its
  // token, and the playlist comes back with tokens in place of URIs.
  const ingest = (s: Live, n: number, gen: number, text: string): string => {
    const state = s.lists.get(n) ?? {
      gen,
      current: new Map(),
      previous: new Map(),
      tokens: new Map(),
    };
    s.lists.set(n, state);
    const now = new Map<string, string>();
    const out = walkPlaylist(text, (uri, slot) => {
      now.set(slot, uri);
      let token = state.tokens.get(slot);
      if (token === undefined) {
        token = randomBytes(16).toString("hex");
        state.tokens.set(slot, token);
        s.tokens.set(token, { n, slot });
      }
      return `../seg/${token}`;
    });
    state.previous = state.gen === gen ? state.current : new Map();
    state.current = now;
    state.gen = gen;
    for (const [slot, token] of state.tokens) {
      if (now.has(slot) || state.previous.has(slot)) continue;
      state.tokens.delete(slot);
      s.tokens.delete(token);
    }
    return out;
  };

  // Reads list `n` again, for a token asked after a refresh; requests that
  // ask together share the read.
  const reread = (s: Live, n: number): Promise<boolean> => {
    let pending = s.reading.get(n);
    if (pending === undefined) {
      pending = (async () => {
        for (;;) {
          const p = s.playables?.[n];
          if (p?._tag !== "list") return false;
          const gen = s.generation;
          const r = await settle(p.playlist);
          if (r === undefined || Result.isFailure(r) || !r.success.startsWith("#EXTM3U"))
            return false;
          // A read that began before a refresh is never taken: its URIs are
          // the old source's.
          if (gen !== s.generation) continue;
          ingest(s, n, gen, r.success);
          return true;
        }
      })().finally(() => s.reading.delete(n));
      s.reading.set(n, pending);
    }
    return pending;
  };

  // The URI at a token's position, or why there is none.
  const resolve = async (
    s: Live,
    token: string,
  ): Promise<{ readonly uri: string; readonly n: number } | "gone" | "failed"> => {
    const at = s.tokens.get(token);
    if (at === undefined) return "gone";
    if (s.lists.get(at.n)?.gen !== s.generation && !(await reread(s, at.n))) return "failed";
    const state = s.lists.get(at.n);
    const uri = state?.current.get(at.slot) ?? state?.previous.get(at.slot);
    return uri === undefined ? "gone" : { uri, n: at.n };
  };

  const listOf = async (
    s: Live,
    id: string,
    n: number,
    res: ServerResponse,
    headers: Headers,
    signal: AbortSignal,
  ) => {
    const playables = await loaded(s);
    if (signal.aborted) return;
    if (playables === undefined) return failed(s, id, res, headers);
    if (playables[n]?._tag !== "list") return reply(res, 404, headers);
    let retried = false;
    for (;;) {
      const generation = s.generation;
      const r = await settle((s.playables![n] as PlayableList).playlist, signal);
      if (signal.aborted) return;
      if (r !== undefined && Result.isSuccess(r)) {
        if (!r.success.startsWith("#EXTM3U")) {
          s.inflight.delete(res);
          return reply(res, 502, headers);
        }
        if (generation !== s.generation) continue;
        const text = ingest(s, n, generation, r.success);
        return reply(res, 200, { ...headers, "Content-Type": MPEGURL }, text);
      }
      if (r !== undefined && Result.isFailure(r) && isReprobe(r.failure) && !retried) {
        retried = true;
        if (await renewed(s, id, generation)) continue;
      }
      s.inflight.delete(res);
      reply(res, 502, headers);
      if (retried) end(id);
      return;
    }
  };

  const segment = async (
    s: Live,
    id: string,
    token: string,
    req: IncomingMessage,
    res: ServerResponse,
    headers: Headers,
    signal: AbortSignal,
  ) => {
    const playables = await loaded(s);
    if (signal.aborted) return;
    if (playables === undefined) return failed(s, id, res, headers);
    const found = await resolve(s, token);
    if (signal.aborted) return;
    if (found === "gone" || found === "failed") {
      s.inflight.delete(res);
      return reply(res, found === "gone" ? 404 : 502, headers);
    }
    const m = /^bytes=(\d+)-(\d+)$/.exec((req.headers.range ?? "").trim());
    const range =
      m === null || Number(m[2]) < Number(m[1])
        ? undefined
        : { from: Number(m[1]), to: Number(m[2]) };
    const status = range === undefined ? 200 : 206;
    // A segment read from its start is typed by its bytes, which then type
    // its whole list, a segment whose bytes tell nothing included; a list no
    // bytes have typed goes by each URI's extension.  A HEAD reads for a
    // type only while its list has had no segment read.
    const listed = s.lists.get(found.n);
    const head = (first?: Uint8Array): Headers => {
      const read = first !== undefined && (range?.from ?? 0) === 0;
      const seen = read ? sniffed(first) : undefined;
      if (listed !== undefined && seen !== undefined) {
        listed.type = seen;
        listed.bytes = true;
      } else if (listed !== undefined && read && listed.bytes !== true)
        listed.type = segmentType(found.uri);
      return {
        ...headers,
        "Content-Type":
          seen ?? (listed?.bytes === true ? listed.type : undefined) ?? segmentType(found.uri),
        ...(range === undefined ? {} : { "Content-Range": `bytes ${range.from}-${range.to}/*` }),
      };
    };
    if (req.method === "HEAD") {
      const p = s.playables![found.n];
      // Once per list: the segment's first chunk, the rest of it cut off.
      // Unranged, since YouTube answers a live segment's Range with the
      // whole segment.
      const first =
        listed?.type !== undefined || p?._tag !== "list" || (range?.from ?? 0) > 0
          ? undefined
          : await settle(Stream.runHead(p.fetch({ uri: found.uri })), signal);
      if (signal.aborted) return;
      res.writeHead(
        status,
        head(
          first !== undefined && Result.isSuccess(first)
            ? Option.getOrUndefined(first.success)
            : undefined,
        ),
      );
      res.end();
      return;
    }
    let started = false;
    const begin = (first?: Uint8Array) => {
      if (!started) res.writeHead(status, head(first));
      started = true;
    };
    const emit = (chunk: Uint8Array) =>
      Effect.suspend(() => {
        if (chunk.length === 0) return Effect.void;
        begin(chunk);
        return res.write(chunk) ? Effect.void : drained(res);
      });
    let retried = false;
    let uri = found.uri;
    for (;;) {
      const generation = s.generation;
      const p = s.playables![found.n];
      if (p?._tag !== "list") return reply(res, 404, headers);
      const r = await settle(Stream.runForEach(p.fetch({ uri, ...range }), emit), signal);
      if (signal.aborted) return;
      if (r !== undefined && Result.isSuccess(r)) {
        begin();
        res.end();
        return;
      }
      if (started) {
        await new Promise<void>((done) => res.write("", () => done()));
        return res.destroy();
      }
      if (r !== undefined && Result.isFailure(r) && isReprobe(r.failure) && !retried) {
        retried = true;
        if (await renewed(s, id, generation)) {
          const again = await resolve(s, token);
          if (signal.aborted) return;
          if (again !== "gone" && again !== "failed") {
            uri = again.uri;
            continue;
          }
          s.inflight.delete(res);
          return reply(res, again === "gone" ? 404 : 502, headers);
        }
      }
      s.inflight.delete(res);
      reply(res, 502, headers);
      if (retried) end(id);
      return;
    }
  };

  const answer = async (req: IncomingMessage, res: ServerResponse, path: string) => {
    const ac = new AbortController();
    res.on("error", () => {});
    res.once("close", () => ac.abort());
    let headers: Headers = { "Cache-Control": "no-store" };
    if (!a.allowedHost(req.headers.host)) return reply(res, 421, headers);
    const origin = req.headers.origin;
    if (origin !== undefined) {
      if (origin !== a.origin) return reply(res, 403, headers);
      headers = {
        ...headers,
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Expose-Headers": "Content-Range, Accept-Ranges, Content-Length",
        Vary: "Origin",
      };
    }
    if (req.method === "OPTIONS") {
      return reply(res, 204, {
        ...headers,
        "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
        "Access-Control-Allow-Headers": "Range",
      });
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      return reply(res, 405, { ...headers, Allow: "GET, HEAD, OPTIONS" });
    }
    const m = /^\/play\/([^/]+)\/(.*)$/.exec(path);
    const id = m?.[1];
    const s = id === undefined ? undefined : live.get(id);
    if (id === undefined || s === undefined) return reply(res, 404, headers);
    if (s.inflight.size >= MAX_INFLIGHT) return reply(res, 429, headers);
    s.inflight.add(res);
    res.once("close", () => s.inflight.delete(res));
    res.setTimeout(a.stall ?? STALL_MS, () => res.destroy());
    const rest = m![2]!;

    const hls = s.source.kind === "hls";
    if (rest === "manifest.m3u8" && hls) {
      const playables = await loaded(s);
      if (ac.signal.aborted) return;
      if (playables === undefined) return failed(s, id, res, headers);
      const master = masterOf(playables);
      if (master === undefined) return reply(res, 404, headers);
      return reply(res, 200, { ...headers, "Content-Type": MPEGURL }, master);
    }
    const listed = /^list\/(0|[1-9]\d*)\.m3u8$/.exec(rest);
    if (listed !== null && hls) return listOf(s, id, Number(listed[1]), res, headers, ac.signal);
    const seg = /^seg\/([0-9a-f]{32})$/.exec(rest);
    if (seg !== null && hls) return segment(s, id, seg[1]!, req, res, headers, ac.signal);
    if (hls) {
      if (!rest.startsWith("captions/")) return reply(res, 404, headers);
    } else if (rest === "manifest.mpd") {
      const playables = await loaded(s);
      if (ac.signal.aborted) return;
      if (playables === undefined) return failed(s, id, res, headers);
      const duration =
        s.source.duration > 0
          ? s.source.duration
          : Math.max(0, ...playables.map((p) => p.duration));
      const mpd = manifestOf(playables, duration);
      if (mpd === undefined) return reply(res, 404, headers);
      return reply(res, 200, { ...headers, "Content-Type": "application/dash+xml" }, mpd);
    }
    const medium = /^media\/(0|[1-9]\d*)$/.exec(rest);
    if (medium !== null) return media(s, id, Number(medium[1]), req, res, headers, ac.signal);
    const caption = /^captions\/([^/]+)\.vtt$/.exec(rest);
    if (caption !== null) {
      let captionId: string;
      try {
        captionId = decodeURIComponent(caption[1]!);
      } catch {
        return reply(res, 404, headers);
      }
      const c = s.source.captions.find((c) => c.id === captionId);
      if (c === undefined) return reply(res, 404, headers);
      const r = await settle(c.vtt, ac.signal);
      if (ac.signal.aborted) return;
      if (r === undefined || Result.isFailure(r)) return reply(res, 502, headers);
      return reply(res, 200, { ...headers, "Content-Type": "text/vtt; charset=utf-8" }, r.success);
    }
    return reply(res, 404, headers);
  };

  return {
    open: (session, source) => {
      const id = randomBytes(16).toString("hex");
      live.set(id, {
        session,
        source,
        playables: undefined,
        loading: undefined,
        generation: 0,
        refreshing: undefined,
        inflight: new Set(),
        lists: new Map(),
        tokens: new Map(),
        reading: new Map(),
      });
      const base = `/play/${id}`;
      return {
        id,
        paths: {
          manifest: `${base}/manifest.${source.kind === "hls" ? "m3u8" : "mpd"}`,
          captions: source.captions.map((c) => ({
            language: c.language,
            label: c.label,
            path: `${base}/captions/${encodeURIComponent(c.id)}.vtt`,
          })),
        },
      };
    },
    end,
    endSession: (session) => {
      for (const [id, s] of live) if (s.session === session) end(id);
    },
    handle: (req, res) => {
      const raw = req.url ?? "";
      const q = raw.indexOf("?");
      const path = q < 0 ? raw : raw.slice(0, q);
      if (!path.startsWith("/play/")) return false;
      answer(req, res, path).catch(() => res.destroy());
      return true;
    },
  };
};
