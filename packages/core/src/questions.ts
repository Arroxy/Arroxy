// Questions, part of Tasks (ARCHITECTURE.md, Questions): what a task asks a
// person, worked out, never stored, from the task's facts and the plan the
// planner resolved for it, with or without its offer.  A question exists as
// soon as the task's choices make one certain: before the probe it is
// pending, its prompts not known yet; once the offer is known it holds the
// prompts the planner reports, less those whose reading step has started
// (Tasks shows it pending still until its round is open, `questionOfTask`).
// The steps it holds back are the earliest planned ones that read its
// choices, in the order of steps Tasks owns (ARCHITECTURE.md, Questions,
// "A question holds back only the step that uses its answer").  Its
// answer is the call composed here, an `edit` of the task that Tasks' edit
// path writes like any other, so editability, the pin and every report
// apply.  What is answered is in the layers: an answer replaces each `ask`
// it answers and, once the offer is known, writes `"*": "accepted"` over
// an Interactive ask, so no restart and no probe again asks twice; an
// answer before the offer, item or list, writes no `"*"`, leaving
// Interactive standing.
//
// A list task's question (`listQuestionOf`) is the screen that adds its
// entries' tasks: its walk (lists.ts) lists one page and holds it for the
// answer, which decides the page rather than replacing an `ask` for which
// entries or how many.  Which list asks, and which lists its answer
// settles, are the walk's (lists.ts, "A list asks while").
//
// The only things stored are each round's opening (`tasks_questions`): a
// round opens when a question appears on the task's epoch and closes when
// it goes, by an answer, an edit or a pin move, or when an answer arrives,
// with the choices that answer set; and, on a quiet look-up's task, the
// answer saved in the open round without answering (`SavedAnswer`).
//
// A saved answer is a deferred answer, as the add's Download is a deferred
// Accept (Tasks, `covered`): the question composes its answer, Accept and
// Add without starting from it, so whatever later sends the Accept, the
// add's Download included, sends what was saved, judged as any answer is
// then.  Of its choices only those still asked count, so a saved answer
// outlasts an edit that changes what is asked.  It goes with its round,
// except into the round an answer of item or list alone opens next, such as
// Keep the list's, which decides nothing else.

import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { actions } from "@arroxy/contract/codes";
import type { EntriesAsked, Looks, Size } from "./lists.ts";
import type { StepKey } from "./model.ts";
import { actsOnEveryItem, type Plan, type Prompt, type Reader, same } from "./planner.ts";
import type { Micros } from "./time.ts";

type Obj = { readonly [k: string]: unknown };

// An answer saved without answering (`savedAnswer`): the choices the person
// picked (`pickedOf`) and its pick, their yes to a size left out.
export interface SavedAnswer {
  readonly choices?: Obj;
  readonly pick?: Obj;
}

// What a task's question is worked out from, besides its plan.
export interface QuestionFacts {
  readonly task: string;
  readonly revision: number; // the task's, which counts its answers and writes to the layer they land in
  // The layer its answers land in: the add's when the add has one input.
  readonly lands: "add" | "task";
  // Whether the step that `reader` names has started this epoch; a started
  // step is never held, and what it read is no longer asked.
  readonly started: (reader: Reader) => boolean;
  // The earliest planned steps that read any of these, in Tasks' order of
  // steps: what the question holds back.
  readonly heldBy: (readers: ReadonlyArray<Reader>) => ReadonlyArray<StepKey>;
  // Whether its answer may be saved without answering: a quiet look-up's.
  readonly saves: boolean;
  // The answer saved in the open round, if any.
  readonly saved?: SavedAnswer;
}

// A task's question as Tasks shows and enforces it.  `holds`: the steps it
// holds back, `holds[0]` the one the record names, never none on an item's
// task; a list's question holds its walk's screen instead, which lists.ts
// keeps.  `answer` and `accept` are absent while it is pending.  `discard`
// is the `discard` intent on the task, which Tasks resolves when it runs;
// `declined` and `declinedPick`, the choices and the pick it writes when
// it is the answer that keeps the rest as preselected and turns the asked
// extras off, or, on a list, keeps none of the page.
// A kind a layer asked that the link has none of, which the task asks about
// instead of failing (contract, Prompt `missing`).  `from`: `profile` when a
// profile or Your defaults asked it, whose answer is another profile for
// this task alone, `choice` when the add or the task did, whose answer is
// another kind of the link.  `options`: those profiles, or those kinds.
export interface Missing {
  readonly kind: string;
  readonly has: ReadonlyArray<string>;
  readonly from: "profile" | "choice";
  readonly options: ReadonlyArray<{
    readonly value: string;
    readonly message: string;
    readonly detail?: { readonly [k: string]: unknown };
  }>;
  readonly preselected?: string;
}

