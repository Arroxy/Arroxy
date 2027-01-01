// How the window names a language and whether it has words for one: in a
// window's words, so every list reads the same.
import { knownLanguage } from "@arroxy/client/names";

/** `tag`'s name in `lang`'s words (`knownLanguage`), or the tag itself where it has none. */
export function windowName(tag: string, lang: string): string {
  try {
    return knownLanguage(lang)(tag) ?? tag;
  } catch {
    return tag;
  }
}

/**
 * `tag`'s own name, then the window's name for it in parentheses when they
 * differ ("Deutsch (German)"); a tag that isn't well-formed, as one an older
 * Arroxy stored may not be, is shown as it is.
 */
export function languageName(tag: string, lang: string): string {
  const shown = windowName(tag, lang);
  if (shown === tag) return tag;
  const own = windowName(tag, tag);
  return own === shown ? shown : `${own} (${shown})`;
}
