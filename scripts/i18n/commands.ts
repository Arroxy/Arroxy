// The translation commands behind `pnpm i18n`: `status`, `glossary`,
// `translate`, `review`, `finish` and `all`.  A command that would call a
// model or write translations prints its plan (what is pending, in how many
// chunks, about how many tokens: characters / 3) and stops, calling nothing,
// unless `--run` is given; `--run` is refused under CI, since the script runs
// on the maintainer's machine only.  With `--exchange <dir>` no model is
// called: each prompt is written to the folder for something else to answer,
// such as an agent's session running many at once on any provider, and the
// same command run again uses the replies (`exchangeModel`); a reply it
// can't use stays and is read again, so it is rewritten or deleted.  The
// process, the clock and the output are injected, so a test runs every
// command with fakes.

import { parseArgs } from "node:util";
import { LANGUAGES } from "./languages.ts";
import { claudeModel, codexModel, exchangeModel, type Spawn } from "./models.ts";
import { glossaryPrompt } from "./prompts.ts";
import {
  clearFailed,
  countsOf,
  loadGlossary,
  loadKeep,
  loadTerms,
  openProject,
  type Project,
} from "./state.ts";
import { PACKAGES } from "../i18n.ts";
import { Locked, withLock } from "./lock.ts";
import {
  auditOf,
  finish,
  makeGlossary,
  review,
  reviewPrompts,
  summaryOf,
  targetOf,
  translate,
  translatePrompts,
  type Outcome,
  type Run,
} from "./translate.ts";

/** The exit code of a run that did not finish its work: a rate limit it didn't wait out, a refusal, a held lock, strings left unanswered. */
export const STOPPED = 3;

/** What the commands are given from outside. */
export type Deps = {
  readonly base: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly spawn: Spawn;
  readonly sleep: (ms: number) => Promise<void>;
  readonly say: (line: string) => void;
};

export const USAGE = [
  "usage: pnpm i18n <command> [language] [flags]",
  "  build                 write each package's en.json from its source, and take out of the catalogs the",
  "                        translations a changed English text has left behind",
  "  check [--release]     check the sources, the en.json files and the catalogs, and count the texts that wait",
  "                        for a translation; with --release, refuse them",
  "  status [lang]         what is translated, reviewed, failed and pending, and the tokens spent; with a language,",
  "                        also every string shipped with an objection or kept in English after two readings",
  "  glossary <lang>       have claude word the product terms (i18n/terms.json) the language's glossary lacks",
  "  translate <lang>      have claude translate the pending strings, a chunk at a time",
  "  review <lang>         have codex translate each draft back and say whether it means the same (needs --review-model)",
  "  finish <lang>         run the deterministic checks and remove what fails",
  "  all <lang>            translate, review, then the retries and polishes the review asked for, review, finish",
  "flags: --run (without it a command only prints its plan), --model <id> (claude), --review-model <id>,",
  "  --retry-failed (translate, review: try the strings that failed again, quoting why they were refused),",
  "  --chunk <n> (strings per call, 40), --no-wait (stop at a rate limit instead of sleeping through it),",
  "  --exchange <dir> (call no model: write each prompt to <dir>/<role>-<hash>.prompt.md for something else,",
  "  such as an agent's session, to answer in <same>.reply.md, then run the same command again to use the replies)",
  `languages: ${Object.keys(LANGUAGES).join(" ")}`,
].join("\n");

const tokens = (prompts: ReadonlyArray<string>) =>
  Math.ceil(prompts.reduce((n, s) => n + s.length, 0) / 3);

const planOf = (
  what: string,
  p: Project,
  chunk: number,
  prompts: (pkg: (typeof PACKAGES)[number]) => ReadonlyArray<string>,
  count: (pkg: (typeof PACKAGES)[number]) => number,
): ReadonlyArray<string> => {
  const all = PACKAGES.map((pkg) => prompts(pkg));
  return [
    `${what} ${p.lang} (${LANGUAGES[p.lang]!.name}):`,
    ...PACKAGES.map(
      (pkg, i) => `  ${pkg}: ${count(pkg)} strings, ${all[i]!.length} chunks of up to ${chunk}`,
    ),
    `  about ${tokens(all.flat())} tokens in (characters / 3)`,
  ];
};

