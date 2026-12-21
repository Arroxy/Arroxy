// What a language's catalog must keep from English, checked without a
// person reading it: a translation of an ICU message reads the same params
// with the same kinds, the same markup tags and the same `select` options,
// words every plural form its language has, and carries no hidden
// direction control or text its language can't be written in.  A catalog is
// the nested JSON of `locales/*.json`, English the source of keys and shape.
// Node and browser safe, so any tool that makes or reads a catalog holds a
// language to the same rules.

import { IntlMessageFormat } from "intl-messageformat";

/** A catalog: strings nested under keys. */
export type Catalog = { readonly [key: string]: string | Catalog };

/** One string of a catalog, by its dotted path. */
export type Entry = { readonly path: string; readonly text: string };

/** Every string of `catalog` with its dotted path, in file order. */
export const entries = (catalog: Catalog, prefix = ""): ReadonlyArray<Entry> =>
  Object.entries(catalog).flatMap(([k, v]) =>
    typeof v === "string" ? [{ path: `${prefix}${k}`, text: v }] : entries(v, `${prefix}${k}.`),
  );

// `@formatjs/icu-messageformat-parser`'s element types.
const LITERAL = 0;
const SELECT = 5;
const PLURAL = 6;
const TAG = 8;

type Element = {
  readonly type: number;
  readonly value?: string;
  readonly options?: { readonly [o: string]: { readonly value: ReadonlyArray<Element> } };
  readonly children?: ReadonlyArray<Element>;
};

/** What a message reads: its params with their kinds, its tags, and each select's and plural's options. */
type Shape = {
  readonly params: Set<string>;
  readonly tags: Set<string>;
  readonly selects: Map<string, Set<string>>;
  readonly plurals: Map<string, Set<string>>;
  /** The words between the message's params and tags, plural and select options included. */
  readonly literals: Array<string>;
};

const shapeOf = (els: ReadonlyArray<Element>, into: Shape): Shape => {
  for (const e of els) {
    if (e.type === LITERAL) into.literals.push(e.value ?? "");
    if (e.type === TAG) into.tags.add(e.value ?? "");
    else if (e.type !== LITERAL && e.type !== 7) {
      into.params.add(
        `${e.value}:${e.type === PLURAL ? "plural" : e.type === SELECT ? "select" : e.type}`,
      );
      const name = e.value ?? "";
      if (e.type === SELECT || e.type === PLURAL) {
        const into2 = e.type === SELECT ? into.selects : into.plurals;
        const seen = into2.get(name) ?? new Set<string>();
        for (const o of Object.keys(e.options ?? {})) seen.add(o);
        into2.set(name, seen);
      }
    }
    for (const o of Object.values(e.options ?? {})) shapeOf(o.value, into);
    shapeOf(e.children ?? [], into);
  }
  return into;
};

