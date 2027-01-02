// A download's question as a chat asks it: one thing at a time, each option a
// button, and a last look before it starts where the person wants one.  The
// core made the answer (`Question.answer`); what is picked here goes into its
// slots, and nothing else of it is read.
//
// What a chat asks is what a profile or the person set to be asked each time.
// All the rest "ask me first" asks (`"*": "ask"`) stays as it would be made,
// since a chat is no place for twenty choices: the last look says what that is.

import { actsUnder } from "@arroxy/client/question";
import { promptOptionText, promptTitle } from "@arroxy/client/prompts";
import { answerSlot, type Fill, type SlotAt, slotNeeding } from "@arroxy/client/slots";
import { questionOf, type Task } from "@arroxy/client/status";
import { codeKey } from "@arroxy/client/text";
import { type Button, dataOf, inRows, type Rows, shortOf, ticked } from "./buttons.ts";
import type { Text } from "./words.ts";
import type { Wording } from "./wording.ts";

type Obj = { readonly [k: string]: unknown };
export interface Size {
  readonly count?: number;
  /** Of `count`, those the person has already, which download nothing. */
  readonly skipped?: number;
  readonly known: boolean;
  readonly ask?: true;
}

/** The entries of its list an answer keeps, by themselves; `again`: those of them the person has already. */
export interface Only {
  readonly keep: ReadonlyArray<string>;
  readonly again: ReadonlyArray<string>;
}

/** What the person has answered of one question so far. */
export interface Draft {
  /** The round the answers are for (`roundOf`): of another one, none of them count. */
  readonly round: string;
  /** The options picked, by their place, of each prompt answered or being answered, by its place. */
  readonly picked: ReadonlyMap<number, ReadonlyArray<number>>;
  /** The prompts answered. */
  readonly answered: ReadonlySet<number>;
  /** Kept in place of what its list preselects. */
  readonly only?: Only | undefined;
  /** The person wants it, and is asked whether so many are right: what the core says it comes to. */
  readonly sure?: Size | undefined;
}
/** How many downloads it starts; undefined where nothing bounds them. */
const startsOf = ({ count, skipped = 0 }: Size): number | undefined =>
  count === undefined ? undefined : count - skipped;
const nothing = (round: string): Draft => ({
  round,
  picked: new Map(),
  answered: new Set(),
});
/** Which round of its question a download is in; undefined where it asks nothing a person can answer yet. */
export const roundOf = (t: Task): string | undefined => {
  const q = questionOf(t) as Obj | undefined;
  return q === undefined || q["pending"] === true || q["answer"] === undefined
    ? undefined
    : shortOf(String(q["opened"]));
};
const draftOf = (round: string, d: Draft | undefined): Draft =>
  d?.round === round ? d : nothing(round);

interface Option {
  readonly label: string;
  readonly value: unknown;
}
/** What is asked now. */
export type Step =
  | {
      readonly _tag: "pick";
      readonly prompt: number;
      readonly title: string;
      readonly many: boolean;
      readonly options: ReadonlyArray<Option>;
      readonly picked: ReadonlyArray<number>;
    }
  /** Something a chat has no way to ask, such as the part of a video. */
  | { readonly _tag: "elsewhere"; readonly title: string }
  /** The last look: what will be made, and how much of a list. */
  | { readonly _tag: "look"; readonly list: Obj | undefined; readonly size: Size | undefined }
  | { readonly _tag: "sure"; readonly size: Size }
  /** Nothing is left to ask. */
  | { readonly _tag: "send" };

// As many buttons as a message can be looked through for, well under what Telegram takes.
const MOST = 60;
const HOW_MANY: ReadonlyArray<number | "all"> = [10, 50, 100, "all"];
// How many of a list's first a button takes, each where the list has more.
const FIRST: ReadonlyArray<number> = [10, 50, 100];

const promptsOf = (q: Obj) => (q["prompts"] ?? []) as ReadonlyArray<Obj>;
// Asked by a profile or the person themselves, not by "ask me first".
const own = (p: Obj) =>
  p["_tag"] === "missing" ? p["skip"] !== true : p["_tag"] === "choice" && p["own"] === true;
