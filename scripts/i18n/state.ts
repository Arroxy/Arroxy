// What the translation script knows about one language, on disk and in
// memory.  The words are `packages/<pkg>/src/locales/<lang>.json`, plain
// nested text in English's shape holding only the strings whose translation
// passed a review (the read-back blocks a text only when two readings both
// find a different meaning, or one for a strict string), and `finish` runs the checks over the whole file
// again.  A string that failed, or whose translation waits for
// its review, is absent, so it reads as English; so is a string made only of
// names (`names.ts`), which is never translated.  A translation waiting for its
// review is the entry's `draft`, in the state, so it ships when it passes and
// never before; a text already passed stays shipped while a rewrite of it
// (a re-send for new glossary words, a polish) waits, and only a rewrite
// that also passes replaces it.  The record of the work is
// `i18n/state/<lang>.json`: per package and dotted key, the hash of the
// English string the translation answers (its text, note and limit) and the
// glossary's words for the terms that English uses, whether a review passed
// it with what the reader understood and noted, or why it failed; and the
// model ids used (the tokens spent are the checkout's own, `usageFile`).  A
// note-only edit to English leaves a passed string passed (`hash.ts`).  A key is pending when its English or one of its terms' words differs
// from what it answers, when its translation writes a term another way
// (`wrongRenderings.ts`), or when it is neither translated nor failed for them,
// so a string that failed is not tried again until its English or its terms
// change (or a run is told to retry failures): a glossary edit sends again
// exactly the strings that use the edited term.  A translation that no
// longer answers its English or its terms is dropped at the next save, and
// reads as English until a run translates it again; before that save the old
// words stay in the catalog where they still can (`check.ts`), and no release
// ships them.  Files are written to a temporary name unique to the process and
// renamed, so a stop never leaves half a file.

import { randomBytes } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { entries, literalsOf, type Catalog } from "../../packages/client/src/catalogCheck.ts";
import { leaves, type Located, type Source } from "../../packages/client/src/catalogSource.ts";
import { jsonText, localesOf, PACKAGES } from "../i18n.ts";
import { answers, hashOf, meaningOf } from "./hash.ts";
import { isNameOnly } from "./names.ts";
import { loadScreens, namesLabeled, type Labels, screenProblems, settingNames } from "./screens.ts";
import { loadWrong, wrongRenderings } from "./wrongRenderings.ts";

export { hashOf, meaningOf };

export type Pkg = (typeof PACKAGES)[number];

/** Tokens spent and calls made. */
export type Usage = { input: number; output: number; calls: number };

/** What a review read in a translation: what it understood, and what it would change that doesn't alter the meaning. */
export type Reading = { back: string; notes: string };

/** What is recorded of one string. */
export type Entry = {
  hash: string;
  /** The hash of the English text and limit alone (`meaningOf`): a passed translation answers a changed note. */
  meaning?: string;
  /** The glossary's word for each term the English uses, as it was translated; none when it uses none. */
  terms?: Record<string, string>;
  /** A review passed the string's shipped translation, the text in the catalog. */
  review?: "ok";
  /** A translation waiting for its review: it ships when it passes, and never before. */
  draft?: string;
  failed?: string;
  /** Why the string failed before a run was told to retry failures; quoted in its next prompt. */
  prior?: string;
  /**
   * Why an earlier text of this string was refused (a reading, a check or a
   * glossary word).  A newer refusal of a string with no passed text replaces
   * it; a re-send refused over a passed text records `objection` and leaves it.
   * While the English text and limit stay the same a retry, a re-send and a
   * text that passes all keep it, so whoever reads the state sees what the
   * texts before the passed one got wrong; only a retry refused again reads it
   * back, into `failed`.  Recording a text for changed English drops it.
   */
  refused?: string;
  /** The next text of this string is its one retry after two readings refused the last. */
  retry?: true;
  /** The draft is that retry. */
  retried?: true;
  /** What the review's reader understood the shipped text to say. */
  back?: string;
  /** What the reader would change without altering the meaning; sent to the translator once. */
  notes?: string;
  /** The notes were sent: a rewrite was tried, and passed or not. */
  polished?: true;
  /** The shipped text passed though a reading found a different meaning in it or in a rewrite of it. */
  objection?: string;
};

