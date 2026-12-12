// What a format's own index says about the bytes and segments a part needs.
// The files below are hand-made to the MP4 and Matroska specifications and to
// HLS's playlist syntax (RFC 8216), not recorded from a real site: the real
// tools' journeys read real files.

import { expect, it } from "@effect/vitest";
import {
  finalUrl,
  hopOf,
  mp4Index,
  parseMedia,
  rangesPlan,
  fragmentsPlan,
  trimPlaylist,
  webmIndex,
  type Index,
  type Media,
  type Plan,
} from "../src/pieces.ts";

const bytes = (...parts: ReadonlyArray<ReadonlyArray<number> | Uint8Array>) =>
  Uint8Array.from(parts.flatMap((p) => [...p]));
const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const u16 = (n: number) => [(n >>> 8) & 255, n & 255];
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
const box = (type: string, body: ReadonlyArray<number>) => [
  ...u32(8 + body.length),
  ...ascii(type),
  ...body,
];

// A fragmented MP4's start: `ftyp`, a `moov` of 40 bytes, a version 0 `sidx` of
// timescale 1000 naming `sizes`, each one `duration` ms long, from `time`.
const mp4Head = (sizes: ReadonlyArray<number>, duration: number, time = 0, flag = 0) => {
  const refs = sizes.flatMap((n) => [...u32(flag + n), ...u32(duration), ...u32(0)]);
  return bytes(
    box("ftyp", ascii("isomxxxx")),
    box(
      "moov",
      Array.from({ length: 32 }, () => 7),
    ),
    box("sidx", [
      0,
      0,
      0,
      0,
      ...u32(1),
      ...u32(1000),
      ...u32(time),
      ...u32(0),
      ...u16(0),
      ...u16(sizes.length),
      ...refs,
    ]),
  );
};

it("reads a fragmented MP4's init and each fragment's bytes and time from its sidx", () => {
  const head = mp4Head([1000, 2000, 3000], 5000, 10_000);
  const index = mp4Index(head) as Index;
  const moovEnd = 16 + 40;
  // The sidx: 8 of header, 24 before its entries, 12 for each of 3.
  const sidxEnd = moovEnd + 8 + 24 + 3 * 12;
  expect(index._tag).toBe("index");
  expect(index.init).toBe(moovEnd);
  expect(index.entries).toEqual([
    { start: sidxEnd, size: 1000, time: 10, duration: 5 },
    { start: sidxEnd + 1000, size: 2000, time: 15, duration: 5 },
    { start: sidxEnd + 3000, size: 3000, time: 20, duration: 5 },
  ]);
});

it("keeps, for a part, the entries that overlap it, and says where the first starts", () => {
  const index = mp4Index(mp4Head([1000, 2000, 3000], 5000)) as Index;
  // 4 s to 6 s lies across the first two fragments.
  const plan = rangesPlan("https://site/v.mp4", index, 4, 6) as Plan;
  expect(plan.startsAt).toBe(0);
  expect(plan.seconds).toBe(10);
  expect(plan.bytes).toBe(index.init + 3000);
  const lines = plan.playlist.split("\n");
  expect(lines).toContain(`#EXT-X-MAP:URI="https://site/v.mp4",BYTERANGE="${index.init}@0"`);
  expect(lines.filter((l) => l.startsWith("#EXT-X-BYTERANGE"))).toEqual([
    `#EXT-X-BYTERANGE:1000@${index.entries[0]!.start}`,
    `#EXT-X-BYTERANGE:2000@${index.entries[1]!.start}`,
  ]);
  // A part that starts where a fragment ends doesn't take that fragment.
  expect((rangesPlan("u", index, 5, 7) as Plan).startsAt).toBe(5);
  // An open end takes the rest; a part past the index takes nothing.
  expect((rangesPlan("u", index, 12, undefined) as Plan).seconds).toBe(5);
  expect(rangesPlan("u", index, 15, 20)).toBeUndefined();
});

