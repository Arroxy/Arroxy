// Conversions on a real graphics card: each codec a card's encoder makes
// once it passed its trial on this computer, from the media a site serves,
// as Convert asks, on the card rather than the processor, at each depth its
// codec makes, its colours tagged as players read them.  Run by hand on a
// runner with a card (`manual.yml`, file `media.cards`), never in the gate,
// whose machines have none; with no card that passes, it fails.
// `ARROXY_DEV_TOOLS` names the dev tools cache, as for the real-tool suites.

import { execFileSync, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { beforeAll, describe, expect, it } from "@effect/vitest";
import { Deferred, Effect, Layer } from "effect";
import { Spawner, type ToolRef } from "@arroxy/engine/values";
import { tempFolder } from "@arroxy/dev/temp";
import { unpackDevTool } from "@arroxy/dev/tools";
import { openDatabase } from "../src/db.ts";
import { makeHost } from "../src/host.ts";
import { makeMedia, type PassEnded, type PassInput } from "../src/media.ts";
import { makeSpawner } from "../src/spawner.ts";
import { now } from "../src/time.ts";
import { fixedMounts } from "./mounts.ts";

type Obj = { readonly [k: string]: any };

let ref: ToolRef;
let src: string;
const env = () => ({ PATH: "/usr/bin:/bin", ...ref.env });
const run = (args: ReadonlyArray<string>) =>
  execFileSync(ref.files["ffmpeg"]!, ["-nostdin", "-hide_banner", "-v", "error", "-y", ...args], {
    env: env(),
  });
const picture = (file: string): Obj =>
  (
    JSON.parse(
      execFileSync(
        ref.files["ffprobe"]!,
        ["-v", "error", "-of", "json", "-show_streams", "-select_streams", "v:0", file],
        { env: env(), encoding: "utf8" },
      ),
    ) as Obj
  )["streams"][0];
const decodeErrors = (file: string) =>
  spawnSync(ref.files["ffmpeg"]!, ["-nostdin", "-v", "error", "-i", file, "-f", "null", "-"], {
    env: env(),
    encoding: "utf8",
  }).stderr.trim();

beforeAll(async () => {
  ref = await unpackDevTool("ffmpeg", tempFolder("ffmpeg"));
  // A site's VP9 picture at 8 bits and Opus sound.
  src = tempFolder("cards-src");
  const at = (f: string) => path.join(src, f);
  const source = ["-f", "lavfi", "-i", "testsrc2=size=640x360:rate=30:duration=4"];
  const vp9 = ["-c:v", "libvpx-vp9", "-deadline", "realtime", "-b:v", "800k"];
  run([...source, ...vp9, at("vp9.webm")]);
  // HDR10 at 10 bits as H.265 and as AV1, each converted to another
  // codec: not every FFmpeg build makes 10-bit VP9.
  // `setparams` marks the frames, which each encoder carries; neither
  // takes the colour options alone.
  const hdr = [
    "-vf",
    "format=yuv420p10le,setparams=color_primaries=bt2020:color_trc=smpte2084:colorspace=bt2020nc",
    "-pix_fmt",
    "yuv420p10le",
  ];
  run([
    ...source,
    ...hdr,
    "-c:v",
    "libx265",
    "-preset",
    "ultrafast",
    "-x265-params",
    "colorprim=bt2020:transfer=smpte2084:colormatrix=bt2020nc",
    at("hdr-hevc.mkv"),
  ]);
  run([
    ...source,
    ...hdr,
    "-c:v",
    "libsvtav1",
    "-preset",
    "12",
    "-svtav1-params",
    "color-primaries=9:transfer-characteristics=16:matrix-coefficients=9",
    at("hdr-av1.mkv"),
  ]);
  run(["-f", "lavfi", "-i", "sine=frequency=440:duration=4", "-c:a", "libopus", at("sound.webm")]);
});

const media = Effect.gen(function* () {
  const dir = yield* Effect.acquireRelease(
    Effect.sync(() => tempFolder("cards-db")),
    (d) => Effect.sync(() => fs.rmSync(d, { recursive: true, force: true })),
  );
  const db = yield* openDatabase(dir, 1, () => Effect.void);
  if (db._tag !== "open") return yield* Effect.die(db.failure);
  const host = {
    ...makeHost(() => Effect.void, undefined, { mounts: fixedMounts }),
    spawner: Layer.succeed(Spawner, makeSpawner(db.sql)),
    ensureTool: () => Effect.succeed({ _tag: "ready" as const, ref }),
    readyTool: () => Effect.succeed(ref),
  };
  return yield* makeMedia(host, {
    onProgress: () => Effect.void,
    onKey: () => Effect.void,
    stamp: now,
  });
});

// A conversion of `file` to `to`, as Convert asks for it.
const convert = (m: Effect.Success<typeof media>, to: "h264" | "hevc" | "av1", file: string) =>
  Effect.gen(function* () {
    const ended = yield* Deferred.make<PassEnded>();
    const input: PassInput = {
      files: [
        { path: path.join(src, file), parts: ["picture"] },
        { path: path.join(src, "sound.webm"), parts: ["sound:en"] },
      ],
      room: 0,
      made: "video",
      parts: ["picture", "sound:en"],
      languages: { "sound:en": "en" },
      container: { video: "auto" },
      bitrate: 128_000,
      work: tempFolder("work"),
      convert: { to, quality: "auto", speed: "faster" },
      ...(to === "h264" ? { soundCodec: "aac" as const } : {}),
    };
    yield* m.pass({ task: "t1", epoch: 1, kind: "pass" }, input, (e) => Deferred.succeed(ended, e));
    const e = yield* Deferred.await(ended);
    if (e._tag !== "done") throw new Error(`the conversion ended ${JSON.stringify(e)}`);
    return e.value;
  });

describe("Convert on this computer's graphics card", () => {
  it.live(
    "converts each codec a card makes on the card, at 8 bits and at 10 where the codec keeps HDR, and an HDR picture made SDR tagged BT.709",
    () =>
      Effect.gen(function* () {
        const m = yield* media;
        const warmed = yield* m.warm;
        const cards = m.encoderRows().filter((r) => r.spec.on === "gpu");
        const passed = cards.filter((r) => r.test === "passed");
        // With none, what FFmpeg says when each card makes a picture.
        const said = (encoder: string) =>
          spawnSync(
            ref.files["ffmpeg"]!,
            [
              "-nostdin",
              "-hide_banner",
              "-v",
              "error",
              "-f",
              "lavfi",
              "-i",
              "testsrc2=size=256x144:rate=30:duration=1",
              "-c:v",
              encoder,
              "-f",
              "null",
              "-",
            ],
            { env: env(), encoding: "utf8" },
          ).stderr.trim();
        expect(
          passed.map((r) => r.encoder),
          passed.length > 0
            ? ""
            : JSON.stringify({
                warmed,
                cards: cards.map((r) => [r.encoder, r.test, said(r.encoder)]),
                listed: spawnSync(ref.files["ffmpeg"]!, ["-hide_banner", "-encoders"], {
                  env: env(),
                  encoding: "utf8",
                })
                  .stdout.split("\n")
                  .filter((l) => /videotoolbox|nvenc|qsv|amf/.test(l)),
              }),
        ).not.toEqual([]);
        for (const to of new Set(passed.map((r) => r.spec.codec))) {
          const plain = yield* convert(m, to, "vp9.webm");
          expect(plain.notices.map((n) => n.code)).not.toContain("encoder_fallback");
          const p = picture(plain.path);
          expect([p["codec_name"], p["pix_fmt"]]).toEqual([to, "yuv420p"]);
          expect(decodeErrors(plain.path)).toBe("");
          const hdr = yield* convert(m, to, to === "hevc" ? "hdr-av1.mkv" : "hdr-hevc.mkv");
          expect(hdr.notices.map((n) => n.code)).not.toContain("encoder_fallback");
          // The source is HDR10, and H.264 makes it SDR.
          const source = to === "hevc" ? "hdr-av1.mkv" : "hdr-hevc.mkv";
          expect(picture(path.join(src, source))["color_transfer"]).toBe("smpte2084");
          if (to === "h264") expect(hdr.notices.map((n) => n.code)).toContain("made_sdr");
          const h = picture(hdr.path);
          expect([
            h["codec_name"],
            h["pix_fmt"],
            h["color_primaries"],
            h["color_transfer"],
          ]).toEqual(
            to === "h264"
              ? ["h264", "yuv420p", "bt709", "bt709"]
              : [to, "yuv420p10le", "bt2020", "smpte2084"],
          );
          expect(decodeErrors(hdr.path)).toBe("");
        }
      }).pipe(Effect.scoped),
  );
});