export type State = Record<Pkg, Record<string, Entry>> & {
  usage: { translate: Usage; review: Usage };
  /** The model ids last used, `default` for claude with no `--model`. */
  models: { translate?: string; review?: string };
  /**
   * The glossary the strings answer whose entry records no terms, written
   * before terms were recorded: taken from the glossary when a state without
   * it is first opened.
   */
  glossary?: Record<string, string>;
};

/** One language's work in memory. */
export type Project = {
  readonly base: string;
  readonly lang: string;
  /** The strings to translate: every string but those made only of names. */
  readonly source: Record<Pkg, ReadonlyArray<Located>>;
  /** The strings made only of names, by dotted key, which stay English. */
  readonly names: Record<Pkg, ReadonlySet<string>>;
  /** Translations by dotted key, as they are in the file plus what a run added. */
  readonly words: Record<Pkg, Map<string, string>>;
  readonly state: State;
  /** The language's glossary now, term to word, `i18n/glossary/<lang>.json`; empty before `glossary` has made it. */
  readonly glossary: Readonly<Record<string, string>>;
  /** Each screen's label in the language, by its English name, for the screens whose label is translated (`screens.ts`), with where the label is, `Screen.label`, and the keys of the strings that are the screen's name, `Screen.names`. */
  readonly labels: Readonly<
    Record<string, Labels[string] & { readonly at: string; readonly names: ReadonlyArray<string> }>
  >;
  /** The renderings each term must not be written as, `i18n/wrong/<lang>.json` (`wrongRenderings.ts`). */
  readonly wrong: Readonly<Record<string, ReadonlyArray<string>>>;
};

const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The glossary's word for each of its terms that `text` uses, in any case,
 * singular or plural whichever the term is written in ("subtitles" is used by
 * "a subtitle", "entry" by "entries"); a term inside another word, or in a
 * placeholder, select option or other ICU syntax, is no use of it.  A term
 * written inside a longer one is a use of the longer one only, so a word with
 * two senses can be two terms ("sound track" is no use of "track").  A screen
 * of `labels` is a term too, its label its word, used where `text` names it
 * (`namesScreen`, or a string that is its name: `Screen.names`).
 */
export const termsOf = (
  text: string,
  glossary: Readonly<Record<string, string>>,
  labels: Labels = {},
): Record<string, string> => {
  // Longest first; each use found is blanked out before shorter terms look.
  let words = literalsOf(text) ?? text;
  const used = new Set<string>();
  for (const term of Object.keys(glossary).toSorted((a, b) => b.length - a.length)) {
    if (labels[term] !== undefined) continue;
    const forms = /[^aeiou]y$/i.test(term)
      ? `${escaped(term.slice(0, -1))}(?:y|ies)`
      : `${escaped(/[^s]s$/i.test(term) ? term.slice(0, -1) : term)}(?:e?s)?`;
    const use = new RegExp(`(?<![\\p{L}\\p{N}])${forms}(?![\\p{L}\\p{N}])`, "giu");
    if (!use.test(words)) continue;
    used.add(term);
    words = words.replace(use, (w) => " ".repeat(w.length));
  }
  return Object.fromEntries(
    Object.entries({
      ...glossary,
      ...Object.fromEntries(Object.entries(labels).map(([n, l]) => [n, l.label])),
    }).filter(([term]) =>
      labels[term] !== undefined ? namesLabeled(text, term, labels) : used.has(term),
    ),
  );
};

const recorded = (terms: Record<string, string>) =>
  Object.keys(terms).length === 0 ? {} : { terms };

export const stateFile = (base: string, lang: string) =>
  path.join(base, "i18n", "state", `${lang}.json`);

/**
 * Where the tokens a checkout spent on `lang` are kept, in the ignored `.dev`
 * folder: every run changes them, so committed they made each language's
 * branches conflict.  A checkout without the file starts from a count still
 * recorded in the state file, then from nothing.
 */
export const usageFile = (base: string, lang: string) =>
  path.join(base, ".dev", "i18n-usage", `${lang}.json`);
/** A language's catalog in `pkg`. */
export const wordsFile = (base: string, pkg: Pkg, lang: string) =>
  path.join(localesOf(pkg, base), `${lang}.json`);

