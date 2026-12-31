// What a format's own index says about the bytes and segments a part needs.
// The files below are hand-made to the MP4 and Matroska specifications and to
// HLS's playlist syntax (RFC 8216), not recorded from a real site: the real
// tools' journeys read real files.

import { expect, it } from "@effect/vitest";
import {
  finalUrl,
  hopOf,
  parseMedia,
  rangesPlan,
  fragmentsPlan,
  trimPlaylist,
  wholePlaylist,
  webmIndex,
  type Index,
  type Media,
  type Plan,
} from "../src/pieces.ts";

const bytes = (...parts: ReadonlyArray<ReadonlyArray<number> | Uint8Array>) =>
  Uint8Array.from(parts.flatMap((p) => [...p]));
const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

// ---- Matroska.

const idBytes = (id: number) => {
  const out: Array<number> = [];
  for (let n = id; n > 0; n = Math.floor(n / 256)) out.unshift(n % 256);
  return out;
};
const el = (id: number, body: ReadonlyArray<number>) => [
  ...idBytes(id),
  0x10 | ((body.length >>> 24) & 0x0f),
  (body.length >>> 16) & 255,
  (body.length >>> 8) & 255,
  body.length & 255,
  ...body,
];
const uint = (n: number) => [...u32(n)];

// A WebM start: the EBML header, then a Segment of Info (scale 1 ms), Tracks,
// Cues naming each cluster in `clusters` (offset in the segment, ms) and the
// first cluster.  Cluster positions are measured from the Segment's data.
const webmHead = (clusters: ReadonlyArray<readonly [number, number]>) => {
  const info = el(0x1549a966, el(0x2ad7b1, uint(1_000_000)));
  const tracks = el(
    0x1654ae6b,
    Array.from({ length: 20 }, () => 1),
  );
  const cues = (base: number) =>
    el(
      0x1c53bb6b,
      clusters.flatMap(([at, ms]) =>
        // Two cue points for each cluster, one for each track.
        [1, 2].flatMap(() =>
          el(0xbb, [
            ...el(0xb3, uint(ms)),
            ...el(0xb7, [...el(0xf7, [1]), ...el(0xf1, uint(base + at))]),
          ]),
        ),
      ),
    );
  const before = info.length + tracks.length + cues(0).length;
  const body = [...info, ...tracks, ...cues(before), ...el(0x1f43b675, [0, 0, 0, 0])];
  const header = el(0x1a45dfa3, [0x42, 0x82, 0x84, ...ascii("webm")]);
  const segmentHeader = [
    ...idBytes(0x18538067),
    0x10 | ((body.length >>> 24) & 0x0f),
    (body.length >>> 16) & 255,
    (body.length >>> 8) & 255,
    body.length & 255,
  ];
  return {
    bytes: bytes(header, segmentHeader, body),
    segmentData: header.length + segmentHeader.length,
    tracksEnd: header.length + segmentHeader.length + info.length + tracks.length,
    before,
  };
};

it("refuses a part that reaches into a WebM's last cluster when its end isn't known", () => {
  const { bytes: head } = webmHead([
    [0, 0],
    [4000, 5000],
    [9000, 10_000],
  ]);
  const index = webmIndex(head, undefined, undefined) as Index;
  expect(index.reaches).toBe(10);
  expect(rangesPlan("u", index, 2, 8)).toBeDefined();
  expect(rangesPlan("u", index, 8, 12)).toBeUndefined();
  expect(rangesPlan("u", index, 8, undefined)).toBeUndefined();
});

it("says a WebM whose Cues come after its clusters has no index", () => {
  // Cut the Cues out by naming nothing but the cluster after Tracks.
  const info = el(0x1549a966, el(0x2ad7b1, uint(1_000_000)));
  const tracks = el(
    0x1654ae6b,
    Array.from({ length: 20 }, () => 1),
  );
  const body = [...info, ...tracks, ...el(0x1f43b675, [0, 0, 0, 0])];
  const header = el(0x1a45dfa3, [0x42, 0x82, 0x84, ...ascii("webm")]);
  const lateCues = bytes(header, [...idBytes(0x18538067), 0x10, 0, 0, body.length], body);
  expect(webmIndex(lateCues, undefined, undefined)).toEqual({ _tag: "none", reason: "no_index" });
});

// ---- HLS and DASH.

const BASE = "https://cdn.example/v/a/index.m3u8";

const playlist = (extra: ReadonlyArray<string> = [], end = true) =>
  [
    "#EXTM3U",
    "#EXT-X-VERSION:7",
    "#EXT-X-TARGETDURATION:6",
    "#EXT-X-MEDIA-SEQUENCE:100",
    "#EXT-X-PLAYLIST-TYPE:VOD",
    '#EXT-X-KEY:METHOD=AES-128,URI="k.bin"',
    '#EXT-X-MAP:URI="init.mp4"',
    ...extra,
    ...[0, 1, 2, 3].flatMap((n) => ["#EXTINF:5.000,", `seg${n}.m4s`]),
    ...(end ? ["#EXT-X-ENDLIST"] : []),
    "",
  ].join("\n");

