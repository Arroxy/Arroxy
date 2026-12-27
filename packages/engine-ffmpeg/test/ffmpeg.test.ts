import { describe, expect, it } from "@effect/vitest";
import { NodeFileSystem } from "@effect/platform-node";
import { Effect, FileSystem, Layer, Sink, Stream } from "effect";
import type { Progress, Report } from "@arroxy/engine/downloader";
import type { Make, ProcessorRun } from "@arroxy/engine/processor";
import { type Command, Spawner } from "@arroxy/engine/values";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  classify,
  convertArgs,
  ffmpeg,
  hardwareEncoders,
  jpegSize,
  loudnessArgs,
  loudnessTags,
  makeArgs,
  trialArgs,
} from "../src/ffmpeg.ts";
import { tempFolder } from "@arroxy/dev/temp";

// What a fake process plays back: lines as FFmpeg printed them.
interface Script {
  readonly stdout?: ReadonlyArray<string>;
  readonly stderr?: ReadonlyArray<string>;
  readonly exit?: number;
}

// A Spawner that answers each command with the script `answer` picks and
// records every command, so a test reads the argv FFmpeg would get.
const fake = (answer: (c: Command) => Script) => {
  const commands: Array<Command> = [];
  const layer = Layer.merge(
    NodeFileSystem.layer,
    Layer.succeed(Spawner, {
      spawn: (c) =>
        Effect.sync(() => {
          commands.push(c);
          const s = answer(c);
          return {
            stdin: Sink.drain,
            stdout: Stream.fromIterable(s.stdout ?? []),
            stderr: Stream.fromIterable(s.stderr ?? []),
            exit: Effect.succeed(s.exit ?? 0),
          };
        }),
    }),
  );
  return { commands, layer };
};

const run: ProcessorRun = {
  tools: {
    ffmpeg: {
      tool: "ffmpeg",
      version: "7.1",
      dir: "/tools/ffmpeg/7.1",
      files: { ffmpeg: "/tools/ffmpeg/7.1/ffmpeg", ffprobe: "/tools/ffmpeg/7.1/ffprobe" },
    },
  },
};

const recording = () => {
  const progress: Array<Progress> = [];
  const report: Report = {
    progress: (p) => Effect.sync(() => void progress.push(p)),
    notice: () => Effect.void,
  };
  return { progress, report };
};

// ffprobe prints its JSON indented over many lines.
const probeOutput = (json: object): Script => ({
  stdout: JSON.stringify(json, null, 4).split("\n"),
});

// ---- ffprobe output (`-show_format -show_streams`) written by hand, not
// recorded from a real run: modeled on what FFmpeg prints for each stream,
// trimmed to the fields that matter here.  The real-tool suites check
// `inspect` against ffprobe itself.

const mp4H264Aac = {
  streams: [
    {
      index: 0,
      codec_name: "h264",
      profile: "High",
      codec_type: "video",
      width: 1920,
      height: 1080,
      pix_fmt: "yuv420p",
      color_transfer: "bt709",
      r_frame_rate: "30000/1001",
      avg_frame_rate: "30000/1001",
      bit_rate: "4428130",
      disposition: { default: 1, attached_pic: 0 },
      tags: { language: "und", handler_name: "ISO Media file produced by Google Inc." },
    },
    {
      index: 1,
      codec_name: "aac",
      profile: "LC",
      codec_type: "audio",
      sample_rate: "44100",
      channels: 2,
      channel_layout: "stereo",
      r_frame_rate: "0/0",
      avg_frame_rate: "0/0",
      bit_rate: "127999",
      disposition: { default: 1, attached_pic: 0 },
      tags: { language: "eng", handler_name: "ISO Media file produced by Google Inc." },
    },
  ],
  format: {
    filename: "/w/a.mp4",
    nb_streams: 2,
    format_name: "mov,mp4,m4a,3gp,3g2,mj2",
    format_long_name: "QuickTime / MOV",
    duration: "212.091000",
    size: "120773651",
    bit_rate: "4555559",
    probe_score: 100,
  },
};

const mp4WithCover = {
  streams: [
    {
      index: 0,
      codec_name: "h264",
      codec_type: "video",
      width: 1280,
      height: 720,
      color_transfer: "bt709",
      r_frame_rate: "25/1",
      avg_frame_rate: "25/1",
      bit_rate: "2000000",
      disposition: { default: 1, attached_pic: 0 },
    },
    {
      index: 1,
      codec_name: "aac",
      codec_type: "audio",
      channels: 6,
      bit_rate: "384000",
      disposition: { default: 1, attached_pic: 0 },
      tags: { language: "eng" },
    },
    {
      index: 2,
      codec_name: "mjpeg",
      codec_type: "video",
      width: 600,
      height: 600,
      r_frame_rate: "90000/1",
      avg_frame_rate: "0/0",
      disposition: { default: 0, attached_pic: 1 },
    },
  ],
  format: { format_name: "mov,mp4,m4a,3gp,3g2,mj2", duration: "60.000000", bit_rate: "2400000" },
};

// A picture's frames' times in seconds, `n` of them `step` apart.
const evenly = (n: number, step: number): ReadonlyArray<number> =>
  Array.from({ length: n }, (_, i) => i * step);

// ffprobe's answer to a read of a stream's packets' times.
const packetTimes = (times: ReadonlyArray<number>): Script =>
  probeOutput({ packets: times.map((t) => ({ pts_time: t.toFixed(6) })) });

// Inspects `path` against ffprobe's answer, and its packets' times for a
// picture stream's frame timing (a steady 30 a second unless given);
// `commands` fills as it runs.
const inspectWith = (
  script: Script,
  path = "/w/a.mp4",
  times: ReadonlyArray<number> = evenly(300, 1 / 30),
) => {
  const { commands, layer } = fake((c) =>
    c.args.includes("packet=pts_time") ? packetTimes(times) : script,
  );
  const inspected = Effect.gen(function* () {
    const p = yield* ffmpeg.open();
    return yield* p.inspect({ path, run });
  }).pipe(Effect.provide(layer));
  return { inspected, commands };
};

describe("inspect", () => {
  it.effect("counts elapsed time for a fragmented MP4 and keeps an indexed MP4's own length", () =>
    Effect.gen(function* () {
      const timing = { start_time: "1000", duration: "1060" };
      const read = (index: object) =>
        inspectWith(
          probeOutput({
            format: { ...timing, format_name: "mov,mp4,m4a,3gp,3g2,mj2" },
            streams: [{ index: 0, codec_type: "video", ...timing, ...index }],
          }),
        ).inspected;
      expect(yield* read({})).toMatchObject({ duration: 60, streams: [{ duration: 60 }] });
      expect(yield* read({ nb_frames: "31800" })).toMatchObject({
        duration: 1060,
        streams: [{ duration: 1060 }],
      });
    }),
  );

  it.effect("takes an attached cover picture as the cover, not the picture", () =>
    Effect.gen(function* () {
      const { streams } = yield* inspectWith(probeOutput(mp4WithCover)).inspected;
      expect(streams.map((s) => [s.index, s.kind])).toEqual([
        [0, "picture"],
        [1, "sound"],
        [2, "cover"],
      ]);
      expect(streams[2]).toEqual({ index: 2, kind: "cover" });
      expect(streams[1]?.channels).toBe(6);
    }),
  );

  it.effect(
    "tells what a file's tags say of its item from one look at its format and streams: Arroxy's key in any case, yt-dlp's purl before a comment and a comment before the URL field, a stream's tags as Ogg keeps them, and never a comment that isn't a link",
    () =>
      Effect.gen(function* () {
        const about = (format: object, streamTags?: object) => {
          const { commands, layer } = fake(() =>
            probeOutput({
              ...mp4H264Aac,
              streams: mp4H264Aac.streams.map((x, i) =>
                i === 0 && streamTags !== undefined ? { ...x, tags: streamTags } : x,
              ),
              format: { ...mp4H264Aac.format, tags: format },
            }),
          );
          return Effect.gen(function* () {
            const p = yield* ffmpeg.open();
            return { about: (yield* p.look({ path: "/w/a.mp4", run })).about, commands };
          }).pipe(Effect.provide(layer));
        };
        const keyed = yield* about({
          ARROXY_ITEM: "youtube/abc",
          comment: "https://www.youtube.com/watch?v=abc",
        });
        expect(keyed.about).toEqual({
          item: "youtube/abc",
          link: "https://www.youtube.com/watch?v=abc",
          fromComment: true,
        });
        expect(keyed.commands).toHaveLength(1);
        expect(
          (yield* about(
            { PURL: "https://a.test/p", comment: "https://a.test/c" },
            { arroxy_item: "a/1" },
          )).about,
        ).toEqual({ item: "a/1", link: "https://a.test/p" });
        expect((yield* about({ comment: "Ripped from my own CD" })).about).toEqual({});
        expect(
          (yield* about({ URL: "https://a.test/u", comment: "https://a.test/c" })).about,
        ).toEqual({ link: "https://a.test/c", fromComment: true });
        expect((yield* about({ url: "https://a.test/u", comment: "Mine" })).about).toEqual({
          link: "https://a.test/u",
        });
      }),
  );

  it.effect("fails unreadable on output that isn't ffprobe's JSON", () =>
    Effect.gen(function* () {
      const truncated = yield* Effect.flip(inspectWith({ stdout: ['{ "streams": ['] }).inspected);
      expect(truncated).toMatchObject({ code: "unreadable", class: { _tag: "final" } });
      const empty = yield* Effect.flip(inspectWith({ stdout: ["{}"] }).inspected);
      expect(empty).toMatchObject({ code: "unreadable", raw: "{}" });
    }),
  );
});

