// Media with the real FFmpeg: each pass and file of its own made from real
// media, then read back with ffprobe and decoded whole.  Only the arroxy
// dev sandbox runs it, never a developer's own computer, since FFmpeg is a
// downloaded binary: `ARROXY_DEV_TOOLS` names the dev tools cache that
// `scripts/tools/build.ts` made there.  Without it the suite fails, never
// skips.

import { execFileSync, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { beforeAll, describe, expect, it } from "@effect/vitest";
import { Deferred, Effect, Layer } from "effect";
import { type Catalog, type Command, Spawner, type ToolRef } from "@arroxy/engine/values";
import { loudnessArgs, loudnessOf } from "@arroxy/engine-ffmpeg/ffmpeg";
import { tempFolder } from "@arroxy/dev/temp";
import { unpackDevTool } from "@arroxy/dev/tools";
import { makeHost } from "../src/host.ts";
import {
  type Made,
  makeMedia,
  type PassEnded,
  type PassInput,
  type Passed,
  type Split,
  type SplitInput,
} from "../src/media.ts";
import type { OutputInput } from "../src/media-outputs.ts";
import type { Ended } from "../src/model.ts";
import { makeSpawner, SpawnScope } from "../src/spawner.ts";
import { now } from "../src/time.ts";
import { openFresh } from "./fresh.ts";
import { fixedMounts } from "./mounts.ts";

type Obj = { readonly [k: string]: any };

let ref: ToolRef;
let src: string;
let env: Record<string, string>;
const bin = (name: "ffmpeg" | "ffprobe") => ref.files[name]!;
const run = (args: ReadonlyArray<string>) =>
  execFileSync(bin("ffmpeg"), ["-nostdin", "-hide_banner", "-v", "error", "-y", ...args], {
    env: { PATH: "/usr/bin:/bin", ...env },
  });
const probe = (file: string): Obj =>
  JSON.parse(
    execFileSync(
      bin("ffprobe"),
      ["-v", "error", "-of", "json", "-show_streams", "-show_chapters", "-show_format", file],
      { env: { PATH: "/usr/bin:/bin", ...env }, encoding: "utf8" },
    ),
  ) as Obj;
// The HDR10 side data a file's first frames and its stream carry, as ffprobe
// lists it: mastering display and content light level; nothing when none.
const hdr10SideData = (file: string): string =>
  execFileSync(
    bin("ffprobe"),
    [
      "-v",
      "error",
      "-select_streams",
      "v:0",
      "-show_frames",
      "-show_entries",
      "frame_side_data_list:stream_side_data_list",
      "-read_intervals",
      "%+#3",
      "-of",
      "compact",
      file,
    ],
    { encoding: "utf8" },
  )
    .split("|")
    .filter((x) => /mastering|content_light|Content light/i.test(x))
    .join("|");
// What FFmpeg says decoding the whole file: nothing when it is sound.
const decodeErrors = (file: string): string =>
  spawnSync(bin("ffmpeg"), ["-nostdin", "-v", "error", "-i", file, "-f", "null", "-"], {
    env: { PATH: "/usr/bin:/bin", ...env },
    encoding: "utf8",
  }).stderr.trim();
// A file's first sound track's loudness as loudnorm measures it.
const loudnessOfFile = (file: string) =>
  loudnessOf(
    spawnSync(bin("ffmpeg"), loudnessArgs(file, undefined), {
      env: { PATH: "/usr/bin:/bin", ...env },
      encoding: "utf8",
    }).stderr.split("\n"),
  );
// A file's `n`th sound track's loudness as loudnorm measures it.
const loudnessOfTrack = (file: string, n: number) =>
  loudnessOf(
    spawnSync(bin("ffmpeg"), loudnessArgs(file, n), {
      env: { PATH: "/usr/bin:/bin", ...env },
      encoding: "utf8",
    }).stderr.split("\n"),
  );
// Each stream's ReplayGain track gain in dB, by its own tags.
const trackGains = (p: Obj): ReadonlyArray<number> =>
  (p["streams"] as ReadonlyArray<Obj>).map((x) =>
    Number.parseFloat(
      String(
        Object.entries(x["tags"] ?? {}).find(
          ([k]) => k.toLowerCase() === "replaygain_track_gain",
        )?.[1],
      ),
    ),
  );
// The times, in seconds, of a stream's frames as a player shows them.
const frameTimes = (file: string, stream: "v:0" | "a:0"): ReadonlyArray<number> =>
  (
    JSON.parse(
      execFileSync(
        bin("ffprobe"),
        [
          "-v",
          "error",
          "-select_streams",
          stream,
          "-show_entries",
          "frame=pts_time",
          "-of",
          "json",
          file,
        ],
        { env: { PATH: "/usr/bin:/bin", ...env }, encoding: "utf8" },
      ),
    ) as Obj
  )["frames"].map((f: Obj) => Number(f["pts_time"]));
// Each of a file's pictures as decoded, in the order shown.
const pictures = (file: string): ReadonlyArray<string> =>
  execFileSync(
    bin("ffmpeg"),
    ["-nostdin", "-v", "error", "-i", file, "-map", "0:v:0", "-f", "framemd5", "-"],
    {
      env: { PATH: "/usr/bin:/bin", ...env },
      encoding: "utf8",
    },
  )
    .split("\n")
    .filter((l) => l !== "" && !l.startsWith("#"))
    .map((l) => l.split(",").at(-1)!.trim());
// A file's first subtitle stream as SRT.
const subtitlesOf = (file: string): string =>
  execFileSync(
    bin("ffmpeg"),
    ["-nostdin", "-v", "error", "-i", file, "-map", "0:s:0", "-f", "srt", "-"],
    {
      env: { PATH: "/usr/bin:/bin", ...env },
      encoding: "utf8",
    },
  );
// That the picture and the sound start together at 0 and end together,
// and the picture's frames follow each other a frame apart, with no gap or
// repeat where a re-encoded piece meets a copied one, to the end.
const inStep = (file: string) => {
  const video = frameTimes(file, "v:0");
  const audio = frameTimes(file, "a:0");
  expect(Math.abs(video[0]! - audio[0]!)).toBeLessThan(0.03);
  expect(Math.abs(video[0]!)).toBeLessThan(0.03);
  expect(Math.abs(audio.at(-1)! - video.at(-1)!)).toBeLessThan(0.1);
  const steps = video.slice(1).map((t, i) => t - video[i]!);
  for (const step of steps) expect(Math.abs(step - 1 / 30)).toBeLessThan(0.002);
};

const SECONDS = "12";
beforeAll(async () => {
  ref = await unpackDevTool("ffmpeg", tempFolder("ffmpeg"));
  env = { ...ref.env };
  // The media a site would serve: an H.264 picture with B-frames and a
  // keyframe every 2 s, AAC and Opus sound, a VP9 picture, a WebP
  // thumbnail, and subtitles as WebVTT (rolling automatic captions), SRT
  // and ASS.
  src = tempFolder("media-src");
  const at = (f: string) => path.join(src, f);
  const picture = ["-f", "lavfi", "-i", `testsrc2=size=320x240:rate=30:duration=${SECONDS}`];
  const tone = ["-f", "lavfi", "-i", `sine=frequency=440:duration=${SECONDS}`];
  run([
    ...picture,
    "-c:v",
    "libx264",
    "-g",
    "60",
    "-bf",
    "3",
    "-pix_fmt",
    "yuv420p",
    at("picture.mp4"),
  ]);
  run([...tone, "-c:a", "aac", at("sound.m4a")]);
  // The same picture squeezed hard, as a site that already compressed it
  // well serves it: a re-encode at Automatic's quality alone spends more.
  run([...picture, "-c:v", "libx264", "-crf", "40", "-pix_fmt", "yuv420p", at("squeezed.mp4")]);
  run(["-i", at("picture.mp4"), "-i", at("sound.m4a"), "-c", "copy", at("clip.mp4")]);
  // The same in Matroska, which gives its packets no decoding time.
  run(["-i", at("clip.mp4"), "-c", "copy", at("clip.mkv")]);
  // The same starting 23 ms in, one AAC frame, picture and sound both, as a
  // part of a longer file does.  Its sound is PCM, which has no priming and
  // packets of 23 ms, so every FFmpeg writes it the same and a cut of it
  // stays within a frame of the picture.
  run([
    "-itsoffset",
    "0.023",
    "-i",
    at("picture.mp4"),
    "-itsoffset",
    "0.023",
    "-f",
    "lavfi",
    "-i",
    `sine=frequency=440:duration=${SECONDS}`,
    "-map",
    "0:v",
    "-map",
    "1:a",
    "-c:v",
    "copy",
    "-c:a",
    "pcm_s16le",
    at("starts-late.mkv"),
  ]);
  // The same starting 5 s in, as a part cut from the middle of a longer file
  // does: the container's own time counts from 5 s, and the file from its 0.
  // Its sound is PCM, as the late-start fixture's is, so a cut's sound ends
  // within 23 ms of its picture on every FFmpeg.
  run([
    "-itsoffset",
    "5",
    "-i",
    at("picture.mp4"),
    "-itsoffset",
    "5",
    "-f",
    "lavfi",
    "-i",
    `sine=frequency=440:duration=${SECONDS}`,
    "-map",
    "0:v",
    "-map",
    "1:a",
    "-c:v",
    "copy",
    "-c:a",
    "pcm_s16le",
    at("starts-5s.mkv"),
  ]);
  // The same starting 30 s in, as a part cut from the middle of a longer file
  // does: the container's own time counts from 30 s, and the file from its 0.
  // Its sound is PCM, as the 5 s one's is.
  run([
    "-itsoffset",
    "30",
    "-i",
    at("picture.mp4"),
    "-itsoffset",
    "30",
    "-f",
    "lavfi",
    "-i",
    `sine=frequency=440:duration=${SECONDS}`,
    "-map",
    "0:v",
    "-map",
    "1:a",
    "-c:v",
    "copy",
    "-c:a",
    "pcm_s16le",
    at("starts-30s.mkv"),
  ]);
  // The same with only its picture 23 ms late, which is how FFmpeg 8.1's
  // Matroska muxer writes a copy of AAC with priming: the file starts with
  // its sound, and the picture's first frame comes one AAC frame after.
  run([
    "-itsoffset",
    "0.023",
    "-i",
    at("picture.mp4"),
    "-f",
    "lavfi",
    "-i",
    `sine=frequency=440:duration=${SECONDS}`,
    "-map",
    "0:v",
    "-map",
    "1:a",
    "-c:v",
    "copy",
    "-c:a",
    "pcm_s16le",
    at("picture-late.mkv"),
  ]);
  // The same, its sound starting 1.85 s after its picture, as a site's can.
  run([
    "-i",
    at("clip.mp4"),
    "-itsoffset",
    "1.85",
    "-i",
    at("sound.m4a"),
    "-map",
    "0:v",
    "-map",
    "1:a",
    "-c",
    "copy",
    at("late.mkv"),
  ]);
  // A 4 s section from 5 s as a part's fetch leaves it: from the keyframe at
  // 4 s to 9 s.  The keyframe lands a frame or two on from the file's 0,
  // where its B-frames' delay puts it, so the file's 0 is a little before 4 s
  // into the item, which the fetch measures and says.
  run([
    "-ss",
    "4.001",
    "-t",
    "5",
    "-i",
    at("clip.mp4"),
    "-c",
    "copy",
    "-avoid_negative_ts",
    "make_zero",
    at("ranged.mp4"),
  ]);
  // The 6 s from the keyframe at 2 s as a part's fetch leaves them of an HLS
  // stream whose segments hold picture and sound together: the segments
  // joined, then cut at that keyframe.  The file starts with its sound, 50 ms
  // before the first picture shows, and not on a tick of the picture's time
  // base, 1/90000 s.
  run([
    "-i",
    at("clip.mp4"),
    "-c",
    "copy",
    "-f",
    "hls",
    "-hls_time",
    "2",
    "-hls_playlist_type",
    "vod",
    "-hls_segment_filename",
    at("together%d.ts"),
    at("together.m3u8"),
  ]);
  fs.writeFileSync(
    at("together.ts"),
    Buffer.concat([1, 2, 3].map((n) => fs.readFileSync(at(`together${n}.ts`)))),
  );
  run([
    "-ss",
    "0.051",
    "-i",
    at("together.ts"),
    "-c",
    "copy",
    "-avoid_negative_ts",
    "make_zero",
    at("ranged-together.mp4"),
  ]);
  // The same picture's every tenth frame 6 ms late, as a phone's frames come
  // at varying times; its average rate stays 30 a second, and ffprobe's own
  // base rate too.
  run([
    "-i",
    at("picture.mp4"),
    "-c",
    "copy",
    "-bsf:v",
    "setts=ts=TS+if(eq(mod(N\\,10)\\,1)\\,0.006/TB\\,0)",
    at("phone.mp4"),
  ]);
  run([...tone, "-c:a", "libopus", at("sound.webm")]);
  // Over a minute of it, for a chapter at 59.999 s.
  const long = ["-f", "lavfi", "-i", "sine=frequency=440:duration=61"];
  run([...long, "-c:a", "libopus", at("long.webm")]);
  run([...long, "-c:a", "libvorbis", at("long.ogg")]);
  // The tone dropping to a twentieth of its level 6 s in.
  run([...tone, "-af", "volume=0.05:enable='gt(t,6)'", "-c:a", "libopus", at("steps.webm")]);
  // A loud French track and a quiet English one, as a file of every language holds them.
  run([
    ...tone,
    "-f",
    "lavfi",
    "-i",
    `sine=frequency=330:duration=${SECONDS}`,
    "-filter_complex",
    "[1:a]volume=0.1[q]",
    "-map",
    "0:a",
    "-map",
    "[q]",
    "-c:a",
    "libopus",
    "-metadata:s:a:0",
    "language=fra",
    "-metadata:s:a:1",
    "language=eng",
    at("tracks.mkv"),
  ]);
  // A tone with 6 s of silence in the middle, tagged as a whole with a gain
  // that holds for none of its chapters.
  run([
    ...tone,
    "-af",
    "volume=0:enable='between(t,3,9)'",
    "-c:a",
    "flac",
    "-metadata",
    "REPLAYGAIN_TRACK_GAIN=-3.00 dB",
    at("silent-middle.flac"),
  ]);
  // Silence throughout: no loudness to measure.
  run([...tone, "-af", "volume=0", "-c:a", "flac", at("silent.flac")]);
  // AAC in fragmented MP4, as YouTube's DASH serves an M4A.
  run([
    ...tone,
    "-c:a",
    "aac",
    "-movflags",
    "+frag_keyframe+empty_moov+default_base_moof",
    at("dash.m4a"),
  ]);
  run([
    ...picture,
    "-c:v",
    "libvpx-vp9",
    "-g",
    "60",
    "-deadline",
    "realtime",
    "-b:v",
    "500k",
    at("vp9.webm"),
  ]);
  // Its part from 5 s as a fetch leaves it: Matroska has no edit list, so the
  // file holds the 1 s before the start and its 0 is the keyframe's 4 s.
  run([
    "-ss",
    "4.001",
    "-t",
    "5",
    "-i",
    at("vp9.webm"),
    "-c",
    "copy",
    "-avoid_negative_ts",
    "make_zero",
    at("ranged.webm"),
  ]);
  run([
    "-ss",
    "4.001",
    "-t",
    "5",
    "-i",
    at("sound.webm"),
    "-c",
    "copy",
    "-avoid_negative_ts",
    "make_zero",
    at("ranged-sound.webm"),
  ]);
  // HDR10 as a site serves it: the mastering display and the content light
  // level ride with the picture.
  run([
    ...picture,
    "-vf",
    "format=yuv420p10le,setparams=color_primaries=bt2020:color_trc=smpte2084:colorspace=bt2020nc",
    "-c:v",
    "libx265",
    "-pix_fmt",
    "yuv420p10le",
    "-x265-params",
    "master-display=G(8500,39850)B(6550,2300)R(35400,14600)WP(15635,16450)L(10000000,1):max-cll=1000,400",
    "-g",
    "60",
    at("hevc-hdr10.mkv"),
  ]);
  // The same 10-bit HDR picture in each of the other codecs a cut re-encodes.
  for (const [file, encoder] of [
    ["hevc-hdr.mkv", "libx265"],
    ["av1-hdr.mkv", "libsvtav1"],
    ["h264-hdr.mkv", "libx264"],
  ] as const)
    run([
      ...picture,
      "-vf",
      "format=yuv420p10le,setparams=color_primaries=bt2020:color_trc=smpte2084:colorspace=bt2020nc",
      "-c:v",
      encoder,
      "-pix_fmt",
      "yuv420p10le",
      "-g",
      "60",
      at(file),
    ]);
  // The same VP9 at 10 bits, marked HDR10 (BT.2020, PQ), as a site serves
  // an HDR stream.
  // A VP9 of an odd size, which 4:2:0 encoders refuse.
  run([
    "-f",
    "lavfi",
    "-i",
    `testsrc2=size=321x241:rate=30:duration=${SECONDS}`,
    "-c:v",
    "libvpx-vp9",
    "-pix_fmt",
    "yuv444p",
    "-deadline",
    "realtime",
    "-b:v",
    "300k",
    at("odd.webm"),
  ]);
  // `setparams` marks the frames, which the encoder and muxer carry; the
  // encoder's own colour options leave WebM's transfer unset.
  run([
    ...picture,
    "-vf",
    "format=yuv420p10le,setparams=color_primaries=bt2020:color_trc=smpte2084:colorspace=bt2020nc",
    "-c:v",
    "libvpx-vp9",
    "-profile:v",
    "2",
    "-pix_fmt",
    "yuv420p10le",
    "-deadline",
    "realtime",
    "-b:v",
    "500k",
    at("vp9-hdr.webm"),
  ]);
  run([
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=160x90:duration=1",
    "-frames:v",
    "1",
    at("thumbnail.webp"),
  ]);
  // A cover of a real one's size, more than an Ogg page holds (65,025 bytes).
  run([
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=1280x1280:duration=1",
    "-frames:v",
    "1",
    "-q:v",
    "1",
    at("cover.jpg"),
  ]);
  fs.writeFileSync(
    at("subtitle.en.vtt"),
    "WEBVTT\n\n00:00:00.000 --> 00:00:02.000\n \nhello<00:00:00.500><c> there</c>\n\n00:00:02.000 --> 00:00:02.010\nhello there\n \n\n00:00:02.010 --> 00:00:04.000\nhello there\nhow are you\n",
  );
  fs.writeFileSync(
    at("subtitle.de.srt"),
    "1\n00:00:01,000 --> 00:00:03,000\nHallo\n\n2\n00:00:07,000 --> 00:00:08,000\nWelt\n",
  );
  // Hand-written: a picture file whose bytes are no media at all.
  fs.writeFileSync(at("broken.mp4"), "not a video");
  // Hand-written, as YouTube served a trailer's English track (2026-12-16):
  // one cue whose text is a single space.
  fs.writeFileSync(at("blank.en.srt"), "1\n00:00:01,000 --> 00:00:03,000\n \n\n");
  // A delivered MP4 holding a subtitle track in MP4's own text format.
  run([
    "-i",
    at("clip.mp4"),
    "-i",
    at("subtitle.de.srt"),
    "-map",
    "0",
    "-map",
    "1",
    "-c",
    "copy",
    "-c:s",
    "mov_text",
    "-metadata:s:s:0",
    "language=ger",
    at("subbed.mp4"),
  ]);
  run(["-i", at("subbed.mp4"), "-map", "0", "-c", "copy", "-c:s", "srt", at("subbed.mkv")]);
  fs.writeFileSync(
    at("subtitle.ja.ass"),
    "[Script Info]\nScriptType: v4.00+\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Sign,Arial,30,&H0000FFFF,&H000000FF,&H00000000,&H00000000,1,0,0,0,100,100,0,0,1,2,2,8,10,10,10,1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.00,0:00:03.00,Sign,,0,0,0,,{\\an8}Sign\n",
  );
});

// A Media on the real FFmpeg, its processes run by the core's own spawner,
// which notes the step each ran for.
const scopes: Array<string> = [];
// `trial` rewrites each command before it runs.
const mediaWith = (trial: (c: Command) => Command) =>
  Effect.gen(function* () {
    const dir = yield* Effect.acquireRelease(
      Effect.sync(() => tempFolder("media-db")),
      (d) => Effect.sync(() => fs.rmSync(d, { recursive: true, force: true })),
    );
    const db = yield* openFresh(dir);
    if (db._tag !== "open") return yield* Effect.die(db.failure);
    const host = {
      ...makeHost(() => Effect.void, undefined, { mounts: fixedMounts }),
      spawner: Layer.succeed(Spawner, {
        spawn: (c) =>
          Effect.gen(function* () {
            scopes.push(yield* SpawnScope);
            return yield* makeSpawner(db.sql).spawn(trial(c));
          }),
      }),
      ensureTool: () => Effect.succeed({ _tag: "ready" as const, ref }),
      readyTool: () => Effect.succeed(ref),
    };
    return yield* makeMedia(host, {
      onProgress: () => Effect.void,
      onKey: () => Effect.void,
      stamp: now,
    });
  });

const media = mediaWith((c) => c);

const step = { task: "t1", epoch: 1, kind: "pass" } as const;
const s = (f: string) => path.join(src, f);

// How a pass ends, with the work folder it ran in.
const passEnd = (more: Partial<PassInput>, using = media) =>
  Effect.gen(function* () {
    const m = yield* using;
    const work = tempFolder("work");
    const ended = yield* Deferred.make<PassEnded>();
    const started = yield* m.pass(
      step,
      {
        files: [
          { path: s("picture.mp4"), parts: ["picture"] },
          { path: s("sound.m4a"), parts: ["sound:en"] },
        ],
        room: 0,
        made: "video",
        parts: ["picture", "sound:en"],
        languages: { "sound:en": "en" },
        container: { video: "auto" },
        bitrate: 128_000,
        work,
        ...more,
      },
      (e) => Deferred.succeed(ended, e),
    );
    expect(started).toEqual({ _tag: "started" });
    return { e: yield* Deferred.await(ended), work };
  }).pipe(Effect.scoped);
const pass = (more: Partial<PassInput>, using = media) =>
  Effect.gen(function* () {
    const { e, work } = yield* passEnd(more, using);
    if (e._tag !== "done") throw new Error(`the pass ended ${JSON.stringify(e)}`);
    // Only the output is left in the work folder.
    expect(fs.readdirSync(work)).toEqual([path.basename(e.value.path)]);
    return e.value;
  });

// Chapters at 0, 5 and 9 s of the 12 s clip, whose keyframes are every 2 s.
const chapters = [
  { start: 0, title: "Intro" },
  { start: 5_000, title: "Middle" },
  { start: 9_000, title: "End" },
];
const splitEnd = (more: Partial<SplitInput>, work = tempFolder("work")) =>
  Effect.gen(function* () {
    const m = yield* media;
    const ended = yield* Deferred.make<Ended<Split>>();
    const started = yield* m.split(
      { task: "t1", epoch: 1, kind: "split" },
      {
        path: s("clip.mp4"),
        container: "mp4",
        work,
        room: 0,
        chapters,
        duration: 12_000,
        cut: "keyframes",
        ...more,
      },
      (e) => Deferred.succeed(ended, e as Ended<Split>),
    );
    expect(started).toEqual({ _tag: "started" });
    return yield* Deferred.await(ended);
  }).pipe(Effect.scoped);
const splitInto = (more: Partial<SplitInput>) =>
  Effect.gen(function* () {
    const work = tempFolder("work");
    const e = yield* splitEnd(more, work);
    if (e._tag !== "done") throw new Error(`the split ended ${JSON.stringify(e)}`);
    // Only the chapters' files are left in the work folder.
    expect(fs.readdirSync(work).toSorted()).toEqual(
      e.value.files.map((f) => path.basename(f.path)).toSorted(),
    );
    return e.value;
  });
const seconds = (file: string) => Number(probe(file)["format"]["duration"]);

const files = (input: (work: string) => OutputInput) =>
  Effect.gen(function* () {
    const m = yield* media;
    const work = tempFolder("work");
    const ended = yield* Deferred.make<Ended<Made>>();
    const made = input(work);
    yield* m.makeOutput({ ...step, kind: "output", output: made.output }, made, (e) =>
      Deferred.succeed(ended, e),
    );
    const e = yield* Deferred.await(ended);
    if (e._tag !== "done") throw new Error(`the file ended ${JSON.stringify(e)}`);
    return e.value;
  }).pipe(Effect.scoped);

const streams = (p: Obj) =>
  (p["streams"] as ReadonlyArray<Obj>).map((x) => ({
    type: x["codec_type"],
    codec: x["codec_name"],
    ...(x["disposition"]?.["attached_pic"] === 1 ? { cover: true } : {}),
    ...(x["tags"]?.["language"] === undefined || x["codec_type"] === "video"
      ? {}
      : { language: x["tags"]["language"] }),
  }));
const chapterTitles = (p: Obj) =>
  (p["chapters"] as ReadonlyArray<Obj>).map((c) => c["tags"]?.["title"] ?? "");
// The file's tags, global or on its first stream as Ogg keeps them, by
// lower-case key.
const tags = (p: Obj): Obj =>
  Object.fromEntries(
    Object.entries({ ...p["format"]["tags"], ...p["streams"][0]?.["tags"] }).map(([k, v]) => [
      k.toLowerCase(),
      v,
    ]),
  );

const catalog = { title: "Clip", uploader: "Channel", date: "2024-05-01" };
const item = { site: "example", id: "v/1" };
// The item a file's tags name, as Media reads them back; its link keys
// `item` only when `linked`, so a key read without it is Arroxy's own tag.
const keyIn = (file: string, linked = false) =>
  Effect.scoped(
    Effect.flatMap(media, (m) =>
      m.keyOf(file, (link) => (linked && link === "https://example.test/v/1" ? item : undefined)),
    ),
  );

describe("Media with the real FFmpeg", () => {
  it.live(
    "a person's own video, song and broken file are read as the Library shows them: the thing its link names, its quality and subtitles, a song's artist and album beside its cover, and what the video says, inside it or beside it",
    () =>
      Effect.gen(function* () {
        const own = tempFolder("own");
        const at = (name: string) => path.join(own, name);
        const link = "https://example.test/v/1";
        const tag = (o: Obj) => Object.entries(o).flatMap(([k, v]) => ["-metadata", `${k}=${v}`]);
        const picture = ["-f", "lavfi", "-i", "testsrc2=size=640x360:rate=25:duration=4"];
        const sound = ["-f", "lavfi", "-i", "sine=duration=4"];
        // As yt-dlp tags one with `--embed-metadata --embed-subs`.
        run([
          ...picture,
          ...sound,
          "-i",
          s("subtitle.en.vtt"),
          ..."-t 4 -c:v libx264 -c:a aac -c:s srt -metadata:s:s:0 language=eng".split(" "),
          ...tag({ title: "Clip", artist: "Channel", date: "20240501", purl: link, comment: link }),
          at("Clip.mkv"),
        ]);
        run([
          ...sound,
          "-i",
          s("thumbnail.webp"),
          ..."-map 0 -map 1 -c:v mjpeg -c:a libmp3lame -disposition:v attached_pic".split(" "),
          ...tag({ title: "Song", artist: "Band", album: "Record", track: "3/9", date: "1999" }),
          at("Song.mp3"),
        ]);
        fs.writeFileSync(at("Broken.mp4"), "no video at all");
        const m = yield* media;
        const look = (name: string) => m.lookAt(at(name), (l) => (l === link ? item : undefined));
        const clip = yield* look("Clip.mkv");
        expect(clip).toMatchObject({
          _tag: "read",
          kind: "video",
          item: { ...item, link },
          catalog: { title: "Clip", uploader: "Channel", year: 2024 },
          holds: {
            arrived: { height: 360, videoCodec: "h264", audioCodec: "aac" },
            subtitles: [{ language: "en" }],
          },
        });
        if (clip._tag !== "read") return yield* Effect.die(clip);
        expect(clip.holds.arrived.duration).toBeCloseTo(4, 0);
        const song = yield* look("Song.mp3");
        expect(song).toMatchObject({
          _tag: "read",
          kind: "audio",
          catalog: { title: "Song", artist: "Band", album: "Record", year: 1999 },
          holds: { arrived: { audioCodec: "mp3" } },
        });
        expect(song).not.toHaveProperty("item");
        expect(yield* look("Broken.mp4")).toEqual({ _tag: "unreadable" });
        // What it says: by the subtitles inside, and by those beside it alone where there are any.
        const say = (name: string, beside: ReadonlyArray<{ file: string; language?: string }>) =>
          Effect.gen(function* () {
            const l = yield* look(name);
            const inside = l._tag === "read" ? l.holds.subtitles?.[0] : { index: 0 };
            const t = yield* m.ownText({ file: at(name), beside, inside, spoken: ["en"] });
            return t._tag === "texts"
              ? t.texts.map((x) => [x.source, x.language, x.inSpokenLanguage, ...x.lines])
              : t._tag;
          });
        // Rolling captions, whose first cue begins with a blank line, in each format a file keeps them.
        const said = [
          { at: 0, end: 2010, text: "hello there" },
          { at: 2010, end: 4000, text: "how are you" },
        ];
        const again = ["-i", at("Clip.mkv"), "-i", s("subtitle.en.vtt")];
        const kept = "-map 0:v -map 1 -c copy -metadata:s:s:0 language=eng".split(" ");
        run([...again, ...kept, "-c:s", "mov_text", at("Clip.mp4")]);
        run([...again, ...kept, at("Web.mkv")]);
        for (const name of ["Clip.mkv", "Clip.mp4", "Web.mkv"])
          expect(yield* say(name, []), name).toEqual([["file", "en", true, ...said]]);
        fs.writeFileSync(at("Clip.de.srt"), "1\n00:00:01,000 --> 00:00:02,000\n<i>Guten Tag</i>\n");
        expect(yield* say("Clip.mkv", [{ file: at("Clip.de.srt"), language: "de" }])).toEqual([
          ["file", "de", false, { at: 1000, end: 2000, text: "Guten Tag" }],
        ]);
        expect(yield* say("Broken.mp4", [])).toEqual([]);
      }).pipe(Effect.scoped),
  );

  it.live("runs FFmpeg under the pass's own step", () =>
    Effect.gen(function* () {
      scopes.length = 0;
      yield* pass({});
      expect(scopes.length).toBeGreaterThan(0);
      expect(new Set(scopes)).toEqual(new Set(["media:t1.1.pass"]));
    }),
  );

  it.live("embeds subtitles, chapters, tags and the cover into MP4", () =>
    Effect.gen(function* () {
      const out: Passed = yield* pass({
        embed: {
          subtitles: [
            { path: s("subtitle.en.vtt"), language: "en", automatic: true },
            { path: s("subtitle.de.srt"), language: "de", automatic: false },
            // MP4 takes three-letter codes alone: any other is lost, and the track can't be told.
            { path: s("subtitle.de.srt"), language: "bs", automatic: false },
          ],
          chapters: [
            { start: 0, title: "Intro" },
            { start: 6_000, title: "Main" },
          ],
          tags: { catalog, description: "About it", link: "https://example.test/v/1", item },
          cover: { path: s("thumbnail.webp") },
        },
      });
      expect(out.container).toBe("mp4");
      expect(out.embedded).toEqual({
        subtitles: [
          { language: "en", automatic: true, site: true },
          { language: "de", automatic: false, site: true },
          { language: "bs", automatic: false, site: true },
        ],
        showsSubtitles: true,
        chapters: true,
        tags: true,
        cover: true,
      });
      expect(out.notices).toEqual([]);
      const p = probe(out.path);
      expect(streams(p).filter((x) => x.type !== "data")).toEqual([
        { type: "video", codec: "h264" },
        { type: "audio", codec: "aac", language: "eng" },
        { type: "subtitle", codec: "mov_text", language: "eng" },
        { type: "subtitle", codec: "mov_text", language: "deu" },
        { type: "subtitle", codec: "mov_text", language: "bos" },
        { type: "video", codec: "mjpeg", cover: true },
      ]);
      expect(chapterTitles(p)).toEqual(["Intro", "Main"]);
      expect(tags(p)).toMatchObject({ title: "Clip", artist: "Channel", date: "2024-05-01" });
      // MP4 carries the item as its link alone.
      expect(yield* keyIn(out.path)).toBeUndefined();
      expect(yield* keyIn(out.path, true)).toEqual(item);
      expect(decodeErrors(out.path)).toBe("");
    }),
  );

  it.live(
    "makes an Automatic container Matroska for a styled track, attaching the cover, tagged with Arroxy's key",
    () =>
      Effect.gen(function* () {
        const out = yield* pass({
          embed: {
            subtitles: [{ path: s("subtitle.ja.ass"), language: "ja", automatic: false }],
            cover: { path: s("thumbnail.webp") },
            tags: { catalog, item },
          },
        });
        expect(yield* keyIn(out.path)).toEqual(item);
        expect(out.container).toBe("mkv");
        expect(out.notices).toEqual([
          { code: "container_forced", params: { container: "mkv", kind: "styled" } },
        ]);
        expect(streams(probe(out.path))).toEqual([
          { type: "video", codec: "h264" },
          { type: "audio", codec: "aac", language: "eng" },
          { type: "subtitle", codec: "ass", language: "jpn" },
          { type: "video", codec: "mjpeg", cover: true },
        ]);
      }),
  );

  it.live(
    "embeds the subtitles that hold words into Matroska with the cover, chapters and tags, leaving out a track with no words and saying so",
    () =>
      Effect.gen(function* () {
        const out = yield* pass({
          container: { video: "mkv" },
          embed: {
            subtitles: [
              { path: s("blank.en.srt"), language: "en", automatic: false },
              { path: s("subtitle.de.srt"), language: "de", automatic: false },
            ],
            chapters: [
              { start: 0, title: "Intro" },
              { start: 6_000, title: "Main" },
            ],
            tags: { catalog, item },
            cover: { path: s("thumbnail.webp") },
          },
        });
        expect(out.embedded.subtitles).toEqual([{ language: "de", automatic: false, site: true }]);
        expect(out.notices).toEqual([
          { code: "subtitle_left_out", params: { language: "en", why: "no_words" } },
        ]);
        const p = probe(out.path);
        expect(streams(p)).toEqual([
          { type: "video", codec: "h264" },
          { type: "audio", codec: "aac", language: "eng" },
          { type: "subtitle", codec: "subrip", language: "ger" },
          { type: "video", codec: "mjpeg", cover: true },
        ]);
        expect(chapterTitles(p)).toEqual(["Intro", "Main"]);
        expect(tags(p)).toMatchObject({ title: "Clip", artist: "Channel" });
      }),
  );

  // Bug: a cover FFmpeg couldn't read, as a page a site sent in a picture's
  // place, failed the whole video.
  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.live.each
  it.live.each([
    ["a page in a picture's place", (): string => "<html><body>Not found</body></html>".repeat(20)],
    [
      "a JPEG broken off before its size",
      (): Uint8Array => {
        run(["-i", s("thumbnail.webp"), "-frames:v", "1", s("whole-cover.jpg")]);
        return fs.readFileSync(s("whole-cover.jpg")).subarray(0, 100);
      },
    ],
    ["a list naming another picture", (): string => "ffconcat version 1.0\nfile picture.mp4\n"],
  ] as const)(
    "makes a video without a cover it can't read and says so, but fails a remake for its cover: %s",
    ([, bytes]) =>
      Effect.gen(function* () {
        const cover = s("unreadable.jpg");
        fs.writeFileSync(cover, bytes());
        const embed = { tags: { catalog }, cover: { path: cover } };
        const out = yield* pass({ coverOptional: true, embed });
        expect(out.embedded).toMatchObject({ tags: true, cover: false });
        expect(out.notices).toEqual([
          {
            code: "extra_not_made",
            params: {
              output: "thumbnail",
              reason: { code: "pass_failed", params: { tool: "ffmpeg", output: "thumbnail" } },
            },
          },
        ]);
        expect(streams(probe(out.path)).some((x) => x.cover === true)).toBe(false);
        expect((yield* passEnd({ embed })).e).toMatchObject({
          _tag: "failed",
          failure: { code: "pass_failed" },
        });
      }),
  );

  it.live(
    "ends a pass whose input FFmpeg can't read as that input's, with FFmpeg's words for it naming the file alone",
    () =>
      Effect.gen(function* () {
        const { e } = yield* passEnd({
          files: [
            { path: s("broken.mp4"), parts: ["picture"] },
            { path: s("sound.m4a"), parts: ["sound:en"] },
          ],
        });
        expect(e).toEqual({
          _tag: "corrupt",
          path: s("broken.mp4"),
          failure: {
            code: "pass_failed",
            params: {
              tool: "ffmpeg",
              output: "media",
              said: expect.stringMatching(
                /^broken\.mp4: .*Invalid data found when processing input$/,
              ),
            },
          },
        });
      }),
  );

  // A list of other files is told by its content, whatever the file is named.
  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.live.each's Effect.gen
  it.live.each([
    [
      "a DASH manifest",
      (to: string): string => {
        const dir = tempFolder("dash");
        const at = (f: string) => path.join(dir, f);
        run(["-i", s("picture.mp4"), "-c", "copy", "-f", "dash", at("clip.mpd")]);
        for (const f of fs.readdirSync(dir)) fs.copyFileSync(at(f), path.join(to, f));
        return "clip.mpd";
      },
    ],
    [
      "a list of files to join",
      (to: string): string => {
        fs.copyFileSync(s("picture.mp4"), path.join(to, "other.mp4"));
        fs.writeFileSync(path.join(to, "clip.ffconcat"), "ffconcat version 1.0\nfile other.mp4\n");
        return "clip.ffconcat";
      },
    ],
  ] as const)(
    "refuses a downloaded video that is really %s, and makes nothing of them",
    ([, make]) =>
      Effect.gen(function* () {
        const dir = tempFolder("list");
        const file = path.join(dir, "clip.mp4");
        fs.renameSync(path.join(dir, make(dir)), file);
        const { e } = yield* passEnd({
          files: [{ path: file, parts: ["picture"] }],
          parts: ["picture"],
        });
        expect(e).toMatchObject({ _tag: "corrupt", path: file });
      }),
  );

  // The start of a picture's file, in the container `ext` names: `share` of its bytes.
  const startOf = (ext: string, share: number) => {
    const whole = s(`whole.${ext}`);
    const cut = s(`cut-${share}.${ext}`);
    run(["-i", s("picture.mp4"), "-c", "copy", "-movflags", "+faststart", whole]);
    const bytes = fs.readFileSync(whole);
    fs.writeFileSync(cut, bytes.subarray(0, Math.floor(bytes.length * share)));
    return cut;
  };
  // Bug: FFmpeg exits 0 on a file cut short, so a merge with a whole sound
  // passed as whole, its picture stopping half way.
  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.live.each
  it.live.each([
    ["an MP4", "mp4", {}],
    ["a Matroska", "mkv", {}],
    [
      "an MP4 with a segment cut out",
      "mp4",
      {
        sponsorBlock: {
          mode: "cut",
          segments: [{ start: 1_000, end: 2_000, category: "sponsor" }],
        },
      } satisfies Partial<PassInput>,
    ],
  ] as const)(
    "ends a merge whose picture's file was cut short as that file's, though the sound is whole: %s",
    ([, ext, more]) =>
      Effect.gen(function* () {
        const cut = startOf(ext, 0.5);
        const { e } = yield* passEnd({
          files: [
            { path: cut, parts: ["picture"] },
            { path: s("sound.m4a"), parts: ["sound:en"] },
          ],
          ...more,
        });
        expect(e).toMatchObject({ _tag: "corrupt", path: cut, failure: { code: "short_output" } });
      }),
  );
  // Bug: a cut on keyframes past the place the file broke off moved back to
  // the last keyframe before it, so a small part of the video passed as all
  // that was asked.
  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.live.each
  it.live.each([
    [
      "segments cut out of an MP4, one near its end",
      "mp4",
      {
        sponsorBlock: {
          mode: "cut",
          segments: [
            { start: 10_000, end: 20_000, category: "sponsor" },
            { start: 85_000, end: 95_000, category: "outro" },
          ],
        },
      } satisfies Partial<PassInput>,
      undefined,
    ],
    [
      "a section of a Matroska fetched as a part of the video",
      "mkv",
      { section: { from: 102_000, to: 198_000, cut: "keyframes" } } satisfies Partial<PassInput>,
      100_000,
    ],
    [
      "a section of a Matroska fetched as a part of the video, cut exactly",
      "mkv",
      { section: { from: 102_000, to: 198_000, cut: "exact" } } satisfies Partial<PassInput>,
      100_000,
    ],
    [
      "a section with no end of a Matroska fetched as a part of the video, cut exactly",
      "mkv",
      { section: { from: 102_000, cut: "exact" } } satisfies Partial<PassInput>,
      100_000,
    ],
  ] as const)(
    "ends a merge whose picture's file broke off long before the end of a cut as that file's: %s",
    ([, ext, more, starts]) =>
      Effect.gen(function* () {
        const cut = s(`long-cut.${ext}`);
        const sound = s("long.m4a");
        // 100 s with a keyframe each 5 s, the data stopping before 50 s.
        const coded = "-c:v libx264 -g 50 -pix_fmt yuv420p".split(" ");
        const front = ext === "mp4" ? ["-movflags", "+faststart"] : [];
        run(["-f", "lavfi", "-i", "testsrc=s=160x90:r=10:d=100", ...coded, ...front, cut]);
        run(["-f", "lavfi", "-i", "sine=d=100", "-c:a", "aac", sound]);
        const bytes = fs.readFileSync(cut);
        fs.writeFileSync(cut, bytes.subarray(0, Math.floor(bytes.length * 0.45)));
        const { e } = yield* passEnd({
          files: [
            { path: cut, parts: ["picture"], ...(starts === undefined ? {} : { starts }) },
            { path: sound, parts: ["sound:en"], ...(starts === undefined ? {} : { starts }) },
          ],
          ...more,
        });
        expect(e).toMatchObject({ _tag: "corrupt", path: cut, failure: { code: "short_output" } });
      }),
  );
  // Bug: the chapters past the place a file broke off were left out, unsaid.
  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.live.each
  it.live.each(["keyframes", "exact"] as const)(
    "ends the split of a file that broke off before its last chapter as short, cut %s",
    (cut) =>
      Effect.gen(function* () {
        const file = s(`split-${cut}.mp4`);
        const coded = "-c:v libx264 -g 50 -pix_fmt yuv420p".split(" ");
        const picture = ["-f", "lavfi", "-i", "testsrc=s=160x90:r=10:d=100"];
        const sound = ["-f", "lavfi", "-i", "sine=d=100", "-c:a", "aac"];
        run([...picture, ...sound, ...coded, "-movflags", "+faststart", file]);
        const bytes = fs.readFileSync(file);
        fs.writeFileSync(file, bytes.subarray(0, Math.floor(bytes.length * 0.45)));
        const e = yield* splitEnd({
          path: file,
          cut,
          duration: 100_000,
          chapters: [0, 20_000, 80_000].map((start) => ({ start, title: String(start) })),
        });
        expect(e).toMatchObject({ _tag: "failed", failure: { code: "short_output" } });
      }),
  );
  // Bug: the length asked counted the part of the file before the section, up
  // to a keyframe's distance, or past the file's end, so a whole file read as short.
  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.live.each
  it.live.each([
    ["no end", undefined],
    ["an end past the video's", 250_000],
  ] as const)(
    "makes an exact section with %s from a file fetched as a part of the video",
    ([, to]) =>
      Effect.gen(function* () {
        const starts = 100_000;
        const { e } = yield* passEnd({
          files: [
            { path: s("picture.mp4"), parts: ["picture"], starts },
            { path: s("sound.m4a"), parts: ["sound:en"], starts },
          ],
          section: { from: starts + 1_500, ...(to === undefined ? {} : { to }), cut: "exact" },
        });
        expect(e._tag).toBe("done");
      }),
  );
  it.live("makes a merge whose picture's file lacks its last frame, beside a shorter sound", () =>
    Effect.gen(function* () {
      const sound = s("shorter.m4a");
      run(["-i", s("sound.m4a"), "-t", "8", "-c", "copy", sound]);
      const { e } = yield* passEnd({
        files: [
          { path: startOf("mkv", 0.999), parts: ["picture"] },
          { path: sound, parts: ["sound:en"] },
        ],
      });
      expect(e._tag).toBe("done");
    }),
  );

  it.live("keeps a set MP4, dropping the styles of an ASS track", () =>
    Effect.gen(function* () {
      const out = yield* pass({
        container: { video: "mp4" },
        embed: { subtitles: [{ path: s("subtitle.ja.ass"), language: "ja", automatic: false }] },
      });
      expect(out.container).toBe("mp4");
      expect(out.notices).toEqual([
        { code: "styles_dropped", params: { container: "mp4", language: "ja" } },
      ]);
      expect(streams(probe(out.path)).map((x) => x.codec)).toEqual(["h264", "aac", "mov_text"]);
    }),
  );

  it.each(["m4a", "mp3", "opus", "flac"] as const)(
    "embeds the cover and tags into %s audio, Arroxy's key among them, or only the item's link in M4A",
    (audio) =>
      Effect.gen(function* () {
        const out = yield* pass({
          files: [{ path: s("sound.webm"), parts: ["sound:en"] }],
          made: "audio",
          parts: ["sound:en"],
          container: { audio },
          embed: {
            tags: {
              catalog: { ...catalog, artist: "Band", album: "LP", track: 2 },
              link: "https://example.test/v/1",
              item,
            },
            cover: { path: s("thumbnail.webp") },
            chapters: [{ start: 0, title: "Only" }],
          },
        });
        expect(out.container).toBe(audio);
        expect(out.embedded).toMatchObject({ tags: true, cover: true });
        const p = probe(out.path);
        expect(streams(p).filter((x) => x.cover === true)).toHaveLength(1);
        expect(tags(p)).toMatchObject({
          title: "Clip",
          artist: "Band",
          album: "LP",
          comment: "https://example.test/v/1",
        });
        expect(yield* keyIn(out.path, audio === "m4a")).toEqual(item);
        expect(decodeErrors(out.path)).toBe("");
      }).pipe(Effect.scoped, Effect.runPromise),
  );

  // FFmpeg reads several values as one or as the first alone, so what a
  // player finds is checked in the file's own bytes: Vorbis comments one
  // after another with their lengths, ID3v2.4's NUL between values, and an
  // MP4 item's `data` boxes.  The cover fills several Ogg pages beside them,
  // and FFmpeg's decoder says when a page's checksum is wrong.
  const comment = (name: string) => {
    const text = Buffer.from(`ARTISTS=${name}`);
    const length = Buffer.alloc(4);
    length.writeUInt32LE(text.length);
    return Buffer.concat([length, text]);
  };
  const box = (name: string) => {
    const text = Buffer.from(name);
    const head = Buffer.from("\0\0\0\0data\0\0\0\x01\0\0\0\0", "latin1");
    head.writeUInt32BE(head.length + text.length);
    return Buffer.concat([head, text]);
  };
  const names = ["Ana", "Björn, Jr."];
  const comments = Buffer.concat(names.map(comment));
  const byBoth = { catalog: { title: "Clip", artist: "Ana, Björn\uff0c Jr.", artists: names } };
  const song = (audio: string, cover: boolean): Partial<PassInput> => ({
    files: [{ path: s("sound.webm"), parts: ["sound:en"] }],
    made: "audio",
    parts: ["sound:en"],
    container: { audio },
    loudness: "tags",
    embed: {
      tags: byBoth,
      ...(cover ? { cover: { path: s("cover.jpg") } } : {}),
    },
  });
  it.each([
    ["flac", true, comments],
    ["opus", true, comments],
    ["ogg", true, comments],
    ["mp3", false, Buffer.from("ARTISTS\0Ana\0Björn, Jr.\0")],
    ["m4a", true, Buffer.concat(names.map(box))],
    // ID3v2.3, which a cover brings, can't hold several: the line alone.
    ["mp3", true, undefined],
  ] as const)(
    "writes each artist of a song by itself into %s audio, beside the line shown (with a cover: %s)",
    (audio, cover, bytes) =>
      Effect.gen(function* () {
        const out = yield* pass(song(audio, cover));
        expect(out.container).toBe(audio);
        const file = fs.readFileSync(out.path);
        expect(file.includes(bytes ?? "ARTISTS")).toBe(bytes !== undefined);
        // Nor as ID3v2.3 writes a name that isn't ASCII, nor still in one value.
        expect(file.includes(Buffer.from("ARTISTS", "utf16le"))).toBe(false);
        expect(file.includes("Ana\x1f")).toBe(false);
        expect(tags(probe(out.path))).toMatchObject({
          title: "Clip",
          artist: "Ana, Björn\uff0c Jr.",
        });
        expect(decodeErrors(out.path)).toBe("");
      }).pipe(Effect.scoped, Effect.runPromise),
  );

  // FFmpeg neither writes an MP3's URL frame nor carries one into a copy, so
  // it is read in the file's own bytes: no description, then the link, in
  // either version of the tag, which a cover picks.
  const urlIn = (file: string): unknown => {
    const bytes = fs.readFileSync(file);
    if (!file.endsWith(".mp3")) return tags(probe(file))["url"];
    const at = bytes.indexOf("WXXX");
    if (at < 0) return undefined;
    // A size under 128 reads the same in both versions.
    const body = bytes.subarray(at + 10, at + 10 + bytes.readUInt32BE(at + 4));
    expect(bytes.indexOf("WXXX", at + 1)).toBe(-1);
    return body.subarray(0, 2).equals(Buffer.alloc(2)) ? body.toString("latin1", 2) : body;
  };
  it.each([
    ["flac", true],
    ["opus", true],
    ["ogg", false],
    ["mp3", true],
    ["mp3", false],
  ] as const)(
    "a song's page is its URL in %s (with a cover: %s), beside its words, its cover and its comment, in a remake and in each chapter's file too, and in none made with tags off",
    (audio, cover) =>
      Effect.gen(function* () {
        const link = "https://example.test/v/1";
        const words = path.join(tempFolder("words"), "words.lrc");
        fs.writeFileSync(words, "[00:01.00]Рядок ü\n");
        const { embed, ...rest } = song(audio, cover);
        const linked = { ...embed, tags: { ...byBoth, link, item } };
        const out = yield* pass({ ...rest, embed: linked, lyrics: { path: words } });
        const whole = (file: string) => {
          expect(urlIn(file)).toBe(link);
          const p = probe(file);
          const got = tags(p);
          expect(got).toMatchObject({ title: "Clip", comment: link });
          expect(Object.entries(got).filter(([k]) => k.startsWith("lyrics"))).toHaveLength(1);
          expect(streams(p).filter((x) => x.cover === true)).toHaveLength(cover ? 1 : 0);
          expect(decodeErrors(file)).toBe("");
        };
        whole(out.path);

        const kept = path.join(path.dirname(words), `kept.${audio}`);
        fs.copyFileSync(out.path, kept);
        const again = { ...rest, files: [{ path: kept, parts: ["sound:en"] }], own: {} };
        whole((yield* pass({ ...again, embed: linked })).path);

        const parts = yield* splitInto({ path: kept, container: audio });
        expect(parts.files.map((f) => urlIn(f.path))).toEqual(chapters.map(() => link));

        // Ogg's sound track brings its tags with it even then.
        if (audio !== "flac" && audio !== "mp3") return;
        const bare = yield* pass({ ...again, embed: {} });
        expect(fs.readFileSync(bare.path).includes("example.test")).toBe(false);

        // Known by its URL once its owner writes a comment of their own.
        const edited = path.join(path.dirname(words), `edited.${audio}`);
        const text = fs.readFileSync(kept).toString("latin1");
        fs.writeFileSync(
          edited,
          text.replace(/(comment[=\0])https/i, "$1xxxxx").replace("ARROXY_ITEM", "ARROXY_ITEX"),
          "latin1",
        );
        expect(yield* keyIn(edited, true)).toEqual(item);
      }).pipe(Effect.scoped, Effect.runPromise),
  );

  // Bug: every such video was written to its drive a second time.
  it.live(
    "gives an MP4 video of several artists the line shown, and each by itself only with loudness tags, which write it a second time anyway",
    () =>
      Effect.gen(function* () {
        for (const loudness of [undefined, "tags"] as const) {
          const out = yield* pass({
            container: { video: "mp4" },
            ...(loudness === undefined ? {} : { loudness }),
            embed: { tags: byBoth },
          });
          expect(out.container).toBe("mp4");
          const got = tags(probe(out.path));
          expect(got["artist"]).toBe("Ana, Björn\uff0c Jr.");
          expect(got["replaygain_track_gain"] !== undefined).toBe(loudness === "tags");
          expect(fs.readFileSync(out.path).includes(Buffer.concat(names.map(box)))).toBe(
            loudness === "tags",
          );
        }
      }),
  );

  // Ogg keeps a file's tags on its sound track, where FFmpeg lets them win
  // over any it is given for the file.
  it.each(["mp3", "flac", "ogg", "opus", "m4a"])(
    "keeps a sound file's own album, number and date in %s, fills in its blank title and never leaves an address as its artist",
    (audio) =>
      Effect.gen(function* () {
        const codec = { ogg: "libvorbis", opus: "libopus", m4a: "aac" }[audio];
        const address = "me@example.com";
        const had = ["title= ", "album=Own", "track=3/12", "date=1977"];
        had.push(`artist=${address}`, `album_artist=${address}`);
        const file = path.join(tempFolder("own"), `own.${audio}`);
        run([
          "-i",
          s("sound.webm"),
          ...(codec === undefined ? [] : ["-c:a", codec]),
          ...had.flatMap((t) => ["-metadata", t]),
          file,
        ]);
        const tagged = (catalog: Catalog) =>
          Effect.map(
            pass({
              files: [{ path: file, parts: ["sound:en"] }],
              made: "audio",
              parts: ["sound:en"],
              container: { audio },
              embed: { tags: { catalog } },
            }),
            (out) => {
              const got = tags(probe(out.path));
              return ["title", "artist", "album_artist", "album", "track", "date"].map(
                (k) => got[k],
              );
            },
          );
        const page = { title: "Page", album: "Else", track: 9, date: "2024-05-01" };
        expect(yield* tagged({ ...page, artist: "Ana" })).toEqual([
          "Page",
          "Ana",
          "Ana",
          "Own",
          "3/12",
          "1977",
        ]);
        expect(yield* tagged({ ...page, uploader: address })).toEqual([
          "Page",
          undefined,
          undefined,
          "Own",
          "3/12",
          "1977",
        ]);
      }).pipe(Effect.scoped, Effect.runPromise),
  );

  // Bug: the list of artists an Opus file came with was taken out.  Several,
  // each by itself, would come out joined, which no player reads right.
  it("leaves the tags an Opus sound came with as they are where tags are off, but never its artists joined into one", () =>
    Effect.gen(function* () {
      const file = path.join(tempFolder("own"), "own.opus");
      const had = { title: "Turning", artist: "me@example.com", ARTISTS: "Ana", album: "Own" };
      run([
        "-i",
        s("sound.webm"),
        ...Object.entries(had).flatMap(([k, v]) => ["-metadata", `${k}=${v}`]),
        file,
      ]);
      const out = yield* pass({
        files: [{ path: file, parts: ["sound:en"] }],
        made: "audio",
        parts: ["sound:en"],
        container: { audio: "opus" },
        embed: { cover: { path: s("cover.jpg") } },
      });
      expect(probe(out.path).streams[0].tags).toMatchObject(had);
      const several = yield* pass(song("opus", false));
      const again = yield* pass({
        files: [{ path: several.path, parts: ["sound:en"] }],
        own: {},
        made: "audio",
        parts: ["sound:en"],
        container: { audio: "opus" },
        embed: { cover: { path: s("cover.jpg") } },
      });
      const { artist, ARTISTS } = probe(again.path).streams[0].tags;
      expect([artist, ARTISTS]).toEqual(["Ana, Björn\uff0c Jr.", undefined]);
    }).pipe(Effect.scoped, Effect.runPromise));

  // Bug: each remake wrote the description into the comment once more.
  it("remakes an Opus sound with its comment as it was, the description in it once", () =>
    Effect.gen(function* () {
      const file = path.join(tempFolder("own"), "own.opus");
      run(["-i", s("sound.webm"), "-metadata", "comment=From the board", file]);
      const description = "Two lines.\nOf words.";
      const link = "https://a.test/p";
      const remake = (from: string) =>
        pass({
          files: [{ path: from, parts: ["sound:en"] }],
          own: {},
          made: "audio",
          parts: ["sound:en"],
          container: { audio: "opus" },
          embed: { tags: { catalog, description, link } },
        });
      for (const [from, parts] of [
        [file, ["From the board", description]],
        [s("sound.webm"), [description, link]],
      ] as const) {
        const once = yield* remake(from);
        const twice = yield* remake(once.path);
        // ffprobe joins them, in FFmpeg's order.
        for (const out of [once, twice])
          expect(tags(probe(out.path))["comment"].split(";").toSorted()).toEqual(parts.toSorted());
      }
    }).pipe(Effect.scoped, Effect.runPromise));

  // Bug: Ogg's chapters all had the whole file's title and number.
  it.live(
    "splits Opus sound into files titled and numbered as chapters, by the whole's artist",
    () =>
      Effect.gen(function* () {
        const whole = yield* pass({
          files: [{ path: s("sound.webm"), parts: ["sound:en"] }],
          made: "audio",
          parts: ["sound:en"],
          container: { audio: "opus" },
          embed: { tags: { catalog: { title: "Clip", artist: "Ana", track: 9 } } },
        });
        const out = yield* splitInto({ path: whole.path, container: "opus", tracks: {} });
        expect(
          out.files.map((f) => {
            const t = tags(probe(f.path));
            return [t["title"], t["track"], t["artist"]];
          }),
        ).toEqual(chapters.map((c, i) => [c.title, String(i + 1), "Ana"]));
      }),
  );

  // A chapter's file starts from the whole one's tags, of which FFmpeg reads
  // several artists as one value or as the first alone.
  it.each([
    ["flac", true],
    ["m4a", true],
    ["opus", false],
  ] as const)(
    "splits %s audio that has each artist by itself into files with the line shown, never with some of the artists (with a cover: %s)",
    (audio, cover) =>
      Effect.gen(function* () {
        const { path: whole } = yield* pass(song(audio, cover));
        const parts = yield* splitInto({ path: whole, container: audio });
        expect(
          parts.files.map((f) => [
            tags(probe(f.path))["artist"],
            fs.readFileSync(f.path).includes("ARTISTS"),
          ]),
        ).toEqual(chapters.map(() => ["Ana, Björn\uff0c Jr.", false]));
      }).pipe(Effect.scoped, Effect.runPromise),
  );

  // FFmpeg reads an MP3's lyrics frame and writes none: words it carries go to
  // a frame no player shows, in either version of the tag, which a cover picks.
  it.each([
    ["flac", true, "timed"],
    ["opus", true, "timed"],
    ["ogg", false, "timed"],
    ["m4a", true, "plain"],
    ["mp3", true, "plain"],
    ["mp3", false, "plain"],
  ] as const)(
    "a song's words are its lyrics in %s (with a cover: %s), %s, through a remake too, and gone once taken out",
    (audio, cover, form) =>
      Effect.gen(function* () {
        // Made up; the second line is no Latin-1, and the whole is long
        // enough to go through a file of FFmpeg's.
        const lines = Array.from({ length: 300 }, (_, i) => [`Line ${i}`, `Рядок ü ${i}`]).flat();
        const lrc = lines
          .map(
            (l, i) => `[00:0${Math.floor(i / 100) % 10}.${String(i % 100).padStart(2, "0")}]${l}`,
          )
          .join("\n");
        const wanted = form === "timed" ? lrc : lines.join("\n");
        const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "words-")), "words.lrc");
        fs.writeFileSync(file, `${lrc}\n`);
        const read = (at: string) =>
          Object.entries(tags(probe(at))).filter(([k]) => /lyrics|xxx/i.test(k));
        const isWords = (at: string) => {
          const [first, ...more] = read(at);
          expect(more).toEqual([]);
          expect(first?.[0]).toMatch(/^lyrics/i);
          expect(String(first?.[1]).trim()).toBe(wanted);
          expect(fs.readFileSync(at).includes("USLT")).toBe(audio === "mp3");
          expect(tags(probe(at))["title"]).toBe("Clip");
          expect(decodeErrors(at)).toBe("");
        };
        const out = yield* pass({ ...song(audio, cover), lyrics: { path: file } });
        isWords(out.path);
        const kept = path.join(path.dirname(file), `kept.${audio}`);
        fs.copyFileSync(out.path, kept);
        const again = {
          ...song(audio, cover),
          files: [{ path: kept, parts: ["sound:en"] }],
          own: {},
        };
        isWords((yield* pass(again)).path);
        expect(read((yield* pass({ ...again, lyrics: "left_out" })).path)).toEqual([]);
      }).pipe(Effect.scoped, Effect.runPromise),
  );

  // Bug: FFmpeg's own Ogg writer rounded a chapter start's seconds up from 500 ms on, so a
  // chapter at 3.7 s was written at 4.7 s.  Opus and Vorbis are both Ogg's.
  it.each([
    ["opus", "long.webm", "opus"],
    ["ogg", "long.ogg", "vorbis"],
  ] as const)("places a chapter of %s audio at the millisecond it starts", (audio, from, codec) =>
    Effect.gen(function* () {
      const starts = [0, 499, 500, 3_700, 59_999];
      // A title with what FFMETADATA escapes and a non-ASCII letter comes out as written.
      const title = (start: number) => (start === 3_700 ? "Ä = b; #c" : `At ${start}`);
      const out = yield* pass({
        files: [{ path: s(from), parts: ["sound:en"] }],
        made: "audio",
        parts: ["sound:en"],
        container: { audio },
        embed: {
          chapters: starts.map((start) => ({ start, title: title(start) })),
          tags: { catalog },
          cover: { path: s("thumbnail.webp") },
        },
      });
      expect(out.container).toBe(audio);
      expect(out.embedded).toMatchObject({ chapters: true, tags: true, cover: true });
      const p = probe(out.path);
      expect(streams(p).filter((x) => x.type === "audio")[0]?.codec).toBe(codec);
      expect(
        (p["chapters"] as ReadonlyArray<Obj>).map((c) => [c["tags"]["title"], c["start_time"]]),
      ).toEqual(starts.map((start) => [title(start), (start / 1000).toFixed(6)]));
      expect(tags(p)).toMatchObject({ title: "Clip" });
      expect(streams(p).filter((x) => x.cover === true)).toHaveLength(1);
      expect(decodeErrors(out.path)).toBe("");
    }).pipe(Effect.scoped, Effect.runPromise),
  );

  // The tone's track gain to ReplayGain's −18 LUFS, in the container's own
  // tags, the sound not adjusted.
  it.each([
    ["mp3", "replaygain_track_gain"],
    ["flac", "replaygain_track_gain"],
    ["opus", "r128_track_gain"],
  ] as const)("tags a %s file's track gain from its measured loudness", (audio, key) =>
    Effect.gen(function* () {
      const before = loudnessOfFile(s("sound.webm"))!;
      const out = yield* pass({
        files: [{ path: s("sound.webm"), parts: ["sound:en"] }],
        made: "audio",
        parts: ["sound:en"],
        container: { audio },
        loudness: "tags",
      });
      const gain = Number.parseFloat(String(tags(probe(out.path))[key]));
      expect(gain).toBeCloseTo(
        audio === "opus" ? (-23 - before.integrated) * 256 : -18 - before.integrated,
        audio === "opus" ? -1 : 1,
      );
      // Not adjusted: only a lossy encode's own change, under 1 LU.
      expect(Math.abs(loudnessOfFile(out.path)!.integrated - before.integrated)).toBeLessThan(1);
    }).pipe(Effect.scoped, Effect.runPromise),
  );

  // FFmpeg can't write MP4's freeform items, so Arroxy adds them after its
  // pass, which moves the sample data that faststart put after `moov`.
  it.live(
    "tags an M4A's track gain as the freeform items its players read, the sound as it was, and says the file holds them",
    () =>
      Effect.gen(function* () {
        const before = loudnessOfFile(s("dash.m4a"))!;
        const out = yield* pass({
          files: [{ path: s("dash.m4a"), parts: ["sound:en"] }],
          made: "audio",
          parts: ["sound:en"],
          container: { audio: "m4a" },
          loudness: "tags",
        });
        expect(out.container).toBe("m4a");
        expect(out.notices).toEqual([]);
        expect(out.embedded.loudness).toBe(true);
        const p = probe(out.path);
        expect(Number.parseFloat(String(tags(p)["replaygain_track_gain"]))).toBeCloseTo(
          -18 - before.integrated,
          1,
        );
        expect(tags(p)["replaygain_track_peak"]).toBeDefined();
        expect(streams(p).map((x) => x.codec)).toEqual(["aac"]);
        expect(decodeErrors(out.path)).toBe("");
        expect(Math.abs(loudnessOfFile(out.path)!.integrated - before.integrated)).toBeLessThan(
          0.1,
        );
      }),
  );

  // A remake with embedding tags off, of a file that already holds the
  // tags: measured again, in the new container's form, the old form gone.
  it.live(
    "a remake of an MP3 with loudness tags into Opus, embedding tags off, holds them as Opus's track gain only",
    () =>
      Effect.gen(function* () {
        const made = yield* pass({
          files: [{ path: s("dash.m4a"), parts: ["sound:en"] }],
          made: "audio",
          parts: ["sound:en"],
          container: { audio: "mp3" },
          loudness: "tags",
        });
        expect(made.embedded.loudness).toBe(true);
        const before = loudnessOfFile(made.path)!;
        const out = yield* pass({
          files: [{ path: made.path, parts: ["sound:en"] }],
          made: "audio",
          parts: ["sound:en"],
          container: { audio: "opus" },
          loudness: "tags",
          embed: {},
        });
        expect(out.embedded.loudness).toBe(true);
        const held = tags(probe(out.path));
        expect(Number.parseFloat(String(held["r128_track_gain"]))).toBeCloseTo(
          (-23 - before.integrated) * 256,
          -1,
        );
        expect(held).not.toHaveProperty("replaygain_track_gain");
      }),
  );

  // Opus can't go into M4A as copied, so it is converted to AAC: adjusted,
  // and so given no freeform items either.
  // Bug: the whole download's loudness was measured, whatever the pass keeps.
  it.live("measures only the stretch a section keeps for its track gain", () =>
    Effect.gen(function* () {
      const out = yield* pass({
        files: [{ path: s("steps.webm"), parts: ["sound:en"] }],
        made: "audio",
        parts: ["sound:en"],
        container: { audio: "opus" },
        loudness: "tags",
        section: { from: 7_000, to: 11_000, cut: "keyframes" },
      });
      const kept = loudnessOfFile(out.path)!.integrated;
      // The whole file is far louder than the quiet part kept.
      expect(loudnessOfFile(s("steps.webm"))!.integrated - kept).toBeGreaterThan(5);
      expect(Number(tags(probe(out.path))["r128_track_gain"]) / 256).toBeCloseTo(-23 - kept, 0);
    }),
  );

  // Bug: the first track's loudness was measured, and its gain applied to
  // every track of the file.
  it.live("tags each sound track of a Matroska file with its own track gain", () =>
    Effect.gen(function* () {
      const out = yield* pass({
        files: [{ path: s("tracks.mkv"), parts: ["sound:fr", "sound:en"] }],
        made: "audio",
        parts: ["sound:fr", "sound:en"],
        languages: { "sound:fr": "fr", "sound:en": "en" },
        container: { audio: "mkv" },
        loudness: "tags",
      });
      const [fr, en] = trackGains(probe(out.path));
      expect(fr).toBeCloseTo(-18 - loudnessOfTrack(out.path, 0)!.integrated, 0);
      expect(en).toBeCloseTo(-18 - loudnessOfTrack(out.path, 1)!.integrated, 0);
      // The English track is 20 dB quieter than the French one.
      expect(en! - fr!).toBeGreaterThan(18);
      expect(out.notices).toEqual([]);
    }),
  );

  // Bug: YouTube gives Hebrew as `iw`, its old ISO 639-1 code, and
  // each sound file came marked as its own default.
  it.live(
    "names every sound track's language in the file, an old code's too, and makes only the first the default",
    () =>
      Effect.gen(function* () {
        const out = yield* pass({
          files: [
            { path: s("picture.mp4"), parts: ["picture"] },
            { path: s("sound.m4a"), parts: ["sound:en"] },
            { path: s("dash.m4a"), parts: ["sound:iw"] },
          ],
          parts: ["picture", "sound:en", "sound:iw"],
          languages: { "sound:en": "en", "sound:iw": "iw" },
          container: { video: "mp4" },
        });
        const p = probe(out.path);
        const sounds = (p["streams"] as ReadonlyArray<Obj>).filter(
          (x) => x["codec_type"] === "audio",
        );
        expect(sounds.map((x) => [x["tags"]?.["language"], x["disposition"]?.["default"]])).toEqual(
          [
            ["eng", 1],
            ["heb", 0],
          ],
        );
      }),
  );

  it.live("adjusts each converted sound track to the target by its own loudness", () =>
    Effect.gen(function* () {
      const out = yield* pass({
        files: [{ path: s("tracks.mkv"), parts: ["sound:fr", "sound:en"] }],
        made: "audio",
        parts: ["sound:fr", "sound:en"],
        languages: { "sound:fr": "fr", "sound:en": "en" },
        container: { audio: "m4a" },
        loudness: "adjust",
      });
      for (const n of [0, 1]) expect(loudnessOfTrack(out.path, n)!.integrated).toBeCloseTo(-18, -1);
    }),
  );

  // MP4's freeform items are the file's, not a track's.
  it.live(
    "tags a file of several sound tracks in M4A nowhere, with a notice, and says it holds none",
    () =>
      Effect.gen(function* () {
        const out = yield* pass({
          files: [{ path: s("tracks.mkv"), parts: ["sound:fr", "sound:en"] }],
          made: "audio",
          parts: ["sound:fr", "sound:en"],
          languages: { "sound:fr": "fr", "sound:en": "en" },
          container: { audio: "m4a" },
          loudness: "tags",
        });
        expect(tags(probe(out.path))["replaygain_track_gain"]).toBeUndefined();
        expect(out.notices).toContainEqual({
          code: "loudness_not_tagged",
          params: { container: "m4a" },
        });
        expect(out.embedded.loudness).toBe(false);
        // Asked for and not written, unlike a sound it adjusted.
        expect(out.embedded).toMatchObject({ loudnessNotTagged: true });
      }),
  );

  // Bug: it was marked as tags its container couldn't hold, so a remake into
  // another container offered to change it, changing nothing.
  it.live(
    "marks a sound too quiet to measure neither tagged nor as tags its file couldn't hold",
    () =>
      Effect.gen(function* () {
        const out = yield* pass({
          files: [{ path: s("silent.flac"), parts: ["sound:en"] }],
          made: "audio",
          parts: ["sound:en"],
          container: { audio: "flac" },
          loudness: "tags",
        });
        expect(out.embedded.loudness).toBe(false);
        expect(out.embedded).not.toHaveProperty("loudnessNotTagged");
      }),
  );

  it.live(
    "adjusts a sound converted into M4A, adding no loudness items and saying it holds none",
    () =>
      Effect.gen(function* () {
        const out = yield* pass({
          files: [{ path: s("sound.webm"), parts: ["sound:en"] }],
          made: "audio",
          parts: ["sound:en"],
          container: { audio: "m4a" },
          loudness: "adjust",
        });
        expect(out.container).toBe("m4a");
        expect(Math.abs(loudnessOfFile(out.path)!.integrated + 18)).toBeLessThan(1);
        expect(tags(probe(out.path))["replaygain_track_gain"]).toBeUndefined();
        expect(out.embedded.loudness).toBe(false);
        expect(out.embedded).not.toHaveProperty("loudnessNotTagged");
      }),
  );

  it.live("adjusts a converted sound to −18 LUFS, leaving no tags to even it twice", () =>
    Effect.gen(function* () {
      const out = yield* pass({
        files: [{ path: s("sound.webm"), parts: ["sound:en"] }],
        made: "audio",
        parts: ["sound:en"],
        container: { audio: "mp3" },
        loudness: "adjust",
      });
      expect(Math.abs(loudnessOfFile(out.path)!.integrated + 18)).toBeLessThan(1);
      expect(tags(probe(out.path))["replaygain_track_gain"]).toBeUndefined();
    }),
  );

  // The thumbnail is 160×90: square, 90×90 (the arg test pins the middle).
  it.live("crops the cover inside an audio file square", () =>
    Effect.gen(function* () {
      const out = yield* pass({
        files: [{ path: s("sound.webm"), parts: ["sound:en"] }],
        made: "audio",
        parts: ["sound:en"],
        container: { audio: "m4a" },
        embed: { cover: { path: s("thumbnail.webp"), square: true } },
      });
      expect(out.embedded).toMatchObject({ cover: true });
      const cover = (probe(out.path)["streams"] as ReadonlyArray<Obj>).find(
        (x) => x["disposition"]?.["attached_pic"] === 1,
      );
      expect([cover?.["width"], cover?.["height"]]).toEqual([90, 90]);
    }),
  );

  // Segments off the keyframes (every 2 s), cut so no frame of them shows
  // and none repeats where the kept stretches meet: 0–2 s and 4–10 s kept,
  // the end after the second lost, since no keyframe follows it.
  const segments = [
    { start: 2_500, end: 3_500, category: "sponsor" },
    { start: 10_200, end: 10_400, category: "outro" },
  ];
  it.each([
    ["a merged picture and sound", undefined],
    ["a delivered file, for Cut again", "clip.mp4"],
    ["a delivered MKV that starts 23 ms in", "starts-late.mkv"],
    ["a delivered MKV whose picture starts 23 ms after its sound", "picture-late.mkv"],
  ] as const)(
    "cuts SponsorBlock's segments out of %s on keyframes, shifting the chapters",
    (_, from) =>
      Effect.gen(function* () {
        const out = yield* pass({
          ...(from === undefined
            ? {}
            : { files: [{ path: s(from), parts: ["picture", "sound:en"] }] }),
          embed: {
            chapters: [
              { start: 0, title: "A" },
              { start: 6_000, title: "B" },
            ],
          },
          sponsorBlock: { mode: "cut", segments },
        });
        // The kept stretches moved onto the keyframes: 0–2 s and 4–10 s.
        const kept = [
          { from: 0, to: 2_000 },
          { from: 4_000, to: 10_000 },
        ];
        expect(out.cut).toEqual({ segments, kept });
        const p = probe(out.path);
        const picture = frameTimes(out.path, "v:0");
        expect(picture).toHaveLength(240);
        // Within a frame of the picture's end, the sound's, whatever the container tags.
        expect(Math.abs(frameTimes(out.path, "a:0").at(-1)! - picture.at(-1)!)).toBeLessThan(0.05);
        expect(
          (p["chapters"] as ReadonlyArray<Obj>).map((c) => [
            c["tags"]["title"],
            Number(c["start_time"]),
          ]),
        ).toEqual([
          ["A", 0],
          ["B", 4],
        ]);
        expect(decodeErrors(out.path)).toBe("");
        // The subtitle files beside it are cut as the picture was, not as
        // the segments asked: "Welt", at 7 s, lands at 5 s.
        const beside = yield* files((work) => ({
          output: "subtitles",
          tracks: [
            { path: s("subtitle.de.srt"), part: "subtitle:de", language: "de", automatic: false },
          ],
          format: "srt",
          kept,
          work,
        }));
        expect(fs.readFileSync(beside.files[0]!.path, "utf8")).toBe(
          "1\n00:00:01,000 --> 00:00:02,000\nHallo\n\n2\n00:00:05,000 --> 00:00:06,000\nWelt\n",
        );
      }).pipe(Effect.scoped, Effect.runPromise),
  );

  // SponsorBlock's cut follows the one cut choice.
  it.live("cuts SponsorBlock's segments out of H.264 exactly, every join in step", () =>
    Effect.gen(function* () {
      const out = yield* pass({ sponsorBlock: { mode: "cut", segments, cut: "exact" } });
      expect(out.cut).toMatchObject({
        segments,
        kept: [{ from: 0, to: 2_500 }, { from: 3_500, to: 10_200 }, { from: 10_400 }],
      });
      const video = (probe(out.path)["streams"] as ReadonlyArray<Obj>).find(
        (x) => x["codec_type"] === "video",
      )!;
      expect(video["codec_name"]).toBe("h264");
      // 2.5 + 6.7 + 1.6 s at 30 frames a second.
      expect(frameTimes(out.path, "v:0")).toHaveLength(324);
      expect(decodeErrors(out.path)).toBe("");
      inStep(out.path);
    }),
  );

  // Frames fall at multiples of 1/30 s; an exact cut keeps those from its
  // start up to before its end, whatever the times asked.
  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.live.each's Effect.gen
  it.live.each([
    [1_100, 5_100],
    [1_067, 5_067],
    [1_066, 5_100],
    [1_034, 5_034],
    [1_033, 5_033],
    [1_999, 6_001],
    [2_001, 4_001],
  ] as const)("cuts an H.264 section from %i to %i ms exactly, to the frame", ([from, to]) =>
    Effect.gen(function* () {
      const out = yield* pass({
        files: [{ path: s("clip.mp4"), parts: ["picture", "sound:en"] }],
        section: { from, to, cut: "exact" },
      });
      expect(frameTimes(out.path, "v:0")).toHaveLength(
        Math.ceil((to * 3) / 100) - Math.ceil((from * 3) / 100),
      );
      expect(decodeErrors(out.path)).toBe("");
      inStep(out.path);
    }),
  );

  // Each stretch starts between two frames, so each lasts as long as its
  // sound does only if the picture's pieces stand for the stretch's length.
  it.live(
    "cuts SponsorBlock's segments out of H.264 exactly from between frames, without drifting off the sound",
    () =>
      Effect.gen(function* () {
        const out = yield* pass({
          files: [{ path: s("clip.mp4"), parts: ["picture", "sound:en"] }],
          sponsorBlock: {
            mode: "cut",
            segments: [
              { start: 2_500, end: 3_510, category: "sponsor" },
              { start: 6_010, end: 6_510, category: "sponsor" },
              { start: 9_010, end: 9_510, category: "sponsor" },
            ],
            cut: "exact",
          },
        });
        const video = frameTimes(out.path, "v:0");
        expect(video).toHaveLength(299);
        expect(decodeErrors(out.path)).toBe("");
        const audio = frameTimes(out.path, "a:0");
        expect(Math.abs(audio.at(-1)! - (video.at(-1)! + 1 / 30))).toBeLessThan(0.045);
      }),
  );

  // Bug: a libvpx built without high bit depth made the cut 8-bit and kept
  // its HDR tags.  Whichever FFmpeg runs this either keeps the 10 bits, or
  // makes an SDR picture and says so.
  it.live("cuts SponsorBlock's segments out of HDR VP9 exactly, never 8-bit and still HDR", () =>
    Effect.gen(function* () {
      const out = yield* pass({
        files: [
          { path: s("vp9-hdr.webm"), parts: ["picture"] },
          { path: s("sound.webm"), parts: ["sound:en"] },
        ],
        sponsorBlock: { mode: "cut", segments, cut: "exact" },
      });
      const video = (probe(out.path)["streams"] as ReadonlyArray<Obj>).find(
        (x) => x["codec_type"] === "video",
      )!;
      const kept = video["pix_fmt"] === "yuv420p10le";
      // Every FFmpeg the gate runs keeps 10 bits, macOS's too: its libvpx is built with
      // high bit depth.  A user's own, built without, takes the notice's way.
      expect(kept).toBe(true);
      expect([video["codec_name"], video["pix_fmt"], video["color_transfer"] ?? "bt709"]).toEqual(
        kept ? ["vp9", "yuv420p10le", "smpte2084"] : ["vp9", "yuv420p", "bt709"],
      );
      expect(out.notices.map((n) => n.code).includes("picture_made_8bit_sdr")).toBe(!kept);
      expect(decodeErrors(out.path)).toBe("");
      inStep(out.path);
    }),
  );

  // The same for the other codecs a cut re-encodes, each by its own encoder.
  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.live.each's Effect.gen
  it.live.each([
    ["HEVC", "hevc-hdr.mkv", "hevc"],
    ["AV1", "av1-hdr.mkv", "av1"],
    ["H.264", "h264-hdr.mkv", "h264"],
  ] as const)(
    "cuts SponsorBlock's segments out of 10-bit HDR %s exactly, never 8-bit and still HDR",
    ([, picture, codec]) =>
      Effect.gen(function* () {
        const out = yield* pass({
          files: [
            { path: s(picture), parts: ["picture"] },
            { path: s("sound.webm"), parts: ["sound:en"] },
          ],
          sponsorBlock: { mode: "cut", segments, cut: "exact" },
        });
        const video = (probe(out.path)["streams"] as ReadonlyArray<Obj>).find(
          (x) => x["codec_type"] === "video",
        )!;
        // No FFmpeg a runner has drops 10 bits for these encoders.
        expect([video["codec_name"], video["pix_fmt"], video["color_transfer"]]).toEqual([
          codec,
          "yuv420p10le",
          "smpte2084",
        ]);
        expect(out.notices.map((n) => n.code)).not.toContain("picture_made_8bit_sdr");
        expect(decodeErrors(out.path)).toBe("");
        inStep(out.path);
      }),
  );

  // An FFmpeg whose encoders keep only 8 bits, as a real one, but for its
  // 10-bit trial, which is refused here.
  const eightBitOnly = mediaWith((c) => ({
    ...c,
    args: c.args.includes("lavfi")
      ? c.args.map((a) => (a === "yuv420p10le" ? "no-such-format" : a))
      : c.args,
  }));
  // Bug: the SDR file made of an HDR10 picture still carried its mastering
  // display and content light level, which tell a player it is HDR.
  it.live(
    "makes an HDR10 cut 8-bit and SDR with no HDR10 side data left, on an FFmpeg that can't keep 10 bits",
    () =>
      Effect.gen(function* () {
        const out = yield* pass(
          {
            files: [
              { path: s("hevc-hdr10.mkv"), parts: ["picture"] },
              { path: s("sound.webm"), parts: ["sound:en"] },
            ],
            sponsorBlock: { mode: "cut", segments, cut: "exact" },
          },
          eightBitOnly,
        );
        const stream = (probe(out.path)["streams"] as ReadonlyArray<Obj>).find(
          (x) => x["codec_type"] === "video",
        )!;
        expect([stream["pix_fmt"], stream["color_transfer"]]).toEqual(["yuv420p", "bt709"]);
        expect(out.notices.map((n) => n.code)).toContain("picture_made_8bit_sdr");
        // On the stream and on the frames.
        expect(hdr10SideData(out.path)).toBe("");
        expect(decodeErrors(out.path)).toBe("");
      }),
  );

  it.live("cuts SponsorBlock's segments out of VP9 exactly, every join in step", () =>
    Effect.gen(function* () {
      const out = yield* pass({
        files: [
          { path: s("vp9.webm"), parts: ["picture"] },
          { path: s("sound.webm"), parts: ["sound:en"] },
        ],
        sponsorBlock: { mode: "cut", segments, cut: "exact" },
      });
      const video = (probe(out.path)["streams"] as ReadonlyArray<Obj>).find(
        (x) => x["codec_type"] === "video",
      )!;
      expect(video["codec_name"]).toBe("vp9");
      expect(frameTimes(out.path, "v:0")).toHaveLength(324);
      expect(decodeErrors(out.path)).toBe("");
      inStep(out.path);
    }),
  );

  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.live.each's Effect.gen
  it.live.each(["vp9.webm", "vp9-hdr.webm"] as const)(
    "cuts SponsorBlock's segments out of %s exactly while converting it to H.264, in step",
    (picture) =>
      Effect.gen(function* () {
        const out = yield* pass({
          files: [
            { path: s(picture), parts: ["picture"] },
            { path: s("sound.webm"), parts: ["sound:en"] },
          ],
          sponsorBlock: { mode: "cut", segments, cut: "exact" },
          convert: { to: "h264", quality: "auto", speed: "faster" },
          soundCodec: "aac",
        });
        const video = (probe(out.path)["streams"] as ReadonlyArray<Obj>).find(
          (x) => x["codec_type"] === "video",
        )!;
        expect([video["codec_name"], video["pix_fmt"], video["color_transfer"] ?? "bt709"]).toEqual(
          ["h264", "yuv420p", "bt709"],
        );
        expect(frameTimes(out.path, "v:0")).toHaveLength(324);
        expect(decodeErrors(out.path)).toBe("");
        inStep(out.path);
      }),
  );

  // Bug: an ffconcat's in point in WebM lands on an earlier cluster, and
  // the sound before it was stacked at each join's time.
  it.live(
    "cuts SponsorBlock's segments out of VP9 with Opus on keyframes, its sound in place",
    () =>
      Effect.gen(function* () {
        const out = yield* pass({
          files: [
            { path: s("vp9.webm"), parts: ["picture"] },
            { path: s("sound.webm"), parts: ["sound:en"] },
          ],
          sponsorBlock: { mode: "cut", segments },
        });
        expect(decodeErrors(out.path)).toBe("");
        inStep(out.path);
      }),
  );

  // Bug: an input's own text track was cut through an ffconcat's in
  // points, which keep what lies before a stretch, as for the sound.
  it.live(
    "cuts SponsorBlock's segments out of a file's own subtitle track, each cue moved with the cut",
    () =>
      Effect.gen(function* () {
        const out = yield* pass({
          files: [{ path: s("subbed.mp4"), parts: ["picture", "sound:en"] }],
          embed: { subtitles: [] },
          sponsorBlock: { mode: "cut", segments },
        });
        // 0–2 s and 4–10 s kept: "Hallo" at 1 s stays, once; "Welt", at 7 s,
        // lands at 5 s.
        const cues = subtitlesOf(out.path);
        expect(cues.match(/Hallo/g)).toHaveLength(1);
        expect(cues).toContain("00:00:01,000 --> ");
        expect(cues).toContain("00:00:05,000 --> 00:00:06,000\nWelt");
        expect(decodeErrors(out.path)).toBe("");
      }),
  );

  // A Matroska piece no cue starts in is a file FFmpeg can't read, which
  // failed the pass, or dropped every cue after it.
  it.each([
    [
      "between two that do",
      [
        { start: 2_500, end: 4_000 },
        { start: 6_000, end: 6_500 },
      ],
      5_000,
    ],
    ["first", [{ start: 500, end: 900 }], 6_600],
  ] as const)(
    "cuts an MKV's own subtitle track exactly with a stretch no cue starts in %s",
    (_, cut, welt) =>
      Effect.gen(function* () {
        const out = yield* pass({
          files: [{ path: s("subbed.mkv"), parts: ["picture", "sound:en"] }],
          container: { video: "mkv" },
          embed: { subtitles: [] },
          sponsorBlock: {
            mode: "cut",
            segments: cut.map((x) => ({ ...x, category: "sponsor" })),
            cut: "exact",
          },
        });
        const cues = subtitlesOf(out.path);
        expect(cues.match(/Hallo/g)).toHaveLength(1);
        const at = (ms: number) => new Date(ms).toISOString().slice(11, 23).replace(".", ",");
        expect(cues).toContain(`${at(welt)} --> ${at(welt + 1_000)}\nWelt`);
        expect(decodeErrors(out.path)).toBe("");
        inStep(out.path);
      }).pipe(Effect.scoped, Effect.runPromise),
  );

  it.live(
    "keeps an MKV's own subtitle track, empty, when no cue starts in a stretch it keeps",
    () =>
      Effect.gen(function* () {
        const out = yield* pass({
          files: [{ path: s("subbed.mkv"), parts: ["picture", "sound:en"] }],
          container: { video: "mkv" },
          embed: { subtitles: [] },
          sponsorBlock: {
            mode: "cut",
            segments: [
              { start: 500, end: 1_500, category: "sponsor" },
              { start: 6_500, end: 7_500, category: "sponsor" },
            ],
            cut: "exact",
          },
        });
        expect(streams(probe(out.path)).map((x) => x.type)).toEqual(["video", "audio", "subtitle"]);
        expect(subtitlesOf(out.path)).toBe("");
        expect(decodeErrors(out.path)).toBe("");
      }),
  );

  // Bug: a seek in WebM landed on an earlier cluster, and a section's copied
  // sound kept what lay before its start.
  it.live("cuts a section of Opus sound from its start", () =>
    Effect.gen(function* () {
      const out = yield* pass({
        files: [
          { path: s("vp9.webm"), parts: ["picture"] },
          { path: s("sound.webm"), parts: ["sound:en"] },
        ],
        section: { from: 4_000, to: 8_000, cut: "keyframes" },
      });
      expect(decodeErrors(out.path)).toBe("");
      inStep(out.path);
    }),
  );

  // A remake: the file's own chapters, titles and starts to the millisecond,
  // carried into another container with the catalog's tags off, or into its
  // own with them written again, which makes the pass write the file anew.
  // Ogg's own writer would put a start of 500 ms or more past a second late.
  it.each([
    ["an MP4 into Matroska", { video: "mp4" }, { video: "mkv" }, undefined],
    ["an M4A, its tags written again", { audio: "m4a" }, { audio: "m4a" }, "sound.m4a"],
    ["an Opus file into Ogg", { audio: "opus" }, { audio: "ogg" }, "sound.webm"],
  ] as const)("carries the chapters of %s as they are", (_, first, then, sound) =>
    Effect.gen(function* () {
      const audio = sound !== undefined;
      const one = audio
        ? {
            files: [{ path: s(sound), parts: ["sound:en"] }],
            made: "audio" as const,
            parts: ["sound:en"],
          }
        : {};
      const made = yield* pass({
        ...one,
        container: first,
        embed: {
          chapters: [
            { start: 0, title: "Intro" },
            { start: 3_700, title: "Main" },
          ],
        },
      });
      const out = yield* pass({
        ...one,
        files: [{ path: made.path, parts: audio ? ["sound:en"] : ["picture", "sound:en"] }],
        container: then,
        embed: {
          chapters: "own",
          ...(audio ? { tags: { catalog, link: "https://example.test/v/1" } } : {}),
        },
      });
      expect(out.embedded.chapters).toBe(true);
      const chaptersOf = (file: string) =>
        (probe(file)["chapters"] as ReadonlyArray<Obj>).map((c) => [
          c["tags"]?.["title"],
          c["start_time"],
        ]);
      expect(chaptersOf(made.path)).toEqual([
        ["Intro", "0.000000"],
        ["Main", "3.700000"],
      ]);
      expect(chaptersOf(out.path)).toEqual(chaptersOf(made.path));
    }).pipe(Effect.scoped, Effect.runPromise),
  );

  it.live("marks SponsorBlock's segments as chapters", () =>
    Effect.gen(function* () {
      const out = yield* pass({
        sponsorBlock: { mode: "mark", segments: [{ start: 2_000, end: 4_000, category: "intro" }] },
      });
      expect(chapterTitles(probe(out.path))).toEqual(["", "Intermission/Intro Animation", ""]);
    }),
  );

  // Bug: every sound track but the first of a film from a direct link, whose
  // site tells of one, was lost and nothing said so.
  it.live(
    "a film whose site told of one sound track keeps them all, the one it plays first in front, and Automatic takes that one, never its commentary",
    () =>
      Effect.gen(function* () {
        const film = path.join(tempFolder("film"), "film.mkv");
        const languages = ["ita", "eng", "fre"].flatMap((l, i) => [
          `-metadata:s:a:${i}`,
          `language=${l}`,
        ]);
        const marks = ["default+comment", "0", "default"].flatMap((d, i) => [
          `-disposition:a:${i}`,
          d,
        ]);
        const from = ["-i", s("picture.mp4"), "-i", s("sound.m4a")];
        const maps = ["0:v", "1:a", "1:a", "1:a"].flatMap((m) => ["-map", m]);
        run([...from, ...maps, "-c", "copy", ...languages, ...marks, film]);
        const heard = (_tag: "all" | "auto") =>
          Effect.map(
            pass({
              files: [{ path: film, parts: ["picture", "sound:und"] }],
              parts: ["picture", "sound:und"],
              languages: {},
              container: { video: "mp4" },
              soundTracks: { choice: { _tag }, language: "de" },
            }),
            (out) => ({
              tracks: (probe(out.path)["streams"] as ReadonlyArray<Obj>)
                .filter((x) => x["codec_type"] === "audio")
                .map((x) => (x["tags"] as Obj)["language"]),
              said: out.notices.map((n) => n.code),
            }),
          );
        expect(yield* heard("all")).toEqual({ tracks: ["fre", "ita", "eng"], said: [] });
        expect(yield* heard("auto")).toEqual({
          tracks: ["fre"],
          said: ["sound_tracks_left_out"],
        });
      }),
  );

  // Bug: a copied end ran on past the section by the frames B-frames
  // reorder, and skipped one before them.  Bug: out of Matroska,
  // FFmpeg's seek landed on the keyframe 2 s early, and the copy kept it.
  it.each([
    ["a picture and a sound merged", undefined],
    ["an H.264 MKV into Matroska", "clip.mkv"],
    ["an H.264 MKV that starts 23 ms in", "starts-late.mkv"],
    ["an H.264 MKV that starts 5 s in", "starts-5s.mkv"],
    ["an H.264 MKV that starts 30 s in", "starts-30s.mkv"],
    ["an H.264 MKV whose picture starts 23 ms after its sound", "picture-late.mkv"],
  ] as const)(
    "cuts a section of %s on keyframes, from the one at its start to the one nearest its end",
    (_, from) =>
      Effect.gen(function* () {
        const out = yield* pass({
          ...(from === undefined
            ? {}
            : {
                files: [{ path: s(from), parts: ["picture", "sound:en"] }],
                container: { video: "mkv" },
              }),
          section: { from: 4_000, to: 8_500, cut: "keyframes" },
        });
        expect(out.cut).toEqual({
          section: { from: 4_000, to: 8_000, exact: false },
          kept: [{ from: 4_000, to: 8_000 }],
        });
        // Exactly the pictures shown from 4 s up to 8 s, at 30 a second.
        expect(pictures(out.path)).toEqual(pictures(s("clip.mp4")).slice(120, 240));
        inStep(out.path);
      }).pipe(Effect.scoped, Effect.runPromise),
  );

  // A section past a keyframe is copied from the keyframe before it, and
  // starts there, picture and sound, in any container.
  it.live(
    "cuts a section starting past a keyframe on keyframes into MP4, starting on the keyframe before it",
    () =>
      Effect.gen(function* () {
        const out = yield* pass({
          files: [{ path: s("clip.mkv"), parts: ["picture", "sound:en"] }],
          section: { from: 5_000, to: 8_500, cut: "keyframes" },
        });
        expect(out.cut).toEqual({
          section: { from: 4_000, to: 8_000, exact: false },
          kept: [{ from: 4_000, to: 8_000 }],
        });
        expect(pictures(out.path)).toEqual(pictures(s("clip.mp4")).slice(120, 240));
        expect(decodeErrors(out.path)).toBe("");
        inStep(out.path);
      }),
  );

  it.live("cuts an H.264 section exactly at both ends", () =>
    Effect.gen(function* () {
      const out = yield* pass({ section: { from: 2_500, to: 9_000, cut: "exact" } });
      const p = probe(out.path);
      const video = (p["streams"] as ReadonlyArray<Obj>).find((x) => x["codec_type"] === "video")!;
      // 6.5 s at 30 frames a second, exact at both ends.
      expect(Number(video["nb_frames"])).toBe(195);
      expect(video["codec_name"]).toBe("h264");
      expect(decodeErrors(out.path)).toBe("");
      // The head re-encoded up to the keyframe at 4 s meets the copied
      // middle 1.5 s in, and that the end re-encoded from 8 s, in step
      // with the sound.
      inStep(out.path);
    }),
  );

  // A part's file of the section 5–9 s starts at the keyframe at 4 s and is
  // 5 s long, whatever the item's length: its subtitles are cut by the
  // section, and an exact cut re-encodes its head in the file's own time.
  const sectionAlone = (
    cut: "keyframes" | "exact",
    range: { readonly from: number; readonly to: number } = { from: 5_000, to: 9_000 },
  ) =>
    pass({
      files: [{ path: s("ranged.mp4"), parts: ["picture", "sound:en"], starts: startOfRanged() }],
      section: { ...range, cut },
      embed: {
        subtitles: [{ path: s("subtitle.de.srt"), language: "de", automatic: false }],
      },
    });
  // A section whose edges fall 20 ms into a frame of the file, 1.12 s and
  // 4.12 s into it: the file's start is given to the millisecond and its
  // frames fall on thirds of one, so a time within a millisecond of a frame
  // is not an exact cut's to make.
  const onFrames = () => ({ from: startOfRanged() + 1_120, to: startOfRanged() + 4_120 });
  // Where the fetch says a file starts: the time in the item of the keyframe
  // it begins with, less where the file puts it, counted from the file's own
  // start, rounded up to the millisecond.
  const startOfRanged = (file = "ranged.mp4", keyframe = 4) => {
    const { packets, format } = JSON.parse(
      execFileSync(
        bin("ffprobe"),
        [
          "-v",
          "error",
          "-select_streams",
          "v:0",
          "-show_entries",
          "format=start_time:packet=pts_time,flags",
          "-of",
          "json",
          s(file),
        ],
        { ...run, encoding: "utf8" },
      ),
    ) as {
      packets: ReadonlyArray<{ pts_time: string; flags: string }>;
      format: { start_time: string };
    };
    const key = packets.find((p) => p.flags.startsWith("K"))!;
    const at = Number(key.pts_time) - Number(format.start_time);
    return Math.ceil((keyframe - at) * 1000 - 1e-6);
  };
  // On keyframes, its end is the file's own, at 9 s: nearer than the last
  // keyframe, at 8 s, which would lose the last second asked for.
  it.live("cuts a section yt-dlp fetched alone, on keyframes, its subtitles by the section", () =>
    Effect.gen(function* () {
      const out = yield* sectionAlone("keyframes");
      expect(Math.abs(out.cut!.section!.from - 4_000)).toBeLessThanOrEqual(2);
      expect(out.cut!.section!.to).toBeGreaterThan(8_950);
      expect(out.cut?.kept?.[0]?.from).toBe(out.cut!.section!.from);
      // The cue at 7 s, 3 s into a file that starts at 4 s, to a millisecond.
      expect(subtitlesOf(out.path)).toMatch(
        /^1\n00:00:0(2,999|3,00[01]) --> 00:00:0(3,999|4,00[01])\nWelt\n\n$/,
      );
      // Every picture the file has from the keyframe at 4 s, the sound with
      // them.
      const fetched = frameTimes(s("ranged.mp4"), "v:0").length;
      expect(fetched).toBeGreaterThanOrEqual(150);
      expect(Math.abs(frameTimes(out.path, "v:0").length - fetched)).toBeLessThanOrEqual(1);
      inStep(out.path);
      expect(decodeErrors(out.path)).toBe("");
    }),
  );

  // Bug: the picture began at the keyframe after, 2 s ahead of its sound all
  // through, wherever the file's start rounded up to the picture's time base.
  it.live(
    "cuts a section fetched alone from a stream of picture and sound together, on keyframes, both from the one before it",
    () =>
      Effect.gen(function* () {
        const file = "ranged-together.mp4";
        const out = yield* pass({
          files: [
            {
              path: s(file),
              parts: ["picture", "sound:en"],
              starts: startOfRanged(file, 2),
            },
          ],
          section: { from: 3_000, to: 6_000, cut: "keyframes" },
        });
        expect(Math.abs(out.cut!.section!.from - 2_000)).toBeLessThanOrEqual(2);
        // Exactly the pictures shown from 2 s up to 6 s, at 30 a second.
        expect(pictures(out.path)).toEqual(pictures(s("clip.mp4")).slice(60, 180));
        inStep(out.path);
      }),
  );

  it.live("cuts a section yt-dlp fetched alone, exactly, its subtitles by the section", () =>
    Effect.gen(function* () {
      const range = onFrames();
      const out = yield* sectionAlone("exact", range);
      expect(out.cut).toEqual({
        section: { ...range, exact: true },
        kept: [range],
      });
      // The cue at 7 s of the item, in a section that starts at its `from`.
      const at = (ms: number) =>
        `00:00:0${Math.floor(ms / 1000)},${String(ms % 1000).padStart(3, "0")}`;
      expect(subtitlesOf(out.path)).toBe(
        `1\n${at(7_000 - range.from)} --> ${at(8_000 - range.from)}\nWelt\n\n`,
      );
      expect(frameTimes(out.path, "v:0")).toHaveLength(90);
    }),
  );

  it.live("cuts a section yt-dlp fetched alone exactly at both ends, in step", () =>
    Effect.gen(function* () {
      const out = yield* sectionAlone("exact", onFrames());
      const video = (probe(out.path)["streams"] as ReadonlyArray<Obj>).find(
        (x) => x["codec_type"] === "video",
      )!;
      expect(Number(video["nb_frames"])).toBe(90);
      // The picture and the sound start together at 0, the stretch is 3 s to
      // within a frame, and no step between frames is more than a frame off
      // (a re-encoded head joins a copied middle with up to 11 ms of jitter
      // in a frame's time, more than `inStep` allows).
      const shown = frameTimes(out.path, "v:0");
      const heard = frameTimes(out.path, "a:0");
      expect(Math.abs(shown[0]!)).toBeLessThan(0.03);
      expect(Math.abs(shown[0]! - heard[0]!)).toBeLessThan(0.03);
      expect(Math.abs(shown.at(-1)! + 1 / 30 - 3)).toBeLessThan(0.03);
      for (const [i, t] of shown.slice(1).entries())
        expect(Math.abs(t - shown[i]! - 1 / 30)).toBeLessThan(0.015);
    }),
  );

  // The file of a WebM part starts on the keyframe before the section, with
  // nothing to hide the second before it, and is cut as the whole file is.
  for (const cut of ["keyframes", "exact"] as const)
    it.live(`cuts a WebM part as the whole file is cut, ${cut}`, () =>
      Effect.gen(function* () {
        const range = { from: 5_500, to: 8_500 };
        const part = yield* pass({
          files: [
            { path: s("ranged.webm"), parts: ["picture"], starts: 4_000 },
            { path: s("ranged-sound.webm"), parts: ["sound:en"], starts: 4_000 },
          ],
          section: { ...range, cut },
        });
        const whole = yield* pass({
          files: [
            { path: s("vp9.webm"), parts: ["picture"] },
            { path: s("sound.webm"), parts: ["sound:en"] },
          ],
          section: { ...range, cut },
        });
        const shown = frameTimes(part.path, "v:0");
        expect(Math.abs(shown.length - frameTimes(whole.path, "v:0").length)).toBeLessThanOrEqual(
          1,
        );
        expect(Math.abs(shown.at(-1)! - frameTimes(whole.path, "v:0").at(-1)!)).toBeLessThan(0.07);
        expect(part.cut?.section).toMatchObject({
          from: cut === "exact" ? range.from : 4_000,
          exact: cut === "exact",
        });
        // The sound starts where the picture does, whichever cut.
        expect(Math.abs(frameTimes(part.path, "a:0")[0]! - shown[0]!)).toBeLessThan(0.03);
        if (cut === "exact") expect(shown).toHaveLength(90);
        expect(decodeErrors(part.path)).toBe("");
      }),
    );

  // As a stop during yt-dlp's own last repair leaves its file, which its next
  // run takes as done.
  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.live.each's Effect.gen
  it.live.each([
    ["MPEG-TS named MP4", "video", "clip.mp4", "-f mpegts"],
    [
      "a DASH sound's fragments",
      "audio",
      "sound.m4a",
      "-f mp4 -movflags +frag_keyframe+empty_moov+dash -brand dash",
    ],
  ] as const)("makes %s the file its name says, with nothing to embed", ([, made, from, form]) =>
    Effect.gen(function* () {
      const unrepaired = s(`unrepaired-${from}`);
      run(["-i", s(from), "-c", "copy", ...form.split(" "), unrepaired]);
      const parts = made === "video" ? ["picture", "sound"] : ["sound"];
      const files = [{ path: unrepaired, parts }];
      const out = yield* pass({ made, parts, languages: {}, files });
      expect(path.extname(out.path)).toBe(path.extname(from));
      const read = probe(out.path);
      expect(read["format"]["format_name"]).toBe("mov,mp4,m4a,3gp,3g2,mj2");
      expect(read["format"]["tags"]["major_brand"]).not.toBe("dash");
      expect(read["streams"]).toHaveLength(parts.length);
      expect(decodeErrors(out.path)).toBe("");
    }),
  );

  it.live("makes a delivered MP4 Matroska, its own MP4 text track written as SRT", () =>
    Effect.gen(function* () {
      const out = yield* pass({
        files: [{ path: s("subbed.mp4"), parts: ["picture", "sound:en"] }],
        container: { video: "mkv" },
        embed: { subtitles: [] },
      });
      expect(out.container).toBe("mkv");
      expect(streams(probe(out.path))).toEqual([
        { type: "video", codec: "h264" },
        { type: "audio", codec: "aac", language: "eng" },
        { type: "subtitle", codec: "subrip", language: "ger" },
      ]);
      expect(subtitlesOf(out.path)).toContain("Welt");
    }),
  );

  // Bug: players kept the subtitles inside a Matroska or WebM file hidden.
  const shown = (file: string) =>
    (probe(file)["streams"] as ReadonlyArray<Obj>)
      .filter((x) => x["codec_type"] === "subtitle")
      .map((x) => [x["tags"]?.["language"], x["disposition"]["default"] === 1]);
  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.live.each
  it.live.each([
    ["mkv", "picture.mp4", "sound.m4a"],
    ["webm", "vp9.webm", "sound.webm"],
    ["mp4", "picture.mp4", "sound.m4a"],
  ] as const)(
    "a %s's first subtitles show as the video starts, one track or several, and the others wait to be picked, as all do where none is to show",
    ([video, picture, sound]) =>
      Effect.gen(function* () {
        const files = [
          { path: s(picture), parts: ["picture"] },
          { path: s(sound), parts: ["sound:en"] },
        ];
        const en = { path: s("subtitle.en.vtt"), language: "en", automatic: false };
        const de = { path: s("subtitle.de.srt"), language: "de", automatic: false };
        const one = yield* pass({ files, container: { video }, embed: { subtitles: [en] } });
        expect(shown(one.path)).toEqual([["eng", true]]);
        const two = yield* pass({
          files,
          container: { video },
          embed: { subtitles: [en, de], cover: { path: s("thumbnail.webp") } },
        });
        expect(shown(two.path).map(([, on]) => on)).toEqual([true, false]);
        // German put into the finished file: English, first in it, still shows.
        const added = yield* pass({
          own: "unrecorded",
          files: [{ path: one.path, parts: ["picture", "sound:en"] }],
          container: { video },
          embed: { subtitles: [de] },
        });
        expect(shown(added.path).map(([, on]) => on)).toEqual([true, false]);
        // Told to show none: also an MP4, whose first FFmpeg marks whatever it is told.
        const none = yield* pass({
          files,
          container: { video },
          embed: { subtitles: [en, de], shows: { none: true } },
        });
        expect(shown(none.path).map(([, on]) => on)).toEqual([false, false]);
        expect(decodeErrors(none.path)).toBe("");
        const remade = (shows?: { readonly anew: true }) =>
          pass({
            own: "unrecorded",
            files: [{ path: none.path, parts: ["picture", "sound:en"] }],
            container: { video },
            embed: { subtitles: [], tags: { catalog }, ...(shows === undefined ? {} : { shows }) },
          });
        expect(shown((yield* remade()).path).map(([, on]) => on)).toEqual([false, false]);
        expect(shown((yield* remade({ anew: true })).path).map(([, on]) => on)).toEqual([
          true,
          false,
        ]);
      }),
  );

  it.live("a finished file remade for another reason shows the subtitles it showed, or none", () =>
    Effect.gen(function* () {
      const own = path.join(tempFolder("own"), "own.mkv");
      const from = ["-i", s("clip.mp4"), "-i", s("subtitle.en.vtt"), "-i", s("subtitle.de.srt")];
      for (const marks of [
        [false, false],
        [false, true],
      ]) {
        run([
          ...from,
          ..."-map 0 -map 1 -map 2 -c copy -c:s srt".split(" "),
          ...marks.flatMap((on, n) => [`-disposition:s:${n}`, on ? "default" : "0"]),
          own,
        ]);
        const out = yield* pass({
          own: "unrecorded",
          files: [{ path: own, parts: ["picture", "sound:en"] }],
          container: { video: "mkv" },
          embed: { subtitles: [], tags: { catalog } },
        });
        expect(shown(out.path).map(([, on]) => on)).toEqual(marks);
      }
    }),
  );

  it.live("cuts a VP9 section exactly, re-encoding the whole stretch", () =>
    Effect.gen(function* () {
      const out = yield* pass({
        files: [
          { path: s("vp9.webm"), parts: ["picture"] },
          { path: s("sound.webm"), parts: ["sound:en"] },
        ],
        section: { from: 2_500, to: 9_000, cut: "exact" },
      });
      expect(out.container).toBe("webm");
      const video = (probe(out.path)["streams"] as ReadonlyArray<Obj>).find(
        (x) => x["codec_type"] === "video",
      )!;
      expect(video["codec_name"]).toBe("vp9");
      expect(decodeErrors(out.path)).toBe("");
    }),
  );

  it.live("makes the thumbnail a JPEG", () =>
    Effect.gen(function* () {
      const made = yield* files((work) => ({
        output: "thumbnail",
        path: s("thumbnail.webp"),
        work,
      }));
      expect(made.files).toHaveLength(1);
      expect(streams(probe(made.files[0]!.path))).toEqual([{ type: "video", codec: "mjpeg" }]);
    }),
  );

  // An MP4's `moov`, its index, comes before its `mdat`, so it plays as it
  // arrives (faststart).
  const indexFirst = (file: string) => {
    const b = fs.readFileSync(file);
    return b.indexOf("moov") < b.indexOf("mdat");
  };
  const convertTo = (to: "h264" | "hevc" | "av1", picture: string) =>
    pass({
      files: [
        { path: s(picture), parts: ["picture"] },
        { path: s("sound.webm"), parts: ["sound:en"] },
      ],
      convert: { to, quality: "auto", speed: "faster" },
      ...(to === "h264" ? { soundCodec: "aac" as const } : {}),
    });

  it.live("converts an HDR10 picture to H.264 with none of its HDR10 side data left", () =>
    Effect.gen(function* () {
      const made = yield* convertTo("h264", "hevc-hdr10.mkv");
      const video = probe(made.path)["streams"][0];
      expect([video["pix_fmt"], video["color_transfer"]]).toEqual(["yuv420p", "bt709"]);
      expect(hdr10SideData(made.path)).toBe("");
    }),
  );

  it.live(
    "converts VP9 and Opus to H.264 and AAC in an MP4 every app plays: 8-bit 4:2:0, a steady 30 fps, its index first",
    () =>
      Effect.gen(function* () {
        const made = yield* convertTo("h264", "vp9.webm");
        const p = probe(made.path);
        expect(streams(p)).toEqual([
          { type: "video", codec: "h264" },
          { type: "audio", codec: "aac", language: "eng" },
        ]);
        expect(p["streams"][0]["pix_fmt"]).toBe("yuv420p");
        expect(p["streams"][0]["avg_frame_rate"]).toBe("30/1");
        expect(indexFirst(made.path)).toBe(true);
        expect(decodeErrors(made.path)).toBe("");
        expect(made.notices).toContainEqual({
          code: "picture_converted",
          params: { from: "vp9", to: "h264" },
        });
      }),
  );

  it.live(
    "brings a 60 fps picture down to a cap of 30, every second picture kept, sound copied",
    () =>
      Effect.gen(function* () {
        const fast = s("fast.mp4");
        run([
          ..."-f lavfi -i testsrc2=size=320x240:rate=60:duration=4 -f lavfi -i sine=duration=4".split(
            " ",
          ),
          ..."-c:v libx264 -preset ultrafast -pix_fmt yuv420p -c:a aac".split(" "),
          fast,
        ]);
        const made = yield* pass({
          files: [{ path: fast, parts: ["picture", "sound:en"] }],
          convert: { frameRate: 30, served: 240, quality: "auto", speed: "faster" },
        });
        const [video, sound] = probe(made.path)["streams"];
        expect([video["codec_name"], video["avg_frame_rate"]]).toEqual(["h264", "30/1"]);
        expect(sound["bit_rate"]).toBe(probe(fast)["streams"][1]["bit_rate"]);
        const shown = frameTimes(made.path, "v:0");
        const before = frameTimes(fast, "v:0").filter((_, i) => i % 2 === 0);
        expect(shown).toHaveLength(before.length);
        shown.forEach((t, i) => expect(Math.abs(t - before[i]!)).toBeLessThan(0.002));
        expect(decodeErrors(made.path)).toBe("");
        expect(made.notices).toContainEqual({
          code: "frame_rate_converted",
          params: { to: 30, from: 60, why: "site", height: 240, motion: "even" },
        });
      }),
  );

  // Bug: a phone's H.264 whose frames come late now and then, its average
  // rate the nominal one, was taken for a steady picture and left as it was.
  it.live("makes a phone's H.264 with frames at varying times a constant 30 a second", () =>
    Effect.gen(function* () {
      const made = yield* convertTo("h264", "phone.mp4");
      const steps = frameTimes(made.path, "v:0").flatMap((t, i, all) =>
        i === 0 ? [] : [t - all[i - 1]!],
      );
      for (const step of steps) expect(Math.abs(step - 1 / 30)).toBeLessThan(0.002);
      expect(made.notices).toContainEqual({ code: "picture_made_playable", params: {} });
    }),
  );

  it.live("converts a picture of an odd size one pixel smaller, which every encoder takes", () =>
    Effect.gen(function* () {
      for (const to of ["h264", "hevc", "av1"] as const) {
        const v = probe((yield* convertTo(to, "odd.webm")).path)["streams"][0];
        expect([v["width"], v["height"], v["pix_fmt"]]).toEqual([320, 240, "yuv420p"]);
      }
    }),
  );

  // Bug: "AV1 video", whose line promises smaller files, made a 2.5 MB
  // download 5 MB at Automatic.
  it.live(
    "converts a picture the site squeezed hard to AV1 and H.265 at Automatic no larger than the download's",
    () =>
      Effect.gen(function* () {
        // The picture's bytes, its packets' sizes added up: Matroska names no
        // stream's rate.
        const bytes = (file: string) =>
          execFileSync(
            bin("ffprobe"),
            [
              "-v",
              "error",
              "-select_streams",
              "v:0",
              "-show_entries",
              "packet=size",
              "-of",
              "csv=p=0",
              file,
            ],
            { env: { PATH: "/usr/bin:/bin", ...env }, encoding: "utf8" },
          )
            .split("\n")
            .reduce((sum, l) => sum + (Number(l) || 0), 0);
        const source = bytes(s("squeezed.mp4"));
        for (const to of ["av1", "hevc"] as const) {
          const made = yield* convertTo(to, "squeezed.mp4");
          expect(probe(made.path)["streams"][0]["codec_name"]).toBe(to);
          expect(bytes(made.path)).toBeLessThanOrEqual(source);
        }
      }),
  );

  it.live("makes an HDR VP9 SDR in H.264, and keeps it HDR at 10 bits in AV1 and H.265", () =>
    Effect.gen(function* () {
      const sdr = yield* convertTo("h264", "vp9-hdr.webm");
      expect(sdr.notices).toContainEqual({ code: "made_sdr", params: {} });
      const h264 = probe(sdr.path)["streams"][0];
      expect([h264["codec_name"], h264["pix_fmt"], h264["color_transfer"]]).toEqual([
        "h264",
        "yuv420p",
        "bt709",
      ]);
      for (const [to, codec] of [
        ["av1", "av1"],
        ["hevc", "hevc"],
      ] as const) {
        const kept = probe((yield* convertTo(to, "vp9-hdr.webm")).path)["streams"][0];
        expect([kept["codec_name"], kept["pix_fmt"], kept["color_transfer"]]).toEqual([
          codec,
          "yuv420p10le",
          "smpte2084",
        ]);
      }
    }),
  );

  // Copied, each chapter starts at the keyframe at or before it, 4 s and
  // 8 s, where the file before ends.
  it.live(
    "splits a video into one file per chapter on its keyframes, together every frame once, each tagged with its title",
    () =>
      Effect.gen(function* () {
        const out = yield* splitInto({});
        expect(out.files.map((f) => [f.number, f.title])).toEqual([
          [1, "Intro"],
          [2, "Middle"],
          [3, "End"],
        ]);
        expect(out.files.map((f) => frameTimes(f.path, "v:0").length)).toEqual([120, 120, 120]);
        expect(out.files.flatMap((f) => pictures(f.path))).toEqual(pictures(s("clip.mp4")));
        for (const f of out.files) {
          expect(probe(f.path)["streams"][0]["codec_name"]).toBe("h264");
          expect(decodeErrors(f.path)).toBe("");
        }
        expect(out.files.map((f) => tags(probe(f.path))["title"])).toEqual([
          "Intro",
          "Middle",
          "End",
        ]);
      }),
  );

  // Bug: a chapter began at the keyframe after its own, its picture ahead of
  // its sound: Matroska keeps no decoding times, and how far ahead a keyframe is
  // decoded was taken from another one, which is 1 ms off at 29.97 frames a
  // second and far more where frames were dropped.
  it.each([
    ["at 29.97 frames a second", "null"],
    ["with uneven frames", "select='gt(mod(n,7),1)+lt(random(1),0.5)'"],
  ] as const)("splits an H.264 MKV %s on its keyframes, every frame once", (_, filter) =>
    Effect.gen(function* () {
      const film = path.join(tempFolder("film"), "film.mkv");
      run([
        ..."-f lavfi -i testsrc2=size=320x240:rate=30000/1001 -frames:v 600".split(" "),
        ...`-vf ${filter} -fps_mode vfr -c:v libx264 -g 50 -keyint_min 50`.split(" "),
        ..."-sc_threshold 0 -pix_fmt yuv420p".split(" "),
        film,
      ]);
      const packets = (
        JSON.parse(
          execFileSync(
            bin("ffprobe"),
            ["-v", "error", "-show_entries", "packet=pts_time,flags", "-of", "json", film],
            { env: { PATH: "/usr/bin:/bin", ...env }, encoding: "utf8" },
          ),
        ) as { packets: ReadonlyArray<{ pts_time: string; flags: string }> }
      ).packets.map((x) => ({
        at: Math.round(Number(x.pts_time) * 1000),
        key: x.flags.startsWith("K"),
      }));
      const keys = packets.filter((x) => x.key).map((x) => x.at);
      // Every other keyframe begins a chapter, so each holds one more.
      const starts = keys.filter((_k, i) => i % 2 === 0);
      expect(starts.length).toBe(6);
      const out = yield* splitInto({
        path: film,
        container: "mkv",
        chapters: starts.map((start, i) => ({ start, title: `Part ${i + 1}` })),
        duration: packets.at(-1)!.at + 33,
      });
      expect(out.files.map((f) => pictures(f.path))).toEqual(
        starts.map((start, i) => {
          const before = (at: number) => packets.filter((x) => x.at < at).length;
          return pictures(film).slice(before(start), before(starts[i + 1] ?? Infinity));
        }),
      );
    }).pipe(Effect.scoped, Effect.runPromise),
  );

  // Bug: a chapter's file whose sound starts after its stretch's start had
  // the sound moved to the file's start, the picture and sound out of step.
  it.live("keeps a chapter's sound where it starts when it starts after the chapter's start", () =>
    Effect.gen(function* () {
      const out = yield* splitInto({ path: s("late.mkv"), container: "mkv" });
      const sounds = out.files.map((f) => frameTimes(f.path, "a:0")[0]!);
      // The first chapter's sound starts 1.85 s in, as in the whole file; the
      // others' stretches hold it from their start.
      expect(Math.abs(sounds[0]! - 1.85)).toBeLessThan(0.05);
      expect(Math.abs(sounds[1]!)).toBeLessThan(0.05);
      expect(Math.abs(sounds[2]!)).toBeLessThan(0.05);
      // And ends with its picture as before: the stretch's 4 s.
      expect(Math.abs(frameTimes(out.files[0]!.path, "a:0").at(-1)! - 4)).toBeLessThan(0.1);
    }),
  );

  // Bug: a split after a part placed its chapters as if the part's file
  // started where the part was asked to, not on the keyframe it starts on.
  it.live("splits a part's file where its chapters start in it, as it splits a whole file", () =>
    Effect.gen(function* () {
      const part = yield* pass({
        files: [
          { path: s("ranged.webm"), parts: ["picture"], starts: 4_000 },
          { path: s("ranged-sound.webm"), parts: ["sound:en"], starts: 4_000 },
        ],
        section: { from: 5_500, to: 8_500, cut: "keyframes" },
      });
      // Chapters at 0 and 7 s of the item.  The file starts on the keyframe at
      // 4 s, so the second chapter starts 3 s into it, on its keyframe at 2 s:
      // two files of 2 s.  Placed from the 5.5 s asked, it would start 1.5 s
      // in, before any keyframe past the first, and there would be no split.
      const out = yield* splitInto({
        path: part.path,
        container: "webm",
        chapters: [
          { start: 0, title: "First" },
          { start: 7_000, title: "Second" },
        ],
        kept: part.cut!.kept!,
      });
      expect(out.files.map((f) => [f.title, frameTimes(f.path, "v:0").length])).toEqual([
        ["First", 60],
        ["Second", 60],
      ]);
      for (const f of out.files) inStep(f.path);
    }),
  );

  it.live("splits a video exactly on its chapters, each file in step", () =>
    Effect.gen(function* () {
      const out = yield* splitInto({ cut: "exact" });
      expect(out.files.map((f) => frameTimes(f.path, "v:0").length)).toEqual([150, 120, 90]);
      for (const f of out.files) {
        expect(decodeErrors(f.path)).toBe("");
        inStep(f.path);
      }
    }),
  );

  // Bug: with no cover to copy from the whole file, its tags stayed behind.
  it.live(
    "splits sound with no cover into files with the whole's artist and album, each titled as its chapter",
    () =>
      Effect.gen(function* () {
        const whole = yield* pass({
          files: [{ path: s("sound.webm"), parts: ["sound:en"] }],
          made: "audio",
          parts: ["sound:en"],
          container: { audio: "mp3" },
          embed: { tags: { catalog: { title: "Clip", artist: "Ana", album: "Winter" } } },
        });
        const out = yield* splitInto({ path: whole.path, container: whole.container });
        expect(
          out.files.map((f) => {
            const t = tags(probe(f.path));
            return [t["title"], t["artist"], t["album"]];
          }),
        ).toEqual(chapters.map((c) => [c.title, "Ana", "Winter"]));
      }),
  );

  // Music numbers the chapters as tracks of an album named after the item.
  it.live(
    "splits sound where its chapters start, numbered as an album's tracks, each with its own loudness tags",
    () =>
      Effect.gen(function* () {
        const out = yield* splitInto({
          path: s("sound.m4a"),
          container: "m4a",
          tracks: { album: "Clip", artist: "Channel" },
          loudness: true,
        });
        expect(out.files.map((f) => Math.round(seconds(f.path)))).toEqual([5, 4, 3]);
        expect(
          out.files.map((f) => {
            const t = tags(probe(f.path));
            return [t["title"], t["track"], t["album"], t["album_artist"]];
          }),
        ).toEqual([
          ["Intro", "1", "Clip", "Channel"],
          ["Middle", "2", "Clip", "Channel"],
          ["End", "3", "Clip", "Channel"],
        ]);
        for (const f of out.files)
          expect(tags(probe(f.path))["replaygain_track_gain"]).toMatch(/dB$/);
      }),
  );

  // Bug: the split of an Opus or Ogg sound with a cover failed.
  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.live.each
  it.live.each([
    ["opus", true],
    ["ogg", undefined],
  ] as const)("splits %s sound with its cover in each file (loudness: %s)", ([audio, loudness]) =>
    Effect.gen(function* () {
      const whole = yield* pass({
        files: [{ path: s("sound.webm"), parts: ["sound:en"] }],
        made: "audio",
        parts: ["sound:en"],
        container: { audio },
        embed: {
          tags: { catalog: { title: "Clip", artist: "Ana" } },
          cover: { path: s("thumbnail.webp") },
        },
      });
      const out = yield* splitInto({
        path: whole.path,
        container: whole.container,
        ...(loudness ? { loudness } : {}),
      });
      expect(out.notices).toEqual([]);
      const sound = { type: "audio", codec: "opus", language: "eng" };
      expect(
        out.files.map((f) => {
          const p = probe(f.path);
          return [streams(p), tags(p)["artist"], decodeErrors(f.path)];
        }),
      ).toEqual(
        chapters.map(() => [[sound, { type: "video", codec: "mjpeg", cover: true }], "Ana", ""]),
      );
    }),
  );

  // Bug: a chapter whose loudness couldn't be measured kept the whole file's
  // gain, which is wrong for it.
  it.live(
    "splits a tagged file so no chapter keeps the whole's gain, one that can't be measured being left untagged with a notice",
    () =>
      Effect.gen(function* () {
        const out = yield* splitInto({
          path: s("silent-middle.flac"),
          container: "flac",
          loudness: true,
          chapters: [
            { start: 0, title: "A" },
            { start: 4_000, title: "B" },
            { start: 8_000, title: "C" },
          ],
        });
        const gains = out.files.map((f) =>
          Number.parseFloat(String(tags(probe(f.path))["replaygain_track_gain"])),
        );
        // The second chapter, 4–8 s, holds only silence.
        expect(gains[0]).toBeCloseTo(-18 - loudnessOfFile(out.files[0]!.path)!.integrated, 0);
        expect(gains[1]).toBeNaN();
        expect(gains[2]).toBeCloseTo(-18 - loudnessOfFile(out.files[2]!.path)!.integrated, 0);
        expect(gains.every((g) => g !== -3)).toBe(true);
        expect(out.notices).toContainEqual({
          code: "loudness_not_tagged",
          params: { container: "flac" },
        });
      }),
  );

  it.live(
    "writes a file's embedded subtitles again for its chapter, Welt at 7 s landing 3 s into the file from 4 s",
    () =>
      Effect.gen(function* () {
        const out = yield* splitInto({
          path: s("subbed.mkv"),
          container: "mkv",
          chapters: [chapters[0]!, chapters[1]!],
          subtitles: [{ path: s("subtitle.de.srt"), language: "de", automatic: false }],
        });
        expect(out.notices).toEqual([]);
        expect(subtitlesOf(out.files[0]!.path)).toBe("1\n00:00:01,000 --> 00:00:03,000\nHallo\n\n");
        expect(subtitlesOf(out.files[1]!.path)).toBe("1\n00:00:03,000 --> 00:00:04,000\nWelt\n\n");
      }),
  );

  it.live(
    "leaves a subtitle track out of a chapter's file where it has no words, Welt ending at 8 s as End's file starts",
    () =>
      Effect.gen(function* () {
        const out = yield* splitInto({
          path: s("subbed.mkv"),
          container: "mkv",
          subtitles: [{ path: s("subtitle.de.srt"), language: "de", automatic: false }],
        });
        expect(
          out.files.map((f) => streams(probe(f.path)).filter((x) => x.type === "subtitle")),
        ).toEqual([
          [{ type: "subtitle", codec: "subrip", language: "ger" }],
          [{ type: "subtitle", codec: "subrip", language: "ger" }],
          [],
        ]);
      }),
  );

  it.live(
    "writes a file's subtitles again for its chapter from a file whose picture starts 23 ms after its sound, Welt at 7 s landing 3 s into the file from 4 s",
    () =>
      Effect.gen(function* () {
        const out = yield* splitInto({
          path: s("picture-late.mkv"),
          container: "mkv",
          chapters: [chapters[0]!, chapters[1]!],
          subtitles: [{ path: s("subtitle.de.srt"), language: "de", automatic: false }],
        });
        expect(out.notices).toEqual([]);
        expect(subtitlesOf(out.files[0]!.path)).toBe("1\n00:00:01,000 --> 00:00:03,000\nHallo\n\n");
        expect(subtitlesOf(out.files[1]!.path)).toBe("1\n00:00:03,000 --> 00:00:04,000\nWelt\n\n");
      }),
  );

  // Bug: a FLAC taken out of a cut video said it was as long as the whole.
  it.live("takes FLAC sound out of a cut video into a file as long as it says", () =>
    Effect.gen(function* () {
      const whole = path.join(tempFolder("flac"), "whole.mkv");
      run([
        "-i",
        s("clip.mp4"),
        "-map",
        "0:v:0",
        "-map",
        "0:a:0",
        "-c:v",
        "copy",
        "-c:a",
        "flac",
        whole,
      ]);
      const part = yield* pass({
        files: [{ path: whole, parts: ["picture", "sound:en"] }],
        container: { video: "mkv" },
        section: { from: 4_000, to: 8_000, cut: "keyframes" },
      });
      const sound = yield* pass({
        files: [{ path: part.path, parts: ["sound:en"] }],
        made: "audio",
        parts: ["sound:en"],
        container: { audio: "auto" },
      });
      expect(sound.container).toBe("flac");
      expect(Math.round(seconds(sound.path))).toBe(4);
    }),
  );

  // Versions before 1.2.0 cut a FLAC by copying it, header and all.
  it.live(
    "cuts a delivered FLAC that says it is longer than it is, to its end, and fails one the site sent so as short",
    () =>
      Effect.gen(function* () {
        const folder = tempFolder("flac");
        const [whole, old] = [path.join(folder, "whole.flac"), path.join(folder, "old.flac")];
        run(["-f", "lavfi", "-i", `sine=duration=${SECONDS}`, "-c:a", "flac", whole]);
        run(["-i", whole, "-ss", "4", "-to", "9", "-c", "copy", old]);
        expect(Math.round(seconds(old))).toBe(Number(SECONDS));
        const cut: Partial<PassInput> = {
          files: [{ path: old, parts: ["sound:en"] }],
          made: "audio",
          parts: ["sound:en"],
          container: { audio: "flac" },
          section: { from: 1_000, cut: "keyframes" },
        };
        const out = yield* pass({ ...cut, own: {} });
        expect(Math.round(seconds(out.path))).toBe(4);
        const { e } = yield* passEnd(cut);
        expect(e).toMatchObject({ _tag: "failed", failure: { code: "short_output" } });
      }),
  );

  // Bug: a cut FLAC said it was as long as the whole.
  it.live("splits FLAC sound into files as long as they say, no sample lost or changed", () =>
    Effect.gen(function* () {
      const whole = path.join(tempFolder("flac"), "whole.flac");
      const noise = `anoisesrc=duration=${SECONDS}:sample_rate=8000:seed=1`;
      const deep = ["-sample_fmt", "s32", "-bits_per_raw_sample", "32", "-strict", "experimental"];
      run(["-f", "lavfi", "-i", noise, "-c:a", "flac", ...deep, whole]);
      const samples = (file: string) => run(["-i", file, "-f", "s32le", "-"]);
      const out = yield* splitInto({ path: whole, container: "flac" });
      expect(out.files.map((f) => Math.round(seconds(f.path)))).toEqual([5, 4, 3]);
      const joined = Buffer.concat(out.files.map((f) => samples(f.path)));
      expect(joined.equals(samples(whole))).toBe(true);
    }),
  );

  // The pass kept 0–3 s and 5 s on of the item, so the item's chapters at
  // 5 and 9 s start at 3 and 7 s of its file, on its keyframes at 2 and
  // 6 s; a sponsor marked at the item's 10–11 s lies 2–3 s into the last.
  it.live(
    "splits a file SponsorBlock cut on its chapters shifted by the cut, each with the marks inside it",
    () =>
      Effect.gen(function* () {
        const out = yield* splitInto({
          kept: [{ from: 0, to: 3_000 }, { from: 5_000 }],
          marked: [{ start: 10_000, end: 11_000, category: "sponsor" }],
        });
        expect(out.files.map((f) => [f.title, frameTimes(f.path, "v:0").length])).toEqual([
          ["Intro", 60],
          ["Middle", 120],
          ["End", 180],
        ]);
        expect(chapterTitles(probe(out.files[2]!.path))).toEqual(["End", "Sponsor", "End"]);
        expect(chapterTitles(probe(out.files[0]!.path))).toEqual([]);
      }),
  );

  it.live("leaves a file with one chapter whole, with a notice", () =>
    Effect.gen(function* () {
      const out = yield* splitInto({ chapters: [{ start: 0, title: "Only" }] });
      expect(out).toEqual({ files: [], notices: [{ code: "not_split", params: {} }] });
    }),
  );

  // Bug: its notice said that it held fewer than two chapters.
  it.live(
    "leaves a video whose one keyframe is its first whole, saying why, and splits it where the cut is exact",
    () =>
      Effect.gen(function* () {
        const one = path.join(tempFolder("one-keyframe"), "one.mp4");
        run([
          "-i",
          s("clip.mp4"),
          "-c:v",
          "libx264",
          "-g",
          "9999",
          "-sc_threshold",
          "0",
          "-c:a",
          "copy",
          one,
        ]);
        expect(yield* splitInto({ path: one })).toEqual({
          files: [],
          notices: [{ code: "not_split_on_keyframes", params: { choice: "cut", value: "exact" } }],
        });
        expect((yield* splitInto({ path: one, cut: "exact" })).files).toHaveLength(3);
      }),
  );

  // CI's machines have no graphics card, so each card's trial fails there,
  // and conversions run on the processor; a computer with a card passes its own.
  it.live("lists the graphics cards' encoders the shipped FFmpeg has, and tries each once", () =>
    Effect.gen(function* () {
      const m = yield* media;
      yield* m.warm;
      const cards = m.encoderRows().filter((r) => r.spec.on === "gpu");
      expect(cards.length).toBeGreaterThan(0);
      for (const r of cards) expect(["passed", "failed"]).toContain(r.test);
    }).pipe(Effect.scoped),
  );
});
