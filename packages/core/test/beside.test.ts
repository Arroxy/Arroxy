import { expect, it } from "vitest";
import { pairSubtitles } from "../src/beside.ts";

it("a folder's subtitle files go to the video their name starts with, the longest that fits, with the language and marks the name says, and one named for a language alone to the only video", () => {
  const videos = ["Talk.mp4", "Talk 2.mkv", "Café ouvert.webm"];
  const pairs = pairSubtitles(videos, [
    "Talk.en.srt",
    "Talk.pt_BR.forced.vtt",
    "Talk 2.srt",
    "Talk 2 [uk].srt",
    // From a drive that keeps names decomposed.
    "Cafe\u0301 ouvert.FR.sdh.ass",
    "Talkative.en.srt",
    "en.srt",
  ]);
  expect(Object.fromEntries(pairs)).toEqual({
    "Talk.mp4": [
      { file: "Talk.en.srt", language: "en" },
      { file: "Talk.pt_BR.forced.vtt", language: "pt-BR", forced: true },
    ],
    "Talk 2.mkv": [{ file: "Talk 2.srt" }, { file: "Talk 2 [uk].srt", language: "uk" }],
    "Café ouvert.webm": [{ file: "Cafe\u0301 ouvert.FR.sdh.ass", language: "fr" }],
  });
  const only = pairSubtitles(["Film.mkv"], ["Subs/2_English.srt", "Subs/de.srt", "Subs/notes.srt"]);
  expect(only.get("Film.mkv")).toEqual([
    { file: "Subs/2_English.srt", language: "en" },
    { file: "Subs/de.srt", language: "de" },
  ]);
});
