import { expect, it } from "vitest";
import { filledIn, isolated, joined, lists, unmarked } from "../src/lib/direction.ts";

// U+2068 and U+2069, which isolate what they hold, drawn as ⟨ and ⟩.
// U+200F, which makes what it leads read right to left, as «.
const drawn = (text: string) =>
  text.replaceAll("\u2068", "⟨").replaceAll("\u2069", "⟩").replaceAll("\u200f", "«");

// Bug: in Arabic a Latin title or a size filled into a sentence changed places
// with what stood beside it, as "5 · Guitar Corner" for "Guitar Corner · 5".
it("an Arabic sentence keeps each value it is filled with whole, a number with its unit, a choice's and a plural's too, and a command as it is copied", () => {
  const message =
    "{kind, select, a {قائمة {title}} other {{n, plural, one {# {word}} other {#}}}} {height}p {command}";
  expect(drawn(isolated(message, "ar"))).toBe(
    "{kind, select, a {قائمة ⟨{title}⟩} other {{n, plural, one {# ⟨{word}⟩} other {#}}}} ⟨{height}p⟩ {command}",
  );
  expect(drawn(joined("ar", ["22.05 kHz", undefined, "8 MB"]))).toBe("⟨22.05 kHz⟩ · ⟨8 MB⟩");
  expect(drawn(isolated("{value}%", "ar"))).toBe("⟨{value}%⟩");
  // Arabic that starts with a Latin word reads from the right all the same.
  expect(drawn(joined("ar", ["1080p للتلفزيون", "AAC"]))).toBe("⟨«1080p للتلفزيون⟩ · ⟨AAC⟩");
  expect(drawn(filledIn({ name: "1080p للتلفزيون", by: "City Walks" }, "ar").name)).toBe(
    "«1080p للتلفزيون",
  );
  // So does a list of isolated parts, filled into a sentence.
  expect(drawn(filledIn({ marks: joined("ar", ["HDR", "صوت"]) }, "ar").marks)).toBe(
    "«⟨HDR⟩ · ⟨صوت⟩",
  );
  expect(filledIn({ by: "City Walks" }, "ar")).toEqual({ by: "City Walks" });
  expect(unmarked(joined("ar", ["1080p للتلفزيون", "AAC"]))).toBe("1080p للتلفزيون · AAC");
  expect(joined("en", ["22.05 kHz", undefined, "8 MB"])).toBe("22.05 kHz · 8 MB");
});

// Bug: a list of titles had no commas in Russian, Turkish, Korean, Japanese and
// Chinese, so where one ended and the next began couldn't be told.
it.each([
  ["en", "A, B, C"],
  ["de", "A, B und C"],
  ["ru", "A, B, C"],
  ["ja", "A、B、C"],
  ["zh-Hans", "A、B、C"],
])("a list of names in %s reads %s, something between each two", (lang, shown) => {
  expect(lists(lang, { type: "unit" }).format(["A", "B", "C"])).toBe(shown);
});