/** Writes `text` to `file` through a temporary file and a rename. */
export const writeAtomic = (file: string, text: string) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  fs.writeFileSync(temp, text);
  fs.renameSync(temp, file);
};

/** What `file` holds, or undefined without the file. */
export const readJson = <T>(file: string): T | undefined =>
  fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, "utf8")) as T) : undefined;

const none = (): Usage => ({ input: 0, output: 0, calls: 0 });

/** Opens `lang`'s work under `base`: the English sources, what is recorded and the translations on disk; keys English no longer has are dropped. */
export const openProject = (base: string, lang: string): Project => {
  const saved = readJson<Partial<State>>(stateFile(base, lang));
  const keep = loadKeep(base);
  const source = {} as Record<Pkg, ReadonlyArray<Located>>;
  const names = {} as Record<Pkg, ReadonlySet<string>>;
  const words = {} as Record<Pkg, Map<string, string>>;
  const state = {} as State;
  for (const pkg of PACKAGES) {
    const english = JSON.parse(
      fs.readFileSync(path.join(localesOf(pkg, base), "en.source.json"), "utf8"),
    ) as Source;
    const all = leaves(english);
    names[pkg] = new Set(all.filter((l) => isNameOnly(l.leaf.text, keep)).map((l) => l.path));
    source[pkg] = all.filter((l) => !names[pkg].has(l.path));
    const known = new Set(source[pkg].map((l) => l.path));
    state[pkg] = Object.fromEntries(
      Object.entries(saved?.[pkg] ?? {}).filter(([k]) => known.has(k)),
    );
    const file = readJson<Catalog>(wordsFile(base, pkg, lang));
    words[pkg] = new Map(
      (file === undefined ? [] : entries(file))
        .filter((e) => known.has(e.path))
        .map((e) => [e.path, e.text]),
    );
    // A text in the file that no review passed is no shipped text: one that
    // answers its English waits for its review as a draft, any other goes.
    for (const l of source[pkg]) {
      const e = state[pkg][l.path];
      if (e === undefined) continue;
      if (e.hash === hashOf(l.leaf) && e.meaning === undefined) e.meaning = meaningOf(l.leaf);
      if (e.failed !== undefined && e.refused === undefined) e.refused = e.failed;
      if (e.review === "ok" && e.hash !== hashOf(l.leaf) && answers(e, l.leaf))
        e.hash = hashOf(l.leaf);
      const text = words[pkg].get(l.path);
      if (text === undefined || e.review === "ok") continue;
      words[pkg].delete(l.path);
      if (e.hash === hashOf(l.leaf) && e.failed === undefined && e.draft === undefined)
        e.draft = text;
    }
  }
  const spent = readJson<State["usage"]>(usageFile(base, lang)) ?? saved?.usage;
  state.usage = {
    translate: { ...none(), ...spent?.translate },
    review: { ...none(), ...spent?.review },
  };
  state.models = { ...saved?.models };
  const file = loadGlossary(base, lang);
  const glossary = file ?? {};
  // Before the language has a glossary, its strings answer none yet: no baseline.
  const baseline = saved?.glossary ?? file;
  if (baseline !== undefined) state.glossary = { ...baseline };
  // A shipped translation that writes a term another way is sent again, its
  // reason quoted as a retried failure's is, so every run asks the same; a
  // screen's label is one of them, so this comes before the labels are taken.
  const wrong = loadWrong(base, lang);
  for (const pkg of PACKAGES)
    for (const l of source[pkg]) {
      const text = words[pkg].get(l.path);
      if (text === undefined) continue;
      const why = wrongRenderings(text, wrong, glossary);
      if (why.length === 0) continue;
      words[pkg].delete(l.path);
      const refused = why.join("; ");
      state[pkg][l.path] = { hash: "", meaning: meaningOf(l.leaf), prior: refused, refused };
    }
  const labels: Record<string, Project["labels"][string]> = {};
  const settings = settingNames(source.client.map((l) => ({ path: l.path, text: l.leaf.text })));
  for (const [name, screen] of Object.entries(loadScreens(base))) {
    const [pkg, key] = screen.label.split(":") as [Pkg, string];
    const label = words[pkg]?.get(key);
    if (label !== undefined)
      labels[name] = {
        label,
        everyday: screen.everyday === true,
        settings,
        at: screen.label,
        names: screen.names ?? [],
      };
  }
  return { base, lang, source, names, words, state, glossary, labels, wrong };
};