export interface Asked {
  readonly pending: boolean;
  readonly prompts: ReadonlyArray<Prompt>;
  // When each choice the prompts leave out acts, as the plan has it (`Plan`, `unasked`).
  readonly unasked?: Plan["unasked"];
  // Instead of `prompts`: the one question of a kind the link lacks.
  readonly missing?: Missing;
  readonly holds: ReadonlyArray<StepKey>;
  readonly answer?: Obj;
  // The choices `answer` writes as composed, before a client fills a slot.
  readonly draft?: Obj;
  readonly accept?: Obj;
  // Add without starting: `answer` with `want: paused` beside it.
  readonly paused?: Obj;
  // Save: `answer`'s choices and pick as `savedAnswer`, where the answer
  // may be saved.
  readonly save?: Obj;
  // The saved answer the composed calls hold, as far as it still counts.
  readonly saved?: SavedAnswer;
  // A which-entries question's List more, List all, Stop listing and List
  // again, as they apply.
  readonly looks?: ReadonlyArray<Obj>;
  readonly discard: Obj;
  readonly declined: Obj;
  readonly declinedPick: Obj;
  // The choices of its prompts that a layer's own `ask` raised (`Prompt.own`),
  // and of a list's, `entries` or `howMany` where one set to `ask` raised its
  // entries prompt; absent when none (`leftToPerson`).  The core's alone.
  readonly own?: ReadonlyArray<string>;
}

// Whether an open question waits for the person whatever an add's Download
// says (ARCHITECTURE.md, Adds and subscriptions, "Its Download is the add's
// `accept`"): it asks a choice a layer set to Ask every time, which asks to
// choose at each download.  Interactive alone asks to see what would be
// made, which the Download accepts.  `howMany`: the Download sends its own
// how many, the person's pick of First N or All on the spot, which answers
// a how many set to ask.  A pending question, whose prompts aren't known
// yet, is never left.
export const leftToPerson = (asked: Asked | undefined, howMany = false) =>
  asked?.pending === false && (asked.own ?? []).some((k) => !(howMany && k === "howMany"));
// `own` of a question with these prompts and, for a list's, these
// choices its entries prompt asks for.
const ownOf = (
  prompts: ReadonlyArray<Prompt>,
  entries: ReadonlyArray<string> = [],
): { readonly own?: ReadonlyArray<string> } => {
  const own = [...prompts.flatMap((p) => (p.own === true ? [p.key] : [])), ...entries];
  return own.length === 0 ? {} : { own };
};

const action = (code: keyof typeof actions, call: Obj, more: Obj = {}) => ({
  code,
  message: actions[code].message,
  call,
  ...more,
});

// What of `saved` still counts against the prompts asked now: its
// choices of those prompts' keys, and its pick; undefined when nothing.
export const savedAnswerOf = (
  saved: SavedAnswer | undefined,
  prompts: ReadonlyArray<Prompt>,
): SavedAnswer | undefined => {
  if (saved === undefined) return undefined;
  const keys = new Set(prompts.map((p) => p.key));
  const choices = Object.fromEntries(
    Object.entries(saved.choices ?? {}).filter(([k]) => keys.has(k)),
  );
  const out = {
    ...(Object.keys(choices).length === 0 ? {} : { choices }),
    ...(saved.pick === undefined || Object.keys(saved.pick).length === 0
      ? {}
      : { pick: saved.pick }),
  };
  return Object.keys(out).length === 0 ? undefined : out;
};
// The Save of an answer whose call is `call`: its choices and pick sent as
// `savedAnswer`, each slot moved under it, and no yes to a size, which only
// an answer needs.
const saveOf = (call: Obj, slots: ReadonlyArray<Obj>) => {
  const [item] = call["batch"] as ReadonlyArray<{ readonly patch: Obj }>;
  const { pick, choices } = item!.patch;
  const under = (at: ReadonlyArray<unknown>) => [...at.slice(0, 3), "savedAnswer", ...at.slice(3)];
  return action(
    "save_answer",
    { ...call, batch: [{ ...item, patch: { savedAnswer: { pick, choices } } }] },
    {
      slots: slots
        .filter((x) => x["need"] !== "sizeOk")
        .map((x) => ({ ...x, at: under(x["at"] as ReadonlyArray<unknown>) })),
    },
  );
};

