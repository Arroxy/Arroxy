// `wait`: waits for a task or an add's tasks to settle, at most 50 s, names
// the next call, and puts a question a task asks to the person through the
// host's form (ARCHITECTURE.md, Agents).  `next` reads the answer's shape
// alone, knowing no state or code, so a newer core can't make it wrong.
// Only `wait` asks the person: one question a round, the first task asking
// in `onPerson`'s order; where the host shows no forms, or the question
// doesn't fit one, the wait hands the question to the agent instead, and
// the task's record keeps it for any client.  The first answer counts, by
// its revision.  The person's decline is the question's Discard, a
// dismissed form leaves it open, and nothing here decides what an answer
// means: the values go into the slots the core named (`form.ts`).

import { Effect } from "effect";
import { forward } from "@arroxy/contract/decode";
import type { Fill, SlotAt } from "@arroxy/client/slots";
import { listedEntries, slotNeeding } from "@arroxy/client/slots";
import type { Core } from "./core.ts";
import {
  askAgain,
  type Form,
  type FormFill,
  needsEntries,
  type Picks,
  readForm,
  roundOf,
  sizeForm,
  sizeSkip,
  sizeWorded,
} from "./form.ts";
import { RESULT_LIMIT, WAIT_LIMIT_MS } from "./limits.ts";
import { cleaned, type PageWords, pageWords } from "./pageWords.ts";
import { answerOf, wrap } from "./untrusted.ts";

type Obj = { readonly [k: string]: unknown };

/** While a host takes progress, a wait reports its counts this often. */
export const PROGRESS_MS = 5_000;

/** What the person did with a form: the host's response, read by the SDK. */
export type Response =
  | { readonly action: "accept"; readonly content?: Obj }
  | { readonly action: "decline" | "cancel" };

/** What a call's host offers beyond its arguments. */
export interface Host {
  readonly signal?: AbortSignal;
  /** The host shows a form to the person (form elicitation). */
  readonly forms?: boolean;
  /** Sends the host a progress notification; present when the call asked for them. */
  readonly progress?: (progress: number, total: number, message: string) => void;
  /** A retried call: the state this adapter handed out with the form, and the person's response. */
  readonly round?: { readonly state: unknown; readonly response: Response };
}

/** A form the host shows the person; `state` comes back with their answer, signed by the host's seam. */
export class Ask {
  readonly form: { readonly message: string; readonly requestedSchema: Obj };
  readonly state: Obj;
  constructor(form: Ask["form"], state: Obj) {
    // Every form passes here, whoever made it (`pageWords.ts`).
    this.form = {
      ...form,
      ...cleaned({ message: form.message, requestedSchema: form.requestedSchema }),
    };
    this.state = state;
  }
}

/**
 * The next call, as data: `wait` again while unsettled; else `find` on the
 * tasks that wait on a person when there are any; else none, since the
 * answer's `made`, or its `leftOut`, says all there is to tell.  Without it, as from an older
 * core or where it didn't fit, `find` on the waited ref's tasks, for their
 * files.  An add's are named where they are few: some may be another add's,
 * which went on with its links, and no filter finds those by this add.
 */
export const nextOf = (answer: Obj, ref: Obj): Obj | undefined => {
  if (answer["settled"] !== true) return { tool: "wait", arguments: { ref } };
  // Its list left it out: `leftOut` says why, and it has no files.
  if (answer["leftOut"] !== undefined) return undefined;
  // Its transcript, or why there is none.
  if (ref["_tag"] === "result") return { tool: "get", arguments: { ref } };
  // A file of the person's own has its record on its thing.
  if (ref["_tag"] === "found_file")
    return {
      tool: "find",
      arguments: { of: { _tag: "item", where: { found: [ref["id"]] } } },
    };
  const on = answer["onPerson"] as Obj | undefined;
  if (Number(on?.["count"] ?? 0) > 0) return { tool: "find", arguments: { of: on!["of"] } };
  if (answer["made"] !== undefined) return undefined;
  const ids = ref["_tag"] === "add" ? idsOf(answer) : [];
  const of =
    ids.length === 0 || ids.length > NAMED ? tasksOf(ref) : { _tag: "task", where: { ids } };
  return { tool: "find", arguments: of["_tag"] === "task" ? { of, fields: SETTLED } : { of } };
};

// Every task `answer`'s groups count, by id; none where a group doesn't say.
const idsOf = (answer: Obj): ReadonlyArray<unknown> => {
  const groups = ((answer["groups"] as ReadonlyArray<Obj> | undefined) ?? []).map((g) => {
    const of = g["of"] as Obj | undefined;
    const ids = of?.["id"] === undefined ? (of?.["where"] as Obj | undefined)?.["ids"] : [of["id"]];
    return Array.isArray(ids) && ids.length === g["count"] ? ids : undefined;
  });
  return groups.every((g) => g !== undefined) ? groups.flat() : [];
};