/** The screens' labels `l` can name: every one but its own, since a label names no screen though its English is the screen's name ("Explore"); `named` on the one `l` is the name of. */
export const labelsFor = (p: Project, pkg: Pkg, l: Located): Labels =>
  Object.fromEntries(
    Object.entries(p.labels)
      .filter(([, s]) => s.at !== `${pkg}:${l.path}`)
      .map(([name, s]) => [name, { ...s, named: s.names.includes(`${pkg}:${l.path}`) }]),
  );

const termsAt = (p: Project, pkg: Pkg, l: Located) =>
  termsOf(l.leaf.text, p.glossary, labelsFor(p, pkg, l));

const answersEnglish = (p: Project, pkg: Pkg, l: Located) => answers(p.state[pkg][l.path], l.leaf);

const isCurrent = (p: Project, pkg: Pkg, l: Located) => {
  const e = p.state[pkg][l.path];
  if (!answers(e, l.leaf)) return false;
  const was = e!.terms ?? p.state.glossary ?? p.glossary;
  const labels = labelsFor(p, pkg, l);
  const text = e!.draft ?? p.words[pkg].get(l.path);
  // A screen the string was never recorded to name (a list of names that grew)
  // is no change when the text already writes its label.
  const writesLabel = (t: string) =>
    was[t] === undefined &&
    labels[t] !== undefined &&
    text !== undefined &&
    screenProblems(l.leaf.text, text, { [t]: labels[t]! }).length === 0;
  return Object.entries(termsAt(p, pkg, l)).every(([t, w]) => was[t] === w || writesLabel(t));
};

/** The strings of `pkg` still to translate, in key order. */
export const pendingOf = (p: Project, pkg: Pkg): ReadonlyArray<Located> =>
  p.source[pkg].filter((l) => {
    if (!isCurrent(p, pkg, l)) return true;
    const e = p.state[pkg][l.path]!;
    return !p.words[pkg].has(l.path) && e.draft === undefined && e.failed === undefined;
  });

/** The strings of `pkg` whose translation waits for its review, in key order. */
export const unreviewedOf = (p: Project, pkg: Pkg): ReadonlyArray<Located> =>
  p.source[pkg].filter(
    (l) =>
      answersEnglish(p, pkg, l) &&
      p.state[pkg][l.path]!.draft !== undefined &&
      p.state[pkg][l.path]!.failed === undefined,
  );

/** The strings of `pkg` with a passed translation that its review had notes on and that was not yet rewritten, with nothing waiting. */
export const polishableOf = (p: Project, pkg: Pkg): ReadonlyArray<Located> =>
  p.source[pkg].filter((l) => {
    const e = p.state[pkg][l.path];
    return (
      answersEnglish(p, pkg, l) &&
      e?.review === "ok" &&
      p.words[pkg].has(l.path) &&
      e.draft === undefined &&
      e.polished === undefined &&
      (e.notes ?? "") !== ""
    );
  });

/** The text waiting for its review, or the shipped one when nothing waits. */
export const textOf = (p: Project, pkg: Pkg, l: Located): string | undefined =>
  p.state[pkg][l.path]?.draft ?? p.words[pkg].get(l.path);

/**
 * Records `text` as the translation of a string, waiting for its review.  A
 * passed text of the same English stays shipped until a review passes this
 * one: a re-send for other glossary words, a rewrite, never takes it away.
 */
export const markDone = (p: Project, pkg: Pkg, l: Located, text: string) => {
  const old = p.state[pkg][l.path];
  const same = old?.meaning === meaningOf(l.leaf);
  const passed = same && old.review === "ok" && p.words[pkg].has(l.path);
  const { terms: _terms, draft: _draft, retry: _retry, ...rest } = passed ? old : ({} as Entry);
  p.state[pkg][l.path] = {
    ...rest,
    hash: hashOf(l.leaf),
    meaning: meaningOf(l.leaf),
    ...recorded(termsAt(p, pkg, l)),
    ...(same && old.refused !== undefined ? { refused: old.refused } : {}),
    ...(same && old.retry ? { retried: true as const } : {}),
    draft: text,
  };
};

