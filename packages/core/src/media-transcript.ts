// A transcript's text forms, pure: how a caption track becomes its lines
// (`linesOf`), how lines become passages, the paragraphs a person reads
// and `find` pages, and the file beside the media (`transcriptFile`).
// Every reader of a transcript (the details view, the CLI, `find` on
// passages, the file) reads passages through `passagesOf`, so they all
// break a transcript in the same places.

import type { Kept } from "@arroxy/engine/processor";
import { type Served, cutCues, dedupeRolling, readSubtitles } from "./media-subtitles.ts";

// One line of a transcript: a cleaned caption cue, with when it was said
// in milliseconds.
export interface Line {
  readonly at: number;
  readonly end: number;
  readonly text: string;
}

// What a caption track made: a transcript's lines and what made them, as
// Library keeps them (transcripts.ts, `Outcome`).
export interface Transcribed {
  readonly source: "uploaded" | "automatic";
  readonly language?: string | undefined;
  readonly inSpokenLanguage: boolean;
  readonly madeBy: { readonly [k: string]: unknown };
  readonly lines: ReadonlyArray<Line>;
}

// A passage: lines `first` to `last`, both included, from the first's
// start to the last's end.
export interface Passage {
  readonly at: number;
  readonly end: number;
  readonly first: number;
  readonly last: number;
}

// A pause longer than this starts a new passage.
export const PAUSE_MS = 2500;
// A passage this long ends at its first line that ends a sentence.
export const SENTENCE_AFTER = 420;
// No passage grows past this many characters, unless one line does.
export const LONGEST = 1200;

const sentenceEnd = /[.!?…。！？]["'”’)\]]*$/;

// The passages of `lines`, in time order: a new one starts after a pause
// over 2.5 s, after the first line ending a sentence once the passage
// holds 420 characters, before a line that would take it past 1,200
// characters, and at each chapter's start (`chapters`, in milliseconds).
// A line is never split.  Why: a paragraph is the size a person reads and
// an agent pages, broken where the speaker breaks.
export const passagesOf = (
  lines: ReadonlyArray<Line>,
  chapters: ReadonlyArray<number> = [],
): ReadonlyArray<Passage> => {
  const out: Array<Passage> = [];
  let first = 0;
  let size = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (i > first) {
      const prev = lines[i - 1]!;
      const start = lines[first]!.at;
      const breaks =
        line.at - prev.end > PAUSE_MS ||
        (size >= SENTENCE_AFTER && sentenceEnd.test(prev.text.trimEnd())) ||
        size + 1 + line.text.length > LONGEST ||
        chapters.some((c) => c > start && c <= line.at);
      if (breaks) {
        out.push({ at: start, end: prev.end, first, last: i - 1 });
        first = i;
        size = 0;
      }
    }
    size += (i > first ? 1 : 0) + line.text.length;
  }
  if (first < lines.length)
    out.push({ at: lines[first]!.at, end: lines.at(-1)!.end, first, last: lines.length - 1 });
  return out;
};

// A time as a transcript writes it: `12:34`, or `1:02:03` from an hour.
export const clock = (ms: number): string => {
  const s = Math.floor(ms / 1000);
  const two = (n: number) => String(n).padStart(2, "0");
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h > 0 ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
};

// The most cues of a caption track `linesOf` reads: a larger one is
// refused, so a hostile file can't exhaust the daemon (its bytes are
// bounded where it is read, `media-outputs.ts`).
export const MAX_CUES = 200_000;

// Whether a cue is only sound labels: `[Music]`, `(applause)`, `♪`.  One label
// at a time: one pattern over them all tries every way to split a line of notes,
// and runs out of stack on a long one, as the `u` flag also does.
const label = /\s+|\[[^\]]*\]|\([^)]*\)|[♪♫]+/y;
const onlyLabels = (said: string): boolean => {
  label.lastIndex = 0;
  while (label.lastIndex < said.length) if (!label.test(said)) return false;
  return true;
};

// A caption track's lines, as a transcript keeps them: the cues read as
// subtitle files read them, an automatic track's rolling repeats undone,
// cut as the media was (`kept`), markup and line breaks gone, and a cue
// that is only sound labels dropped; a label inside a line, and every
// digit, kept.  `too_large` past `MAX_CUES`; undefined for a track
// with no text, such as a bitmap one.
export const linesOf = (
  served: Served,
  text: string,
  options: { readonly automatic: boolean; readonly kept?: ReadonlyArray<Kept> | undefined },
): ReadonlyArray<Line> | "too_large" | undefined => {
  const parsed = readSubtitles(served, text);
  if (parsed === undefined) return undefined;
  if (parsed.cues.length > MAX_CUES) return "too_large";
  const cues = cutCues(options.automatic ? dedupeRolling(parsed.cues) : parsed.cues, options.kept);
  return cues.flatMap((c) => {
    const said = c.text
      .replace(/<\/?[ibu]>/g, "")
      .replace(/\s+/g, " ")
      .trim();
    return said === "" || onlyLabels(said) ? [] : [{ at: c.start, end: c.end, text: said }];
  });
};

// The file beside the media, `<stem>.transcript.txt`: the item's title, its
// link and where the transcript came from, a blank line, then each passage
// led by when it starts, `[12:34]`, a blank line between.  Plain text reads
// as prose to a person and costs an agent a quarter of WebVTT's tokens.
export const transcriptFile = (
  head: { readonly title: string; readonly link: string; readonly source: string },
  lines: ReadonlyArray<Line>,
  chapters?: ReadonlyArray<number>,
): string =>
  [
    head.title,
    head.link,
    head.source,
    "",
    ...passagesOf(lines, chapters).map(
      (p) =>
        `[${clock(p.at)}] ${lines
          .slice(p.first, p.last + 1)
          .map((l) => l.text)
          .join(" ")}\n`,
    ),
  ].join("\n");
