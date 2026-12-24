// The work of making a language's words: `translate` asks a model for each
// pending string a chunk at a time and keeps what passes the checks as a
// draft, `review` has a model of another vendor translate each draft back
// and say whether a person would understand something different, `finish`
// runs the deterministic checks over the whole catalog, and `glossary` has
// one call word the product terms.  A string that came back and failed a
// check is asked again once with its errors quoted, then recorded as failed
// and left out, so it reads as English; a string that got no usable answer (a
// reply that is no JSON, or lacks its key) is not a failure of the string: it
// stays pending, asked once more, then left for the next run.
//
// What a review blocks is a confirmed change of meaning, nothing else.  A
// reading says `same` or `differs` and adds notes on style, which never
// block.  `same` ships the draft.  `differs` gets a second, independent
// reading, and the text is blocked only if that one also says `differs`
// (a string in `i18n/strict.json` is blocked by one): the translator then
// gets one retry with both reasons quoted, and a retry blocked the same way
// leaves the string in English, with the reasons in its state.  A text that
// passed is never taken away by a later text: a rewrite (a re-send for new
// glossary words, or the translator's polish of what the notes suggested) is
// read once, replaces the passed text only if it also reads `same`, and
// otherwise leaves the passed text shipped, with the reason as an objection.  Each chunk is on disk when the next call
// starts, so a stop, a crash or a rate limit loses at most the chunk in
// flight.  A rate limit is waited out in 5-minute sleeps up to 24 hours
// when `wait` is set; otherwise the run stops cleanly and a rerun resumes.
// Nothing here starts a process: models are passed in.

import { checkTranslation, pluralCategories } from "../../packages/client/src/catalogCheck.ts";
import type { Located } from "../../packages/client/src/catalogSource.ts";
import { PACKAGES } from "../i18n.ts";
import { answers } from "./hash.ts";
import { LANGUAGES } from "./languages.ts";
import { Awaiting, RateLimited, type Model } from "./models.ts";
import { screenProblems, type Labels } from "./screens.ts";
import { wrongRenderings } from "./wrongRenderings.ts";
import {
  glossaryPrompt,
  reviewPrompt,
  translatePrompt,
  type Check,
  type Item,
  type Target,
} from "./prompts.ts";
import {
  addUsage,
  labelsFor,
  clearFailed,
  catalogWords,
  countsOf,
  failuresOf,
  keepPassed,
  loadGlossary,
  loadKeep,
  loadStrict,
  loadTerms,
  markDone,
  markFailed,
  markPolished,
  markRetry,
  markReviewed,
  openProject,
  pendingOf,
  polishableOf,
  REFUSED,
  refusal,
  saveGlossary,
  saveProject,
  saveState,
  textOf,
  unreviewedOf,
  type Pkg,
  type Project,
} from "./state.ts";

/** What every step is told. */
export type Run = {
  readonly base: string;
  readonly lang: string;
  /** Strings per call. */
  readonly chunk: number;
  /** Sleep through a rate limit instead of stopping. */
  readonly wait: boolean;
  readonly sleep: (ms: number) => Promise<void>;
  readonly say: (line: string) => void;
  /** Clear the failures recorded for the current English first, quoting each reason in its next prompt. */
  readonly retryFailed: boolean;
  /** The model ids to record in the state: `default` for claude with no `--model`. */
  readonly ids: { readonly translate: string; readonly review: string };
};

/**
 * How a step ended: `stopped` says why it stopped early, and a rerun resumes;
 * `unanswered` counts strings no usable answer came for, which stay pending;
 * `awaiting` counts calls whose prompt waits in an exchange folder for its
 * reply (`exchangeModel`), whose strings stay as they were until a rerun.
 */
export type Outcome = {
  readonly stopped?: string;
  readonly unanswered?: number;
  readonly awaiting?: number;
};

/** Runs `step`, counting it in `waiting` when its model's reply hasn't come yet. */
const unlessAwaiting = async <T>(step: () => Promise<T>, waiting: { n: number }) => {
  try {
    return await step();
  } catch (e) {
    if (!(e instanceof Awaiting)) throw e;
    waiting.n++;
    return undefined;
  }
};

