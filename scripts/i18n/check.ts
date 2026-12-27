// What `pnpm i18n check` refuses and what it only counts, and `build`.
//
// A change lands with its English alone, and its translations follow, so a
// text that waits for one refuses nothing here: `check` counts it, and only
// `check --release`, which the build of a release's draft runs
// (scripts/release-build.ts), refuses it.  Until its translation is there, a
// new text reads as English, and a text whose English changed keeps its old
// translation, unless that can't stand for the new English (`stands`):
// `build` takes such a one out of its catalog, so it reads as English too.

import * as fs from "node:fs";
import * as path from "node:path";
import { entries, type Catalog } from "../../packages/client/src/catalogCheck.ts";
import {
  leaves,
  problemsOf,
  type Located,
  type Source,
} from "../../packages/client/src/catalogSource.ts";
import { builtFrom, jsonText, localesOf, PACKAGES } from "../i18n.ts";
import { answers } from "./hash.ts";
import {
  failuresOf,
  loadStrict,
  loadTerms,
  openProject,
  pendingOf,
  readJson,
  stateFile,
  unreviewedOf,
  wordsFile,
  type Entry,
  type Pkg,
  type Project,
} from "./state.ts";
import { wrongWith } from "./translate.ts";

const readSource = (pkg: Pkg, base: string) =>
  readJson<Source>(path.join(localesOf(pkg, base), "en.source.json"))!;

/** The languages with a catalog in one of `base`'s packages, English aside. */
const shippedIn = (base: string): ReadonlyArray<string> => [
  ...new Set(
    PACKAGES.flatMap((pkg) =>
      fs
        .readdirSync(localesOf(pkg, base))
        .filter((f) => f.endsWith(".json") && !f.includes(".source.") && f !== "en.json")
        .map((f) => f.slice(0, -".json".length)),
    ),
  ),
];

/**
 * Whether `text`, a passed translation of `l`'s earlier English, may stay
 * until the new one is there: it still passes every check a new translation
 * must (its slots, plurals, length, screens' labels and terms), and the
 * string isn't one of an irreversible action (`i18n/strict.json`), whose old
 * words could tell a person something that is no longer so.
 */
const stands = (p: Project, pkg: Pkg, l: Located, text: string, strict: ReadonlySet<string>) =>
  !strict.has(`${pkg}:${l.path}`) && wrongWith(p, pkg, l, text).length === 0;

/**
 * The strings of `pkg`'s catalog in the project's language that may not be
 * there: `unpassed` hold a translation no review passed, and `outdated` one
 * of earlier English that can't stand for today's, or of a string English no
 * longer has or that is now only names.
 */
const misplaced = (p: Project, pkg: Pkg, strict: ReadonlySet<string>) => {
  const unpassed: Array<string> = [];
  const outdated: Array<string> = [];
  // As the files have them: opening the project already set some of it aside.
  const words = readJson<Catalog>(wordsFile(p.base, pkg, p.lang)) ?? {};
  const recorded = readJson<Partial<Record<Pkg, Record<string, Entry>>>>(
    stateFile(p.base, p.lang),
  )?.[pkg];
  const english = new Map(p.source[pkg].map((l) => [l.path, l]));
  for (const { path: key, text } of entries(words)) {
    const l = english.get(key);
    const e = recorded?.[key];
    if (l === undefined) outdated.push(key);
    else if (e?.review !== "ok") unpassed.push(key);
    else if (!answers(e, l.leaf) && !stands(p, pkg, l, text, strict)) outdated.push(key);
  }
  return { unpassed, outdated };
};

/** The strings `i18n/strict.json` lists that English no longer has, so a renamed key can't quietly stop being strict. */
const strictProblems = (
  pkg: Pkg,
  source: Source,
  strict: ReadonlySet<string>,
): ReadonlyArray<string> => {
  const known = new Set(leaves(source).map((l) => l.path));
  return [...strict]
    .filter((k) => k.startsWith(`${pkg}:`) && !known.has(k.slice(pkg.length + 1)))
    .map((k) => `i18n/strict.json: ${k} is no string of ${pkg}/en.source.json`);
};

const some = (keys: ReadonlyArray<string>) =>
  `${keys.slice(0, 5).join(", ")}${keys.length > 5 ? ", …" : ""}`;

