// Picking formats in the question's grid: the answer names one format per
// part (contract `quality.formats`), and a format carrying picture and sound
// together stands for both.
import { decodeStrict } from "@arroxy/contract/decode";
import { ExactFormats } from "@arroxy/contract/values";
import { Result } from "effect";
import { describe, expect, it } from "vitest";
import i18next from "i18next";
import ICU from "i18next-icu";
import { catalogs } from "@arroxy/client/catalogs";
import en from "../src/locales/en.json" with { type: "json" };
import { columnOf, exactOf, pickFormat, shownReasons, shownVerdict } from "../src/view/formats.ts";

// Hand-written offer, modeled on YouTube's format list: separate picture and
// sound formats, and one 360p format that carries both.
const formats = [
  { id: "299", carries: ["v"] },
  { id: "136", carries: ["v"] },
  { id: "251", carries: ["a"] },
  { id: "140", carries: ["a"] },
  { id: "18", carries: ["v", "a"] },
];

describe("picking a format in the grid", () => {
  it("leaves the sound unpicked when its suggestion also carried the picture", () => {
    const muxed = { v: "18", a: "18" };
    expect(pickFormat(muxed, formats[1]!, formats, muxed)).toEqual({ v: "136" });
  });
});

// Hand-written, modeled on the fixture site's video as its engine offers it:
// codecs as the offer names them, bitrates in bits a second.
describe("the answer of formats picked in the grid", () => {
  const offered = [
    {
      id: "1080-vp9",
      carries: ["picture"],
      container: "webm",
      width: 1920,
      height: 1080,
      frameRate: 30,
      hdr: false,
      videoCodec: "vp9",
    },
    {
      id: "opus-en",
      carries: ["sound:en"],
      audioCodec: "opus",
      audioBitrate: 160_000,
      channels: 2,
    },
    {
      id: "360",
      carries: ["picture", "sound:en"],
      height: 360,
      frameRate: 30,
      videoCodec: "h264",
      audioCodec: "aac",
    },
  ];

  // The contract (ExactFormats): each pick carries what the client was shown,
  // so the core can match it when a fresh offer no longer has its id.
  it("carries what the grid showed of each format: its height, frame rate and codec, a sound's bitrate, what the site marks on it", () => {
    expect(exactOf({ picture: "1080-vp9", "sound:en": "opus-en" }, offered)).toEqual([
      {
        format: "1080-vp9",
        parts: ["picture"],
        seen: { height: 1080, frameRate: 30, codec: "vp9" },
      },
      { format: "opus-en", parts: ["sound:en"], seen: { codec: "opus", bitrate: 160_000 } },
    ]);
    expect(exactOf({ picture: "360", "sound:en": "360" }, offered)).toEqual([
      {
        format: "360",
        parts: ["picture", "sound:en"],
        seen: { height: 360, frameRate: 30, codec: "h264" },
      },
    ]);
    // Modeled on YouTube's premium 1080p 616, streamed, TikTok's watermarked
    // download and YouTube's ambisonic sound (the offer's format labels).
    const marked = [
      {
        id: "616",
        carries: ["picture"],
        height: 1080,
        videoCodec: "h264",
        segmented: true as const,
        noPart: "no_index" as const,
        enhancedBitrate: true as const,
        flaw: "watermarked" as const,
      },
      { id: "spatial", carries: ["sound:en"], audioCodec: "opus", spatialAudio: true as const },
    ];
    const exact = exactOf({ picture: "616", "sound:en": "spatial" }, marked);
    expect(exact).toEqual([
      {
        format: "616",
        parts: ["picture"],
        seen: {
          height: 1080,
          codec: "h264",
          segmented: true,
          noPart: "no_index",
          enhancedBitrate: true,
          flaw: "watermarked",
        },
      },
      { format: "spatial", parts: ["sound:en"], seen: { codec: "opus", spatialAudio: true } },
    ]);
    // The core takes the answer as the grid wrote it.
    expect(Result.isSuccess(decodeStrict(ExactFormats, exact))).toBe(true);
  });
});

// Hand-written reasons, modeled on the quality rule's picture order: two decided the pick.
describe("why a format was picked", () => {
  const reasons = [
    { code: "height_cap", decided: true },
    { code: "height" },
    { code: "frame_rate", decided: true },
    { code: "container_fit" },
  ];

  it("shows the reasons that decided the pick, and the whole order on request", () => {
    expect(shownReasons(reasons, false).map((r) => r.code)).toEqual(["height_cap", "frame_rate"]);
    expect(shownReasons(reasons, true)).toEqual(reasons);
  });

  it("marks a height limit nothing meets as a miss only where the person set it: Automatic's limit only steers", () => {
    expect(shownVerdict("not_offered", "set")).toBe("not_offered");
    expect(shownVerdict("not_offered", "built_in")).toBe("not_offered");
    expect(shownVerdict("not_offered", "automatic")).toBe("steered");
    expect(shownVerdict("met", "automatic")).toBe("met");
    expect(shownVerdict(undefined, "automatic")).toBeUndefined();
  });
});

// The window's English catalog, with the client's mounted under `code`, as the window loads it.
const i18n = i18next.createInstance();
void i18n.use(ICU).init({
  lng: "en",
  resources: { en: { translation: { ...en, code: catalogs.en } } },
  initAsync: false,
});
const t = i18n.t.bind(i18n);

// Modeled on yt-dlp's anonymous YouTube listing (2026-11-02), whose streamed
// sound 233 and 234 say only their file type, `mp4`.
describe("the grid's columns", () => {
  it("heads a format whose codec isn't known by its file type, after every codec, never with a question mark", () => {
    expect(columnOf(t, "audio", undefined, "mp4").name).toBe("MP4");
    expect(columnOf(t, "audio", undefined, undefined).name).toBe("");
    for (const [kind, codec] of [
      ["audio", "opus"],
      ["audio", "aac"],
      ["video", "av1"],
      ["video", "other"],
    ] as const)
      expect(columnOf(t, kind, codec, "mp4").place).toBeLessThan(
        columnOf(t, "audio", undefined, "mp4").place,
      );
  });
});