const outcomeOf = (unanswered: number, waiting: { n: number }): Outcome => ({
  ...(unanswered > 0 ? { unanswered } : {}),
  ...(waiting.n > 0 ? { awaiting: waiting.n } : {}),
});

const PAUSE = 5 * 60_000;
const LONGEST_WAIT = 24 * 60 * 60_000;

/** The language as a prompt names it. */
export const targetOf = (lang: string): Target => {
  const style = LANGUAGES[lang]?.style;
  return {
    tag: lang,
    name: LANGUAGES[lang]?.name ?? lang,
    categories: pluralCategories(lang),
    ...(style === undefined ? {} : { style }),
  };
};

/** The screens' labels as a prompt lists them, English name to label. */
const screensOf = (labels: Labels) =>
  Object.fromEntries(Object.entries(labels).map(([name, l]) => [name, l.label]));

const chunked = <T>(all: ReadonlyArray<T>, size: number): ReadonlyArray<ReadonlyArray<T>> =>
  Array.from({ length: Math.ceil(all.length / size) }, (_, i) =>
    all.slice(i * size, (i + 1) * size),
  );

// One run's calls, each waiting out a rate limit or giving up past 24 hours in all.
const caller = (run: Run) => {
  let waited = 0;
  return async (model: Model, prompt: string) => {
    for (;;) {
      try {
        return await model(prompt);
      } catch (e) {
        if (!(e instanceof RateLimited) || !run.wait || waited >= LONGEST_WAIT) throw e;
        run.say(`Rate limited (${e.message.slice(0, 100)}); waiting 5 minutes.`);
        await run.sleep(PAUSE);
        waited += PAUSE;
      }
    }
  };
};

