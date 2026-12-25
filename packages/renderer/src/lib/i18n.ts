// The window's translator: its own catalog, with the client package's
// catalogs of what the core names by code mounted under `code`, ICU for
// plurals and choices, and in a dev build the pseudo-locales.  English comes
// with the window; another language's two catalogs load when the window
// first turns to it (`changeLanguage` waits for them), so a window, and the
// phone web app over the network, fetches only the languages it shows.
import i18next, { type BackendModule } from "i18next";
import ICU from "i18next-icu";
import { initReactI18next } from "react-i18next";
import {
  catalogFile,
  languageShown,
  matchLanguage,
  type Shown,
  shippedLanguages,
} from "@arroxy/client/language";
import { type Names, type Namer, profileNames } from "@arroxy/client/names";
import {
  type Coded,
  english as codeEnglish,
  type Translate,
  text,
  wordedParams,
} from "@arroxy/client/text";
import en from "../locales/en.json";
import source from "../locales/en.source.json";
import { leaves } from "@arroxy/client/catalogSource";
import { timeParams } from "@arroxy/client/format";
import { dirOf, filledIn, isolatedWords } from "./direction";
import { pseudo, pseudoLocales } from "./pseudo";
import { unformattable } from "./unformattable";

/** `names` with the names of the profile records the window watches, which the schema serves none of. */
export const withProfiles = (names: Names, records: Iterable<unknown>): Names => ({
  ...names,
  profiles: profileNames({ records: [...records] }),
});

/**
 * A coded thing's times (`at`, `until`) as the time it is, in the window's
 * language (`timeParams`).
 */
export const paramWords = timeParams;

/**
 * An action's label: its code's words, or on a set the window's `set.`
 * words with how many it reaches, and its code's words where the window
 * has none for that set, so it never falls through to the core's English;
 * params worded as `wordedParams` and `paramWords` word them, then `shown`.
 */
export const actionLabel = (
  t: Translate,
  lang: string,
  now: number,
  a: Coded & { readonly reach?: { readonly count: number } | undefined },
  shown: Record<string, unknown> | undefined,
  name: Namer,
): string => {
  const worded = { ...paramWords(lang, now, a.params), ...shown };
  const own = text(t, "action", a, worded, name);
  return a.reach
    ? t(`set.${a.code}`, {
        ...(wordedParams(t, "action", a, name) ??
          (a.params as Record<string, unknown> | undefined)),
        ...worded,
        count: a.reach.count,
        defaultValue: own,
      })
    : own;
};

// The window's own words in each language other than English: where a
// build serves each file.
const own = import.meta.glob<string>(["../locales/*.json", "!../locales/en*.json"], {
  query: "?url",
  import: "default",
  eager: true,
});

