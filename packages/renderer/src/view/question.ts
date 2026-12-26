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
import { insideSwitch, textSwitch, whereOf, whereRow, whereSwitches } from "./subtitlesWhere.ts";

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

const languages = "subtitles.languages";
const switches: ReadonlySet<string> = new Set(whereSwitches);
const placeOf = (prompts: ReadonlyArray<Prompt>, choice: string) =>
  prompts.findIndex((x) => x._tag === "choice" && x.choice === choice);

/**
 * What the draft gives a choice: its pick, and subtitles as files where
 * languages are picked and no switch is, or is on as the core
 * preselected it, as the core reads such an answer.
 */
export const pickedIn =
  (prompts: ReadonlyArray<Prompt>, picks: Drafted) =>
  (choice: string): { readonly value: unknown } | undefined => {
    const of = (c: string) => picks[placeOf(prompts, c)];
    const named = of(languages)?.value;
    return choice === "extras.subtitles" &&
      named !== undefined &&
      !same(named, []) &&
      ![...switches].some((k) => {
        const p = prompts[placeOf(prompts, k)];
        return of(k) !== undefined || (p?._tag === "choice" && p.preselected === true);
      })
      ? { value: true }
      : of(choice);
  };

/** Whether a prompt acts under the draft, each choice read from its pick by its prompt's place. */
export const acts = (p: Prompt, prompts: ReadonlyArray<Prompt>, picks: Drafted) =>
  actsUnder(p, prompts, pickedIn(prompts, picks));

/**
 * Whether the question's subtitle languages have a row: wherever subtitles
 * can be made at all, since picking languages is what turns them on.
 */
const turnsOn = (p: Prompt, prompts: ReadonlyArray<Prompt>, picks: Drafted) =>
  p._tag === "choice" &&
  p.choice === languages &&
  actsUnder(p, prompts, (c) => (switches.has(c) ? { value: true } : pickedIn(prompts, picks)(c)));

/**
 * What a choice prompt reads while no pick is made for it: the core's
 * preselection, but no subtitle languages while the rest of the draft leaves
 * subtitles off. A pick equal to it needs no sending.
 */
export const suggestedOf = (p: Prompt, prompts: ReadonlyArray<Prompt>, picks: Drafted): unknown => {
  if (p._tag !== "choice") return undefined;
  if (p.choice !== languages) return p.preselected;
  const at = placeOf(prompts, languages);
  const rest = picks.map((pick, i) => (i === at ? undefined : pick));
  return acts(p, prompts, rest) ? p.preselected : [];
};

/**
 * Whether a choice the question doesn't ask acts under the draft, by the
 * question's own terms for it, never a plan of the answer.
 */
export const actsUnasked = (q: Question, choice: string, picks: Drafted) =>
  unaskedActsUnder(q.unasked, choice, q.prompts, pickedIn(q.prompts, picks));

/**
 * The value a question's saved answer (`savedAnswer`) holds for each prompt
 * that asks a choice, by the prompt's place: what the paste's Download will
 * send for a link chosen in its pane.  A prompt left as preselected, which
 * the save leaves out, or holds as `accepted`, has no pick: it reads the
 * layers below, never the word as a value.
 */
export const savedChoices = (q: Question): Drafted =>
  q.prompts.map((p) => {
    if (p._tag !== "choice") return undefined;
    const v = (q.savedAnswer?.choices as Readonly<Record<string, unknown>> | undefined)?.[p.choice];
    return v === undefined || isAccepted(v) ? undefined : { value: v };
  });

/**
 * A task's resolved choices under its open question's answer as it stands: its
 * saved answer, else its preselections; with no question open, the task's own;
 * undefined until the task is whole. It is read by the question's own terms
 * (`acts`, `actsUnasked`), never by a plan of the answer.
 *
 * An asked choice holds its saved pick, as the person's. The core gives its
 * `inactive` under the preselection, so a choice the answer makes act loses
 * it. One the answer leaves no use for goes where its value is Arroxy's own
 * (`arroxys`), as a plan leaves it out; a value someone set stays theirs, and
 * the subtitles stay to say they are off, as in a plan. The same task gives
 * the same object, so a paste of thousands reads each once.
 */