const optionsOf = (p: Obj, w: Wording): ReadonlyArray<Option> | undefined => {
  if (p["_tag"] === "entries")
    return HOW_MANY.map((value) => ({
      value,
      label: value === "all" ? w.say("all_of_it").text : w.say("only_first", { count: value }).text,
    }));
  const options = p["options"] as ReadonlyArray<Obj> | undefined;
  if (
    options === undefined ||
    options.length === 0 ||
    options.length > MOST ||
    p["choice"] === "quality.formats"
  )
    return undefined;
  const choice = p["choice"] as string | undefined;
  return options.map((o) => ({
    value: o["value"],
    label:
      p["_tag"] === "missing"
        ? p["from"] === "profile"
          ? w.name.profile(String(o["value"]))
          : w.t(codeKey("kind", `${String(o["value"])}.name`), {
              defaultValue: String(o["message"]),
            })
        : promptOptionText(w.t, w.t.lang ?? "en", choice, o),
  }));
};
const isMany = (p: Obj) => {
  const options = (p["options"] ?? []) as ReadonlyArray<Obj>;
  return (
    p["_tag"] === "choice" && options.length > 0 && options.every((o) => Array.isArray(o["value"]))
  );
};
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const preselected = (p: Obj, options: ReadonlyArray<Option>): ReadonlyArray<number> => {
  const pre = p["preselected"];
  if (!isMany(p)) return options.flatMap((o, i) => (same(o.value, pre) ? [i] : []));
  const held = Array.isArray(pre) ? pre : [];
  return options.flatMap((o, i) =>
    (o.value as ReadonlyArray<unknown>).every((x) => held.some((h) => same(h, x))) ? [i] : [],
  );
};
const valueOf = (p: Obj, options: ReadonlyArray<Option>, picked: ReadonlyArray<number>) =>
  isMany(p)
    ? picked.flatMap((i) => (options[i]?.value ?? []) as ReadonlyArray<unknown>)
    : options[picked[0] ?? -1]?.value;

/** What to ask next of an open question, given what was answered. */
export const stepOf = (t: Task, draft: Draft | undefined, w: Wording): Step | undefined => {
  const q = questionOf(t) as Obj | undefined;
  const round = roundOf(t);
  if (q === undefined || round === undefined) return undefined;
  const d = draftOf(round, draft);
  const prompts = promptsOf(q);
  const size = (q["answer"] as Obj)["size"] as Size | undefined;
  if (d.sure !== undefined) return { _tag: "sure", size: d.sure };
  const pickOf = (choice: string) => {
    const i = prompts.findIndex((p) => p["choice"] === choice);
    const p = prompts[i];
    return p === undefined || !d.answered.has(i)
      ? undefined
      : { value: valueOf(p, optionsOf(p, w) ?? [], d.picked.get(i) ?? []) };
  };
  for (const [i, p] of prompts.entries()) {
    const howMany = p["_tag"] === "entries" && p["howMany"] === true;
    if (d.answered.has(i) || !(own(p) || howMany) || !actsUnder(p, prompts, pickOf)) continue;
    const title = promptTitle(w.t, p);
    const options = optionsOf(p, w);
    return options === undefined
      ? { _tag: "elsewhere", title }
      : {
          _tag: "pick",
          prompt: i,
          title,
          many: isMany(p),
          options,
          picked: d.picked.get(i) ?? preselected(p, options),
        };
  }
  const list = prompts.find((p) => p["_tag"] === "entries" && p["howMany"] !== true);
  const asksAll = prompts.length === 0 || prompts.some((p) => p["_tag"] === "choice" && !own(p));
  return list !== undefined || asksAll ? { _tag: "look", list, size } : { _tag: "send" };
};

