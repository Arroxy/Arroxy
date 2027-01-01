// Lines joined into whole sentences, and a translated sentence parted into
// as many lines again.

import { SENTENCE_END } from "@arroxy/engine/lines";

export interface Sentence {
  readonly text: string;
  readonly shares: ReadonlyArray<number>; // each of its lines' part of the whole, by letters
}

// A text without full stops, as some sites' captions are, has no sentences: past
// this many lines each goes by itself up to the next full stop, which reads no worse there.
const MOST_LINES = 8;

const SPACELESS = new Set(["zh", "yue", "ja", "th", "lo", "km", "my"]);
const spaceOf = (language: string) => (SPACELESS.has(language.split("-")[0]!) ? "" : " ");

const sentence = (lines: ReadonlyArray<string>, space: string): Sentence => {
  const all = lines.reduce((n, l) => n + l.length, 0);
  return { text: lines.join(space), shares: lines.map((l) => (all === 0 ? 1 : l.length / all)) };
};

/** Every line is in one sentence, in order; an empty line is one by itself. */
export const sentencesOf = (
  lines: ReadonlyArray<string>,
  language: string,
): ReadonlyArray<Sentence> => {
  const space = spaceOf(language);
  const out: Array<Sentence> = [];
  let open: Array<string> = [];
  let loose = false; // in such a text
  const close = (whole: boolean) => {
    if (whole && open.length > 0) out.push(sentence(open, space));
    if (!whole) for (const l of open) out.push(sentence([l], space));
    open = [];
  };
  for (const given of lines) {
    const line = given.replace(/\s+/gu, " ").trim();
    if (line === "") {
      close(true);
      loose = false;
      out.push(sentence([line], space));
      continue;
    }
    const ends = SENTENCE_END.test(line);
    open.push(line);
    if (open.length === MOST_LINES && !ends) loose = true;
    if (loose || ends) close(!loose);
    if (ends) loose = false;
  }
  close(true);
  return out;
};

// Where a line may begin: after a space, or in a text written without
// them where its language begins a word.
const beginnings = (text: string, language: string): ReadonlyArray<number> => {
  if (spaceOf(language) === " ")
    return Array.from(text.matchAll(/\s+/gu), (m) => m.index + m[0].length);
  const words = new Intl.Segmenter(language, { granularity: "word" }).segment(text);
  return Array.from(words).flatMap((s) => {
    // An opening bracket or quote goes with the word after it.
    const at = text.slice(0, s.index).replace(/[\p{Ps}\p{Pi}]+$/u, "").length;
    return at > 0 && s.isWordLike ? [at] : [];
  });
};

/**
 * `text` over as many lines as `shares` has, each near its share of the
 * letters and sooner cut after a comma.  With fewer words than lines, the last are empty.
 */
export const shareOut = (
  text: string,
  shares: ReadonlyArray<number>,
  language: string,
): ReadonlyArray<string> => {
  const places = beginnings(text, language);
  const cuts: Array<number> = [0];
  let share = 0;
  let from = 0; // the first place still free
  for (const [i, part] of shares.slice(0, -1).entries()) {
    share += part;
    const later = shares.length - 2 - i; // cuts still to come, a place kept for each
    let best: { readonly at: number; readonly cost: number } | undefined;
    for (let p = from; p < Math.max(places.length - later, from + 1) && p < places.length; p++) {
      const comma = /[,;:.?!—–،、，；：。]\s*$/u.test(text.slice(0, places[p]));
      const cost = Math.abs(places[p]! / text.length - share) - (comma ? 0.15 : 0);
      if (best === undefined || cost < best.cost) best = { at: p, cost };
    }
    cuts.push(best === undefined ? text.length : places[best.at]!);
    from = best === undefined ? places.length : best.at + 1;
  }
  return cuts.map((c, i) => text.slice(c, cuts[i + 1] ?? text.length).trim());
};
