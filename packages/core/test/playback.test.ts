import * as http from "node:http";
import type { AddressInfo } from "node:net";
import type { Playable, PlayableFile, PlayableList, PlayIndex } from "@arroxy/engine/downloader";
import type { DownloaderError } from "@arroxy/engine/values";
import { expect, it } from "@effect/vitest";
import { Effect, Stream } from "effect";
import { type Caption, makePlayback, type PlaySource } from "../src/playback.ts";

// The playback server (playback.ts) on a real loopback http server, with
// fake Playables whose byte i is (i * 7 + salt) mod 251.  Expected values
// come from RFC 9110 (ranges), the DASH MPD schema and the numbers each
// fixture below is built from.

const MIB = 1024 * 1024;
const ORIGIN = "arroxy://renderer";
const CHUNK = 64 * 1024;

const byteAt = (i: number, salt: number) => (i * 7 + salt) % 251;
const bytes = (from: number, to: number, salt: number) =>
  Uint8Array.from({ length: to - from + 1 }, (_, k) => byteAt(from + k, salt));
// The first index where `buf`, a file's bytes starting at `from`, differs.
const mismatch = (buf: Uint8Array, from: number, salt: number) =>
  buf.findIndex((b, k) => b !== byteAt(from + k, salt));

const reprobe: DownloaderError = {
  _tag: "engine_error",
  code: "stale",
  class: { _tag: "reprobe" },
};
const backoff: DownloaderError = {
  _tag: "engine_error",
  code: "slow",
  class: { _tag: "backoff" },
};

interface Call {
  readonly from: number;
  readonly to: number;
}
interface Fake {
  readonly format: string;
  readonly mime: string;
  readonly codecs: string;
  readonly bandwidth: number;
  readonly width?: number;
  readonly height?: number;
  readonly fps?: number;
  readonly language?: string;
  readonly size: number;
  readonly salt: number;
  readonly index: PlayIndex;
  readonly calls?: Array<Call>;
  // The error the n-th read (from 0) fails with, if any.
  readonly fail?: (n: number) => DownloaderError | undefined;
}
const fake = (o: Fake): PlayableFile => {
  let n = 0;
  return {
    _tag: "file",
    format: o.format,
    parts: [o.format],
    mime: o.mime,
    codecs: o.codecs,
    bandwidth: o.bandwidth,
    ...(o.width === undefined ? {} : { width: o.width }),
    ...(o.height === undefined ? {} : { height: o.height }),
    ...(o.fps === undefined ? {} : { fps: o.fps }),
    ...(o.language === undefined ? {} : { language: o.language }),
    duration: 10,
    size: o.size,
    index: o.index,
    read: ({ from, to }) => {
      o.calls?.push({ from, to });
      const failure = o.fail?.(n++);
      if (failure !== undefined) return Stream.fail(failure);
      return Stream.fromIterable(
        (function* () {
          for (let at = from; at <= to; at += CHUNK) {
            yield bytes(at, Math.min(to, at + CHUNK - 1), o.salt);
          }
        })(),
      );
    },
  };
};

// media/0: a 10 MiB picture, three entries covering the file.
const BIG = 10 * MIB + 123;
const bigIndex: PlayIndex = {
  _tag: "pieces",
  init: 1000,
  entries: [
    { start: 1000, size: 4_000_000, time: 0, duration: 2.5 },
    { start: 4_001_000, size: 3_000_000, time: 2.5, duration: 2.04 },
    { start: 7_001_000, size: 3_484_883, time: 4.54, duration: 3.46 },
  ],
};
const big = (o: Partial<Fake> = {}) =>
  fake({
    format: "137",
    mime: "video/mp4",
    codecs: "avc1.640028",
    bandwidth: 2_000_000,
    width: 1280,
    height: 720,
    fps: 30,
    size: BIG,
    salt: 3,
    index: bigIndex,
    ...o,
  });
// media/1: a 5000-byte picture whose format id needs XML escaping.
const SMALL = 5000;
const small = (o: Partial<Fake> = {}) =>
  fake({
    format: `22&<"v2`,
    mime: "video/webm",
    codecs: "vp9",
    bandwidth: 500_000,
    width: 640,
    height: 360,
    fps: 29.97,
    size: SMALL,
    salt: 11,
    index: {
      _tag: "pieces",
      init: 100,
      entries: [{ start: 100, size: 4900, time: 0, duration: 10 }],
    },
    ...o,
  });