/** The draft once option `option` of prompt `prompt` was pressed: one picked answers it, one of several is turned on or off. */
export const withPick = (
  t: Task,
  draft: Draft | undefined,
  prompt: number,
  option: number,
  w: Wording,
): Draft | undefined => {
  const step = stepOf(t, draft, w);
  if (step?._tag !== "pick" || step.prompt !== prompt || step.options[option] === undefined)
    return undefined;
  const d = draftOf(roundOf(t)!, draft);
  const picked = new Map(d.picked);
  if (!step.many)
    return {
      ...d,
      picked: picked.set(prompt, [option]),
      answered: new Set([...d.answered, prompt]),
    };
  const on = step.picked.includes(option)
    ? step.picked.filter((i) => i !== option)
    : [...step.picked, option].sort((a, b) => a - b);
  return { ...d, picked: picked.set(prompt, on) };
};
/** The draft once the several picked of `prompt` are right. */
export const withDone = (
  t: Task,
  draft: Draft | undefined,
  prompt: number,
  w: Wording,
): Draft | undefined => {
  const step = stepOf(t, draft, w);
  if (step?._tag !== "pick" || step.prompt !== prompt || !step.many) return undefined;
  const d = draftOf(roundOf(t)!, draft);
  return {
    ...d,
    picked: new Map(d.picked).set(prompt, step.picked),
    answered: new Set([...d.answered, prompt]),
  };
};
/** The draft with the size of what was picked to be agreed to. */
export const withSure = (t: Task, draft: Draft | undefined, sure: Size): Draft | undefined => {
  const round = roundOf(t);
  return round === undefined ? undefined : { ...draftOf(round, draft), sure };
};

/** The draft that keeps these entries alone. */
export const withOnly = (t: Task, draft: Draft | undefined, only: Only): Draft | undefined => {
  const round = roundOf(t);
  return round === undefined ? undefined : { ...draftOf(round, draft), only };
};

/** The draft a step back from that size: at the last look, or at the prompt answered last where there is none. */
export const withBack = (t: Task, draft: Draft | undefined, w: Wording): Draft | undefined => {
  const round = roundOf(t);
  if (round === undefined) return undefined;
  const { sure: _, only: _only, ...d } = draftOf(round, draft);
  return stepOf(t, d, w)?._tag === "send"
    ? { ...d, answered: new Set([...d.answered].slice(0, -1)) }
    : d;
};

/**
 * What goes into the slots of the question's answer.  `sure`: the size the
 * person agreed to.
 */
export const fillsOf = (
  t: Task,
  draft: Draft | undefined,
  w: Wording,
  sure?: Size,
): ReadonlyArray<Fill> => {
  const q = questionOf(t) as Obj;
  const answer = q["answer"] as Obj;
  const d = draftOf(roundOf(t)!, draft);
  const prompts = promptsOf(q);
  const at = (i: number) => answerSlot(answer, i)?.["at"] as SlotAt | undefined;
  const sizeOk = slotNeeding(answer, "sizeOk")?.["at"] as SlotAt | undefined;
  const again = slotNeeding(answer, "again")?.["at"] as SlotAt | undefined;
  const list = prompts.findIndex((p) => p["_tag"] === "entries" && p["howMany"] !== true);
  return [
    ...[...d.answered].flatMap((i) => {
      const p = prompts[i]!;
      const slot = at(i);
      const value = valueOf(p, optionsOf(p, w) ?? [], d.picked.get(i) ?? []);
      return slot === undefined || value === undefined ? [] : [{ at: slot, value }];
    }),
    ...(d.only === undefined || list < 0 ? [] : [{ at: at(list)!, value: d.only.keep }]),
    ...(d.only === undefined || d.only.again.length === 0 || again === undefined
      ? []
      : [{ at: again, value: d.only.again }]),
    ...(sure === undefined || sizeOk === undefined ? [] : [{ at: sizeOk, value: sure }]),
  ];
};

/**
 * Whether `t` can become the one video its link was opened at: that link names
 * the list too, and nothing of the list was downloaded or is to be.
 */
export const aloneOf = (t: Task): boolean =>
  t.summary?.named !== undefined && (t.downloads?.total ?? t.downloads?.done ?? 0) === 0;