it("trims an HLS playlist to the segments a part overlaps, keeping its key and map and moving its sequence", () => {
  const plan = trimPlaylist(playlist(), BASE, 6, 12) as Plan;
  expect(plan.startsAt).toBe(5);
  expect(plan.seconds).toBe(10);
  expect(plan.playlist.split("\n")).toEqual([
    "#EXTM3U",
    "#EXT-X-VERSION:7",
    "#EXT-X-TARGETDURATION:6",
    "#EXT-X-PLAYLIST-TYPE:VOD",
    "#EXT-X-MEDIA-SEQUENCE:101",
    '#EXT-X-KEY:METHOD=AES-128,URI="https://cdn.example/v/a/k.bin"',
    '#EXT-X-MAP:URI="https://cdn.example/v/a/init.mp4"',
    "#EXTINF:5.000,",
    "https://cdn.example/v/a/seg1.m4s",
    "#EXTINF:5.000,",
    "https://cdn.example/v/a/seg2.m4s",
    "#EXT-X-ENDLIST",
    "",
  ]);
});

it("gives yt-dlp a whole playlist in its site's order, with each segment's own number and bytes and none it says it lacks", () => {
  const text = [
    "#EXTM3U",
    "#EXT-X-MEDIA-SEQUENCE:7",
    '#EXT-X-MAP:URI="i.mp4"',
    '#EXT-X-KEY:METHOD=AES-128,URI="k"',
    "#EXTINF:2,",
    "#EXT-X-BYTERANGE:100@50",
    "a.m4s",
    "#EXT-X-GAP",
    "#EXTINF:2,",
    "#EXT-X-BYTERANGE:30",
    "a.m4s",
    "#EXTINF:2,",
    "#EXT-X-BYTERANGE:20",
    "a.m4s",
    "#EXT-X-ENDLIST",
  ].join("\r\n");
  expect(wholePlaylist(text, "https://a.test/x/list.m3u8")).toEqual({
    lacks: [8],
    playlist: [
      "#EXTM3U",
      "#EXT-X-MEDIA-SEQUENCE:7",
      "https://a.test/x/i.mp4",
      '#EXT-X-KEY:METHOD=AES-128,URI="https://a.test/x/k"',
      "#EXT-X-MEDIA-SEQUENCE:7",
      "#EXTINF:2,",
      "#EXT-X-BYTERANGE:100@50",
      "https://a.test/x/a.m4s",
      "#EXT-X-MEDIA-SEQUENCE:9",
      "#EXTINF:2,",
      "#EXT-X-BYTERANGE:20@180",
      "https://a.test/x/a.m4s",
      "#EXT-X-ENDLIST",
      "",
    ].join("\n"),
  });
});