const plan = (
  command: string,
  d: Deps,
  lang: string,
  chunk: number,
  retryFailed: boolean,
): ReadonlyArray<string> => {
  const p = openProject(d.base, lang);
  if (retryFailed) clearFailed(p);
  const glossary = loadGlossary(d.base, lang);
  const keep = loadKeep(d.base);
  const lines: Array<string> = [];
  if (command === "glossary") {
    const missing = Object.fromEntries(
      Object.entries(loadTerms(d.base)).filter(([t]) => glossary?.[t] === undefined),
    );
    const prompt = glossaryPrompt(targetOf(lang), missing, keep);
    lines.push(
      Object.keys(missing).length === 0
        ? `glossary ${lang} (${LANGUAGES[lang]!.name}): has every term, no call`
        : `glossary ${lang} (${LANGUAGES[lang]!.name}): one call for ${Object.keys(missing).length} terms, about ${tokens([prompt])} tokens in (characters / 3), writes i18n/glossary/${lang}.json`,
    );
  }
  if (command === "translate" || command === "all") {
    lines.push(
      ...planOf(
        "translate",
        p,
        chunk,
        (pkg) => translatePrompts(p, pkg, chunk, p.glossary, keep),
        (pkg) => countsOf(p, pkg).pending,
      ),
    );
    if (glossary === undefined)
      lines.push(`  no glossary yet: run pnpm i18n glossary ${lang} --run first`);
  }
  if (command === "review" || command === "all")
    lines.push(
      ...planOf(
        "review",
        p,
        chunk,
        (pkg) => reviewPrompts(p, pkg, chunk, p.glossary, keep),
        (pkg) => countsOf(p, pkg).waiting,
      ),
    );
  if (command === "all")
    lines.push("review and finish above count what is translated now; translate adds to it");
  if (command === "finish" || command === "all")
    lines.push(
      `finish ${lang}: would check ${PACKAGES.reduce((n, pkg) => n + countsOf(p, pkg).translated, 0)} translated strings and remove the ones that fail`,
    );
  return lines;
};

const status = (d: Deps, only?: string) => {
  d.say(
    "language  client       renderer     core         reviewed  waiting  failed  pending  tokens (translate, review)",
  );
  for (const lang of only === undefined ? Object.keys(LANGUAGES) : [only]) {
    const p = openProject(d.base, lang);
    const c = PACKAGES.map((pkg) => countsOf(p, pkg));
    const sum = (k: "reviewed" | "waiting" | "failed" | "pending") =>
      c.reduce((n, x) => n + x[k], 0);
    const { translate: t, review: r } = p.state.usage;
    d.say(
      [
        lang.padEnd(10),
        ...c.map((x) => `${x.translated}/${x.total}`.padEnd(13)),
        String(sum("reviewed")).padEnd(10),
        String(sum("waiting")).padEnd(9),
        String(sum("failed")).padEnd(8),
        String(sum("pending")).padEnd(9),
        `${t.input + t.output}, ${r.input + r.output}`,
      ].join(""),
    );
  }
  if (only !== undefined) for (const line of auditOf(openProject(d.base, only))) d.say(line);
};