// What a settled task's find reads: its title, its state, its files, how
// good they are and what they lack.  A whole
// task record is about 16 KB, so a find of whole records holds one per
// result; a find of these holds a page.  A task on a person is found
// whole, its question's prompts kept, since the agent answers from them.
const SETTLED = ["message", "state", "outputs", "result", "notices"];

// A waited ref's tasks: a task with every task from its lists, an add's
// tasks; a set of tasks is itself, and a set of adds lists its adds.
const tasksOf = (ref: Obj): Obj =>
  ref["_tag"] === "task" && "id" in ref
    ? { _tag: "task", where: { under: [ref["id"]] } }
    : ref["_tag"] === "add" && "key" in ref
      ? { _tag: "task", where: { add: [ref["key"]] } }
      : ref;

const counts = (answer: Obj): string =>
  ((answer["groups"] as ReadonlyArray<Obj> | undefined) ?? [])
    .map((g) => `${String(g["count"])} ${Object.values(g["key"] as Obj).join(" ")}`)
    .join(", ");

// The core's wait, cut to the limit; while the host takes progress, in
// steps of `PROGRESS_MS` on the core's clock, each reporting the counts.
const waited = async (args: Obj, core: Core, host: Host, limit: number): Promise<Obj> => {
  const once = async (timeout: number) =>
    (await core.call("wait", { ...args, timeout }, host.signal)) as Obj;
  if (host.progress === undefined) return once(limit);
  for (let spent = 0; ;) {
    const step = Math.min(PROGRESS_MS, limit - spent);
    const a = await once(step);
    spent += step;
    if (a["settled"] === true || spent >= limit) return a;
    host.progress(spent, limit, counts(a));
  }
};

/** What a round hands the host with its form, and gets back with the person's answer. */
interface State {
  readonly ref: Obj; // the waited ref
  readonly task: Obj; // the task that asks
  readonly opened: unknown; // its question's, to tell it from a later one
  readonly of: Obj; // the tasks on a person
  readonly title: PageWords;
  readonly answer: Obj; // the answer action as the form was built from it
  readonly discard?: Obj;
  readonly stage: "prompts" | "size";
  readonly form: Form; // this round's, read back and asked again from it
  readonly asked: ReadonlyArray<number>;
  readonly fills: ReadonlyArray<FormFill>;
  readonly picks: Picks;
}

const actionOf = (q: Obj, code: string) =>
  ((q["actions"] as ReadonlyArray<Obj> | undefined) ?? []).find((a) => a["code"] === code);

// Sends an action's call with its slots filled; its report as the agent reads it, site text wrapped.
const sent = async (core: Core, action: Obj, fills: ReadonlyArray<Fill>, signal?: AbortSignal) => {
  const { method, payload } = forward(action["call"] as never, fills as never);
  return wrap(await core.call(method, payload as Obj, signal), answerOf(method)) as Obj;
};

const questionOf = (record: Obj): Obj | undefined =>
  (record["state"] as Obj | undefined)?.["question"] as Obj | undefined;

// An answer that ended the question names `wait` next; one that left it
// open names the tasks on a person, never `wait`, which would ask again.
const outcome = (s: State, what: string, more: Obj = {}, open = false): Obj => ({
  asked: { task: s.task, outcome: what, ...more },
  next: open
    ? { tool: "find", arguments: { of: s.of } }
    : { tool: "wait", arguments: { ref: s.ref } },
});

const size = (v: unknown) => JSON.stringify(v).length;

// `of` cut to its first ids that fit in `room` characters, one at least.
const firstOf = (of: Obj, room: number): Obj => {
  const where = of["where"] as Obj | undefined;
  const ids = where?.["ids"];
  if (!Array.isArray(ids)) return of;
  let left = room;
  const past = ids.findIndex((id) => (left -= size(id) + 1) < 0);
  return past < 0 ? of : { ...of, where: { ...where, ids: ids.slice(0, Math.max(1, past)) } };
};

// A group of more tasks than this comes without the ref that names each, so
// that an answer about thousands is no longer than one about a few.
const NAMED = 20;
const unnamed = (g: Obj, most: number): Obj => {
  const ids = ((g["of"] as Obj | undefined)?.["where"] as Obj | undefined)?.["ids"];
  if (!Array.isArray(ids) || ids.length <= most) return g;
  const { of: _, ...rest } = g;
  return rest;
};