// Hand-written: a stream with an ad of another encoder joined in.
it("a whole playlist keeps a second init one, at which yt-dlp stops, since what it opens can't be joined to the rest", () => {
  const text = [
    "#EXTM3U",
    '#EXT-X-MAP:URI="a.mp4"',
    "#EXTINF:2,",
    "s0.m4s",
    "#EXT-X-DISCONTINUITY",
    '#EXT-X-MAP:URI="b.mp4"',
    "#EXTINF:2,",
    "s1.m4s",
    "#EXT-X-ENDLIST",
  ].join("\n");
  const { playlist } = wholePlaylist(text, "https://a.test/list.m3u8", true);
  expect(playlist.match(/^(?:https|#EXT-X-MAP).*$/gm)).toEqual([
    "https://a.test/a.mp4",
    "https://a.test/s0.m4s",
    '#EXT-X-MAP:URI="https://a.test/b.mp4"',
    "https://a.test/s1.m4s",
  ]);
});

// Hand-written: RFC 8216 lets a segment's tags stand in any order before it.
it("a part keeps the byte ranges of segments whose range comes before their length", () => {
  const text = [
    "#EXTM3U",
    "#EXT-X-BYTERANGE:100@0",
    "#EXTINF:2,",
    "a.ts",
    "#EXT-X-BYTERANGE:200",
    "#EXTINF:2,",
    "a.ts",
    "#EXT-X-ENDLIST",
  ].join("\n");
  const plan = trimPlaylist(text, "https://a.test/list.m3u8", 0, 4);
  expect(JSON.stringify(plan).match(/BYTERANGE:[\d@]+/g)).toEqual([
    "BYTERANGE:100@0",
    "BYTERANGE:200@100",
  ]);
});

it("reads a playlist's timestamps for MPEG-TS segments, or fMP4 segments of one init, with nothing to open them", () => {
  const list = (extra: ReadonlyArray<string> = [], body = "s1.ts") =>
    [
      "#EXTM3U",
      "#EXT-X-TARGETDURATION:6",
      ...extra,
      "#EXTINF:5.000,",
      "s0.ts",
      ...(body === "" ? [] : ["#EXTINF:5.000,", body]),
      "#EXT-X-ENDLIST",
    ].join("\n");
  const media = (text: string) => parseMedia(text, BASE) as Media;
  expect(media(list()).clock).toBe("ts");
  expect(media(list(["#EXT-X-KEY:METHOD=NONE"])).clock).toBe("ts");
  expect(media(list(['#EXT-X-KEY:METHOD=AES-128,URI="k"'])).clock).toBe(undefined);
  expect(
    media(list().replace("#EXTINF:5.000,\ns1.ts", "#EXT-X-DISCONTINUITY\n#EXTINF:5.000,\ns1.ts"))
      .clock,
  ).toBe(undefined);
  const mapped = media(list(['#EXT-X-MAP:URI="init.mp4",BYTERANGE="700@0"']));
  expect(mapped.clock).toBe("fmp4");
  expect(mapped.init).toEqual({
    uri: "https://cdn.example/v/a/init.mp4",
    range: { start: 0, size: 700 },
  });
  // Two inits are two clocks.
  expect(
    media(list(['#EXT-X-MAP:URI="a.mp4"']).replace("s1.ts", '#EXT-X-MAP:URI="b.mp4"\ns1.ts')).clock,
  ).toBe(undefined);
});

it("makes a DASH fragment list a playlist of the init and the fragments a part overlaps", () => {
  const fragments = [
    { path: "init" },
    ...[0, 1, 2, 3].map((n) => ({ path: `f${n}`, duration: 4 })),
  ];
  const base = "https://cdn.example/d/";
  const plan = fragmentsPlan(fragments, base, 5, 9)!;
  expect(plan.startsAt).toBe(4);
  expect(plan.seconds).toBe(8);
  expect(plan.playlist.split("\n")).toEqual([
    "#EXTM3U",
    "#EXT-X-VERSION:6",
    "#EXT-X-PLAYLIST-TYPE:VOD",
    "#EXT-X-TARGETDURATION:4",
    '#EXT-X-MAP:URI="https://cdn.example/d/init"',
    "#EXTINF:4.000,",
    "https://cdn.example/d/f1",
    "#EXTINF:4.000,",
    "https://cdn.example/d/f2",
    "#EXT-X-ENDLIST",
    "",
  ]);
  expect(fragmentsPlan(fragments, base, 20, undefined)).toBeUndefined();
});

// Hand-written, modeled on the debug output of Python's http.client, which
// yt-dlp's `--print-traffic` turns on: the request line and Host, the reply,
// and each header.
it("follows a playlist's redirects through what yt-dlp's traffic shows, and nothing else of it", () => {
  const lines = [
    "send: b'GET /v/low.m3u8?t=1 HTTP/1.1\\r\\nHost: cdn.example\\r\\nCookie: s=secret\\r\\n\\r\\n'",
    "reply: 'HTTP/1.1 302 Found\\r\\n'",
    "header: Location: https://edge.example/stored/low.m3u8?t=1",
    "header: Content-Length: 0",
    "send: b'GET /stored/low.m3u8?t=1 HTTP/1.1\\r\\nHost: edge.example\\r\\n\\r\\n'",
    "reply: 'HTTP/1.1 301 Moved Permanently\\r\\n'",
    "header: Location: ../final/low.m3u8",
    "send: b'GET /final/low.m3u8 HTTP/1.1\\r\\nHost: edge.example\\r\\n\\r\\n'",
    "reply: 'HTTP/1.1 200 OK\\r\\n'",
    "[download] Destination: x",
  ];
  const hops = lines.flatMap((l) => hopOf(l) ?? []);
  expect(hops).toEqual([
    { sent: "cdn.example/v/low.m3u8?t=1" },
    { location: "https://edge.example/stored/low.m3u8?t=1" },
    { sent: "edge.example/stored/low.m3u8?t=1" },
    { location: "../final/low.m3u8" },
    { sent: "edge.example/final/low.m3u8" },
  ]);
  expect(JSON.stringify(hops)).not.toContain("secret");
  expect(finalUrl(hops, "https://cdn.example/v/low.m3u8?t=1")).toBe(
    "https://edge.example/final/low.m3u8",
  );
  // A request that failed and was tried again goes where the retry went.
  const retried = [
    "send: b'GET /a.m3u8 HTTP/1.1\\r\\nHost: cdn.example\\r\\n\\r\\n'",
    "reply: 'HTTP/1.1 503 Service Unavailable\\r\\n'",
    "send: b'GET /a.m3u8 HTTP/1.1\\r\\nHost: cdn.example\\r\\n\\r\\n'",
    "reply: 'HTTP/1.1 302 Found\\r\\n'",
    "header: Location: /b.m3u8",
  ].flatMap((l) => hopOf(l) ?? []);
  expect(finalUrl(retried, "https://cdn.example/a.m3u8")).toBe("https://cdn.example/b.m3u8");
  // No redirect shown, or a request that was not seen: the URL it was.
  expect(finalUrl(hops.slice(4), "https://edge.example/final/low.m3u8")).toBe(
    "https://edge.example/final/low.m3u8",
  );
  expect(finalUrl([], "https://other.example/x.m3u8")).toBe("https://other.example/x.m3u8");
});
