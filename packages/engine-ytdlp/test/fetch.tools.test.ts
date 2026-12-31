// The real yt-dlp fetches the fixture site's clip, a section and the whole,
// into one folder, as a task's fetch does when its range changes between
// attempts: yt-dlp keeps a file it finds already downloaded, so each must
// be named for what it holds, which only the real tool shows.  Only CI and
// the arroxy dev sandbox run it, never a developer's own computer, since
// yt-dlp and FFmpeg are downloaded binaries: `ARROXY_DEV_TOOLS` names the
// dev tools cache that `scripts/tools/build.ts` made, holding the list and
// its packages.  Without it the suite fails, never skips.

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as https from "node:https";
import * as path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "@effect/vitest";
import { NodeFileSystem } from "@effect/platform-node";
import { NodeHttpClient } from "@effect/platform-node";
import Undici from "@effect/platform-node/Undici";
import { Deferred, Effect, Fiber, Layer, Stream, SubscriptionRef } from "effect";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import type { ProbeReport, Report } from "@arroxy/engine/downloader";
import type { Range, Run, ToolRef } from "@arroxy/engine/values";
import * as fixture from "@arroxy/fixture-site/site";
import { keptData, ytdlp } from "../src/ytdlp.ts";
import { spawner, tempFolder, unpackTool } from "./tools.ts";
import { selfSigned } from "@arroxy/dev/selfSigned";

let site: fixture.Site;
let mediaDir: string;
let tools: { readonly "yt-dlp": ToolRef; readonly ffmpeg: ToolRef };

// How long a file plays, in seconds, as ffprobe reads it.
const lengthOf = (file: string) =>
  Number(
    execFileSync(
      tools.ffmpeg.files["ffprobe"]!,
      ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file],
      { env: { PATH: "/usr/bin:/bin", ...tools.ffmpeg.env }, encoding: "utf8" },
    ).trim(),
  );

// Each decoded picture of a file's first picture stream: its md5 and its
// time in seconds as the file carries it (`-copyts`, so not counted from
// the file's start), in the order shown.
const framesOf = (file: string): Array<{ md5: string; t: number }> => {
  const out = execFileSync(
    tools.ffmpeg.files["ffmpeg"]!,
    ["-nostdin", "-v", "error", "-copyts", "-i", file, "-map", "0:v:0", "-f", "framemd5", "-"],
    { env: { PATH: "/usr/bin:/bin", ...tools.ffmpeg.env }, encoding: "utf8" },
  );
  const [n, d] = /^#tb 0: (\d+)\/(\d+)/m.exec(out)!.slice(1).map(Number);
  return out
    .split("\n")
    .filter((l) => l !== "" && !l.startsWith("#"))
    .map((l) => l.split(",").map((x) => x.trim()))
    .map((c) => ({ md5: c.at(-1)!, t: (Number(c[2]) * n!) / d! }))
    .sort((x, y) => x.t - y.t);
};

// The segments of the HLS clip a run asked for whole, not for the first bytes
// that place the part.
const fetchedSegments = (served: ReadonlyArray<string>) =>
  new Set(
    served
      .filter((r) => /\/media\/hls\/.*\.m4s/.test(r) && !r.includes("bytes="))
      .map((r) => /\/media\/hls\/([^ ?]*)\.m4s/.exec(r)![1]),
  );

// The time a file's streams start at, as it carries them.
const startOf = (file: string): number =>
  Number(
    execFileSync(
      tools.ffmpeg.files["ffprobe"]!,
      ["-v", "error", "-show_entries", "format=start_time", "-of", "csv=p=0", file],
      { env: { PATH: "/usr/bin:/bin", ...tools.ffmpeg.env }, encoding: "utf8" },
    ).trim(),
  );

// The times of a file's picture keyframes, from the file's own first time.
const keyframesOf = (file: string): Array<number> => {
  const j = JSON.parse(
    execFileSync(
      tools.ffmpeg.files["ffprobe"]!,
      [
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-show_entries",
        "format=start_time:packet=pts_time,flags",
        "-of",
        "json",
        file,
      ],
      { env: { PATH: "/usr/bin:/bin", ...tools.ffmpeg.env }, encoding: "utf8" },
    ),
  ) as {
    format: { start_time: string };
    packets: Array<{ pts_time: string; flags: string }>;
  };
  return j.packets
    .filter((p) => p.flags.startsWith("K"))
    .map((p) => Number(p.pts_time) - Number(j.format.start_time))
    .sort((a, b) => a - b);
};

// The most yt-dlp may say it has while its file is still empty: what Python
// keeps in memory before it writes.  Stopped any sooner, it may leave nothing.
const BUFFER = 131_072;

