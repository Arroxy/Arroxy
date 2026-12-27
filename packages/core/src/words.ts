// The words the core says itself, in a person's language: the release notes',
// and those of a window it has the computer show, where no client is asked to
// word a code.  They are strings of the core's own catalog
// (`locales/en.source.json`, with a translation per language), data the core
// imports, so every package has them offline.

import { matchLanguage } from "@arroxy/contract/language";
import type { AskWords } from "@arroxy/os/opening";
import ar from "./locales/ar.json" with { type: "json" };
import en from "./locales/en.json" with { type: "json" };
import uk from "./locales/uk.json" with { type: "json" };
import ko from "./locales/ko.json" with { type: "json" };
import ja from "./locales/ja.json" with { type: "json" };
import it from "./locales/it.json" with { type: "json" };
import nl from "./locales/nl.json" with { type: "json" };
import tr from "./locales/tr.json" with { type: "json" };
import de from "./locales/de.json" with { type: "json" };
import es from "./locales/es.json" with { type: "json" };
import ptBR from "./locales/pt-BR.json" with { type: "json" };
import fr from "./locales/fr.json" with { type: "json" };
import zhHans from "./locales/zh-Hans.json" with { type: "json" };
import ru from "./locales/ru.json" with { type: "json" };
import zhHant from "./locales/zh-Hant.json" with { type: "json" };
import pl from "./locales/pl.json" with { type: "json" };

/** The words of a catalog, by language, each its plain JSON. */
export type Words = { readonly [language: string]: unknown };

/** The build's; English's, and a language joins them as its catalog does. */
export const shippedWords: Words = {
  en,
  uk,
  ar,
  ru,
  "zh-Hans": zhHans,
  fr,
  "pt-BR": ptBR,
  es,
  de,
  tr,
  nl,
  it,
  ja,
  ko,
  "zh-Hant": zhHant,
  pl,
};

/**
 * The languages Arroxy has words for: the core's catalog's, which every
 * client's catalogs match (scripts/release-notes.test.ts holds them to the
 * client's list), so a language a build adds counts here with no edit.
 */
export const shippedLanguages: ReadonlyArray<string> = Object.keys(shippedWords);

/** The string at `key`, or undefined where the catalog has none there. */
export const wordAt = (words: unknown, key: ReadonlyArray<string>): string | undefined => {
  const text = key.reduce<unknown>(
    (at, k) =>
      typeof at === "object" && at !== null ? (at as { [k: string]: unknown })[k] : undefined,
    words,
  );
  return typeof text === "string" ? text : undefined;
};

/** The language of `words` for `language`: the best match, else English. */
export const languageIn = (words: Words, language?: string): string =>
  (language === undefined ? undefined : matchLanguage([language], Object.keys(words))) ?? "en";

/** The words of Open with…'s window on a Mac, in the language `languageIn` picks. */
export const askWords = (language?: string): AskWords => {
  const say = (key: string) =>
    wordAt(shippedWords[languageIn(shippedWords, language)], ["openWith", key]) ??
    wordAt(shippedWords["en"], ["openWith", key]) ??
    "";
  return {
    title: (name) => say("title").replace("{name}", () => name),
    open: say("open"),
    cancel: say("cancel"),
  };
};
