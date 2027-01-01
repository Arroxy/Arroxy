// Lines joined into sentences for the translator, and parted again.

import { expect, it } from "vitest";
import { sentencesOf, shareOut } from "../src/sentences.ts";

it("a sentence broken over lines goes to the translator whole, an empty line by itself", () => {
  const s = sentencesOf(["When it rains", "we stay at home.", "", "Good."], "en");
  expect(s.map((x) => x.text)).toEqual(["When it rains we stay at home.", "", "Good."]);
  expect(s.map((x) => x.shares.length)).toEqual([2, 1, 1]);
});

it("a text without full stops goes line by line", () => {
  const lines = Array.from({ length: 12 }, (_, i) => `line ${i}`);
  expect(sentencesOf(lines, "en").map((s) => s.text)).toEqual(lines);
});

it.each([
  [
    "with an opening quote beside its word",
    "ja",
    "彼は「雨だ」と言った",
    [0.3, 0.7],
    ["彼は", "「雨だ」と言った"],
  ],
  [
    "near each line's share, sooner after a comma",
    "uk",
    "Коли йде дощ, ми залишаємося вдома",
    [0.5, 0.5],
    ["Коли йде дощ,", "ми залишаємося вдома"],
  ],
  [
    "never inside a word of a language without spaces",
    "ja",
    "雨が降ると家にいます",
    [0.5, 0.5],
    ["雨が降ると", "家にいます"],
  ],
  [
    "with a line empty where words are too few",
    "en",
    "Good evening",
    [0.3, 0.3, 0.4],
    ["Good", "evening", ""],
  ],
])(
  "a translation is parted into as many lines as it came from: %s",
  (_, to, text, shares, lines) => {
    expect(shareOut(text, shares, to)).toEqual(lines);
  },
);
