import { expect, it } from "vitest";
import { ageIn } from "../src/ages.ts";
import { countIn } from "../src/counts.ts";

// Captured from YouTube's channel pages (InnerTube, anonymous, 2026-12-25), asked in
// each language: the subscribers, videos and views it wrote, beside what it wrote for
// the same channel or video in English.
it.each([
  ["en", "15.2M subscribers", 15_200_000],
  ["en", "306K views", 306_000],
  ["uk", "15,2 млн підписників", 15_200_000],
  ["uk", "306 тис. переглядів", 306_000],
  ["uk", "Дивляться: 86", 86],
  ["de", "15,2 Mio. Abonnenten", 15_200_000],
  ["de", "6221 Videos", 6_221],
  ["ja", "チャンネル登録者数 1520万人", 15_200_000],
  ["ja", "6221 本の動画", 6_221],
  ["ar", "15.2 مليون مشترك", 15_200_000],
  ["ar", "6.2 ألف من الفيديوهات", 6_200],
  ["fa", "15.2 میلیون مشترک", 15_200_000],
  ["hi", "1.52 क॰ सदस्य", 15_200_000],
  ["hi", "6.2 हज़ार वीडियो", 6_200],
  ["en-IN", "7.2 crore views", 72_000_000],
  ["bn", "7.2 কোটি ভিউ", 72_000_000],
  ["bn", "9.7 লাটি ভিউ", 970_000],
  ["ta", "7.2 கோடி பார்வைகள்", 72_000_000],
  ["te", "7.2 కోట్లు వీక్షణలు", 72_000_000],
  ["kn", "7.2 ಕೋಟಿ ವೀಕ್ಷಣೆಗಳು", 72_000_000],
  ["ml", "7.2 കോടി കാഴ്ച", 72_000_000],
  ["or", "15.2ନିଜଣ ସଦସ୍ୟ", 15_200_000],
  ["as", "72 নিযুতটা ভিউ", 72_000_000],
  ["es", "307 K visualizaciones", 307_000],
  ["th", "ผู้ติดตาม 532 ล้าน คน", 532_000_000],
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
  ["de", "vor 9 Monaten gestreamt", 270 * DAY],
  ["ja", "9 か月前 に配信済み", 270 * DAY],
  ["ar", "قبل شهر واحد", 30 * DAY],
  ["ar", "قبل شهرين", 60 * DAY],
  ["iw", "לפני חודשיים (2)", 60 * DAY],
  ["sw", "Ilitiririshwa miezi 9 iliyopita", 270 * DAY],
  ["si", "දින 4කට පෙර", 4 * DAY],
  ["zh-TW", "直播時間：9 個月前", 270 * DAY],
])("in %s, reads how long ago “%s” is", (language, said, seconds) => {
  expect(ageIn(language, said)).toBe(seconds);
});