const soundEn = fake({
  format: "140",
  mime: "audio/mp4",
  codecs: "mp4a.40.2",
  bandwidth: 128_000,
  language: "en",
  size: 60_000,
  salt: 5,
  index: {
    _tag: "pieces",
    init: 800,
    entries: [
      { start: 800, size: 29_600, time: 0, duration: 5 },
      { start: 30_400, size: 29_600, time: 5, duration: 5 },
    ],
  },
});
const soundUk = fake({
  format: "140-uk",
  mime: "audio/mp4",
  codecs: "mp4a.40.2",
  bandwidth: 64_000,
  language: "uk",
  size: 40_000,
  salt: 9,
  index: {
    _tag: "pieces",
    init: 600,
    entries: [{ start: 600, size: 39_400, time: 0, duration: 10 }],
  },
});

const source = (playables: ReadonlyArray<Playable>, o: Partial<PlaySource> = {}): PlaySource => ({
  kind: "dash",
  ready: Effect.succeed(playables),
  duration: 10,
  captions: [],
  refresh: Effect.fail({ _tag: "gone" }),
  closed: Effect.void,
  ...o,
});

interface Reply {
  readonly status: number;
  readonly headers: http.IncomingHttpHeaders;
  readonly body: Buffer;
  readonly cut: boolean;
}
const harness = async (
  opts: {
    readonly allowedHost?: (h: string | undefined) => boolean;
    readonly stall?: number;
  } = {},
) => {
  let port = 0;
  const playback = makePlayback({
    ...(opts.stall === undefined ? {} : { stall: opts.stall }),
    allowedHost: opts.allowedHost ?? ((h) => h === `127.0.0.1:${port}`),
    origin: ORIGIN,
  });
  const server = http.createServer((req, res) => {
    if (!playback.handle(req, res)) {
      res.writeHead(418);
      res.end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as AddressInfo).port;
  const request = (method: string, path: string, headers: http.OutgoingHttpHeaders = {}) =>
    new Promise<Reply>((resolve, reject) => {
      const req = http.request({ host: "127.0.0.1", port, method, path, headers, agent: false });
      req.on("error", reject);
      req.on("response", (res) => {
        const parts: Array<Buffer> = [];
        res.on("data", (c: Buffer) => parts.push(c));
        res.on("error", () => {});
        res.on("close", () =>
          resolve({
            status: res.statusCode!,
            headers: res.headers,
            body: Buffer.concat(parts),
            cut: !res.complete,
          }),
        );
      });
      req.end();
    });
  return {
    playback,
    port,
    request,
    get: (path: string, headers: http.OutgoingHttpHeaders = {}) => request("GET", path, headers),
    stop: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
};
type Harness = Awaited<ReturnType<typeof harness>>;

const withPlayback = (body: (h: Harness) => Promise<void>, opts?: { readonly stall?: number }) =>
  Effect.acquireUseRelease(
    Effect.promise(() => harness(opts)),
    (h) => Effect.promise(() => body(h)),
    (h) => Effect.promise(h.stop),
  );

interface Node {
  name: string;
  attrs: Record<string, string>;
  children: Array<Node>;
  text: string;
}
// A small XML reader: it fails the test on a document that is not well
// formed (an unmatched or unterminated tag, stray text outside a tag).
const parseXml = (xml: string): Node => {
  const root: Node = { name: "#root", attrs: {}, children: [], text: "" };
  const stack = [root];
  const token = /<\?[^>]*\?>|<(\/?)([A-Za-z][\w:.-]*)((?:\s+[\w:.-]+="[^"<]*")*)\s*(\/?)>|([^<]+)/g;
  const unescape = (s: string) => s.replace(/&#(\d+);/g, (_, d: string) => String.fromCharCode(+d));
  let consumed = 0;
  for (const m of xml.matchAll(token)) {
    consumed += m[0].length;
    const top = stack[stack.length - 1]!;
    if (m[5] !== undefined) {
      top.text += unescape(m[5].trim());
    } else if (m[2] !== undefined && m[1] === "/") {
      expect(top.name).toBe(m[2]);
      stack.pop();
    } else if (m[2] !== undefined) {
      const attrs: Record<string, string> = {};
      for (const a of m[3]!.matchAll(/([\w:.-]+)="([^"]*)"/g)) attrs[a[1]!] = unescape(a[2]!);
      const node: Node = { name: m[2], attrs, children: [], text: "" };
      top.children.push(node);
      if (m[4] !== "/") stack.push(node);
    }
  }
  expect(consumed).toBe(xml.length);
  expect(stack).toHaveLength(1);
  return root.children[0]!;
};
const kids = (n: Node, name: string) => n.children.filter((c) => c.name === name);

it.effect(
  "manifest.mpd lists each picture and sound, a set for each container, with the entries' ranges and times",
  () =>
    withPlayback(async (h) => {
      const { paths } = h.playback.open("s", source([big(), small(), soundEn, soundUk]));
      const r = await h.get(paths.manifest);
      expect(r.status).toBe(200);
      expect(r.headers["content-type"]).toBe("application/dash+xml");
      expect(r.headers["cache-control"]).toBe("no-store");
      const mpd = parseXml(r.body.toString("utf8"));
      expect(mpd.name).toBe("MPD");
      expect(mpd.attrs["xmlns"]).toBe("urn:mpeg:dash:schema:mpd:2011");
      expect(mpd.attrs["type"]).toBe("static");
      expect(mpd.attrs["mediaPresentationDuration"]).toBe("PT10.000S");
      const sets = kids(kids(mpd, "Period")[0]!, "AdaptationSet");
      expect(sets.map((s) => [s.attrs["contentType"], s.attrs["lang"]])).toEqual([
        ["video", undefined],
        ["video", undefined],
        ["audio", "en"],
        ["audio", "uk"],
      ]);
      const reps = sets.map((s) => kids(s, "Representation"));
      expect(reps.map((rs) => rs.length)).toEqual([1, 1, 1, 1]);

      const [v1] = reps[0]!;
      const [v2] = reps[1]!;
      expect(v1!.attrs).toEqual({
        id: "137",
        mimeType: "video/mp4",
        codecs: "avc1.640028",
        bandwidth: "2000000",
        width: "1280",
        height: "720",
        frameRate: "30",
      });
      expect(kids(v1!, "BaseURL")[0]!.text).toBe("media/0");
      const list = kids(v1!, "SegmentList")[0]!;
      expect(list.attrs["timescale"]).toBe("1000");
      expect(kids(list, "Initialization")[0]!.attrs["range"]).toBe("0-999");
      expect(
        kids(kids(list, "SegmentTimeline")[0]!, "S").map((s) => [s.attrs["t"], s.attrs["d"]]),
      ).toEqual([
        ["0", "2500"],
        ["2500", "2040"],
        ["4540", "3460"],
      ]);
      expect(kids(list, "SegmentURL").map((s) => s.attrs["mediaRange"])).toEqual([
        "1000-4000999",
        "4001000-7000999",
        "7001000-10485882",
      ]);

      expect(v2!.attrs["id"]).toBe(`22&<"v2`);
      expect(v2!.attrs["frameRate"]).toBe("30000/1001");
      expect(kids(v2!, "BaseURL")[0]!.text).toBe("media/1");
      expect(
        kids(kids(v2!, "SegmentList")[0]!, "SegmentURL").map((s) => s.attrs["mediaRange"]),
      ).toEqual(["100-4999"]);

      const en = kids(reps[2]![0]!, "SegmentList")[0]!;
      expect(kids(reps[2]![0]!, "BaseURL")[0]!.text).toBe("media/2");
      expect(kids(en, "Initialization")[0]!.attrs["range"]).toBe("0-799");
      expect(kids(en, "SegmentURL").map((s) => s.attrs["mediaRange"])).toEqual([
        "800-30399",
        "30400-59999",
      ]);
      expect(
        kids(kids(en, "SegmentTimeline")[0]!, "S").map((s) => [s.attrs["t"], s.attrs["d"]]),
      ).toEqual([
        ["0", "5000"],
        ["5000", "5000"],
      ]);
      expect(kids(reps[3]![0]!, "BaseURL")[0]!.text).toBe("media/3");
      expect(
        kids(kids(reps[3]![0]!, "SegmentList")[0]!, "SegmentURL")[0]!.attrs["mediaRange"],
      ).toBe("600-39999");

      expect((await h.get(paths.manifest)).body.toString()).toBe(r.body.toString());
    }),
);

it.effect("media/<n> answers each Range form with its 206 headers and exact bytes", () =>
  withPlayback(async (h) => {
    const calls: Array<Call> = [];
    const { paths } = h.playback.open("s", source([big({ calls })]));
    const path = paths.manifest.replace("manifest.mpd", "media/0");

    const a = await h.get(path, { range: "bytes=10-109" });
    expect(a.status).toBe(206);
    expect(a.headers["content-range"]).toBe(`bytes 10-109/${BIG}`);
    expect(a.headers["content-length"]).toBe("100");
    expect(a.headers["accept-ranges"]).toBe("bytes");
    expect(a.headers["content-type"]).toBe("video/mp4");
    expect(a.headers["cache-control"]).toBe("no-store");
    expect(a.body.equals(Buffer.from(bytes(10, 109, 3)))).toBe(true);
    expect(calls).toEqual([{ from: 10, to: 109 }]);

    calls.length = 0;
    const suffix = await h.get(path, { range: "bytes=-500" });
    expect(suffix.status).toBe(206);
    expect(suffix.headers["content-range"]).toBe(`bytes 10485383-10485882/${BIG}`);
    expect(suffix.headers["content-length"]).toBe("500");
    expect(suffix.body.equals(Buffer.from(bytes(10_485_383, 10_485_882, 3)))).toBe(true);
    expect(calls).toEqual([{ from: 10_485_383, to: 10_485_882 }]);

    calls.length = 0;
    const open = await h.get(path, { range: "bytes=1000-" });
    expect(open.status).toBe(206);
    expect(open.headers["content-range"]).toBe(`bytes 1000-10485882/${BIG}`);
    expect(open.headers["content-length"]).toBe(String(BIG - 1000));
    expect(open.body.length).toBe(BIG - 1000);
    expect(mismatch(open.body, 1000, 3)).toBe(-1);
    // 4 MiB pieces from the first byte asked for, none larger.
    expect(calls).toEqual([
      { from: 1000, to: 4_195_303 },
      { from: 4_195_304, to: 8_389_607 },
      { from: 8_389_608, to: 10_485_882 },
    ]);
  }),
);

it.effect("media/<n> answers an unsatisfiable range 416 with the size", () =>
  withPlayback(async (h) => {
    const { paths } = h.playback.open("s", source([big(), small()]));
    const path = paths.manifest.replace("manifest.mpd", "media/1");
    for (const range of ["bytes=5000-", "bytes=7000-8000", "bytes=-0"]) {
      const r = await h.get(path, { range });
      expect([range, r.status]).toEqual([range, 416]);
      expect(r.headers["content-range"]).toBe("bytes */5000");
      expect(r.body.length).toBe(0);
    }
  }),
);

it.effect("captions are served as UTF-8 WebVTT and a failing one answers 502", () =>
  withPlayback(async (h) => {
    const vtt = "WEBVTT\n\n00:00.000 --> 00:01.000\nПривіт, світе\n";
    const captions: Array<Caption> = [
      { id: "uk", language: "uk", label: "Ukrainian", vtt: Effect.succeed(vtt) },
      { id: "en-x-auto", language: "en", label: "English (auto)", vtt: Effect.fail(backoff) },
      { id: "en", language: "en", label: "English", vtt: Effect.succeed("WEBVTT\n") },
    ];
    const { paths } = h.playback.open("s", source([small()], { captions }));
    expect(paths.captions.map((c) => [c.language, c.label])).toEqual([
      ["uk", "Ukrainian"],
      ["en", "English (auto)"],
      ["en", "English"],
    ]);
    // Two tracks of one language are two paths, each its own text.
    expect(new Set(paths.captions.map((c) => c.path)).size).toBe(3);
    expect((await h.get(paths.captions[2]!.path)).body.toString()).toBe("WEBVTT\n");
    const ok = await h.get(paths.captions[0]!.path);
    expect(ok.status).toBe(200);
    expect(ok.headers["content-type"]).toBe("text/vtt; charset=utf-8");
    expect(ok.body.toString("utf8")).toBe(vtt);
    expect(Number(ok.headers["content-length"])).toBe(Buffer.byteLength(vtt));
    expect((await h.get(paths.captions[1]!.path)).status).toBe(502);
    const missing = await h.get(paths.manifest.replace("manifest.mpd", "captions/fr.vtt"));
    expect(missing.status).toBe(404);
    expect((await h.get(paths.manifest)).status).toBe(200);
  }),
);

it.effect("an unknown id or route is an empty 404, and other paths are the caller's", () =>
  withPlayback(async (h) => {
    const { id, paths } = h.playback.open("s", source([small()]));
    const base = `/play/${id}`;
    const ghost = "0".repeat(32);
    for (const path of [
      `/play/${ghost}/manifest.mpd`,
      `/play/${ghost}/media/0`,
      `${base}/nope`,
      `${base}/media/1`,
      `${base}/media/00`,
      `${base}/media/0/extra`,
      `${base}/captions/uk.vtt`,
      `/play/${id}`,
      `/play/`,
    ]) {
      const r = await h.get(path);
      expect([path, r.status, r.body.length]).toEqual([path, 404, 0]);
      expect(r.headers["cache-control"]).toBe("no-store");
    }
    expect((await h.get(paths.manifest + "?x=1")).status).toBe(200);
    expect((await h.get("/other")).status).toBe(418);
    expect((await h.get("/playground")).status).toBe(418);
    h.playback.end(id);
    const gone = await h.get(paths.manifest);
    expect([gone.status, gone.body.length]).toEqual([404, 0]);
  }),
);

it.effect("Origin: the renderer's gets CORS headers, any other is refused, none is served", () =>
  withPlayback(async (h) => {
    const { paths } = h.playback.open("s", source([small()]));
    const media = paths.manifest.replace("manifest.mpd", "media/0");

    const ok = await h.get(media, { origin: ORIGIN, range: "bytes=0-9" });
    expect(ok.status).toBe(206);
    expect(ok.headers["access-control-allow-origin"]).toBe(ORIGIN);
    expect(ok.headers["vary"]).toBe("Origin");
    expect(ok.headers["access-control-expose-headers"]).toBe(
      "Content-Range, Accept-Ranges, Content-Length",
    );

    const other = await h.get(media, { origin: "https://evil.example" });
    expect(other.status).toBe(403);
    expect(other.body.length).toBe(0);
    expect(Object.keys(other.headers).filter((k) => k.startsWith("access-control-"))).toEqual([]);
    expect((await h.get(media, { origin: "null" })).status).toBe(403);

    const preflight = await h.request("OPTIONS", media, {
      origin: ORIGIN,
      "access-control-request-method": "GET",
      "access-control-request-headers": "range",
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers["access-control-allow-origin"]).toBe(ORIGIN);
    expect(preflight.headers["access-control-allow-headers"]).toBe("Range");
    expect(preflight.headers["access-control-allow-methods"]).toContain("GET");
    expect(preflight.headers["cache-control"]).toBe("no-store");
    expect((await h.request("OPTIONS", media, { origin: "https://evil.example" })).status).toBe(
      403,
    );

    const none = await h.get(media);
    expect(none.status).toBe(200);
    expect(none.headers["access-control-allow-origin"]).toBeUndefined();
  }),
);

it.effect("a second stale read, or a failed refresh, answers 502 and ends the playback", () =>
  withPlayback(async (h) => {
    let refreshes = 0;
    const twice = h.playback.open(
      "s",
      source([small({ fail: () => reprobe })], {
        refresh: Effect.sync(() => {
          refreshes++;
          return [small({ fail: () => reprobe })];
        }),
      }),
    );
    const r = await h.get(twice.paths.manifest.replace("manifest.mpd", "media/0"));
    expect([r.status, r.body.length]).toEqual([502, 0]);
    expect(refreshes).toBe(1);
    expect((await h.get(twice.paths.manifest)).status).toBe(404);

    const refused = h.playback.open(
      "s",
      source([small({ fail: () => reprobe })], { refresh: Effect.fail(backoff) }),
    );
    const r2 = await h.get(refused.paths.manifest.replace("manifest.mpd", "media/0"));
    expect(r2.status).toBe(502);
    expect((await h.get(refused.paths.manifest)).status).toBe(404);
  }),
);

it.effect(
  "another failure answers 502 and leaves the playback; one after bytes cuts the connection",
  () =>
    withPlayback(async (h) => {
      let refreshes = 0;
      const { paths } = h.playback.open(
        "s",
        source([small({ fail: () => backoff })], {
          refresh: Effect.sync(() => {
            refreshes++;
            return [small()];
          }),
        }),
      );
      const r = await h.get(paths.manifest.replace("manifest.mpd", "media/0"));
      expect(r.status).toBe(502);
      expect(refreshes).toBe(0);
      expect((await h.get(paths.manifest)).status).toBe(200);

      const base = small();
      const cutting = h.playback.open("s", {
        ...source([
          {
            ...base,
            read: (r) =>
              Stream.concat(base.read({ from: r.from, to: r.from + 9 }), Stream.fail(reprobe)),
          },
        ]),
      });
      const cut = await h.get(cutting.paths.manifest.replace("manifest.mpd", "media/0"));
      expect(cut.cut).toBe(true);
      expect(cut.body.length).toBeLessThan(SMALL);
      expect(refreshes).toBe(0);
      expect((await h.get(cutting.paths.manifest)).status).toBe(200);
    }),
);

it.effect(
  "a source that never gets its formats answers 502 and ends the playback, closing its source once",
  () =>
    withPlayback(async (h) => {
      let closed = 0;
      const { paths } = h.playback.open(
        "s",
        source([], {
          ready: Effect.fail({ _tag: "gone" }),
          closed: Effect.sync(() => void closed++),
        }),
      );
      expect((await h.get(paths.manifest)).status).toBe(502);
      expect((await h.get(paths.manifest)).status).toBe(404);
      expect(closed).toBe(1);
      h.playback.end("anything");
      expect(closed).toBe(1);
    }),
);

// An HLS playable: its playlist is whatever `playlist()` says now, and every
// URI's bytes are the first SEGMENT bytes of the format's pattern.
const SEGMENT = 1000;
interface FakeList {
  readonly format: string;
  readonly codecs?: string;
  readonly bandwidth: number;
  readonly width?: number;
  readonly height?: number;
  readonly fps?: number;
  readonly parts?: ReadonlyArray<string>;
  readonly language?: string;
  readonly salt?: number;
  // Each URI's bytes, in place of the salted ones.
  readonly body?: (uri: string) => Uint8Array;
  readonly playlist: () => string;
  readonly fetched?: Array<{ uri: string; from?: number; to?: number }>;
  readonly fail?: (n: number) => DownloaderError | undefined;
  // The URIs this source's site still serves; any other fails as expired.
  readonly valid?: (uri: string) => boolean;
}
const list = (o: FakeList): PlayableList => {
  let n = 0;
  return {
    _tag: "list",
    format: o.format,
    parts: o.parts ?? ["picture", "sound:en"],
    ...(o.language === undefined ? {} : { language: o.language }),
    mime: "video/mp2t",
    codecs: o.codecs ?? "avc1.64001e,mp4a.40.2",
    bandwidth: o.bandwidth,
    ...(o.width === undefined ? {} : { width: o.width }),
    ...(o.height === undefined ? {} : { height: o.height }),
    ...(o.fps === undefined ? {} : { fps: o.fps }),
    duration: 10,
    playlist: Effect.sync(o.playlist),
    fetch: ({ uri, from, to }) => {
      o.fetched?.push({
        uri,
        ...(from === undefined ? {} : { from }),
        ...(to === undefined ? {} : { to }),
      });
      const failure = o.fail?.(n++);
      if (failure !== undefined) return Stream.fail(failure);
      if (o.valid !== undefined && !o.valid(uri)) return Stream.fail(reprobe);
      if (o.body !== undefined) return Stream.make(o.body(uri));
      return Stream.make(bytes(from ?? 0, to ?? SEGMENT - 1, o.salt ?? 0));
    },
  };
};
const hlsSource = (ps: ReadonlyArray<Playable>, o: Partial<PlaySource> = {}): PlaySource =>
  source(ps, { kind: "hls", ...o });

const PLAYLIST = [
  "#EXTM3U",
  "#EXT-X-VERSION:7",
  "#EXT-X-TARGETDURATION:4",
  "#EXT-X-MEDIA-SEQUENCE:100",
  '#EXT-X-MAP:URI="https://cdn.test/a/init.mp4",BYTERANGE="720@0"',
  '#EXT-X-KEY:METHOD=AES-128,URI="https://cdn.test/key?id=1",IV=0x01',
  "#EXTINF:4.000,",
  "https://cdn.test/a/s100.m4s",
  "#EXTINF:4.000,",
  "https://cdn.test/a/s101.m4s",
  "",
].join("\n");
// A media playlist whose window is segments `first`..`last` of `base`.
const windowOf = (first: number, last: number, base = "https://cdn.test/a", extra: string[] = []) =>
  [
    "#EXTM3U",
    "#EXT-X-TARGETDURATION:4",
    `#EXT-X-MEDIA-SEQUENCE:${first}`,
    ...extra,
    ...Array.from({ length: last - first + 1 }, (_, i) => [
      "#EXTINF:4.000,",
      `${base}/s${first + i}.ts`,
    ]).flat(),
    "",
  ].join("\n");
const linesOf = async (h: Harness, id: string, n = 0) =>
  (await h.get(`/play/${id}/list/${n}.m3u8`)).body.toString("utf8").split("\n");
const tokenOf = (line: string | undefined) => /\/seg\/([0-9a-f]{32})/.exec(line ?? "")?.[1];

it.effect(
  "an HLS playback's manifest.m3u8 is a master playlist of its lists, lowest first as given",
  () =>
    withPlayback(async (h) => {
      const a = list({
        format: "a",
        bandwidth: 800_000,
        width: 640,
        height: 360,
        fps: 29.97,
        playlist: () => PLAYLIST,
      });
      const b = list({
        format: "b",
        bandwidth: 2_000_000,
        codecs: "avc1.640028",
        playlist: () => PLAYLIST,
      });
      const { id, paths } = h.playback.open("s", hlsSource([a, b]));
      expect(paths.manifest).toBe(`/play/${id}/manifest.m3u8`);
      const r = await h.get(paths.manifest);
      expect(r.status).toBe(200);
      expect(r.headers["content-type"]).toBe("application/vnd.apple.mpegurl");
      expect(r.headers["cache-control"]).toBe("no-store");
      expect(r.body.toString("utf8")).toBe(
        [
          "#EXTM3U",
          "#EXT-X-INDEPENDENT-SEGMENTS",
          '#EXT-X-STREAM-INF:BANDWIDTH=800000,CODECS="avc1.64001e,mp4a.40.2",RESOLUTION=640x360,FRAME-RATE=29.970',
          "list/0.m3u8",
          '#EXT-X-STREAM-INF:BANDWIDTH=2000000,CODECS="avc1.640028"',
          "list/1.m3u8",
          "",
        ].join("\n"),
      );
      // DASH's routes are not an HLS playback's.
      expect((await h.get(`/play/${id}/manifest.mpd`)).status).toBe(404);
      expect((await h.get(`/play/${id}/media/0`)).status).toBe(404);
    }),
);

it.effect(
  "an HLS playback of pictures and a sound alone names the sound as the audio rendition every picture's variant plays beside it",
  () =>
    withPlayback(async (h) => {
      const picture = (format: string, height: number, bandwidth: number) =>
        list({
          format,
          bandwidth,
          codecs: "avc1.4d401f",
          width: (height * 16) / 9,
          height,
          parts: ["picture"],
          playlist: () => PLAYLIST,
        });
      const sound = list({
        format: "s",
        bandwidth: 128_000,
        codecs: "mp4a.40.2",
        parts: ["sound:en"],
        language: "en",
        playlist: () => PLAYLIST,
      });
      const { paths } = h.playback.open(
        "s",
        hlsSource([picture("p360", 360, 600_000), picture("p720", 720, 2_000_000), sound]),
      );
      expect((await h.get(paths.manifest)).body.toString("utf8")).toBe(
        [
          "#EXTM3U",
          "#EXT-X-INDEPENDENT-SEGMENTS",
          '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="sound",NAME="en",LANGUAGE="en",DEFAULT=YES,AUTOSELECT=YES,URI="list/2.m3u8"',
          '#EXT-X-STREAM-INF:BANDWIDTH=728000,CODECS="avc1.4d401f,mp4a.40.2",RESOLUTION=640x360,AUDIO="sound"',
          "list/0.m3u8",
          '#EXT-X-STREAM-INF:BANDWIDTH=2128000,CODECS="avc1.4d401f,mp4a.40.2",RESOLUTION=1280x720,AUDIO="sound"',
          "list/1.m3u8",
          "",
        ].join("\n"),
      );
      expect((await h.get(paths.manifest.replace("manifest.m3u8", "list/2.m3u8"))).status).toBe(
        200,
      );
    }),
);

it.effect(
  "a segment by its token streams the engine's bytes with a type by its extension, and Range passes through as 206 a-b/*",
  () =>
    withPlayback(async (h) => {
      const fetched: Array<{ uri: string; from?: number; to?: number }> = [];
      const uris = ["a/s.ts", "a/s.m4s", "a/s.mp4", "a/s.aac", "a/s.bin"].map(
        (p) => `https://cdn.test/${p}`,
      );
      const playlist = () =>
        ["#EXTM3U", ...uris.flatMap((u) => ["#EXTINF:4,", `${u}?sig=1`]), ""].join("\n");
      const { id } = h.playback.open(
        "s",
        hlsSource([list({ format: "a", bandwidth: 1, salt: 5, playlist, fetched })]),
      );
      const body = (await h.get(`/play/${id}/list/0.m3u8`)).body.toString("utf8").split("\n");
      const tokens = [2, 4, 6, 8, 10].map((i) => tokenOf(body[i])!);
      const types: Array<string | undefined> = [];
      for (const t of tokens) {
        const r = await h.get(`/play/${id}/seg/${t}`);
        expect(r.status).toBe(200);
        expect(r.body.equals(Buffer.from(bytes(0, SEGMENT - 1, 5)))).toBe(true);
        expect(r.headers["cache-control"]).toBe("no-store");
        types.push(r.headers["content-type"]);
      }
      expect(types).toEqual([
        "video/mp2t",
        "video/mp4",
        "video/mp4",
        "audio/aac",
        "application/octet-stream",
      ]);
      expect(fetched[0]).toEqual({ uri: `${uris[0]}?sig=1` });
      const ranged = await h.get(`/play/${id}/seg/${tokens[0]}`, { range: "bytes=10-19" });
      expect(ranged.status).toBe(206);
      expect(ranged.headers["content-range"]).toBe("bytes 10-19/*");
      expect(ranged.body.equals(Buffer.from(bytes(10, 19, 5)))).toBe(true);
      expect(fetched.at(-1)).toEqual({ uri: `${uris[0]}?sig=1`, from: 10, to: 19 });
    }),
);

// Hand-written, modeled on YouTube's live segments (2026-12-08): every URI
// ends `seg.ts`, a picture's are MPEG-TS and the sound's packed audio, an ID3
// tag of 63 bytes before ADTS frames.
it.effect(
  "a segment is typed by its bytes, MPEG-TS or packed AAC, whatever its extension, and a HEAD by its list's, read once per list",
  () =>
    withPlayback(async (h) => {
      const id3 = [0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 63, ...Array<number>(63).fill(0)];
      const aac = Uint8Array.from([...id3, 0xff, 0xf1, 0x50, 0x80, 0x2c, 0x9f]);
      const ts = Uint8Array.from([0x47, 0x40, 0x00, 0x30, 0xa6]);
      const sound: Array<{ uri: string; from?: number; to?: number }> = [];
      let short = false;
      const playlist = () =>
        [
          "#EXTM3U",
          "#EXTINF:5,",
          "https://cdn.test/1/seg.ts",
          "#EXTINF:5,",
          "https://cdn.test/2/seg.ts",
          "",
        ].join("\n");
      const { id } = h.playback.open(
        "s",
        hlsSource([
          list({ format: "p", bandwidth: 1, playlist, body: () => ts }),
          list({
            format: "s",
            bandwidth: 1,
            parts: ["sound:en"],
            playlist,
            body: () => (short ? Uint8Array.from([0xff]) : aac),
            fetched: sound,
          }),
        ]),
      );
      const typesOf = async (n: number, method: "HEAD" | "GET") => {
        const body = (await h.get(`/play/${id}/list/${n}.m3u8`)).body.toString("utf8").split("\n");
        const out: Array<string | undefined> = [];
        for (const t of [tokenOf(body[2]), tokenOf(body[4])])
          out.push((await h.request(method, `/play/${id}/seg/${t}`)).headers["content-type"]);
        return out;
      };
      // A HEAD of a stretch past a segment's start reads nothing to tell.
      const head = (await h.get(`/play/${id}/list/1.m3u8`)).body.toString("utf8").split("\n");
      await h.request("HEAD", `/play/${id}/seg/${tokenOf(head[2])}`, { range: "bytes=100-199" });
      expect(sound).toEqual([]);
      expect(await typesOf(1, "HEAD")).toEqual(["audio/aac", "audio/aac"]);
      // The HEADs read the list's first segment once, unranged.
      expect(sound).toEqual([{ uri: "https://cdn.test/1/seg.ts" }]);
      expect(await typesOf(1, "GET")).toEqual(["audio/aac", "audio/aac"]);
      // A segment whose bytes tell nothing keeps the list's type.
      short = true;
      expect(await typesOf(1, "GET")).toEqual(["audio/aac", "audio/aac"]);
      short = false;
      expect(await typesOf(0, "GET")).toEqual(["video/mp2t", "video/mp2t"]);
    }),
);

// A latch a test releases: `wait` resolves once `release` is called.
const latch = () => {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => (release = resolve));
  return { wait, release };
};
// A signal that `reached` was called, for a test to wait on.
const signal = latch;

it.effect(
  "a list read that began before a refresh and ends after a newer read is discarded, and the tokens of the newer read stay good",
  () =>
    withPlayback(async (h) => {
      const gate = latch();
      const reached = signal();
      let reads = 0;
      const stale: PlayableList = {
        ...list({
          format: "a",
          bandwidth: 1,
          playlist: () => windowOf(100, 102),
          valid: () => false,
        }),
        playlist: Effect.suspend(() => {
          const n = ++reads;
          if (n !== 2) return Effect.succeed(windowOf(100, 102));
          reached.release();
          return Effect.promise(() => gate.wait).pipe(Effect.as(windowOf(100, 102)));
        }),
      };
      const fetched: Array<{ uri: string }> = [];
      const fresh = list({
        format: "a",
        bandwidth: 1,
        playlist: () => windowOf(103, 105, "https://cdn.test/b"),
        valid: (uri) => uri.startsWith("https://cdn.test/b/"),
        fetched,
      });
      const { id } = h.playback.open("s", hlsSource([stale], { refresh: Effect.succeed([fresh]) }));
      const [t100] = (await linesOf(h, id)).filter((l) => l.startsWith("../seg/")).map(tokenOf);
      // A read of the list begins and is held; the source refreshes under it.
      const held = linesOf(h, id);
      await reached.wait;
      await h.get(`/play/${id}/seg/${t100}`);
      const [t103] = (await linesOf(h, id)).filter((l) => l.startsWith("../seg/")).map(tokenOf);
      gate.release();
      const answered = (await held).filter((l) => l.startsWith("../seg/")).map(tokenOf);
      expect(answered[0]).toBe(t103);
      const r = await h.get(`/play/${id}/seg/${t103}`);
      expect(r.status).toBe(200);
      expect(fetched.at(-1)).toEqual({ uri: "https://cdn.test/b/s103.ts" });
    }),
);

it.effect("a playlist that fails as stale is read again from the refreshed source, once", () =>
  withPlayback(async (h) => {
    const stale: PlayableList = {
      ...list({ format: "a", bandwidth: 1, playlist: () => PLAYLIST }),
      playlist: Effect.fail(reprobe),
    };
    const fresh = list({ format: "a", bandwidth: 1, playlist: () => PLAYLIST });
    const ok = h.playback.open("s", hlsSource([stale], { refresh: Effect.succeed([fresh]) }));
    expect((await h.get(`/play/${ok.id}/list/0.m3u8`)).status).toBe(200);
    const bad = h.playback.open("s", hlsSource([stale], { refresh: Effect.succeed([stale]) }));
    expect((await h.get(`/play/${bad.id}/list/0.m3u8`)).status).toBe(502);
    expect((await h.get(`/play/${bad.id}/manifest.m3u8`)).status).toBe(404);
  }),
);
