import { expect, it } from "vitest";
import { ageIn } from "../src/ages.ts";
import { countIn } from "../src/counts.ts";

// Captured from YouTube's channel pages (InnerTube, anonymous, 2026-12-25), asked in
// each language: the subscribers, videos and views it wrote, beside what it wrote for
// the same channel or video in English.
it.each([
  ["en", "15.2M subscribers", 15_200_000],
  ["uk", "15,2 млн підписників", 15_200_000],
  ["uk", "Дивляться: 86", 86],
  ["de", "15,2 Mio. Abonnenten", 15_200_000],
  ["ja", "チャンネル登録者数 1520万人", 15_200_000],
  ["ar", "6.2 ألف من الفيديوهات", 6_200],
  ["hi", "1.52 क॰ सदस्य", 15_200_000],
  ["en-IN", "7.2 crore views", 72_000_000],
  ["bn", "9.7 লাটি ভিউ", 970_000],
  ["es", "307 K visualizaciones", 307_000],
])("in %s, reads the count of “%s”", (language, said, count) => {
  expect(countIn(language, said)).toBe(count);
});

it("gives no count for words that hold none, or a part of a word it doesn't know", () => {
  expect(countIn("ar", "فيديو واحد")).toBeUndefined();
  expect(countIn("uk", "7,2 гіл переглядів")).toBeUndefined();
});

// Captured the same way on 2026-12-26: when a channel's videos came out.  Following
// sorts the videos of different channels by it.
const DAY = 86_400;
it.each([
  ["en", "Streamed 9 months ago", 270 * DAY],
  ["uk", "Трансляція відбулася 9 місяців тому", 270 * DAY],
  ["ja", "9 か月前 に配信済み", 270 * DAY],
  ["ar", "قبل شهرين", 60 * DAY],
  ["iw", "לפני חודשיים (2)", 60 * DAY],
  ["sw", "Ilitiririshwa miezi 9 iliyopita", 270 * DAY],
])("in %s, reads how long ago “%s” is", (language, said, seconds) => {
  expect(ageIn(language, said)).toBe(seconds);
});