const picture = (index: number) => ({ index, kind: "picture" as const });
const sound = (index: number) => ({ index, kind: "sound" as const });

// Readers of an FFmpeg command line by what FFmpeg makes of it, so a test
// holds whatever order the flags come in.  The values each `name` flag is
// given, wherever it stands:
const flag = (args: ReadonlyArray<string> | undefined, name: string) =>
  args?.flatMap((a, i) => (a === name ? [args[i + 1]] : [])) ?? [];
// The streams the output takes, in its order, each as its input and the
// stream in it:
const mapped = (args: ReadonlyArray<string> | undefined) => {
  const inputs = flag(args, "-i");
  return flag(args, "-map").map((m) => {
    const at = m!.indexOf(":");
    return [inputs[Number(m!.slice(0, at))], m!.slice(at + 1)];
  });
};
// Where FFmpeg reads `input` from and to, in seconds: the -ss and -to
// before its -i, which FFmpeg applies to that input alone.
const seekOf = (args: ReadonlyArray<string> | undefined, input: string) => {
  let since = 0;
  for (let i = 0; i < (args?.length ?? 0); i++)
    if (args![i] === "-i") {
      if (args![i + 1] === input) {
        const own = args!.slice(since, i);
        const to = flag(own, "-to")[0];
        return { from: Number(flag(own, "-ss")[0] ?? 0), to: to === undefined ? to : Number(to) };
      }
      since = i + 2;
    }
  return undefined;
};

// Runs `make` against FFmpeg's answers and returns the ffmpeg argv.
const makeWith = (m: Make, answer: (c: Command) => Script = () => ({}), r: ProcessorRun = run) => {
  const { commands, layer } = fake(answer);
  const { progress, report } = recording();
  return Effect.gen(function* () {
    const p = yield* ffmpeg.open();
    // Scoped as a pass is, so the files `make` writes beside the output go.
    const error = yield* p.make({ make: m, run: r, report }).pipe(
      Effect.scoped,
      Effect.flip,
      Effect.orElseSucceed(() => undefined),
    );
    const last = commands.at(-1);
    return { error, commands, args: last?.file === "ffmpeg" ? last.args : undefined, progress };
  }).pipe(Effect.provide(layer));
};

describe("graphics cards", () => {
  // Hand-written, modeled on `ffmpeg -hide_banner -encoders` from BtbN's
  // and Jellyfin's builds: a legend, then one line per encoder.
  it("lists the graphics cards' encoders FFmpeg has, with the codec each makes", () => {
    const lines = [
      "Encoders:",
      " V..... = Video",
      " ------",
      " V....D libx264              libx264 H.264 / AVC / MPEG-4 AVC / MPEG-4 part 10 (codec h264)",
      " V....D h264_nvenc           NVIDIA NVENC H.264 encoder (codec h264)",
      " V....D hevc_videotoolbox    VideoToolbox H.265 Encoder (codec hevc)",
      " V....D av1_qsv              AV1 (Intel Quick Sync Video acceleration) (codec av1)",
      " V....D h264_vaapi           H.264/AVC (VAAPI) (codec h264)",
      " A....D aac                  AAC (Advanced Audio Coding)",
    ];
    expect(hardwareEncoders(lines)).toEqual([
      { encoder: "h264_nvenc", codec: "h264" },
      { encoder: "hevc_videotoolbox", codec: "hevc" },
      { encoder: "av1_qsv", codec: "av1" },
    ]);
  });

  it.each([
    [
      "VideoToolbox, at its quality, on the card alone",
      { codec: "h264", encoder: "h264_videotoolbox", quality: 62, depth: 8 },
      {
        "-c:v:0": ["h264_videotoolbox"],
        "-q:v:0": ["62"],
        "-allow_sw:v:0": ["0"],
        "-pix_fmt:v:0": ["nv12"],
        "-crf:v:0": [],
      },
    ],
    [
      "NVENC, H.265 at 10 bits, at its CQ and preset",
      { codec: "hevc", encoder: "hevc_nvenc", quality: 24, speed: "p6", depth: 10 },
      {
        "-c:v:0": ["hevc_nvenc"],
        "-cq:v:0": ["24"],
        "-preset:v:0": ["p6"],
        "-pix_fmt:v:0": ["p010le"],
        "-profile:v:0": ["main10"],
        "-tag:v:0": ["hvc1"],
      },
    ],
    // Bug: a conversion at Automatic could spend more than the download's
    // picture did; each card takes the cap as its own rate control does.
    [
      "NVENC, AV1 at its CQ, its peak rate capped",
      { codec: "av1", encoder: "av1_nvenc", quality: 34, depth: 8, maxRate: 1_500_000 },
      {
        "-rc:v:0": ["vbr"],
        "-cq:v:0": ["34"],
        "-maxrate:v:0": ["1395000"],
      },
    ],
    [
      "Quick Sync, capped: QVBR, its average at the cap",
      { codec: "av1", encoder: "av1_qsv", quality: 30, depth: 8, maxRate: 1_500_000 },
      {
        "-global_quality:v:0": ["30"],
        "-b:v:0": ["1455000"],
        "-maxrate:v:0": ["2910000"],
      },
    ],
    [
      "VideoToolbox, capped by its data rate limit",
      { codec: "hevc", encoder: "hevc_videotoolbox", quality: 62, depth: 8, maxRate: 1_500_000 },
      { "-q:v:0": ["62"], "-maxrate:v:0": ["1455000"] },
    ],
    [
      "AMF, AV1 at its constant QP",
      { codec: "av1", encoder: "av1_amf", quality: 128, depth: 8 },
      { "-rc:v:0": ["cqp"], "-qp_i:v:0": ["128"], "-maxrate:v:0": [], "-b:v:0": [] },
    ],
    [
      "AMF, capped: peak-constrained VBR, its average at the cap",
      { codec: "av1", encoder: "av1_amf", quality: 128, depth: 8, maxRate: 1_500_000 },
      {
        "-rc:v:0": ["vbr_peak"],
        "-qp_i:v:0": [],
        "-b:v:0": ["1455000"],
        "-maxrate:v:0": ["2910000"],
      },
    ],
    [
      "Quick Sync, HDR made SDR in BT.709",
      { codec: "h264", encoder: "h264_qsv", quality: 28, depth: 8, sdr: true },
      {
        "-c:v:0": ["h264_qsv"],
        "-global_quality:v:0": ["28"],
        "-color_trc:v:0": ["bt709"],
        "-pix_fmt:v:0": [],
      },
    ],
  ] as const)("converts on %s", (_, picture, flags) => {
    const args = convertArgs(picture, "mp4");
    for (const [name, values] of Object.entries(flags)) expect(flag(args, name)).toEqual(values);
  });
  // Bug: the trial encoded with no quality, preset or 10 bits, so a card
  // could pass it and fail every real conversion, such as an Intel Mac's
  // VideoToolbox, which takes no constant quality.
  it("tries a card as a conversion would, with its quality and preset, at each depth its codec may be asked", () => {
    const nvenc = trialArgs({ encoder: "hevc_nvenc", codec: "hevc" });
    expect(
      nvenc.map((a) => [flag(a, "-cq:v:0"), flag(a, "-pix_fmt:v:0"), flag(a, "-profile:v:0")]),
    ).toEqual([
      [["24"], ["nv12"], []],
      [["24"], ["p010le"], ["main10"]],
    ]);
    const vt = trialArgs({ encoder: "h264_videotoolbox", codec: "h264" });
    expect(vt.map((a) => [flag(a, "-q:v:0"), flag(a, "-allow_sw:v:0")])).toEqual([[["62"], ["0"]]]);
  });
});

