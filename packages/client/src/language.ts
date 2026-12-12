// The languages Arroxy has words for, their catalogs, and the contract's rule
// for which of them a person's languages ask for (`@arroxy/contract/language`,
// ARCHITECTURE.md, Languages) over them.  Node and browser safe.

import {
  languageShown as shownOf,
  matchLanguage as match,
  type Shown,
} from "@arroxy/contract/language";

export type { Shown };
import type { Catalog } from "./catalogCheck.ts";

type Json = { readonly default: Catalog };

// Each shipped language's catalog as its own import, so a browser fetches only
// the ones it shows; `catalogs.ts` holds the same languages loaded up front.
const loaders: { readonly [lang: string]: () => Promise<Json> } = {
  en: () => import("./locales/en.json", { with: { type: "json" } }),
  uk: () => import("./locales/uk.json", { with: { type: "json" } }),
  ar: () => import("./locales/ar.json", { with: { type: "json" } }),
  ko: () => import("./locales/ko.json", { with: { type: "json" } }),
  ja: () => import("./locales/ja.json", { with: { type: "json" } }),
  it: () => import("./locales/it.json", { with: { type: "json" } }),
  nl: () => import("./locales/nl.json", { with: { type: "json" } }),
  tr: () => import("./locales/tr.json", { with: { type: "json" } }),
  de: () => import("./locales/de.json", { with: { type: "json" } }),
  es: () => import("./locales/es.json", { with: { type: "json" } }),
  "pt-BR": () => import("./locales/pt-BR.json", { with: { type: "json" } }),
  fr: () => import("./locales/fr.json", { with: { type: "json" } }),
  "zh-Hans": () => import("./locales/zh-Hans.json", { with: { type: "json" } }),
  ru: () => import("./locales/ru.json", { with: { type: "json" } }),
};

/** The languages the client has words for. */
export const shippedLanguages: ReadonlyArray<string> = Object.keys(loaders);

/**
 * One shipped language's catalog, loaded when first asked for: a window
 * shows one language at a time, so it fetches no other's.  Rejects for a
 * language not shipped, and when the file can't be fetched; the caller
 * then reads English.
 */
export const loadCatalog = async (lang: string): Promise<Catalog> => {
  const load = loaders[lang];
  if (load === undefined) throw new Error(`No catalog for ${lang}`);
  return (await load()).default;
};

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
