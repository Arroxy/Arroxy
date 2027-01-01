// The lines a spoken text is read in, made from its words' times.

export interface Word {
  readonly text: string;
  readonly start: number; // ms
  readonly end: number;
  readonly joins?: true; // written against the word before, with no space
}
export interface Line {
  readonly start: number; // ms
  readonly end: number;
  readonly text: string;
  readonly words: ReadonlyArray<Word>;
}

const PAUSE = 500;
const LONGEST = 8_000;
const SHORTEST = 1_000;
// Two rows of subtitles of 42 letters; a letter as wide as two, as Chinese
// and Japanese ones are, counts for two.
const ROW = 42;
const WIDEST = 2 * ROW;

const WIDE =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303f\uff00-\uff60]/u;
const widthOf = (s: string) => [...s].reduce((n, c) => n + (WIDE.test(c) ? 2 : 1), 0);

/** What ends a sentence, in the scripts the engines know, with any closing quotes. */
export const SENTENCE_END = /[.?!…。！？։።။۔؟।]["'”’»)\]」』]*$/u;
const HALTS = /[,;:—–،、，；：]["'”’»)\]」』]*$/u;

const textOf = (words: ReadonlyArray<Word>) =>
  words.reduce((t, w) => (t === "" || w.joins ? t + w.text : `${t} ${w.text}`), "");

// Before which words a line may break: never inside what the language reads
// as one word, which an engine may give in pieces ("don" + "'t", or each
// Chinese letter by itself).
const breaks = (words: ReadonlyArray<Word>, by: Intl.Segmenter): ReadonlySet<number> => {
  const starts = new Set(Array.from(by.segment(textOf(words)), (s) => s.index));
  const at = new Set<number>();
  let written = 0;
  for (const [i, w] of words.entries()) {
    if (i > 0 && !w.joins) written += 1;
    const opened = /[\p{Ps}\p{Pi}]$/u.test(words[i - 1]?.text ?? "");
    const closes = w.joins && /^(?![\p{Ps}\p{Pi}])\p{P}/u.test(w.text);
    if (i > 0 && starts.has(written) && !opened && !closes) at.add(i);
    written += w.text.length;
  }
  return at;
};

const fits = (words: ReadonlyArray<Word>) =>
  widthOf(textOf(words)) <= WIDEST && words.at(-1)!.end - words[0]!.start <= LONGEST;

// A sentence too long for one line is cut in two at the place nearest its
// middle, sooner after a comma or in a breath, until each part fits.
const cut = (
  words: ReadonlyArray<Word>,
  by: Intl.Segmenter,
): ReadonlyArray<ReadonlyArray<Word>> => {
  if (fits(words)) return [words];
  const whole = widthOf(textOf(words));
  let best: { readonly at: number; readonly cost: number } | undefined;
  for (const at of breaks(words, by)) {
    const off = Math.abs(widthOf(textOf(words.slice(0, at))) / whole - 0.5);
    const breath = Math.min(words[at]!.start - words[at - 1]!.end, PAUSE) / PAUSE;
    const cost = off - (HALTS.test(words[at - 1]!.text) ? 0.25 : 0) - 0.15 * breath;
    if (best === undefined || cost < best.cost) best = { at, cost };
  }
  if (best === undefined) return [words];
  return [...cut(words.slice(0, best.at), by), ...cut(words.slice(best.at), by)];
};

/**
 * Lines of `words` in `language`: one ends at a pause of half a second or a
 * sentence's end, holds at most two rows of 42 letters and 8 seconds, and
 * stays for a second where the next one leaves it the time.  What comes after
 * `words` starts at `until` at the earliest.
 */
export const linesOf = (
  words: ReadonlyArray<Word>,
  language: string,
  until: number,
): ReadonlyArray<Line> => {
  const by = new Intl.Segmenter(language, { granularity: "word" });
  const said: Array<Array<Word>> = [];
  for (const [i, w] of words.entries()) {
    const before = words[i - 1];
    if (
      before === undefined ||
      w.start - before.end >= PAUSE ||
      (SENTENCE_END.test(before.text) && !w.joins)
    )
      said.push([]);
    said.at(-1)!.push(w);
  }
  const parts = said.flatMap((s) => cut(s, by));
  return parts.map((p, i) => {
    const start = p[0]!.start;
    const next = parts[i + 1]?.[0]?.start ?? until;
    const end = Math.max(p.at(-1)!.end, Math.min(start + SHORTEST, next));
    return { start, end, text: textOf(p), words: p };
  });
};
