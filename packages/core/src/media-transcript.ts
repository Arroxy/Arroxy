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

const languages = new Intl.DisplayNames(["en"], { type: "language", fallback: "none" });
// A language's English name; a site's own word for one, which is no tag, stays as it is.
const languageNamed = (tag: string): string => {
  try {
    return languages.of(tag) ?? tag;
  } catch {
    return tag;
  }
};
const sources = {
  uploaded: "From the uploader's captions",
  automatic: "From the site's automatic captions",
  file: "From your file's own subtitles",
  speech: "Written from the sound",
  translated: "A translation",
} as const;

// The line of a saved text saying where it came from, in the words the window
// has for it (`details.transcript.source`), so that a file and the page it was
// saved from say the same.  `under`: the language of the translation that
// stands under it.  English: the core keeps no catalog of its own for the words
// of a file it writes.
export const sourceLine = (
  t: {
    readonly source: keyof typeof sources;
    readonly language?: string | undefined;
    readonly inSpokenLanguage: boolean;
  },
  under?: string,
) =>
  [
    sources[t.source],
    ...(t.language === undefined ? [] : [languageNamed(t.language)]),
    ...(t.inSpokenLanguage || t.source === "translated"
      ? []
      : ["maybe not the language it's spoken in"]),
    ...(under === undefined ? [] : [`with a translation into ${languageNamed(under)}`]),
  ].join(", ");

interface Head {
  readonly title: string;
  readonly link: string;
  readonly source: string;
}
// A line to be saved, with its translation where both are asked for.
type Saved = Line & { readonly under?: string | undefined };
const says = (l: Line) => l.text.trim() !== "";
// `below`: what ends a paragraph's line before the translation under it.  A
// line that says nothing, as one a translation has nothing for, takes no room,
// and a paragraph of such lines alone is left out.
const paragraphs = (
  lines: ReadonlyArray<Saved>,
  chapters: ReadonlyArray<number> | undefined,
  lead: (time: string) => string,
  below = "\n",
) =>
  passagesOf(lines, chapters).flatMap((p) => {
    const its = lines.slice(p.first, p.last + 1).filter(says);
    if (its.length === 0) return [];
    const under = its.flatMap((l) => l.under ?? []).join(" ");
    return [
      `${lead(clock(p.at))}${its.map((l) => l.text).join(" ")}${under === "" ? "" : below + under}\n`,
    ];
  });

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
// the others from passages.  A translation stands under the line, or the
// passage, it is of.
export const savedAs = (
  format: TranscriptFormat,
  head: Head,
  lines: ReadonlyArray<Saved>,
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
          ...paragraphs(lines, chapters, (t) => `**${t}** `, "  \n"),
        ].join("\n"),
        ext: "md",
      };
    default:
      return {
        text: writeSubtitles(
          format,
          lines.filter(says).map((l) => ({
            start: l.at,
            end: l.end,
            text: l.under === undefined ? l.text : `${l.text}\n${l.under}`,
          })),
        ),
        ext: format,
      };
  }
};

/**
 * The places of the lines that a write names by their times (contract, writes.ts,
 * `LinesOf`), first and last; undefined where none is there.  Captions may
 * overlap, and a line named by its own times is meant alone.
 */
export const linesNamed = (
  lines: ReadonlyArray<{ readonly at: number; readonly end: number }>,
  { from, to }: { readonly from: number; readonly to: number },
): { readonly first: number; readonly last: number } | undefined => {
  if (lines.length === 0) return undefined;
  if (to <= from) {
    // Times are shown by the second, so one that begins within it is the one meant.
    const second = Math.floor(from / 1000);
    const begins = lines.findIndex((l) => Math.floor(l.at / 1000) === second);
    const n =
      begins >= 0
        ? begins
        : Math.max(
            0,
            lines.findLastIndex((l) => l.at <= from),
          );
    return { first: n, last: n };
  }
  const those = (is: (l: { readonly at: number; readonly end: number }) => boolean) => {
    const first = lines.findIndex(is);
    return first < 0 ? undefined : { first, last: lines.findLastIndex(is) };
  };
  const within = those((l) => l.at >= from && l.end <= to);
  return within && lines[within.first]!.at === from && lines[within.last]!.end === to
    ? within
    : those((l) => l.at < to && l.end > from);
};