// What a prompt left as preselected writes: `accepted`, unless the layer
// the answers land in (`lands`) gives the preselection itself, such as a
// folder an Interactive add set beside its `"*": "ask"`, which `accepted`
// would replace; that value is written back, unchanged.
const leftOf = (p: Prompt, lands: "add" | "task"): unknown =>
  p.preselected?.layer === lands ? p.preselected.value : "accepted";

// What of `choices`, an answer's sent to be saved, the person picked: a
// prompt left as preselected isn't saved, so its row, changed after the
// save, still counts.
export const pickedOf = (
  choices: Obj,
  prompts: ReadonlyArray<Prompt>,
  lands: "add" | "task",
): Obj => {
  const left = new Map(prompts.map((p) => [p.key, leftOf(p, lands)]));
  return Object.fromEntries(
    Object.entries(choices).filter(
      ([k, v]) => k !== "*" && v !== "accepted" && !(left.has(k) && same(v, left.get(k))),
    ),
  );
};

// The task's question, or none.  `plan` is the task's plan as it resolves
// now; `offered` whether its offer is known, so the plan holds its prompts.
export const questionOf = (f: QuestionFacts, plan: Plan, offered: boolean): Asked | undefined => {
  const interactive = plan.interactive !== undefined && !f.started("begin");
  const live = (r: Reader) => !f.started(r);
  const ref = { _tag: "task", id: f.task };
  const revision = String(f.revision);
  const left = (p: Prompt) => leftOf(p, f.lands);
  // An answer's choices: each prompt's, then what `also` writes on top, and
  // `"*": "accepted"`, which ends Interactive, unless it is given before the
  // offer, after which Interactive asks on over the offer.
  const answered = (prompts: ReadonlyArray<Prompt>, also: (p: Prompt) => Obj = () => ({})) => ({
    ...Object.fromEntries(prompts.map((p) => [p.key, left(p)])),
    ...Object.assign({}, ...prompts.map(also)),
    ...(plan.interactive === undefined || !offered ? {} : { "*": "accepted" }),
  });
  const holdsOf = (readers: ReadonlyArray<Reader>) => {
    const holds = f.heldBy(readers);
    if (holds.length === 0) throw new Error("a question that holds no step");
    return holds;
  };
  // Discard, decided when it runs (Tasks, `discard`), with the revision it
  // was read at.
  const discard = action("discard", {
    _tag: "edit",
    batch: [{ ref, revision, patch: { discard: true } }],
  });

  // A prompt the planner gives before the offer, item or list on a link
  // naming both, is asked before the probe (ARCHITECTURE.md, Questions,
  // "A question holds back only the step").
  const early = offered ? [] : (plan.prompts ?? []).filter((p) => live(p.step));
  if (!offered && early.length === 0) {
    const certain = Object.entries(plan.choices).flatMap(([k, c]) =>
      c.asked !== undefined && actsOnEveryItem(k) && live(c.step) ? [c.step] : [],
    );
    if (certain.length === 0 && !interactive) return undefined;
    return {
      pending: true,
      prompts: [],
      holds: holdsOf([...certain, ...(interactive ? (["begin"] as const) : [])]),
      discard,
      declined: answered([]),
      declinedPick: {},
    };
  }
  const prompts = offered ? (plan.prompts ?? []).filter((p) => live(p.step)) : early;
  if (prompts.length === 0 && !interactive) return undefined;
  // The answer: each prompt's slot holds what leaving it writes, or what
  // was saved for it, until the client puts the person's pick there.
  const saved = savedAnswerOf(f.saved, prompts);
  const call = {
    _tag: "edit",
    batch: [
      {
        ref,
        revision,
        patch: { pick: saved?.pick ?? {}, choices: { ...answered(prompts), ...saved?.choices } },
      },
    ],
  };
  const slots = prompts.map((p, i) => ({
    at: ["batch", 0, "patch", "choices", p.key],
    need: "answer",
    prompt: i,
  }));
  // Add without starting is the answer with `want: paused` beside it.
  return {
    pending: false,
    prompts,
    ...(offered && plan.unasked !== undefined ? { unasked: plan.unasked } : {}),
    holds: holdsOf(prompts.length > 0 ? prompts.map((p) => p.step) : ["begin"]),
    draft: call.batch[0]!.patch.choices,
    answer: action("answer", call, { slots }),
    accept: action("accept", call),
    paused: action(
      "answer_paused",
      {
        _tag: "edit",
        batch: [{ ref, revision, patch: { ...call.batch[0]!.patch, want: "paused" } }],
      },
      { slots },
    ),
    ...(f.saves ? { save: saveOf(call, slots) } : {}),
    ...(saved === undefined ? {} : { saved }),
    discard,
    declined: answered(prompts, (p) => p.decline ?? {}),
    declinedPick: {},
    ...ownOf(prompts),
  };
};

