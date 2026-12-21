// What the adapter gives a player of a format: its index as the file's own
// bytes say it, and its bytes as the site serves them.  The files are
// hand-made to the MP4 and Matroska specifications (as pieces.test.ts's), and
// the site is a fake client that answers a range as a real one does; no real
// tool or site runs.

import { NodeFileSystem } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Cause, Effect, Layer, Stream } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import type { Playable, PlayableList } from "@arroxy/engine/downloader";
import { type Json, type Run, Spawner } from "@arroxy/engine/values";
import { ytdlp } from "../src/ytdlp.ts";

const bytes = (...parts: ReadonlyArray<ReadonlyArray<number>>) =>
  Uint8Array.from(parts.flatMap((p) => [...p]));
const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const u16 = (n: number) => [(n >>> 8) & 255, n & 255];
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
const box = (type: string, body: ReadonlyArray<number>) => [
  ...u32(8 + body.length),
  ...ascii(type),
  ...body,
];

// A fragmented MP4's start: `ftyp` (16 bytes), a `moov` of `8 + moov` bytes
// and a `sidx` of timescale 1000 naming `sizes`, each fragment 5 s long.
const mp4Head = (sizes: ReadonlyArray<number>, moov = 32) =>
  bytes(
    box("ftyp", ascii("isomxxxx")),
    box(
      "moov",
      Array.from({ length: moov }, () => 7),
    ),
    box("sidx", [
      0,
      0,
      0,
      0,
      ...u32(1),
      ...u32(1000),
      ...u32(0),
      ...u32(0),
      ...u16(0),
      ...u16(sizes.length),
      ...sizes.flatMap((n) => [...u32(n), ...u32(5000), ...u32(0)]),
    ]),
  );

const idBytes = (id: number) => {
  const out: Array<number> = [];
  for (let n = id; n > 0; n = Math.floor(n / 256)) out.unshift(n % 256);
  return out;
};
const size4 = (n: number) => [
  0x10 | ((n >>> 24) & 0x0f),
  (n >>> 16) & 255,
  (n >>> 8) & 255,
  n & 255,
];
const el = (id: number, body: ReadonlyArray<number>) => [
  ...idBytes(id),
  ...size4(body.length),
  ...body,
];

// A WebM's start: the EBML header, then a Segment of Info (scale 1 ms),
// Tracks of 20 bytes and Cues naming each cluster (its offset from the end of
// the Cues, ms).  `clusterAt` is where, in the file, the first cluster starts.
const webmHead = (clusters: ReadonlyArray<readonly [number, number]>) => {
  const info = el(0x1549a966, el(0x2ad7b1, u32(1_000_000)));
  const tracks = el(
    0x1654ae6b,
    Array.from({ length: 20 }, () => 1),
  );
  const cues = (base: number) =>
    el(
      0x1c53bb6b,
      clusters.flatMap(([at, ms]) =>
        el(0xbb, [
          ...el(0xb3, u32(ms)),
          ...el(0xb7, [...el(0xf7, [1]), ...el(0xf1, u32(base + at))]),
        ]),
      ),
    );
  const before = info.length + tracks.length + cues(0).length;
  const body = [...info, ...tracks, ...cues(before), ...el(0x1f43b675, [0, 0, 0, 0])];
  const header = el(0x1a45dfa3, [0x42, 0x82, 0x84, ...ascii("webm")]);
  const segment = [...idBytes(0x18538067), ...size4(body.length)];
  return {
    bytes: bytes(header, segment, body),
    tracksEnd: header.length + segment.length + info.length + tracks.length,
    clusterAt: header.length + segment.length + before,
  };
};

// A file of `total` bytes that starts with `head`, the rest filler.
const fileOf = (head: Uint8Array, total: number) => {
  const file = new Uint8Array(total);
  for (let i = 0; i < total; i++) file[i] = (i * 31 + 5) % 251;
  file.set(head, 0);
  return file;
};