/** Runs one command line; returns the process's exit code. */
export const main = async (argv: ReadonlyArray<string>, d: Deps): Promise<number> => {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      allowNegative: true,
      options: {
        run: { type: "boolean" },
        wait: { type: "boolean" },
        model: { type: "string" },
        "review-model": { type: "string" },
        chunk: { type: "string" },
        "retry-failed": { type: "boolean" },
        exchange: { type: "string" },
      },
    });
  } catch (e) {
    d.say(`${(e as Error).message}\n${USAGE}`);
    return 2;
  }
  const { values, positionals } = parsed;
  const [command, lang] = positionals;
  if (command === "status" && (lang === undefined || lang in LANGUAGES)) {
    status(d, lang);
    return 0;
  }
  const commands = ["glossary", "translate", "review", "finish", "all"];
  if (
    command === undefined ||
    !commands.includes(command) ||
    lang === undefined ||
    !(lang in LANGUAGES)
  ) {
    d.say(USAGE);
    return 2;
  }
  const chunk = values.chunk === undefined ? 40 : Number(values.chunk);
  if (!Number.isInteger(chunk) || chunk < 1) {
    d.say("--chunk takes a whole number of strings, 1 or more");
    return 2;
  }
  if (values.run !== true) {
    for (const line of plan(command, d, lang, chunk, values["retry-failed"] === true)) d.say(line);
    d.say("This was a plan: no model was called and nothing was written. Add --run to do it.");
    return 0;
  }
  if (d.env["CI"] !== undefined && d.env["CI"] !== "") {
    d.say("refusing to run under CI: the translation script runs on the maintainer's machine only");
    return STOPPED;
  }
  const reviewModel = values["review-model"];
  if (
    (command === "review" || command === "all") &&
    (reviewModel === undefined || reviewModel === "")
  ) {
    d.say("review needs --review-model <id>: no default is chosen for it");
    return 2;
  }
  const run: Run = {
    base: d.base,
    lang,
    chunk,
    wait: values.wait ?? true,
    sleep: d.sleep,
    say: d.say,
    retryFailed: values["retry-failed"] === true,
    ids: { translate: values.model ?? "default", review: reviewModel ?? "" },
  };
  const claude = claudeModel({
    spawn: d.spawn,
    ...(values.model === undefined ? {} : { model: values.model }),
  });
  const dir = values.exchange;
  const waits = new Set<string>();
  const writer = dir === undefined ? claude : exchangeModel({ dir, role: "translate", waits });
  const glossaryWriter =
    dir === undefined ? claude : exchangeModel({ dir, role: "glossary", waits });
  const reader = () =>
    dir === undefined
      ? codexModel({ spawn: d.spawn, model: reviewModel! })
      : exchangeModel({ dir, role: "review", waits });
  let incomplete = false;
  const stopped = (o: Outcome) => {
    if (o.unanswered !== undefined) {
      incomplete = true;
      d.say(
        `${o.unanswered} strings got no usable answer and stay pending: run the same command again.`,
      );
    }
    if (o.stopped === undefined) return false;
    d.say(`stopped, ${o.stopped}\nWhat is done is saved: run the same command again to continue.`);
    return true;
  };
  try {
    return await withLock(d.base, lang, async () => {
      if (command === "glossary" && stopped(await makeGlossary(run, glossaryWriter)))
        return STOPPED;
      // `all` goes round twice: the second round sends the retries and the
      // polishes the first round's review asked for, and reads what they gave.
      for (let round = 0; round < (command === "all" ? 2 : 1); round++) {
        if (command === "translate" || command === "all")
          if (stopped(await translate(run, writer))) return STOPPED;
        if (command === "review" || command === "all")
          if (stopped(await review(run, reader()))) return STOPPED;
      }
      if (command === "finish" || command === "all") for (const line of finish(run)) d.say(line);
      else if (command !== "glossary")
        for (const line of summaryOf(openProject(d.base, lang))) d.say(line);
      if (waits.size > 0)
        d.say(
          [
            `${waits.size} prompts wait in ${dir}: answer each in a <name>.reply.md beside it (translate- and glossary- prompts by the translator, review- prompts by a model of another family), then run the same command again, without --retry-failed; other prompts there are no longer asked:`,
            ...[...waits].map((f) => `  ${f}`),
          ].join("\n"),
        );
      return incomplete || waits.size > 0 ? STOPPED : 0;
    });
  } catch (e) {
    d.say(`${e instanceof Locked ? "refused" : "error"}: ${(e as Error).message}`);
    return e instanceof Locked ? STOPPED : 1;
  }
};
