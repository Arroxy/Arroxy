import { describe, expect, it } from "@effect/vitest";
import { NodeFileSystem } from "@effect/platform-node";
import { Effect, Layer, Sink, Stream } from "effect";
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
  languageFor,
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

const webmVp9Pq = {
  streams: [
    {
      index: 0,
      codec_name: "vp9",
      profile: "Profile 2",
      codec_type: "video",
      width: 3840,
      height: 2160,
      pix_fmt: "yuv420p10le",
      color_range: "tv",
      color_space: "bt2020nc",
      color_transfer: "smpte2084",
      color_primaries: "bt2020",
      r_frame_rate: "60/1",
      avg_frame_rate: "0/0",
      disposition: { default: 1, attached_pic: 0 },
      tags: { DURATION: "00:10:34.567000000" },
    },
  ],
  format: {
    filename: "/w/v.webm",
    nb_streams: 1,
    format_name: "matroska,webm",
    duration: "634.567000",
    size: "1693123456",
    bit_rate: "21345678",
  },
};

const m4aAacJapanese = {
  streams: [
    {
      index: 0,
      codec_name: "aac",
      codec_type: "audio",
      sample_rate: "48000",
      channels: 2,
      bit_rate: "129472",
      disposition: { default: 1, attached_pic: 0 },
      tags: { language: "jpn", handler_name: "SoundHandler" },
    },
  ],
  format: { format_name: "mov,mp4,m4a,3gp,3g2,mj2", duration: "180.023000", bit_rate: "131072" },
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
  it.effect("runs ffprobe on the file as a file: URL", () =>
    Effect.gen(function* () {
      const { inspected, commands } = inspectWith(probeOutput(mp4H264Aac));
      yield* inspected;
      // Its streams, then its picture's packets at the start, 45 % and 90 %
      // of its 212 s.
      expect(commands.map((c) => [c.tool, c.file, c.cwd, c.args.at(-1)])).toEqual(
        Array.from({ length: 4 }, () => [run.tools.ffmpeg, "ffprobe", "/w", "file:/w/a.mp4"]),
      );
      expect(commands[0]?.args).toEqual(expect.arrayContaining(["-show_format", "-show_streams"]));
      expect(commands.slice(1).map((c) => flag(c.args, "-read_intervals")[0])).toEqual([
        "%+#200",
        "95.441%+#200",
        "190.882%+#200",
      ]);
      expect(commands[1]?.args).toEqual(
        expect.arrayContaining(["-select_streams", "0", "packet=pts_time"]),
      );
    }),
  );

  it.effect("reads an MP4 with H.264 and AAC, its picture 8-bit 4:2:0 at a steady rate", () =>
    Effect.gen(function* () {
      const inspected = yield* inspectWith(probeOutput(mp4H264Aac)).inspected;
      expect(inspected).toEqual({
        container: "mov,mp4,m4a,3gp,3g2,mj2",
        duration: 212.091,
        bitrate: 4555559,
        streams: [
          {
            index: 0,
            kind: "picture",
            codec: "h264",
            width: 1920,
            height: 1080,
            frameRate: 30000 / 1001,
            hdr: false,
            bitDepth: 8,
            chroma: "420",
            variableFrameRate: false,
            bitrate: 4428130,
          },
          { index: 1, kind: "sound", codec: "aac", bitrate: 127999, channels: 2, language: "en" },
        ],
      });
    }),
  );

  it.effect("reads a WebM's VP9 PQ picture as HDR, its rate from r_frame_rate", () =>
    Effect.gen(function* () {
      const inspected = yield* inspectWith(probeOutput(webmVp9Pq), "/w/v.webm").inspected;
      expect(inspected).toEqual({
        container: "matroska,webm",
        duration: 634.567,
        bitrate: 21345678,
        streams: [
          {
            index: 0,
            kind: "picture",
            codec: "vp9",
            width: 3840,
            height: 2160,
            frameRate: 60,
            hdr: true,
            bitDepth: 10,
            chroma: "420",
            variableFrameRate: false,
          },
        ],
      });
    }),
  );

  // Hand-written, modeled on ffprobe's streams for a camera's 10-bit 4:2:2
  // file and a full-range picture.
  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.effect.each's Effect.gen
  it.effect.each([
    ["a camera's 10-bit 4:2:2 H.264", "yuv422p10le", 10, "422"],
    ["a full-range picture as 4:2:0", "yuvj420p", 8, "420"],
  ] as const)("reads %s from its pixel format", ([, pixFmt, bitDepth, chroma]) =>
    Effect.gen(function* () {
      const probed = {
        streams: [{ index: 0, codec_type: "video", codec_name: "h264", pix_fmt: pixFmt }],
        format: { format_name: "mov,mp4,m4a,3gp,3g2,mj2" },
      };
      const inspected = yield* inspectWith(probeOutput(probed)).inspected;
      expect(inspected.streams[0]).toMatchObject({ bitDepth, chroma, variableFrameRate: false });
    }),
  );

  // Frame times modeled on what ffprobe prints for a picture's packets
  // (hand-written): a phone's recording whose frames come late now and then
  // while its average stays the nominal 30 a second, one that drops frames,
  // a field-coded file whose r_frame_rate is twice its average, and a 30 a
  // second Matroska whose times are rounded to the millisecond.
  const phone = evenly(300, 1 / 30).map((t, i) => (i % 10 === 5 ? t + 0.012 : t));
  const dropped = evenly(300, 1 / 30).filter((_, i) => i < 100 || i > 105);
  const millis = evenly(300, 1001 / 30000).map((t) => Math.round(t * 1000) / 1000);
  // 120 a second to the millisecond: a rounding error of up to half a
  // millisecond is a twelfth of a frame.
  const fast = evenly(300, 1 / 120).map((t) => Math.round(t * 1000) / 1000);
  // A sample ending in decoding order: B-frames that show before its last
  // packet's are not in it yet.
  const cutShort = evenly(300, 1 / 30).filter((_, i) => ![292, 295, 296, 298].includes(i));
  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.effect.each's Effect.gen
  it.effect.each([
    ["a phone's H.264 whose frames come late now and then", "30/1", "30/1", phone, true],
    ["a picture that drops frames", "30/1", "6912/233", dropped, true],
    ["a field-coded H.264", "50/1", "25/1", evenly(300, 1 / 25), false],
    ["a Matroska with times rounded to the millisecond", "30000/1001", "30000/1001", millis, false],
    [
      "a 120 a second Matroska with times rounded to the millisecond",
      "120/1",
      "120/1",
      fast,
      false,
    ],
    [
      "a picture whose last packets' B-frames are not in the sample yet",
      "30/1",
      "30/1",
      cutShort,
      false,
    ],
  ] as const)("reads %s as varying or not from its frames' times", ([, r, avg, times, vfr]) =>
    Effect.gen(function* () {
      const probed = {
        streams: [
          {
            index: 0,
            codec_type: "video",
            codec_name: "h264",
            pix_fmt: "yuv420p",
            r_frame_rate: r,
            avg_frame_rate: avg,
          },
        ],
        format: { format_name: "mov,mp4,m4a,3gp,3g2,mj2" },
      };
      const inspected = yield* inspectWith(probeOutput(probed), "/w/a.mp4", times).inspected;
      expect(inspected.streams[0]).toMatchObject({ variableFrameRate: vfr });
    }),
  );

  // A phone that slows to 24 a second in low light after 20 s, which its
  // first seconds don't show.
  it.effect(
    "reads a picture whose rate changes late as varying, from a window past its start",
    () =>
      Effect.gen(function* () {
        const steady = evenly(300, 1 / 30);
        const slower = evenly(300, 1 / 24).map((t) => t + 20);
        const probed = {
          streams: [{ index: 0, codec_type: "video", codec_name: "h264", pix_fmt: "yuv420p" }],
          format: { format_name: "mov,mp4,m4a,3gp,3g2,mj2", duration: "60.0" },
        };
        const { layer } = fake((c) =>
          !c.args.includes("packet=pts_time")
            ? probeOutput(probed)
            : packetTimes(flag(c.args, "-read_intervals")[0]!.startsWith("%") ? steady : slower),
        );
        const inspected = yield* Effect.gen(function* () {
          const p = yield* ffmpeg.open();
          return yield* p.inspect({ path: "/w/a.mp4", run });
        }).pipe(Effect.provide(layer));
        expect(inspected.streams[0]).toMatchObject({ variableFrameRate: true });
      }),
  );

  it.effect("places a file's windows from the time it starts at", () =>
    Effect.gen(function* () {
      const probed = {
        streams: [{ index: 0, codec_type: "video", codec_name: "h264", pix_fmt: "yuv420p" }],
        format: { format_name: "mpegts", duration: "60.0", start_time: "36000.0" },
      };
      const { commands, layer } = fake((c) =>
        c.args.includes("packet=pts_time") ? packetTimes(evenly(300, 1 / 25)) : probeOutput(probed),
      );
      yield* Effect.gen(function* () {
        const p = yield* ffmpeg.open();
        return yield* p.inspect({ path: "/w/a.ts", run });
      }).pipe(Effect.provide(layer));
      expect(commands.slice(1).map((c) => flag(c.args, "-read_intervals")[0])).toEqual([
        "%+#200",
        "36027.000%+#200",
        "36054.000%+#200",
      ]);
    }),
  );

  // Hand-written, in the shape of ffprobe's JSON for an MKV FFmpeg 8.1 wrote
  // from an MP4 with AAC: the sound starts with the file, the picture's first
  // frame one AAC frame (23 ms) after it; a cover stream, which starts at
  // 0 and counts nothing, comes first.
  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.effect.each's Effect.gen
  it.effect.each([
    ["after the file starts, 23 ms", "0.023", 23],
    ["after the file starts, 1 s", "1.000000", 1000],
    ["with the file", "0.000000", undefined],
  ] as const)("reads a picture whose first frame lies %s as its start", ([, start, lead]) =>
    Effect.gen(function* () {
      const probed = {
        streams: [
          {
            index: 0,
            codec_type: "video",
            codec_name: "mjpeg",
            r_frame_rate: "90000/1",
            start_time: "0.000000",
            disposition: { attached_pic: 1 },
          },
          {
            index: 1,
            codec_type: "video",
            codec_name: "h264",
            pix_fmt: "yuv420p",
            avg_frame_rate: "30/1",
            start_time: start,
          },
          { index: 2, codec_type: "audio", codec_name: "aac", start_time: "0.000000" },
        ],
        format: { format_name: "matroska,webm", duration: "12.023", start_time: "0.000000" },
      };
      const { layer } = fake((c) =>
        c.args.includes("packet=pts_time") ? packetTimes(evenly(300, 1 / 30)) : probeOutput(probed),
      );
      const inspected = yield* Effect.gen(function* () {
        const p = yield* ffmpeg.open();
        return yield* p.inspect({ path: "/w/a.mkv", run });
      }).pipe(Effect.provide(layer));
      expect(inspected.pictureStart).toBe(lead);
    }),
  );

  it.effect("leaves a picture's timing unsaid when a packet lacks a time of its own", () =>
    Effect.gen(function* () {
      const probed = {
        streams: [{ index: 0, codec_type: "video", codec_name: "h264", pix_fmt: "yuv420p" }],
        format: { format_name: "mpegts", duration: "10.0" },
      };
      const { layer } = fake((c) =>
        c.args.includes("packet=pts_time")
          ? probeOutput({
              packets: evenly(300, 1 / 25).map((t, i) =>
                i % 3 === 0 ? {} : { pts_time: String(t) },
              ),
            })
          : probeOutput(probed),
      );
      const inspected = yield* Effect.gen(function* () {
        const p = yield* ffmpeg.open();
        return yield* p.inspect({ path: "/w/a.ts", run });
      }).pipe(Effect.provide(layer));
      expect(inspected.streams[0]).not.toHaveProperty("variableFrameRate");
    }),
  );

  it.effect("leaves a picture's timing unsaid when ffprobe can't read its packets", () =>
    Effect.gen(function* () {
      const { layer } = fake((c) =>
        c.args.includes("packet=pts_time") ? { exit: 1 } : probeOutput(mp4H264Aac),
      );
      const inspected = yield* Effect.gen(function* () {
        const p = yield* ffmpeg.open();
        return yield* p.inspect({ path: "/w/a.mp4", run });
      }).pipe(Effect.provide(layer));
      expect(inspected.streams[0]).not.toHaveProperty("variableFrameRate");
    }),
  );

  it.effect("reads an M4A's ISO 639-2 language as BCP 47", () =>
    Effect.gen(function* () {
      const inspected = yield* inspectWith(probeOutput(m4aAacJapanese), "/w/s.m4a").inspected;
      expect(inspected).toEqual({
        container: "mov,mp4,m4a,3gp,3g2,mj2",
        duration: 180.023,
        bitrate: 131072,
        streams: [
          { index: 0, kind: "sound", codec: "aac", channels: 2, bitrate: 129472, language: "ja" },
        ],
      });
    }),
  );

  it.each([
    ["ger", "de"],
    ["deu", "de"],
    ["spa", "es"],
    ["dut", "nl"],
    ["nld", "nl"],
    ["chi", "zh"],
    ["zho", "zh"],
    ["gre", "el"],
    ["ell", "el"],
    ["por", "pt"],
    ["fil", "fil"],
    ["EN", "en"],
    ["pt-BR", "pt-br"],
    ["und", undefined],
    ["", undefined],
    ["n/a", undefined],
  ] as const)("reads the container's language %j as %j", (tag, language) =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const { streams } = yield* inspectWith(
            probeOutput({
              streams: [
                { index: 0, codec_type: "audio", codec_name: "aac", tags: { language: tag } },
              ],
              format: {},
            }),
          ).inspected;
          expect(streams[0]?.language).toBe(language);
        }),
      ),
    ),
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

  it.effect("fails unreadable on a file ffprobe refuses", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        inspectWith({
          stderr: ["file:/w/bad.mp4: Invalid data found when processing input"],
          exit: 1,
        }).inspected,
      );
      expect(error).toEqual({
        _tag: "engine_error",
        code: "unreadable",
        class: { _tag: "final" },
        raw: "file:/w/bad.mp4: Invalid data found when processing input",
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
// The output: its muxer, the -f after every input's, and its path, last.
const output = (args: ReadonlyArray<string> | undefined) => ({
  format: flag(args, "-f").at(-1),
  path: args?.at(-1),
});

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

// Bug: an SDR conversion of an HDR10 picture still carried its mastering
// display and content light level, which x264 writes into its stream.
describe("an SDR conversion's filter", () => {
  it.each([
    ["the processor's encoder", { codec: "h264", quality: 22, depth: 8, sdr: true }],
    ["a graphics card's", { codec: "h264", encoder: "h264_qsv", quality: 28, depth: 8, sdr: true }],
  ] as const)("drops HDR10's side data after the tone-map, in %s", (_, picture) => {
    const filter = flag(convertArgs(picture, "mp4"), "-filter:v:0")[0] ?? "";
    for (const type of ["MASTERING_DISPLAY_METADATA", "CONTENT_LIGHT_LEVEL"])
      expect(filter.indexOf(`sidedata=mode=delete:type=${type}`)).toBeGreaterThan(
        filter.indexOf("tonemap"),
      );
  });

  it("leaves a conversion that isn't SDR alone", () => {
    const args = convertArgs({ codec: "hevc", quality: 22, depth: 10 }, "mp4");
    expect(flag(args, "-filter:v:0")[0]).not.toContain("sidedata");
  });
});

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

  it.effect(
    "converts a picture cut exactly to several stretches in the one run that encodes it, each kept from its start to before its end, the gaps closed",
    () =>
      Effect.gen(function* () {
        const dir = tempFolder("ffmpeg");
        const { args, commands, error } = yield* makeWith({
          inputs: [
            {
              path: "/w/313.webm",
              keep: [{ from: 500, to: 3_000 }, { from: 5_000, to: 9_000 }, { from: 11_000 }],
              streams: [{ index: 0, kind: "picture" }],
            },
          ],
          container: "mp4",
          sound: "copy",
          exact: true,
          picture: { codec: "h264", quality: 22, depth: 8 },
          output: path.join(dir, "media.mp4"),
        });
        expect(error).toBeUndefined();
        // No piece of its own: the picture is read once, whole.
        expect(commands.map((c) => c.file)).toEqual(["ffmpeg"]);
        expect(seekOf(args, "file:/w/313.webm")).toEqual({ from: 0, to: undefined });
        expect(flag(args, "-filter_complex")).toEqual([
          "[0:0]select='gte(t,0.4999995)*lt(t,2.9999995)+gte(t,4.9999995)*lt(t,8.9999995)+gte(t,10.9999995)'," +
            "setpts='PTS-(if(lt(T,2.9999995),0.500000,if(lt(T,8.9999995),2.500000,4.500000)))/TB'," +
            "crop=trunc(iw/2)*2:trunc(ih/2)*2[cut]",
        ]);
        expect(flag(args, "-map")).toEqual(["[cut]"]);
        expect(flag(args, "-filter:v:0")).toEqual([]);
        expect(flag(args, "-c:v:0")).toEqual(["libx264"]);
        fs.rmSync(dir, { recursive: true, force: true });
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

  it.effect("merges a picture and a sound by copy into MP4", () =>
    Effect.gen(function* () {
      const { args, commands, error } = yield* makeWith({
        inputs: [
          { path: "/w/137.mp4", streams: [picture(0)] },
          { path: "/w/140.m4a", streams: [sound(0)] },
        ],
        container: "mp4",
        sound: "copy",
        output: "/w/merge.mp4",
      });
      expect(error).toBeUndefined();
      expect(commands.map((c) => [c.file, c.cwd])).toEqual([["ffmpeg", "/w"]]);
      expect(mapped(args)).toEqual([
        ["file:/w/137.mp4", "0"],
        ["file:/w/140.m4a", "0"],
      ]);
      expect(flag(args, "-c:v")).toEqual(["copy"]);
      expect(flag(args, "-c:a")).toEqual(["copy"]);
      // No chapters but those it is given, and the index up front, so a
      // player starts before the whole file has loaded.
      expect(flag(args, "-map_chapters")).toEqual(["-1"]);
      expect(flag(args, "-movflags")).toEqual(["+faststart"]);
      expect(output(args)).toEqual({ format: "mp4", path: "file:/w/merge.mp4" });
    }),
  );

  it.effect("merges with the sound encoded to AAC at 192k, capping threads", () =>
    Effect.gen(function* () {
      const { args } = yield* makeWith(
        {
          inputs: [
            { path: "/w/137.mp4", streams: [picture(0)] },
            { path: "/w/251.webm", streams: [sound(0)] },
          ],
          container: "mp4",
          sound: { codec: "aac", bitrate: 192_000 },
          output: "/w/merge.mp4",
        },
        undefined,
        { ...run, threads: 2 },
      );
      expect(flag(args, "-c:v")).toEqual(["copy"]);
      expect(flag(args, "-c:a")).toEqual(["aac"]);
      expect(flag(args, "-b:a")).toEqual(["192k"]);
      expect(flag(args, "-threads")).toEqual(["2"]);
    }),
  );

  it.effect("extracts the sound of a muxed file into M4A with the ipod muxer", () =>
    Effect.gen(function* () {
      const { args } = yield* makeWith({
        inputs: [{ path: "/w/18.mp4", streams: [sound(1)] }],
        container: "m4a",
        sound: "copy",
        output: "/w/extract.m4a",
      });
      expect(mapped(args)).toEqual([["file:/w/18.mp4", "1"]]);
      expect(flag(args, "-c:a")).toEqual(["copy"]);
      expect(output(args)).toEqual({ format: "ipod", path: "file:/w/extract.m4a" });
    }),
  );

  it.effect("converts to MP3 at 320k with LAME", () =>
    Effect.gen(function* () {
      const { args } = yield* makeWith({
        inputs: [{ path: "/w/251.webm", streams: [sound(0)] }],
        container: "mp3",
        sound: { codec: "mp3", bitrate: 320_000 },
        output: "/w/convert.mp3",
      });
      expect(flag(args, "-c:a")).toEqual(["libmp3lame"]);
      expect(flag(args, "-b:a")).toEqual(["320k"]);
      expect(output(args)).toEqual({ format: "mp3", path: "file:/w/convert.mp3" });
    }),
  );

  it.effect("gives a lossless encoder no bitrate", () =>
    Effect.gen(function* () {
      const { args } = yield* makeWith({
        inputs: [{ path: "/w/a.wav", streams: [sound(0)] }],
        container: "flac",
        sound: { codec: "flac", bitrate: 320_000 },
        output: "/w/convert.flac",
      });
      expect(args).toContain("flac");
      expect(args).not.toContain("-b:a");
    }),
  );

  it.effect("tags two sound tracks' languages in Matroska, only on their sound streams", () =>
    Effect.gen(function* () {
      const { args } = yield* makeWith({
        inputs: [
          { path: "/w/v.mp4", streams: [picture(0)] },
          { path: "/w/de.webm", streams: [{ ...sound(0), language: "de-DE" }] },
          { path: "/w/ja.webm", streams: [{ ...sound(0), language: "ja" }] },
        ],
        container: "mkv",
        sound: "copy",
        output: "/w/merge.mkv",
      });
      // Matroska takes ISO 639-2's bibliographic codes.
      expect(flag(args, "-metadata:s:0")).toEqual([]);
      expect(flag(args, "-metadata:s:1")).toEqual(["language=ger"]);
      expect(flag(args, "-metadata:s:2")).toEqual(["language=jpn"]);
      expect(output(args)).toEqual({ format: "matroska", path: "file:/w/merge.mkv" });
    }),
  );

  it.effect("tags a muxed input's language on its sound, not its picture", () =>
    Effect.gen(function* () {
      const { args } = yield* makeWith({
        inputs: [{ path: "/w/a.mp4", streams: [picture(0), { ...sound(1), language: "fr" }] }],
        container: "mp4",
        sound: "copy",
        output: "/w/out.mp4",
      });
      expect(args?.filter((a) => a.startsWith("-metadata") || a.startsWith("language="))).toEqual([
        "-metadata:s:1",
        "language=fra",
      ]);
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

  it.effect("fails with the classified error when ffmpeg exits non-zero", () =>
    Effect.gen(function* () {
      const { error } = yield* makeWith(
        {
          inputs: [
            { path: "/w/v.webm", streams: [picture(0)] },
            { path: "/w/s.webm", streams: [sound(0)] },
          ],
          container: "mp4",
          sound: "copy",
          output: "/w/merge.mp4",
        },
        () => ({
          stderr: [
            "[mp4 @ 0x13a604a40] Could not find tag for codec vorbis in stream #1, codec not currently supported in container",
            "[out#0/mp4 @ 0x600001e1c000] Could not write header (incorrect codec parameters ?): Invalid argument",
          ],
          exit: 234,
        }),
      );
      expect(error).toEqual({
        _tag: "engine_error",
        code: "container",
        class: { _tag: "final" },
        params: { container: "mp4" },
      });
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
      { code: "corrupt_input", params: { path: "/w/f1.mp4.m4a" } },
    ],
    [
      "FFmpeg 6's form, the path before the message",
      ["file:/w/f1.mp4: Invalid data found when processing input"],
      { code: "corrupt_input", params: { path: "/w/f1.mp4" } },
    ],
    [
      "a demuxing error naming the input by number",
      [
        "[in#1/mov,mp4,m4a,3gp,3g2,mj2 @ 0x600] Error during demuxing: Invalid data found when processing input",
      ],
      { code: "corrupt_input", params: { path: "/w/f1.mp4.m4a" } },
    ],
    [
      "a truncated file",
      ["[mov,mp4,m4a,3gp,3g2,mj2 @ 0x14c704200] stream 0, offset 0x1f4a2c: partial file"],
      { code: "corrupt_input", params: { path: "/w/f1.mp4" } },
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
      "WebM refusing a codec",
      [
        "[webm @ 0x12f004080] Only VP8 or VP9 or AV1 video and Vorbis or Opus audio and WebVTT subtitles are supported for WebM.",
        "[out#0/webm @ 0x600001e1c000] Could not write header (incorrect codec parameters ?): Invalid argument",
      ],
      { code: "container", params: { container: "webm" } },
    ],
    [
      "the MP3 muxer refusing a second stream",
      ["[mp3 @ 0x12f004080] Invalid audio stream. Exactly one MP3 audio stream is required."],
      { code: "container", params: { container: "webm" } },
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
    expect(classify(stderr, merge)).toMatchObject({
      _tag: "engine_error",
      class: { _tag: "final" },
      ...expected,
    });
  });
});

describe("languageFor", () => {
  it.each([
    ["en", "mkv", "eng"],
    ["de-AT", "mkv", "ger"],
    ["de", "mp4", "deu"],
    ["zh-Hans", "m4a", "zho"],
    ["zh-Hans", "webm", "chi"],
    ["pt_BR", "mp4", "por"],
    ["fil", "mkv", "fil"],
    ["und", "mp4", "und"],
    ["xx", "mkv", "xx"],
  ] as const)("%s in %s is %s", (tag, container, code) => {
    expect(languageFor(tag, container)).toBe(code);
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
        ],
      });
      expect(mapped(args).slice(2)).toEqual([
        ["file:/w/embed.0.en.srt", "0"],
        ["file:/w/embed.1.pt-BR.srt", "0"],
      ]);
      expect(flag(args, "-c:s:0")).toEqual(["mov_text"]);
      expect(flag(args, "-c:s:1")).toEqual(["mov_text"]);
      expect(flag(args, "-metadata:s:2")).toEqual(["language=eng", "title=Auto-generated"]);
      expect(flag(args, "-metadata:s:3")).toEqual(["language=por"]);
    }),
  );

  it.effect("writes each subtitle stream in its own format: WebVTT, SRT, or copied", () =>
    Effect.gen(function* () {
      const { args } = yield* makeWith({
        ...merge,
        inputs: [
          {
            path: "/w/v.mp4",
            streams: [picture(0), { index: 2, kind: "subtitle", codec: "srt" }],
          },
          { path: "/w/a.m4a", streams: [sound(0)] },
          { path: "/w/embed.0.en.ass", streams: [subtitle("en")] },
          { path: "/w/embed.1.de.srt", streams: [subtitle("de", undefined, "vtt")] },
        ],
        container: "mkv",
      });
      expect(flag(args, "-c:s")).toEqual(["copy"]);
      expect(flag(args, "-c:s:0")).toEqual(["srt"]);
      expect(flag(args, "-c:s:1")).toEqual([]);
      expect(flag(args, "-c:s:2")).toEqual(["webvtt"]);
    }),
  );

  it.effect("sets tags over the first input's, mapping each to FFmpeg's key", () =>
    Effect.gen(function* () {
      const { args } = yield* makeWith({
        ...merge,
        tags: {
          title: "A = B; #1",
          artist: "Band",
          track: 3,
          season: 2,
          episode: 5,
          show: "Show",
          date: "2024-01-02",
          description: "Two\nlines",
          link: "https://example.test/v",
        },
      });
      expect(flag(args, "-metadata")).toEqual([
        "title=A = B; #1",
        "artist=Band",
        "track=3",
        "show=Show",
        "season_number=2",
        "episode_sort=5",
        "date=2024-01-02",
        "description=Two\nlines",
        "synopsis=Two\nlines",
        "comment=https://example.test/v",
      ]);
      expect(args).not.toContain("-map_metadata:g");
    }),
  );

  it.effect("writes no tags at all when told none", () =>
    Effect.gen(function* () {
      const { args } = yield* makeWith({ ...merge, tags: "none" });
      expect(flag(args, "-map_metadata:g")).toEqual(["-1"]);
    }),
  );

  it.effect("writes chapters from an FFMETADATA file it deletes after", () =>
    Effect.gen(function* () {
      const dir = tempFolder("ffmpeg");
      const meta = path.join(dir, "out.mp4.meta.txt");
      let written = "";
      const { args, error } = yield* makeWith(
        {
          ...merge,
          output: path.join(dir, "out.mp4"),
          chapters: [
            { start: 0, end: 1500, title: "Intro = start" },
            { start: 1500, end: 9000, title: "Main" },
          ],
        },
        (c) => {
          if (c.file === "ffmpeg") written = fs.readFileSync(meta, "utf8");
          return {};
        },
      );
      expect(error).toBeUndefined();
      expect(args).toContain(`file:${meta}`);
      expect(flag(args, "-map_chapters")).toEqual(["2"]);
      expect(written).toBe(
        ";FFMETADATA1\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=0\nEND=1500\ntitle=Intro \\= start\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=1500\nEND=9000\ntitle=Main\n",
      );
      expect(fs.existsSync(meta)).toBe(false);
      fs.rmSync(dir, { recursive: true, force: true });
    }),
  );

  it.effect("writes an MP3 with a cover in ID3v2.3, which Windows reads", () =>
    Effect.gen(function* () {
      const { args } = yield* makeWith({
        inputs: [{ path: "/w/a.webm", streams: [sound(0)] }],
        container: "mp3",
        sound: { codec: "mp3" },
        cover: "/w/cover.jpg",
        output: "/w/out.mp3",
      });
      expect(flag(args, "-id3v2_version")).toEqual(["3"]);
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

  // The Vorbis chapter extension numbers its chapters in three digits, as FFmpeg's writer did.
  it.effect("writes the first 999 of an Ogg file's chapters, with no fourth digit", () =>
    Effect.gen(function* () {
      const dir = tempFolder("ffmpeg");
      let written = "";
      yield* makeWith(
        {
          inputs: [{ path: "/w/a.webm", streams: [sound(0)] }],
          container: "opus",
          sound: "copy",
          chapters: Array.from({ length: 1_000 }, (_, i) => ({
            start: i * 1_000,
            end: i * 1_000 + 999,
            title: `No ${i}`,
          })),
          output: path.join(dir, "out.opus"),
        },
        (c) => {
          if (c.file === "ffmpeg")
            written = fs.readFileSync(path.join(dir, "out.opus.meta.txt"), "utf8");
          return {};
        },
      );
      expect(written).toContain("CHAPTER999=00:16:38.000\nCHAPTER999NAME=No 998\n");
      expect(written).not.toMatch(/CHAPTER\d{4}/);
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

  // Bug: an ffconcat's in point in a WebM file lands on an earlier
  // cluster, and the concat demuxer stacked every sound packet before it
  // at the join's time.
  it.effect(
    "keeps several stretches as pieces: the picture copied from keyframe to keyframe, frame by frame, the sound cut after reading it",
    () =>
      Effect.gen(function* () {
        const dir = tempFolder("ffmpeg");
        const lists: Array<string> = [];
        const { args, commands } = yield* makeWith(
          {
            ...merge,
            inputs: [
              {
                path: "/w/it's.mp4",
                streams: [picture(0), sound(1)],
                keep: [{ from: 0, to: 10_000 }, { from: 20_000 }],
              },
            ],
            output: path.join(dir, "out.mp4"),
          },
          (c) => {
            if (c.file === "ffprobe")
              // Hand-written: three frames before the keyframe ending the
              // first stretch.
              return probeOutput({
                streams: [{ codec_name: "h264", time_base: "1/1000" }],
                packets: [
                  { pts: 0, dts: -67, flags: "K__" },
                  { pts: 100, dts: -33, flags: "___" },
                  { pts: 33, dts: 0, flags: "___" },
                  { pts: 10_000, dts: 9_933, flags: "K__" },
                  { pts: 20_000, dts: 19_933, flags: "K__" },
                ],
              });
            if (c.args.at(-1) === `file:${path.join(dir, "out.mp4")}`)
              for (const name of ["out.mp4.0.picture.ffconcat", "out.mp4.0.sound.ffconcat"])
                lists.push(fs.readFileSync(path.join(dir, name), "utf8"));
            return {};
          },
        );
        const pictures = commands
          .filter((c) => (c.args.at(-1) ?? "").endsWith(".mkv"))
          .map((c) => c.args);
        expect(pictures.map((a) => cutAfter(a, "/w/it's.mp4"))).toEqual([
          { from: 0, to: undefined },
          { from: 20 - 0.067, to: undefined },
        ]);
        expect(pictures.map((a) => flag(a, "-frames:v"))).toEqual([["3"], []]);
        expect(piecesOf(commands, "/w/it's.mp4", "mka")).toEqual([
          { from: 0, to: 10 },
          { from: 20, to: undefined },
        ]);
        expect(mapped(args)).toEqual([
          [`file:${path.join(dir, "out.mp4.0.picture.ffconcat")}`, "0"],
          [`file:${path.join(dir, "out.mp4.0.sound.ffconcat")}`, "0"],
        ]);
        // Each list joins its pieces whole, with no in or out point.
        expect(lists).toHaveLength(2);
        for (const l of lists) expect(l).not.toMatch(/inpoint|outpoint/);
        expect(fs.readdirSync(dir)).toEqual([]);
        fs.rmSync(dir, { recursive: true, force: true });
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
          ],
        }),
      );
      const keys = yield* Effect.flatMap(ffmpeg.open(), (p) =>
        p.keyframes({ path: "/w/v.mp4", index: 0, near: [3_000, 45_000], run }),
      ).pipe(Effect.scoped, Effect.provide(layer));
      expect(keys).toEqual([2_000, 4_000]);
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

  it.effect(
    "re-encodes only an H.264 stretch's head and end, joining them with its copied middle",
    () =>
      Effect.gen(function* () {
        const { commands, args, dir } = yield* exactCut(pictureProbe({ keys: [2, 4, 6, 8] }));
        const [head, middle, end] = commands
          .filter((c) => (c.args.at(-1) ?? "").endsWith(".ts"))
          .map((c) => c.args);
        expect(commands[0]?.args.at(-1)).toBe("file:/w/v.mp4");
        // The head, from the start to the keyframe at 4 s, and the end, from
        // the keyframe at 8 s, encoded as the rest is, so all join into one
        // stream.
        expect(seekOf(head, "file:/w/v.mp4")).toEqual({ from: 2.5, to: 4 });
        expect(seekOf(end, "file:/w/v.mp4")).toEqual({ from: 8, to: 9 });
        for (const piece of [head, end]) {
          expect(flag(piece, "-c:v")).toEqual(["libx264"]);
          expect(flag(piece, "-profile:v")).toEqual(["high"]);
          expect(flag(piece, "-pix_fmt")).toEqual(["yuv420p"]);
        }
        // The middle copied from the keyframe at 4 s, which FFmpeg seeks by
        // decoding time, two frames ahead of its time, and stopped after
        // the frames up to the keyframe at 8 s.
        expect(flag(middle, "-c")).toEqual(["copy"]);
        expect(Number(flag(middle, "-ss")[0])).toBeCloseTo(4 - 1024 / 15360, 5);
        expect(flag(middle, "-frames:v")).toEqual(["120"]);
        expect(mapped(args)).toEqual([
          [`file:${path.join(dir, "out.mp4.picture.ffconcat")}`, "0"],
          [`file:${path.join(dir, "out.mp4.1.sound.ffconcat")}`, "0"],
        ]);
        expect(flag(args, "-c:v")).toEqual(["copy"]);
        expect(piecesOf(commands, "/w/a.m4a", "mka")).toEqual([{ from: 2.5, to: 9 }]);
        expect(fs.readdirSync(dir)).toEqual([]);
        fs.rmSync(dir, { recursive: true, force: true });
      }),
  );

  // Bug: a re-encoded piece's ends were written to the millisecond, so at
  // 30 frames a second a keyframe 2/3 ms past one was read as after it: the
  // head took the keyframe the copied middle starts with, and the end
  // piece lost its own.
  it.effect("meets a keyframe off the millisecond exactly where a piece ends or starts on it", () =>
    Effect.gen(function* () {
      const k1 = 4 + 2 / 30;
      const k2 = 8 + 2 / 30;
      const { commands, dir } = yield* exactCut(pictureProbe({ keys: [2, k1, 6, k2] }));
      const [head, , end] = commands
        .filter((c) => (c.args.at(-1) ?? "").endsWith(".ts"))
        .map((c) => c.args);
      const headTo = seekOf(head, "file:/w/v.mp4")!.to!;
      const endFrom = seekOf(end, "file:/w/v.mp4")!.from;
      expect(headTo).toBeLessThanOrEqual(k1);
      expect(headTo).toBeGreaterThan(k1 - 0.000_002);
      expect(endFrom).toBeGreaterThanOrEqual(k2);
      expect(endFrom).toBeLessThan(k2 + 0.000_002);
      fs.rmSync(dir, { recursive: true, force: true });
    }),
  );

  // FFmpeg's seek keeps the frame on screen at the start it is given, so a
  // head from a time between two frames starts on the first frame after it,
  // and one from a time just before a keyframe has no frame to encode.
  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.effect.each's Effect.gen
  it.effect.each([
    ["a millisecond before a frame", 1_066, [{ from: 1.066667, to: 2 }]],
    ["a millisecond after a frame", 1_067, [{ from: 1.1, to: 2 }]],
    ["on a frame", 1_100, [{ from: 1.1, to: 2 }]],
    ["a millisecond before a keyframe", 1_999, []],
  ] as const)(
    "re-encodes a head from a time %s from its first frame, or none when it holds no frame",
    ([, from, heads]) =>
      Effect.gen(function* () {
        const { commands, dir } = yield* exactCut(pictureProbe({ keys: [0, 2, 4, 6, 8] }), [
          { from, to: 5_000 },
        ]);
        const encoded = commands
          .filter((c) => (c.args.at(-1) ?? "").endsWith(".ts") && flag(c.args, "-c")[0] !== "copy")
          .map((c) => seekOf(c.args, "file:/w/v.mp4")!)
          .filter((x) => x.to === 2 || x.from < 2);
        expect(encoded).toEqual(heads);
        fs.rmSync(dir, { recursive: true, force: true });
      }),
  );

  // Each stretch's pieces together last as long as the stretch does, which the
  // sound cut by it lasts too, so no join moves the picture off the sound.
  it.effect(
    "lists a stretch's pieces for exactly as long as the stretch, from a time between frames or on one",
    () =>
      Effect.gen(function* () {
        const keep = [
          { from: 2_500, to: 3_510 },
          { from: 6_010, to: 6_510 },
          { from: 9_010, to: 9_510 },
        ];
        const { lists, dir } = yield* exactCut(pictureProbe({ keys: [0, 2, 4, 6, 8, 10] }), keep);
        const total = (lists.at(-1) ?? "")
          .split("\n")
          .flatMap((l) => (l.startsWith("duration ") ? [Number(l.slice(9))] : []))
          .reduce((a, b) => a + b, 0);
        expect(total).toBeCloseTo(1.01 + 0.5 + 0.5, 5);
        fs.rmSync(dir, { recursive: true, force: true });
      }),
  );

  // FFmpeg counts a seek's time from where the file starts, and ffprobe's
  // packets from its own zero: a file starting 7 ms early shows its frame
  // at 1.0667 s ffprobe says at 1.0737 s from its start.
  it.effect("seeks by the time counted from where the file starts", () =>
    Effect.gen(function* () {
      const { commands, dir } = yield* exactCut(
        pictureProbe({ keys: [0, 2, 4, 6, 8], start: -0.007 }),
        [{ from: 1_067, to: 5_000 }],
      );
      const head = commands.find(
        (c) => (c.args.at(-1) ?? "").endsWith(".ts") && flag(c.args, "-c")[0] !== "copy",
      )!;
      expect(flag(head.args, "-ss")).toEqual(["1.073667"]);
      expect(flag(head.args, "-to")).toEqual(["2.007000"]);
      fs.rmSync(dir, { recursive: true, force: true });
    }),
  );

  // Bug: every packet's lead was spread into one call, which overflowed
  // the stack past about 125,000 packets: a stretch of an hour or so.
  it.effect("cuts a stretch over two hours long exactly", () =>
    Effect.gen(function* () {
      const seconds = 2 * 3600;
      const probe = probeOutput({
        streams: [{ codec_name: "h264", profile: "High", pix_fmt: "yuv420p", time_base: "1/30" }],
        // Hand-written: 30 frames a second, a keyframe every 2 s.
        packets: Array.from({ length: seconds * 30 }, (_, n) => ({
          pts: n,
          dts: n - 2,
          flags: n % 60 === 0 ? "K__" : "___",
        })),
      });
      const { error, dir } = yield* exactCut(probe, [{ from: 500, to: seconds * 1000 - 500 }]);
      expect(error).toBeUndefined();
      fs.rmSync(dir, { recursive: true, force: true });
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

  it.effect(
    "cuts several stretches exactly, joining each one's pieces, any other codec's stretches whole, the sound cut after reading it",
    () =>
      Effect.gen(function* () {
        const keep = [
          { from: 500, to: 3000 },
          { from: 5000, to: 9000 },
        ];
        const h264 = yield* exactCut(pictureProbe({ keys: [0, 2, 4, 6, 8] }), keep);
        // 0.5–2 and 2–3 re-encoded; 5–6 and 8–9 re-encoded, 6–8 copied.
        const pieces = h264.commands
          .filter((c) => (c.args.at(-1) ?? "").endsWith(".ts"))
          .map((c) => c.args);
        expect(pieces.map((a) => (flag(a, "-c")[0] === "copy" ? "copy" : "encode"))).toEqual([
          "encode",
          "encode",
          "encode",
          "copy",
          "encode",
        ]);
        expect(piecesOf(h264.commands, "/w/a.m4a", "mka")).toEqual([
          { from: 0.5, to: 3 },
          { from: 5, to: 9 },
        ]);
        expect(mapped(h264.args)[0]).toEqual([
          `file:${path.join(h264.dir, "out.mp4.picture.ffconcat")}`,
          "0",
        ]);
        // A codec x264 can't match: each stretch re-encoded whole.
        const vp9 = yield* exactCut(pictureProbe({ codec: "vp9", keys: [0, 2, 4, 6, 8] }), keep);
        const whole = vp9.commands
          .filter((c) => (c.args.at(-1) ?? "").endsWith(".mkv"))
          .map((c) => c.args);
        expect(whole.map((a) => seekOf(a, "file:/w/v.mp4"))).toEqual([
          { from: 0.5, to: 3 },
          { from: 5, to: 9 },
        ]);
        for (const a of whole) expect(flag(a, "-c:v")).toEqual(["libvpx-vp9"]);
        for (const r of [h264, vp9]) fs.rmSync(r.dir, { recursive: true, force: true });
      }),
  );

  it.each([
    ["a codec x264 can't match", { codec: "vp9", keys: [0, 5] }, "libvpx-vp9"],
    ["a 10-bit picture", { pixFmt: "yuv420p10le", keys: [0, 5] }, "libx264"],
    ["a stretch with no keyframe inside", { keys: [0] }, "libx264"],
  ] as const)("re-encodes the whole stretch for %s", (_, probe, encoder) =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const { args, dir } = yield* exactCut(pictureProbe(probe));
          expect(flag(args, "-c:v:0")).toEqual([encoder]);
          expect(seekOf(args, "file:/w/v.mp4")).toEqual({ from: 2.5, to: 9 });
          fs.rmSync(dir, { recursive: true, force: true });
        }),
      ),
    ),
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
  it.effect.each([
    ["HDR", true, true, toneMapped, "hdr"],
    [
      "HDR, with no zscale in FFmpeg,",
      true,
      false,
      { toneMapped: false, retagged: true, format: "yuv420p" },
      "retagged",
    ],
    ["SDR", undefined, true, { toneMapped: false, retagged: false, format: "yuv420p" }, "sdr"],
  ] as const)(
    "makes a 10-bit %s picture 8-bit where libvpx can't keep 10 bits, tone-mapped to SDR when it was HDR and could be, never tagged HDR, and says so",
    ([, hdr, zscale, expected, said]) =>
      Effect.gen(function* () {
        const { answer, commands } = yield* cut({
          pixFmt: "yuv420p10le",
          ...(hdr === true ? { hdr } : {}),
          deep: false,
          zscale,
        });
        expect(encodes(commands).map((c) => eight(c.args))).toEqual([expected]);
        expect(answer).toEqual({ eightBit: said });
      }),
  );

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

  it.effect("leaves a 10-bit HEVC picture to its encoder where it keeps 10 bits", () =>
    Effect.gen(function* () {
      const { answer, commands } = yield* cut({
        pixFmt: "yuv420p10le",
        codec: "hevc",
        hdr: true,
        deep: true,
      });
      expect(encodes(commands).map((c) => eight(c.args))).toEqual([
        { toneMapped: false, retagged: false, format: undefined },
      ]);
      expect(answer).toEqual({});
    }),
  );

  it.effect(
    "reads FFmpeg's warning that it picked 8 bits for the trial as libvpx not keeping 10",
    () =>
      Effect.gen(function* () {
        const { answer } = yield* cut({
          pixFmt: "yuv420p10le",
          hdr: true,
          deep: false,
          warned: true,
        });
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

  it.effect("leaves a 10-bit picture to libvpx where it keeps 10 bits, saying nothing", () =>
    Effect.gen(function* () {
      const { answer, commands } = yield* cut({ pixFmt: "yuv420p10le", hdr: true, deep: true });
      expect(encodes(commands).map((c) => eight(c.args))).toEqual([
        { toneMapped: false, retagged: false, format: undefined },
      ]);
      expect(answer).toEqual({});
    }),
  );

  // HDR10's mastering display and content light data would keep telling a
  // player the SDR file is HDR: x265 and SVT-AV1 copy them into the file.
  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.effect.each's Effect.gen
  it.effect.each([
    ["HDR", true, true, true],
    ["HDR, with no zscale in FFmpeg,", true, false, true],
    ["SDR", undefined, true, false],
  ] as const)(
    "drops a 10-bit %s picture's mastering display and content light data when making it 8-bit: %s",
    ([, hdr, zscale, dropped]) =>
      Effect.gen(function* () {
        const { commands } = yield* cut({
          pixFmt: "yuv420p10le",
          ...(hdr === true ? { hdr } : {}),
          deep: false,
          zscale,
        });
        const [filter] = encodes(commands).map(
          (c) => flag(c.args, "-filter:v:0")[0] ?? flag(c.args, "-vf")[0] ?? "",
        );
        expect(filter?.includes("sidedata=mode=delete:type=MASTERING_DISPLAY_METADATA")).toBe(
          dropped,
        );
        expect(filter?.includes("sidedata=mode=delete:type=CONTENT_LIGHT_LEVEL")).toBe(dropped);
        // After the tone-map, which reads the content light level for its peak.
        if (dropped && zscale)
          expect(filter!.indexOf("sidedata")).toBeGreaterThan(filter!.indexOf("tonemap"));
      }),
  );

  it.effect("tries nothing for an 8-bit picture", () =>
    Effect.gen(function* () {
      const { answer, commands } = yield* cut({ pixFmt: "yuv420p", deep: false });
      expect(commands.some((c) => c.args.includes("lavfi"))).toBe(false);
      expect(answer).toEqual({});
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
    // Tags only: tagged, even where it is converted.
    const tagsOnly = makeArgs(
      { ...base, loudness: { measured: [measured] }, sound: { codec: "mp3", bitrate: 192_000 } },
      run,
    );
    expect(flag(tagsOnly, "-metadata")).toContain("REPLAYGAIN_TRACK_PEAK=0.870964");
    expect(flag(tagsOnly, "-filter:a:0")).toEqual([]);
  });

  // A French track first and an English one second, as a file of every
  // language holds them: each track has the loudness it was measured at.
  const loud = { ...measured, integrated: -22.2 };
  const twoSounds: Make = {
    ...merge,
    inputs: [{ path: "/w/all.mkv", streams: [sound(1), sound(2)] }],
    container: "mkv",
    output: "/w/out.mkv",
  };

  it("tags each of several sound tracks with its own loudness where the container holds tags per track", () => {
    for (const container of ["mkv", "webm"] as const) {
      const args = makeArgs(
        { ...twoSounds, container, loudness: { measured: [measured, loud] } },
        run,
      );
      expect(flag(args, "-metadata:s:a:0")).toEqual([
        "REPLAYGAIN_TRACK_GAIN=-3.80 dB",
        "REPLAYGAIN_TRACK_PEAK=0.870964",
      ]);
      expect(flag(args, "-metadata:s:a:1")).toEqual([
        "REPLAYGAIN_TRACK_GAIN=4.20 dB",
        "REPLAYGAIN_TRACK_PEAK=0.870964",
      ]);
      expect(flag(args, "-metadata").some((m) => m?.startsWith("REPLAYGAIN"))).toBe(false);
    }
    // One too quiet to measure is left untagged, the other still tagged.
    const quiet = makeArgs({ ...twoSounds, loudness: { measured: [undefined, loud] } }, run);
    expect(flag(quiet, "-metadata:s:a:0")).toEqual([]);
    expect(flag(quiet, "-metadata:s:a:1")).toHaveLength(2);
  });

  it("adjusts each converted sound track to the target by its own measure", () => {
    const args = makeArgs(
      {
        ...twoSounds,
        sound: { codec: "mp3", bitrate: 192_000 },
        loudness: { measured: [measured, undefined], adjust: true },
      },
      run,
    );
    expect(flag(args, "-filter:a:0")[0]).toContain("measured_I=-14.2");
    expect(flag(args, "-filter:a:1")).toEqual([]);
    const both = makeArgs(
      {
        ...twoSounds,
        sound: { codec: "mp3", bitrate: 192_000 },
        loudness: { measured: [measured, loud], adjust: true },
      },
      run,
    );
    expect(flag(both, "-filter:a:1")[0]).toContain("measured_I=-22.2");
  });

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

  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.effect.each's Effect.gen
  it.effect.each(["mp4", "mp3"] as const)(
    "tags several sound tracks of a %s file nowhere, since the container holds tags only for the file, and says so",
    (container) =>
      Effect.gen(function* () {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-tags-"));
        const { layer } = fake(() => ({}));
        const output = path.join(dir, `out.${container}`);
        const make: Make = {
          ...twoSounds,
          container,
          output,
          loudness: { measured: [measured, loud] },
        };
        const answer = yield* Effect.flatMap(ffmpeg.open(), (p) =>
          p.make({ make, run, report: recording().report }),
        ).pipe(Effect.scoped, Effect.provide(layer));
        expect(answer).toEqual({ untagged: true });
        expect(
          flag(makeArgs(make, run), "-metadata").some((m) => m?.startsWith("REPLAYGAIN")),
        ).toBe(false);
        fs.rmSync(dir, { recursive: true, force: true });
      }),
  );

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
  it.effect("makes a JPEG of a file's cover stream", () =>
    Effect.gen(function* () {
      const { commands, layer } = fake(() => ({}));
      yield* Effect.flatMap(ffmpeg.open(), (p) =>
        p.still({ still: { input: "/w/a.mkv", stream: 3, output: "/w/c.jpg" }, run }),
      ).pipe(Effect.provide(layer));
      const args = commands[0]?.args;
      expect(mapped(args)).toEqual([["file:/w/a.mkv", "3"]]);
      expect(flag(args, "-frames:v")).toEqual(["1"]);
      expect(flag(args, "-c:v")).toEqual(["mjpeg"]);
      expect(output(args)).toEqual({ format: "image2", path: "file:/w/c.jpg" });
    }),
  );

  // FFmpeg's crop centres the area it keeps when no position is given.
  it.effect("crops a still square to its middle when asked", () =>
    Effect.gen(function* () {
      const { commands, layer } = fake(() => ({}));
      yield* Effect.flatMap(ffmpeg.open(), (p) =>
        p.still({ still: { input: "/w/t.webp", output: "/w/t.jpg", square: true }, run }),
      ).pipe(Effect.provide(layer));
      expect(flag(commands[0]?.args, "-vf")).toEqual(["crop=min(iw\\,ih):min(iw\\,ih)"]);
      yield* Effect.flatMap(ffmpeg.open(), (p) =>
        p.still({ still: { input: "/w/t.webp", output: "/w/t.jpg" }, run }),
      ).pipe(Effect.provide(layer));
      expect(flag(commands[1]?.args, "-vf")).toEqual([]);
    }),
  );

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

// Without -nostdin FFmpeg may read the spawner's stdin; without -y it asks
// before overwriting an output a stopped pass left, and the pass hangs.
// ffprobe, which `inspect` and `keyframes` run, neither reads nor writes.
it.effect("FFmpeg never waits for input: it reads no stdin and overwrites without asking", () =>
  Effect.gen(function* () {
    const made = yield* makeWith(merge);
    const cut = yield* exactCut(pictureProbe({ keys: [2, 4, 6, 8] }));
    fs.rmSync(cut.dir, { recursive: true, force: true });
    const stills = fake(() => ({}));
    yield* Effect.flatMap(ffmpeg.open(), (p) =>
      p.still({ still: { input: "/w/t.webp", output: "/w/t.jpg" }, run }),
    ).pipe(Effect.provide(stills.layer));
    const runs = [...made.commands, ...cut.commands, ...stills.commands].filter(
      (c) => c.file === "ffmpeg",
    );
    // The merge, the exact cut's pieces and join, and the still.
    expect(cut.commands.filter((c) => c.file === "ffmpeg").length).toBeGreaterThan(2);
    expect(runs.length).toBeGreaterThan(4);
    for (const c of runs) expect(c.args).toEqual(expect.arrayContaining(["-nostdin", "-y"]));
  }),
);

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