describe("make", () => {
  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.effect.each's Effect.gen
  it.effect.each([
    [
      "VP9 to H.264 at 8 bits and a constant rate",
      { codec: "h264", quality: 22, speed: "medium", depth: 8, frameRate: 30000 / 1001 },
      "mp4",
      {
        "-c:v:0": ["libx264"],
        "-crf:v:0": ["22"],
        "-preset:v:0": ["medium"],
        "-pix_fmt:v:0": ["yuv420p"],
        "-fps_mode:v:0": ["cfr"],
        "-r:v:0": [String(30000 / 1001)],
        "-filter:v:0": ["crop=trunc(iw/2)*2:trunc(ih/2)*2"],
        "-tag:v:0": [],
        "-maxrate:v:0": [],
      },
    ],
    [
      "H.264 to AV1, at most the download's rate (SVT-AV1's capped CRF)",
      { codec: "av1", quality: 32, depth: 8, maxRate: 800_000 },
      "mp4",
      {
        "-c:v:0": ["libsvtav1"],
        "-crf:v:0": ["32"],
        "-maxrate:v:0": ["776000"],
        "-bufsize:v:0": ["1552000"],
        "-rc_init_occupancy:v:0": ["776000"],
        "-svtav1-params:v:0": ["mbr-overshoot-pct=0"],
      },
    ],
    [
      "HDR to AV1 made SDR, capped: both in SVT-AV1's one parameter list",
      { codec: "av1", quality: 32, depth: 8, sdr: true, maxRate: 800_000 },
      "mkv",
      {
        "-svtav1-params:v:0": [
          "color-primaries=1:transfer-characteristics=1:matrix-coefficients=1:mbr-overshoot-pct=0",
        ],
      },
    ],
    [
      "VP9 to H.265, at most the download's rate (x265's VBV)",
      { codec: "hevc", quality: 24, depth: 8, maxRate: 800_000 },
      "mp4",
      {
        "-c:v:0": ["libx265"],
        "-maxrate:v:0": ["776000"],
        "-bufsize:v:0": ["1552000"],
      },
    ],
    [
      "HDR to H.264, tone-mapped to SDR in BT.709",
      { codec: "h264", quality: 26, speed: "slow", depth: 8, sdr: true },
      "mp4",
      {
        "-c:v:0": ["libx264"],
        "-pix_fmt:v:0": [],
        "-x264-params:v:0": ["colorprim=bt709:transfer=bt709:colormatrix=bt709"],
        "-fps_mode:v:0": [],
      },
    ],
    [
      "HDR to H.265 at 10 bits, tagged for Apple's players in MP4",
      { codec: "hevc", quality: 24, depth: 10 },
      "mp4",
      {
        "-c:v:0": ["libx265"],
        "-crf:v:0": ["24"],
        "-preset:v:0": ["medium"],
        "-pix_fmt:v:0": ["yuv420p10le"],
        "-tag:v:0": ["hvc1"],
      },
    ],
    [
      "to AV1 in Matroska at its preset",
      { codec: "av1", quality: 38, speed: "5", depth: 10 },
      "mkv",
      {
        "-c:v:0": ["libsvtav1"],
        "-crf:v:0": ["38"],
        "-preset:v:0": ["5"],
        "-pix_fmt:v:0": ["yuv420p10le"],
        "-tag:v:0": [],
      },
    ],
  ] as const)("converts the picture %s, a cover staying copied", ([, picture, container, flags]) =>
    Effect.gen(function* () {
      const { args, error } = yield* makeWith({
        inputs: [{ path: "/w/313.webm", streams: [{ index: 0, kind: "picture" }] }],
        container,
        sound: "copy",
        picture,
        cover: "/w/cover.jpg",
        output: `/w/media.${container}`,
      });
      expect(error).toBeUndefined();
      expect(flag(args, "-c:v")).toEqual(["copy"]);
      for (const [name, values] of Object.entries(flags)) expect(flag(args, name)).toEqual(values);
      if ("sdr" in picture) expect(flag(args, "-filter:v:0")[0]).toMatch(/tonemap=tonemap=hable/);
    }),
  );

  // The picture's packets, 30 frames a second from 0, are what it is sought
  // by: FFmpeg's seek keeps the frame on screen at the start, so a start
  // between two frames is moved to the first frame after it.
  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.effect.each's Effect.gen
  it.effect.each([
    ["on a frame", 5_000, "5.000000"],
    ["between two frames, a millisecond before one", 5_099, "5.100000"],
    ["between two frames, a millisecond after one", 5_101, "5.133334"],
  ] as const)(
    "converts a picture cut exactly to one stretch from a time %s in one run, sought to its first frame",
    ([, from, seek]) =>
      Effect.gen(function* () {
        const { args, commands, error } = yield* makeWith(
          {
            inputs: [
              {
                path: "/w/313.webm",
                keep: [{ from, to: 9_000 }],
                streams: [{ index: 0, kind: "picture" }],
              },
            ],
            container: "mp4",
            sound: "copy",
            exact: true,
            picture: { codec: "h264", quality: 22, depth: 8 },
            output: "/w/media.mp4",
          },
          (c) => (c.file === "ffprobe" ? pictureProbe({ keys: [0, 2, 4, 6, 8] }) : {}),
        );
        expect(error).toBeUndefined();
        // The file's start, which places the window, then its packets.
        expect(commands.map((c) => c.file)).toEqual(["ffprobe", "ffprobe", "ffmpeg"]);
        expect(flag(args, "-ss")).toEqual([seek]);
        expect(flag(args, "-to")).toEqual(["9.000000"]);
        expect(flag(args, "-c:v:0")).toEqual(["libx264"]);
      }),
  );

  // The conversion's filters go into the graph, whatever encodes: a stream
  // a complex graph feeds takes no `-filter:v:0` of its own.
  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.effect.each's Effect.gen
  it.effect.each([
    ["a card's encoder", { encoder: "h264_videotoolbox", codec: "h264", quality: 60, depth: 8 }],
    ["a tone-mapped picture", { codec: "h264", quality: 22, depth: 8, sdr: true }],
  ] as const)("cuts several stretches in the graph that converts it with %s", ([, picture]) =>
    Effect.gen(function* () {
      const { args, error } = yield* makeWith({
        inputs: [
          {
            path: "/w/313.webm",
            keep: [
              { from: 500, to: 3_000 },
              { from: 5_000, to: 9_000 },
            ],
            streams: [{ index: 0, kind: "picture" }],
          },
        ],
        container: "mp4",
        sound: "copy",
        exact: true,
        picture,
        output: "/w/media.mp4",
      });
      expect(error).toBeUndefined();
      // Read whole up to the last stretch's end.
      expect(seekOf(args, "file:/w/313.webm")).toEqual({ from: 0, to: 9 });
      expect(flag(args, "-filter:v:0")).toEqual([]);
      expect(flag(args, "-filter_complex")[0]).toContain(
        "sdr" in picture ? "tonemap=tonemap=hable" : "crop=trunc(iw/2)*2",
      );
      // An SDR picture's graph ends with HDR10's side data dropped.
      if ("sdr" in picture)
        expect(flag(args, "-filter_complex")[0]).toMatch(
          /type=MASTERING_DISPLAY_METADATA,sidedata=mode=delete:type=CONTENT_LIGHT_LEVEL\[cut\]$/,
        );
      expect(flag(args, "-c:v:0")).toEqual(["encoder" in picture ? picture.encoder : "libx264"]);
    }),
  );

  it.effect("reports progress in seconds of the duration, skipping N/A", () =>
    Effect.gen(function* () {
      const { args, progress, error } = yield* makeWith(
        {
          inputs: [{ path: "/w/251.webm", streams: [sound(0)] }],
          container: "mp3",
          sound: { codec: "mp3" },
          output: "/w/convert.mp3",
          duration: 10,
        },
        () => ({
          stdout: [
            "bitrate=N/A",
            "total_size=N/A",
            "out_time_us=N/A",
            "out_time_ms=N/A",
            "out_time=N/A",
            "dup_frames=0",
            "drop_frames=0",
            "speed=N/A",
            "progress=continue",
            "bitrate=N/A",
            "total_size=0",
            "out_time_us=-23220",
            "out_time_ms=-23220",
            "out_time=-00:00:00.023220",
            "speed=N/A",
            "progress=continue",
            "bitrate= 320.1kbits/s",
            "total_size=100352",
            "out_time_us=2500000",
            "out_time_ms=2500000",
            "out_time=00:00:02.500000",
            "dup_frames=0",
            "drop_frames=0",
            "speed=2.5x",
            "progress=continue",
            "bitrate= 320.0kbits/s",
            "total_size=400000",
            "out_time_us=9990000",
            "out_time_ms=9990000",
            "out_time=00:00:09.990000",
            "speed=3.1x",
            "progress=end",
          ],
        }),
      );
      expect(error).toBeUndefined();
      expect(flag(args, "-progress")).toEqual(["pipe:1"]);
      expect(progress).toEqual([
        { done: 0, total: 10, unit: "seconds" },
        { done: 2.5, total: 10, unit: "seconds", rate: 2.5 },
        { done: 10, total: 10, unit: "seconds", rate: 3.1 },
      ]);
    }),
  );

  it.effect("reports progress in bytes without a duration", () =>
    Effect.gen(function* () {
      const { progress } = yield* makeWith(
        {
          inputs: [{ path: "/w/a.mp4", streams: [picture(0), sound(1)] }],
          container: "mkv",
          sound: "copy",
          output: "/w/out.mkv",
        },
        () => ({
          stdout: [
            "frame=0",
            "fps=0.00",
            "stream_0_0_q=-1.0",
            "total_size=N/A",
            "out_time_us=N/A",
            "progress=continue",
            "frame=1200",
            "fps=600.00",
            "stream_0_0_q=-1.0",
            "total_size=52428800",
            "out_time_us=40000000",
            "progress=end",
          ],
        }),
      );
      expect(progress).toEqual([{ done: 52428800, unit: "bytes" }]);
    }),
  );

  it.effect("fails spawn_error when FFmpeg wasn't readied", () =>
    Effect.gen(function* () {
      const { error } = yield* makeWith(
        {
          inputs: [{ path: "/w/a.mp4", streams: [picture(0)] }],
          container: "mp4",
          sound: "copy",
          output: "/w/o.mp4",
        },
        undefined,
        { tools: {} },
      );
      expect(error).toMatchObject({ _tag: "spawn_error", tool: "ffmpeg" });
    }),
  );
});