export const resolvedNow = (t: Task): Task["resolved"] => {
  const known = readNow.get(t);
  if (known !== undefined) return known;
  const now = readResolved(t);
  readNow.set(t, now);
  return now;
};

const readNow = new WeakMap<Task, Task["resolved"]>();

const readResolved = (t: Task): Task["resolved"] => {
  const q = questionOf(t);
  if (q === undefined || t.resolved === undefined) return t.resolved;
  const picks = savedChoices(q);
  const at = (k: string) => q.prompts.findIndex((p) => p._tag === "choice" && p.choice === k);
  type Row = {
    readonly value?: unknown;
    readonly source?: string;
    readonly inactive?: unknown;
    readonly subtitles?: {
      readonly value?: unknown;
      readonly where?: { readonly value?: unknown };
    };
  };
  // Where subtitles that come go under the answer: each switch as picked, else as preselected,
  // else as a layer sets it; files where none is on, as the core puts languages named alone.
  const goTo = () => {
    const rowOf = (k: string) => (t.resolved as { readonly [k: string]: Row | undefined })[k];
    const on = (k: string) => {
      const p = q.prompts[at(k)];
      const pick = picks[at(k)];
      if (pick !== undefined) return pick.value === true;
      return p?._tag === "choice"
        ? p.preselected === true
        : rowOf(k)?.value === true && !arroxys(rowOf(k));
    };
    // Subtitles that are all the download makes go nowhere else.
    const p = q.prompts[at("kind")];
    const kind =
      picks[at("kind")]?.value ?? (p?._tag === "choice" ? p.preselected : rowOf("kind")?.value);
    return kind === "subtitles" || kind === "transcript"
      ? undefined
      : (whereOf(on(whereRow), on(insideSwitch), on(textSwitch)) ?? "files");
  };
  // What the subtitles come to under the answer, in place of the core's word under the preselection.
  const come = (row: Row, on: boolean): Row => {
    if (row.subtitles === undefined) return row;
    const { where: was, ...subtitles } = row.subtitles;
    if (!on || same(row.value, [])) return { ...row, subtitles: { ...subtitles, value: "off" } };
    const to = goTo();
    const where =
      to === undefined || to === was?.value
        ? was
        : { value: to, layer: "task", source: "set", ...(was && { beneath: was }) };
    return { ...row, subtitles: { ...subtitles, value: row.value, ...(where && { where }) } };
  };
  const now = (k: string, r: Row): Row | undefined => {
    const i = at(k);
    // A saved pick is the person's answer, which Download writes to the task's own layer.
    const row: Row = i >= 0 && picks[i] ? { ...r, value: picks[i].value, source: "set" } : r;
    // One the terms don't name acts alike under every answer: the core's word stands.
    if (i < 0 && !q.unasked?.some((u) => u.choice === k)) return row;
    if (i >= 0 ? acts(q.prompts[i]!, q.prompts, picks) : actsUnasked(q, k, picks)) {
      const { inactive: _, ...acting } = row;
      return come(acting, true);
    }
    // The subtitles' row stays, as in a plan: it says they are off.
    return arroxys(row) && row.subtitles === undefined ? undefined : come(row, false);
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
  const shown = prompts.filter(
    (p) => !isName(p) && (acts(p, prompts, picks) || turnsOn(p, prompts, picks)),
  );
  const open = shown.some(isLead) || !firstOpen ? isLead : (p: Prompt) => p === shown[0];
  const at = (keep: (p: Prompt) => boolean) =>
    prompts.flatMap((p, i) => (shown.includes(p) && keep(p) ? [i] : []));
  return { open: at(open), review: at((p) => !open(p)) };
};

/**
 * The choice prompts whose pick differs from what the core suggests,
 * which the layers below the ask give: what "‹n› choices changed" counts.
 * Which entries are no choice of the profile's. Picks are by prompt place; a
 * prompt left alone has none.
 */
export const changedOf = (prompts: ReadonlyArray<Prompt>, picks: Drafted) =>
  prompts.flatMap((p, i) =>
    p._tag === "choice" &&
    picks[i] !== undefined &&
    !same(picks[i]!.value, suggestedOf(p, prompts, picks))
      ? [i]
      : [],
  );
