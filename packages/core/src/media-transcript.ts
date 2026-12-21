// A transcript's text forms, pure: how its lines become passages, the
// paragraphs a person reads and `find` pages, and how a time is written
// beside them.  Every reader of a transcript (the details view, the CLI,
// `find` on passages, the file beside the media) reads passages through
// `passagesOf`, so they all break a transcript in the same places.

// One line of a transcript: a cleaned caption cue, with when it was said
// in milliseconds.
export interface Line {
  readonly at: number;
  readonly end: number;
  readonly text: string;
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

const sentenceEnd = /[.!?…。！？]["'”’)\]]*$/u;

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