describe("the error table", () => {
  const merge: Make = {
    inputs: [
      { path: "/w/f1.mp4", streams: [picture(0)] },
      { path: "/w/f1.mp4.m4a", streams: [sound(0)] },
    ],
    container: "webm",
    sound: "copy",
    output: "/w/merge.webm",
  };
  const rows: ReadonlyArray<readonly [string, ReadonlyArray<string>, object]> = [
    [
      "a missing moov atom, naming the input by path",
      [
        "[mov,mp4,m4a,3gp,3g2,mj2 @ 0x14c704200] moov atom not found",
        "[in#1 @ 0x600002d1c000] Error opening input: Invalid data found when processing input",
        "Error opening input file file:/w/f1.mp4.m4a.",
        "Error opening input files: Invalid data found when processing input",
      ],
      {
        code: "corrupt_input",
        params: { path: "/w/f1.mp4.m4a" },
        said: "f1.mp4.m4a: moov atom not found",
      },
    ],
    [
      "FFmpeg 6's form, the path before the message",
      ["file:/w/f1.mp4: Invalid data found when processing input"],
      {
        code: "corrupt_input",
        params: { path: "/w/f1.mp4" },
        said: "f1.mp4: Invalid data found when processing input",
      },
    ],
    [
      "a demuxing error naming the input by number",
      [
        "[in#1/mov,mp4,m4a,3gp,3g2,mj2 @ 0x600] Error during demuxing: Invalid data found when processing input",
      ],
      { code: "corrupt_input", params: { path: "/w/f1.mp4.m4a" } },
    ],
    [
      "a truncated file, naming the input by number",
      // Captured: FFmpeg 8 on a truncated M4A, the second input (manual.yml
      // run 9929, 2026-12-16).
      ["[in#1/mov,mp4,m4a,3gp,3g2,mj2 @ 0x5654f0a0fe40] stream 0, offset 0xe66e: partial file"],
      { code: "corrupt_input", params: { path: "/w/f1.mp4.m4a" } },
    ],
    [
      "a decoding error naming its input stream",
      [
        "[aist#1:0/aac @ 0x6000] Error while decoding stream #1:0: Invalid data found when processing input",
      ],
      { code: "corrupt_input", params: { path: "/w/f1.mp4.m4a" } },
    ],
    [
      "a full disk",
      [
        "[out#0/webm @ 0x600003a10000] Error writing trailer: No space left on device",
        "[out#0/webm @ 0x600003a10000] Error closing file: No space left on device",
      ],
      { code: "no_space" },
    ],
    [
      "a file past the largest a FAT32 drive takes",
      // Hand-written: the full disk's lines with the system's words for EFBIG.
      ["[out#0/mp4 @ 0x600003a10000] Error writing trailer: File too large"],
      { code: "file_too_big" },
    ],
    [
      "WebM refusing a codec",
      [
        "[webm @ 0x12f004080] Only VP8 or VP9 or AV1 video and Vorbis or Opus audio and WebVTT subtitles are supported for WebM.",
        "[out#0/webm @ 0x600001e1c000] Could not write header (incorrect codec parameters ?): Invalid argument",
      ],
      {
        code: "container",
        params: { container: "webm" },
        said: "Only VP8 or VP9 or AV1 video and Vorbis or Opus audio and WebVTT subtitles are supported for WebM.",
      },
    ],
    [
      "the MP3 muxer refusing a second stream",
      ["[mp3 @ 0x12f004080] Invalid audio stream. Exactly one MP3 audio stream is required."],
      { code: "container", params: { container: "webm" } },
    ],
    [
      "a muxer's line naming a file the pass wrote beside its output, by its name alone",
      [
        "[matroska @ 0x6000] Could not find tag for codec dvd_subtitle in stream #2 of /w/merge.webm.meta.txt, codec not currently supported in container",
      ],
      {
        code: "container",
        params: { container: "webm" },
        said: "Could not find tag for codec dvd_subtitle in stream #2 of merge.webm.meta.txt, codec not currently supported in container",
      },
    ],
    [
      // Hand-written, its last line as FFmpeg 9.0.2 printed it.
      "anything else, with the raw lines, each file in them by its name alone",
      [
        "[out#0/webm @ 0x6000] Could not open file /w/merge.webm.",
        "Error opening output file file:/w/merge.webm.",
      ],
      {
        code: "ffmpeg",
        raw: "[out#0/webm @ 0x6000] Could not open file merge.webm.\nError opening output file file:merge.webm.",
      },
    ],
    [
      "anything else, with the raw lines",
      [
        "[aost#0:0 @ 0x6000] Unknown encoder 'libfdk_aac'",
        "Error opening output files: Encoder not found",
      ],
      {
        code: "ffmpeg",
        raw: "[aost#0:0 @ 0x6000] Unknown encoder 'libfdk_aac'\nError opening output files: Encoder not found",
      },
    ],
  ];
  it.each(rows)("%s", (_, stderr, expected) => {
    expect(classify(stderr, merge, makeArgs(merge, { tools: {} }))).toMatchObject({
      _tag: "engine_error",
      class: { _tag: "final" },
      ...expected,
    });
  });

  // Bug: an input number was read as the place in `make`'s inputs, so a
  // piece cut of the second input, or an input read after a cut input's
  // lists, named another file, which the pass then fetched again.
  it("names the input by its number in the command that failed: a piece of the second input's, one read after a cut input's lists, a cut input's list as that input, one all its inputs stand for with no number, and none of several it can't tell apart", () => {
    const failing = (n: number) => [
      `[in#${n}/mov,mp4,m4a,3gp,3g2,mj2 @ 0x600] Error during demuxing: Invalid data found when processing input`,
    ];
    const piece = [
      "-i",
      "file:/w/f1.mp4.m4a",
      "-map",
      "0:0",
      "-c",
      "copy",
      "/w/merge.webm.1.sound0.mka",
    ];
    expect(classify(failing(0), merge, piece)).toMatchObject({
      code: "corrupt_input",
      params: { path: "/w/f1.mp4.m4a" },
    });
    const clip: Make = {
      inputs: [
        { path: "/w/f1.mp4", streams: [picture(0), sound(1)] },
        { path: "/w/f1.mka", streams: [sound(0)] },
      ],
      container: "mkv",
      sound: "copy",
      output: "/w/o.mkv",
    };
    const lists = makeArgs(
      clip,
      { tools: {} },
      {
        cut: {
          0: {
            picture: { list: "/w/o.mkv.0.picture.ffconcat" },
            sound: { list: "/w/o.mkv.0.sound.ffconcat", offset: 0 },
          },
        },
      },
    );
    expect(classify(failing(2), clip, lists)).toMatchObject({ params: { path: "/w/f1.mka" } });
    // A list the engine wrote stands for the input its pieces were cut from.
    expect(classify(failing(1), clip, lists)).toMatchObject({ params: { path: "/w/f1.mp4" } });
    // A sound cut alone is read from its list, and its file for its tags.
    const alone: Make = { ...clip, inputs: [{ path: "/w/f1.mka", streams: [sound(0)] }] };
    const sounds = { list: "/w/o.mkv.0.sound.ffconcat", offset: 0 };
    expect(
      classify(
        [
          "[aost#0:0/copy @ 0x600] Error submitting a packet: Invalid data found when processing input",
        ],
        alone,
        makeArgs(alone, { tools: {} }, { cut: { 0: { sound: sounds } } }),
      ),
    ).toMatchObject({ code: "corrupt_input", params: { path: "/w/f1.mka" } });
    // A line naming none of several inputs names none, never a guess.
    const none = classify(
      ["[mov,mp4,m4a,3gp,3g2,mj2 @ 0x14c704200] stream 0, offset 0x1f4a2c: partial file"],
      merge,
      makeArgs(merge, { tools: {} }),
    );
    expect(none).toMatchObject({ code: "corrupt_input" });
    expect(none).not.toHaveProperty("params");
  });
});

// ---- embedding, cutting and stills

const subtitle = (language: string, title?: string, codec?: "timed_text" | "vtt" | "srt") => ({
  index: 0,
  kind: "subtitle" as const,
  language,
  ...(title === undefined ? {} : { title }),
  ...(codec === undefined ? {} : { codec }),
});
const merge: Make = {
  inputs: [
    { path: "/w/v.mp4", streams: [picture(0)] },
    { path: "/w/a.m4a", streams: [sound(0)] },
  ],
  container: "mp4",
  sound: "copy",
  output: "/w/out.mp4",
};