/** The JSON object in a model's reply, which may sit in a code fence or have a line around it. */
const objectIn = (text: string): Record<string, unknown> | undefined => {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text)?.[1] ?? text;
  const from = fenced.indexOf("{");
  const to = fenced.lastIndexOf("}");
  try {
    const v: unknown = JSON.parse(fenced.slice(from, to + 1));
    return typeof v === "object" && v !== null && !Array.isArray(v)
      ? (v as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
};

/** What is wrong with `text` as the translation of `l`, without the key. */
export const wrongWith = (
  p: Project,
  pkg: Pkg,
  l: Located,
  text: string,
): ReadonlyArray<string> => {
  const found = [
    ...checkTranslation(p.lang, { [l.path]: l.leaf.text }, { [l.path]: text }, p.names[pkg]).map(
      (w) => (w.startsWith(`${l.path}: `) ? w.slice(l.path.length + 2) : w),
    ),
    ...screenProblems(l.leaf.text, text, labelsFor(p, pkg, l)),
    ...wrongRenderings(text, p.wrong, p.glossary),
  ];
  const { limit } = l.leaf;
  return limit !== undefined && text.length > limit
    ? [...found, `${text.length} characters, over its limit of ${limit}`]
    : found;
};

const itemOf = (p: Project, pkg: Pkg, l: Located): Item => {
  const prior = p.state[pkg][l.path]?.prior;
  return {
    key: l.path,
    text: l.leaf.text,
    note: l.leaf.note,
    ...(l.leaf.limit === undefined ? {} : { limit: l.leaf.limit }),
    ...(prior === undefined ? {} : { errors: [`a previous attempt was judged: ${prior}`] }),
  };
};

/** The prompt of each chunk of `pkg`'s pending strings, for a plan's size. */
export const translatePrompts = (
  p: Project,
  pkg: Pkg,
  chunk: number,
  glossary: Readonly<Record<string, string>>,
  keep: ReadonlyArray<string>,
): ReadonlyArray<string> =>
  chunked(pendingOf(p, pkg), chunk).map((c) =>
    translatePrompt(
      targetOf(p.lang),
      glossary,
      keep,
      c.map((l) => itemOf(p, pkg, l)),
      screensOf(p.labels),
      p.wrong,
    ),
  );

/** The prompt of each chunk of `pkg`'s translated strings a review has not passed. */
export const reviewPrompts = (
  p: Project,
  pkg: Pkg,
  chunk: number,
  glossary: Readonly<Record<string, string>>,
  keep: ReadonlyArray<string>,
): ReadonlyArray<string> =>
  chunked(unreviewedOf(p, pkg), chunk).map((c) =>
    reviewPrompt(targetOf(p.lang), glossary, keep, checksOf(p, pkg, c), screensOf(p.labels)),
  );

const checksOf = (p: Project, pkg: Pkg, c: ReadonlyArray<Located>): ReadonlyArray<Check> =>
  c.map((l) => ({
    key: l.path,
    text: l.leaf.text,
    note: l.leaf.note,
    ...(l.leaf.limit === undefined ? {} : { limit: l.leaf.limit }),
    translation: textOf(p, pkg, l)!,
  }));

// One chunk: ask, keep what passes, and ask once more for the rest, quoting the
// errors of what came back wrong.  A string that came back and failed the
// checks twice is failed; one that got no usable answer is not, and stays
// pending.  Returns how many got none.
const translateChunk = async (
  run: Run,
  call: ReturnType<typeof caller>,
  model: Model,
  p: Project,
  pkg: Pkg,
  chunk: ReadonlyArray<Located>,
  glossary: Readonly<Record<string, string>>,
  keep: ReadonlyArray<string>,
): Promise<number> => {
  const byKey = new Map(chunk.map((l) => [l.path, l]));
  const checked = new Map<string, number>();
  let todo: ReadonlyArray<Item> = chunk.map((l) => itemOf(p, pkg, l));
  for (let attempt = 0; attempt < 2 && todo.length > 0; attempt++) {
    const reply = await call(
      model,
      translatePrompt(targetOf(run.lang), glossary, keep, todo, screensOf(p.labels), p.wrong),
    );
    addUsage(p, "translate", reply.usage);
    const got = objectIn(reply.text) ?? {};
    const again: Array<Item> = [];
    for (const item of todo) {
      const l = byKey.get(item.key)!;
      const text = Object.hasOwn(got, item.key) ? got[item.key] : undefined;
      if (typeof text !== "string") {
        again.push(item);
        continue;
      }
      const errors = wrongWith(p, pkg, l, text);
      if (errors.length === 0) markDone(p, pkg, l, text);
      else if (checked.get(item.key) === 1) {
        const why = errors.join("; ").slice(0, 300);
        // A text that passed is never taken away by a later one that breaks the checks.
        if (answers(p.state[pkg][l.path], l.leaf) && p.words[pkg].has(l.path))
          keepPassed(p, pkg, l, `a re-send broke the checks: ${why}`);
        else markFailed(p, pkg, l, why);
      } else {
        checked.set(item.key, 1);
        again.push({ ...item, previous: text, errors });
      }
    }
    todo = again;
  }
  return todo.length;
};

// One chunk of passed translations the reader had notes on: the translator
// gets each with its notes, once, and answers with a better text or the same
// one.  A better text that passes the checks becomes a draft over the passed
// text, which stays shipped until a reading passes the draft.  An answer that
// never came leaves the string to be asked again; one that broke a check or
// changed nothing leaves the passed text as it is.
const polishChunk = async (
  run: Run,
  call: ReturnType<typeof caller>,
  model: Model,
  p: Project,
  pkg: Pkg,
  chunk: ReadonlyArray<Located>,
  glossary: Readonly<Record<string, string>>,
  keep: ReadonlyArray<string>,
): Promise<void> => {
  const items: ReadonlyArray<Item> = chunk.map((l) => ({
    ...itemOf(p, pkg, l),
    previous: p.words[pkg].get(l.path)!,
    notes: p.state[pkg][l.path]!.notes!,
  }));
  const reply = await call(
    model,
    translatePrompt(targetOf(run.lang), glossary, keep, items, screensOf(p.labels), p.wrong),
  );
  addUsage(p, "translate", reply.usage);
  const got = objectIn(reply.text) ?? {};
  for (const l of chunk) {
    const text = Object.hasOwn(got, l.path) ? got[l.path] : undefined;
    if (typeof text !== "string") continue;
    if (text === p.words[pkg].get(l.path) || wrongWith(p, pkg, l, text).length > 0)
      markPolished(p, pkg, l);
    else {
      markDone(p, pkg, l, text);
      markPolished(p, pkg, l);
    }
  }
};

/** Translates every pending string of the language with `model`, a chunk at a time, writing each chunk before the next call. */
export const translate = async (run: Run, model: Model): Promise<Outcome> => {
  if (loadGlossary(run.base, run.lang) === undefined)
    throw new Error(`no glossary for ${run.lang}: run pnpm i18n glossary ${run.lang} --run first`);
  const keep = loadKeep(run.base);
  const p = openProject(run.base, run.lang);
  const { glossary } = p;
  if (run.retryFailed) clearFailed(p);
  p.state.models.translate = run.ids.translate;
  const call = caller(run);
  let unanswered = 0;
  const waiting = { n: 0 };
  try {
    for (const pkg of PACKAGES) {
      const chunks = chunked(pendingOf(p, pkg), run.chunk);
      for (const [i, chunk] of chunks.entries()) {
        run.say(`${pkg}: chunk ${i + 1} of ${chunks.length} (${chunk.length} strings)`);
        try {
          unanswered +=
            (await unlessAwaiting(
              () => translateChunk(run, call, model, p, pkg, chunk, glossary, keep),
              waiting,
            )) ?? 0;
        } finally {
          saveProject(p, pkg);
        }
      }
    }
    for (const pkg of PACKAGES) {
      const chunks = chunked(polishableOf(p, pkg), run.chunk);
      for (const [i, chunk] of chunks.entries()) {
        run.say(`${pkg}: polish chunk ${i + 1} of ${chunks.length} (${chunk.length} strings)`);
        try {
          await unlessAwaiting(
            () => polishChunk(run, call, model, p, pkg, chunk, glossary, keep),
            waiting,
          );
        } finally {
          saveProject(p, pkg);
        }
      }
    }
  } catch (e) {
    if (e instanceof RateLimited) return { stopped: `rate limited: ${e.message.slice(0, 200)}` };
    throw e;
  }
  return outcomeOf(unanswered, waiting);
};

/** What a reading said of one text. */
type Verdict = {
  readonly back: string;
  readonly verdict: "same" | "differs";
  readonly why: string;
  readonly notes: string;
};

const verdictOf = (v: unknown): Verdict | undefined => {
  if (typeof v !== "object" || v === null) return undefined;
  const { verdict, back, why, notes } = v as Record<string, unknown>;
  if (verdict !== "same" && verdict !== "differs") return undefined;
  return {
    back: typeof back === "string" ? back : "",
    verdict,
    why: typeof why === "string" ? why : "",
    notes: typeof notes === "string" ? notes.trim() : "",
  };
};

/** What a reading that found a different meaning says, for the state and a retry's prompt. */
const reasonOf = (v: Verdict): string =>
  `${v.why === "" ? "a different meaning" : v.why} (read back as: ${v.back})`.slice(0, 250);

/**
 * Has `reviewer` read each draft back: `same` ships it with the reader's
 * notes, `differs` gets a second reading, and two block it, which sends the
 * string for its one retry, or, if that was the retry, leaves it in English.
 * A draft over a text that already passed is read once: only `same` replaces
 * the passed text.
 */
export const review = async (run: Run, reviewer: Model): Promise<Outcome> => {
  const keep = loadKeep(run.base);
  const strict = loadStrict(run.base);
  const p = openProject(run.base, run.lang);
  const { glossary } = p;
  if (run.retryFailed && clearFailed(p) > 0) saveState(p);
  p.state.models.review = run.ids.review;
  const call = caller(run);
  const waiting = { n: 0 };

  const read = async (pkg: Pkg, ls: ReadonlyArray<Located>, reading: 1 | 2) => {
    const reply = await call(
      reviewer,
      reviewPrompt(
        targetOf(run.lang),
        glossary,
        keep,
        checksOf(p, pkg, ls),
        screensOf(p.labels),
        reading,
      ),
    );
    addUsage(p, "review", reply.usage);
    const got = objectIn(reply.text);
    if (got === undefined) {
      run.say(`${pkg}: the review's reply was not one JSON object; its strings stay unreviewed`);
      return new Map<string, Verdict>();
    }
    return new Map(
      ls.flatMap((l) => {
        const v = verdictOf(got[l.path]);
        return v === undefined ? [] : [[l.path, v] as const];
      }),
    );
  };

  const reviewChunk = async (pkg: Pkg, chunk: ReadonlyArray<Located>) => {
    const first = await read(pkg, chunk, 1);
    const pass = (l: Located, v: Verdict, objection?: string) =>
      markReviewed(p, pkg, l, v, objection === undefined ? {} : { objection });
    const block = (l: Located, reasons: ReadonlyArray<string>) => {
      const e = p.state[pkg][l.path]!;
      if (e.retried === true)
        markFailed(p, pkg, l, `${e.refused ?? ""} // retried: ${refusal(reasons)}`);
      else markRetry(p, pkg, l, refusal(reasons));
    };
    const again: Array<Located> = [];
    for (const l of chunk) {
      const v = first.get(l.path);
      if (v === undefined) continue;
      if (v.verdict === "same") pass(l, v);
      else if (p.state[pkg][l.path]!.review === "ok") keepPassed(p, pkg, l, reasonOf(v));
      else if (strict.has(`${pkg}:${l.path}`)) block(l, [reasonOf(v)]);
      else again.push(l);
    }
    if (again.length === 0) return;
    const second = (await unlessAwaiting(() => read(pkg, again, 2), waiting)) ?? new Map();
    for (const l of again) {
      const v = second.get(l.path);
      if (v === undefined) continue;
      const earlier = reasonOf(first.get(l.path)!);
      if (v.verdict === "same") pass(l, v, earlier);
      else block(l, [earlier, reasonOf(v)]);
    }
  };

  try {
    for (const pkg of PACKAGES) {
      const chunks = chunked(unreviewedOf(p, pkg), run.chunk);
      for (const [i, chunk] of chunks.entries()) {
        run.say(`${pkg}: review chunk ${i + 1} of ${chunks.length} (${chunk.length} strings)`);
        try {
          await unlessAwaiting(() => reviewChunk(pkg, chunk), waiting);
        } finally {
          saveProject(p, pkg);
        }
      }
    }
  } catch (e) {
    if (e instanceof RateLimited) return { stopped: `rate limited: ${e.message.slice(0, 200)}` };
    throw e;
  }
  return outcomeOf(0, waiting);
};

/**
 * What a maintainer audits for a language, in English: each string shipped
 * with an objection (a reading found a different meaning that a second
 * didn't confirm, or that a rewrite of it didn't survive) and each left in
 * English after two readings blocked its text and its retry, with the
 * English, the shipped text and what the reader understood.
 */
export const auditOf = (p: Project): ReadonlyArray<string> => {
  const shipped: Array<string> = [];
  const kept: Array<string> = [];
  for (const pkg of PACKAGES)
    for (const l of p.source[pkg]) {
      const e = p.state[pkg][l.path];
      if (e === undefined) continue;
      if (e.objection !== undefined && e.review === "ok")
        shipped.push(
          `  ${pkg}.${l.path}: English «${l.leaf.text}», shipped «${p.words[pkg].get(l.path) ?? ""}»${e.back === undefined ? "" : `, read back as «${e.back}»`}; objection: ${e.objection}`,
        );
    }
  for (const pkg of PACKAGES)
    for (const [key, why] of failuresOf(p, pkg))
      if (why.includes(REFUSED))
        kept.push(
          `  ${pkg}.${key}: English «${p.source[pkg].find((l) => l.path === key)!.leaf.text}»; ${why}`,
        );
  return [
    `shipped with an objection: ${shipped.length}`,
    ...shipped,
    `kept in English after its readings and a retry: ${kept.length}`,
    ...kept,
  ];
};

/** The line a language's state comes to, per package, with each failure and the tokens. */
export const summaryOf = (p: Project): ReadonlyArray<string> => {
  const lines: Array<string> = [];
  for (const pkg of PACKAGES) {
    const c = countsOf(p, pkg);
    lines.push(
      `${pkg}: ${c.translated} of ${c.total} translated, ${c.reviewed} reviewed, ${c.failed} failed, ${c.pending} pending${c.waiting > 0 ? `, ${c.waiting} awaiting review` : ""}`,
    );
  }
  for (const pkg of PACKAGES)
    for (const [key, why] of failuresOf(p, pkg)) lines.push(`  failed ${pkg}.${key}: ${why}`);
  const { translate: t, review: r } = p.state.usage;
  lines.push(
    `tokens: translate ${t.input} in, ${t.output} out, ${t.calls} calls; review ${r.input} in, ${r.output} out, ${r.calls} calls`,
  );
  return lines;
};

/** Runs the deterministic checks over each package's whole catalog; a string that fails is removed and recorded as failed. Returns the summary. */
export const finish = (run: Pick<Run, "base" | "lang">): ReadonlyArray<string> => {
  const p = openProject(run.base, run.lang);
  for (const pkg of PACKAGES) {
    // Read once: marking a string failed removes only that string's words.
    const words = catalogWords(p, pkg);
    for (const l of p.source[pkg]) {
      const text = words.get(l.path);
      const wrong = text === undefined ? [] : wrongWith(p, pkg, l, text);
      if (wrong.length > 0) markFailed(p, pkg, l, wrong.join("; ").slice(0, 300));
    }
    saveProject(p, pkg);
  }
  return summaryOf(p);
};

/**
 * Has `model` word, in one call, each product term the language's glossary
 * lacks, and writes `i18n/glossary/<lang>.json`; every term asked must come
 * back non-empty.  A word already there is kept as it is, so an edit by hand
 * survives a later run, and a term no longer in `i18n/terms.json` is dropped.
 * A term whose meaning changed is worded again only once its word is deleted.
 */
export const makeGlossary = async (run: Run, model: Model): Promise<Outcome> => {
  const terms = loadTerms(run.base);
  const have = loadGlossary(run.base, run.lang) ?? {};
  const missing = Object.fromEntries(Object.entries(terms).filter(([t]) => have[t] === undefined));
  if (Object.keys(missing).length === 0) {
    if (Object.keys(have).some((t) => terms[t] === undefined))
      saveGlossary(
        run.base,
        run.lang,
        Object.fromEntries(Object.keys(terms).map((t) => [t, have[t]!])),
      );
    run.say(`The ${run.lang} glossary has every term; nothing to ask.`);
    return {};
  }
  const p = openProject(run.base, run.lang);
  p.state.models.translate = run.ids.translate;
  const call = caller(run);
  try {
    const reply = await call(
      model,
      glossaryPrompt(targetOf(run.lang), missing, loadKeep(run.base)),
    );
    addUsage(p, "translate", reply.usage);
    saveState(p);
    const got = objectIn(reply.text);
    const bad = Object.keys(missing).filter(
      (t) => typeof got?.[t] !== "string" || got[t].trim() === "",
    );
    if (got === undefined || bad.length > 0)
      throw new Error(
        `the glossary reply lacks ${bad.length > 0 ? bad.join(", ") : "a JSON object"}`,
      );
    saveGlossary(
      run.base,
      run.lang,
      Object.fromEntries(Object.keys(terms).map((t) => [t, have[t] ?? String(got[t]).trim()])),
    );
  } catch (e) {
    if (e instanceof Awaiting) return { awaiting: 1 };
    if (e instanceof RateLimited) return { stopped: `rate limited: ${e.message.slice(0, 200)}` };
    throw e;
  }
  return {};
};
