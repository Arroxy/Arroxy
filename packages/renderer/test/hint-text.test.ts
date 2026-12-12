// A hint's text (DESIGN.md: a hint is a few lines), for paths and links
// longer than a hint can show.
import { expect, it } from "vitest";
import { boundedHint } from "../src/lib/hint-text.ts";

it("a hint that fits shows whole, and one cut in the middle never splits a character as people see it", () => {
  const short = "/Users/me/Downloads/Videos";
  expect(boundedHint(short)).toBe(short);
  // A folder named in a family emoji: one character, five code points.
  const family = "👨‍👩‍👧";
  const shown = boundedHint(family.repeat(1000));
  const seen = Array.from(
    new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(shown),
  );
  expect(new Set(seen.map((g) => g.segment))).toEqual(new Set([family, "…"]));
});