describe("make embeds", () => {
  it.effect("writes text subtitles into MP4 as mov_text, each tagged and titled", () =>
    Effect.gen(function* () {
      const { args } = yield* makeWith({
        ...merge,
        inputs: [
          ...merge.inputs,
          {
            path: "/w/embed.0.en.srt",
            streams: [subtitle("en", "Auto-generated", "timed_text")],
          },
          { path: "/w/embed.1.pt-BR.srt", streams: [subtitle("pt-BR", undefined, "timed_text")] },
          // YouTube's old code for Hebrew.
          { path: "/w/embed.2.iw.srt", streams: [subtitle("iw", undefined, "timed_text")] },
        ],
      });
      expect(mapped(args).slice(2)).toEqual([
        ["file:/w/embed.0.en.srt", "0"],
        ["file:/w/embed.1.pt-BR.srt", "0"],
        ["file:/w/embed.2.iw.srt", "0"],
      ]);
      expect(flag(args, "-c:s:0")).toEqual(["mov_text"]);
      expect(flag(args, "-c:s:1")).toEqual(["mov_text"]);
      expect(flag(args, "-metadata:s:2")).toEqual(["language=eng", "title=Auto-generated"]);
      expect(flag(args, "-metadata:s:3")).toEqual(["language=por"]);
      expect(flag(args, "-metadata:s:4")).toEqual(["language=heb"]);
    }),
  );

  it.effect("writes Arroxy's key for the item as a tag of its own, beside the others", () =>
    Effect.gen(function* () {
      const output = path.join(tempFolder("ffmpeg"), "out.mkv");
      let written = "";
      yield* makeWith(
        { ...merge, container: "mkv", output, tags: { title: "T", item: "youtube/abc" } },
        (c) => {
          if (c.file === "ffmpeg") written = fs.readFileSync(`${output}.meta.txt`, "utf8");
          return {};
        },
      );
      expect(written).toBe(";FFMETADATA1\ntitle=T\nARROXY_ITEM=youtube/abc\n");
    }),
  );

  // Other users of a computer can read a command line, and a crash may have
  // left a file there that they can read too.
  it.effect(
    "a file's tags, the link it came from among them, reach FFmpeg in a file only its user may read, gone after the pass, never on its command line; an empty artist still takes the old one out",
    () =>
      Effect.gen(function* () {
        const output = path.join(tempFolder("ffmpeg"), "out.mp4");
        const meta = `${output}.meta.txt`;
        fs.writeFileSync(meta, "left", { mode: 0o644 });
        let mode = 0;
        let written = "";
        const { args } = yield* makeWith(
          {
            ...merge,
            output,
            tags: { title: "Holiday", artist: "", link: "https://fake.test/watch?key=s3cret" },
          },
          (c) => {
            if (c.file !== "ffmpeg") return {};
            mode = fs.statSync(meta).mode;
            written = fs.readFileSync(meta, "utf8");
            return {};
          },
        );
        expect(args!.join(" ")).not.toMatch(/Holiday|fake\.test/);
        expect(flag(args, "-metadata")).toContain("artist=");
        expect(written).toContain("\ncomment=https://fake.test/watch?key\\=s3cret\n");
        if (process.platform !== "win32") expect(mode & 0o077).toBe(0);
        expect(fs.existsSync(meta)).toBe(false);
      }),
  );

  // An MP3 as FFmpeg 9.0 writes its tags, by hand after its real output: the
  // artists, the words and the link each in a text frame of its own.
  const frame = (id: string, ...body: ReadonlyArray<string>) => {
    const text = Buffer.from(`\x03${body.join("\0")}\0`);
    return Buffer.concat([Buffer.from([...Buffer.from(id), 0, 0, 0, text.length, 0, 0]), text]);
  };
  const link = "https://a.test/watch?v=1";
  const samples = Buffer.from("the sound");
  const tagged = Buffer.concat([
    frame("TXXX", "ARTISTS", "Ana\x1fBjörn"),
    frame("TXXX", "URL", link),
    frame("TXXX", "XXX", "Рядок"),
    frame("TSSE", "Lavf63"),
    Buffer.alloc(10),
  ]);
  const mp3 = Buffer.concat([
    Buffer.from([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, tagged.length >> 7, tagged.length & 0x7f]),
    tagged,
    samples,
  ]);
  // Makes it on a drive that fails one kind of call on an open file, a write
  // once half its bytes are there.
  const onDrive = (fails: "sync" | "writeAll" | "close", more: Partial<Make>) =>
    Effect.gen(function* () {
      const output = path.join(tempFolder("ffmpeg"), "out.mp3");
      const { commands, layer } = fake(() => {
        fs.writeFileSync(output, mp3);
        return {};
      });
      const drive = Layer.effect(
        FileSystem.FileSystem,
        Effect.map(FileSystem.FileSystem, (real) => {
          const refused = real.access(path.join(output, "none"));
          return {
            ...real,
            open: (...a: Parameters<typeof real.open>) =>
              Effect.gen(function* () {
                if (fails === "close") yield* Effect.addFinalizer(() => Effect.orDie(refused));
                const file = yield* real.open(...a);
                return new Proxy(file, {
                  get: (t, k) => {
                    if (k === fails)
                      return k === "sync"
                        ? refused
                        : (b: Uint8Array) =>
                            Effect.andThen(t.writeAll(b.subarray(0, b.length / 2)), refused);
                    const v: unknown = Reflect.get(t, k, t);
                    return typeof v === "function" ? v.bind(t) : v;
                  },
                });
              }),
          };
        }),
      ).pipe(Layer.provideMerge(layer));
      const ended = yield* Effect.gen(function* () {
        const p = yield* ffmpeg.open();
        const { report } = recording();
        const make: Make = {
          inputs: [{ path: "/w/a.webm", streams: [{ index: 0, kind: "sound" }] }],
          container: "mp3",
          sound: "copy",
          output,
          ...more,
        };
        return yield* Effect.result(Effect.scoped(p.make({ make, run, report })));
      }).pipe(Effect.provide(drive));
      return { ended: ended._tag, runs: commands.length, file: fs.readFileSync(output) };
    });

  // Bug: on such a drive a song lost its words, and its artists one by one.
  it.effect(
    "an MP3 made on a drive that can't flush, as some shares can't, has its artists one by one, its words and its link, its sound where it was",
    () =>
      Effect.gen(function* () {
        const { ended, runs, file } = yield* onDrive("sync", {
          tags: { title: "T", artists: ["Ana", "Björn"], link },
          lyrics: { text: "Рядок" },
        });
        expect([ended, runs]).toEqual(["Success", 1]);
        expect(file.includes("ARTISTS\0Ana\0Björn\0")).toBe(true);
        expect(file.includes("\x03XXX\0Рядок\0")).toBe(true);
        expect(file.includes("USLT")).toBe(true);
        expect(file.includes(`\0\0${link}`)).toBe(true);
        expect(file.includes("WXXX")).toBe(true);
        expect(file.length).toBe(mp3.length);
        expect(file.subarray(-samples.length)).toEqual(samples);
      }),
  );

  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
  it.effect.each([
    ["stops writing halfway", "writeAll"],
    ["loses, and tells only as the file closes,", "close"],
  ] as const)("an MP3 whose link the drive %s fails, and is never called made", ([, fails]) =>
    Effect.gen(function* () {
      const { ended } = yield* onDrive(fails, { tags: { title: "T", link } });
      expect(ended).toBe("Failure");
    }),
  );

  // Bug: a file `make` couldn't write kept the person's folder in its failure.
  it.effect(
    "a file it can't write beside the output fails with the file system's words, naming the file by its name alone",
    () =>
      Effect.gen(function* () {
        const folder = path.join(tempFolder("ffmpeg"), "gone");
        const { error } = yield* makeWith({
          inputs: [{ path: "/w/a.webm", streams: [sound(0)] }],
          container: "opus",
          sound: "copy",
          chapters: [{ start: 0, end: 1_000, title: "One" }],
          output: path.join(folder, "out.opus"),
        });
        expect(error).toMatchObject({ code: "ffmpeg" });
        const raw = error?._tag === "engine_error" ? error.raw : undefined;
        expect(raw).toMatch(/NotFound|ENOENT/);
        expect(raw).toContain("out.opus.meta.txt");
        expect(raw).not.toContain(folder);
      }),
  );

  // Bug: FFmpeg's own Ogg writer rounds a chapter start's seconds up from 500 ms on, so
  // Arroxy writes the Vorbis chapter tags itself, the milliseconds cut off, never rounded.
  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.effect.each's Effect.gen
  it.effect.each(["opus", "ogg"] as const)(
    "writes %s chapters as Vorbis comment tags from the FFMETADATA file, not as chapters",
    (container) =>
      Effect.gen(function* () {
        const dir = tempFolder("ffmpeg");
        const meta = path.join(dir, `out.${container}.meta.txt`);
        const chapters = [
          { start: 0, end: 499, title: "Zero" },
          { start: 499, end: 500, title: "Just before" },
          { start: 500, end: 3_700, title: "Half = a; #second" },
          { start: 3_700, end: 59_999, title: "Rounds up" },
          { start: 59_999, end: 3_599_999, title: "A minute" },
          { start: 3_599_999, end: 3_600_000, title: "An hour" },
          { start: 3_723_004, end: 4_000_000, title: "Over it" },
        ];
        for (const tags of ["none", undefined] as const) {
          let written = "";
          const { args } = yield* makeWith(
            {
              inputs: [{ path: "/w/a.webm", streams: [sound(0)] }],
              container,
              sound: "copy",
              ...(tags === undefined ? {} : { tags }),
              chapters,
              output: path.join(dir, `out.${container}`),
            },
            (c) => {
              if (c.file === "ffmpeg") written = fs.readFileSync(meta, "utf8");
              return {};
            },
          );
          expect(flag(args, "-map_chapters")).toEqual(["-1"]);
          // The chapters ride in the file's global tags, with the first input's after them.
          expect(flag(args, "-map_metadata:g")).toEqual(tags === "none" ? ["1"] : ["1", "0"]);
          expect(written).toBe(
            [
              ";FFMETADATA1",
              "CHAPTER001=00:00:00.000",
              "CHAPTER001NAME=Zero",
              "CHAPTER002=00:00:00.499",
              "CHAPTER002NAME=Just before",
              "CHAPTER003=00:00:00.500",
              "CHAPTER003NAME=Half \\= a\\; \\#second",
              "CHAPTER004=00:00:03.700",
              "CHAPTER004NAME=Rounds up",
              "CHAPTER005=00:00:59.999",
              "CHAPTER005NAME=A minute",
              "CHAPTER006=00:59:59.999",
              "CHAPTER006NAME=An hour",
              "CHAPTER007=01:02:03.004",
              "CHAPTER007NAME=Over it",
              "",
            ].join("\n"),
          );
        }
        fs.rmSync(dir, { recursive: true, force: true });
      }),
  );

  // FLAC's muxer writes no chapters, and the other containers keep theirs as chapters.
  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.effect.each's Effect.gen
  it.effect.each(["flac", "mkv", "m4a"] as const)(
    "writes %s chapters as FFMETADATA chapters, as before",
    (container) =>
      Effect.gen(function* () {
        const dir = tempFolder("ffmpeg");
        const meta = path.join(dir, `out.${container}.meta.txt`);
        let written = "";
        const { args } = yield* makeWith(
          {
            inputs: [{ path: "/w/a.webm", streams: [sound(0)] }],
            container,
            sound: "copy",
            chapters: [{ start: 3_700, end: 9_000, title: "Main" }],
            output: path.join(dir, `out.${container}`),
          },
          (c) => {
            if (c.file === "ffmpeg") written = fs.readFileSync(meta, "utf8");
            return {};
          },
        );
        expect(flag(args, "-map_chapters")).toEqual(["1"]);
        expect(written).toBe(
          ";FFMETADATA1\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=3700\nEND=9000\ntitle=Main\n",
        );
        fs.rmSync(dir, { recursive: true, force: true });
      }),
  );

  // Bug: an MP4 whose site text ran to some 16,000 characters couldn't be
  // finished on Windows, whose command lines hold 32,767.
  it.effect(
    "a long description reaches FFmpeg in the FFMETADATA file, so no command line is too long for Windows, and a NUL in a tag is left out",
    () =>
      Effect.gen(function* () {
        const dir = tempFolder("ffmpeg");
        let written = "";
        const { args } = yield* makeWith(
          {
            inputs: [{ path: "/w/a.mp4", streams: [sound(0)] }],
            container: "m4a",
            sound: "copy",
            tags: { title: "Short\0", description: `${"a=b\r\n".repeat(5_000)}\\` },
            output: path.join(dir, "out.m4a"),
          },
          (c) => {
            const meta = path.join(dir, "out.m4a.meta.txt");
            if (c.file === "ffmpeg" && fs.existsSync(meta)) written = fs.readFileSync(meta, "utf8");
            return {};
          },
        );
        expect(args!.join(" ").length).toBeLessThan(2_000);
        expect(flag(args, "-map_metadata:g")).toEqual(["1", "0"]);
        const text = `${"a\\=b\\\r\\\n".repeat(5_000)}\\\\ `;
        expect(written).toBe(`;FFMETADATA1\ntitle=Short\ndescription=${text}\nsynopsis=${text}\n`);
        fs.rmSync(dir, { recursive: true, force: true });
      }),
  );

  it.effect("writes Ogg's cover as a picture block tag from the FFMETADATA file", () =>
    Effect.gen(function* () {
      const dir = tempFolder("ffmpeg");
      // A JPEG's start of image, then a 2×3 baseline frame header.
      const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, 0, 3, 0, 2, 3, 1]);
      fs.writeFileSync(path.join(dir, "cover.jpg"), jpeg);
      let written = "";
      const { args } = yield* makeWith(
        {
          inputs: [{ path: "/w/a.webm", streams: [sound(0)] }],
          container: "opus",
          sound: "copy",
          tags: "none",
          cover: path.join(dir, "cover.jpg"),
          output: path.join(dir, "out.opus"),
        },
        (c) => {
          if (c.file === "ffmpeg")
            written = fs.readFileSync(path.join(dir, "out.opus.meta.txt"), "utf8");
          return {};
        },
      );
      expect(flag(args, "-map_metadata:g")).toEqual(["1"]);
      expect(flag(args, "-map_chapters")).toEqual(["-1"]);
      const value = written.split("\n")[1]!.replace("METADATA_BLOCK_PICTURE=", "");
      expect(Buffer.from(value, "base64").toString("hex")).toBe(
        // front cover, image/jpeg, no description, 2×3, 24 bits, the data
        "00000003" +
          "0000000a" +
          Buffer.from("image/jpeg").toString("hex") +
          "00000000" +
          "00000002" +
          "00000003" +
          "00000018" +
          "00000000" +
          "0000000d" +
          Buffer.from(jpeg).toString("hex"),
      );
      fs.rmSync(dir, { recursive: true, force: true });
    }),
  );

  it("reads a JPEG's size from its frame header, past other markers", () => {
    expect(
      jpegSize(
        Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2, 0xff, 0xc2, 0, 11, 8, 1, 0, 2, 0]),
      ),
    ).toEqual({
      width: 512,
      height: 256,
    });
    expect(jpegSize(Uint8Array.from([0xff, 0xd8]))).toEqual({ width: 0, height: 0 });
  });
});