// A site that serves `file` for a range as a real one answers, and notes each
// request.  `status` may answer a request (counted from 1) with another status.
// `bytes` answers the nth request with that many bytes more (or, below 0,
// fewer) than its range asks, as a server that cuts early or overshoots.
const serve = (
  file: Uint8Array,
  status: (n: number) => number | undefined = () => undefined,
  bytes: (n: number) => number = () => 0,
) => {
  const requests: Array<{ ranged: readonly [number, number]; headers: Record<string, string> }> =
    [];
  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      const m = /^bytes=(\d+)-(\d+)$/.exec(request.headers["range"] ?? "")!;
      const from = Number(m[1]);
      const to = Math.min(Number(m[2]), file.length - 1);
      requests.push({ ranged: [Number(m[1]), Number(m[2])], headers: { ...request.headers } });
      const other = status(requests.length);
      return HttpClientResponse.fromWeb(
        request,
        other !== undefined
          ? new Response("", { status: other })
          : new Response(file.slice(from, to + 1 + bytes(requests.length)), {
              status: 206,
              headers: { "content-range": `bytes ${from}-${to}/${file.length}` },
            }),
      );
    }),
  );
  return { http, requests };
};

const fixed = <A>(a: A) => ({ get: Effect.succeed(a), changes: Stream.empty });
const layer = Layer.merge(
  NodeFileSystem.layer,
  Layer.succeed(Spawner, { spawn: () => Effect.die("play starts no process") }),
);

const headers = { "User-Agent": "Test-UA/1.0" };
const info = (formats: ReadonlyArray<object>, duration = 15): Json =>
  ({ id: "clip", title: "A clip", duration, formats }) as unknown as Json;

const play = (data: Json, format: string, http: HttpClient.HttpClient) =>
  Effect.gen(function* () {
    const inst = yield* ytdlp.open({ identity: { _tag: "anonymous" }, route: { _tag: "direct" } });
    const run: Run = {
      tools: {},
      cacheDir: "/data/cache",
      scratch: "/data/scratch",
      http,
      spacing: fixed<number | undefined>(undefined),
      rate: fixed<number | undefined>(1000),
    };
    return yield* inst.play!({ data, picks: [{ format, parts: ["sound:en"] }], run });
  }).pipe(Effect.scoped, Effect.provide(layer));

const readAll = (p: Playable, from: number, to: number) =>
  Stream.runCollect(
    p._tag === "file" ? p.read({ from, to }) : Stream.die("a list has no read"),
  ).pipe(Effect.map((chunks) => Buffer.concat(chunks.map((c) => Buffer.from(c)))));

// The 3 fragments of an MP4 sound file: 5 + 5 + 2 MB of media after the
// 16 + 40 bytes of `ftyp` and `moov` and the 68 of its `sidx`.
const FRAGMENTS = [5_000_000, 5_000_000, 2_000_000];
const mp4Format = (extra: object = {}) => ({
  format_id: "140",
  ext: "m4a",
  acodec: "mp4a.40.2",
  vcodec: "none",
  container: "m4a_dash",
  language: "en",
  tbr: 129.478,
  url: "https://media.test/140",
  protocol: "https",
  http_headers: headers,
  ...extra,
});

it.effect("reads an index longer than the first bytes with one more, longer read", () =>
  Effect.gen(function* () {
    // A `sidx` of 6000 fragments is 72 032 bytes, past the first 64 KiB read.
    const head = mp4Head(Array.from({ length: 6000 }, () => 100));
    const total = head.length + 600_000;
    const { http, requests } = serve(fileOf(head, total));
    const [p] = yield* play(info([mp4Format()]), "140", http);
    expect(head.length).toBe(16 + 40 + 8 + 24 + 6000 * 12);
    const index = p!._tag === "file" ? p!.index : undefined;
    expect(index).toMatchObject({ _tag: "pieces", init: 56 });
    const entries = index?._tag === "pieces" ? index.entries : [];
    expect(entries).toHaveLength(6000);
    expect(entries[0]).toEqual({ start: head.length, size: 100, time: 0, duration: 5 });
    expect(entries[5999]).toEqual({
      start: head.length + 5999 * 100,
      size: 100,
      time: 29_995,
      duration: 5,
    });
    expect(requests.map((r) => r.ranged)).toEqual([
      [0, 65_535],
      [0, head.length - 1],
    ]);
  }),
);