// A catalog's words.  Fetched, not imported: a browser may remember a failed
// `import()` of a URL and answer every later one with that failure until the
// page reloads (Chromium before 156, Firefox before 155, Safari; whatwg/html
// issue 6768), so trying again would never reach the network.  `fetch`
// keeps no failure.
const words = async (url: string | URL): Promise<object> => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status} fetching ${String(url)}`);
  return (await r.json()) as object;
};

// A language's words: the window's own, with the client's catalog of the same
// language mounted under `code`.  A key a language lacks, or every key when
// its files can't be fetched, reads as English (`fallbackLng`).  A failed
// fetch answers with data (`true`), which i18next takes as worth trying
// again, so showing the language again fetches anew; without it i18next
// remembers the failure until the page reloads.  It tries again only when
// asked (`maxRetries: 0`), since the first paint waits on the load.
const backend: BackendModule = {
  type: "backend",
  init: () => {},
  read: (lang, _ns, done) => {
    const mine = own[`../locales/${lang}.json`];
    const code = catalogFile(lang);
    Promise.all([
      mine === undefined ? {} : words(mine),
      code === undefined ? Promise.reject(new Error(`No catalog for ${lang}`)) : words(code),
    ]).then(
      ([w, c]) => {
        const all = { ...w, code: c };
        done(null, dirOf(lang) === "rtl" ? isolatedWords(all, lang) : all);
      },
      (e: Error) => done(e, true),
    );
  },
};

/** The languages the window has words for, and in a dev build the pseudo-locales. */
export const languages: string[] = [
  ...shippedLanguages,
  ...(import.meta.env.DEV ? pseudoLocales : []),
];

const english = { ...en, code: codeEnglish };
export const i18n = i18next.createInstance();

/** The language of the window's words that `tag` asks for (`pt` asks for `pt-BR`), or none when it has no words for it. */
export const wordsFor = (tag: string): string | undefined => matchLanguage([tag], languages);

/**
 * The language the window shows for its Language setting (`""`: follow the
 * system) and the system's languages, which the browser gives, and the one
 * asked for that has no words when that is why (`languageShown`).
 */
export const windowLanguage = (setting: string): Shown =>
  languageShown(setting, navigator.languages, languages);

/**
 * The language `windowLanguage` picks for the Language setting (`""`: the
 * system's) whose words couldn't be fetched, so the window shows English in
 * its place; none while they load and once they are shown.  `showLanguage`
 * again fetches them anew.
 */
export const unfetched = (setting: string): string | undefined => {
  const { shown } = windowLanguage(setting);
  return i18n.language === shown && i18n.resolvedLanguage !== shown ? shown : undefined;
};

/**
 * Shows the window in the language `windowLanguage` names: loads that language's
 * words, then sets the page's `lang` and `dir` to the language shown, which
 * is English when its words can't be fetched.
 */
export const showLanguage = async (setting: string): Promise<void> => {
  await i18n.changeLanguage(windowLanguage(setting).shown);
  document.documentElement.lang = i18n.resolvedLanguage ?? "en";
  document.documentElement.dir = dirOf(document.documentElement.lang);
};

// Each of the window's own strings that has a limit, by its key: en-XA
// lengthens none past it.  Read from the English source only by a dev build.
let limits = new Map<string, number>();

/**
 * Makes the pseudo-locales' words available: a dev build does it as it
 * starts, which the layout checks' build is, so they can show every screen
 * in them.
 */
export const enablePseudo = () => {
  limits = new Map(
    leaves(source).flatMap(({ path, leaf }) =>
      leaf.limit === undefined ? [] : [[path, leaf.limit]],
    ),
  );
  for (const l of pseudoLocales) i18n.addResourceBundle(l, "translation", english, true, true);
  i18n.options.postProcess = ["pseudo"];
  for (const l of pseudoLocales) if (!languages.includes(l)) languages.push(l);
};

// ICU, each sentence's values readied for its language's direction.
type Parse = (
  words: string,
  params: object,
  lang: string,
  ...rest: ReadonlyArray<unknown>
) => string;
class Icu extends (ICU as unknown as new () => { parse: Parse }) {
  static readonly type = "i18nFormat";
  constructor() {
    super();
    const parse = this.parse.bind(this);
    this.parse = (words, params, lang, ...rest) =>
      parse(words, filledIn(params, lang), lang, ...rest);
  }
}

void i18n
  .use(Icu as unknown as typeof ICU)
  .use(backend)
  .use(initReactI18next)
  .use({
    type: "postProcessor",
    name: "pseudo",
    process: (value: string, key: unknown, _o: unknown, tr: { language?: string }) =>
      pseudo(tr.language ?? "", value, limits.get(String(key))),
  })
  .init({
    lng: "en",
    fallbackLng: "en",
    // English with the window; the rest from the backend as they're shown.
    resources: { en: { translation: english } },
    partialBundledLanguages: true,
    maxRetries: 0,
    // A language shown loads alone: `ar-XB`, a pseudo-locale, is its own
    // language with English's words, so the window takes its tag and
    // direction without fetching Arabic's.
    load: "currentOnly",
    interpolation: { escapeValue: false },
    returnNull: false,
    // A message that can't be parsed or formatted, such as one given no value
    // for an argument it selects on, shows the user the caller's default, such
    // as the core's own English, or else its ICU source; a dev or
    // test build fails instead, naming the key, so the call is fixed before it
    // ships. A default value is data the caller passed, such as a core's name
    // for a thing the catalog lacks, shown as written either way.
    i18nFormat: {
      parseErrorHandler: (
        err: Error,
        key: string,
        res: string,
        options?: { defaultValue?: unknown },
      ) => {
        const given = options?.defaultValue;
        if (given === res) return res;
        if (import.meta.env.DEV)
          throw new Error(`The message "${key}" ${unformattable}: ${err.message}`);
        return typeof given === "string" ? given : res;
      },
    },
  });
if (import.meta.env.DEV) enablePseudo();