// A wait's answer in `room` characters, whole where it fits, but for the refs
// of its large groups (`unnamed`).  Else its
// groups come without the refs that name each task, and what `onPerson`
// lists and finds, and `next` with it, are the first of the tasks that need
// someone, `count` still counting them all: the agent deals with those and
// waits again.  No filter finds just these tasks, so they go by their ids.
// What the downloads brought, one by one, goes last of all, and `next` finds
// it then.
const fitted = (whole: Obj, ref: Obj, room: number): Obj => {
  const named = (whole["groups"] as ReadonlyArray<Obj> | undefined) ?? [];
  const out: Obj = { ...whole, groups: named.map((g) => unnamed(g, NAMED)) };
  if (size(out) <= room) return out;
  const groups = named.map((g) => unnamed(g, 0));
  const bare = { ...out, groups };
  if (size(bare) <= room) return bare;
  const { each: _, lists: __, ...sums } = (out["made"] as Obj | undefined) ?? {};
  const on = out["onPerson"] as Obj | undefined;
  if (Number(on?.["count"] ?? 0) === 0) {
    const next = nextOf({ ...whole, made: undefined }, ref);
    return { ...bare, ...(out["made"] === undefined ? {} : { made: sums }), next };
  }
  // The ids go out twice, here and in `next`: half the room for both, and
  // the rest for the tasks as listed.
  const onPerson: Obj = { ...on, of: firstOf(on!["of"] as Obj, room / 4), tasks: [] };
  const short = {
    ...bare,
    ...(out["made"] === undefined ? {} : { made: sums }),
    onPerson,
    next: nextOf({ ...out, onPerson }, ref),
  };
  let left = room - size(short);
  const listed = (on!["tasks"] as ReadonlyArray<Obj> | undefined) ?? [];
  const past = listed.findIndex((task) => (left -= size(task) + 1) < 0);
  return { ...short, onPerson: { ...onPerson, tasks: past < 0 ? listed : listed.slice(0, past) } };
};

// The question for the agent to answer: its prompts and the actions that
// answer it, as the task's record holds them.  The record's whole question
// passes what one result holds (its plan about 17,000 of 20,000 characters
// for one video, and an offer lists every format and part), and a client
// answers from the prompts and slots alone.  The rest of the answer makes
// room for these (`fit`); when they pass it even so, the agent is told.  Its
// site text is wrapped as in the task's record (`untrusted.ts`).
const handed = (fit: (room: number) => Obj, asked: Obj, record: Obj): Obj => {
  const q = questionOf(wrap(record, answerOf("get")) as Obj) ?? {};
  const question = Object.fromEntries(
    ["step", "opened", "prompts", "unasked", "answer", "savedAnswer", "actions"].flatMap((k) =>
      q[k] === undefined ? [] : [[k, q[k]]],
    ),
  );
  const beside = (q: Obj): Obj => {
    const of = { asked: { ...asked, question: q } };
    return { ...fit(RESULT_LIMIT - size(of)), ...of };
  };
  const whole = beside(question);
  return size(whole) <= RESULT_LIMIT ? whole : beside({ too_big: true });
};

/** Waits, names the next call, and asks the person a task's question where the host shows forms. */
export const waitRun = async (args: Obj, core: Core, host: Host): Promise<Obj | Ask> => {
  if (host.round !== undefined)
    return answered(core, host, host.round.state as State, host.round.response);
  const ref = args["ref"] as Obj;
  const asked = typeof args["timeout"] === "number" ? args["timeout"] : WAIT_LIMIT_MS;
  const limit = Math.min(asked, WAIT_LIMIT_MS);
  const answer = await waited(args, core, host, limit);
  const next = nextOf(answer, ref);
  const whole = {
    ...(wrap(answer, answerOf("wait")) as Obj),
    ...(asked > limit ? { cutTo: limit } : {}),
    ...(next === undefined ? {} : { next }),
  };
  const fit = (room: number) => fitted(whole, ref, room);
  const out = fit(RESULT_LIMIT);
  const on = answer["onPerson"] as Obj | undefined;
  if (on === undefined) return out;
  const asking = ((on["tasks"] as ReadonlyArray<Obj> | undefined) ?? []).find(
    (t) => ((t["state"] as Obj | undefined)?.["wait"] as Obj | undefined)?.["_tag"] === "question",
  );
  if (asking === undefined) return out;
  const record = (await core.call("get", { ref: asking["ref"] }, host.signal)) as Obj;
  const q = questionOf(record);
  if (q === undefined || q["pending"] === true || q["answer"] === undefined) return out;
  const task = asking["ref"];
  if (host.forms !== true) return handed(fit, { task, outcome: "agent" }, record);
  const entries = needsEntries(q)
    ? await Effect.runPromise(
        listedEntries(q, (method, payload) =>
          Effect.promise(() => core.call(method, payload, host.signal)),
        ),
      )
    : [];
  const title = pageWords(asking["title"], "a download");
  const round = roundOf(q, entries, title, [], []);
  if ("unfit" in round) return handed(fit, { task, outcome: "unfit", unfit: round.unfit }, record);
  if ("done" in round) return out;
  const discard = actionOf(q, "discard");
  return new Ask(round.form, {
    ref,
    task: asking["ref"] as Obj,
    opened: q["opened"],
    of: (out["onPerson"] as Obj)["of"] as Obj,
    title,
    answer: q["answer"] as Obj,
    ...(discard === undefined ? {} : { discard }),
    stage: "prompts",
    form: round.form,
    asked: round.asked,
    fills: [],
    picks: [],
  } satisfies State as unknown as Obj);
};