// ffprobe's answer for an exact cut's picture, hand-written in the shape
// of its JSON: its stream, then the packets of 30 frames a second from the
// start to 3 s past its last keyframe (at least to 12 s), in a 1/15360 time
// base, those at `keys` keyframes decoded two frames ahead of their time,
// as B-frames make it.
const pictureProbe = (o: {
  codec?: string;
  profile?: string;
  pixFmt?: string;
  transfer?: string;
  keys: ReadonlyArray<number>;
  // Where the file starts, in seconds, which its packets' times don't count from.
  start?: number;
}) =>
  probeOutput({
    ...(o.start === undefined ? {} : { format: { start_time: String(o.start) } }),
    streams: [
      {
        codec_name: o.codec ?? "h264",
        profile: o.profile ?? "High",
        pix_fmt: o.pixFmt ?? "yuv420p",
        ...(o.transfer === undefined ? {} : { color_transfer: o.transfer }),
        time_base: "1/15360",
      },
    ],
    packets: Array.from(
      { length: Math.round(Math.max(12, Math.max(...o.keys) + 3) * 30) },
      (_, n) =>
        o.keys.some((k) => Math.round(k * 30) === n)
          ? { pts: n * 512, dts: n * 512 - 1024, flags: "K__" }
          : { pts: n * 512, flags: "___" },
    ),
  });
const exactCut = (
  probe: Script,
  keep: ReadonlyArray<{ readonly from: number; readonly to?: number }> = [{ from: 2500, to: 9000 }],
) => {
  const dir = tempFolder("ffmpeg");
  // The list of the picture's pieces, as it stands when the last run reads it.
  const lists: Array<string> = [];
  return Effect.map(
    makeWith(
      {
        ...merge,
        inputs: merge.inputs.map((i) => ({ ...i, keep })),
        exact: true,
        output: path.join(dir, "out.mp4"),
      },
      (c) => {
        const list = path.join(dir, "out.mp4.picture.ffconcat");
        if (c.file === "ffmpeg" && fs.existsSync(list)) lists.push(fs.readFileSync(list, "utf8"));
        return c.file === "ffprobe" ? probe : {};
      },
    ),
    (r) => ({ ...r, dir, lists }),
  );
};

// Where a piece's run cuts `input` after reading it, in seconds: the -ss
// and -to after its -i, which drop what lies outside by timestamp.
const cutAfter = (args: ReadonlyArray<string> | undefined, input: string) => {
  const at = args?.indexOf(`file:${input}`) ?? -1;
  if (at < 0 || args![at - 1] !== "-i") return undefined;
  const rest = args!.slice(at + 1);
  const to = flag(rest, "-to")[0];
  return { from: Number(flag(rest, "-ss")[0] ?? 0), to: to === undefined ? to : Number(to) };
};
// The pieces cut of `input` into Matroska, as `cutAfter` reads each.
const piecesOf = (commands: ReadonlyArray<Command>, input: string, ext: "mka" | "mkv") =>
  commands
    .filter((c) => c.file === "ffmpeg" && (c.args.at(-1) ?? "").endsWith(`.${ext}`))
    .map((c) => cutAfter(c.args, input));