// The question of a kind the link lacks: its answer is an edit of this task
// that names the profile or the kind, which the person's pick fills, and
// that never writes `accepted`, so nothing but a person answers it; it has
// no Accept, and Discard is the task's.
export const missingOf = (
  f: Pick<QuestionFacts, "task" | "revision">,
  m: Missing,
  holds: ReadonlyArray<StepKey>,
  // Where a profile is set: the add's, when the add's one task has no layer of its own.
  profileAt?: { readonly ref: Obj; readonly revision: string },
): Asked => {
  const ref = { _tag: "task", id: f.task };
  const revision = String(f.revision);
  const target = m.from === "profile" && profileAt !== undefined ? profileAt : { ref, revision };
  const slot = m.from === "profile" ? ["profile"] : ["choices", "kind"];
  const preselection = m.preselected ?? m.options[0]?.value;
  const patch =
    m.from === "profile" ? { profile: preselection } : { choices: { kind: preselection } };
  const call = { _tag: "edit", batch: [{ ...target, patch }] };
  const discard = action("discard", {
    _tag: "edit",
    batch: [{ ref, revision, patch: { discard: true } }],
  });
  return {
    pending: false,
    prompts: [],
    missing: m,
    holds,
    answer: action("answer", call, {
      slots: [{ at: ["batch", 0, "patch", ...slot], need: "answer", prompt: 0 }],
    }),
    discard,
    declined: {},
    declinedPick: {},
  };
};

// What a list task's question is worked out from: the page its walk holds
// (lists.ts) and the prompts the planner gives over the library type's
// sample offer (`listPrompts`).  `entries`: the entries prompt, which asks
// which of the page's entries (`which`) or how many (`howMany`, with the
// count that stands if it is left); absent when this list asks neither.
export interface ListQuestionFacts {
  readonly task: string;
  readonly revision: number;
  readonly lands: "add" | "task";
  readonly pending: boolean; // its first page is still being listed
  readonly more: boolean; // more of the list can be listed
  readonly looks: Looks; // the `list` intents that apply, as its walk says
  readonly prompts: ReadonlyArray<Prompt>;
  readonly entries?: EntriesAsked;
  // Of `entries` and `howMany`, those a layer set to `ask` itself, which the
  // entries prompt, when there is one, asks for (`Asked.own`).
  readonly entriesOwn?: ReadonlyArray<"entries" | "howMany">;
  // The page holds entries its kind leaves none of (`ListQuestion.kindless`),
  // so the answer has a slot for the profile they read.
  readonly kindless?: boolean;
  // How many entries the answer as composed, the preselection or what was
  // saved, keeps; absent where the caller shows no question, which never
  // needs it.
  readonly size?: Size;
  // What the answer adds waits paused without Add without starting too: a
  // pause of the list's task or its add holds it (`Size.paused`).
  readonly held?: boolean;
  readonly saves: boolean;
  readonly saved?: SavedAnswer;
}