/** The words and buttons of a step, under the download's title. */
export const askedAs = (
  t: Task,
  step: Exclude<Step, { readonly _tag: "send" }>,
  w: Wording,
  /** What a download not begun is, such as its site and length. */
  about: Text | undefined,
): { readonly texts: ReadonlyArray<Text | undefined>; readonly rows: Rows } => {
  const { say } = w;
  const id = t.ref.id;
  const round = roundOf(t)!;
  const does = (verb: string, label: string, ...rest: ReadonlyArray<number>): Button => ({
    label,
    data: dataOf(verb, id, round, ...rest),
  });
  const not = does("no", say("not_now").text);
  const profile: Button = { label: say("another_profile").text, data: dataOf("pick", id) };
  switch (step._tag) {
    case "pick":
      return {
        texts: [about, say("asks", { what: step.title })],
        rows: [
          ...inRows(
            step.options.map((o, i) =>
              does("opt", ticked(step.many && step.picked.includes(i), o.label), step.prompt, i),
            ),
            step.options.every((o) => o.label.length <= 16) ? 2 : 1,
          ),
          ...(step.many ? [[does("ok", say("these").text, step.prompt)]] : []),
          [not],
        ],
      };
    case "elsewhere":
      return { texts: [about, say("asks_there", { what: step.title })], rows: [[not]] };
    case "sure": {
      const count = startsOf(step.size);
      return {
        texts: [about, count === undefined ? say("so_many_unknown") : say("so_many", { count })],
        rows: [[does("yes", say("start_them").text), does("back", say("back").text)], [not]],
      };
    }
    case "look": {
      if (step.list === undefined) {
        const as = w.name.profile(t.readsProfile);
        const bytes = plannedSize(t);
        return {
          texts: [about],
          rows: [
            [
              does(
                "go",
                say("download_as", {
                  as: bytes === undefined ? as : `${as} · ${w.name.bytes(bytes)}`,
                }).text,
              ),
            ],
            [profile, not],
          ],
        };
      }
      const had = Number(step.list["had"] ?? 0) + Number(step.list["hadRest"] ?? 0);
      const count = step.size === undefined ? undefined : startsOf(step.size);
      const many = count !== undefined && step.size?.known === true;
      const all = !many
        ? say("download_all")
        : say(had > 0 ? "download_other" : "download_these", { count });
      // The one the link was opened at.
      const one = t.summary?.named;
      const listed = Number((step.list["listed"] as Obj | undefined)?.["count"] ?? 0);
      // Of those the person hasn't got, as far as the list is listed.
      const fresh = listed - Number(step.list["had"] ?? 0);
      const first = FIRST.filter((n) => n <= fresh && (!many || n < count));
      return {
        texts: [
          about,
          one?.title === undefined ? undefined : say("opened_at", { title: one.title }),
          count === 0
            ? had > 0
              ? say("have_all", { count: had })
              : say("none_fits", { profile: w.name.profile(t.readsProfile) })
            : had > 0
              ? say("have_some", { count: had })
              : undefined,
        ],
        rows: [
          [
            ...(aloneOf(t) ? [does("alone", say("just_that").text)] : []),
            ...(count === 0 ? [] : [does("go", all.text)]),
          ],
          count === 0
            ? []
            : first.map((n) =>
                does("few", say(first.length > 1 ? "first" : "only_first", { count: n }).text, n),
              ),
          listed > 1 ? [does("which", say("choose").text, 0)] : [],
          [
            {
              label: say("profile_is", { profile: w.name.profile(t.readsProfile) }).text,
              data: dataOf("pick", id),
            },
          ],
          [not],
        ],
      };
    }
  }
};
// What the question's preselection comes to, where the site says.
const plannedSize = (t: Task): number | undefined => {
  const plan = (questionOf(t) as Obj | undefined)?.["plan"] as
    | { readonly planned?: ReadonlyArray<{ readonly size?: { readonly bytes: number } }> }
    | undefined;
  return plan?.planned?.[0]?.size?.bytes ?? t.summary?.size;
};
