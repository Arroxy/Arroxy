// The languages Arroxy has words for, their catalogs, and the contract's rule
// for which of them a person's languages ask for (`@arroxy/contract/language`,
// ARCHITECTURE.md, Languages) over them.  Node and browser safe.

import {
  languageShown as shownOf,
  matchLanguage as match,
  type Shown,
} from "@arroxy/contract/language";

export type { Shown };

// Each shipped language's catalog file, which a browser fetches only when it
// shows that language; `catalogs.ts` holds the same languages loaded up front.
const files: { readonly [lang: string]: URL } = {
  en: new URL("./locales/en.json", import.meta.url),
  uk: new URL("./locales/uk.json", import.meta.url),
  ar: new URL("./locales/ar.json", import.meta.url),
  ko: new URL("./locales/ko.json", import.meta.url),
  ja: new URL("./locales/ja.json", import.meta.url),
  it: new URL("./locales/it.json", import.meta.url),
  nl: new URL("./locales/nl.json", import.meta.url),
  tr: new URL("./locales/tr.json", import.meta.url),
  de: new URL("./locales/de.json", import.meta.url),
  es: new URL("./locales/es.json", import.meta.url),
  "pt-BR": new URL("./locales/pt-BR.json", import.meta.url),
  fr: new URL("./locales/fr.json", import.meta.url),
  "zh-Hans": new URL("./locales/zh-Hans.json", import.meta.url),
  ru: new URL("./locales/ru.json", import.meta.url),
  "zh-Hant": new URL("./locales/zh-Hant.json", import.meta.url),
  pl: new URL("./locales/pl.json", import.meta.url),
};

/** The languages the client has words for. */
export const shippedLanguages: ReadonlyArray<string> = Object.keys(files);

/**
 * Where a shipped language's catalog is, for a window to fetch when it
 * first shows the language (a window shows one at a time, so it fetches no
 * other's); undefined for a language not shipped.
 */
export const catalogFile = (lang: string): URL | undefined => files[lang];

/** The first of `shipped` that fits one of `preferred`, in order; undefined when none does (`@arroxy/contract/language`). */
export const matchLanguage = (
  preferred: ReadonlyArray<string>,
  shipped: ReadonlyArray<string> = shippedLanguages,
): string | undefined => match(preferred, shipped);

/** What to show for a Language setting and the system's languages, among `shipped` (`@arroxy/contract/language`). */
export const languageShown = (
  setting: string | undefined,
  system: ReadonlyArray<string>,
  shipped: ReadonlyArray<string> = shippedLanguages,
): Shown => shownOf(setting, system, shipped);

/**
 * The languages a command line's environment asks for: the first of
 * `LC_ALL`, `LC_MESSAGES` and `LANG` that is set and not empty, as a tag
 * (`pt_BR.UTF-8` is `pt-BR`).  None for `C` and `POSIX`, and when none is
 * set: the words are English.
 */
export const envLanguages = (env: {
  readonly [name: string]: string | undefined;
}): ReadonlyArray<string> => {
  const set = [env["LC_ALL"], env["LC_MESSAGES"], env["LANG"]].find(
    (v) => v !== undefined && v !== "",
  );
  const base = set?.split(/[.@]/)[0] ?? "";
  return base === "" || base === "C" || base === "POSIX" ? [] : [base.replaceAll("_", "-")];
};