// A list task's question: its choice prompts, then its entries prompt,
// whose slot in the composed answer is `pick.keep`, absent for the
// preselection, or `pick.howMany`, holding the count that stands; either
// way its answer has a slot for the one profile every entry it keeps reads
// (`pick.profile`, absent: no change), and asking which entries, slots for
// kept entries' own profiles (`pick.profiles`) and Download again
// (`pick.again`).  Seeing more
// of the list is a look beside the answer, deciding nothing: List more,
// whose slot holds the position a page past what is shown, and List all
// while more can be listed; Stop listing while it lists; List again, on
// to the same place, after a page failed.
// Its choices are written as an item's are, but `"*": "ask"` stays: a
// which-entries answer, recorded for its list, is what ends the question
// for the lists below and above it (lists.ts), while a how-many answer's
// count is written as the `howMany` choice, which every list reads, so no
// list asks it again.  Discard after an answer is the answer
// that keeps none of the page.  Add without starting is the answer with
// `want: paused` beside it, whose entries' tasks copy the pause.  Each of
// the three carries the preselection's size and a slot for the yes it
// needs when that size asks (`pick.sizeOk`).
export const listQuestionOf = (f: ListQuestionFacts): Asked => {
  const ref = { _tag: "task", id: f.task };
  const revision = String(f.revision);
  const left = (p: Prompt) => leftOf(p, f.lands);
  const answered = (also: (p: Prompt) => Obj = () => ({})) => ({
    ...Object.fromEntries(f.prompts.map((p) => [p.key, left(p)])),
    ...Object.assign({}, ...f.prompts.map(also)),
  });
  const discard = action("discard", {
    _tag: "edit",
    batch: [{ ref, revision, patch: { discard: true } }],
  });
  const base = {
    pending: f.pending,
    prompts: f.prompts,
    holds: [],
    discard,
    declined: answered((p) => p.decline ?? {}),
    declinedPick: { keep: "none" },
    ...ownOf(f.prompts, f.entries === undefined ? [] : f.entriesOwn),
  };
  if (f.pending) return base;
  const which = f.entries?._tag === "which";
  const saved = savedAnswerOf(f.saved, f.prompts);
  const pick = {
    ...(f.entries === undefined || f.entries._tag === "which"
      ? {}
      : { howMany: f.entries.preselected }),
    ...saved?.pick,
  };
  const choices = { ...answered(), ...saved?.choices };
  const call = { _tag: "edit", batch: [{ ref, revision, patch: { pick, choices } }] };
  const at = (...rest: ReadonlyArray<string>) => ["batch", 0, "patch", ...rest];
  const prompt = f.prompts.length;
  const sizeOk = { at: at("pick", "sizeOk"), need: "sizeOk" };
  const size =
    f.size === undefined ? {} : { size: f.held ? { ...f.size, paused: true as const } : f.size };
  const pausedSize = f.size === undefined ? {} : { size: { ...f.size, paused: true as const } };
  const slots = [
    ...f.prompts.map((p, i) => ({ at: at("choices", p.key), need: "answer", prompt: i })),
    ...(f.entries === undefined
      ? []
      : [
          { at: at("pick", which ? "keep" : "howMany"), need: "answer", prompt },
          { at: at("pick", "profile"), need: "profile", prompt },
          ...(which
            ? [
                { at: at("pick", "profiles"), need: "profiles", prompt },
                { at: at("pick", "again"), need: "again", prompt },
                // The question holds entries the kind leaves none of: their
                // `missing` prompt follows the entries prompt.
                ...(f.kindless
                  ? [{ at: at("pick", "missing"), need: "answer", prompt: prompt + 1 }]
                  : []),
              ]
            : []),
        ]),
    sizeOk,
  ];
  const paused = {
    _tag: "edit",
    batch: [{ ref, revision, patch: { pick, choices, want: "paused" } }],
  };
  const look = (list: Obj | string) => ({
    _tag: "edit",
    batch: [{ ref, revision, patch: { list } }],
  });
  const l = f.looks;
  const looks = [
    ...(l.more === undefined
      ? []
      : [
          action("list_more", look({ to: l.more }), {
            slots: [{ at: at("list", "to"), need: "to" }],
          }),
        ]),
    ...(l.all ? [action("list_all", look("all"))] : []),
    ...(l.stop ? [action("stop_listing", look("stop"))] : []),
    ...(l.again === undefined ? [] : [action("list_again", look(l.again))]),
  ];
  return {
    ...base,
    draft: choices,
    answer: action("answer", call, { slots, ...size }),
    accept: action("accept", call, { slots: [sizeOk], ...size }),
    paused: action("answer_paused", paused, { slots, ...pausedSize }),
    ...(f.saves ? { save: saveOf(call, slots) } : {}),
    ...(saved === undefined ? {} : { saved }),
    looks,
  };
};

