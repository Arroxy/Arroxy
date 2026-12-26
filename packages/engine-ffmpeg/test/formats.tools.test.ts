// The app's own FFmpeg reads what sites serve.  Only CI and the arroxy dev
// sandbox run it, never a developer's own computer, since FFmpeg is a
// downloaded binary: `ARROXY_DEV_TOOLS` names the dev tools cache that
// `scripts/tools/build.ts` made.  Without it the suite fails, never skips.

import { execFile } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { ONLY_ITSELF } from "@arroxy/engine/formats";
import type { Make } from "@arroxy/engine/processor";
import { tempFolder } from "@arroxy/dev/temp";
import { unpackDevTool } from "@arroxy/dev/tools";
import { makeArgs } from "../src/ffmpeg.ts";

// A 16 by 16 JPEG XL, which the FFmpeg macOS ships reads but can't make:
// captured on 2026-12-25 from FFmpeg 9.0.2-39-g7adfbe40dc on Linux, `ffmpeg -f
// lavfi -i testsrc2=size=16x16 -frames:v 1 -c:v libjxl -distance 8 -f image2`.
const jxl =
  "/wpDBgAdiAYAzAHpU/gSxmZ7YZCQUIbdYtw8HA5Tzssa7G3bQ4PDiWQEQIUUSABQS7x4McbIiwceahfB8d2voJoeM90W" +
  "ZPKd+kDAhxL/Jn5dcrCEQ1NvquVm6snLx1rG7ynmNtcOZwNyM1hmhNe7ch0ZNgg2kmijoajUU+B2";

// Each named for nothing: its content alone tells what it is, as it does of a
// file a site misnamed.
it("reads a file of every kind a site serves", async () => {
  const tool = await unpackDevTool("ffmpeg", tempFolder("ffmpeg"));
  const env = { PATH: "/usr/bin:/bin", ...tool.env };
  const dir = tempFolder("kinds");
  const picture = "-f lavfi -i testsrc2=size=352x288:rate=25:duration=1".split(" ");
  const sound = "-f lavfi -i sine=frequency=440:sample_rate=48000:duration=1".split(" ");
  const image = "-frames:v 1 -update 1 -f image2 -c:v";
  const pictures: Readonly<Record<string, string>> = {
    mp4: "-c:v libx264 -f mp4",
    mkv: "-c:v libx264 -f matroska",
    webm: "-c:v libvpx-vp9 -f webm",
    ts: "-c:v libx264 -f mpegts",
    flv: "-c:v libx264 -f flv",
    mpg: "-c:v mpeg2video -f vob",
    avi: "-c:v mpeg4 -f avi",
    wmv: "-c:v wmv2 -f asf",
    ogv: "-c:v libtheora -f ogg",
    mxf: "-c:v mpeg2video -f mxf",
    rm: "-c:v rv10 -f rm",
    h264: "-c:v libx264 -f h264",
    gif: "-f gif",
    apng: "-f apng",
    jpg: `${image} mjpeg`,
    png: `${image} png`,
    webp: `${image} libwebp`,
    bmp: `${image} bmp`,
    tiff: `${image} tiff`,
    ppm: `${image} ppm`,
  };
  const sounds: Readonly<Record<string, string>> = {
    m4a: "-c:a aac -f ipod",
    mp3: "-f mp3",
    aac: "-f adts",
    flac: "-f flac",
    wav: "-f wav",
    aiff: "-f aiff",
    caf: "-f caf",
    au: "-f au",
    opus: "-c:a libopus -f opus",
    wma: "-f asf",
    ac3: "-f ac3",
    eac3: "-f eac3",
    dts: "-c:a dca -strict -2 -f dts",
    tta: "-f tta",
    wv: "-f wv",
  };
  const unmade: Array<string> = [];
  const unread: Array<string> = [];
  const runs = (tool: string, args: ReadonlyArray<string>) =>
    Effect.promise(
      () => new Promise<boolean>((done) => execFile(tool, args, { env }, (e) => done(e === null))),
    );
  const read = (kind: string) =>
    Effect.map(
      runs(tool.files["ffprobe"]!, ["-v", "error", ...ONLY_ITSELF, path.join(dir, kind)]),
      (ok) => void (ok || unread.push(kind)),
    );
  const makeAndRead = (from: ReadonlyArray<string>, kind: string, as: string) =>
    Effect.flatMap(
      runs(tool.files["ffmpeg"]!, [
        "-nostdin",
        "-v",
        "error",
        ...from,
        ...as.split(" "),
        path.join(dir, kind),
      ]),
      (ok) => (ok ? read(kind) : Effect.sync(() => void unmade.push(kind))),
    );
  fs.writeFileSync(path.join(dir, "jxl"), Buffer.from(jxl, "base64"));
  // A few at once: each is a process or two of its own, most of whose time is its start.
  await Effect.runPromise(
    Effect.all(
      [
        read("jxl"),
        ...Object.entries(pictures).map(([kind, as]) => makeAndRead(picture, kind, as)),
        ...Object.entries(sounds).map(([kind, as]) => makeAndRead(sound, kind, as)),
      ],
      { concurrency: 4 },
    ),
  );
  expect({ unmade, unread }).toEqual({ unmade: [], unread: [] });
});

