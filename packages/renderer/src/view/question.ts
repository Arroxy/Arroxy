// How a question lays out. What the user came to decide shows open: a link's
// item or list, its entries and what it asks about this one input, such as
// its formats. Every other choice it asks, as an interactive add asks them
// all, is reviewed: a row of the download's choices editor, filled with its
// suggestion. A paste's quiet look-up has no such rows, so there, with no
// lead, its first prompt shows open. A choice that acts only under some
// answers (its `actsWhile`) hides while the draft gives none of them; its
// pick is still sent, acting on nothing, but the subtitles' picks, which
// would turn subtitles on.
import { actsUnder, unaskedActsUnder } from "@arroxy/client/question";
import { arroxys, isAccepted, perInput } from "./choices";
import type { Task } from "../store";
import { questionOf } from "./task";

type Question = NonNullable<ReturnType<typeof questionOf>>;
export type Prompt = Question["prompts"][number];

// Leads: a link's item or list, and every choice about this one input, such
// as its formats, files or section, which no profile holds.
const isLead = (p: Prompt) =>
  p._tag !== "choice" || p.choice === "itemOrList" || perInput(p.choice as never);
/** The file's name, which has a field of its own above the prompts. */
const isName = (p: Prompt) => p._tag === "choice" && p.choice === "fileName";
/** Whether two choice values are the same value. */
export const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** The picks so far, by prompt place; a prompt left alone has none. */
type Drafted = ReadonlyArray<{ readonly value: unknown } | undefined>;

/** Whether a prompt acts under the draft, each choice read from its pick by its prompt's place. */
export const acts = (p: Prompt, prompts: ReadonlyArray<Prompt>, picks: Drafted) =>
  actsUnder(
    p,
    prompts,
    (choice) => picks[prompts.findIndex((x) => x._tag === "choice" && x.choice === choice)],
  );

/**
 * Whether a choice the question doesn't ask acts under the draft, by the
 * question's own terms for it, never a plan of the answer.
 */
export const actsUnasked = (q: Question, choice: string, picks: Drafted) =>
  unaskedActsUnder(
    q.unasked,
    choice,
    q.prompts,
    (c) => picks[q.prompts.findIndex((x) => x._tag === "choice" && x.choice === c)],
  );

/**
 * The value a question's saved answer (`savedAnswer`) holds for each prompt
 * that asks a choice, by the prompt's place: what the paste's Download will
 * send for a link chosen in its pane.  A prompt it left as preselected
 * (`accepted`, as the core saves one the person didn't touch) has no pick:
 * it reads the layers below, never the word as a value.
 */
export const savedChoices = (q: Question): Drafted =>
  q.prompts.map((p) => {
    if (p._tag !== "choice") return undefined;
    const v = (q.savedAnswer?.choices as Readonly<Record<string, unknown>> | undefined)?.[p.choice];
    return v === undefined || isAccepted(v) ? undefined : { value: v };
  });

/**
 * A task's resolved choices under its open question's answer as it stands,
 * its saved answer where it has one, else its preselections, read by the
 * question's own terms (`acts`, `actsUnasked`), never a plan of the answer:
 * an asked choice holds its saved pick, as the person's; a choice the
 * question asks or its terms name acts as that answer says, so the core's
 * `inactive`, which it gives under the preselection, goes where the answer
 * makes it act, and Arroxy's own value that it doesn't make act leaves, as a plan leaves a choice that doesn't
 * act, while a value someone set stays theirs (`arroxys`). With no question
 * open, the task's own.
 */
export const resolvedNow = (t: Task): Task["resolved"] => {
  const q = questionOf(t);
  if (q === undefined) return t.resolved;
  const picks = savedChoices(q);
  const at = (k: string) => q.prompts.findIndex((p) => p._tag === "choice" && p.choice === k);
  type Row = { readonly value?: unknown; readonly source?: string; readonly inactive?: unknown };
  const now = (k: string, r: Row): Row | undefined => {
    const i = at(k);
    // A saved pick is the person's answer, which Download writes to the task's own layer.
    const row: Row = i >= 0 && picks[i] ? { ...r, value: picks[i].value, source: "set" } : r;
    // One the terms don't name acts alike under every answer: the core's word stands.
    if (i < 0 && !q.unasked?.some((u) => u.choice === k)) return row;
    if (i >= 0 ? acts(q.prompts[i]!, q.prompts, picks) : actsUnasked(q, k, picks)) {
      const { inactive: _, ...acting } = row;
      return acting;
    }
    return arroxys(row) ? undefined : row;
  };
  return Object.fromEntries(
    Object.entries(t.resolved).flatMap(([k, r]) => {
      const n = now(k, r as Row);
      return n === undefined ? [] : [[k, n]];
    }),
  ) as Task["resolved"];
};

/**
 * The prompts shown open and the ones reviewed, by their place in the
 * question, under the picks so far. `firstOpen`: with no lead, the first
 * prompt shown is open, where nothing reviews the rest as rows.
 */
export const layoutOf = (
  prompts: ReadonlyArray<Prompt>,
  picks: Drafted = [],
  firstOpen = false,
) => {
  const shown = prompts.filter((p) => !isName(p) && acts(p, prompts, picks));
  const open = shown.some(isLead) || !firstOpen ? isLead : (p: Prompt) => p === shown[0];
  const at = (keep: (p: Prompt) => boolean) =>
    prompts.flatMap((p, i) => (shown.includes(p) && keep(p) ? [i] : []));
  return { open: at(open), review: at((p) => !open(p)) };
};

/**
 * The choice prompts whose pick differs from what the core preselected,
 * which the layers below the ask give: what "‹n› choices changed" counts.
 * Which entries are no choice of the profile's. Picks are by prompt place; a
 * prompt left alone has none.
 */
export const changedOf = (prompts: ReadonlyArray<Prompt>, picks: Drafted) =>
  prompts.flatMap((p, i) =>
    p._tag === "choice" && picks[i] !== undefined && !same(picks[i]!.value, p.preselected)
      ? [i]
      : [],
  );