describe("make cuts", () => {
  // The merge, written in a folder of its own, where the lists of its
  // pieces go.
  const cutMerge = () => ({
    ...merge,
    output: path.join(tempFolder("ffmpeg"), "out.mp4"),
  });
  it.effect(
    "keeps one stretch of a picture whose keyframes it can't read by seeking its input, and cuts each sound after reading it, each in its own time",
    () =>
      Effect.gen(function* () {
        const keep = [{ from: 1500, to: 9250 }];
        const { args, commands } = yield* makeWith({
          ...cutMerge(),
          inputs: [
            { ...merge.inputs[0]!, keep },
            { ...merge.inputs[1]!, keep },
            { path: "/w/s.srt", streams: [subtitle("en")] },
          ],
        });
        expect(seekOf(args, "file:/w/v.mp4")).toEqual({ from: 1.5, to: 9.25 });
        expect(piecesOf(commands, "/w/a.m4a", "mka")).toEqual([{ from: 1.5, to: 9.25 }]);
        expect(seekOf(args, "file:/w/s.srt")).toEqual({ from: 0 });
        // A picture fetched as the section alone is cut in its own time, and
        // the whole sound in the item's.
        const mixed = yield* makeWith({
          ...cutMerge(),
          inputs: [
            { ...merge.inputs[0]!, keep: [{ from: 0, to: 7750 }] },
            { ...merge.inputs[1]!, keep },
          ],
        });
        expect(seekOf(mixed.args, "file:/w/v.mp4")).toEqual({ from: 0, to: 7.75 });
        expect(piecesOf(mixed.commands, "/w/a.m4a", "mka")).toEqual([{ from: 1.5, to: 9.25 }]);
        const whole = yield* makeWith(merge);
        expect(seekOf(whole.args, "file:/w/v.mp4")).toEqual({ from: 0 });
        expect(seekOf(whole.args, "file:/w/a.m4a")).toEqual({ from: 0 });
      }),
  );

  it.effect("reads keyframe times near the times asked", () =>
    Effect.gen(function* () {
      const { commands, layer } = fake(() =>
        probeOutput({
          streams: [{ time_base: "1/15360" }],
          packets: [
            { pts: 30720, dts: 29696, flags: "K__" },
            { pts: 31232, dts: 30208, flags: "___" },
            { pts: 61440, dts: 60416, flags: "K__" },
            { pts: 691200, dts: 690176, flags: "___" },
          ],
        }),
      );
      const keys = yield* Effect.flatMap(ffmpeg.open(), (p) =>
        p.keyframes({ path: "/w/v.mp4", index: 0, near: [3_000, 45_000], run }),
      ).pipe(Effect.scoped, Effect.provide(layer));
      expect(keys).toEqual({ times: [2_000, 4_000] });
      // Only stretches around them, each with an end, never the whole file.
      const read = flag(
        commands.find((c) => c.args.includes("-read_intervals"))?.args,
        "-read_intervals",
      )[0]!
        .split(",")
        .map((r) => r.split("%").map((t) => (t === "" ? Infinity : Number(t))));
      for (const t of [3, 45]) expect(read.some(([a, b]) => a! <= t && t <= b!)).toBe(true);
      expect(read.every(([, b]) => Number.isFinite(b))).toBe(true);
    }),
  );

  it.effect("copies a stretch from a keyframe to the end, and re-encodes no more than an end", () =>
    Effect.gen(function* () {
      const ts = (r: { readonly commands: ReadonlyArray<Command> }) =>
        r.commands.filter((c) => (c.args.at(-1) ?? "").endsWith(".ts")).map((c) => c.args);
      const open = yield* exactCut(pictureProbe({ keys: [2.5, 4.5] }), [{ from: 2500 }]);
      expect(ts(open)).toEqual([]);
      expect(flag(open.args, "-c:v")).toEqual(["copy"]);
      const ended = yield* exactCut(pictureProbe({ keys: [2.5, 4.5] }));
      const [middle, end] = ts(ended);
      expect(flag(middle, "-c")).toEqual(["copy"]);
      expect(seekOf(end, "file:/w/v.mp4")).toEqual({ from: 4.5, to: 9 });
      for (const r of [open, ended]) fs.rmSync(r.dir, { recursive: true, force: true });
    }),
  );
});

// Bug: an exact cut of a 10-bit picture on an FFmpeg whose encoder for its
// codec lacks high bit depth (a user's own, or macOS's former libvpx) came
// out 8-bit, still tagged HDR, because FFmpeg quietly picks the 8-bit format.
describe("an exact cut of a deep picture", () => {
  const encoderOf = {
    vp9: "libvpx-vp9",
    hevc: "libx265",
    av1: "libsvtav1",
    h264: "libx264",
  } as const;
  // Hand-written: such a libvpx refuses profile 2 or a 10-bit format, in the
  // words of libvpxenc.c's init error.
  const refused = { exit: 1, stderr: ["[libvpx-vp9 @ 0x1] Failed to initialize encoder"] };
  // Hand-written, in the words of FFmpeg 9.0's warning for a format an
  // encoder lacks, as another libvpx build printed it for `libvpx`.
  const picked8 = {
    stderr: [
      "Incompatible pixel format 'yuv420p10le' for codec 'libvpx-vp9', auto-selecting format 'yuv420p'",
    ],
  };
  const cut = (o: {
    pixFmt: string;
    codec?: keyof typeof encoderOf;
    hdr?: true;
    deep: boolean;
    // Whether FFmpeg has the zscale filter; it has.
    zscale?: boolean;
    // Libvpx answers the 10-bit trial with a warning and success, not a refusal.
    warned?: boolean;
    keep?: ReadonlyArray<{ readonly from: number; readonly to?: number }>;
  }) => {
    const { commands, layer } = fake((c) =>
      c.file === "ffprobe"
        ? pictureProbe({
            codec: o.codec ?? "vp9",
            pixFmt: o.pixFmt,
            ...(o.hdr === true ? { transfer: "smpte2084" } : {}),
            keys: [0, 2, 4, 6, 8],
          })
        : (!o.deep &&
              c.args.includes("yuv420p10le") &&
              c.args.includes(encoderOf[o.codec ?? "vp9"])) ||
            (o.zscale === false && c.args.some((a) => a.includes("zscale")))
          ? o.warned === true && c.args.includes("yuv420p10le")
            ? picked8
            : refused
          : {},
    );
    return Effect.gen(function* () {
      const dir = tempFolder("ffmpeg");
      const p = yield* ffmpeg.open();
      const answer = yield* p
        .make({
          make: {
            ...merge,
            inputs: [
              {
                path: "/w/v.webm",
                streams: [picture(0)],
                keep: o.keep ?? [{ from: 2500, to: 9000 }],
              },
            ],
            container: "mkv",
            exact: true,
            output: path.join(dir, "out.mkv"),
          },
          run,
          report: recording().report,
        })
        .pipe(Effect.scoped);
      fs.rmSync(dir, { recursive: true, force: true });
      return { answer, commands: commands.filter((c) => c.file === "ffmpeg") };
    }).pipe(Effect.provide(layer));
  };
  // What each encode of the picture is given, its output's arguments.
  const encodes = (commands: ReadonlyArray<Command>) =>
    commands.filter(
      (c) =>
        !c.args.includes("lavfi") &&
        flag(c.args, "-c:v:0").length + flag(c.args, "-c:v").length > 0,
    );
  const eight = (args: ReadonlyArray<string>) => {
    const filter = flag(args, "-filter:v:0")[0] ?? flag(args, "-vf")[0] ?? "";
    return {
      // zscale first: setparams before it would make it read BT.709 input.
      toneMapped: filter.startsWith("zscale"),
      retagged: filter.includes("color_trc=bt709"),
      format: flag(args, "-pix_fmt:v:0")[0] ?? flag(args, "-pix_fmt")[0],
    };
  };
  const toneMapped = { toneMapped: true, retagged: true, format: "yuv420p" };

  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.effect.each's Effect.gen
  it.effect.each(["hevc", "av1", "h264"] as const)(
    "makes a 10-bit HDR %s picture 8-bit and SDR where its encoder can't keep 10 bits, and says so",
    (codec) =>
      Effect.gen(function* () {
        const { answer, commands } = yield* cut({
          pixFmt: "yuv420p10le",
          codec,
          hdr: true,
          deep: false,
        });
        expect(encodes(commands).map((c) => eight(c.args))).toEqual([toneMapped]);
        expect(answer).toEqual({ eightBit: "hdr" });
      }),
  );

  it.effect("makes each stretch's piece the same way when it joins several", () =>
    Effect.gen(function* () {
      const { answer, commands } = yield* cut({
        pixFmt: "yuv420p10le",
        hdr: true,
        deep: false,
        keep: [
          { from: 500, to: 3000 },
          { from: 5000, to: 9000 },
        ],
      });
      const pieces = encodes(commands).filter((c) => (c.args.at(-1) ?? "").includes(".piece"));
      expect(pieces.map((c) => eight(c.args))).toEqual([toneMapped, toneMapped]);
      expect(answer).toEqual({ eightBit: "hdr" });
    }),
  );
});

// loudnorm's report, hand-written on the shape FFmpeg 7's loudnorm prints
// with print_format=json at the end of its output.
const loudnormReport = (i: string) => [
  "[Parsed_loudnorm_0 @ 0x5581] ",
  "{",
  `\t"input_i" : "${i}",`,
  '\t"input_tp" : "-1.20",',
  '\t"input_lra" : "6.40",',
  '\t"input_thresh" : "-24.31",',
  '\t"output_i" : "-18.02",',
  '\t"output_tp" : "-2.10",',
  '\t"output_lra" : "5.90",',
  '\t"output_thresh" : "-28.30",',
  '\t"normalization_type" : "dynamic",',
  '\t"target_offset" : "0.02"',
  "}",
];
const measured = { integrated: -14.2, truePeak: -1.2, range: 6.4, threshold: -24.31, offset: 0.02 };