// The person's response to a round's form.
const answered = async (core: Core, host: Host, s: State, r: Response): Promise<Obj | Ask> => {
  // Dismissed, as a closed window: the question stays open, any client's to answer.
  if (r.action === "cancel")
    return {
      asked: { task: s.task, outcome: "dismissed" },
      next: { tool: "find", arguments: { of: s.of } },
    };
  if (r.action === "decline") {
    // A no to the size sends nothing; a no to the question is its Discard.
    if (s.stage === "size" || s.discard === undefined) return outcome(s, "not_sent", {}, true);
    // Discard may remove the task, which a wait would then be refused, so
    // the next call finds it: its record if it stays, none if it went.
    return outcome(s, "discarded", { report: await sent(core, s.discard, [], host.signal) }, true);
  }
  const read = readForm(s.form.fields, (r.action === "accept" ? r.content : undefined) ?? {});
  if (read.sizeOk === false) return outcome(s, "not_sent", {}, true);
  const fills = [...s.fills, ...read.fills];
  const picks = [...s.picks, ...read.picks];
  // A typed value that reads as none, such as a time, is asked again alone; the rest is kept.
  if (read.bad.length > 0) {
    const form = askAgain(s.form, read.bad, read.fills, s.title);
    return new Ask(form, {
      ...s,
      form,
      fills: fills.filter((f) => !form.fields.some((x) => same(x.at, f.at))),
      picks,
    } satisfies State as unknown as Obj);
  }
  if (s.stage === "prompts") {
    // A switch the person changed may turn on prompts the first form didn't ask.
    const record = (await core.call("get", { ref: s.task }, host.signal)) as Obj;
    const q = questionOf(record);
    if (q === undefined || q["opened"] !== s.opened) return outcome(s, "answered_elsewhere");
    const more = roundOf(q, [], s.title, s.asked, picks);
    // A prompt the pick turned on that no form holds: the agent sends the
    // answer, the person's picks already in its fills, with that slot filled.
    if ("unfit" in more)
      return handed(
        () => ({
          next: {
            tool: "write",
            // The call as the agent reads it, its site text wrapped, as in the fills; `write` takes the wrapping off.
            arguments: {
              call: (
                questionOf(wrap(record, answerOf("get")) as Obj)?.["answer"] as Obj | undefined
              )?.["call"],
              fill: fills.map(({ at, value, offered }) => ({
                at,
                value: offered === true ? { untrusted: value } : value,
              })),
            },
          },
        }),
        { task: s.task, outcome: "unfit", unfit: more.unfit },
        record,
      );
    if ("form" in more)
      return new Ask(more.form, {
        ...s,
        form: more.form,
        asked: [...s.asked, ...more.asked],
        fills,
        picks,
      } satisfies State as unknown as Obj);
  }
  const report = await sent(core, s.answer, fills, host.signal);
  // Past 1,000 downloads, or an unknown number, the core skips the answer
  // until the person says yes to the size their picks give: asked now, alone.
  const size = sizeSkip(report);
  const slot = slotNeeding(s.answer, "sizeOk");
  if (size !== undefined && slot !== undefined && s.stage === "prompts") {
    const form = sizeForm(size, slot["at"] as SlotAt, s.title);
    return new Ask(form, {
      ...s,
      stage: "size",
      form,
      fills,
      picks,
    } satisfies State as unknown as Obj);
  }
  // A part the core skipped (another client's write first, a size grown past
  // the yes) leaves the question open: the tasks on a person, never `wait`.
  const skipped = ((report["results"] as ReadonlyArray<Obj> | undefined) ?? []).some(
    (r) => ((r["skipped"] as ReadonlyArray<unknown> | undefined) ?? []).length > 0,
  );
  return outcome(s, skipped ? "skipped" : "answered", { report: sizeWorded(report) }, skipped);
};

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