/** What a check found. */
export type Found = {
  /** What no commit may hold, a line each. */
  readonly refused: ReadonlyArray<string>;
  /** What waits in each shipped language: its strings, as `<package>:<dotted key>`, that lack a translation or its review or whose translations were refused, and the product terms, as `glossary:<term>`, its glossary lacks; a language nothing waits in is left out. */
  readonly waiting: ReadonlyMap<string, ReadonlyArray<string>>;
};

/**
 * Checks `base`'s packages.  Refused: a source a translator can't use, an
 * `en.json` that isn't its source's build, a strict key English lacks, a
 * translation no review passed, and one its changed English left wrong
 * (`misplaced`).  A string whose translations were refused reads as English
 * and waits too, though a run tries it again only when told to.
 */
export const checkAll = (base: string): Found => {
  const strict = loadStrict(base);
  const refused = PACKAGES.flatMap((pkg) => {
    const source = readSource(pkg, base);
    const built = fs.readFileSync(path.join(localesOf(pkg, base), "en.json"), "utf8");
    return [
      ...problemsOf(source).map((p) => `${pkg}/en.source.json: ${p}`),
      ...(built === builtFrom(source)
        ? []
        : [`${pkg}/en.json is not the build of en.source.json: run pnpm i18n build`]),
      ...strictProblems(pkg, source, strict),
    ];
  });
  const waiting = new Map<string, ReadonlyArray<string>>();
  for (const lang of shippedIn(base)) {
    const p = openProject(base, lang);
    for (const pkg of PACKAGES) {
      const { unpassed, outdated } = misplaced(p, pkg, strict);
      if (unpassed.length > 0)
        refused.push(
          `${pkg}/${lang}.json: ${unpassed.length} strings hold a translation no review passed, in i18n/state/${lang}.json (${some(unpassed)}): run pnpm i18n finish ${lang} --run, which takes them out of the catalog until one does`,
        );
      if (outdated.length > 0)
        refused.push(
          `${pkg}/${lang}.json: ${outdated.length} strings hold a translation their English has left behind (${some(outdated)}): run pnpm i18n build, which takes them out of the catalog`,
        );
    }
    const keys = [
      ...Object.keys(loadTerms(base))
        .filter((term) => p.glossary[term] === undefined)
        .map((term) => `glossary:${term}`),
      ...PACKAGES.flatMap((pkg) => [
        ...new Set([
          ...[...pendingOf(p, pkg), ...unreviewedOf(p, pkg)].map((l) => `${pkg}:${l.path}`),
          ...failuresOf(p, pkg).map(([key]) => `${pkg}:${key}`),
        ]),
      ]),
    ];
    if (keys.length > 0) waiting.set(lang, keys);
  }
  return { refused, waiting };
};

/** Why a release can't ship what waits, a line for each language. */
export const releaseProblems = ({ waiting }: Found): ReadonlyArray<string> =>
  [...waiting].map(
    ([lang, keys]) =>
      `${lang}: ${keys.length} texts wait for their translation, which a release may not ship without (${some(keys)}): run pnpm i18n glossary ${lang} --run, then pnpm i18n all ${lang} --run --retry-failed (pnpm i18n status ${lang} says why a text was refused)`,
  );

const without = (words: Catalog, gone: ReadonlySet<string>, prefix = ""): Catalog =>
  Object.fromEntries(
    Object.entries(words).flatMap(([k, v]): ReadonlyArray<[string, string | Catalog]> => {
      if (typeof v === "string") return gone.has(`${prefix}${k}`) ? [] : [[k, v]];
      const left = without(v, gone, `${prefix}${k}.`);
      return Object.keys(left).length === 0 ? [] : [[k, left]];
    }),
  );

/** Writes each package's `en.json` from its source, and takes out of each language's catalog the translations their English has left behind. */
export const buildAll = (base: string) => {
  for (const pkg of PACKAGES)
    fs.writeFileSync(path.join(localesOf(pkg, base), "en.json"), builtFrom(readSource(pkg, base)));
  const strict = loadStrict(base);
  for (const lang of shippedIn(base)) {
    const p = openProject(base, lang);
    for (const pkg of PACKAGES) {
      const { outdated } = misplaced(p, pkg, strict);
      if (outdated.length === 0) continue;
      const file = wordsFile(base, pkg, lang);
      fs.writeFileSync(file, jsonText(without(readJson<Catalog>(file)!, new Set(outdated))));
    }
  }
};
