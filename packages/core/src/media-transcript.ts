// A transcript's text forms, pure: how a caption track becomes its lines
// (`linesOf`), how lines become passages, the paragraphs a person reads
// and `find` pages, and the file beside the media (`transcriptFile`).
// Every reader of a transcript (the details view, the CLI, `find` on
// passages, the file) reads passages through `passagesOf`, so they all
// break a transcript in the same places.

import type { Kept } from "@arroxy/engine/processor";
import { mapSpan } from "./media-cuts.ts";
import {
  dedupeRolling,
  rolls,
  readSubtitles,
  type Served,
  type SubtitleFormat,
  writeSubtitles,
} from "./media-subtitles.ts";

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
  readonly source: "uploaded" | "automatic" | "file";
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

// A caption track's lines, as a transcript keeps them, on the item's own
// clock whatever its file was cut to (`placedLines`): the cues read as
// subtitle files read them, an automatic track's rolling repeats undone,
// markup and line breaks gone, and a cue that is only sound labels dropped; a label inside a line, and every
// digit, kept.  Whether it is automatic is left out where nobody said, and told
// by its cues.  `too_large` past `MAX_CUES`; undefined for a track
// with no text, such as a bitmap one.
export const linesOf = (
  served: Served,
  text: string,
  options: { readonly automatic?: boolean },
): ReadonlyArray<Line> | "too_large" | undefined => {
  const parsed = readSubtitles(served, text);
  if (parsed === undefined) return undefined;
  if (parsed.cues.length > MAX_CUES) return "too_large";
  const cues = (options.automatic ?? rolls(parsed.cues)) ? dedupeRolling(parsed.cues) : parsed.cues;
  return cues.flatMap((c) => {
    const said = c.text
      .replace(/<\/?[ibu]>/g, "")
      .replace(/\s+/g, " ")
      .trim();
    return said === "" || onlyLabels(said) ? [] : [{ at: c.start, end: c.end, text: said }];
  });
};

// Lines on the clock of a file that holds only `kept` of the item (undefined
// for the whole): those said in what was cut are gone, and the rest move.
// Each keeps its place in `lines`, `line`.
// Why at reading: a file cut again later needs its text neither fetched nor
// made anew.
export const placedLines = (
  lines: ReadonlyArray<Line>,
  kept: ReadonlyArray<Kept> | undefined,
): ReadonlyArray<Line & { readonly line: number }> =>
  lines.flatMap((l, line) => {
    // A line of no length, as some tracks have, is still said.
    const span = kept === undefined ? undefined : mapSpan(kept, l.at, Math.max(l.end, l.at + 1));
    return kept === undefined
      ? [{ ...l, line }]
      : span === undefined
        ? []
        : [{ at: span.start, end: span.end, text: l.text, line }];
  });

// The transcript file's line saying where its text came from.  English: the
// core keeps no catalog of its own for the words of a file it writes.
export const sourceLine = (t: {
  readonly source: "uploaded" | "automatic" | "file";
  readonly language?: string | undefined;
  readonly inSpokenLanguage: boolean;
}) =>
  (t.source === "file"
    ? "From the file's own subtitles"
    : `From the ${t.source === "automatic" ? "site's automatic" : "uploader's"} captions`) +
  `${t.language === undefined ? "" : `, ${t.language}`}` +
  `${t.inSpokenLanguage ? "" : " (not confirmed as the spoken language)"}`;

interface Head {
  readonly title: string;
  readonly link: string;
  readonly source: string;
}
const paragraphs = (
  lines: ReadonlyArray<Line>,
  chapters: ReadonlyArray<number> | undefined,
  lead: (time: string) => string,
) =>
  passagesOf(lines, chapters).map(
    (p) =>
      `${lead(clock(p.at))}${lines
        .slice(p.first, p.last + 1)
        .map((l) => l.text)
        .join(" ")}\n`,
  );

// The file beside the media, `<stem>.transcript.txt`: the item's title, its
// link and where the transcript came from, a blank line, then each passage
// led by when it starts, `[12:34]`, a blank line between.  Plain text reads
// as prose to a person and costs an agent a quarter of WebVTT's tokens.
export const transcriptFile = (
  head: Head,
  lines: ReadonlyArray<Line>,
  chapters?: ReadonlyArray<number>,
): string =>
  [head.title, head.link, head.source, "", ...paragraphs(lines, chapters, (t) => `[${t}] `)].join(
    "\n",
  );

// What a kept transcript is saved as (refs.ts, `TranscriptFormat`).
export type TranscriptFormat = "text" | "timed_text" | "markdown" | SubtitleFormat;

// The text of the file a transcript is saved as, with its ending.  A
// subtitle file is made from the lines as they were said, one cue each;
// the others from passages.
export const savedAs = (
  format: TranscriptFormat,
  head: Head,
  lines: ReadonlyArray<Line>,
  chapters?: ReadonlyArray<number>,
): { readonly text: string; readonly ext: string } => {
  switch (format) {
    case "text":
      return {
        text: [
          head.title,
          head.link,
          head.source,
          "",
          ...paragraphs(lines, chapters, () => ""),
        ].join("\n"),
        ext: "txt",
      };
    case "timed_text":
      return { text: transcriptFile(head, lines, chapters), ext: "txt" };
    case "markdown":
      return {
        text: [
          `# ${head.title}`,
          "",
          `<${head.link}>  `,
          head.source,
          "",
          ...paragraphs(lines, chapters, (t) => `**${t}** `),
        ].join("\n"),
        ext: "md",
      };
    default:
      return {
        text: writeSubtitles(
          format,
          lines.map((l) => ({ start: l.at, end: l.end, text: l.text })),
        ),
        ext: format,
      };
  }
};
