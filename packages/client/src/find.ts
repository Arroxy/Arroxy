// How well what a person types fits the words of a row, such as a choice or a
// setting, so every search over rows forgives the same slips and none gives a
// wrong row for a right word.

/**
 * How well the words typed fit a text's: higher is better. `guessed`, where
 * they don't fit as typed: `slip`, each fits once a slip or two is forgiven;
 * `part`, only some of them fit. A row that needs no guess is the better
 * answer, then one with a slip.
 */
export type Fit = {
  readonly score: number;
  readonly guessed: "slip" | "part" | undefined;
};

// Letters people leave out of their typing that no accent rule takes off.
const bare: Readonly<Record<string, string>> = {
  ı: "i",
  ß: "ss",
  ł: "l",
  ø: "o",
  đ: "d",
  æ: "ae",
  œ: "oe",
};
// Letters alone: no case, no accents, one width.
const plain = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[ıßłøđæœ]/g, (c) => bare[c]!);
// A dot stays between digits: 5.1 is one word.
const wordsOf = (s: string): ReadonlyArray<string> =>
  plain(s).match(/[\p{L}\d]+(?:(?<=\d)\.(?=\d)\d+)*/gu) ?? [];
// What is typed, with no dot or hyphen after a letter: e-mail is email, h.265 is h265.
const typedOf = (s: string) => wordsOf(plain(s).replace(/(?<=\p{L})[.-](?=[\p{L}\d])/gu, ""));
// The words of the texts looked through last: a search asks for the same ones at every letter
// typed, and taking a text apart costs more than comparing it. Emptied when full, since a list's
// titles are texts too.
const kept = new Map<string, ReadonlyArray<string>>();
const KEPT = 5_000;
// A text's words, and each two neighbours as one, since people join them: file name, H.264.
const textOf = (s: string): ReadonlyArray<string> => {
  const before = kept.get(s);
  if (before !== undefined) return before;
  const words = wordsOf(s);
  const all = [...words, ...words.slice(1).map((w, i) => words[i]! + w)];
  if (kept.size >= KEPT) kept.clear();
  kept.set(s, all);
  return all;
};
// Written with no spaces, so a part of the text is a word of its own.
const unspaced = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

/**
 * The slips between two words: a letter wrong, missing, extra, or swapped with
 * its neighbour. More than `most` is any number above it.
 */
const slips = (a: string, b: string, most: number): number => {
  // Nearly every word is far off, which its length or its letters tell sooner than counting.
  if (Math.abs(a.length - b.length) > most) return most + 1;
  let strange = 0;
  for (const c of a) if (!b.includes(c) && ++strange > most) return strange;
  let before: ReadonlyArray<number> = [];
  let last: ReadonlyArray<number> = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1] ? 0 : 1;
      let d = Math.min(last[j]! + 1, row[j - 1]! + 1, last[j - 1]! + same);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        d = Math.min(d, before[j - 2]! + 1);
      row.push(d);
    }
    before = last;
    last = row;
  }
  return last[b.length]!;
};

const sure = 5;
// Whole, its start, a part of it; else, below `sure`, with a slip or two. Whole is worth more
// than a start by enough that another word of a row, whole, beats the start of a name.
const wordFit = (typed: string, word: string): number => {
  if (word === typed) return 13;
  if (word.startsWith(typed)) return 8;
  if ((typed.length > 2 || unspaced.test(typed)) && word.includes(typed)) return sure;
  // A digit is never guessed: H.264 is not H.265.
  if (typed.length < 3 || word.length < 3 || /\d/.test(typed)) return 0;
  // Three letters are guessed only at a word one letter longer: "nme" is name, "hdr" stays HDR.
  if (typed.length === 3) return word.length === 4 && slips(typed, word, 1) === 1 ? 3 : 0;
  const most = typed.length < 7 ? 1 : 2;
  const near = Math.min(
    slips(typed, word, most),
    // Against the word's start too, while it is still being typed, and the end of a compound,
    // whose first part is a word too: "proxy" is no slip of the end of "Arroxy".
    ...(word.length > typed.length
      ? [
          slips(typed, word.slice(0, typed.length), most),
          ...(typed.length > 4 && word.length - typed.length > 2
            ? [
                slips(typed, word.slice(-typed.length), most),
                slips(typed, word.slice(-typed.length - 1), most),
              ]
            : []),
        ]
      : []),
  );
  return near <= most ? sure - 1 - near : 0;
};

