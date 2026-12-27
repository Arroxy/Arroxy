// Which of a search's results stands for a name a person gave, such as a line
// of a pasted list of songs.  It reads what the search listed and asks no site
// anything.  The first result it has no doubt about is taken; where it doubts
// all of them, the top one, with why.  It never orders results by a score, so
// a client can say every choice in a few words.  Why the top one and not the
// least doubtful: the site's own order is the better guess once words fail.
import type { MatchDoubt } from "@arroxy/contract/codes";

/** How many results, from the top, are looked at. */
export const LOOKED_AT = 5;

/** A name as a person gave it, with its length (ms) where they gave one. */
export interface Named {
  readonly words: string;
  readonly length?: number;
}
/** A listed result as its listing tells it; `duration` in ms. */
export interface Result {
  readonly title?: string;
  readonly by?: string;
  readonly duration?: number;
}
/** Why a result may be the wrong one: the notice `check_match`'s values. */
export interface Doubt {
  readonly why: (typeof MatchDoubt.strict)["Type"];
  readonly words?: string;
  readonly version?: string;
  readonly length?: number;
  readonly asked?: number;
}

// Versions of a song or a video other than the one a plain name means, as
// titles mark them.  English, and karaoke in Cyrillic: titles in other
// languages mostly mark a version in English too, and a missed one costs a
// mark, not a download.
const VERSIONS = [
  "live",
  "concert",
  "cover",
  "karaoke",
  "караоке",
  "instrumental",
  "acapella",
  "acoustic",
  "remix",
  "extended",
  "nightcore",
  "slowed",
  "sped up",
  "reverb",
  "bass boosted",
  "8d",
  "reaction",
  "tutorial",
  "loop",
  "full album",
];
// Words a name may hold that say nothing of which result it is.
const FILLERS = new Set(["and", "feat", "ft", "featuring", "vs", "x"]);
// What a catalog adds to a song's title, "Rio - 2009 Remaster" or "Stay (feat.
// Ana)", which a video of the very song mostly leaves out: the guests, then
// the words alone, so a version named beside them stays.  A year
// before them is theirs only after a dash or bracket, with none behind them and
// a title before it: "Ana - 1953 Remastered" may be the song "1953".
const GUESTS =
  /[([]\s*(?:feat|ft|featuring)\b[^)\]]*[)\]]|\s[-–—]\s(?:feat|ft|featuring)\b.*?(?=\s[-–—([]|$)/gi;
const ADDED =
  /(?:(?<=[-–—([]\s*)((?:19|20)\d\d\s+))?\b(?:digital(?:ly)?\s+)?(?:remaster(?:ed)?(?:\s+version)?|bonus track|(?:single|album|original|mono|stereo) (?:version|mix)|(?:radio|single) edit)\b(\s+(?:in\s+)?(?:19|20)\d\d\b)?/gi;
// The name without them, unless nothing else is left of it.
const bareOf = (name: string): string => {
  const bare = name
    .replace(GUESTS, " ")
    .replace(
      ADDED,
      (_, before: string | undefined, after: string | undefined, at: number, all: string) =>
        before !== undefined &&
        (after !== undefined || /^[^-–—([]*\s[-–—]\s*$/.test(all.slice(0, at)))
          ? ` ${before} `
          : " ",
    );
  return wordsOf(bare).length === 0 ? name : bare;
};

// Letters no accent parts from their plain one.
const PLAIN: Readonly<Record<string, string>> = {
  ø: "o",
  æ: "ae",
  œ: "oe",
  ß: "ss",
  ł: "l",
  đ: "d",
  ð: "d",
  þ: "th",
  ı: "i",
};
const foldOf = (word: string): string =>
  word
    .normalize("NFKD")
    .replace(/\p{M}|['’‘`´]/gu, "")
    .toLowerCase()
    .replace(/[øæœßłđðþı]/g, (c) => PLAIN[c]!);
// A text's words as they compare, case, accents and punctuation aside, an
// apostrophe joining what it stands in ("don't", "dont"), each with itself as
// the text writes it.
const tokensOf = (text: string): ReadonlyArray<{ readonly is: string; readonly said: string }> =>
  text
    .split(/[^\p{L}\p{N}\p{M}'’‘`´]+/u)
    .map((said) => ({ is: foldOf(said), said }))
    .filter((w) => w.is !== "");
const wordsOf = (text: string): ReadonlyArray<string> => tokensOf(text).map((w) => w.is);
// Up to four words in a row written as one, as "VE/LU" and "VELU" or "P.L.M."
// and "PLM" are.
const RUNS = [2, 3, 4];
const joined = (words: ReadonlyArray<string>): ReadonlyArray<string> =>
  words.flatMap((w, i) =>
    RUNS.flatMap((n) => (i + n <= words.length ? [words.slice(i, i + n).join("")] : [])),
  );
// Scripts written without spaces, whose words stand inside longer runs.
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;

const versionOf = (words: ReadonlyArray<string>): ReadonlySet<string> => {
  const text = ` ${words.join(" ")} `;
  const found = new Set(VERSIONS.filter((v) => text.includes(` ${v} `)));
  const hours = / (\d+ hours?) /.exec(text)?.[1];
  if (hours !== undefined) found.add(hours);
  return found;
};

const middleOf = (ns: ReadonlyArray<number>) =>
  [...ns].sort((a, b) => a - b)[Math.floor((ns.length - 1) / 2)]!;

const doubtOf = (name: Named, r: Result, all: ReadonlyArray<Result>): Doubt | undefined => {
  const tokens = tokensOf(bareOf(name.words));
  const asked = tokens.map((w) => w.is);
  const title = wordsOf(r.title ?? "");
  const said = [...title, ...wordsOf(r.by ?? "")];
  const has = new Set([...said, ...joined(said)]);
  const run = said.join("");
  const isThere = (w: string, i: number) =>
    has.has(w) ||
    (UNSPACED.test(w) && run.includes(w)) ||
    // The title joins it to the words beside it.
    RUNS.some((n) =>
      asked.some(
        (_, from) =>
          from <= i &&
          i < from + n &&
          from + n <= asked.length &&
          has.has(asked.slice(from, from + n).join("")),
      ),
    );
  const known = tokens.map((t, i) => ({ ...t, there: isThere(t.is, i) }));
  const telling = known.filter((t) => !FILLERS.has(t.is));
  const wanted = telling.length === 0 ? known : telling;
  const missing = wanted.filter((t) => !t.there);
  if (wanted.length - missing.length < wanted.length * 0.8)
    return { why: "other_words", words: [...new Set(missing.map((t) => t.said))].join(" ") };
  const meant = versionOf(asked);
  const other = [...versionOf(title)].find((v) => !meant.has(v));
  if (other !== undefined) return { why: "other_version", version: other };
  if (r.duration === undefined) return undefined;
  if (name.length !== undefined)
    return Math.abs(r.duration - name.length) > Math.max(10_000, name.length / 10)
      ? { why: "other_length", length: r.duration, asked: name.length }
      : undefined;
  const lengths = all.flatMap((x) => (x.duration === undefined ? [] : [x.duration]));
  return lengths.length > 2 && r.duration > 3 * middleOf(lengths)
    ? { why: "much_longer", length: r.duration }
    : undefined;
};

/**
 * The result taken for `name` of `results`, the first `LOOKED_AT` a search
 * listed, by its place among them, and the doubt it was taken with; none where
 * there is no result.
 */
export const matchOf = (
  name: Named,
  results: ReadonlyArray<Result>,
): { readonly at: number; readonly doubt?: Doubt } | undefined => {
  const doubts = results.map((r) => doubtOf(name, r, results));
  const at = doubts.indexOf(undefined);
  if (at >= 0) return { at };
  return doubts[0] === undefined ? undefined : { at: 0, doubt: doubts[0] };
};