// Layouts sites serve sound in, each beside the one of Opus's that has room for
// all its channels.  Not here: those Opus has none for as they are (2.1, 3.1,
// and any with wide or height speakers), whose channels FFmpeg mixes or drops.
const opusOf: Readonly<Record<string, string>> = {
  mono: "mono",
  stereo: "stereo",
  "3.0": "3.0",
  "3.0(back)": "quad",
  "4.0": "5.0",
  quad: "quad",
  "quad(side)": "quad",
  "5.0": "5.0",
  "5.0(side)": "5.0",
  "4.1": "5.1",
  "5.1": "5.1",
  "5.1(side)": "5.1",
  "6.1": "6.1",
  "7.0": "7.1",
  "7.1": "7.1",
};

it("converts surround sound to Opus however a site lays out its channels, its loudness evened or not", async () => {
  const tool = await unpackDevTool("ffmpeg", tempFolder("ffmpeg"));
  const env = { PATH: "/usr/bin:/bin", ...tool.env };
  const dir = tempFolder("layouts");
  // What it printed; what it said instead, where it failed.
  const run = (name: "ffmpeg" | "ffprobe", args: ReadonlyArray<string>) =>
    Effect.promise(
      () =>
        new Promise<string>((done) =>
          execFile(tool.files[name]!, args, { env }, (e, out, err) =>
            done(e === null ? out.trim() : `failed: ${err.trim()}`),
          ),
        ),
    );
  const measured = [
    { integrated: -14.2, truePeak: -1.2, range: 6.4, threshold: -24.31, offset: 0.02 },
  ];
  const converted = (from: string, evened: boolean) =>
    Effect.gen(function* () {
      const served = path.join(dir, `${from} ${evened}.wav`);
      const output = path.join(dir, `${from} ${evened}.opus`);
      const noise = `anoisesrc=duration=1:amplitude=0.2,aformat=channel_layouts=${from}`;
      yield* run("ffmpeg", ["-nostdin", "-v", "error", "-f", "lavfi", "-i", noise, served]);
      const make: Make = {
        inputs: [{ path: served, streams: [{ index: 0, kind: "sound" }] }],
        container: "opus",
        sound: { codec: "opus", bitrate: 192_000 },
        output,
        ...(evened ? { loudness: { measured, adjust: true } } : {}),
      };
      const said = yield* run("ffmpeg", makeArgs(make, { tools: {} }));
      if (said.startsWith("failed")) return said;
      const layout = ["-v", "error", "-show_entries", "stream=channel_layout", "-of", "csv=p=0"];
      return yield* run("ffprobe", [...layout, output]);
    });
  const all = (evened: boolean) =>
    Effect.all(
      Object.fromEntries(Object.keys(opusOf).map((from) => [from, converted(from, evened)])),
      { concurrency: 4 },
    );
  expect(await Effect.runPromise(all(false))).toEqual(opusOf);
  expect(await Effect.runPromise(all(true))).toEqual(opusOf);
});