describe("even loudness", () => {
  it.effect("measures a sound's loudness from loudnorm's report, and none for silence", () =>
    Effect.gen(function* () {
      const { commands, layer } = fake(() => ({ stderr: loudnormReport("-14.20") }));
      const m = yield* Effect.flatMap(ffmpeg.open(), (p) =>
        p.loudness({ path: "/w/a.webm", stream: 1, run }),
      ).pipe(Effect.provide(layer));
      expect(m).toEqual(measured);
      expect(mapped(commands[0]?.args)).toEqual([["file:/w/a.webm", "1"]]);
      expect(flag(commands[0]?.args, "-af")).toEqual([
        "loudnorm=I=-18:TP=-1:LRA=11:print_format=json",
      ]);
      const silent = fake(() => ({ stderr: loudnormReport("-inf") }));
      const none = yield* Effect.flatMap(ffmpeg.open(), (p) =>
        p.loudness({ path: "/w/a.webm", run }),
      ).pipe(Effect.provide(silent.layer));
      expect(none).toBeUndefined();
    }),
  );

  // ReplayGain 2.0's −18 LUFS reference; Opus's R128 gain to −23 LUFS in
  // 1/256 dB (RFC 7845); MP4's freeform items FFmpeg can't write.
  it.each([
    [
      "mp3",
      [
        ["REPLAYGAIN_TRACK_GAIN", "-3.80 dB"],
        ["REPLAYGAIN_TRACK_PEAK", "0.870964"],
      ],
    ],
    [
      "flac",
      [
        ["REPLAYGAIN_TRACK_GAIN", "-3.80 dB"],
        ["REPLAYGAIN_TRACK_PEAK", "0.870964"],
      ],
    ],
    [
      "mkv",
      [
        ["REPLAYGAIN_TRACK_GAIN", "-3.80 dB"],
        ["REPLAYGAIN_TRACK_PEAK", "0.870964"],
      ],
    ],
    ["opus", [["R128_TRACK_GAIN", "-2253"]]],
    ["m4a", []],
    ["wav", []],
  ] as const)("tags a %s file's track gain in its own form", (container, tags) => {
    expect(loudnessTags(measured, container)).toEqual(tags);
  });

  // A tiny M4A written by hand on the ISO base media file format's box
  // layout: `ftyp`, the sample data, then `moov`, as FFmpeg leaves it
  // without faststart.  The fake FFmpeg writes no file, so `make` tags this one.
  const box = (type: string, ...parts: ReadonlyArray<Uint8Array>) => {
    const body = Buffer.concat(parts);
    const head = Buffer.alloc(8);
    head.writeUInt32BE(8 + body.length);
    head.write(type, 4, "latin1");
    return Buffer.concat([head, body]);
  };
  const m4a = Buffer.concat([
    box("ftyp", Buffer.from("M4A \0\0\0\0M4A isom", "latin1")),
    box("mdat", Buffer.from("sound bytes")),
    box("moov", box("mvhd", Buffer.alloc(100))),
  ]);
  // `make` of `container` into a fresh folder, ffprobe answering `probes` in
  // turn; its answer and what the folder holds after.
  const tagged = (container: "m4a" | "wav" | "mp3", probes: ReadonlyArray<object>, file?: Buffer) =>
    Effect.gen(function* () {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-tags-"));
      const output = path.join(dir, `out.${container}`);
      if (file !== undefined) fs.writeFileSync(output, file);
      let probe = 0;
      const { layer } = fake((c) =>
        c.file === "ffprobe" ? probeOutput(probes[probe++] ?? {}) : {},
      );
      const answer = yield* Effect.flatMap(ffmpeg.open(), (p) =>
        p.make({
          make: { ...merge, container, output, loudness: { measured: [measured] } },
          run,
          report: recording().report,
        }),
      ).pipe(Effect.scoped, Effect.provide(layer));
      const left = fs.readdirSync(dir).map((n) => [n, fs.readFileSync(path.join(dir, n))] as const);
      fs.rmSync(dir, { recursive: true, force: true });
      return { answer, left };
    });

  it.effect(
    "writes an M4A's ReplayGain as freeform items into a checked copy that replaces the file",
    () =>
      Effect.gen(function* () {
        const { answer, left } = yield* tagged("m4a", [mp4H264Aac, mp4H264Aac], m4a);
        expect(answer).toEqual({});
        expect(left.map(([n]) => n)).toEqual(["out.m4a"]);
        const out = left[0]![1];
        expect(out.includes(Buffer.from("REPLAYGAIN_TRACK_GAIN"))).toBe(true);
        expect(out.includes(Buffer.from("-3.80 dB"))).toBe(true);
        expect(out.includes(Buffer.from("sound bytes"))).toBe(true);
      }),
  );

  it.effect(
    "answers untagged where the tags can't go into the file, keeping the file as made and no copy beside it",
    () =>
      Effect.gen(function* () {
        // The copy reads back with other streams: it never replaces the file.
        const changed = yield* tagged(
          "m4a",
          [mp4H264Aac, { ...mp4H264Aac, streams: [mp4H264Aac.streams[0]] }],
          m4a,
        );
        expect(changed.answer).toEqual({ untagged: true });
        expect(changed.left).toEqual([["out.m4a", m4a]]);
        // No MP4 to read at all.
        expect((yield* tagged("m4a", [mp4H264Aac])).answer).toEqual({ untagged: true });
        // WAV holds no tags; MP3 takes FFmpeg's own.
        expect((yield* tagged("wav", [])).answer).toEqual({ untagged: true });
        expect((yield* tagged("mp3", [])).answer).toEqual({});
      }),
  );

  it("writes the tags where the sound is copied, and adjusts the sound instead of tagging where it is converted", () => {
    const base = {
      ...merge,
      container: "mp3" as const,
      loudness: { measured: [measured], adjust: true as const },
    };
    const copied = makeArgs({ ...base, sound: "copy" }, run);
    expect(flag(copied, "-metadata")).toContain("REPLAYGAIN_TRACK_GAIN=-3.80 dB");
    expect(flag(copied, "-filter:a:0")).toEqual([]);
    const converted = makeArgs({ ...base, sound: { codec: "mp3", bitrate: 192_000 } }, run);
    expect(flag(converted, "-metadata").some((m) => m?.startsWith("REPLAYGAIN"))).toBe(false);
    expect(flag(converted, "-filter:a:0")).toEqual([
      "loudnorm=I=-18:TP=-1:LRA=11:measured_I=-14.2:measured_TP=-1.2:measured_LRA=6.4:measured_thresh=-24.31:offset=0.02:linear=true:print_format=none,aresample=48000",
    ]);
    // To Opus, which takes its own layouts alone, in the same filter: of two
    // given for a track, FFmpeg keeps the last.
    const opus = makeArgs({ ...base, container: "opus", sound: { codec: "opus" } }, run);
    expect(flag(opus, "-filter:a:0")).toEqual([
      expect.stringMatching(/^loudnorm=.*,aresample=48000,aformat=channel_layouts=/),
    ]);
    // Tags only: tagged, even where it is converted.
    const tagsOnly = makeArgs(
      { ...base, loudness: { measured: [measured] }, sound: { codec: "mp3", bitrate: 192_000 } },
      run,
    );
    expect(flag(tagsOnly, "-metadata")).toContain("REPLAYGAIN_TRACK_PEAK=0.870964");
    expect(flag(tagsOnly, "-filter:a:0")).toEqual([]);
  });

  const twoSounds: Make = {
    ...merge,
    inputs: [{ path: "/w/all.mkv", streams: [sound(1), sound(2)] }],
    container: "mkv",
    output: "/w/out.mkv",
  };

  it("leaves a file's own loudness tags out, its tracks' too, when asked", () => {
    const args = makeArgs({ ...twoSounds, loudness: "left_out" }, run);
    expect(flag(args, "-metadata")).toEqual(
      expect.arrayContaining([
        "REPLAYGAIN_TRACK_GAIN=",
        "REPLAYGAIN_TRACK_PEAK=",
        "R128_TRACK_GAIN=",
      ]),
    );
    expect(flag(args, "-metadata:s:a:1")).toContain("REPLAYGAIN_TRACK_GAIN=");
    expect(flag(args, "-metadata:s:a:2")).toEqual([]);
  });

  it("measures only the stretches kept, from the input's own time", () => {
    expect(
      flag(
        loudnessArgs("/w/a.mkv", 1, [
          { from: 0, to: 2_500 },
          { from: 5_000, to: 9_000 },
          { from: 11_000 },
        ]),
        "-af",
      ),
    ).toEqual([
      "aselect='gte(t,0.000)*lt(t,2.500)+gte(t,5.000)*lt(t,9.000)+gte(t,11.000)',asetpts=N/SR/TB,loudnorm=I=-18:TP=-1:LRA=11:print_format=json",
    ]);
    expect(flag(loudnessArgs("/w/a.mkv", 1), "-af")[0]).not.toContain("aselect");
  });
});

describe("still", () => {
  it.effect("fails unreadable on an image FFmpeg can't read", () =>
    Effect.gen(function* () {
      const { layer } = fake(() => ({
        stderr: ["Invalid data found when processing input"],
        exit: 1,
      }));
      const e = yield* Effect.flip(
        Effect.flatMap(ffmpeg.open(), (p) =>
          p.still({ still: { input: "/w/t.webp", output: "/w/t.jpg" }, run }),
        ).pipe(Effect.provide(layer)),
      );
      expect(e).toMatchObject({ code: "unreadable", params: { path: "/w/t.webp" } });
    }),
  );
});

describe("inspect subtitles", () => {
  it.effect("reads each subtitle track's format, language and title", () =>
    Effect.gen(function* () {
      const { streams } = yield* inspectWith(
        probeOutput({
          streams: [
            {
              index: 0,
              codec_type: "subtitle",
              codec_name: "mov_text",
              tags: { language: "eng", title: "Auto-generated" },
            },
            { index: 1, codec_type: "subtitle", codec_name: "ass", tags: { language: "jpn" } },
            { index: 2, codec_type: "subtitle", codec_name: "hdmv_pgs_subtitle" },
            { index: 3, codec_type: "subtitle", codec_name: "subrip" },
            { index: 4, codec_type: "subtitle", codec_name: "webvtt" },
          ],
          format: {},
        }),
      ).inspected;
      expect(streams).toEqual([
        {
          index: 0,
          kind: "subtitle",
          codec: "timed_text",
          language: "en",
          title: "Auto-generated",
        },
        { index: 1, kind: "subtitle", codec: "ass", language: "ja" },
        { index: 2, kind: "subtitle", codec: "bitmap" },
        { index: 3, kind: "subtitle", codec: "srt" },
        { index: 4, kind: "subtitle", codec: "vtt" },
      ]);
    }),
  );
});