it("says an MP4 with no sidx has no index, and asks for more when its start is cut short", () => {
  const plain = bytes(
    box("ftyp", ascii("isomxxxx")),
    box(
      "moov",
      Array.from({ length: 32 }, () => 7),
    ),
    box("mdat", [1, 2, 3]),
  );
  expect(mp4Index(plain)).toEqual({ _tag: "none", reason: "no_index" });
  // A big `mdat` after them, which the first bytes only begin, is no reason to read on.
  const bigMdat = bytes(plain.subarray(0, plain.length - 11), [
    0,
    0,
    0xff,
    0xff,
    ...ascii("mdat"),
    1,
    2,
  ]);
  expect(mp4Index(bigMdat)).toEqual({ _tag: "none", reason: "no_index" });
  const head = mp4Head([1000], 5000);
  const cut = head.subarray(0, head.length - 10);
  expect(mp4Index(cut)).toEqual({ _tag: "more", bytes: head.length });
});

it("refuses a sidx that points at another sidx", () => {
  expect(mp4Index(mp4Head([1000], 5000, 0, 0x80000000))).toEqual({
    _tag: "none",
    reason: "unsupported",
  });
});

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

it("reads a WebM's init and its clusters from its Cues, one cluster for each track's cue", () => {
  const {
    bytes: head,
    segmentData,
    tracksEnd,
    before,
  } = webmHead([
    [0, 0],
    [4000, 5000],
    [9000, 10_000],
  ]);
  const index = webmIndex(head, undefined, undefined) as Index;
  const first = before;
  expect(index.init).toBe(tracksEnd);
  // Without the file's size and duration the last cluster's end is unknown: it is left out.
  expect(index.entries).toEqual([
    { start: segmentData + first, size: 4000, time: 0, duration: 5 },
    { start: segmentData + first + 4000, size: 5000, time: 5, duration: 5 },
  ]);
  const all = webmIndex(head, segmentData + first + 12_000, 15) as Index;
  expect(all.entries[2]).toEqual({
    start: segmentData + first + 9000,
    size: 3000,
    time: 10,
    duration: 5,
  });
});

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

it("carries a key that changes mid-playlist to the first segment kept after it", () => {
  const text = [
    "#EXTM3U",
    "#EXT-X-TARGETDURATION:6",
    '#EXT-X-KEY:METHOD=AES-128,URI="a"',
    "#EXTINF:5.000,",
    "s0.ts",
    '#EXT-X-KEY:METHOD=AES-128,URI="b"',
    "#EXTINF:5.000,",
    "s1.ts",
    "#EXTINF:5.000,",
    "s2.ts",
    "#EXT-X-ENDLIST",
  ].join("\n");
  const kept = (trimPlaylist(text, BASE, 11, 12) as Plan).playlist.split("\n");
  expect(kept.filter((l) => l.startsWith("#EXT-X-KEY"))).toEqual([
    '#EXT-X-KEY:METHOD=AES-128,URI="https://cdn.example/v/a/b"',
  ]);
  expect(kept).toContain("https://cdn.example/v/a/s2.ts");
  expect(kept).not.toContain("https://cdn.example/v/a/s1.ts");
});

it("refuses a playlist with no end, and one whose key yt-dlp's own downloader can't take", () => {
  expect(trimPlaylist(playlist([], false), BASE, 0, 5)).toEqual({ _tag: "none", reason: "live" });
  const sample = playlist().replace("AES-128", "SAMPLE-AES");
  expect(trimPlaylist(sample, BASE, 0, 5)).toEqual({ _tag: "none", reason: "unsupported" });
  expect(trimPlaylist(playlist(), BASE, 30, 40)).toBeUndefined();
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

it("gives a byte range that continues the one before it its offset, so the trimmed playlist stands alone", () => {
  const text = [
    "#EXTM3U",
    "#EXT-X-TARGETDURATION:6",
    ...[0, 1, 2].flatMap(() => ["#EXTINF:5.0,", "#EXT-X-BYTERANGE:100", "a.ts"]),
    "#EXT-X-ENDLIST",
  ].join("\n");
  const kept = (trimPlaylist(text, BASE, 11, 12) as Plan).playlist.split("\n");
  expect(kept).toContain("#EXT-X-BYTERANGE:100@200");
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