// Whether an answer that decided more than item or list closed a round of
// the task `task` names (SQL), in any epoch: what ends a look-up's quiet
// wait.  `answer` returns the same verdict for the answer it records.
export const decidedWhere = (task: string) =>
  `EXISTS (SELECT 1 FROM tasks_questions q WHERE q.task = ${task} AND q.answered = 1
    AND (q.keys IS NULL OR q.keys <> '["itemOrList"]'))`;

// Whether an answer that wrote the choices `keys` decides the task: only an
// answer of item or list alone does not (`decidedWhere` says the same in SQL).
// A clear of the task's layer writes `"*"` besides, every choice, so it
// decides whatever the layer held.
export const decidesTask = (keys: ReadonlyArray<string>) =>
  keys.length !== 1 || keys[0] !== "itemOrList";

// The rounds a task's questions open, by epoch, which only Tasks' `advance`
// opens and closes.  A round's close is kept so that a question appearing
// again, even after a restart, opens a round of its own.
export const makeRounds = (sql: SqlClient.SqlClient) => {
  const open = (task: string, epoch: number) =>
    Effect.map(
      sql<{ round: number; opened: number; draft: string | null }>`
        SELECT round, opened, draft FROM tasks_questions
        WHERE task = ${task} AND epoch = ${epoch} AND closed IS NULL`,
      (r) => r[0],
    );
  return {
    // The epoch's open round, if any: when it opened, and what was saved.
    open,
    // The answer saved in the epoch's open round, if any.
    saved: (task: string, epoch: number) =>
      Effect.map(open(task, epoch), (o) =>
        o?.draft == null ? undefined : (JSON.parse(o.draft) as SavedAnswer),
      ),
    // Saves `saved` in the epoch's open round, over what was saved before.
    // False when no round is open.
    save: (task: string, epoch: number, saved: SavedAnswer) =>
      Effect.map(
        sql<{ round: number }>`UPDATE tasks_questions SET draft = ${JSON.stringify(saved)}
          WHERE task = ${task} AND epoch = ${epoch} AND closed IS NULL RETURNING round`,
        (r) => r.length > 0,
      ),
    // Whether an answer beyond item or list ever closed a round of the
    // task's, in any epoch (`decidedWhere`).
    decidedBefore: (task: string) =>
      Effect.map(
        sql.unsafe<{ n: number }>(`SELECT ${decidedWhere("?")} AS n`, [task]),
        (r) => r[0]?.n === 1,
      ),
    // An answer arrived for the epoch's open round: it closes, keeping the
    // choices it set, so a question still there after it opens a round of
    // its own.  Whether it decided the task (`decidedWhere`).
    answer: (task: string, epoch: number, at: Micros, keys: ReadonlyArray<string>) =>
      Effect.map(
        sql<{ round: number }>`UPDATE tasks_questions
          SET answered = 1, closed = ${at}, keys = ${JSON.stringify(keys)}
          WHERE task = ${task} AND epoch = ${epoch} AND closed IS NULL RETURNING round`,
        (r) => r.length > 0 && decidesTask(keys),
      ),
    // Brings the stored rounds in line with whether a question exists now:
    // opens a round stamped `at`, or closes the open one.  True when it
    // changed anything, so the caller publishes the task's record.
    settle: (task: string, epoch: number, exists: boolean, at: Micros) =>
      Effect.gen(function* () {
        const o = yield* open(task, epoch);
        if (exists === (o !== undefined)) return false;
        if (o !== undefined) {
          yield* sql`UPDATE tasks_questions SET closed = ${at}
            WHERE task = ${task} AND epoch = ${epoch} AND round = ${o.round}`;
          return true;
        }
        // After an answer of item or list alone, what was saved goes on.
        const [last] = yield* sql<{ draft: string | null; keys: string | null }>`
          SELECT draft, keys FROM tasks_questions WHERE task = ${task} AND epoch = ${epoch}
          ORDER BY round DESC LIMIT 1`;
        const carried =
          last?.keys != null && !decidesTask(JSON.parse(last.keys) as ReadonlyArray<string>)
            ? last.draft
            : null;
        yield* sql`
          INSERT INTO tasks_questions (task, epoch, round, opened, draft)
          SELECT ${task}, ${epoch}, coalesce(max(round), 0) + 1, ${at}, ${carried}
          FROM tasks_questions WHERE task = ${task} AND epoch = ${epoch}`;
        return true;
      }),
  };
};
export type Rounds = ReturnType<typeof makeRounds>;
