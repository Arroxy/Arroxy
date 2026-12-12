import { describe, expect, it } from "@effect/vitest";
import {
  chapterFiles,
  filledChapters,
  keptLength,
  keptOf,
  mapSpan,
  markSegments,
  orderSegments,
  shiftChapters,
  snapKept,
} from "../src/media-cuts.ts";

const seg = (start: number, end: number, category = "sponsor") => ({ start, end, category });

describe("the stretches a pass keeps", () => {
  it("keeps everything when nothing is cut", () => {
    expect(keptOf({}, 60_000)).toBeUndefined();
    expect(keptOf({ section: {} }, 60_000)).toBeUndefined();
    expect(keptOf({ segments: [] }, 60_000)).toBeUndefined();
  });

  it("keeps a section, clamped to the media", () => {
    expect(keptOf({ section: { from: 10_000, to: 90_000 } }, 60_000)).toEqual([
      { from: 10_000, to: 60_000 },
    ]);
    expect(keptOf({ section: { from: 10_000 } }, 60_000)).toEqual([{ from: 10_000 }]);
    expect(keptOf({ section: { to: 5_000 } })).toEqual([{ from: 0, to: 5_000 }]);
  });

  it("keeps what lies between segments, overlapping ones merged", () => {
    const kept = keptOf(
      { segments: [seg(30_000, 40_000), seg(0, 5_000, "intro"), seg(35_000, 45_000)] },
      60_000,
    );
    expect(kept).toEqual([
      { from: 5_000, to: 30_000 },
      { from: 45_000, to: 60_000 },
    ]);
    expect(keptLength(kept!)).toBe(40_000);
  });

  it("runs the last stretch to an unknown end", () => {
    const kept = keptOf({ segments: [seg(10_000, 20_000)] });
    expect(kept).toEqual([{ from: 0, to: 10_000 }, { from: 20_000 }]);
    expect(keptLength(kept!)).toBeUndefined();
    expect(keptLength(kept!, 30_000)).toBe(20_000);
  });

  it("gives an overlap to the segment that starts first and drops what lies past the end", () => {
    expect(orderSegments([seg(10, 30, "intro"), seg(20, 40), seg(90, 120)], 100)).toEqual([
      seg(10, 30, "intro"),
      seg(30, 40),
      seg(90, 100),
    ]);
  });
});

describe("mapping times through a cut", () => {
  const kept = [
    { from: 5_000, to: 30_000 },
    { from: 40_000, to: 60_000 },
  ];
  it("shifts a stretch inside a kept one", () => {
    expect(mapSpan(kept, 10_000, 12_000)).toEqual({ start: 5_000, end: 7_000 });
    expect(mapSpan(kept, 45_000, 50_000)).toEqual({ start: 30_000, end: 35_000 });
  });
  it("joins a stretch across a cut and drops one inside it", () => {
    expect(mapSpan(kept, 28_000, 42_000)).toEqual({ start: 23_000, end: 27_000 });
    expect(mapSpan(kept, 31_000, 39_000)).toBeUndefined();
    expect(mapSpan(kept, 0, 4_000)).toBeUndefined();
  });
  it("leaves times alone when nothing is cut", () => {
    expect(mapSpan(undefined, 1, 2)).toEqual({ start: 1, end: 2 });
  });
});