/** Records a string as failed for its current English, and removes any translation of it. */
export const markFailed = (p: Project, pkg: Pkg, l: Located, why: string) => {
  p.words[pkg].delete(l.path);
  p.state[pkg][l.path] = {
    hash: hashOf(l.leaf),
    meaning: meaningOf(l.leaf),
    ...recorded(termsAt(p, pkg, l)),
    failed: why.slice(0, 600),
    refused: why.slice(0, 600),
  };
};

/** What a recorded reason starts with when two readings found a different meaning. */
export const REFUSED = "read as a different meaning";

/** The readings' reasons, as a string quotes them: why the first, and why the second, found a different meaning. */
export const refusal = (reasons: ReadonlyArray<string>): string =>
  `${REFUSED}: ${reasons.join(" / ")}`;

/**
 * Sends a string again after two readings refused its text: it has no
 * translation, the reasons are quoted in its next prompt, and the next text
 * is its one retry.
 */
export const markRetry = (p: Project, pkg: Pkg, l: Located, why: string) => {
  p.words[pkg].delete(l.path);
  p.state[pkg][l.path] = {
    hash: "",
    meaning: meaningOf(l.leaf),
    prior: why,
    refused: why,
    retry: true,
  };
};

/**
 * Drops the text waiting for its review, keeping the passed one shipped;
 * `objection` says why the new one was refused.  The string counts as settled
 * for the glossary as it is now: it is not sent again until a term changes
 * once more, and the objection is what the audit lists.
 */
export const keepPassed = (p: Project, pkg: Pkg, l: Located, objection: string) => {
  const { draft: _draft, terms: _terms, ...e } = p.state[pkg][l.path]!;
  p.state[pkg][l.path] = {
    ...e,
    ...recorded(termsAt(p, pkg, l)),
    objection: objection.slice(0, 400),
  };
};

/** Records that a shipped text's notes were sent to the translator, whatever came back. */
export const markPolished = (p: Project, pkg: Pkg, l: Located) => {
  p.state[pkg][l.path] = { ...p.state[pkg][l.path]!, polished: true };
};

/**
 * Clears every failure recorded for a string's current English, so its
 * strings are pending again; each keeps its reason as `prior`, which its next
 * prompt quotes.  Returns how many were cleared.
 */
export const clearFailed = (p: Project): number => {
  let cleared = 0;
  for (const pkg of PACKAGES)
    for (const l of p.source[pkg]) {
      const e = p.state[pkg][l.path];
      if (e?.failed === undefined || !isCurrent(p, pkg, l)) continue;
      p.state[pkg][l.path] = {
        hash: "",
        meaning: meaningOf(l.leaf),
        prior: e.failed,
        refused: e.failed,
      };
      cleared++;
    }
  return cleared;
};

/**
 * Records that a review passed the string's text waiting for it, which now
 * ships, with what the reader understood and noted; `objection` says that one
 * reading found a different meaning that a second didn't confirm.
 */
export const markReviewed = (
  p: Project,
  pkg: Pkg,
  l: Located,
  read: Reading,
  o: { objection?: string } = {},
) => {
  const old = p.state[pkg][l.path];
  const text = old?.draft ?? p.words[pkg].get(l.path);
  if (text !== undefined) p.words[pkg].set(l.path, text);
  // The terms the text was written under, not the glossary of the moment it passed.
  const terms =
    old?.hash === hashOf(l.leaf)
      ? old.terms === undefined
        ? {}
        : { terms: old.terms }
      : recorded(termsAt(p, pkg, l));
  p.state[pkg][l.path] = {
    hash: hashOf(l.leaf),
    meaning: meaningOf(l.leaf),
    ...terms,
    review: "ok",
    back: read.back.slice(0, 300),
    ...(read.notes === "" ? {} : { notes: read.notes.slice(0, 300) }),
    ...(old?.refused === undefined ? {} : { refused: old.refused }),
    ...(o.objection === undefined ? {} : { objection: o.objection.slice(0, 400) }),
    ...(old?.polished === true ? { polished: true as const } : {}),
  };
};

/** Adds one call's tokens to the language's total for `kind`. */
export const addUsage = (
  p: Project,
  kind: "translate" | "review",
  used: { input: number; output: number },
) => {
  const u = p.state.usage[kind];
  u.input += used.input;
  u.output += used.output;
  u.calls += 1;
};

