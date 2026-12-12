import { describe, expect, it } from "@effect/vitest";
import {
  convertSubtitles,
  dedupeRolling,
  fixOverlaps,
  readSubtitles,
  servedOf,
} from "../src/media-subtitles.ts";

// YouTube's automatic captions as WebVTT, as yt-dlp saves them: each line
// rolls up into the next cue, a 10 ms cue repeats the finished lines, and
// words carry timestamps.  A line of one space stands for an empty line:
// above the first line of a run, and below a repeat.
const rolling = `WEBVTT
Kind: captions
Language: en

00:00:00.000 --> 00:00:02.000 align:start position:0%
 
hello<00:00:00.500><c> there</c>

00:00:02.000 --> 00:00:02.010 align:start position:0%
hello there
 

00:00:02.010 --> 00:00:04.000 align:start position:0%
hello there
how<00:00:02.500><c> are</c><00:00:03.000><c> you</c>

00:00:04.000 --> 00:00:04.010 align:start position:0%
hello there
how are you
 

00:00:04.010 --> 00:00:06.000 align:start position:0%
how are you
fine thanks
`;

const srt = `1
00:00:01,000 --> 00:00:03,500
<i>Hello</i> & welcome

2
00:00:04,000 --> 00:00:06,000
Second line
two
`;

const ass = `[Script Info]
ScriptType: v4.00+

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Sign,Arial,30,&H0000FFFF,&H000000FF,&H00000000,&H00000000,1,0,0,0,100,100,0,0,1,2,2,8,10,10,10,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.00,0:00:02.50,Sign,,0,0,0,,{\\an8\\i1}Top, sign{\\i0}\\Nline two
Comment: 0,0:00:03.00,0:00:04.00,Sign,,0,0,0,,a note
Dialogue: 0,0:00:10.00,0:00:12.00,Sign,,0,0,0,,Later
`;

describe("reading served formats", () => {
  it("tells formats by content before extension", () => {
    expect(servedOf("subtitle.en.srt", rolling)).toBe("vtt");
    expect(servedOf("a.vtt", srt)).toBe("srt");
    expect(servedOf("a.ass", ass)).toBe("ass");
    expect(servedOf("a.json3", '{"events":[]}')).toBe("json3");
    expect(servedOf("a.sup")).toBe("bitmap");
  });

  it("reads a cue whose text starts with a line of one space, and one that runs into the next timing", () => {
    expect(readSubtitles("vtt", rolling)?.cues.slice(0, 2)).toEqual([
      { start: 0, end: 2000, text: "hello there" },
      { start: 2000, end: 2010, text: "hello there" },
    ]);
    const packed =
      "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\none\n00:00:03.000 --> 00:00:04.000\ntwo\n";
    expect(readSubtitles("vtt", packed)?.cues).toEqual([
      { start: 1000, end: 2000, text: "one" },
      { start: 3000, end: 4000, text: "two" },
    ]);
  });

  it("reads SRT, keeping italics and decoding nothing it shouldn't", () => {
    expect(readSubtitles("srt", srt)?.cues).toEqual([
      { start: 1000, end: 3500, text: "<i>Hello</i> & welcome" },
      { start: 4000, end: 6000, text: "Second line\ntwo" },
    ]);
  });

  it("reads ASS events as text, overrides down to italics, comments skipped", () => {
    expect(readSubtitles("ass", ass)?.cues).toEqual([
      { start: 1000, end: 2500, text: "<i>Top, sign</i>\nline two" },
      { start: 10_000, end: 12_000, text: "Later" },
    ]);
  });

  it("reads YouTube's json3, skipping its line-append events", () => {
    const json3 = JSON.stringify({
      events: [
        { tStartMs: 0, dDurationMs: 5000, id: 1 },
        { tStartMs: 100, dDurationMs: 2000, segs: [{ utf8: "hi" }, { utf8: " you" }] },
        { tStartMs: 2100, dDurationMs: 10, aAppend: 1, segs: [{ utf8: "\n" }] },
        { tStartMs: 2100, dDurationMs: 1000, segs: [{ utf8: "next" }] },
      ],
    });
    expect(readSubtitles("json3", json3)?.cues).toEqual([
      { start: 100, end: 2100, text: "hi you" },
      { start: 2100, end: 3100, text: "next" },
    ]);
  });

  it("reads srv3 and TTML, entities decoded and breaks kept", () => {
    const srv3 = `<?xml version="1.0"?><timedtext format="3"><body><p t="1000" d="1500">fish &amp; <s>chips</s></p></body></timedtext>`;
    expect(readSubtitles("srv3", srv3)?.cues).toEqual([
      { start: 1000, end: 2500, text: "fish & chips" },
    ]);
    const ttml = `<?xml version="1.0"?><tt xmlns="http://www.w3.org/ns/ttml"><body><div>
<p begin="00:00:01.000" end="00:00:02.000">one<br/>two</p>
<p begin="3s" dur="500ms">three</p></div></body></tt>`;
    expect(readSubtitles("ttml", ttml)?.cues).toEqual([
      { start: 1000, end: 2000, text: "one\ntwo" },
      { start: 3000, end: 3500, text: "three" },
    ]);
  });
});