it.effect("takes a WebM's size from the answer's Content-Range and reads its Cues", () =>
  Effect.gen(function* () {
    const web = webmHead([
      [0, 0],
      [5_000_000, 5000],
      [9_000_000, 10_000],
    ]);
    const total = web.clusterAt + 12_000_000;
    const { http } = serve(fileOf(web.bytes, total));
    const [p] = yield* play(
      info([
        mp4Format({
          format_id: "248",
          ext: "webm",
          vcodec: "vp9",
          acodec: "none",
          width: 1920,
          height: 1080,
          fps: 30,
          language: undefined,
        }),
      ]),
      "248",
      http,
    );
    expect(p).toMatchObject({
      mime: "video/webm",
      codecs: "vp9",
      width: 1920,
      height: 1080,
      fps: 30,
      size: total,
      index: {
        _tag: "pieces",
        init: web.tracksEnd,
        // The last cluster runs to the file's end and the item's.
        entries: [
          { start: web.clusterAt, size: 5_000_000, time: 0, duration: 5 },
          { start: web.clusterAt + 5_000_000, size: 4_000_000, time: 5, duration: 5 },
          { start: web.clusterAt + 9_000_000, size: 3_000_000, time: 10, duration: 5 },
        ],
      },
    });
    expect(p).not.toHaveProperty("language");
  }),
);

it.effect("fails a DASH fragment list as nothing, without a request", () =>
  Effect.gen(function* () {
    const { http, requests } = serve(new Uint8Array(10));
    const exit = yield* Effect.exit(
      play(info([mp4Format({ ext: "mp4", protocol: "http_dash_segments" })]), "140", http),
    );
    expect(exit._tag === "Failure" ? Cause.squash(exit.cause) : undefined).toMatchObject({
      _tag: "engine_error",
      class: { _tag: "downloader", why: "nothing" },
    });
    expect(requests).toEqual([]);
  }),
);

// A site that serves each URL as the table says, noting each request.
const serveUrls = (
  table: Record<string, (request: { headers: Record<string, string> }) => Response>,
) => {
  const requests: Array<{ url: string; headers: Record<string, string> }> = [];
  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      requests.push({ url: request.url, headers: { ...request.headers } });
      const answer = table[request.url];
      return HttpClientResponse.fromWeb(
        request,
        answer === undefined ? new Response("", { status: 404 }) : answer(request),
      );
    }),
  );
  return { http, requests };
};

const HLS = "https://media.test/v/720/index.m3u8";
const hlsFormat = (extra: object = {}) => ({
  format_id: "95",
  ext: "mp4",
  vcodec: "avc1.64001f",
  acodec: "mp4a.40.2",
  width: 1280,
  height: 720,
  fps: 30,
  tbr: 1500.4,
  protocol: "m3u8_native",
  url: HLS,
  http_headers: headers,
  ...extra,
});
const playlistOf = (p: Playable | undefined): PlayableList => {
  expect(p?._tag).toBe("list");
  return p as PlayableList;
};

