import { describe, expect, it } from "@effect/vitest";
import { chapterFiles, through } from "../src/media-cuts.ts";

describe("a copy of a file that was cut", () => {
  it("holds the item's stretches that both cuts left, told in the item's own time", () => {
    // SponsorBlock cut 10 s to 20 s; the copy is that file from 5 s to 25 s.
    const cut = [{ from: 0, to: 10_000 }, { from: 20_000 }];
    expect(through(cut, [{ from: 5_000, to: 25_000 }])).toEqual([
      { from: 5_000, to: 10_000 },
      { from: 20_000, to: 35_000 },
    ]);
    expect(through(cut, undefined)).toEqual(cut);
    expect(through(undefined, [{ from: 5_000 }])).toEqual([{ from: 5_000 }]);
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

  it("makes none for fewer than two chapters, or chapters a cut left past the end", () => {
    expect(chapterFiles([ch(0, 60_000, "Only")], 60_000)).toEqual([]);
    expect(chapterFiles(three, 50_000)).toEqual([]);
    expect(chapterFiles(three, 180_000, [0])).toEqual([]);
  });
});