const parse = (text: string, lang: string): Shape | string => {
  try {
    const ast = new IntlMessageFormat(text, lang).getAst() as ReadonlyArray<Element>;
    return shapeOf(ast, {
      params: new Set(),
      tags: new Set(),
      selects: new Map(),
      plurals: new Map(),
      literals: [],
    });
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
};

// A direction control inside a string would flip its neighbours; a language
// that needs one gets it from `dir`, never from the text.
const bidiRanges = [
  [0x061c, 0x061c],
  [0x200e, 0x200f],
  [0x202a, 0x202e],
  [0x2066, 0x2069],
] as const;
const hasBidiControl = (text: string) =>
  [...text].some((c) =>
    bidiRanges.some(([lo, hi]) => c.codePointAt(0)! >= lo && c.codePointAt(0)! <= hi),
  );

const sameSet = (a: ReadonlySet<string>, b: ReadonlySet<string>) =>
  a.size === b.size && [...a].every((x) => b.has(x));

/**
 * The words of an English message outside its placeholders, tags and ICU
 * keywords (the literal text of every branch, joined by spaces), or
 * undefined when ICU can't parse it.  What a translator has to translate.
 */
export const literalsOf = (text: string): string | undefined => {
  const walk = (els: ReadonlyArray<Element>): ReadonlyArray<string> =>
    els.flatMap((e) =>
      e.type === LITERAL
        ? [e.value ?? ""]
        : [
            ...Object.values(e.options ?? {}).flatMap((o) => walk(o.value)),
            ...walk(e.children ?? []),
          ],
    );
  try {
    return walk(new IntlMessageFormat(text, "en").getAst() as ReadonlyArray<Element>).join(" ");
  } catch {
    return undefined;
  }
};

/** The plural categories `lang` has, such as one, few, many, other. */
export const pluralCategories = (lang: string): ReadonlyArray<string> =>
  new Intl.PluralRules(lang).resolvedOptions().pluralCategories;

/** The unit symbols English strings hold, which a language may write as English does. */
const UNIT_SYMBOLS = /(?<![\p{L}])(?:kHz|kbit\/s|fps)(?![\p{L}])/gu;

/** What a catalog may hold only of its own language, by script, as the share of its letters. */
const scriptOf: { readonly [lang: string]: RegExp } = {
  ar: /\p{Script=Arabic}/u,
  ru: /\p{Script=Cyrillic}/u,
  uk: /\p{Script=Cyrillic}/u,
  ja: /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u,
  ko: /\p{Script=Hangul}/u,
  "zh-Hans": /\p{Script=Han}/u,
  "zh-Hant": /\p{Script=Han}/u,
};

/**
 * What is wrong with `source`, English: a message ICU can't parse, which
 * would show its raw text.
 */
export const checkSource = (source: Catalog): ReadonlyArray<string> =>
  entries(source).flatMap(({ path, text }) => {
    const s = parse(text, "en");
    return typeof s === "string" ? [`${path}: ICU: ${s}`] : [];
  });

/**
 * What is wrong with `translation` of `lang` against `source`: a key
 * English lacks, an empty string, a message that doesn't parse, a lost,
 * added or retyped param or tag, a `select` with other options, a plural
 * missing a form `lang` has or holding one it hasn't, a hidden direction
 * control, a literal # where English has none (it reads as the character; a
 * count is written # directly in its plural's branch, never inside a select
 * nested there), and, for a language with a script of its own, a string with
 * none of that script's letters where English has a word (a unit symbol
 * such as kHz or fps, or a lone letter such as 1080p's p, is a symbol,
 * which a language may keep as written).  Keys the translation lacks
 * aren't wrong: they read as English; `completeness` counts them.
 */
export const checkTranslation = (
  lang: string,
  source: Catalog,
  translation: Catalog,
  /** Strings that stay as English by design in every language, by dotted path. */
  keep: ReadonlySet<string> = new Set(),
): ReadonlyArray<string> => {
  const english = new Map(entries(source).map((e) => [e.path, e.text]));
  const categories = new Set(pluralCategories(lang));
  const script = scriptOf[lang];
  const wrong: string[] = [];
  for (const { path, text } of entries(translation)) {
    const from = english.get(path);
    if (from === undefined) {
      wrong.push(`${path}: not a key of the English catalog`);
      continue;
    }
    if (text.trim() === "") {
      wrong.push(`${path}: empty`);
      continue;
    }
    if (hasBidiControl(text)) wrong.push(`${path}: holds a direction control`);
    const was = parse(from, "en");
    const now = parse(text, lang);
    if (typeof now === "string") {
      wrong.push(`${path}: ICU: ${now}`);
      continue;
    }
    if (typeof was === "string") continue;
    if (!sameSet(was.params, now.params))
      wrong.push(
        `${path}: params {${[...now.params].sort().join(", ")}}, English {${[...was.params].sort().join(", ")}}`,
      );
    if (!sameSet(was.tags, now.tags))
      wrong.push(
        `${path}: tags <${[...now.tags].sort().join(">, <")}>, English <${[...was.tags].sort().join(">, <")}>`,
      );
    for (const [p, options] of was.selects) {
      const got = now.selects.get(p);
      if (got !== undefined && !sameSet(options, got))
        wrong.push(
          `${path}: select {${p}} options ${[...got].sort().join("/")}, English ${[...options].sort().join("/")}`,
        );
    }
    // A plural's own branch reads # as its count; one inside a select nested in the branch is
    // the character itself.
    if (now.literals.some((l) => l.includes("#")) && !was.literals.some((l) => l.includes("#")))
      wrong.push(
        `${path}: a literal # where English has none reads as the character, not a plural's count; write # directly in the plural's branch, outside any select`,
      );
    for (const [p, options] of now.plurals) {
      const forms = [...options].filter((o) => !o.startsWith("="));
      const missing = [...categories].filter((c) => !forms.includes(c));
      const extra = forms.filter((f) => !categories.has(f));
      if (missing.length > 0) wrong.push(`${path}: plural {${p}} lacks ${missing.join(", ")}`);
      if (extra.length > 0)
        wrong.push(`${path}: plural {${p}} has ${extra.join(", ")}, which ${lang} has no use for`);
    }
    if (
      script !== undefined &&
      /\p{L}{2}/u.test(was.literals.join(" ").replace(UNIT_SYMBOLS, " ")) &&
      !keep.has(path) &&
      !script.test(text)
    )
      wrong.push(`${path}: none of ${lang}'s script in "${text}"`);
  }
  return wrong;
};

/** How much of `source` `translation` has, 0 to 1. */
export const completeness = (source: Catalog, translation: Catalog): number => {
  const have = new Set(entries(translation).map((e) => e.path));
  const all = entries(source);
  return all.length === 0 ? 1 : all.filter((e) => have.has(e.path)).length / all.length;
};