beforeAll(async () => {
  tools = { "yt-dlp": await unpackTool("yt-dlp"), ffmpeg: await unpackTool("ffmpeg") };
  // A 12 s clip with a keyframe every 2 s, served whole over plain HTTP.
  const media = tempFolder("media");
  mediaDir = media;
  execFileSync(
    tools.ffmpeg.files["ffmpeg"]!,
    [
      "-nostdin",
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=320x240:rate=30:duration=12",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=12",
      "-c:v",
      "libx264",
      "-g",
      "60",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      path.join(media, "clip.mp4"),
    ],
    { env: { PATH: "/usr/bin:/bin", ...tools.ffmpeg.env } },
  );
  // The same clip as a fragmented MP4 with its sidx in front (its fragments
  // one for each keyframe), and as an HLS playlist of fMP4 segments of 2 s.
  const encode = (cwd: string, ...args: Array<string>) =>
    execFileSync(tools.ffmpeg.files["ffmpeg"]!, ["-nostdin", "-v", "error", "-y", ...args], {
      cwd,
      env: { PATH: "/usr/bin:/bin", ...tools.ffmpeg.env },
    });
  encode(
    media,
    "-i",
    "clip.mp4",
    "-c",
    "copy",
    "-movflags",
    "frag_keyframe+empty_moov+default_base_moof+global_sidx",
    "frag.mp4",
  );
  // Run in the playlist's own folder, so each name in it is relative to it
  // whatever the OS writes paths with.
  const hls = path.join(media, "hls");
  fs.mkdirSync(hls);
  encode(
    hls,
    "-i",
    path.join(media, "clip.mp4"),
    "-c",
    "copy",
    "-f",
    "hls",
    "-hls_time",
    "2",
    "-hls_playlist_type",
    "vod",
    "-hls_segment_type",
    "fmp4",
    "-hls_fmp4_init_filename",
    "init.mp4",
    "-hls_segment_filename",
    "clip%d.m4s",
    "clip.m3u8",
  );
  // The same playlist naming its init again halfway, as one joined from several
  // does: yt-dlp's own downloader stops at that, so FFmpeg reads it.
  const joined = fs.readFileSync(path.join(hls, "clip.m3u8"), "utf8");
  const init = /^#EXT-X-MAP.*$/m.exec(joined)![0];
  fs.writeFileSync(
    path.join(hls, "again.m3u8"),
    joined.replace(/(#EXTINF[^\n]*\n)(clip3\.m4s)/, `${init}\n$1$2`),
  );
  // And one with a piece its site doesn't have.
  fs.writeFileSync(
    path.join(hls, "missing.m3u8"),
    fs.readFileSync(path.join(hls, "again.m3u8"), "utf8").replace("clip2.m4s", "gone.m4s"),
  );
  // And one whose second init its site doesn't have, where FFmpeg ends.
  fs.writeFileSync(
    path.join(hls, "noinit.m3u8"),
    fs
      .readFileSync(path.join(hls, "again.m3u8"), "utf8")
      .replace(new RegExp(`(clip2\\.m4s\\n)${init}`), `$1${init.replace("init.mp4", "gone.mp4")}`),
  );
  // The clip in two qualities, of which the lower lacks its first piece.
  fs.writeFileSync(path.join(hls, "lower.m3u8"), joined.replace("clip0.m4s", "gone.m4s"));
  fs.writeFileSync(
    path.join(hls, "qualities.m3u8"),
    [
      "#EXTM3U",
      "#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=320x240",
      "clip.m3u8",
      "#EXT-X-STREAM-INF:BANDWIDTH=100000,RESOLUTION=160x120",
      "lower.m3u8",
      "",
    ].join("\n"),
  );
  // The clip's sound as AAC with no container, each piece after an ID3 tag that
  // says its time and with another between its frames, as X's recorded Spaces
  // come.  Hand-written to what yt-dlp's issue 7536 shows of one.
  const bare = path.join(media, "bare");
  fs.mkdirSync(bare);
  encode(
    bare,
    ..."-i ../clip.mp4 -vn -c copy -f segment -segment_time 2 -segment_format adts".split(" "),
    ..."-segment_list clip.m3u8 -segment_list_type m3u8 clip%d.aac".split(" "),
  );
  const tag = (name: string, body: Buffer) =>
    Buffer.concat([
      Buffer.from([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, body.length + 10]),
      Buffer.from(name),
      Buffer.from([0, 0, 0, body.length, 0, 0]),
      body,
    ]);
  fs.readdirSync(bare)
    .filter((n) => n.endsWith(".aac"))
    .forEach((n) => {
      const sound = fs.readFileSync(path.join(bare, n));
      const time = Buffer.alloc(8);
      time.writeBigUInt64BE(BigInt(90_000 * 2 * Number(/\d+/.exec(n)![0])));
      const first = ((sound[3]! & 3) << 11) | (sound[4]! << 3) | (sound[5]! >> 5);
      fs.writeFileSync(
        path.join(bare, n),
        Buffer.concat([
          tag(
            "PRIV",
            Buffer.concat([Buffer.from("com.apple.streaming.transportStreamTimestamp\0"), time]),
          ),
          sound.subarray(0, first),
          tag("TIT3", Buffer.from("\u00033894606003.284")),
          sound.subarray(first),
        ]),
      );
    });
  // A picture of 6 s keyframe intervals, with B-frames, and a sound of 2 s
  // segments, as two playlists under one master: a part from 11 s needs the
  // picture's keyframe at 6 s and the sound from there, not from 10 s.
  const apart = path.join(media, "apart");
  fs.mkdirSync(apart);
  const segmented = (name: string, ...args: Array<string>) =>
    encode(
      apart,
      "-f",
      "lavfi",
      "-i",
      name === "v" ? "testsrc2=size=320x240:rate=30:duration=12" : "sine=frequency=440:duration=12",
      ...args,
      "-f",
      "hls",
      "-hls_time",
      name === "v" ? "6" : "2",
      "-hls_playlist_type",
      "vod",
      "-hls_segment_type",
      "fmp4",
      "-hls_fmp4_init_filename",
      `${name}init.mp4`,
      "-hls_segment_filename",
      `${name}%d.m4s`,
      `${name}.m3u8`,
    );
  segmented(
    "v",
    "-c:v",
    "libx264",
    "-g",
    "180",
    "-keyint_min",
    "180",
    "-sc_threshold",
    "0",
    "-bf",
    "2",
    "-pix_fmt",
    "yuv420p",
  );
  segmented("a", "-c:a", "aac");
  // The picture's segments as one file, the source a part of it is cut from.
  fs.writeFileSync(
    path.join(apart, "vwhole.bin"),
    Buffer.concat(
      [
        "vinit.mp4",
        ...[...fs.readFileSync(path.join(apart, "v.m3u8"), "utf8").matchAll(/^(v\d+\.m4s)$/gm)].map(
          (m) => m[1]!,
        ),
      ].map((name) => fs.readFileSync(path.join(apart, name))),
    ),
  );
  fs.writeFileSync(
    path.join(apart, "master.m3u8"),
    [
      "#EXTM3U",
      '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="sound",DEFAULT=YES,AUTOSELECT=YES,LANGUAGE="en",URI="a.m3u8"',
      '#EXT-X-STREAM-INF:BANDWIDTH=400000,RESOLUTION=320x240,CODECS="avc1.64000d",AUDIO="aud"',
      "v.m3u8",
      "",
    ].join("\n"),
  );
  // An HLS playlist of MPEG-TS segments, as a packager of 25 frames a second
  // writes it: the first timestamp 10 s on (as TS streams commonly start
  // late), a keyframe every 52 frames, so each segment plays 2.08 s, while its
  // playlist rounds each length down to 2 s.  Hand-written to that shape, not
  // captured: the playlist's lengths drift from the segments' real ones by
  // 0.08 s a segment.
  const ts = path.join(media, "ts");
  fs.mkdirSync(ts);
  encode(
    ts,
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=320x240:rate=25:duration=30",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:duration=30",
    "-c:v",
    "libx264",
    "-g",
    "52",
    "-keyint_min",
    "52",
    "-sc_threshold",
    "0",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-output_ts_offset",
    "10",
    "-f",
    "hls",
    "-hls_time",
    "2",
    "-hls_playlist_type",
    "vod",
    "-hls_segment_type",
    "mpegts",
    "-hls_segment_filename",
    "clip%d.ts",
    "clip.m3u8",
  );
  const rounded = fs
    .readFileSync(path.join(ts, "clip.m3u8"), "utf8")
    .replace(/#EXTINF:2\.0\d+,/g, "#EXTINF:2.000000,");
  fs.writeFileSync(path.join(ts, "clip.m3u8"), rounded);
  // The segments joined, which is what the item is: its keyframes' times.
  fs.writeFileSync(
    path.join(ts, "whole.bin"),
    Buffer.concat(
      [...rounded.matchAll(/^(clip\d+\.ts)$/gm)].map((m) => fs.readFileSync(path.join(ts, m[1]!))),
    ),
  );
  // The same stream as pieces of that one file, each named by its length alone, the
  // second marked as one the site lacks, though it is there.
  const sizeOf = (name: string) => fs.statSync(path.join(ts, name)).size;
  fs.writeFileSync(
    path.join(ts, "lengths.m3u8"),
    rounded.replace(
      /^clip(\d+)\.ts$/gm,
      (name, n) => `${n === "1" ? "#EXT-X-GAP\n" : ""}#EXT-X-BYTERANGE:${sizeOf(name)}\nwhole.bin`,
    ),
  );
  // The same stream as fragmented MP4: the init and the segments of 2.08 s,
  // their first decode time 10 s on, the playlist's lengths rounded to 2 s.
  // Hand-written to that shape, not captured.
  const fmp4 = path.join(media, "fmp4");
  fs.mkdirSync(fmp4);
  encode(
    fmp4,
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=320x240:rate=25:duration=30",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:duration=30",
    "-c:v",
    "libx264",
    "-g",
    "52",
    "-keyint_min",
    "52",
    "-sc_threshold",
    "0",
    "-bf",
    "0",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-output_ts_offset",
    "10",
    "-f",
    "hls",
    "-hls_time",
    "2",
    "-hls_playlist_type",
    "vod",
    "-hls_segment_type",
    "fmp4",
    "-hls_fmp4_init_filename",
    "init.mp4",
    "-hls_segment_filename",
    "clip%d.m4s",
    "clip.m3u8",
  );
  const fmp4List = fs
    .readFileSync(path.join(fmp4, "clip.m3u8"), "utf8")
    .replace(/#EXTINF:2\.0\d+,/g, "#EXTINF:2.000000,");
  fs.writeFileSync(path.join(fmp4, "clip.m3u8"), fmp4List);
  fs.writeFileSync(
    path.join(fmp4, "whole.bin"),
    Buffer.concat([
      fs.readFileSync(path.join(fmp4, "init.mp4")),
      ...[...fmp4List.matchAll(/^(clip\d+\.m4s)$/gm)].map((m) =>
        fs.readFileSync(path.join(fmp4, m[1]!)),
      ),
    ]),
  );
  // The same shape as two playlists under one master, a picture of 2.08 s
  // segments whose stream starts at 10 s and a sound whose stream starts a
  // tenth of a second before it, each playlist rounding its lengths down to
  // 2 s: the picture's and the sound's clocks are one, so a part from either
  // keeps the offset between them.  Hand-written to that shape.
  const tsApart = path.join(media, "tsapart");
  fs.mkdirSync(tsApart);
  for (const [name, offset, source, codec] of [
    ["v", "10", "testsrc2=size=320x240:rate=25:duration=30", ["-c:v", "libx264", "-g", "52"]],
    ["a", "9.9", "sine=frequency=440:duration=30", ["-c:a", "aac"]],
  ] as const)
    encode(
      tsApart,
      "-f",
      "lavfi",
      "-i",
      source,
      ...codec,
      ...(name === "v" ? ["-keyint_min", "52", "-sc_threshold", "0", "-bf", "0"] : []),
      "-pix_fmt",
      "yuv420p",
      "-output_ts_offset",
      offset,
      "-f",
      "hls",
      "-hls_time",
      "2",
      "-hls_playlist_type",
      "vod",
      "-hls_segment_type",
      "mpegts",
      "-hls_segment_filename",
      `${name}%d.ts`,
      `${name}.m3u8`,
    );
  for (const name of ["v", "a"]) {
    const list = path.join(tsApart, `${name}.m3u8`);
    const text = fs.readFileSync(list, "utf8").replace(/#EXTINF:2\.0\d+,/g, "#EXTINF:2.000000,");
    fs.writeFileSync(list, text);
    fs.writeFileSync(
      path.join(tsApart, `${name}whole.bin`),
      Buffer.concat(
        [...text.matchAll(new RegExp(`^(${name}\\d+\\.ts)$`, "gm"))].map((m) =>
          fs.readFileSync(path.join(tsApart, m[1]!)),
        ),
      ),
    );
  }
  fs.writeFileSync(
    path.join(tsApart, "master.m3u8"),
    [
      "#EXTM3U",
      '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="sound",DEFAULT=YES,AUTOSELECT=YES,LANGUAGE="en",URI="a.m3u8"',
      '#EXT-X-STREAM-INF:BANDWIDTH=400000,RESOLUTION=320x240,CODECS="avc1.64000d",AUDIO="aud"',
      "v.m3u8",
      "",
    ].join("\n"),
  );
  // A master whose one variant playlist the site redirects to the one above,
  // whose segments are named relative to it.
  const moved = path.join(media, "moved");
  fs.mkdirSync(moved);
  fs.writeFileSync(
    path.join(moved, "master.m3u8"),
    [
      "#EXTM3U",
      '#EXT-X-STREAM-INF:BANDWIDTH=400000,RESOLUTION=320x240,CODECS="avc1.64000d,mp4a.40.2"',
      "clip.m3u8",
      "",
    ].join("\n"),
  );
  const listed = fs
    .readFileSync(path.join(hls, "clip.m3u8"), "utf8")
    .split(/\r?\n/)
    .flatMap((l) =>
      l.startsWith("#EXT-X-MAP")
        ? [/URI="([^"]*)"/.exec(l)![1]!]
        : l.startsWith("#") || l === ""
          ? []
          : [l],
    );
  for (const name of listed)
    if (!fs.existsSync(path.join(hls, name)))
      throw new Error(
        `the playlist names ${JSON.stringify(name)}, which is not in ${hls}: ${fs.readdirSync(hls)}`,
      );
  site = await fixture.start([], { media });
});
afterAll(() => site?.close());

const unset = { get: Effect.succeed(undefined), changes: Stream.empty };
const runOf = (): Run => ({
  tools: {
    ...tools,
    "js-runtime": {
      tool: "js-runtime",
      version: process.versions.node,
      dir: path.dirname(process.execPath),
      files: { node: process.execPath },
    },
  },
  cacheDir: tempFolder("cache"),
  // As under a user name in any script: a tool opens its links' file there.
  scratch: tempFolder("Олена 写真"),
  // What a site that serves only yt-dlp answers the adapter's own requests.
  http: HttpClient.make((request) =>
    Effect.succeed(HttpClientResponse.fromWeb(request, new Response(null, { status: 403 }))),
  ),
  spacing: unset,
  rate: unset,
});
const quiet: ProbeReport & Report = {
  progress: () => Effect.void,
  notice: () => Effect.void,
  strategy: () => Effect.void,
  waiting: () => Effect.void,
  requests: () => Effect.void,
  list: () => Effect.void,
  entries: () => Effect.succeed("more" as const),
};

// A progressive MP4 has no index of the bytes that hold a time: a part of it
// is refused, never fetched by downloading the whole, and the whole still
// downloads, in the same folder.
it.live("fetches the whole clip, and refuses a part of a file with no index", () =>
  Effect.gen(function* () {
    const inst = yield* ytdlp.open({
      identity: { _tag: "anonymous" },
      route: { _tag: "proxy", url: site.proxy },
    });
    const probed = yield* inst.probe({
      link: fixture.mediaLink("clip.mp4"),
      run: runOf(),
      report: quiet,
    });
    if (probed._tag !== "probed") throw new Error(`probed ${probed._tag}`);
    const { offer, data } = probed.probed;
    expect(offer.formats.map((f) => f.noPart)).toEqual(["no_index"]);
    const picks = offer.formats.map((f) => ({ format: f.id, parts: f.carries }));
    const folder = tempFolder("fetch");
    const fetch = (range?: Range) =>
      inst.fetch({
        data,
        picks,
        folder,
        ...(range === undefined ? {} : { range }),
        run: runOf(),
        ending: Effect.never,
        report: quiet,
      });
    const before = site.requests.length;
    const refused = yield* Effect.exit(fetch({ from: 2_000, to: 6_000 }));
    expect(JSON.stringify(refused)).toContain("section_no_index");
    // Only the file's first 64 KiB was asked for, to look for an index.
    const asked = site.requests.slice(before);
    expect(asked.length).toBeGreaterThan(0);
    expect(asked.every((r) => r.endsWith(" bytes=0-65535"))).toBe(true);
    const whole = yield* fetch();
    expect(whole[0]!.starts).toBeUndefined();
    expect(lengthOf(whole[0]!.path)).toBeCloseTo(12, 0);
    expect(site.denied).toEqual([]);
  }).pipe(Effect.scoped, Effect.provide(Layer.merge(NodeFileSystem.layer, spawner))),
);

// Bug: a track the site refused had yt-dlp look the item up again by itself and
// ask for every track its page has, and the picked ones after it were lost.
it.live(
  "a subtitle track the site no longer has costs no other, and the site is asked for each picked track once and for nothing else",
  () =>
    Effect.gen(function* () {
      const site = yield* Effect.acquireRelease(
        Effect.promise(() => fixture.start([fixture.subtitled()], { media: mediaDir })),
        (s) => Effect.promise(() => s.close()),
      );
      const inst = yield* ytdlp.open({
        identity: { _tag: "anonymous" },
        route: { _tag: "proxy", url: site.proxy },
      });
      const link = fixture.mediaLink("clip.mp4");
      const probed = yield* inst.probe({ link, run: runOf(), report: quiet });
      if (probed._tag !== "probed") throw new Error(`probed ${probed._tag}`);
      const at = (path: string) => [{ ext: "vtt", url: new URL(path, link).href }];
      const { en, de } = {
        en: "/item/subtitled/subtitle/en.vtt",
        de: "/item/subtitled/subtitle/en-asr.vtt",
      };
      const gone = "/item/subtitled/subtitle/gone.vtt";
      const data = {
        ...(probed.probed.data as object),
        subtitles: { en: at(en), fr: at(gone), de: at(de) },
      };
      const before = site.requests.length;
      const ended = yield* Effect.flip(
        inst.fetch({
          data,
          picks: ["en", "fr", "de"].map((l) => ({
            format: `sub:${l}:vtt`,
            parts: [`subtitle:${l}`],
          })),
          folder: tempFolder("subtitles"),
          run: runOf(),
          ending: Effect.never,
          report: quiet,
        }),
      );
      expect(ended).toMatchObject({
        code: "subtitle_url_refused",
        fetched: [{ parts: ["subtitle:en"] }, { parts: ["subtitle:de"] }],
      });
      expect(site.requests.slice(before)).toEqual([en, gone, de].map((p) => `GET ${p}`));
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(NodeFileSystem.layer, spawner))),
);

// Several connections at once, held to a rate the clip would take minutes at
// and let go after some seconds: only a run that hears of its new share ends in
// time.  A slow machine fetches less, never more, than the share allows.
it.live(
  "a download in several pieces at once keeps to one share, and follows it as it changes",
  () =>
    Effect.gen(function* () {
      const inst = yield* ytdlp.open({
        identity: { _tag: "anonymous" },
        route: { _tag: "proxy", url: site.proxy },
      });
      const run = runOf();
      const link = fixture.mediaLink("hls/clip.m3u8");
      const probed = yield* inst.probe({ link, run, report: quiet });
      if (probed._tag !== "probed") throw new Error(`probed ${probed._tag}`);
      const { offer, data } = probed.probed;
      const rate = 10_000;
      const share = yield* SubscriptionRef.make<number | undefined>(rate);
      let began: number | undefined;
      let bytes = 0;
      const most: Array<number> = [];
      const fetched = yield* inst.fetch({
        data,
        picks: offer.formats.map((f) => ({ format: f.id, parts: f.carries })),
        folder: tempFolder("share"),
        run: {
          ...run,
          connections: 4,
          rate: { get: SubscriptionRef.get(share), changes: SubscriptionRef.changes(share) },
        },
        ending: Effect.never,
        report: {
          ...quiet,
          used: (u) =>
            Effect.suspend(() => {
              if (began === undefined) {
                began = performance.now();
                return Effect.void;
              }
              const seconds = (performance.now() - began) / 1000;
              bytes += u.bytes;
              if (SubscriptionRef.getUnsafe(share) !== undefined) most.push(bytes / (seconds + 2));
              return u.waited && seconds > 4 ? SubscriptionRef.set(share, undefined) : Effect.void;
            }),
        },
      });
      expect(yield* SubscriptionRef.get(share)).toBeUndefined();
      expect(Math.max(...most)).toBeLessThan(rate * 1.1);
      expect(lengthOf(fetched[0]!.path)).toBeCloseTo(12, 0);
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(NodeFileSystem.layer, spawner))),
);

// Every request through the deny proxy, as the step's route would send it.
const viaProxy = Effect.gen(function* () {
  return yield* HttpClient.HttpClient;
}).pipe(
  Effect.provide(
    Layer.unwrap(
      Effect.sync(() =>
        NodeHttpClient.layerUndiciNoDispatcher.pipe(
          Layer.provide(
            Layer.succeed(NodeHttpClient.Dispatcher, new Undici.ProxyAgent(site.proxy)),
          ),
        ),
      ),
    ),
  ),
);

// Another version of the same size, which only its bytes and its version tag
// tell apart, comes while half of the first is here.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.live.each's Effect.gen
it.live.each(["paused and resumed", "cut off, which yt-dlp goes on from by itself"] as const)(
  "a file that changes at its site while its download is %s comes whole and of one version",
  (how) =>
    Effect.gen(function* () {
      const file = "/media/clip.mp4";
      const old = fs.readFileSync(path.join(mediaDir, "clip.mp4"));
      const changed = Uint8Array.from(old, (b) => b ^ 0xff);
      yield* Effect.addFinalizer(() => Effect.sync(() => site.behave(file)));
      const inst = yield* ytdlp.open({
        identity: { _tag: "anonymous" },
        route: { _tag: "proxy", url: site.proxy },
      });
      const asked = yield* Deferred.make<void>();
      const http = HttpClient.tap(yield* viaProxy, () => Deferred.succeed(asked, undefined));
      const run = { ...runOf(), http };
      const probed = yield* inst.probe({ link: fixture.mediaLink("clip.mp4"), run, report: quiet });
      if (probed._tag !== "probed") throw new Error(`probed ${probed._tag}`);
      const { offer } = probed.probed;
      // As the video of a page, since a run of a link straight to a file ends
      // with its connection.
      const data = { ...(probed.probed.data as object), direct: false } as never;
      const begun = yield* Deferred.make<void>();
      const fetch = inst.fetch({
        data,
        picks: offer.formats.map((f) => ({ format: f.id, parts: f.carries })),
        folder: tempFolder("changed"),
        run,
        ending: Effect.never,
        report: {
          ...quiet,
          progress: (p) =>
            (p.done ?? 0) > BUFFER ? Deferred.succeed(begun, undefined) : Effect.void,
        },
      });
      site.misbehave(file, { _tag: "stall", at: old.length >> 1 });
      const first = yield* Effect.forkChild(Effect.scoped(fetch));
      yield* Effect.promise(() => site.reached(file));
      yield* Deferred.await(begun);
      const change = () => site.misbehave(file, { _tag: "change", bytes: changed });
      let fetched;
      if (how === "paused and resumed") {
        yield* Fiber.interrupt(first);
        change();
        fetched = yield* fetch;
      } else {
        yield* Deferred.await(asked);
        change();
        site.cut(file);
        fetched = yield* Fiber.join(first);
      }
      expect(fs.readFileSync(fetched[0]!.path).equals(changed)).toBe(true);
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(NodeFileSystem.layer, spawner))),
);

// Bug: yt-dlp skips the pieces it has before it counts them, so after a pause it read
// the next of one file from its start again; and it fetched an init at every start and
// counted it, so after a second pause it left a piece out.  Both ended well (yt-dlp
// 2026.12.12, `hls.py` and `fragment.py`).
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.live.each's Effect.gen
it.live.each([
  ["a stream whose pieces are lengths of one file", "ts/lengths", [3, 5], undefined],
  ["a stream of fragmented MP4", "fmp4/clip", [3, 5], undefined],
  ["a part of one", "fmp4/clip", [6, 8], { from: 5_000, to: 25_000 }],
] as const)("%s comes whole after two pauses", ([, name, pauses, range]) =>
  Effect.gen(function* () {
    const oneFile = name === "ts/lengths";
    // Where a request for the piece stalls, a little into it.
    const stallIn = (n: number) =>
      oneFile
        ? {
            file: "/media/ts/whole.bin",
            at: Array.from({ length: n }, (_, i) =>
              fs.statSync(path.join(mediaDir, "ts", `clip${i}.ts`)),
            ).reduce((sum, s) => sum + s.size, 1_000),
          }
        : { file: `/media/${name}${n}.m4s`, at: 1_000 };
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => pauses.forEach((n) => site.behave(stallIn(n).file))),
    );
    const inst = yield* ytdlp.open({
      identity: { _tag: "anonymous" },
      route: { _tag: "proxy", url: site.proxy },
    });
    const run = { ...runOf(), http: yield* viaProxy };
    const link = fixture.mediaLink(`${name}.m3u8`);
    const probed = yield* inst.probe({ link, run, report: quiet });
    if (probed._tag !== "probed") throw new Error(`probed ${probed._tag}`);
    const { offer, data } = probed.probed;
    const fetchInto = (folder: string) =>
      Effect.scoped(
        inst.fetch({
          data,
          picks: offer.formats.map((f) => ({ format: f.id, parts: f.carries })),
          folder,
          ...(range === undefined ? {} : { range }),
          run,
          ending: Effect.never,
          report: quiet,
        }),
      );
    const straight = yield* fetchInto(tempFolder("straight"));
    const folder = tempFolder("paused");
    const held = () =>
      fs
        .readdirSync(folder)
        .filter((n) => n.endsWith(".ytdl"))
        .map((n) => JSON.parse(fs.readFileSync(path.join(folder, n), "utf8")))
        .map((note) => note.downloader.current_fragment.index as number);
    const counts: Array<number> = [];
    for (const n of pauses) {
      const { file, at } = stallIn(n);
      site.misbehave(file, { _tag: "stall", at });
      const going = yield* Effect.forkChild(fetchInto(folder));
      yield* Effect.promise(() => site.reached(file));
      yield* Fiber.interrupt(going);
      counts.push(...held());
    }
    // Each pause left pieces to go on from, the second more of them.
    expect(counts).toHaveLength(2);
    expect(counts[1]).toBeGreaterThan(counts[0]!);
    const paused = yield* fetchInto(folder);
    const pictures = (f: string) => framesOf(f).map((x) => x.md5);
    expect(pictures(paused[0]!.path)).toEqual(pictures(straight[0]!.path));
  }).pipe(Effect.scoped, Effect.provide(Layer.merge(NodeFileSystem.layer, spawner))),
);

// Bug: where a site serves yt-dlp and refuses Arroxy's check, the rest of a
// new version of the same size was joined to what was kept of the old one.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.live.each's Effect.gen
it.live.each([
  ["that changed meanwhile, its size the same, comes whole, begun again once", "same size"],
  ["that changed meanwhile, and is longer now, comes whole, begun again once", "longer"],
  ["that didn't change goes on from what is kept", undefined],
] as const)("at a site that refuses Arroxy's check, a stopped file %s", ([, changes]) =>
  Effect.gen(function* () {
    const file = "/media/clip.mp4";
    const old = new Uint8Array(fs.readFileSync(path.join(mediaDir, "clip.mp4")));
    const next = Uint8Array.from([
      ...old.map((b) => b ^ 0xff),
      ...(changes === "longer" ? old : []),
    ]);
    const dated = (bytes: Uint8Array, day: number) =>
      site.misbehave(file, {
        _tag: "change",
        bytes,
        date: `Thu, 0${day} Jan 2026 00:00:00 GMT`,
      });
    yield* Effect.addFinalizer(() => Effect.sync(() => site.behave(file)));
    dated(old, 1);
    const inst = yield* ytdlp.open({
      identity: { _tag: "anonymous" },
      route: { _tag: "proxy", url: site.proxy },
    });
    // `runOf`'s own requests are all refused; yt-dlp's go to the site.
    const run = runOf();
    const probed = yield* inst.probe({ link: fixture.mediaLink("clip.mp4"), run, report: quiet });
    if (probed._tag !== "probed") throw new Error(`probed ${probed._tag}`);
    const { offer, data } = probed.probed;
    const folder = tempFolder("unchecked");
    const begun = yield* Deferred.make<void>();
    const again: Array<string> = [];
    const fetch = Effect.scoped(
      inst.fetch({
        data,
        picks: offer.formats.map((f) => ({ format: f.id, parts: f.carries })),
        folder,
        run,
        ending: Effect.never,
        report: {
          ...quiet,
          beganAgain: (why) => Effect.sync(() => void again.push(why)),
          progress: (p) =>
            (p.done ?? 0) > BUFFER ? Deferred.succeed(begun, undefined) : Effect.void,
        },
      }),
    );
    site.misbehave(file, { _tag: "stall", at: old.length >> 1 });
    const first = yield* Effect.forkChild(fetch);
    yield* Effect.promise(() => site.reached(file));
    yield* Deferred.await(begun);
    yield* Fiber.interrupt(first);
    if (changes !== undefined) dated(next, 2);
    // Refused once, the check waits for a look-up; refused again, yt-dlp goes on alone.
    expect((yield* Effect.exit(fetch))._tag).toBe("Failure");
    const before = site.requests.length;
    const fetched = yield* fetch;
    const got = new Uint8Array(fs.readFileSync(fetched[0]!.path));
    expect(Buffer.compare(got, changes === undefined ? old : next)).toBe(0);
    expect(again).toEqual(changes === undefined ? [] : ["another"]);
    expect(site.requests.slice(before)).toEqual([
      expect.stringMatching(/^GET \/media\/clip\.mp4 bytes=[1-9]\d*-$/),
    ]);
  }).pipe(Effect.scoped, Effect.provide(Layer.merge(NodeFileSystem.layer, spawner))),
);

// Bug: asked again after a dropped connection, a link that had expired into a
// web page had the page written over what was there.
it.live("a link that expires into a web page while it is downloaded keeps what came", () =>
  Effect.gen(function* () {
    const file = "/media/clip.mp4";
    const whole = fs.readFileSync(path.join(mediaDir, "clip.mp4"));
    yield* Effect.addFinalizer(() => Effect.sync(() => site.behave(file)));
    const inst = yield* ytdlp.open({
      identity: { _tag: "anonymous" },
      route: { _tag: "proxy", url: site.proxy },
    });
    const run = { ...runOf(), http: yield* viaProxy };
    const probed = yield* inst.probe({ link: fixture.mediaLink("clip.mp4"), run, report: quiet });
    if (probed._tag !== "probed") throw new Error(`probed ${probed._tag}`);
    const { offer, data } = probed.probed;
    const folder = tempFolder("expired");
    // Enough that yt-dlp, which writes in blocks, has some of it in the file.
    const begun = yield* Deferred.make<void>();
    const fetch = Effect.scoped(
      inst.fetch({
        data,
        picks: offer.formats.map((f) => ({ format: f.id, parts: f.carries })),
        folder,
        run,
        ending: Effect.never,
        report: {
          ...quiet,
          progress: (p) =>
            (p.done ?? 0) > BUFFER ? Deferred.succeed(begun, undefined) : Effect.void,
        },
      }),
    );
    site.misbehave(file, { _tag: "stall", at: whole.length >> 1 });
    const first = yield* Effect.forkChild(Effect.exit(fetch));
    yield* Effect.promise(() => site.reached(file));
    yield* Deferred.await(begun);
    // A page made on the spot: 200, whatever range is asked for.
    fs.writeFileSync(path.join(mediaDir, "expired.html"), "<!doctype html><title>Expired</title>");
    site.misbehave("/media/expired.html", { _tag: "ignore_range" });
    site.misbehave(file, { _tag: "redirect", to: "/media/expired.html" });
    site.cut(file);
    expect((yield* Fiber.join(first))._tag).toBe("Failure");
    for (let i = 0; i < 2; i++) expect((yield* Effect.exit(fetch))._tag).toBe("Failure");
    const part = fs.readdirSync(folder).find((n) => n.endsWith(".part"))!;
    const got = fs.readFileSync(path.join(folder, part));
    expect(got.length).toBeGreaterThan(0);
    expect(got.equals(whole.subarray(0, got.length))).toBe(true);
    site.behave(file);
    const fetched = yield* fetch;
    expect(fs.readFileSync(fetched[0]!.path).equals(whole)).toBe(true);
  }).pipe(Effect.scoped, Effect.provide(Layer.merge(NodeFileSystem.layer, spawner))),
);

// What a part of 5–8 s of the clip costs: only the pieces that cover it, each
// asked for by byte range or by segment, and a file as long as the keyframes
// before its start make it.
const bytesOf = (served: ReadonlyArray<string>, path_: string) =>
  served
    .filter((r) => r.includes(path_))
    .map((r) => /bytes=(\d+)-(\d*)/.exec(r))
    .map((m) =>
      m === null
        ? Number.POSITIVE_INFINITY
        : Number(m[2] === "" ? Infinity : m[2]) - Number(m[1]) + 1,
    );

const partOf = (
  link: string,
  picks: "all" | "one" = "all",
  range: Range = { from: 5_000, to: 8_000 },
  // Fields the kept info gets at its top level, as another site's -J has.
  top: object = {},
) =>
  Effect.gen(function* () {
    const inst = yield* ytdlp.open({
      identity: { _tag: "anonymous" },
      route: { _tag: "proxy", url: site.proxy },
    });
    const probed = yield* inst.probe({ link, run: runOf(), report: quiet });
    if (probed._tag !== "probed") throw new Error(`probed ${probed._tag}`);
    const { offer } = probed.probed;
    const data = { ...(probed.probed.data as object), ...top } as typeof probed.probed.data;
    const formats = picks === "all" ? offer.formats : offer.formats.slice(0, 1);
    const folder = tempFolder("part");
    const before = site.requests.length;
    const fetched = yield* inst.fetch({
      data,
      picks: formats.map((f) => ({ format: f.id, parts: f.carries })),
      folder,
      range,
      run: runOf(),
      ending: Effect.never,
      report: quiet,
    });
    return { fetched, data, served: site.requests.slice(before) };
  }).pipe(Effect.scoped, Effect.provide(Layer.merge(NodeFileSystem.layer, spawner)));

it.live("fetches a part of a fragmented MP4 by byte ranges only, as long as asked", () =>
  Effect.gen(function* () {
    const { fetched, served } = yield* partOf(fixture.mediaLink("frag.mp4"));
    expect(fetched).toHaveLength(1);
    // The file starts on the keyframe at 4 s, less the frame or two a
    // picture's B-frames put its first keyframe on, and runs to 8 s.
    const starts = fetched[0]!.starts!;
    expect(starts).toBeGreaterThanOrEqual(3900);
    expect(starts).toBeLessThanOrEqual(4100);
    expect(lengthOf(fetched[0]!.path)).toBeCloseTo(8 - starts / 1000, 0);
    // No request for the file asked for all of it, and together they came to
    // a part of its size.
    const asked = bytesOf(served, "/media/frag.mp4");
    expect(asked.every((n) => Number.isFinite(n))).toBe(true);
    expect(asked.reduce((a, b) => a + b, 0)).toBeLessThan(
      fs.statSync(path.join(mediaDir, "frag.mp4")).size,
    );
    expect(site.denied).toEqual([]);
  }),
);

// YouTube's -J repeats its best format's chunk size at the info's top level
// (captured/youtube-clip.json), which yt-dlp gives every format it
// downloads: the part's head read must still read only its Range.
it.live("fetches a part whose info repeats a chunk size at its top, as YouTube's does", () =>
  Effect.gen(function* () {
    const { fetched } = yield* partOf(fixture.mediaLink("frag.mp4"), "all", undefined, {
      downloader_options: { http_chunk_size: 10_485_760 },
    });
    expect(fetched).toHaveLength(1);
    expect(lengthOf(fetched[0]!.path)).toBeCloseTo(8 - fetched[0]!.starts! / 1000, 0);
    expect(site.denied).toEqual([]);
  }),
);

it.live("fetches a part of an HLS playlist as the segments that cover it", () =>
  Effect.gen(function* () {
    const { fetched, served } = yield* partOf(fixture.mediaLink("hls/clip.m3u8"));
    // The file starts on the keyframe at 4 s, less the frame or two a
    // picture's B-frames put its first keyframe on, and runs to 8 s.
    const starts = fetched[0]!.starts!;
    expect(starts).toBeGreaterThanOrEqual(3900);
    expect(starts).toBeLessThanOrEqual(4100);
    expect(lengthOf(fetched[0]!.path)).toBeCloseTo(8 - starts / 1000, 0);
    const segments = fetchedSegments(served);
    // 5–8 s lies in the segments of 4–6 s and 6–8 s: two of the six.
    expect(segments).toEqual(new Set(["clip2", "clip3"]));
    expect(site.denied).toEqual([]);
  }),
);

// FFmpeg would get the sign-in's cookies on its command line, which other users
// of the computer can read.
it.live(
  "a signed-in stream yt-dlp marks for FFmpeg is read by yt-dlp itself, whole, over what FFmpeg left of it, and one whose playlist yt-dlp can't read still comes whole through FFmpeg",
  () =>
    Effect.gen(function* () {
      const inst = yield* ytdlp.open({
        identity: { _tag: "signed_in", site: "fixture" },
        route: { _tag: "proxy", url: site.proxy },
      });
      const signedIn = (): Run => {
        const run = runOf();
        const { hostname } = new URL(fixture.mediaLink(""));
        const file = path.join(run.scratch, "cookies.txt");
        fs.writeFileSync(
          file,
          `# Netscape HTTP Cookie File\n${hostname}\tFALSE\t/\tFALSE\t0\tsid\ts3cret\n`,
        );
        return { ...run, http, cookies: { file } };
      };
      // The engine's own requests go out signed in, as the core makes them.
      const http = HttpClient.mapRequest(
        yield* viaProxy,
        HttpClientRequest.setHeader("cookie", "sid=s3cret"),
      );
      const fetch = (link: string, left?: string) =>
        Effect.gen(function* () {
          const probed = yield* inst.probe({ link, run: signedIn(), report: quiet });
          if (probed._tag !== "probed") throw new Error(`probed ${probed._tag}`);
          const info = probed.probed.data as { formats: ReadonlyArray<{ format_id: string }> };
          const data = { ...info, formats: info.formats.map((f) => ({ ...f, protocol: "m3u8" })) };
          const folder = tempFolder("signed-in");
          const { id, carries } = probed.probed.offer.formats[0]!;
          if (left !== undefined) fs.writeFileSync(path.join(folder, `${id}.mp4.part`), left);
          const before = site.heard.length;
          const got = yield* Effect.exit(
            inst.fetch({
              data: data as never,
              picks: [{ format: id, parts: carries }],
              folder,
              run: signedIn(),
              ending: Effect.never,
              report: quiet,
            }),
          );
          const asked = site.heard.slice(before).map((h) => h.join(" "));
          // yt-dlp hands FFmpeg its own headers, its user agent too; this one is FFmpeg's.
          const byFfmpeg = asked.filter((h) => h.includes("icy-metadata")).length;
          return { got, asked, byFfmpeg };
        });
      const whole = yield* fetch(fixture.mediaLink("hls/clip.m3u8"), "what FFmpeg left");
      expect(whole.byFfmpeg).toBe(0);
      expect(whole.asked.filter((h) => !h.includes("sid=s3cret"))).toEqual([]);
      if (whole.got._tag !== "Success") return expect.unreachable();
      expect(lengthOf(whole.got.value[0]!.path)).toBeCloseTo(12, 0);
      const theirs = yield* fetch(fixture.mediaLink("hls/again.m3u8"));
      expect(theirs.byFfmpeg).toBeGreaterThan(0);
      if (theirs.got._tag !== "Success") return expect.unreachable();
      expect(framesOf(theirs.got.value[0]!.path)).toHaveLength(360);
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(NodeFileSystem.layer, spawner))),
);

// Bug: FFmpeg goes on after a piece it lost, and ends as if all came, so a video
// with a hole in it was shown as finished.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.live.each's Effect.gen
it.live.each([
  ["whose piece is cut short comes whole", "hls/clip", { cut: true, fails: false }],
  [
    "only FFmpeg reads, whose piece is cut short, fails, then comes whole",
    "hls/again",
    { cut: true, fails: true },
  ],
  [
    "only FFmpeg reads, whose site lacks a piece, fails",
    "hls/missing",
    { cut: false, fails: true },
  ],
  [
    "only FFmpeg reads, whose site lacks its second init, fails",
    "hls/noinit",
    { cut: false, fails: true },
  ],
  [
    "comes whole though a quality it isn't fetched in lacks a piece",
    "hls/qualities",
    { cut: false, fails: false },
  ],
  ["of bare sound comes whole, as an MP4", "bare/clip", { cut: false, fails: false }],
] as const)("a stream yt-dlp marks for FFmpeg %s", ([, name, { cut, fails }]) =>
  Effect.gen(function* () {
    const inst = yield* ytdlp.open({
      identity: { _tag: "anonymous" },
      route: { _tag: "proxy", url: site.proxy },
    });
    const sound = name.startsWith("bare");
    const folder = tempFolder("marked");
    const http = yield* viaProxy;
    const fetch = Effect.exit(
      inst.fetch({
        data: keptData(
          {
            id: "marked",
            title: "A stream",
            extractor_key: "Site",
            webpage_url: fixture.mediaLink(""),
            formats: [
              {
                format_id: "hls",
                protocol: "m3u8",
                url: fixture.mediaLink(`${name}.m3u8`),
                ...(sound
                  ? { ext: "m4a", vcodec: "none", acodec: "aac", container: "m4a_dash" }
                  : { ext: "mp4", vcodec: "avc1.4d401f", acodec: "mp4a.40.2" }),
              },
            ],
          } as never,
          { version: tools["yt-dlp"].version, signedIn: false },
        ),
        picks: [{ format: "hls", parts: [sound ? "sound" : "picture"] }],
        folder,
        run: { ...runOf(), http },
        ending: Effect.never,
        report: quiet,
      }),
    );
    if (cut) site.misbehave("/media/hls/clip2.m4s", { _tag: "drop", at: 5_000 });
    let got = yield* fetch;
    if (fails) {
      expect(JSON.stringify(got)).toContain('"code":"network"');
      if (!cut) return;
      got = yield* fetch;
    }
    if (got._tag !== "Success") return expect.unreachable(JSON.stringify(got));
    const file = got.value[0]!.path;
    expect(lengthOf(file)).toBeCloseTo(12, 0);
    if (!sound) expect(framesOf(file)).toHaveLength(360);
    else expect(fs.readFileSync(file).subarray(4, 8).toString()).toBe("ftyp");
  }).pipe(Effect.scoped, Effect.provide(Layer.merge(NodeFileSystem.layer, spawner))),
);

// Every run of FFmpeg's programs on a file of the folder, yt-dlp's own repairs
// too, is written down by a stand-in that then runs the real one; Windows
// starts no script in a program's place.
describe.skipIf(process.platform === "win32")("FFmpeg on a fetched file", () => {
  it.live(
    "a whole MPEG-TS playlist comes as the MP4 its name says, and a DASH sound as a whole M4A, no program reading either as a list of others",
    () =>
      Effect.gen(function* () {
        const real = tools.ffmpeg.files;
        const bin = tempFolder("stand-in");
        const log = path.join(bin, "runs");
        const files = Object.fromEntries(
          ["ffmpeg", "ffprobe"].map((name) => {
            const file = path.join(bin, name);
            fs.writeFileSync(
              file,
              `#!/bin/sh\nprintf '%s ' "$@" >> '${log}'\necho >> '${log}'\nexec '${real[name]!}' "$@"\n`,
              { mode: 0o755 },
            );
            return [name, file];
          }),
        );
        const run = runOf();
        const watched = { ...run, tools: { ...run.tools, ffmpeg: { ...tools.ffmpeg, files } } };
        const inst = yield* ytdlp.open({
          identity: { _tag: "anonymous" },
          route: { _tag: "proxy", url: site.proxy },
        });
        const link = fixture.mediaLink("ts/clip.m3u8");
        const probed = yield* inst.probe({ link, run: watched, report: quiet });
        if (probed._tag !== "probed") throw new Error(`probed ${probed._tag}`);
        const { offer, data } = probed.probed;
        const folder = tempFolder("whole");
        const fetch = (
          of: typeof data,
          picks: ReadonlyArray<{ readonly format: string; readonly parts: ReadonlyArray<string> }>,
        ) =>
          inst.fetch({
            data: of,
            picks,
            folder,
            run: watched,
            ending: Effect.never,
            report: quiet,
          });
        const [fetched] = yield* fetch(
          data,
          offer.formats.map((f) => ({ format: f.id, parts: f.carries })),
        );
        expect(path.extname(fetched!.path)).toBe(".mp4");
        // An MP4's first box, where a transport stream has its sync byte.
        expect(fs.readFileSync(fetched!.path).subarray(4, 8).toString()).toBe("ftyp");
        expect(lengthOf(fetched!.path)).toBeCloseTo(30, 0);
        // A sound in fragments with DASH's own brand, as YouTube serves one,
        // which yt-dlp repairs itself.
        execFileSync(
          real["ffmpeg"]!,
          [
            ..."-nostdin -v error -f lavfi -i sine=duration=5 -c:a aac".split(" "),
            ..."-movflags +frag_keyframe+empty_moov+dash -brand dash -f mp4".split(" "),
            path.join(mediaDir, "sound.m4a"),
          ],
          { env: { PATH: "/usr/bin:/bin", ...tools.ffmpeg.env } },
        );
        const sound = {
          format_id: "140",
          ext: "m4a",
          protocol: "http",
          container: "m4a_dash",
          vcodec: "none",
          acodec: "mp4a.40.2",
          url: fixture.mediaLink("sound.m4a"),
        };
        const item = { id: "dash", title: "A sound", extractor_key: "Generic", formats: [sound] };
        const kept = keptData(item as never, {
          version: tools["yt-dlp"].version,
          signedIn: false,
        });
        const [whole] = yield* fetch(kept, [{ format: "140", parts: ["sound"] }]);
        expect(fs.readFileSync(whole!.path).subarray(8, 12).toString()).not.toBe("dash");
        expect(lengthOf(whole!.path)).toBeCloseTo(5, 0);
        const reads = fs
          .readFileSync(log, "utf8")
          .split("\n")
          .filter((l) => l.includes(folder));
        expect(reads.some((l) => l.includes(whole!.path))).toBe(true);
        expect(reads.filter((l) => !l.includes("-format_whitelist "))).toEqual([]);
      }).pipe(Effect.scoped, Effect.provide(Layer.merge(NodeFileSystem.layer, spawner))),
  );
});

// The part starts on the keyframe the item really has at or before its start:
// the playlist's lengths are the segments' to the millisecond only when the
// packager makes them so, and a stream's first timestamp is not 0.
it.live("fetches a part of an MPEG-TS playlist from the keyframe the segments really have", () =>
  Effect.gen(function* () {
    const { fetched, served } = yield* partOf(fixture.mediaLink("ts/clip.m3u8"), "all", {
      from: 20_000,
      to: 23_000,
    });
    expect(fetched).toHaveLength(1);
    const wanted = keyframesOf(path.join(mediaDir, "ts", "whole.bin")).findLast(
      (k) => k <= 20.001,
    )!;
    const f = fetched[0]!;
    expect(f.starts! / 1000 + keyframesOf(f.path)[0]!).toBeCloseTo(wanted, 1);
    expect(lengthOf(f.path)).toBeCloseTo(23 - wanted, 0);
    // The segments that really hold 18.72 to 23 s are 9, 10 and 11; the
    // others the site saw only the first bytes of, to read where they start.
    const asked = served.flatMap((r) => /\/media\/ts\/clip(\d+)\.ts/.exec(r)?.[1] ?? []);
    expect(new Set(asked).size).toBeLessThanOrEqual(6);
    const whole = served.filter((r) => /\/media\/ts\/clip\d+\.ts/.test(r) && !r.includes("bytes="));
    expect(new Set(whole.map((r) => /clip(\d+)\.ts/.exec(r)![1]))).toEqual(
      new Set(["9", "10", "11"]),
    );
    expect(site.denied).toEqual([]);
  }),
);

it.live("fetches a part of an fMP4 playlist from the keyframe the segments really have", () =>
  Effect.gen(function* () {
    const { fetched } = yield* partOf(fixture.mediaLink("fmp4/clip.m3u8"), "all", {
      from: 20_000,
      to: 23_000,
    });
    expect(fetched).toHaveLength(1);
    const wanted = keyframesOf(path.join(mediaDir, "fmp4", "whole.bin")).findLast(
      (k) => k <= 20.001,
    )!;
    const f = fetched[0]!;
    expect(f.starts! / 1000 + keyframesOf(f.path)[0]!).toBeCloseTo(wanted, 1);
    expect(lengthOf(f.path)).toBeCloseTo(23 - wanted, 0);
  }),
);

// Segments whose first bytes can't be read for a timestamp (an encrypted
// stream's, a segment the site doesn't have) can't be placed from the stream,
// so the playlist's own lengths place the part, as they did before the
// timestamps were read, and a part the pieces can make is not refused for it.
const byLengths = (fault: Parameters<fixture.Site["misbehave"]>[1]) =>
  Effect.gen(function* () {
    site.misbehave("/media/ts/clip0.ts", fault);
    const { fetched } = yield* partOf(fixture.mediaLink("ts/clip.m3u8"), "all", {
      from: 20_000,
      to: 23_000,
    }).pipe(Effect.ensuring(Effect.sync(() => site.behave("/media/ts/clip0.ts"))));
    return fetched.map((f) => f.starts! / 1000 + keyframesOf(f.path)[0]!);
  });
// The lengths put 20 s at the start of segment 10, which really holds 20.8 s:
// the file starts there, the part's start a keyframe too late.
it.live(
  "fetches a part of an MPEG-TS playlist by its lengths where its first segment carries no timestamp",
  () =>
    Effect.gen(function* () {
      const landed = yield* byLengths({ _tag: "change", bytes: new Uint8Array(4096) });
      expect(landed).toHaveLength(1);
      expect(landed[0]).toBeCloseTo(20, 0);
    }),
);
it.live(
  "fetches a part of an MPEG-TS playlist by its lengths where its first segment can't be read",
  () =>
    Effect.gen(function* () {
      const landed = yield* byLengths({ _tag: "redirect", to: "/media/ts/nowhere.ts" });
      expect(landed).toHaveLength(1);
      expect(landed[0]).toBeCloseTo(20, 0);
    }),
);

// The picture's clock and the sound's are one: a part from either keeps where
// each stream starts against the other, a tenth of a second here.
it.live(
  "fetches a part of an MPEG-TS picture and sound in playlists of their own from one start",
  () =>
    Effect.gen(function* () {
      const dir = path.join(mediaDir, "tsapart");
      const zero = Math.min(
        startOf(path.join(dir, "vwhole.bin")),
        startOf(path.join(dir, "awhole.bin")),
      );
      const offset = startOf(path.join(dir, "vwhole.bin")) - zero;
      // The picture's keyframe at or before 13 s, in the item's time.
      const wanted = keyframesOf(path.join(dir, "vwhole.bin"))
        .map((k) => k + offset)
        .findLast((k) => k <= 13.001)!;
      const { fetched } = yield* partOf(fixture.mediaLink("tsapart/master.m3u8"), "all", {
        from: 13_000,
        to: 14_000,
      });
      expect(fetched).toHaveLength(2);
      const picture = fetched.find((f) => f.parts.includes("picture"))!;
      const sound = fetched.find((f) => !f.parts.includes("picture"))!;
      expect(picture.starts! / 1000 + keyframesOf(picture.path)[0]!).toBeCloseTo(wanted, 1);
      expect(sound.starts! / 1000 + startOf(sound.path)).toBeCloseTo(wanted, 1);
    }),
);

it.live("fetches a part of a separate picture and sound from one start, each saying its own", () =>
  Effect.gen(function* () {
    const { fetched, served } = yield* partOf(fixture.mediaLink("apart/master.m3u8"), "all", {
      from: 11_000,
      to: 11_500,
    });
    expect(fetched).toHaveLength(2);
    // The picture's keyframe at 6 s is where both start: the picture's file
    // 0 a frame or two before it (its B-frames), the sound's within a packet.
    for (const f of fetched) {
      expect(f.starts!).toBeGreaterThanOrEqual(5900);
      expect(f.starts!).toBeLessThanOrEqual(6050);
      expect(lengthOf(f.path)).toBeCloseTo(11.5 - f.starts! / 1000, 0);
    }
    expect(Math.abs(fetched[0]!.starts! - fetched[1]!.starts!)).toBeLessThan(60);
    // Nothing before the picture's second segment, nor the sound's segments
    // that end before 6 s (the one that ends on it may run a packet past).
    const asked = served
      .filter((r) => !r.includes("bytes="))
      .map((r) => /\/media\/apart\/([^ ?]*)/.exec(r)?.[1])
      .filter(Boolean);
    expect(asked).toContain("v1.m4s");
    expect(asked).not.toContain("v0.m4s");
    for (const gone of ["a0.m4s", "a1.m4s"]) expect(asked).not.toContain(gone);
    expect(asked).toContain("a3.m4s");
    expect(asked).toContain("a5.m4s");
    expect(site.denied).toEqual([]);
  }),
);

// Bug: a part's picture with B-frames said where it starts 67 ms off, since
// its first keyframe's own time was read raw, not counted from the file's
// start.  Hand-written fixture, the picture of "apart" as one file.
it.live(
  "fetches a part of a picture with B-frames saying where its first frame lies in the item",
  () =>
    Effect.gen(function* () {
      const { fetched } = yield* partOf(fixture.mediaLink("apart/master.m3u8"), "all", {
        from: 11_000,
        to: 11_500,
      });
      const part = fetched.find((f) => f.parts.includes("picture"))!;
      const source = path.join(mediaDir, "apart", "vwhole.bin");
      const first = framesOf(part.path)[0]!;
      // The same picture by its content, in the source, counted from its start.
      const there = framesOf(source).find((x) => x.md5 === first.md5)!;
      expect(there).toBeDefined();
      const said = part.starts! / 1000 + (first.t - startOf(part.path));
      expect(Math.abs(said - (there.t - startOf(source)))).toBeLessThan(0.001);
    }),
);

it.live(
  "fetches a part of an HLS playlist the site redirects, its segments relative to where it went",
  () =>
    Effect.gen(function* () {
      site.misbehave("/media/moved/clip.m3u8", { _tag: "redirect", to: "/media/hls/clip.m3u8" });
      const { fetched, served } = yield* partOf(fixture.mediaLink("moved/master.m3u8"), "one");
      site.behave("/media/moved/clip.m3u8");
      expect(fetched).toHaveLength(1);
      const starts = fetched[0]!.starts!;
      expect(starts).toBeGreaterThanOrEqual(3900);
      expect(starts).toBeLessThanOrEqual(4100);
      expect(lengthOf(fetched[0]!.path)).toBeCloseTo(8 - starts / 1000, 0);
      // A segment asked for whole, not the first bytes read to place the part.
      const segments = fetchedSegments(served);
      // 5–8 s lies in the segments of 4–6 s and 6–8 s: two of the six.
      expect(segments).toEqual(new Set(["clip2", "clip3"]));
      expect(site.denied).toEqual([]);
    }),
);

it.live("fails a part of a file whose site ignores byte ranges, without fetching it whole", () =>
  Effect.gen(function* () {
    site.misbehave("/media/frag.mp4", { _tag: "ignore_range" });
    const exit = yield* Effect.exit(partOf(fixture.mediaLink("frag.mp4")));
    site.behave("/media/frag.mp4");
    expect(exit._tag).toBe("Failure");
    expect(JSON.stringify(exit)).toContain("section_range_ignored");
  }),
);

// A second certificate beside `selfSigned`, for the host the segments come from, made the same way
// but for another name:
// one store holding two certificates of one name can't tell them apart.
const otherSelfSigned = {
  key: `-----BEGIN PRIVATE KEY-----
MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQghFDeUJIoeJaqBcMO
StGu2aa+ETjwhsdxEg/fydExtK+hRANCAAS+voIKPTOJ6qSID9OBYN7BECRtMhWt
4UNWcQuGfTgYUtp3ipKHs4J6Z6ijNnkKpAMXP6Wsdle/vLUVzP9m/rPS
-----END PRIVATE KEY-----
`,
  cert: `-----BEGIN CERTIFICATE-----
MIIBbTCCAROgAwIBAgIUYX88mn5dx3RXsv9HNU05F1P1/mQwCgYIKoZIzj0EAwIw
EzERMA8GA1UEAwwIc2VnbWVudHMwIBcNMjYxMjA0MDk1NDAxWhgPMjEyNjExMTAw
OTU0MDFaMBMxETAPBgNVBAMMCHNlZ21lbnRzMFkwEwYHKoZIzj0CAQYIKoZIzj0D
AQcDQgAEvr6CCj0zieqkiA/TgWDewRAkbTIVreFDVnELhn04GFLad4qSh7OCemeo
ozZ5CqQDFz+lrHZXv7y1Fcz/Zv6z0qNDMEEwHQYDVR0OBBYEFDni/ti0FI5fZfJb
jxdBeHsubY0HMA8GA1UdEwEB/wQFMAMBAf8wDwYDVR0RBAgwBocEfwAAATAKBggq
hkjOPQQDAgNIADBFAiEAs+db20BmKuihZxIDeAamPU1P2XvsDaZw1URA7csQNRUC
IALTcv0zWWxmi58Pj2Cobsq51DyQIONOe9/fIfA09/+Q
-----END CERTIFICATE-----
`,
};

// FFmpeg 8.1, which macOS ships, verifies no certificate unless told to, and
// 9.0, which the others ship, does: the FFmpeg yt-dlp starts for an HLS
// stream must refuse a site no authority vouches for on every build, and
// accept one whose certificate the tool's roots hold, from a path with a space
// in it.  Everything the playlist names is checked as the playlist is: the
// segments come from a second host, which FFmpeg opens with none of the
// options its first URL had.  Fetched whole: a part of an HLS stream is
// placed by yt-dlp's own requests first.  Windows' FFmpeg checks against the
// system's store, which a roots file can't add to, so there only the refusal is
// asked of it, and it names no certificate: its error is a status code.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.live.each's Effect.gen
it.live.each([
  { roots: "the tool's own", holds: [], fails: "the playlist's host", asked: [], segments: false },
  ...(process.platform === "win32"
    ? []
    : ([
        {
          roots: "a file at a path with a space, holding both hosts' certificates",
          holds: ["playlist", "segments"],
          fails: undefined,
          asked: ["/clip.m3u8"],
          segments: true,
        },
        {
          roots: "a file at a path with a space, holding only the playlist's host's certificate",
          holds: ["playlist"],
          fails: "the segments' host",
          asked: ["/clip.m3u8"],
          segments: false,
        },
      ] as const)),
] as const)(
  "fetches an HLS stream over HTTPS only when the roots are $roots",
  ({ holds, fails, asked: wantAsked, segments: wantSegments }) =>
    Effect.gen(function* () {
      const hls = path.join(mediaDir, "hls");
      const serving = (
        certificate: typeof selfSigned,
        asked: Array<string>,
        answer: (name: string) => Buffer | undefined,
      ) =>
        Effect.promise(
          () =>
            new Promise<{ server: https.Server; port: number }>((resolve) => {
              const server = https.createServer(certificate, (req, res) => {
                asked.push(req.url ?? "");
                const body = answer(path.basename(req.url ?? ""));
                if (body === undefined) res.statusCode = 404;
                res.end(body);
              });
              server.listen(0, "127.0.0.1", () =>
                resolve({ server, port: (server.address() as { port: number }).port }),
              );
            }),
        );
      const fromHls = (name: string) => {
        const file = path.join(hls, name);
        return fs.existsSync(file) && fs.statSync(file).isFile()
          ? fs.readFileSync(file)
          : undefined;
      };
      const askedSegments: Array<string> = [];
      const segmentHost = yield* serving(otherSelfSigned, askedSegments, fromHls);
      const there = `https://127.0.0.1:${segmentHost.port}/`;
      const askedPlaylist: Array<string> = [];
      const playlistHost = yield* serving(selfSigned, askedPlaylist, (name) => {
        const playlist = fromHls(name)?.toString("utf8");
        return playlist === undefined
          ? undefined
          : Buffer.from(
              playlist
                .split(/\r?\n/)
                .map((l) =>
                  l === ""
                    ? l
                    : l.startsWith("#")
                      ? l.replace(/URI="([^"]*)"/, `URI="${there}$1"`)
                      : `${there}${l}`,
                )
                .join("\n"),
            );
      });
      const roots = path.join(tempFolder("tls roots"), "with a space");
      fs.mkdirSync(roots);
      fs.writeFileSync(
        path.join(roots, "ca.pem"),
        [
          ...((holds as ReadonlyArray<string>).includes("playlist") ? [selfSigned.cert] : []),
          ...((holds as ReadonlyArray<string>).includes("segments") ? [otherSelfSigned.cert] : []),
        ].join(""),
      );
      const run = runOf();
      const ytdlpRef =
        holds.length > 0
          ? {
              ...tools["yt-dlp"],
              files: { ...tools["yt-dlp"].files, "ca-certificates": path.join(roots, "ca.pem") },
            }
          : tools["yt-dlp"];
      const inst = yield* ytdlp.open({
        identity: { _tag: "anonymous" },
        route: { _tag: "direct" },
      });
      const data = keptData(
        {
          id: "tls",
          title: "A stream behind a certificate no authority signed",
          extractor_key: "Generic",
          webpage_url: `https://127.0.0.1:${playlistHost.port}/`,
          formats: [
            {
              format_id: "hls",
              ext: "mp4",
              protocol: "m3u8",
              vcodec: "avc1.4d401f",
              acodec: "none",
              url: `https://127.0.0.1:${playlistHost.port}/clip.m3u8`,
            },
          ],
        } as never,
        { version: tools["yt-dlp"].version, signedIn: false },
      );
      const exit = yield* Effect.exit(
        inst.fetch({
          data,
          picks: [{ format: "hls", parts: ["picture"] }],
          folder: tempFolder("tls"),
          run: { ...run, tools: { ...run.tools, "yt-dlp": ytdlpRef } },
          ending: Effect.never,
          report: quiet,
        }),
      ).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            playlistHost.server.close();
            segmentHost.server.close();
          }),
        ),
      );
      if (fails === undefined) expect(exit._tag).toBe("Success");
      else {
        expect(exit._tag).toBe("Failure");
        expect(JSON.stringify(exit)).toMatch(/certificate|0x80090325/i);
      }
      // A host whose certificate the roots lack is not asked for a thing: the handshake failed.
      expect(askedPlaylist).toEqual(wantAsked);
      if (wantSegments) expect(askedSegments.length).toBeGreaterThan(0);
      else expect(askedSegments).toEqual([]);
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(NodeFileSystem.layer, spawner))),
);
