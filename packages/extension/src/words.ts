// The extension's words in the person's language: its own catalog, and from
// the app's the names of profiles and of the switch that lets browsers in, so
// both call them the same.  The build
// puts the two into one file for each language (build.ts), and a page reads
// the one it shows.

import { formatBytes } from "@arroxy/client/bytes";
import { numberFormat } from "@arroxy/client/format";
import { matchLanguage } from "@arroxy/contract/language";
import { IntlMessageFormat } from "intl-messageformat";
import { browser } from "./browser.ts";
import type { Mark, Profile, ProfileGroup } from "./kinds.ts";
import type own from "./locales/en.json";

// The languages the build wrote words for.
declare const __LANGUAGES__: ReadonlyArray<string>;

/** What the build writes for each language. */
export interface Catalog {
  readonly own: typeof own;
  /** The app's names for its own profiles and groups, by their codes. */
  readonly profile: { readonly [code: string]: string };
  readonly group: { readonly [code: string]: string };
  /** What the app calls the switch that lets browsers reach it, and its settings' page that has it: any text may name them. */
  readonly app: { readonly switch: string; readonly page: string };
}
type Keys<T> = {
  [K in keyof T & string]: T[K] extends string ? K : `${K}.${Keys<T[K]>}`;
}[keyof T & string];
/** A text of the extension's own. */
export type Key = Keys<typeof own>;
type Params = { readonly [name: string]: string | number };

let lang = "en";
let catalog: Catalog | undefined;
const made = new Map<string, IntlMessageFormat>();

const at = (key: string): string | undefined => {
  let x: unknown = catalog?.own;
  for (const k of key.split("."))
    x = typeof x === "object" && x !== null ? (x as { [k: string]: unknown })[k] : undefined;
  return typeof x === "string" ? x : undefined;
};

/** Reads the words before anything is drawn. */
export const loadWords = async (): Promise<void> => {
  lang = matchLanguage([browser.i18n.getUILanguage()], __LANGUAGES__) ?? "en";
  catalog = (await (await fetch(`/locales/${lang}.json`)).json()) as Catalog;
  document.documentElement.lang = lang;
  document.documentElement.dir = /^(ar|he|fa|ur)\b/.test(lang) ? "rtl" : "ltr";
};

export const t = (key: Key, params: Params = {}): string => {
  let m = made.get(key);
  if (!m) made.set(key, (m = new IntlMessageFormat(at(key) ?? key, lang)));
  return String(m.format({ ...catalog?.app, ...params }));
};
const has = (key: string): key is Key => at(key) !== undefined;

/** Why a download waits or failed, by the core's code, and in general words for one this extension doesn't know. */
export const why = (code: string | undefined, site: string, ended: boolean): string => {
  const key = `why.${code}`;
  const other = code?.startsWith("lacks_") ? "why.lacks" : ended ? "why.failed" : "why.waiting";
  return t(has(key) ? key : other, { site });
};
/** Why Arroxy didn't do what was asked. */
export const whyNot = (code: string): string => {
  const key = `no.${code}`;
  if (has(key)) return t(key);
  return t(
    code === "extensions_off" ? "no.off" : code.startsWith("file_") ? "no.file" : "no.other",
  );
};
export const profileName = (p: Profile): string =>
  p.name ?? (p.builtIn === undefined ? undefined : catalog?.profile[p.builtIn]) ?? p.key;
export const groupName = (g: ProfileGroup): string =>
  g.name ?? (g.starting === undefined ? undefined : catalog?.group[g.starting]) ?? "";

/** Several names in a row, such as "a, b and c". */
export const list = (names: ReadonlyArray<string>): string =>
  new Intl.ListFormat(lang, { type: "conjunction" }).format(names);
export const bytes = (n: number): string => formatBytes(lang, n);
export const percent = (share: number): string =>
  numberFormat(lang, { style: "percent" }).format(share);
/** How one link stands in Arroxy, in a word or two; `site`: where it leads. */
export const shortOf = (m: Mark, site: string): string =>
  m.is === "failed" || m.is === "waits"
    ? why(m.code, site, m.is === "failed")
    : m.is === "running"
      ? m.finishing
        ? t("row.finishing")
        : m.share === undefined
          ? t("row.starting")
          : percent(m.share)
      : m.is === "done"
        ? t("row.finished")
        : m.is === "several"
          ? t("row.several")
          : m.is === "new"
            ? ""
            : t(m.is === "there" ? "button.had" : (`button.${m.is}` as Key));
/** A length or a moment, such as 1:02:45. */
export const time = (secs: number): string => {
  const [h, m, s] = [
    Math.floor(secs / 3600),
    Math.floor((secs % 3600) / 60),
    Math.floor(secs % 60),
  ];
  const two = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
};