describe("chapters", () => {
  const site = [
    { start: 0, title: "Intro" },
    { start: 20_000, title: "Main" },
    { start: 50_000, end: 58_000, title: "Outro" },
  ];
  it("fills each end from the next start, the last from the media's end", () => {
    expect(
      filledChapters(
        [
          { start: 0, title: "A" },
          { start: 10, title: "B" },
        ],
        30,
      ),
    ).toEqual([
      { start: 0, end: 10, title: "A" },
      { start: 10, end: 30, title: "B" },
    ]);
  });

  it("shifts and trims chapters through a SponsorBlock cut", () => {
    const filled = filledChapters(site, 60_000);
    const kept = keptOf({ segments: [seg(15_000, 25_000), seg(50_000, 60_000)] }, 60_000);
    expect(shiftChapters(filled, kept)).toEqual([
      { start: 0, end: 15_000, title: "Intro" },
      { start: 15_000, end: 40_000, title: "Main" },
    ]);
  });

  it("marks segments as chapters of their own, splitting the site's", () => {
    const filled = filledChapters(site, 60_000);
    expect(
      markSegments(filled, [seg(10_000, 25_000), seg(52_000, 53_000, "selfpromo")], 60_000),
    ).toEqual([
      { start: 0, end: 10_000, title: "Intro" },
      { start: 10_000, end: 25_000, title: "Sponsor" },
      { start: 25_000, end: 50_000, title: "Main" },
      { start: 50_000, end: 52_000, title: "Outro" },
      { start: 52_000, end: 53_000, title: "Unpaid/Self Promotion" },
      { start: 53_000, end: 58_000, title: "Outro" },
    ]);
  });

  it("marks segments on media without chapters, the rest untitled", () => {
    expect(markSegments([], [seg(10_000, 20_000, "intro")], 30_000)).toEqual([
      { start: 0, end: 10_000, title: "" },
      { start: 10_000, end: 20_000, title: "Intermission/Intro Animation" },
      { start: 20_000, end: 30_000, title: "" },
    ]);
  });
});

describe("snapping a copied cut to keyframes", () => {
  const keys = [0, 2_000, 4_000, 6_000, 8_000, 10_000];
  it("starts each stretch at the next keyframe and ends it at the last one, never showing a segment", () => {
    expect(
      snapKept(
        [
          { from: 0, to: 5_000 },
          { from: 7_000, to: 12_000 },
        ],
        keys,
        12_000,
      ),
    ).toEqual([{ from: 0, to: 4_000 }, { from: 8_000 }]);
  });
  it("drops a stretch no keyframe pair holds, and leaves stretches alone with no keyframes", () => {
    expect(snapKept([{ from: 4_500, to: 5_500 }], keys)).toEqual([]);
    expect(snapKept([{ from: 4_500, to: 5_500 }], [])).toEqual([{ from: 4_500, to: 5_500 }]);
  });
});

describe("splitting into chapters", () => {
  const ch = (start: number, end: number, title: string) => ({ start, end, title });
  const three = [
    ch(5_000, 60_000, "One"),
    ch(60_000, 120_000, "Two"),
    ch(120_000, 180_000, "Three"),
  ];

  it("makes one file per chapter that together hold all of the media, the first from its start", () => {
    expect(chapterFiles(three, 180_000)).toEqual([
      { number: 1, title: "One", from: 0, to: 60_000 },
      { number: 2, title: "Two", from: 60_000, to: 120_000 },
      { number: 3, title: "Three", from: 120_000 },
    ]);
  });

  it("starts each copied file at the keyframe at or before its chapter, where the one before ends", () => {
    expect(chapterFiles(three, 180_000, [0, 58_000, 62_000, 119_000, 121_000])).toEqual([
      { number: 1, title: "One", from: 0, to: 58_000 },
      { number: 2, title: "Two", from: 58_000, to: 119_000 },
      { number: 3, title: "Three", from: 119_000 },
    ]);
  });

  it("joins a chapter whose start finds no keyframe past the one before, within 20 s, to the file before", () => {
    const files = chapterFiles(three, 180_000, [0, 45_000, 119_000]);
    expect(files.map((f) => [f.number, f.title, f.from])).toEqual([
      [1, "One", 0],
      [2, "Two", 45_000],
      [3, "Three", 119_000],
    ]);
    expect(chapterFiles(three, 180_000, [0, 119_000]).map((f) => f.title)).toEqual([
      "One",
      "Three",
    ]);
    // A keyframe more than 20 s before its start lies in another chapter.
    expect(chapterFiles(three, 180_000, [0, 30_000, 119_000]).map((f) => f.title)).toEqual([
      "One",
      "Three",
    ]);
  });

  it("makes none for fewer than two chapters, or chapters a cut left past the end", () => {
    expect(chapterFiles([ch(0, 60_000, "Only")], 60_000)).toEqual([]);
    expect(chapterFiles(three, 50_000)).toEqual([]);
    expect(chapterFiles(three, 180_000, [0])).toEqual([]);
  });
});
