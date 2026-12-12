// Which strings are not translated at all: a string whose words, outside its
// placeholders, tags and ICU keywords, are only names from `i18n/keep.json`
// (or digits and marks every language writes alike, such as · and /; see
// `ownPunctuation`) is its English in every language, such as
// "Arroxy", "Arroxy {version}", "H.264" or "MP4 / WebM".  It is never sent to
// a model, is not pending and is not counted; a client reads it in English
// because the language's catalog lacks it.  A model asked to translate one
// transliterates the name, and the script check would refuse it if it didn't.

import { literalsOf } from "../../packages/client/src/catalogCheck.ts";

// Punctuation each language writes its own way, such as Chinese's full-width
// colon, French's space before one or Turkish's percent sign before the
// number: a string that joins its placeholders with it is translated, where
// "·" or "/" reads the same in every language.
const ownPunctuation = /[:;,.?!()…"“”«»%]/u;

/**
 * Whether `text` holds no word of its own beyond the names in `keep`, nor
 * punctuation a language writes its own way; false for a message ICU can't
 * parse.
 */
export const isNameOnly = (text: string, keep: ReadonlyArray<string>): boolean => {
  const words = literalsOf(text);
  if (words === undefined) return false;
  const rest = [...keep]
    .sort((a, b) => b.length - a.length)
    .reduce((left, name) => left.split(name).join(" "), words);
  return !/\p{L}/u.test(rest) && !ownPunctuation.test(rest);
};