it.effect("plays an HLS format as a list whose playlist has every URI made absolute", () =>
  Effect.gen(function* () {
    const body = [
      "#EXTM3U",
      "#EXT-X-TARGETDURATION:4",
      '#EXT-X-MAP:URI="init.mp4"',
      '#EXT-X-KEY:METHOD=AES-128,URI="../keys/k.bin?id=1",IV=0x01',
      "#EXTINF:4.0,",
      "s0.m4s",
      "#EXTINF:4.0,",
      "https://other.test/s1.m4s",
      "#EXTINF:4.0,",
      "/root/s2.m4s?sig=a",
      "",
    ].join("\n");
    const { http, requests } = serveUrls({ [HLS]: () => new Response(body) });
    const [p] = yield* play(info([hlsFormat()]), "95", http);
    const list = playlistOf(p);
    expect(list).toMatchObject({
      format: "95",
      mime: "video/mp4",
      codecs: "avc1.64001f,mp4a.40.2",
      bandwidth: 1_500_400,
      width: 1280,
      height: 720,
      fps: 30,
    });
    expect(requests).toEqual([]);
    expect(yield* list.playlist).toBe(
      [
        "#EXTM3U",
        "#EXT-X-TARGETDURATION:4",
        '#EXT-X-MAP:URI="https://media.test/v/720/init.mp4"',
        '#EXT-X-KEY:METHOD=AES-128,URI="https://media.test/v/keys/k.bin?id=1",IV=0x01',
        "#EXTINF:4.0,",
        "https://media.test/v/720/s0.m4s",
        "#EXTINF:4.0,",
        "https://other.test/s1.m4s",
        "#EXTINF:4.0,",
        "https://media.test/root/s2.m4s?sig=a",
        "",
      ].join("\n"),
    );
    expect(requests).toHaveLength(1);
    expect(requests[0]!.headers["user-agent"]).toBe("Test-UA/1.0");
    expect(requests[0]!.headers["range"]).toBeUndefined();
    // A live playlist moves: each call reads it again.
    yield* list.playlist;
    expect(requests).toHaveLength(2);
    // Any other container plays as a transport stream.
    const [ts] = yield* play(info([hlsFormat({ ext: "ts" })]), "95", http);
    expect(ts).toMatchObject({ _tag: "list", mime: "video/mp2t" });
  }),
);

it.effect(
  "a list's fetch asks the site for the URI, with the range when given, and fails an expired one as reprobe",
  () =>
    Effect.gen(function* () {
      const seg = "https://media.test/v/720/s0.m4s";
      const file = Uint8Array.from({ length: 100 }, (_, i) => i);
      const { http, requests } = serveUrls({
        [seg]: (request) => {
          const m = /^bytes=(\d+)-(\d+)$/.exec(request.headers["range"] ?? "");
          return m === null
            ? new Response(file)
            : new Response(file.slice(Number(m[1]), Number(m[2]) + 1), { status: 206 });
        },
        "https://media.test/v/720/gone.m4s": () => new Response("", { status: 403 }),
      });
      const list = playlistOf((yield* play(info([hlsFormat()]), "95", http))[0]);
      const collect = (r: { uri: string; from?: number; to?: number }) =>
        Stream.runCollect(list.fetch(r)).pipe(
          Effect.map((chunks) => Buffer.concat(chunks.map((c) => Buffer.from(c)))),
        );
      expect((yield* collect({ uri: seg })).equals(Buffer.from(file))).toBe(true);
      expect(requests[0]!.headers["range"]).toBeUndefined();
      expect(
        (yield* collect({ uri: seg, from: 10, to: 19 })).equals(Buffer.from(file.slice(10, 20))),
      ).toBe(true);
      expect(requests[1]!.headers["range"]).toBe("bytes=10-19");
      expect(requests[1]!.headers["user-agent"]).toBe("Test-UA/1.0");
      const exit = yield* Effect.exit(collect({ uri: "https://media.test/v/720/gone.m4s" }));
      expect(exit._tag === "Failure" ? Cause.squash(exit.cause) : undefined).toMatchObject({
        _tag: "engine_error",
        class: { _tag: "reprobe" },
      });
      const short = yield* Effect.exit(collect({ uri: seg, from: 90, to: 120 }));
      expect(short._tag).toBe("Failure");
    }),
);

// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  [403, { _tag: "reprobe" }],
  [404, { _tag: "reprobe" }],
  [410, { _tag: "reprobe" }],
  [503, { _tag: "backoff" }],
  [429, { _tag: "cooldown", on: "site" }],
] as const)("fails a read the site answers with %i as %j", ([answer, cls]) =>
  Effect.gen(function* () {
    const total = 124 + 12_000_000;
    // The index's request is answered; the second request is the read's.
    const { http } = serve(fileOf(mp4Head(FRAGMENTS), total), (n) =>
      n === 2 ? answer : undefined,
    );
    const [p] = yield* play(info([mp4Format({ filesize: total })]), "140", http);
    const exit = yield* Effect.exit(readAll(p!, 0, 1000));
    expect(exit._tag === "Failure" ? Cause.squash(exit.cause) : undefined).toMatchObject({
      _tag: "engine_error",
      class: cls,
    });
  }),
);
