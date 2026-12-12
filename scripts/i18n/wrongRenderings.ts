// Another word for a glossary term.  A translator who brings a term's idea
// into a sentence whose English never names it ("{keys} isn't free", which
// means the shortcut) picks a word of its own, and the glossary, matched on
// the English, can't see it: one thing then reads under two words.  Each
// language may list, per term, the stems of the renderings it must not use,
// `i18n/wrong/<lang>.json` (term to stems): a word that starts with a stem,
// in any case, is a use, whatever the English says; a stem of several words
// is a run of words starting with each in turn, so «назв файл» finds «назву
// файлу» and «назви файлів» but no «назва» alone.  Chinese and Japanese
// write no spaces, so there a stem is a use wherever it stands; Arabic joins
// the article and one-letter prepositions to the word (والاختصار), so a word
// may start with them before the stem.  A translation that uses one fails the
// checks, one already shipped is sent again (`openProject`), and
// `wrongRenderings.test.ts` holds the shipped catalogs to the lists.  Add a
// stem when a review finds another word for a term.

import * as fs from "node:fs";
import * as path from "node:path";

/** A language's wrong renderings, term to the stems of the words it must not be written as; none when the file is absent. */
export const loadWrong = (
  base: string,
  lang: string,
): Readonly<Record<string, ReadonlyArray<string>>> => {
  const file = path.join(base, "i18n", "wrong", `${lang}.json`);
  return fs.existsSync(file)
    ? (JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, ReadonlyArray<string>>)
    : {};
};

const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Words that start with `stem`'s words in turn, with what may be joined before the first.
const matcher = (stem: string) => {
  const rest = `${stem
    .split(/\s+/u)
    .map((w) => `${escaped(w)}[\\p{L}\\p{M}]*`)
    .join("\\s+")}`;
  if (/^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(stem))
    return new RegExp(escaped(stem), "gu");
  const joined = /^\p{Script=Arabic}/u.test(stem) ? "(?:[وفبلك]?ال|[وفبلك])?" : "";
  return new RegExp(`(?<![\\p{L}\\p{N}])${joined}${rest}`, "giu");
};

/** Why `translation` writes a term another way: one line per word that starts with a listed stem, naming the glossary's word. */
export const wrongRenderings = (
  translation: string,
  wrong: Readonly<Record<string, ReadonlyArray<string>>>,
  glossary: Readonly<Record<string, string>>,
): ReadonlyArray<string> =>
  Object.entries(wrong).flatMap(([term, stems]) =>
    stems.flatMap((stem) =>
      [...translation.matchAll(matcher(stem))].map(
        ([word]) =>
          `writes «${word}» for "${term}": use the glossary's «${glossary[term] ?? term}», in the form the sentence needs`,
      ),
    ),
  );