/** The translations of `pkg` that answer their string's current English, nested in English's order. */
export const catalogOf = (p: Project, pkg: Pkg): Catalog => {
  const out: Record<string, unknown> = {};
  for (const l of p.source[pkg]) {
    const text = p.words[pkg].get(l.path);
    if (text === undefined || p.state[pkg][l.path]?.review !== "ok" || !answersEnglish(p, pkg, l))
      continue;
    const parts = l.path.split(".");
    let at = out;
    for (const part of parts.slice(0, -1)) at = (at[part] ??= {}) as Record<string, unknown>;
    at[parts.at(-1)!] = text;
  }
  return out as Catalog;
};

/** The translations of `pkg` that answer their string's current English, by dotted key. */
export const catalogWords = (p: Project, pkg: Pkg): ReadonlyMap<string, string> =>
  new Map(entries(catalogOf(p, pkg)).map((e) => [e.path, e.text]));

/** The strings of `pkg` that failed for their current English, with why. */
export const failuresOf = (p: Project, pkg: Pkg): ReadonlyArray<readonly [string, string]> =>
  p.source[pkg].flatMap((l) => {
    const e = p.state[pkg][l.path];
    return isCurrent(p, pkg, l) && e?.failed !== undefined ? [[l.path, e.failed] as const] : [];
  });

/** Writes the state file atomically, without the tokens spent, which go to the checkout's ledger (`usageFile`). */
export const saveState = (p: Project) => {
  const { usage, ...recorded } = p.state;
  writeAtomic(usageFile(p.base, p.lang), jsonText(usage));
  writeAtomic(stateFile(p.base, p.lang), jsonText(recorded));
};

/** Writes `pkg`'s translation file and the state, each atomically; a translation of changed English is dropped first. */
export const saveProject = (p: Project, pkg: Pkg) => {
  const current = catalogOf(p, pkg);
  const keep = new Set(entries(current).map((e) => e.path));
  for (const k of p.words[pkg].keys()) if (!keep.has(k)) p.words[pkg].delete(k);
  writeAtomic(wordsFile(p.base, pkg, p.lang), jsonText(current));
  saveState(p);
};

/** How much of `pkg` is done, for the current English. */
export const countsOf = (p: Project, pkg: Pkg) => {
  const now = p.source[pkg].filter((l) => isCurrent(p, pkg, l));
  return {
    total: p.source[pkg].length,
    translated: p.source[pkg].filter(
      (l) =>
        p.words[pkg].has(l.path) &&
        p.state[pkg][l.path]?.review === "ok" &&
        answersEnglish(p, pkg, l),
    ).length,
    reviewed: now.filter((l) => p.state[pkg][l.path]?.review === "ok").length,
    waiting: unreviewedOf(p, pkg).length,
    failed: now.filter((l) => p.state[pkg][l.path]?.failed !== undefined).length,
    pending: pendingOf(p, pkg).length,
  };
};

const inputs = (base: string, name: string) => path.join(base, "i18n", name);

/** The names that are never translated, `i18n/keep.json`. */
export const loadKeep = (base: string): ReadonlyArray<string> =>
  readJson<Array<string>>(inputs(base, "keep.json")) ?? [];

/**
 * The strings of irreversible actions, `i18n/strict.json`, as `<package>:<dotted key>`:
 * for these a single reading that finds a different meaning blocks the text.
 */
export const loadStrict = (base: string): ReadonlySet<string> =>
  new Set(readJson<Array<string>>(inputs(base, "strict.json")) ?? []);

/** The product terms with a line of meaning, `i18n/terms.json`. */
export const loadTerms = (base: string): Readonly<Record<string, string>> =>
  readJson<Record<string, string>>(inputs(base, "terms.json")) ?? {};

/** A language's glossary, term to translation, or undefined before `glossary` has made it. */
export const loadGlossary = (
  base: string,
  lang: string,
): Readonly<Record<string, string>> | undefined =>
  readJson<Record<string, string>>(path.join(inputs(base, "glossary"), `${lang}.json`));

/** Writes a language's glossary. */
export const saveGlossary = (
  base: string,
  lang: string,
  glossary: Readonly<Record<string, string>>,
) => writeAtomic(path.join(inputs(base, "glossary"), `${lang}.json`), jsonText(glossary));
