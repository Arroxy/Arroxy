import { describe, expect, it } from "@effect/vitest";
import {
  convertSubtitles,
  dedupeRolling,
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

  it("leaves out what isn't in json3's form, and shows a character code that doesn't exist as written", () => {
    const events = [
      null,
      5,
      { tStartMs: 1, segs: 2 },
      { tStartMs: 1000, dDurationMs: "x", segs: [null, { utf8: "a" }] },
    ];
    expect(readSubtitles("json3", JSON.stringify({ events }))?.cues).toEqual([
      { start: 1000, end: 1000, text: "a" },
    ]);
    expect(readSubtitles("json3", '{"events":5}')?.cues).toEqual([]);
    const cue = "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n&#99999999;\n";
    expect(readSubtitles("vtt", cue)?.cues).toMatchObject([{ text: "&#99999999;" }]);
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

// Made by hand.  Each took minutes while the reader's time grew with the square
// of the file's length, and the core does nothing else meanwhile.
describe("a caption file made to be slow", () => {
  const long = 600_000;
  const cue = (body: string) => `WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n${body}\n`;
  const many = Array.from({ length: long / 4 }, (_, i) => `line ${i}`).join("\n");
  it.each([
    ["tags never closed", "vtt", cue("<a".repeat(long))],
    ["one tag never closed", "vtt", cue(`<${"a".repeat(long)}`)],
    ["spaces inside a line", "vtt", cue(`a${" ".repeat(long)}b`)],
    ["two cues of thousands of lines", "vtt", `${cue(many)}\n${cue(`${many} more`)}`],
    [
      "override blocks never closed",
      "ass",
      `[Events]\nDialogue: 0,0:00:01.00,0:00:02.00,D,,0,0,0,,${"{".repeat(long)}`,
    ],
    [
      "a style line of thousands of fields",
      "ass",
      `[Events]\nFormat: ${"a,".repeat(long / 2)}\n${"Dialogue:\n".repeat(long / 2)}`,
    ],
    ["paragraphs never closed", "srv3", `<timedtext>${"<p ".repeat(long)}`],
    [
      "spans never closed",
      "ttml",
      `<tt><p begin="1s" end="2s">${"<span".repeat(long / 4)}</p></tt>`,
    ],
    ["heads never closed", "ttml", "<tt ".repeat(long)],
  ] as const)("reads %s at once", (_, served, text) => {
    expect(convertSubtitles(served, text, "lrc", { automatic: true })).toBeDefined();
  });
  it("tells what a file is at once, however many empty lines follow its first number", () => {
    expect(servedOf("a.srt", `1${"\n".repeat(long)}x`)).toBe("srt");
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
});

describe("converting", () => {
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

  // Each rule from the players' own code: many show only the last of two
  // lines at one time, some drop a time with hours or a third decimal, and
  // some take square brackets for a tag.
  it("writes LRC as music players read it: a line at each start, an empty one where the words pause or end, lines at one time as one, minutes past the hour, no markup or square brackets", () => {
    const text = [
      ["00:00:01,000", "00:00:03,500", "<i>Hello</i> & welcome"],
      ["00:00:04,000", "00:00:06,000", "Second line\ntwo"],
      ["00:00:20,000", "00:00:30,000", "[Music]"],
      ["00:00:20,004", "00:00:22,000", "la la"],
      ["00:00:25,000", "00:00:26,000", "Over it"],
      ["00:40:00,000", "00:40:00,000", "At once"],
      ["00:59:59,996", "01:02:03,450", "Late"],
    ]
      .map(([from, to, words], i) => `${i + 1}\n${from} --> ${to}\n${words}\n`)
      .join("\n");
    expect(convertSubtitles("srt", text, "lrc", { automatic: false })?.text).toBe(
      [
        "[00:01.00]Hello & welcome",
        "[00:04.00]Second line two",
        "[00:06.00]",
        "[00:20.00](Music) la la",
        "[00:25.00]Over it",
        "[00:30.00]",
        "[40:00.00]At once",
        "[60:00.00]Late",
        "[62:03.45]",
        "",
      ].join("\n"),
    );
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

  // YouTube served a trailer's English track as one cue of a space
  // (2026-12-16); a cut can leave a track nothing too, an ASS track only a
  // Comment.
  it("says a track has no words when its one cue is a space or the cut leaves it no line to show", () => {
    const words = (
      served: "srt" | "ass",
      text: string,
      kept?: ReadonlyArray<{ from: number; to?: number }>,
    ) => convertSubtitles(served, text, served, { automatic: false, kept })?.words;
    expect(words("srt", "1\n00:00:01,000 --> 00:00:03,000\n \n\n")).toBe(false);
    expect(words("srt", srt)).toBe(true);
    expect(words("srt", srt, [{ from: 7_000 }])).toBe(false);
    expect(words("ass", ass)).toBe(true);
    expect(words("ass", ass, [{ from: 2_800, to: 4_500 }])).toBe(false);
    expect(words("ass", ass, [{ from: 9_000 }])).toBe(true);
  });

  // Bug: a cue of markup alone, or an ASS event of override tags alone,
  // counted as words, so a track that shows nothing wasn't left out.
  it("says a track whose cues hold markup or zero-width characters alone has no words, an ASS track's events of override tags alone too", () => {
    const head = ass.slice(0, ass.indexOf("[Events]"));
    const events = (...texts: ReadonlyArray<string>) =>
      `${head}[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n${texts
        .map((t, i) => `Dialogue: 0,0:00:0${i + 1}.00,0:00:0${i + 2}.00,Sign,,0,0,0,,${t}`)
        .join("\n")}\n`;
    const words = (served: "srt" | "ass", text: string, to: "srt" | "ass" = served) =>
      convertSubtitles(served, text, to, { automatic: false })?.words;
    expect(
      words(
        "srt",
        "1\n00:00:01,000 --> 00:00:03,000\n<i> </i>\n\n2\n00:00:04,000 --> 00:00:05,000\n<b></b>\n\n",
      ),
    ).toBe(false);
    expect(
      words(
        "srt",
        "1\n00:00:01,000 --> 00:00:03,000\n<i></i>\n\n2\n00:00:04,000 --> 00:00:05,000\nHi\n\n",
      ),
    ).toBe(true);
    expect(words("srt", "1\n00:00:01,000 --> 00:00:03,000\n<i>\u200B</i>\n\n")).toBe(false);
    expect(words("ass", events("{\\an8}", "{\\i1}{\\i0}"))).toBe(false);
    expect(words("ass", events("{\\an8}", "{\\an8}Sign"))).toBe(true);
    expect(words("ass", events("{\\an8}"), "srt")).toBe(false);
  });
});