/** What a row can be found by: its name first, then the values it offers, its other names, and its section. */
export type Findable = {
  readonly name: string;
  readonly values?: ReadonlyArray<string> | undefined;
  /** Words people type for it that nothing it shows holds. */
  readonly also?: string | undefined;
  readonly section?: string | undefined;
};
export type Found<R> = Fit & {
  readonly row: R;
  /** The value it was found by, where its name wasn't. */
  readonly value: string | undefined;
};

// The start of nearly everything, so alone it is looked for in names, where it still says something:
// in values, other words and sections too it would find half of all rows, as the person starts to type.
const oneLetter = ([word = "", ...more]: ReadonlyArray<string>) =>
  word.length === 1 && more.length === 0 && !/\d/.test(word) && !unspaced.test(word);
// Too short to say what is looked for, such as "to" or "in".
const small = (word: string) => word.length < 3 && !/\d/.test(word) && !unspaced.test(word);

/**
 * Whether the words typed fit the row's, and how well, with how many of them
 * don't; undefined where too few do. `names`: they are looked for in its name alone.
 */
const fitOf = (
  typed: ReadonlyArray<string>,
  r: Findable,
  names: boolean,
): (Omit<Found<never>, "row"> & { readonly missed: number }) | undefined => {
  const best = (word: string, text: string | undefined) =>
    text === undefined ? 0 : Math.max(0, ...textOf(text).map((w) => wordFit(word, w)));
  const each = typed.map((word) => {
    const name = best(word, r.name);
    if (names) return { word, top: name, score: name * 3, value: undefined };
    const also = best(word, r.also);
    const section = best(word, r.section);
    let held = 0;
    let by: string | undefined;
    for (const v of r.values ?? []) {
      const fit = best(word, v);
      if (fit > held) [held, by] = [fit, v];
    }
    return {
      word,
      top: Math.max(name, also, section, held),
      score: Math.max(name * 3, also * 2, held * 2, section),
      value: name === 0 && held >= Math.max(also, section) ? by : undefined,
    };
  });
  const whole = each.every((e) => e.top > 0);
  // Only words that fit as typed count where others don't, and at least half of those that say something.
  const said = whole ? each : each.filter((e) => !small(e.word));
  const fits = whole ? each : said.filter((e) => e.top >= sure);
  if (fits.length === 0 || fits.length * 2 < said.length) return undefined;
  return {
    score: fits.reduce((sum, e) => sum + e.score, 0),
    guessed: !whole ? "part" : each.some((e) => e.top < sure) ? "slip" : undefined,
    value: fits.findLast((e) => e.value !== undefined)?.value,
    missed: said.length - fits.length,
  };
};

/**
 * The rows that fit what is typed, best first: each word typed fits a word of
 * the row whole, by its start or a part. Where no row does, those that fit
 * with a slip or two; where none does either, those most of the words fit.
 * One letter alone is looked for in names, and past them only where no name has
 * it. Nothing typed finds nothing.
 */
export const findIn = <R>(
  typed: string,
  rows: ReadonlyArray<R>,
  findable: (row: R) => Findable,
): ReadonlyArray<Found<R>> => {
  const words = typedOf(typed);
  if (words.length === 0) return [];
  const fitting = (names: boolean) =>
    rows.flatMap((row) => {
      const fit = fitOf(words, findable(row), names);
      return fit ? [{ row, ...fit }] : [];
    });
  const named = oneLetter(words) ? fitting(true) : [];
  const found = named.length > 0 ? named : fitting(false);
  const best = ([undefined, "slip", "part"] as const).find((g) =>
    found.some((f) => f.guessed === g),
  );
  const closest = found.filter((f) => f.guessed === best);
  const missed = Math.min(...closest.map((f) => f.missed));
  return closest
    .filter((f) => f.missed === missed)
    .map(({ row, score, guessed, value }) => ({ row, score, guessed, value }))
    .toSorted((a, b) => b.score - a.score);
};

/**
 * How well one row fits what is typed, for a place that can't see the others:
 * as `findIn` has it, except that one letter alone is looked for in its name only.
 */
export const fitsAlone = (typed: string, row: Findable): Fit | undefined => {
  const words = typedOf(typed);
  return words.length === 0 ? undefined : fitOf(words, row, oneLetter(words));
};
