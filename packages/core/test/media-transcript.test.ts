import * as fs from "node:fs";
import { describe, expect, it } from "vitest";
import { type Line, linesOf, transcriptFile } from "../src/media-transcript.ts";

// Hand-written, modeled on YouTube's automatic captions as yt-dlp saves
// them in WebVTT: each line rolls up into the next cue, a 10 ms cue
// repeats the finished lines, and words carry timestamps.
const rolling = `WEBVTT
Kind: captions
Language: en

00:00:00.000 --> 00:00:02.000 align:start position:0%
 
[Music]

00:00:02.000 --> 00:00:04.000 align:start position:0%
 
in<00:00:02.500><c> 2024</c><00:00:03.000><c> we</c>

00:00:04.000 --> 00:00:04.010 align:start position:0%
in 2024 we
 

00:00:04.010 --> 00:00:06.000 align:start position:0%
in 2024 we
moved [laughs] house

00:00:06.000 --> 00:00:06.010 align:start position:0%
moved [laughs] house
 

00:00:06.010 --> 00:00:08.000 align:start position:0%
moved [laughs] house
\u266a\u266a
`;

// Hand-written, modeled on an uploader's SRT: numbered cues, markup and
// lines broken inside a cue.
const uploaded = `1
00:00:01,000 --> 00:00:03,000
<i>Hello</i> &amp; welcome

2
00:00:03,000 --> 00:00:05,000
2

3
00:00:05,000 --> 00:00:07,000
to the second
part
`;

describe("caption tracks as lines", () => {
  it("say each line of rolling automatic captions once, drop cues that are only sound labels, and keep a label inside a line and every digit", () => {
    // Of a person's own file, nobody says they are automatic.
    for (const options of [{ automatic: true }, {}])
      expect(linesOf("vtt", rolling, options)).toEqual([
        { at: 2000, end: 4010, text: "in 2024 we" },
        { at: 4010, end: 6010, text: "moved [laughs] house" },
      ]);
  });

  // Hand-written, modeled on what FFmpeg 8.1.3 makes of YouTube's automatic
  // captions in SRT: the line of a space above a run's first words comes empty.
  // Bug: it ended the cue, so those words were lost and the next came doubled.
  it("read an SRT cue whose words come after an empty line, and take no cue's number for words where one has none", () => {
    const run = `1
00:00:00,000 --> 00:00:02,000

hello there

2
00:00:02,000 --> 00:00:02,010
hello there
 

3
00:00:02,010 --> 00:00:04,000
hello there
how are you

4
00:00:05,000 --> 00:00:06,000


5
00:00:07,000 --> 00:00:08,000

5

6
00:00:08,000 --> 00:00:09,000
fine thanks
`;
    expect(linesOf("srt", run, { automatic: true })).toEqual([
      { at: 0, end: 2010, text: "hello there" },
      { at: 2010, end: 4000, text: "how are you" },
      { at: 7000, end: 8000, text: "5" },
      { at: 8000, end: 9000, text: "fine thanks" },
    ]);
  });

  // Each note more doubled the ways this line was read in, so these took minutes, 40 an hour.
  it("read a line of many notes and one word at once", () => {
    const said = `${"♪".repeat(38)}la`;
    const sung = `WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n${said}\n`;
    expect(linesOf("vtt", sung, { automatic: false })).toMatchObject([{ text: said }]);
  });

  it("strip markup and line breaks from an uploader's cues, keeping a cue that is only a number", () => {
    expect(linesOf("srt", uploaded, { automatic: false })).toEqual([
      { at: 1000, end: 3000, text: "Hello & welcome" },
      { at: 3000, end: 5000, text: "2" },
      { at: 5000, end: 7000, text: "to the second part" },
    ]);
  });
});

// Captured from YouTube with yt-dlp; each file's header says how.
const captured = (name: string) =>
  (
    JSON.parse(fs.readFileSync(new URL(`captured/${name}.json`, import.meta.url), "utf8")) as {
      readonly text: string;
    }
  ).text;

describe("captured caption tracks as lines", () => {
  it("read YouTube's speech recognition in json3 once per line, as said", () => {
    const lines = linesOf("json3", captured("youtube-captions-orig"), { automatic: true });
    if (lines === "too_large" || lines === undefined) throw new Error("not read");
    expect(lines.slice(0, 7).map((l) => [l.at, l.text])).toEqual([
      [19_560, "Hear that?"],
      [21_960, "That's nothing."],
      [24_840, "Which is what I, as a speaker at today's"],
      [27_320, "conference,"],
      [28_520, "have for you all."],
      [30_400, "I have nothing."],
      [32_480, "Nada."],
    ]);
    expect(new Set(lines.map((l) => l.text)).size).toBe(lines.length);
  });

  it("read an uploader's WebVTT, dropping its 9 cues that are only a sound label", () => {
    const lines = linesOf("vtt", captured("youtube-captions-uploaded"), { automatic: false });
    if (lines === "too_large" || lines === undefined) throw new Error("not read");
    expect(lines).toHaveLength(128 - 9);
    expect(lines.slice(0, 4).map((l) => [l.at, l.text])).toEqual([
      [0, "Translator: Gustavo Rocha Reviewer: Ariana Bleau Lugo"],
      [19_514, "Hear that?"],
      [21_762, "That's nothing."],
      [24_736, "Which is what I, as a speaker at today's conference,"],
    ]);
    expect(lines.some((l) => /^\(\w+\)$/.test(l.text))).toBe(false);
  });
});

describe("the transcript file", () => {
  it("heads its passages with the title, link and source, each passage led by its time, and leaves out lines with no words, as a translation has", () => {
    const lines: ReadonlyArray<Line> = [
      { at: 0, end: 1000, text: "Hello" },
      { at: 400, end: 900, text: "" },
      { at: 1000, end: 2000, text: "there." },
      { at: 60_000, end: 61_000, text: "" },
      { at: 3_725_000, end: 3_726_000, text: "Later on." },
    ];
    expect(
      transcriptFile(
        {
          title: "A video",
          link: "https://fake.test/v",
          source: "From the uploader's captions, en",
        },
        lines,
      ),
    ).toBe(
      "A video\nhttps://fake.test/v\nFrom the uploader's captions, en\n\n[0:00] Hello there.\n\n[1:02:05] Later on.\n",
    );
  });
});