describe("automatic captions", () => {
  it("keeps each rolling line once, in the cue where it first appears", () => {
    const cues = readSubtitles("vtt", rolling)!.cues;
    expect(dedupeRolling(cues)).toEqual([
      { start: 0, end: 2010, text: "hello there" },
      { start: 2010, end: 4010, text: "how are you" },
      { start: 4010, end: 6000, text: "fine thanks" },
    ]);
  });

  it("ends each cue no later than the next starts", () => {
    expect(
      fixOverlaps([
        { start: 2000, end: 4000, text: "b" },
        { start: 0, end: 3000, text: "a" },
      ]),
    ).toEqual([
      { start: 0, end: 2000, text: "a" },
      { start: 2000, end: 4000, text: "b" },
    ]);
  });
});

describe("converting", () => {
  it("writes SRT as WebVTT, escaping what WebVTT reads as markup", () => {
    expect(convertSubtitles("srt", srt, "vtt", { automatic: false })?.text).toBe(
      "WEBVTT\n\n00:00:01.000 --> 00:00:03.500\n<i>Hello</i> &amp; welcome\n\n00:00:04.000 --> 00:00:06.000\nSecond line\ntwo\n",
    );
  });

  it("writes de-duplicated automatic captions as SRT", () => {
    expect(convertSubtitles("vtt", rolling, "srt", { automatic: true })?.text).toBe(
      "1\n00:00:00,000 --> 00:00:02,010\nhello there\n\n2\n00:00:02,010 --> 00:00:04,010\nhow are you\n\n3\n00:00:04,010 --> 00:00:06,000\nfine thanks\n",
    );
  });

  it("writes text as ASS with a default style", () => {
    const out = convertSubtitles("srt", srt, "ass", { automatic: false })!;
    expect(out.stylesDropped).toBe(false);
    expect(out.text).toContain("Style: Default,");
    expect(out.text).toContain(
      "Dialogue: 0,0:00:01.00,0:00:03.50,Default,,0,0,0,,{\\i1}Hello{\\i0} & welcome",
    );
    expect(out.text).toContain(
      "Dialogue: 0,0:00:04.00,0:00:06.00,Default,,0,0,0,,Second line\\Ntwo",
    );
  });

  it("keeps an ASS track's own styles as ASS, and says when SRT drops them", () => {
    const same = convertSubtitles("ass", ass, "ass", { automatic: false })!;
    expect(same.stylesDropped).toBe(false);
    expect(same.text).toContain("Style: Sign,Arial,30");
    expect(same.text).toContain(
      "Dialogue: 0,0:00:01.00,0:00:02.50,Sign,,0,0,0,,{\\an8\\i1}Top, sign{\\i0}\\Nline two",
    );
    expect(same.text).toContain("Comment: 0,0:00:03.00,0:00:04.00,Sign,,0,0,0,,a note");
    const plain = convertSubtitles("ass", ass, "srt", { automatic: false })!;
    expect(plain.stylesDropped).toBe(true);
    expect(plain.text).toContain("<i>Top, sign</i>\nline two");
  });

  it("cuts cues as the media is cut, shifting ASS events too", () => {
    const kept = [{ from: 3_000, to: 10_500 }];
    expect(convertSubtitles("srt", srt, "srt", { automatic: false, kept })?.text).toBe(
      "1\n00:00:00,000 --> 00:00:00,500\n<i>Hello</i> & welcome\n\n2\n00:00:01,000 --> 00:00:03,000\nSecond line\ntwo\n",
    );
    const cutAss = convertSubtitles("ass", ass, "ass", { automatic: false, kept })!.text;
    expect(cutAss).toContain("Comment: 0,0:00:00.00,0:00:01.00,Sign");
    expect(cutAss).toContain("Dialogue: 0,0:00:07.00,0:00:07.50,Sign,,0,0,0,,Later");
    expect(cutAss).not.toContain("Top, sign");
  });

  it("gives up on a bitmap track", () => {
    expect(convertSubtitles("bitmap", "", "srt", { automatic: false })).toBeUndefined();
  });
});
