// `add` and `task wait`: an add goes in, and the CLI follows its tasks
// until they settle, deciding the exit code from `wait`'s answer and the
// add's report.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Effect, Exit as EffectExit, Fiber, Option, Queue, Semaphore, Stream } from "effect";
import { ConnectError, type Refused } from "@arroxy/client/session";
import { Argument, Command, Flag } from "effect/cli";
import { bytesOf, formatBytes } from "@arroxy/client/bytes";
import { type FileTask, profileUnused } from "@arroxy/client/file";
import { eachWords, soundTilesOf, unusualSound } from "@arroxy/client/formats";
import { lengthText, lengthTyped } from "@arroxy/client/length";
import { linksFoundIn, typedLink } from "@arroxy/client/links";
import { songsIn } from "@arroxy/client/song-list";
import { textOf } from "@arroxy/client/text-file";
import { actsUnder, wholeOver } from "@arroxy/client/question";
import type { SchemaView } from "@arroxy/client/schema";
import { checksLink, keptOf, soonOver } from "@arroxy/client/status";
import { dayAhead, startTimeAhead } from "@arroxy/client/startTime";
import { answerSlot, type Fill, listedEntries, slotNeeding } from "@arroxy/client/slots";
import { type Coded, codeKey, profileFromText } from "@arroxy/client/text";
import { commandLine, jsonTyped } from "@arroxy/os/commandLine";
import { coreStopped, dataFolder } from "./core.ts";
import { Core, refused } from "./fixed.ts";
import { recordedStates } from "@arroxy/contract/base";
import { AddReport, FindPage, WaitAnswer } from "@arroxy/contract/calls";
import type { Read } from "@arroxy/contract/codec";
import { failures, fill, type notices, skips } from "@arroxy/contract/codes";
import { forward, read } from "@arroxy/contract/decode";
import { PlanAnswer } from "@arroxy/contract/plan";
import { SEARCH_WORDS_MAX, searchWordsOf } from "@arroxy/contract/values";
import { decidedLegend, picksText } from "./why.ts";
import {
  ask,
  canAsk,
  confirmed,
  emit,
  exact,
  Exit,
  exitCodes,
  Json,
  stderr,
  stdinBytes,
  stdout,
} from "./out.ts";
import { type FieldFlags, fieldFlags, overFlags } from "./flags.ts";
import {
  actionText,
  isSet,
  noticesText,
  notFoundText,
  offeredOn,
  offersActions,
  recordAt,
  reportWrite,
  sizeSkip,
  sizeText,
  skipLines,
  wordsOf,
} from "./report.ts";
import { language, say, wordsFor } from "./say.ts";
import { howManyValue, keepValue, lengthOf, setPairs, stateOf, usage, usageSay } from "./values.ts";
import {
  inputText,
  noticeLines,
  Offered,
  recordName,
  rowLength,
  type TaskWait,
  Wording,
} from "./words.ts";

type Obj = { readonly [k: string]: unknown };

// Short labels side by side, as the language lists them.
const labels = (items: ReadonlyArray<string>) =>
  new Intl.ListFormat(language(), { type: "unit" }).format(items);

// `parts` joined pairwise by the catalog's `key` (`first`, `second`).
const joined = (key: string, parts: ReadonlyArray<string>) =>
  parts.length === 0 ? "" : parts.reduce((first, second) => say(key, { first, second }));

// The exit code an add and its wait end with: the first that applies of
// failed (1), timed out (5), waiting on a person (3), settled while it still
// waits for what may take hours or weeks (6), cancelled or removed, which
// leave no file (1), as one its list left out doesn't, and done (0), as waiting for the start time asked for is.
export type Wait = Read<typeof WaitAnswer>;

type Outcome = Read<typeof AddReport>["outcome"];
const addFailed = (outcome: Outcome | undefined) => outcome === "refused" || outcome === "partial";

// `wait` as `settle` gives it, none when what it waited for was removed;
// `outcome`: the add's, when the wait follows one.
export const exitOf = (wait: Wait | undefined, outcome?: Outcome): number => {
  if (addFailed(outcome) || wait === undefined || wait.leftOut !== undefined)
    return exitCodes.failed;
  const any = (state: string) =>
    wait.groups.some((g) => (g.key as Obj)["state"] === state && g.count > 0);
  if (any("failed")) return exitCodes.failed;
  if (!wait.settled) return exitCodes.timedOut;
  if (wait.onPerson.count > 0) return exitCodes.onPerson;
  if (resting(wait).some((g) => (g.key as Obj)["hold"] !== "starts_at")) return exitCodes.waiting;
  return any("cancelled") ? exitCodes.failed : exitCodes.done;
};

// The groups of a settled wait whose tasks haven't ended: they wait on a
// person, or for what may take hours or weeks, as a page no downloader could
// read does.
const resting = (wait: Wait) =>
  !wait.settled
    ? []
    : wait.groups.filter((g) => {
        const state = (g.key as Obj)["state"];
        return g.count > 0 && (state === "queued" || state === "active");
      });

// Why a link that stopped working needs the person, with how much of its file is kept.
const stoppedText = (why: string, hold: Coded) => {
  const kept = (hold.params as { readonly kept?: unknown } | undefined)?.kept;
  return say("follow.linkStopped", {
    known: typeof kept === "number" ? "yes" : "no",
    why,
    kept: typeof kept === "number" ? formatBytes(language(), kept) : "",
  });
};

const offersStartOver = (hold: Obj) =>
  ((hold["actions"] as ReadonlyArray<Obj> | undefined) ?? []).some(
    (a) => a["code"] === "start_over",
  );
/** Why the link tried last didn't take a stopped download on, as its hold says; none where no link was refused. */
export const refusedText = (hold: Coded): string | undefined => {
  if (hold.code !== "link_stopped") return undefined;
  const { refused, size } = (hold.params ?? {}) as {
    readonly refused?: { readonly why: string; readonly size?: number };
    readonly size?: number;
  };
  if (refused === undefined) return undefined;
  const sized = refused.size !== undefined && size !== undefined && refused.size !== size;
  return say("follow.lastLink", {
    why: refused.why,
    sized: sized ? "yes" : "no",
    size: sized ? formatBytes(language(), refused.size!) : "",
    yours: sized ? formatBytes(language(), size) : "",
  });
};
// `refusedText` of the stopped download `id`, and the command that starts it
// over from that link where the core offers it.
const refusedLines = (id: string, hold: Coded & Obj): ReadonlyArray<string> => {
  const why = refusedText(hold);
  if (why === undefined) return [];
  const over = commandLine(["arroxy", "task", "start-over", id]);
  return [
    `  ${why}`,
    ...(offersStartOver(hold) ? [`  ${say("follow.startOverWith", { command: over })}`] : []),
  ];
};
/**
 * What Start over does to `task`, whose link stopped working and whose hold
 * offers it: it deletes what is kept and begins from the link asked last.
 * None for any other download.
 */
export const startOverTells = (task: Obj): string | undefined => {
  const hold = (stateOf(task).fields["wait"] as { readonly hold?: Coded & Obj } | undefined)?.hold;
  if (hold?.code !== "link_stopped" || !offersStartOver(hold)) return undefined;
  const { done } = keptOf(task as never);
  return say("follow.startOverTells", {
    known: done === undefined ? "no" : "yes",
    kept: done === undefined ? "" : formatBytes(language(), done),
  });
};

/** That a download goes on with a link just given: which, and how much of its file is kept. */
export const continuesText = (task: Obj) => {
  const { done, size } = keptOf(task as never);
  return say("follow.continuesTask", {
    id: (task["ref"] as Obj)["id"],
    sized: done !== undefined && size !== undefined ? "yes" : "no",
    known: done !== undefined ? "yes" : "no",
    done: done === undefined ? "" : formatBytes(language(), done),
    size: size === undefined ? "" : formatBytes(language(), size),
  });
};
// Says each unfinished file's download that goes on with a link of the add
// `ref`, in place of a task of its own (`AddRecord.repeats`), as it does, and
// notes it in `held`; never ends by itself.  The wait on the add covers it.
const sayingWentOn = (ref: Obj, held: Held) =>
  Effect.gen(function* () {
    const core = yield* Core;
    const said = new Set<string>();
    yield* core.watch({ of: ref }).pipe(
      Stream.map((e) => e as Obj),
      Stream.filter((e) => e["_tag"] === "record"),
      Stream.runForEach((e) =>
        Effect.gen(function* () {
          const add = e["record"] as Obj;
          for (const r of (add["repeats"] as ReadonlyArray<Obj> | undefined) ?? []) {
            const id = String(r["task"]);
            if (r["of"] !== undefined || said.has(id)) continue;
            said.add(id);
            held.wentOn.add(id);
            yield* Queue.offer(held.look, undefined);
            const t = (yield* core
              .call("get", { ref: { _tag: "task", id } })
              .pipe(Effect.orElseSucceed(() => undefined))) as Obj | undefined;
            if ((t?.["summary"] as Obj | undefined)?.["sort"] === undefined) continue;
            yield* emit("status", { code: "continues", params: { task: id } }, () =>
              continuesText(t!),
            );
          }
        }),
      ),
    );
    return yield* Effect.never;
  });

// What a follow's parts tell `sayingHeld`.
interface Held {
  /** Holds one permit, taken while a question is asked. */
  readonly asking: Semaphore.Semaphore;
  /** Other adds' downloads that go on with a link of this one. */
  readonly wentOn: Set<string>;
  /** That there may be something to say: many at once are one. */
  readonly look: Queue.Queue<void>;
}

// A wait that ends within this is no news to who follows a download.
const SHORT_WAIT = 60_000;
// The holds that close a site, again for longer where one try didn't get through.
const closes = new Set(["cooldown", "blocked"]);

// Says what downloads of `ref` wait for that lifts at a known time, as a site
// that lets nobody in for some minutes: once for each thing waited for, by one
// of the downloads it holds, however many wait for it, and again where a site
// closes for longer.  The queue's troubles say when to look, as the core
// watches no set of tasks by trouble; they are every add's, so it looks at its
// own at most once a second, at the latest of them.  Never in the middle of a
// question.  Never ends by itself, nor ends the wait, which it only tells of.
const sayingHeld = (ref: Obj, { asking, wentOn, look }: Held) =>
  Effect.gen(function* () {
    const core = yield* Core;
    const w = yield* Wording;
    const own =
      ref["_tag"] === "add"
        ? { add: [ref["key"]] }
        : isSet(ref)
          ? (ref["where"] as Obj)
          : { under: [ref["id"]] };
    // Until when each trouble was last said to last.
    const said = new Map<string, number>();
    // When each trouble worth a look lifts for the soonest of all it holds.
    let soonest: ReadonlyMap<string, string> = new Map();
    const tell = (where: Obj) =>
      Effect.gen(function* () {
        const counted = (yield* core.call("find", {
          of: { _tag: "task", where },
          groupBy: ["trouble"],
        })) as Obj;
        for (const g of counted["groups"] as ReadonlyArray<Obj>) {
          const key = JSON.stringify((g["key"] as Obj)["trouble"]);
          const first = soonest.get(key);
          if (first === undefined) continue;
          const page = (yield* core.call("find", { of: g["of"], page: { limit: 1 } })) as Obj;
          const t = (page["records"] as ReadonlyArray<Obj> | undefined)?.[0];
          const wait = stateOf(t ?? {}).fields["wait"] as TaskWait | undefined;
          const its = wait?.hold as (Coded & { readonly until?: string }) | undefined;
          if (t === undefined || its === undefined) continue;
          // One whose time has passed waits behind another, whose time the queue has.
          const until = Date.parse(its.until ?? "") > Date.now() ? its.until! : first;
          const hold = { ...its, until };
          const at = Date.parse(until);
          const last = said.get(key);
          if (
            at - Date.now() < SHORT_WAIT ||
            soonOver(hold, Date.now()) ||
            (last !== undefined && at - last < SHORT_WAIT)
          )
            continue;
          // A wait on what lasts long settles by itself, and then says so.
          if ((yield* waitOn(ref, 1)).wait.settled) return;
          said.set(key, at);
          const id = String((t["ref"] as Obj)["id"]);
          const title = String(t["name"] ?? "");
          yield* emit(
            "status",
            { code: "waits", params: { task: id, hold: hold.code, until } },
            () =>
              say("follow.taskWaits", {
                id,
                titled: title !== "",
                title,
                why:
                  w.status({ ...t, state: { ...(t["state"] as Obj), wait: { ...wait, hold } } }) ??
                  w.code("hold", hold),
              }),
          );
        }
      });
    let seen = "";
    const watching = core.watch({ of: { _tag: "queue" }, fields: ["troubles"] }).pipe(
      Stream.runForEach((e) => {
        // The queue comes in `projected` events, cut to the field asked for; the
        // others, such as `live`, say nothing of it.
        const queue = ((e as Obj)["record"] as Obj | undefined)?.["fields"] as Obj | undefined;
        if (queue === undefined) return Effect.void;
        const troubles = (queue["troubles"] as ReadonlyArray<Obj>).flatMap((g) => {
          const trouble = (g["key"] as Obj)["trouble"] as Obj;
          const key = JSON.stringify(trouble);
          return trouble["of"] === "hold" &&
            typeof g["until"] === "string" &&
            (!said.has(key) || closes.has(String(trouble["code"])))
            ? [{ key, until: g["until"], ...(said.has(key) ? {} : { count: g["count"] }) }]
            : [];
        });
        soonest = new Map(troubles.map((x) => [x.key, x.until]));
        // The count too until it is said: one of these downloads may have joined others.
        const now = JSON.stringify(troubles);
        if (now === seen) return Effect.void;
        seen = now;
        return Queue.offer(look, undefined);
      }),
    );
    const looking = Effect.gen(function* () {
      yield* Queue.take(look);
      if (soonest.size > 0)
        yield* asking.withPermits(1)(
          Effect.andThen(
            tell(own),
            Effect.suspend(() => (wentOn.size === 0 ? Effect.void : tell({ under: [...wentOn] }))),
          ),
        );
      yield* Effect.sleep("1 second");
    }).pipe(Effect.forever);
    yield* Effect.raceFirst(Effect.andThen(watching, Effect.never), looking).pipe(
      Effect.ignoreCause,
    );
    return yield* Effect.never;
  });

// Says of each link an add left out as already in Downloads, where its
// download waits because that very link stopped working, why it waits and what
// gets it going.  The add had the link asked once more, which this waits for,
// a minute at most, unless `noWait`.
const sayStopped = (
  skipped: ReadonlyArray<{ readonly code: string; readonly copy?: unknown }>,
  noWait: boolean,
) =>
  Effect.gen(function* () {
    const w = yield* Wording;
    const core = yield* Core;
    const holdOf = (t: Obj) =>
      (stateOf(t).fields["wait"] as { readonly hold?: Coded & Obj } | undefined)?.hold;
    // Its step to come says that it checks the link while it waits for a person too.
    const checking = (t: Obj) => checksLink(t as never) && holdOf(t)?.["movedBy"] !== "person";
    const said = new Set<string>();
    for (const s of skipped) {
      const copy = s.copy as Obj | undefined;
      if (s.code !== "in_downloads" || copy?.["_tag"] !== "task" || !("id" in copy)) continue;
      const id = String(copy["id"]);
      if (said.has(id)) continue;
      said.add(id);
      const now = yield* core.call("get", { ref: copy }).pipe(
        Effect.map((t): Obj | undefined => t as Obj),
        Effect.orElseSucceed(() => undefined),
      );
      const t =
        now === undefined || noWait || !checking(now)
          ? now
          : Option.getOrUndefined(
              Option.flatten(
                yield* core.watch({ of: copy }).pipe(
                  Stream.map((e) => e as Obj),
                  Stream.filter((e) => e["_tag"] === "record" && !checking(e["record"] as Obj)),
                  Stream.map((e) => e["record"] as Obj),
                  Stream.runHead,
                  Effect.timeoutOption("1 minute"),
                ),
              ),
            );
      const hold = t && holdOf(t);
      if (t === undefined || hold?.code !== "link_stopped") continue;
      yield* emit("record", t, () =>
        [
          say("follow.taskNeedsYou", {
            id,
            titled: true,
            title: String(t["name"]),
            waiting: true,
            why: stoppedText(w.code("hold", hold), hold),
          }),
          ...refusedLines(id, hold),
          `  ${say("follow.getNewLink", { command: `arroxy task new-link ${id} "<new link>"` })}`,
        ].join("\n"),
      );
    }
  });

// How many downloads of `ref` are in each state, then each task that needs
// someone with what it waits on and the command that shows what it needs; the
// codes a group is keyed by are for agents, who read the JSON.
export const waitText = (wait: Wait, ref: Obj, w: Wording) => {
  const counts = new Map<string, number>();
  for (const g of wait.groups) {
    const state = String((g.key as Obj)["state"]);
    counts.set(state, (counts.get(state) ?? 0) + g.count);
  }
  // Settled with none to count: a list whose downloads were all removed, or a
  // set, chosen again as the wait ends, that no longer matches any.
  const none = wait.settled && counts.size === 0;
  if (none && !isSet(ref) && wait.leftOut === undefined) counts.set("done", 0);
  const lines = [...counts].map(([state, n]) => say("follow.stateCount", { count: n, state }));
  if (none && isSet(ref)) lines.push(say("tree.noMatch", { words: wordsOf("task") }));
  if (wait.leftOut !== undefined) {
    const { title, reason } = wait.leftOut;
    lines.push(
      say("follow.leftByList", {
        titled: title !== "",
        title,
        known: reason !== undefined,
        why: reason === undefined ? "" : w.code("turned_away", reason as Coded),
      }),
    );
  }
  // Each by its id and title, with what it waits for in its wait's words, or, with no wait, as
  // a failed task has, its failure's, worded as everywhere in this CLI.
  for (const t of wait.onPerson.tasks) {
    const waiting = (t.state as Obj)["wait"] as TaskWait | undefined;
    const failure = (t.state as Obj)["failure"] as Coded | undefined;
    const why =
      waiting !== undefined
        ? w.wait(waiting)
        : failure !== undefined
          ? w.code("failure", failure)
          : t.message;
    // Its link stopped working: how much is kept, and the command that takes a new one.
    const stopped = waiting?.hold?.code === "link_stopped" ? waiting.hold : undefined;
    lines.push(
      say("follow.taskNeedsYou", {
        id: t.ref.id,
        titled: t.title !== "",
        title: t.title,
        waiting: why !== "",
        why: stopped === undefined ? why : stoppedText(why, stopped),
      }),
    );
    if (stopped !== undefined) {
      lines.push(
        ...refusedLines(t.ref.id, stopped as Coded & Obj),
        `  ${say("follow.getNewLink", { command: `arroxy task new-link ${t.ref.id} "<new link>"` })}`,
      );
      continue;
    }
    // A question is printed with the command that answers it, after this.
    if (waiting?._tag !== "question" && waiting?._tag !== "looked_up")
      lines.push(
        `  ${say("follow.seeNeeds", { command: commandLine(["arroxy", "task", "show", t.ref.id]) })}`,
      );
  }
  if (!wait.settled) lines.push(say("follow.stillGoing"));
  return lines.join("\n");
};

// Each task that still waits though the wait has settled and no person is
// asked, the first few, by its id and title, with what it waits for.
const RESTING_SHOWN = 10;
const restingLines = (wait: Wait, w: Wording) =>
  Effect.gen(function* () {
    const core = yield* Core;
    const lines: Array<string> = [];
    let shown = 0;
    for (const g of resting(wait)) {
      const page = (yield* core.call("find", {
        of: g.of,
        page: { limit: RESTING_SHOWN },
      })) as Obj;
      for (const t of (page["records"] as ReadonlyArray<Obj> | undefined) ?? []) {
        const id = String((t["ref"] as Obj)["id"]);
        const waits = (t["state"] as Obj)["wait"] as TaskWait | undefined;
        const movedBy = (waits?.hold as Obj | undefined)?.["movedBy"] ?? waits?.["movedBy"];
        if (waits === undefined || movedBy === "person" || shown >= RESTING_SHOWN) continue;
        shown++;
        const title = String(t["name"] ?? "");
        const help = w.waitHelp(waits);
        lines.push(
          say("follow.taskWaits", { id, titled: title !== "", title, why: w.wait(waits) }),
          ...(help === undefined ? [] : [`  ${help}`]),
        );
      }
    }
    return lines;
  });

/** That a stopped download starts over at its site, while that still matters. */
export const restartLine = (task: Obj): ReadonlyArray<string> =>
  (task["summary"] as Obj | undefined)?.["restarts"] === true &&
  (task["state"] as Obj | undefined)?.["_tag"] !== "done"
    ? [say("follow.restarts", {})]
    : [];
// What the file a download's link leads straight to is, that its profile isn't
// used for it, and, until it is done, that a pause starts it over; none for any
// other download.
const fileLines = (task: Obj, w: Wording): ReadonlyArray<string> => {
  const facts = w.file(task);
  return [
    ...(facts === undefined ? [] : [facts]),
    ...(profileUnused({
      summary: task["summary"] as FileTask["summary"],
      resolved: (task["resolved"] as Obj | undefined) ?? {},
    })
      ? [say("follow.asItIs", { profile: w.name.profile(String(task["readsProfile"])) })]
      : []),
    ...(facts === undefined ? [] : restartLine(task)),
  ];
};

// A notice of the download or list `t` in the catalog's words and, under it,
// the command of each fix it offers.
const noticeSaid = (t: { readonly ref: unknown; readonly title: string }, n: Obj, w: Wording) =>
  Effect.gen(function* () {
    const offered = yield* Offered;
    // Its command names the notice it comes from, which the record holds.
    const record = { _tag: "task", ref: t.ref, notices: [n] };
    return [
      say("follow.taskNotice", {
        id: String((t.ref as Obj)["id"]),
        titled: t.title !== "",
        title: t.title,
        words: w.code("notice", n as Coded),
      }),
      ...((n["actions"] as ReadonlyArray<Obj> | undefined) ?? []).map(
        (a) => `  ${actionText(w, a, offered?.(record, a))}`,
      ),
    ];
  });

// What a settled wait's downloads brought, as finding the file is the job
// after it (`WaitAnswer`'s `made`): a few each by its title, with its files
// and how good they are; more by their folder, how many lack something and,
// for the wait of an add or of one task, the command that lists those, or all
// of them where none does; none where only ids name them, as a link that went
// on with another add's download has it.
// Then what the downloads lack and what the lists left out.
const madeLines = (wait: Wait, ref: Obj, w: Wording) =>
  Effect.gen(function* () {
    const { made } = wait;
    if (made === undefined) return [];
    const core = yield* Core;
    const lines: Array<string> = [];
    for (const d of made.each ?? []) {
      // What a link's own file is, and whether its profile acts on it, are its record's to say.
      const record =
        d.sort === undefined || d.had === true
          ? undefined
          : yield* core.call("get", { ref: d.ref }).pipe(Effect.orElseSucceed(() => undefined));
      const { media, size, state } = d.result ?? {};
      const quality = [
        ...(media?.height === undefined ? [] : [`${media.height}p`]),
        ...(size === undefined || record !== undefined ? [] : [formatBytes(language(), size)]),
      ].join(", ");
      lines.push(
        `  ${say("follow.doneTask", { title: d.title, had: String(d.had === true) })}`,
        ...(record === undefined ? [] : fileLines(record as Obj, w).map((l) => `    ${l}`)),
        ...(quality === "" ? [] : [`    ${quality}`]),
        ...(state === undefined || state === "present"
          ? []
          : [
              `    ${w.value("RecordedState", state, recordedStates[state as keyof typeof recordedStates])}`,
            ]),
        ...d.files.map((f) => `    ${f}`),
        ...(d.moreFiles === undefined
          ? []
          : [`    ${say("follow.moreFiles", { count: d.moreFiles })}`]),
      );
    }
    if (made.notices !== undefined) {
      // As a person types them: the wait's ref, where it is one request or one task.
      const whose =
        ref["_tag"] === "add" && typeof ref["key"] === "string"
          ? ["--request", ref["key"]]
          : typeof ref["id"] === "string"
            ? ["--under", ref["id"]]
            : undefined;
      const codes = (made.notices.of as { where?: { notice?: ReadonlyArray<string> } }).where
        ?.notice;
      lines.push(
        ...(made.folders === 0
          ? []
          : [
              `  ${say("follow.inFolder", {
                known: made.folder === undefined ? "no" : "yes",
                folder: made.folder ?? "",
                count: made.folders,
                size: formatBytes(language(), made.size),
              })}`,
            ]),
        ...(made.had === 0 ? [] : [`  ${say("follow.hadOfThem", { count: made.had })}`]),
        ...made.notices.most.map(
          (n) =>
            `  ${say("follow.noticeCount", { count: n.count, words: w.code("notice", n as Coded) })}`,
        ),
        ...(whose === undefined || codes === undefined
          ? []
          : [
              `  ${say("report.seeThem", {
                command: commandLine([
                  "arroxy",
                  "task",
                  "list",
                  ...whose,
                  "--state",
                  "done",
                  "--list-task",
                  "false",
                  ...codes.flatMap((c) => ["--notice", c]),
                ]),
              })}`,
            ]),
      );
    }
    for (const t of [...(made.each ?? []), ...made.lists])
      for (const n of t.notices) lines.push(...(yield* noticeSaid(t, n as Obj, w)));
    return lines;
  });

/**
 * Whether the core refused a wait for its ref naming no task or add: a
 * mistyped id, or, on a wait that follows another, one removed since.
 */
export const notFound = (r: Refused) =>
  ((r.refusal["problems"] ?? []) as ReadonlyArray<Obj>).some(
    (p) => p["code"] === "not_found" && (p["path"] as ReadonlyArray<unknown>)[0] === "ref",
  );

// A wait's answer: as the core sent it, and as this CLI reads it.
const waitOn = (ref: Obj, timeout: number | undefined) =>
  Effect.gen(function* () {
    const core = yield* Core;
    const json = yield* core.call("wait", { ref, ...(timeout === undefined ? {} : { timeout }) });
    return { json, wait: read(WaitAnswer, json) };
  });

/**
 * Waits for the torrents `ids` and says how they stand, with the command that shows
 * each one that needs the person, and which aren't there.  Answers the exit code.
 */
export const settleTorrents = (ids: ReadonlyArray<string>, timeout: number | undefined) =>
  Effect.gen(function* () {
    const ref =
      ids.length === 1 ? { _tag: "torrent", id: ids[0] } : { _tag: "torrent", where: { ids } };
    const { json, wait } = yield* sayingStopped(waitOn(ref, timeout));
    const { where } = wait.onPerson.of as {
      readonly where?: { readonly ids?: ReadonlyArray<string> };
    };
    yield* emit("wait", json, () =>
      [
        ...wait.groups.map((g) =>
          say("follow.stateCount", { count: g.count, state: String((g.key as Obj)["state"]) }),
        ),
        ...(wait.onPerson.count === 0 ? [] : (where?.ids ?? [])).map((id) =>
          say("torrent.needsYou", { command: commandLine(["arroxy", "torrent", "show", id]) }),
        ),
      ].join("\n"),
    );
    const there = new Set(
      wait.groups.flatMap(
        (g) => (g.of as { readonly where: { readonly ids: ReadonlyArray<string> } }).where.ids,
      ),
    );
    const missing = ids.filter((id) => !there.has(id));
    if (missing.length > 0)
      yield* emit("error", { code: "not_found", ids: missing }, () =>
        notFoundText({ missing: { _tag: "torrent", where: { ids: missing } } }),
      );
    return !wait.settled
      ? exitCodes.timedOut
      : missing.length > 0
        ? exitCodes.failed
        : wait.onPerson.count > 0
          ? exitCodes.onPerson
          : exitCodes.done;
  });

// The question's actions that list more of a list, deciding nothing.
const looks = new Set(["list_more", "list_all", "stop_listing", "list_again"]);
const entriesPrompts = (task: Obj) =>
  (
    ((stateOf(task).fields["question"] as Obj | undefined)?.["prompts"] as
      | ReadonlyArray<Obj>
      | undefined) ?? []
  ).filter((p) => p["_tag"] === "entries");
// How many of those intents the core has taken on each list the task's
// question lists (contract `looked`), to tell when it took one sent.
const lookedOf = (task: Obj) => JSON.stringify(entriesPrompts(task).map((p) => p["looked"]));
// Whether the core has taken a list intent sent when the task was `sent`,
// and listed what it asked for: a `looked` changed and nothing lists now.
const listedSince = (sent: Obj) => (task: Obj) =>
  lookedOf(task) !== lookedOf(sent) && !entriesPrompts(task).some((p) => p["listing"] === true);

// Whether the answer as suggested keeps a listed entry, as the window
// ticks it: one the library has starts unticked, a duplicate it skips.
export const preselectedOf = (e: Obj) => e["preselected"] === true && e["had"] !== true;

// The entries a task's which-entries question lists, every page of the
// records its prompt names, in listing order; none when it lists none.
export const listedOf = (task: Obj) =>
  Effect.gen(function* () {
    const core = yield* Core;
    return yield* listedEntries(stateOf(task).fields["question"] as Obj | undefined, (m, p) =>
      core.call(m, p),
    );
  });

// The name of the profile a task reads, as the window shows it, for where
// a suggestion comes from; none when the core can't say.
export const readsProfileName = (task: Obj) =>
  Effect.gen(function* () {
    const key = task["readsProfile"];
    if (typeof key !== "string") return undefined;
    const core = yield* Core;
    const got = (yield* core.call("get", { ref: { _tag: "profile", key } })) as Obj;
    return typeof got["message"] === "string" ? recordName(got) : undefined;
  }).pipe(Effect.orElseSucceed(() => undefined));

// A task's question: in JSON its record, then each entry it lists as a
// record of its own; as text, the question with its listed entries.
export const emitQuestion = (task: Obj) =>
  Effect.gen(function* () {
    const w = yield* Wording;
    const listed = yield* listedOf(task);
    const profile = yield* readsProfileName(task);
    yield* emit("record", task, () => questionText(task, w, listed, profile));
    for (const e of listed) yield* emit("record", e, () => "");
  });

// Why the filters, as they stand, would leave a listed entry out.
const leftOut = (out: Obj, w: Wording) => {
  const params = (out["params"] as Obj | undefined) ?? {};
  const why = w.code("turned_away", out as Coded);
  return params["sameItemAs"] === undefined
    ? why
    : say("follow.sameItemAs", { why, entry: String(params["sameItemAs"]) });
};

// One option of a choice prompt in the catalog's words: a subtitle track by
// its language and whether it is automatic, a format as its row says it,
// any other by its value.
const optionText = (choice: string, o: Obj, w: Wording) => {
  const detail = o["detail"] as Obj | undefined;
  if (choice === "quality.formats" && detail !== undefined)
    return w.format(detail, String(o["message"]));
  return choice === "subtitles.tracks" && detail !== undefined && "part" in detail
    ? w.name.track({
        ...(typeof detail["language"] === "string" ? { language: detail["language"] } : {}),
        automatic: detail["automatic"] === true,
      })
    : w.option(choice, o["value"], String(o["message"]));
};

// One option of a missing prompt: a profile by the name the client gives
// it, a kind as the Download choice names it; the core's message for a
// profile this client has no name for.
const missingOptionText = (p: Obj, o: Obj, w: Wording) => {
  const value = String(o["value"]);
  if (p["from"] !== "profile") return w.option("kind", value, String(o["message"]));
  const named = w.name.profile(value);
  return named === value ? String(o["message"]) : named;
};

// What a prompt asks about: a choice by its name, as Choices shows it;
// which entries or how many in the catalog's words, the core's only for a
// prompt a newer core adds.
const promptName = (p: Obj, w: Wording) =>
  p["_tag"] === "choice"
    ? w.value("ChoiceKey", String(p["choice"]), String(p["message"]))
    : p["_tag"] === "entries"
      ? p["howMany"] === true
        ? say("follow.howManyEntries")
        : say("follow.whichEntries", {
            entryWord: String((p["list"] as Obj | undefined)?.["entryWord"] ?? "items"),
          })
      : String(p["message"]);

// What a prompt asks, in a sentence or its name; of one about a kind the link
// lacks, what it lacks, then what it has.
const promptAsks = (p: Obj, w: Wording): ReadonlyArray<string> => {
  if (p["_tag"] !== "missing") return [promptName(p, w)];
  const count = p["entries"];
  const why = p["why"] as Obj | undefined;
  const kindText = (kind: unknown) => say("follow.missingKind", { kind: String(kind) });
  const has = new Intl.ListFormat(language()).format(
    ((p["has"] as ReadonlyArray<string>) ?? []).map(kindText),
  );
  return typeof count === "number"
    ? [
        // What they lack, as the core's reason names it.
        say("follow.missingEntriesTitle", {
          count,
          kind: kindText((why?.["params"] as Obj | undefined)?.["kind"] ?? p["kind"]),
        }),
        say("follow.missingEntriesHas", { count, has }),
      ]
    : [w.code("reason", why as unknown as Coded), say("follow.missingHas", { has })];
};

// The question a task waits on a person for; none while it is still being looked up.
const askedOf = (task: Obj) => {
  const { question, wait } = stateOf(task).fields as {
    readonly question?: Obj;
    readonly wait?: TaskWait;
  };
  return wait?._tag === "question" && question?.["pending"] !== true ? question : undefined;
};
/** The command that shows what a task asks with its options, and answers it; none for a task that waits for no answer. */
export const answerLine = (task: Obj): string | undefined =>
  askedOf(task) === undefined
    ? undefined
    : say("follow.answerIt", {
        command: commandLine(["arroxy", "answer", String((task["ref"] as Obj)["id"])]),
      });
/** What a task that waits for an answer asks, a line for each thing, then `answerLine`; none for any other. */
export const asksLines = (task: Obj, w: Wording): ReadonlyArray<string> => {
  const answer = answerLine(task);
  if (answer === undefined) return [];
  const prompts = (askedOf(task)?.["prompts"] as ReadonlyArray<Obj> | undefined) ?? [];
  return [
    ...prompts.flatMap((p) => {
      const [what, ...more] = promptAsks(p, w);
      return [say("follow.asksFor", { what }), ...more.map((l) => `  ${l}`)];
    }),
    answer,
  ];
};

// When a choice prompt acts, from its `actsWhile`, in the names its
// question shows: "only while Download is Video or Picture".
const actsWhileText = (p: Obj, prompts: ReadonlyArray<Obj>, w: Wording) => {
  const terms = p["actsWhile"] as ReadonlyArray<ReadonlyArray<Obj>> | undefined;
  if (terms === undefined) return undefined;
  const condition = (c: Obj) => {
    const key = String(c["choice"]);
    const asked = prompts.find((x) => x["_tag"] === "choice" && x["choice"] === key);
    const name = asked === undefined ? w.value("ChoiceKey", key) : promptName(asked, w);
    const values = c["values"] as ReadonlyArray<unknown> | undefined;
    if (values === undefined) return say("follow.isSet", { name });
    const options = (asked?.["options"] as ReadonlyArray<Obj> | undefined) ?? [];
    const named = values.map((v) => {
      const o = options.find((x) => JSON.stringify(x["value"]) === JSON.stringify(v));
      return o !== undefined
        ? optionText(key, o, w)
        : v === null
          ? say("follow.notSet")
          : JSON.stringify(v);
    });
    return say("follow.isValue", { name, values: joined("follow.either", named) });
  };
  return say("follow.onlyWhile", {
    condition: joined(
      "follow.orWhile",
      terms.map((t) => joined("follow.both", t.map(condition))),
    ),
  });
};

// What a choice prompt suggests, its preselection, and where that comes
// from, as the task resolves the choice: "suggested: 1080p, built into
// 1080p video". `profile`: the name of the profile the task reads.
const suggestionText = (p: Obj, task: Obj, w: Wording, profile: string | undefined) => {
  if (!("preselected" in p) || p["preselected"] === undefined) return undefined;
  const value = p["preselected"];
  const option = ((p["options"] as ReadonlyArray<Obj> | undefined) ?? []).find(
    (o) => JSON.stringify(o["value"]) === JSON.stringify(value),
  );
  const shown =
    option !== undefined
      ? optionText(String(p["choice"]), option, w)
      : typeof value === "string"
        ? value
        : JSON.stringify(value);
  const r = (task["resolved"] as Obj | undefined)?.[String(p["choice"])] as Obj | undefined;
  const reason = r?.["reason"] as Coded | undefined;
  const from =
    r === undefined
      ? undefined
      : r["source"] === "built_in"
        ? profile === undefined
          ? say("follow.builtInOwn")
          : say("follow.builtIn", { profile })
        : r["source"] === "automatic"
          ? reason === undefined
            ? say("follow.automatic")
            : w.code("reason", reason)
          : r["layer"] === "defaults" || r["layer"] === "type_defaults"
            ? say("follow.fromDefaults")
            : r["layer"] === "profile"
              ? profile === undefined
                ? say("follow.fromOwn")
                : say("follow.fromProfile", { profile })
              : undefined;
  return from === undefined
    ? say("follow.suggested", { shown })
    : say("follow.suggestedFrom", { shown, from });
};

// The channel's tabs the catalog names, for the question that asks over one.
const tabs: ReadonlySet<string> = new Set([
  "videos",
  "shorts",
  "streams",
  "podcasts",
  "releases",
  "playlists",
]);

// What each of a list's downloads is made as, as the plan of its question `q`
// has it, under the line that counts its entries.
const eachLines = (q: Obj): ReadonlyArray<string> => {
  const each = q["plan"] === undefined ? undefined : read(PlanAnswer, q["plan"]).planned[0]?.each;
  return each === undefined ? [] : [`    ${eachWords(wordsFor(), each).join(", ")}`];
};

// A question as text: each prompt with its options, numbered where a
// number picks one (`numbered`), else bulleted, the one it suggests
// marked, what it suggests and where that comes from, and the answers it
// acts under; its listed entries (`listedOf`), the command that answers it
// as it stands, and those that list more.
// `profile`: the name of the profile the task reads.
export const questionText = (
  task: Obj,
  w: Wording,
  listed: ReadonlyArray<Obj> = [],
  profile?: string,
) => {
  const id = String((task["ref"] as Obj)["id"]);
  const q = stateOf(task).fields["question"] as Obj | undefined;
  if (q === undefined) return say("follow.asksNothing", { id });
  if (q["pending"] === true) {
    const wait = stateOf(task).fields["wait"] as TaskWait | undefined;
    if (
      wait === undefined ||
      (wait.hold === undefined ? wait._tag !== "paused" : wait.hold.code === "looking_up")
    )
      return say("follow.lookingUp", { id });
    const help = w.waitHelp(wait);
    return [
      say("follow.waitsToAsk", { id, why: w.wait(wait) }),
      ...(help === undefined ? [] : [`  ${help}`]),
      `  ${say("follow.seeNeeds", { command: commandLine(["arroxy", "task", "show", id]) })}`,
    ].join("\n");
  }
  const lines = [say("follow.asks", { id })];
  const prompts = (q["prompts"] as ReadonlyArray<Obj>) ?? [];
  for (const p of prompts) {
    if (p["_tag"] === "choice") {
      lines.push(`  ${promptName(p, w)}  (${w.flag(String(p["choice"]))})`);
      const suggested = JSON.stringify(p["preselected"]);
      if (p["choice"] === "quality.formats" && p["options"] !== undefined)
        lines.push(...formatsLines(p, q, w));
      else {
        const options = (p["options"] as ReadonlyArray<Obj> | undefined) ?? [];
        const mark = marksOf(options);
        options.forEach((o, i) =>
          lines.push(
            `    ${mark(i)} ${optionText(String(p["choice"]), o, w)}  ${JSON.stringify(o["value"])}${JSON.stringify(o["value"]) === suggested ? `  ${say("follow.suggestedMark")}` : ""}`,
          ),
        );
      }
      const suggestion = suggestionText(p, task, w, profile);
      if (suggestion !== undefined) lines.push(`    (${suggestion})`);
      const acts = actsWhileText(p, prompts, w);
      if (acts !== undefined) lines.push(`    (${acts})`);
      if (p["choice"] === "section.range") lines.push(...partLines(q["offer"] as Obj | undefined));
    } else if (p["_tag"] === "missing") {
      const [lacks, has] = promptAsks(p, w);
      lines.push(`  ${lacks}  (--instead <value>)`, `    ${has}`);
      if (typeof p["entries"] === "number") lines.push(`    ${say("follow.missingEntriesSkip")}`);
      const suggested = p["preselected"];
      const options = (p["options"] as ReadonlyArray<Obj> | undefined) ?? [];
      const mark = marksOf(options);
      options.forEach((o, i) =>
        lines.push(
          `    ${mark(i)} ${missingOptionText(p, o, w)}  ${JSON.stringify(o["value"])}${o["value"] === suggested ? `  ${say("follow.suggestedMark")}` : ""}`,
        ),
      );
    } else {
      lines.push(
        `  ${promptName(p, w)}  (${p["howMany"] === true ? "--how-many N, --profile-for-all <profile>" : "--keep <ids>|none, --all-but <ids>, --but <ids>, --also <ids>, --again <ids>, --profile-for-all <profile>, --profile <ids>=<profile>, --paused, --yes"})`,
      );
      const tab = ((p["list"] as Obj | undefined)?.["tab"] as string | undefined) ?? "";
      if (tabs.has(tab)) lines.push(`    ${say("follow.overTab", { tab })}`);
      // How many it holds in the site's word for them, and how many of
      // those the library has.
      const entryWord = String((p["list"] as Obj | undefined)?.["entryWord"] ?? "items");
      const total = p["total"] as number | undefined;
      const had = (p["had"] as number | undefined) ?? 0;
      const hadRest = (p["hadRest"] as number | undefined) ?? 0;
      const listedCount = (p["listed"] as Obj | undefined)?.["count"] as number | undefined;
      const held = total ?? listedCount;
      if (held !== undefined && (total !== undefined || held > 0))
        lines.push(
          `    ${say("follow.entryCount", { held, entryWord, partial: total === undefined, had, hadRest })}`,
        );
      lines.push(...eachLines(q));
      if (p["listing"] === true) lines.push(`    ${say("follow.listingMore")}`);
      const failed = p["failed"] as Obj | undefined;
      if (failed !== undefined) {
        // A walk's reason carries no message of its own, so the contract's
        // English, filled, stands in where the catalog can't word it: a
        // param value this CLI's contract doesn't know.
        const code = String(failed["code"]);
        const params = failed["params"] as Obj | undefined;
        const message = fill(failures[code as keyof typeof failures]?.message ?? code, params);
        lines.push(
          `    ${say("follow.listingStopped", { why: w.code("failure", { code, message, params }) })}`,
        );
      }
      // Each entry with its position, its length, who made it and when it
      // came out when the site says, "preselected" for one the answer as
      // suggested keeps, "have it" for one the library has, and why the
      // filters would leave one out or can't judge it; then what the preselection takes of
      // the entries not listed yet.
      for (const e of listed) {
        const out = e["out"] as Obj | undefined;
        const day =
          ((e["numbers"] as Obj | undefined)?.["date"] as Obj | undefined)?.["day"] ??
          (e["catalog"] as Obj | undefined)?.["date"];
        const length = [
          rowLength(e["duration"]),
          typeof e["by"] === "string" ? e["by"] : undefined,
          typeof day === "string" ? day : undefined,
        ]
          .flatMap((part) => (part === undefined ? [] : [`  ${part}`]))
          .join("");
        const file = ((e["actions"] ?? []) as ReadonlyArray<Obj>).find(
          (a) => a["code"] === "show_folder",
        )?.["params"] as Obj | undefined;
        const haveIt =
          e["had"] !== true
            ? undefined
            : typeof file?.["path"] === "string"
              ? say("follow.haveItAt", { path: file["path"] })
              : say("follow.haveIt");
        const unsaid = e["unsaid"] as ReadonlyArray<string> | undefined;
        const why =
          out !== undefined
            ? leftOut(out, w)
            : unsaid === undefined
              ? undefined
              : say("follow.unsaidBy", {
                  filters: w.name.list(unsaid.map((k) => w.value("ChoiceKey", k))),
                });
        lines.push(
          `    ${String(e["position"] ?? "").padStart(4)}  ${String((e["ref"] as Obj)["entry"])}  ${String(e["title"] ?? "")}${length}${preselectedOf(e) ? `  ${say("follow.preselectedMark")}` : ""}${haveIt === undefined ? "" : `  ${haveIt}`}${why === undefined ? "" : `  (${why})`}`,
        );
      }
      if (p["howMany"] !== true && (p["more"] === true || p["listing"] === true)) {
        const restCount =
          total === undefined ? undefined : Math.max(0, total - (listedCount ?? listed.length));
        const upTo = p["preselectsRestUpTo"] as number | undefined;
        const how =
          p["preselectsRest"] !== true
            ? "none"
            : upTo !== undefined && (restCount === undefined || upTo < restCount)
              ? "upTo"
              : "all";
        lines.push(
          `    ${say("follow.restPreselected", { how, kept: upTo ?? 0, known: restCount !== undefined, count: restCount ?? 0, entryWord })}`,
        );
      }
    }
  }
  // How many the answer as it stands starts, or adds paused (`Size.paused`),
  // and whether it needs a yes, then the command that answers it so.
  const answer = q["answer"] as Obj | undefined;
  const size = answer?.["size"] as Obj | undefined;
  if (size !== undefined)
    lines.push(
      say(size["paused"] === true ? "follow.answeringAdds" : "follow.answeringStarts", {
        size: sizeText(size),
        ask: size["ask"] === true,
      }),
    );
  if (answer !== undefined)
    lines.push(
      say("follow.takeSuggested", {
        command: commandLine(["arroxy", "answer", id, ...answerWords(prompts, answer)]),
      }),
    );
  // Seeing more of the list decides nothing: a command of its own.
  for (const a of (q["actions"] as ReadonlyArray<Obj> | undefined) ?? [])
    if (looks.has(String(a["code"])))
      lines.push(
        say("report.actionRun", {
          action: w.code("action", a as Coded),
          command: `arroxy task ${String(a["code"]).replaceAll("_", "-")} ${id}${a["code"] === "list_more" ? " [--to <position>]" : ""}`,
        }),
      );
  return lines.join("\n");
};

// What a format's card in the window says beside its main words: HDR, a
// sound's channels and sample rate where unusual, a levelled copy that is
// a tile of its own, what the site marks on it, and its size.
const formatWords = (d: Obj): ReadonlyArray<string> => {
  const size = d["size"] as number | undefined;
  const approx = d["sizeApprox"] as number | undefined;
  const sound = unusualSound(d as { channels?: number; sampleRate?: number });
  return [
    d["hdr"] === true ? "HDR" : undefined,
    sound.channels === "mono"
      ? "mono"
      : sound.channels === "surround"
        ? "5.1"
        : sound.channels !== undefined
          ? say("follow.channels", { count: sound.channels })
          : undefined,
    sound.kHz === undefined ? undefined : say("follow.kHz", { kHz: sound.kHz }),
    d["drc"] === true ? say("follow.stableVolume") : undefined,
    d["segmented"] === true ? say("follow.streamed") : undefined,
    typeof d["noPart"] === "string" ? say("follow.wholeOnly") : undefined,
    d["enhancedBitrate"] === true ? say("follow.enhancedBitrate") : undefined,
    typeof d["flaw"] === "string" ? d["flaw"] : undefined,
    d["spatialAudio"] === true ? say("follow.spatialAudio") : undefined,
    d["aiUpscaled"] === true ? say("follow.aiUpscaled") : undefined,
    size !== undefined
      ? formatBytes(language(), size)
      : approx !== undefined
        ? say("follow.aboutSize", { size: formatBytes(language(), approx) })
        : undefined,
  ].filter((x) => x !== undefined);
};

// The formats prompt's options as the window's picker groups them, each
// numbered as `answer` takes it: the picture's, each sound track's tiles,
// the original track first, those that carry picture and sound together,
// any others, then the subtitle tracks, one line each.  A sound tile is one
// option however many copies it stands for, its Stable volume twin named
// on its line: no number takes a twin, which only `--set` names (contract
// `Prompt`, the formats prompt's `detail`).  The window's dot, the exact
// formats preselected or else the plan's picks of the picture and the
// sound, shows as "suggested".  Each line ends with the format's id, and
// each group with its part, which `--set` names.
const formatsLines = (p: Obj, q: Obj, w: Wording): ReadonlyArray<string> => {
  const parts = ((q["offer"] as Obj | undefined)?.["parts"] as ReadonlyArray<Obj>) ?? [];
  const partOf = (id: string | undefined) => parts.find((x) => x["id"] === id);
  const preselected = Array.isArray(p["preselected"])
    ? (p["preselected"] as ReadonlyArray<Obj>)
    : [];
  const planned = (
    (((q["plan"] as Obj | undefined)?.["planned"] as ReadonlyArray<Obj> | undefined)?.[0]?.[
      "picks"
    ] as ReadonlyArray<Obj> | undefined) ?? []
  ).filter((k) => k["kind"] === "picture" || k["kind"] === "sound");
  const dots = new Set(
    (preselected.length > 0 ? preselected : planned).map((x) => String(x["format"])),
  );
  type Row = {
    readonly n: number;
    readonly message: string;
    readonly detail: Obj;
    readonly id: string;
    readonly parts: ReadonlyArray<string>;
  };
  const rows: ReadonlyArray<Row> = ((p["options"] as ReadonlyArray<Obj>) ?? []).map((o, i) => {
    const value = (Array.isArray(o["value"]) ? o["value"] : []) as ReadonlyArray<Obj>;
    const detail = (o["detail"] as Obj | undefined) ?? {};
    const tile = typeof detail["part"] === "string" ? [detail["part"]] : undefined;
    return {
      n: i + 1,
      message: w.format(detail, String(o["message"])),
      detail,
      id: String(value[0]?.["format"] ?? ""),
      parts: tile ?? value.flatMap((v) => (v["parts"] as ReadonlyArray<string> | undefined) ?? []),
    };
  });
  const kinds = (r: Row) => new Set(r.parts.map((id) => partOf(id)?.["kind"]));
  // Each group's place: picture, sound, both, others, subtitles.
  const rank = (r: Row) => {
    const k = kinds(r);
    if (k.size === 1 && k.has("subtitle")) return 4;
    if (k.has("picture") && k.has("sound")) return 2;
    if (k.size === 1 && k.has("picture")) return 0;
    if (k.size === 1 && k.has("sound")) return partOf(r.parts[0])?.["original"] === true ? 1 : 1.5;
    return 3;
  };
  const groups = new Map<string, Array<Row>>();
  for (const r of rows) {
    const key = r.parts.join(", ");
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  const ordered = [...groups.entries()].toSorted((a, b) => rank(a[1][0]!) - rank(b[1][0]!));
  const tiles = soundTilesOf(p["options"] as Parameters<typeof soundTilesOf>[0]);
  const tileOf = (r: Row) => tiles.find((t) => t.part === r.parts[0] && t.format === r.id);
  // Whether its number takes what is suggested; a suggested twin no number takes.
  const suggested = (r: Row) => (tileOf(r)?.copies ?? [r.id]).some((c) => dots.has(c));
  const twinSuggested = (r: Row) => {
    const twin = tileOf(r)?.twin;
    return twin !== undefined && dots.has(twin);
  };
  const line = (r: Row) => {
    const twin = tileOf(r)?.twin;
    const words = labels([r.message, ...formatWords(r.detail)]);
    return `      ${r.n}. ${words}  ${r.id}${twin === undefined ? "" : `  ${say("follow.twinCopy", { twin })}`}${suggested(r) ? `  ${say("follow.suggestedMark")}` : twinSuggested(r) ? `  ${say("follow.twinSuggested")}` : ""}`;
  };
  const heading = (key: string, first: Row) => {
    const k = kinds(first);
    if (k.has("picture") && k.has("sound")) return `    ${say("follow.pictureAndSound")}  (${key})`;
    if (k.size === 1 && k.has("picture")) return `    ${say("follow.picture")}  (${key})`;
    const part = partOf(first.parts[0]);
    if (k.size === 1 && k.has("sound")) {
      const tags = [
        part?.["original"] === true ? say("follow.original") : undefined,
        part?.["aiDubbed"] === true ? say("follow.aiDubbed") : undefined,
        part?.["audioDescription"] === true ? say("follow.audioDescription") : undefined,
      ].filter((t) => t !== undefined);
      const sound =
        typeof part?.["language"] === "string"
          ? say("follow.soundIn", { language: part["language"] })
          : say("follow.sound");
      return `    ${labels([sound, ...tags])}  (${key})`;
    }
    return `    ${say("follow.other")}  (${key})`;
  };
  const subtitle = (key: string, of: ReadonlyArray<Row>) => {
    const part = partOf(of[0]!.parts[0]);
    const name = labels(
      [
        typeof part?.["language"] === "string" ? part["language"] : key,
        part?.["automatic"] === true ? say("follow.madeAutomatically") : undefined,
      ].filter((x) => x !== undefined),
    );
    return `      ${name}  (${key})  ${of.map((r) => `${r.n}. ${r.message} ${r.id}`).join("  ")}`;
  };
  // The example takes only numbers that give what they show: never one
  // whose twin is what is suggested.
  const shown = ordered.flatMap(([, of]) => of).filter((r) => !twinSuggested(r));
  const dotted = shown.filter(suggested);
  const example = (
    dotted.length > 0
      ? dotted
      : ordered.flatMap(([, of]) => of.filter((r) => !twinSuggested(r)).slice(0, 1)).slice(0, 2)
  ).map((r) => r.n);
  const out = [
    `    ${say("follow.formatsHint", { example: example.join(" "), shape: '[{"format":"<id>","parts":["<part>"]}, …]' })}`,
  ];
  let subtitles = false;
  for (const [key, of] of ordered) {
    if (rank(of[0]!) === 4) {
      if (!subtitles) out.push(`    ${say("follow.subtitles")}`);
      subtitles = true;
      out.push(subtitle(key, of));
      continue;
    }
    out.push(heading(key, of[0]!), ...of.map(line));
  }
  return out;
};

// What the part to download is picked from, as the offer says: the item's
// length and where its link starts, each chapter by its title and times
// with the part that takes it whole, as the part's flags take it; or that
// the part can only be typed as times, with no length to check it by.
export const partLines = (offer: Obj | undefined): ReadonlyArray<string> => {
  const duration = offer?.["duration"] as number | undefined;
  const start = offer?.["start"] as number | undefined;
  const chapters =
    (offer?.["chapters"] as
      | ReadonlyArray<{ readonly title?: string; readonly start: number; readonly end: number }>
      | undefined) ?? [];
  const range = (from: number, to?: number) =>
    [
      from > 0 ? `--section.range-from ${lengthText(from)}` : undefined,
      to === undefined ? undefined : `--section.range-to ${lengthText(to)}`,
    ]
      .filter((x) => x !== undefined)
      .join(" ");
  const startLine =
    start === undefined
      ? []
      : [`    ${say("follow.linkStarts", { time: lengthText(start), command: range(start) })}`];
  if (duration === undefined) return [`    ${say("follow.lengthUnknown")}`, ...startLine];
  return [
    `    ${say("follow.runs", { length: lengthText(duration), chapters: chapters.length })}`,
    ...startLine,
    ...chapters.map(
      (c, i) =>
        `    - ${c.title ?? say("follow.chapter", { n: i + 1 })}  ${say("follow.span", { from: lengthText(c.start), to: lengthText(c.end) })}  ${range(c.start, c.end === duration ? undefined : c.end)}`,
    ),
  ];
};

// A prompt's options are numbered, and a number typed picks the option it
// numbers, only where no option's value reads as a number: there a typed
// number is a value, so the options are bulleted instead.
const numbered = (options: ReadonlyArray<Obj>) =>
  options.every((o) => {
    const v = o["value"];
    return typeof v !== "number" && !(typeof v === "string" && /^\d+$/.test(v));
  });
const marksOf = (options: ReadonlyArray<Obj>) => {
  const n = numbered(options);
  return (i: number) => (n ? `${i + 1}.` : "-");
};
const numberedAt = (options: ReadonlyArray<Obj>, text: string) => {
  const n = /^\d+$/.test(text) ? Number(text) : 0;
  return numbered(options) && n >= 1 && n <= options.length ? options[n - 1] : undefined;
};

// One option of a prompt that lists them, as its question names it.
const optionWords = (p: Obj, o: Obj, w: Wording) =>
  p["_tag"] === "missing" ? missingOptionText(p, o, w) : optionText(String(p["choice"]), o, w);

// The option of a prompt that typed text names: its number as shown, its
// value, as JSON or as the text itself, the name the question gives it, or
// the core's, which an agent reads in the JSON, in that order, so a number
// is a place even where a name is that number.  None, for text that names
// none of them, or a name several share.
const optionNamed = (p: Obj, text: string, w: Wording): Obj | undefined => {
  const options = (p["options"] as ReadonlyArray<Obj> | undefined) ?? [];
  let parsed: unknown = text;
  try {
    parsed = JSON.parse(jsonTyped(text));
  } catch {
    // the text itself
  }
  const called = (name: (o: Obj) => string) => {
    const these = options.filter((o) => name(o).toLowerCase() === text.toLowerCase());
    return these.length === 1 ? these[0] : undefined;
  };
  return (
    numberedAt(options, text) ??
    options.find(
      (o) => o["value"] === text || JSON.stringify(o["value"]) === JSON.stringify(parsed),
    ) ??
    called((o) => optionWords(p, o, w)) ??
    called((o) => String(o["message"]))
  );
};

// The value of the option of a missing prompt that typed text names
// (`optionNamed`), or none.
export const insteadOf = (
  p: Obj,
  text: string,
  w: Wording,
): { readonly value: unknown } | undefined => {
  const named = optionNamed(p, text, w);
  return named === undefined ? undefined : { value: named["value"] };
};

// The options of a prompt as its question lists them, for a refusal to
// name: each one's number and name, or, where the options are bulleted,
// its name and key, since names may repeat.  `optionNamed` takes the
// number, the key or the name.
export const insteadShown = (p: Obj, w: Wording): string => {
  const options = (p["options"] as ReadonlyArray<Obj> | undefined) ?? [];
  const n = numbered(options);
  const mark = marksOf(options);
  return labels(
    options.map((o, i) =>
      n
        ? `${mark(i)} ${optionWords(p, o, w)}`
        : `${optionWords(p, o, w)} ${JSON.stringify(o["value"])}`,
    ),
  );
};

// The words after `arroxy answer <id>` that answer as it stands: the
// suggested option of a link's missing prompt, which no Accept takes for
// the person, by `--instead` (a list's, left alone, skips its entries, so
// it gets none); else `--yes`, which sends the answer the core composed,
// every choice left `accepted` so it keeps its source.  No other flag
// sends it, so `--yes` also says yes to the answer's size; the line that
// says how many it starts comes first.
const answerWords = (prompts: ReadonlyArray<Obj>, answer: Obj) => {
  const slots = (answer["slots"] as ReadonlyArray<Obj> | undefined) ?? [];
  // `--instead` fills the first missing prompt, as `answer` reads it.
  const index = prompts.findIndex((p) => p["_tag"] === "missing");
  const p = prompts[index];
  if (
    p !== undefined &&
    p["skip"] !== true &&
    typeof p["preselected"] === "string" &&
    slots.some((s) => s["need"] === "answer" && s["prompt"] === index)
  )
    return ["--instead", p["preselected"]];
  return ["--yes"];
};

// What a typed answer to a choice prompt sends: the option it names
// (`optionNamed`), or none, since a prompt that lists options is answered
// with one of them (contract `Prompt`); or, where the prompt lists none, such
// as a folder, the text as the choice's flag reads it (`Wording.typed`).
// Where each option is a list, as a format or a subtitle track is, several
// numbers, comma- or space-separated, take them together.
export const pickOption = (
  p: Obj,
  text: string,
  w: Wording,
): { readonly value: unknown } | undefined => {
  const options = p["options"] as ReadonlyArray<Obj> | undefined;
  if (options === undefined) return { value: w.typed(String(p["choice"]), text) };
  const numbers = text.split(/[\s,]+/).filter((x) => x !== "");
  if (
    numbered(options) &&
    numbers.length > 1 &&
    numbers.every((x) => /^\d+$/.test(x) && Number(x) >= 1 && Number(x) <= options.length)
  ) {
    const values = numbers.map((x) => exact(options[Number(x) - 1]!)["value"]);
    if (values.every(Array.isArray)) return { value: values.flat() };
  }
  const named = optionNamed(p, text, w);
  return named === undefined ? undefined : { value: exact(named)["value"] };
};

// Asks for a time in the words the renderer takes (`90`, `1:30`, `1:02:05`),
// again while the answer isn't one; empty is none, which `end` says the
// start or the end of the part.
const askTime = (name: string, end: "from" | "to") =>
  Effect.gen(function* () {
    let again: string | undefined;
    for (;;) {
      const typed = yield* ask(
        again === undefined
          ? say("follow.askTime", { name, end })
          : say("follow.askTimeAgain", { name, end, typed: again }),
      );
      const read = lengthTyped(typed);
      if (read.ok) return read.value;
      again = typed.trim();
    }
  });

// The value of the option of prompt `p` that `typed`, then each line typed
// after it, names (`pick`): one that names none is refused as `answer`
// refuses it and asked again, and an empty one leaves the prompt
// (undefined), or, where the prompt is `required`, is asked again, saying
// its options, until input ends, which leaves it.
const askOption = (
  p: Obj,
  w: Wording,
  id: string,
  typed: string,
  pick: (p: Obj, text: string, w: Wording) => { readonly value: unknown } | undefined,
  required: boolean,
) =>
  Effect.gen(function* () {
    let line = typed;
    for (;;) {
      if (line !== "") {
        const chosen = pick(p, line, w);
        if (chosen !== undefined) return chosen;
        yield* stderr(
          say("questions.insteadUnknown", { id, given: line, offered: insteadShown(p, w) }),
        );
      } else if (!required || !(yield* canAsk)) return undefined;
      else yield* stderr(say("questions.pickOne", { offered: insteadShown(p, w) }));
      line = (yield* ask(`${promptName(p, w)}: `)).trim();
    }
  });

// Sends the answer the core composed, `fills` in its slots, and answers the
// core's report.  When its size asks (contract `Size`), the answer
// needs the person's yes in its `sizeOk` slot (contract `SizeOk`): `yes`
// gives `true` ahead, else the CLI asks once the core says how many, where
// it may ask, and sends the size it showed.
export const sendAnswer = (action: Obj, fills: ReadonlyArray<Fill>, yes: boolean) =>
  Effect.gen(function* () {
    const core = yield* Core;
    const slot = slotNeeding(action, "sizeOk");
    const send = (sizeOk: true | Obj | undefined) => {
      const { method, payload } = forward(
        exact(action)["call"] as never,
        [
          ...fills,
          ...(sizeOk !== undefined && slot !== undefined
            ? [{ at: slot["at"] as ReadonlyArray<string | number>, value: sizeOk }]
            : []),
        ] as never,
      );
      return core.call(method, payload);
    };
    const report = yield* send(yes ? true : undefined);
    const asked = yes || slot === undefined ? undefined : sizeSkip(report);
    if (asked === undefined) return report;
    const size = (asked.params ?? {}) as Obj;
    const words = size["paused"] === true ? "follow.answerAdds" : "follow.answerStarts";
    return (yield* confirmed(say(words, { size: sizeText(size) }), false))
      ? yield* send(size)
      : report;
  });

// Asks one task's question in the terminal, prompt by prompt (an empty line
// keeps what is preselected, but a part left empty at both ends is the whole
// item), skipping one the picks before it leave acting
// on nothing, and sends the answer the core composed.
const askInTerminal = (task: Obj) =>
  Effect.gen(function* () {
    const w = yield* Wording;
    const core = yield* Core;
    const q = stateOf(task).fields["question"] as Obj | undefined;
    const action = q?.["answer"] as Obj | undefined;
    if (q === undefined || action === undefined) return;
    yield* stdout(questionText(task, w, yield* listedOf(task), yield* readsProfileName(task)));
    const acts = (q["actions"] as ReadonlyArray<Obj> | undefined) ?? [];
    const accepts = acts.some((a) => a["code"] === "accept");
    // Listing more first asks again over what it lists.
    const more = acts.find((a) => a["code"] === "list_more");
    if (more !== undefined && /^y(es)?$/i.test((yield* ask(say("follow.listMoreFirst"))).trim())) {
      const { method, payload } = forward(exact(more)["call"] as never, [] as never);
      yield* reportWrite(yield* core.call(method, payload));
      // Asked again once what it lists is listed, not at a record from
      // before the core took it, or followed on once the task is gone.
      yield* core.watch({ of: task["ref"] }).pipe(
        Stream.map((e) => e as Obj),
        Stream.filter(
          (e) =>
            e["_tag"] === "left" ||
            (e["_tag"] === "record" && listedSince(task)(e["record"] as Obj)),
        ),
        Stream.runHead,
      );
      return;
    }
    const fills: Array<Fill> = [];
    const prompts = (q["prompts"] as ReadonlyArray<Obj>) ?? [];
    const picked = new Map<string, unknown>();
    const pickOf = (choice: string) =>
      picked.has(choice) ? { value: picked.get(choice) } : undefined;
    for (const [index, p] of prompts.entries()) {
      const slot = answerSlot(action, index);
      if (slot === undefined || !actsUnder(p, prompts, pickOf)) continue;
      const at = slot["at"] as ReadonlyArray<string | number>;
      if (p["_tag"] === "choice" && p["choice"] === "section.range") {
        // A part is two times a person can say; both empty is the whole.
        const from = yield* askTime(promptName(p, w), "from");
        const to = yield* askTime(promptName(p, w), "to");
        const value =
          from === undefined && to === undefined
            ? wholeOver(p["preselected"])
            : {
                ...(from === undefined ? {} : { from }),
                ...(to === undefined ? {} : { to }),
              };
        if (value !== undefined) {
          picked.set("section.range", value);
          fills.push({ at, value });
        }
        continue;
      }
      const typed = (yield* ask(`${promptName(p, w)}: `)).trim();
      const id = String((task["ref"] as Obj)["id"]);
      // A question with no Accept, such as one about a kind the link lacks,
      // is answered only by an option the person takes: an empty line takes
      // the suggestion it shows, and where it shows none, asks again.  Input
      // that ends first answers nothing, and the question waits.
      if (p["_tag"] === "missing" && !accepts) {
        const chosen =
          typed === "" && p["preselected"] !== undefined
            ? { value: p["preselected"] }
            : yield* askOption(p, w, id, typed, insteadOf, true);
        if (chosen === undefined) return;
        fills.push({ at, value: chosen.value });
        continue;
      }
      if (typed === "") continue;
      if (p["_tag"] === "choice") {
        const chosen = yield* askOption(p, w, id, typed, pickOption, false);
        if (chosen !== undefined) {
          picked.set(String(p["choice"]), chosen.value);
          fills.push({ at, value: chosen.value });
        }
      } else if (p["_tag"] === "missing") {
        const chosen = yield* askOption(p, w, id, typed, insteadOf, false);
        if (chosen !== undefined) fills.push({ at, value: chosen.value });
      } else if (p["howMany"] === true) fills.push({ at, value: howManyValue(typed) });
      else fills.push({ at, value: keepValue(typed) });
    }
    yield* reportWrite(yield* sendAnswer(action, fills, false));
  });

// Whether the core said it was stopping, by ending a watch of its queue,
// as it does only then: read once the session closed, after the
// watch ended, so its end counts if the core sent it before it hung up.  It asks
// for a field that takes no count of the downloads, which each change would redo.
const toldStopping = Effect.gen(function* () {
  const core = yield* Core;
  const watching = yield* core
    .watch({ of: { _tag: "queue" }, fields: ["daemon"] })
    .pipe(Stream.runDrain, Effect.exit, Effect.forkScoped);
  return Effect.map(Fiber.join(watching), EffectExit.isSuccess);
});

// Runs `waiting`, a wait on the core.  A core that said it was stopping
// before it closed the session was stopped, and the CLI says so with how to
// start one; any other close is no core.
const sayingStopped = <A, E, R>(waiting: Effect.Effect<A, E | ConnectError, R>) =>
  Effect.gen(function* () {
    const told = yield* toldStopping;
    return yield* waiting.pipe(
      Effect.catchIf(
        (e): e is ConnectError => e instanceof ConnectError,
        (e) =>
          Effect.gen(function* () {
            if (e.code === "closed" && (yield* told)) return yield* coreStopped(dataFolder());
            return yield* e;
          }),
      ),
    );
  }).pipe(Effect.scoped);

// Follows a wait to its end.  Each question a task waits on is asked then
// and there when the CLI may ask, and the wait goes on; otherwise it is
// printed with its options, so a script or an agent can answer it.
export const settle = (ref: Obj, timeout: number | undefined) =>
  Effect.gen(function* () {
    const asking = Semaphore.makeUnsafe(1);
    const held: Held = { asking, wentOn: new Set(), look: yield* Queue.sliding<void>(1) };
    return yield* sayingStopped(
      Effect.raceAllFirst([
        following(ref, timeout, asking),
        sayingHeld(ref, held),
        ...(ref["_tag"] === "add" ? [sayingWentOn(ref, held)] : []),
      ]),
    );
  });

/** Whether a task's question is still being looked up, so it asks nothing yet. */
export const lookingUp = (task: Obj) =>
  (stateOf(task).fields["question"] as Obj | undefined)?.["pending"] === true;

/**
 * Waits while the question of the task `ref` is looked up, at most
 * `timeout`.  Answers none once it isn't, whether it asks, asks nothing or
 * its task is gone; else the wait that ended first: the timeout passed, or
 * the look-up needs a person, such as a sign-in.  A wait alone would answer
 * a look-up that asks nothing only once the download has ended.
 */
export const untilLookedUp = (ref: Obj, timeout: number | undefined) =>
  Effect.gen(function* () {
    const core = yield* Core;
    const known = core.watch({ of: ref }).pipe(
      Stream.map((e) => e as Obj),
      Stream.filter(
        (e) => e["_tag"] === "left" || (e["_tag"] === "record" && !lookingUp(e["record"] as Obj)),
      ),
      Stream.runHead,
      // A watch that ends is a core that stops: the wait then says so.
      Effect.flatMap(Option.match({ onNone: () => Effect.never, onSome: () => Effect.void })),
    );
    return yield* Effect.raceFirst(known, waitOn(ref, timeout));
  }).pipe(sayingStopped);

// `asking` is held while a question is asked.
const following = (ref: Obj, timeout: number | undefined, asking: Semaphore.Semaphore) =>
  Effect.gen(function* () {
    const w = yield* Wording;
    const core = yield* Core;
    for (let first = true; ; first = false) {
      // Removed while a question was asked here, as from the window or by
      // its Discard: nothing is left to follow.
      const got = yield* waitOn(ref, timeout).pipe(
        Effect.map(Option.some),
        Effect.catchTag("Refused", (r) => (!first && notFound(r) ? Effect.succeedNone : r)),
      );
      if (Option.isNone(got)) return undefined;
      const { json, wait } = got.value;
      const asked: Array<Obj> = [];
      for (const t of wait.onPerson.tasks)
        if (
          (t.state._tag === "queued" || t.state._tag === "active") &&
          (t.state.wait?._tag === "question" || t.state.wait?._tag === "looked_up")
        )
          asked.push((yield* core.call("get", { ref: t.ref })) as Obj);
      if (asked.length === 0 || !(yield* canAsk)) {
        // The wait's answer stands without them: a core that can't find them
        // leaves them out.
        // Only the text says them: --json prints the wait's answer as it came.
        const settled = wait.settled && asked.length === 0 && !(yield* Json);
        const made = settled ? yield* madeLines(wait, ref, w) : [];
        const still = settled
          ? yield* restingLines(wait, w).pipe(Effect.orElseSucceed(() => []))
          : [];
        yield* emit("wait", json, () => [waitText(wait, ref, w), ...still, ...made].join("\n"));
        for (const task of asked) yield* emitQuestion(task);
        return wait;
      }
      yield* asking.withPermits(1)(Effect.forEach(asked, askInTerminal, { discard: true }));
    }
  });

// An argument is a file when one is there, else a link, sent as typed or
// with the `https://` the window reads it with (`typedLink`); the core says
// what either leads to.
const inputOf = (arg: string) =>
  fs.existsSync(arg)
    ? { _tag: "file", path: path.resolve(arg) }
    : { _tag: "link", url: typedLink(arg) ?? arg };

/** Whether the core `view` serves searches a site for words, so commands offer it (areas.ts, `search`). */
export const searchesFor = (view: SchemaView): boolean =>
  view.meanings("search").some((m) => m.kind === "action");

// How words typed where links go are searched for instead: the core's Search
// of all of them together, since a shell splits a name typed without quotes,
// as the command that adds it.  Nothing where the core offers none.
const searchHint = (words: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    if (words.length === 0) return;
    const answer = read(
      PlanAnswer,
      yield* (yield* Core).call("plan", {
        of: { _tag: "links", inputs: [{ _tag: "link", url: words.join(" ") }] },
        light: true,
      }),
    );
    const ip = answer.inputs?.[0];
    const call = ip?.actions.find((a) => a.code === "search")?.call as Obj | undefined;
    const input = (call?.["inputs"] as ReadonlyArray<Obj> | undefined)?.[0];
    if (ip === undefined || typeof input?.["words"] !== "string") return;
    const command = commandLine(["arroxy", "add", "--search", input["words"]]);
    const on = String(input["on"] ?? ip.on);
    yield* emit(
      "status",
      { code: "search_offered", params: { on, words: input["words"], command } },
      () =>
        say("follow.searchInstead", {
          search: ip.searches?.find((q) => q.key === on)?.name ?? on,
          command,
        }),
    );
  });

// The searches there are, for a `--site` the core has none of.
const searchesHint = (search: Obj) =>
  Effect.gen(function* () {
    const answer = read(
      PlanAnswer,
      yield* (yield* Core).call("plan", { of: { _tag: "links", inputs: [search] }, light: true }),
    );
    const keys = (answer.inputs?.[0]?.searches ?? []).map((q) => q.key);
    if (keys.length > 0)
      yield* emit("status", { code: "searches", params: { keys } }, () =>
        say("follow.searches", { keys: keys.join(", ") }),
      );
  });

// `--search` and `--site`: the one search they make, or undefined without
// them.  `named`: the arguments beside them, which a search takes none of.
const typedIn = (i: Obj, flag: string) =>
  Option.getOrUndefined((i[flag] ?? Option.none()) as Option.Option<string>);
const searchOf = (i: Obj, named: ReadonlyArray<string>, from: boolean) =>
  Effect.gen(function* () {
    const typed = typedIn(i, "search");
    const on = typedIn(i, "site");
    if (typed === undefined)
      return on === undefined || typedIn(i, "names") !== undefined
        ? undefined
        : yield* usageSay("follow.siteNeedsSearch");
    const words = searchWordsOf(typed);
    // `--search lofi mix`: the shell gave the rest of the words as links.
    if (!from && named.length > 0 && !named.some((n) => typedLink(n) !== undefined))
      return yield* usageSay("follow.quoteSearch", {
        command: commandLine([
          "arroxy",
          "add",
          "--search",
          searchWordsOf([words, ...named].join(" ")),
        ]),
      });
    if (from || named.length > 0) return yield* usageSay("follow.searchAlone");
    if (words === "") return yield* usageSay("follow.searchWords");
    return { _tag: "search", words, ...(on === undefined ? {} : { on }) } as Obj;
  });

// What `file` holds, or what is piped in for `-`; `pipe`: what to say where
// nothing is, and `unread` where it can't be read.
const bytesFrom = (
  file: string,
  pipe: Parameters<typeof usageSay>[0],
  unread: Parameters<typeof usageSay>[0] = "follow.cantReadFile",
) =>
  file === "-" && process.stdin.isTTY === true
    ? usageSay(pipe)
    : Effect.tryPromise(async () =>
        file === "-" ? stdinBytes() : new Uint8Array(fs.readFileSync(file)),
      ).pipe(Effect.catch(() => usageSay(unread, { from: file })));

const songListHint = () =>
  say("follow.songList", { command: commandLine(["arroxy", "add", "--names", "playlist.csv"]) });

// `--names`: a search for each name in its file, or in what is piped in for
// `-`, one a line or a song list's, or undefined without it.  `beside`: something else to add
// was named too, which names go without.
const namesFrom = (i: Obj, beside: boolean) =>
  Effect.gen(function* () {
    const file = typedIn(i, "names");
    if (file === undefined) return undefined;
    if (beside) return yield* usageSay("follow.namesAlone");
    const read = songsIn(file, yield* bytesFrom(file, "follow.pipeNames"));
    const on = typedIn(i, "site");
    if (!("lists" in read))
      return yield* usageSay(
        read.lacks === undefined
          ? "follow.noNames"
          : (
              {
                columns: "follow.namesColumns",
                unpacking: "follow.namesPacked",
                saving: "follow.namesSaving",
              } as const
            )[read.lacks],
        { from: file },
      );
    const { unread } = read;
    if (unread !== undefined)
      yield* emit("status", { code: "names_unread", params: { files: unread } }, () =>
        say("follow.namesUnread", {
          files: new Intl.ListFormat(language(), { type: "conjunction" }).format(unread),
          count: unread.length,
        }),
      );
    // Each once, whichever of its lists hold it.
    const names = [
      ...new Map(read.lists.flatMap((l) => l.songs).map((n) => [n.words, n])).values(),
    ];
    const fit = names.filter((n) => [...n.words].length <= SEARCH_WORDS_MAX);
    if (fit.length === 0) return yield* usageSay("follow.namesTooLong", { count: names.length });
    if (fit.length < names.length)
      yield* emit(
        "status",
        { code: "names_too_long", params: { count: names.length - fit.length } },
        () => say("follow.namesTooLong", { count: names.length - fit.length }),
      );
    return fit.map(({ words, length }): Obj => ({
      _tag: "search",
      words,
      ...(on === undefined ? {} : { on }),
      match: length === undefined ? {} : { length },
    }));
  });

// What each name of the add `ref` took, in the order given, then again those
// whose result may be the wrong one, with its link and why.
const tellTaken = (ref: Obj) =>
  Effect.gen(function* () {
    const core = yield* Core;
    const w = yield* Wording;
    const tasks: Array<Obj> = [];
    for (let after: string | undefined, first = true; first || after !== undefined; first = false) {
      const page = read(
        FindPage,
        yield* core.call("find", {
          of: { _tag: "task", where: { add: [ref["key"]] } },
          ...(after === undefined ? {} : { page: { after } }),
        }),
      );
      if (page._tag !== "records") return;
      tasks.push(...(page.records as unknown as ReadonlyArray<Obj>));
      after = page.next;
    }
    const added = (yield* recordAt(ref)) as Obj | undefined;
    const inputs = ((added?.["spec"] as Obj | undefined)?.["inputs"] ?? []) as ReadonlyArray<Obj>;
    const keyOf = (item: unknown) => JSON.stringify([(item as Obj)["site"], (item as Obj)["id"]]);
    const links = new Map(
      tasks.flatMap((t) => {
        const url = (t["input"] as Obj | undefined)?.["url"];
        return t["item"] === undefined || typeof url !== "string"
          ? []
          : [[keyOf(t["item"]), url] as const];
      }),
    );
    const names = tasks
      .filter((t) => (t["origin"] as ReadonlyArray<unknown>).length === 0)
      .toSorted((a, b) => Number(a["inputIndex"] ?? 0) - Number(b["inputIndex"] ?? 0))
      .map((t) => {
        const taking = (t["summary"] as Obj | undefined)?.["taking"] as Obj | undefined;
        const doubt = (t["notices"] as ReadonlyArray<Coded>).find((n) => n.code === "check_match");
        return {
          name: String(inputs[Number(t["inputIndex"] ?? 0)]?.["words"] ?? ""),
          taking,
          doubt,
          link: taking && links.get(keyOf(taking["item"])),
          // Not ended: it waits in line, or for its site.
          waits: ["queued", "active"].includes(stateOf(t).name ?? ""),
        };
      });
    const took = (taking: Obj) =>
      labels([
        String(taking["title"] ?? ""),
        ...(taking["by"] === undefined ? [] : [String(taking["by"])]),
        ...(typeof taking["duration"] === "number" ? [lengthText(taking["duration"])] : []),
      ]);
    const doubtful = names.filter((n) => n.taking !== undefined && n.doubt !== undefined);
    yield* emit("status", { code: "names", params: { names } }, () =>
      [
        ...names.map(({ name, taking, waits }) =>
          taking === undefined
            ? say(waits ? "follow.nameWaits" : "follow.nameNothing", { name })
            : say("follow.nameTook", { name, took: took(taking) }),
        ),
        ...(doubtful.length === 0
          ? []
          : [
              say("follow.namesCheck", { count: doubtful.length }),
              ...doubtful.flatMap(({ name, taking, doubt, link }) => [
                `  ${say("follow.nameTook", { name, took: took(taking!) })}`,
                `    ${w.code("notice", doubt!)}`,
                ...(link === undefined ? [] : [`    ${link}`]),
              ]),
            ]),
      ].join("\n"),
    );
  });

// The links in `--from`'s file, or in what is piped in for `-`, as the
// core plans them: those it would take, less, unless `all`, the ones on
// other sites (`InputPlan.unclaimed`), which most often hold nothing to
// download, as in a bookmarks export, counted by host so the person sees
// what was left; how many it skips outright, as links Arroxy can't
// download or that repeat one before them, which an add would skip too;
// and of those it sends, how many you have and which are already in
// Downloads (`InputPlan.verdict`), which the add still sends.
const linksFrom = (from: string, all: boolean, searches: boolean) =>
  Effect.gen(function* () {
    const text = textOf(
      yield* bytesFrom(
        from,
        "follow.pipeLinks",
        searches ? "follow.cantReadFile" : "follow.cantReadLinks",
      ),
    );
    // A plain list, one word to a line, means each line as a link, those
    // that hold none too, which the core says why it leaves out, as it does
    // an `add <word>`: anything else, a page, a CSV or notes, is read for
    // the links in it alone.
    const lines = text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l !== "");
    const list = lines.every((l) => !/[\s,<>]/.test(l));
    const found = list
      ? [...new Set(lines.flatMap((l) => (linksFoundIn(l).length > 0 ? linksFoundIn(l) : [l])))]
      : linksFoundIn(text);
    const links: Array<string> = [];
    const other = new Map<string, number>();
    let skipped = 0;
    let had = 0;
    const inDownloads: Array<string> = [];
    // Where each of those is among `links`.
    const inDownloadsAt: Array<number> = [];
    if (found.length === 0) return { links, other, skipped, had, inDownloads, inDownloadsAt };
    const plan = read(
      PlanAnswer,
      yield* (yield* Core).call("plan", {
        of: { _tag: "links", inputs: found.map((url) => ({ _tag: "link", url })) },
        light: true,
      }),
    );
    found.forEach((url, i) => {
      const ip = plan.inputs?.[i];
      if (ip === undefined || ip.ignored !== undefined || ip.repeatOf !== undefined) skipped++;
      else if (ip.unclaimed === true && !all) {
        const host = (ip.site ?? url).replace(/\.$/, "");
        other.set(host, (other.get(host) ?? 0) + 1);
      } else {
        links.push(url);
        if (ip.verdict?._tag === "had") had++;
        // `continues` too: the add asks that download's own link again.
        if (ip.verdict?._tag === "in_downloads" || ip.verdict?._tag === "continues") {
          inDownloads.push(ip.verdict.task);
          inDownloadsAt.push(links.length - 1);
        }
      }
    });
    return { links, other, skipped, had, inDownloads, inDownloadsAt };
  });
// The hosts left out, most links first, a few of them by name.
const hostsText = (other: ReadonlyMap<string, number>) => {
  const by = [...other].sort((a, b) => b[1] - a[1]);
  const named = labels(by.slice(0, 5).map(([h, n]) => `${h} ${n}`));
  return by.length > 5 ? say("follow.hostsMore", { hosts: named, count: by.length - 5 }) : named;
};

// The choices the flags and `--set` give.
const chosen = (flags: FieldFlags, input: Obj) =>
  Effect.gen(function* () {
    const out = flags.values(input);
    for (const [k, v] of yield* setPairs(input["set"] as ReadonlyArray<string>))
      out[k] = overFlags(out[k], v);
    return out;
  });

// How long `add`, `answer` and `task wait` wait before they say the tasks
// are still going.  Where the CLI asks a question a task waits on, the
// wait after the answer gets the whole length again.
export const timeoutFlag = Flag.String("timeout").pipe(
  Flag.withDescription("How long to wait, such as 30s, 10m or 1h30m; a bare number is seconds"),
  Flag.filterMap(lengthOf, () => say("follow.timeoutExpected")),
  Flag.optional,
);

// The queue's notices that ask or tell about usage reports.
const aboutReports: ReadonlySet<string> = new Set([
  "usage_reports_unanswered",
  "usage_reports_uses_unanswered",
  "usage_reports_on",
] satisfies ReadonlyArray<keyof typeof notices>);
// Whether `what` wasn't yet said today to this user, kept by an empty file in
// the temporary folder.  A folder that takes none never silences it.
const firstToday = (what: string) => {
  const d = new Date();
  const day = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
  const file = path.join(os.tmpdir(), `arroxy-told-${what}-${process.getuid?.() ?? "me"}-${day}`);
  try {
    // `wx` fails where the file is there, and never writes through a link.
    fs.closeSync(fs.openSync(file, "wx"));
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code !== "EEXIST";
  }
};
// Says that such a notice stands, with the command that shows it, to someone
// at a terminal: who only ever adds links never sees the queue's record.  Once a
// day, so it doesn't nag.  A
// script or an agent isn't told, since the answer is a person's.  A core slow
// to say, or one that answers something else, never holds or fails the add.
const tellReports = Effect.gen(function* () {
  if ((yield* Json) || !(yield* canAsk)) return;
  const queue = (yield* (yield* Core).call("get", { ref: { _tag: "queue" } })) as Obj;
  const notices = (queue["notices"] as ReadonlyArray<Obj> | undefined) ?? [];
  if (!notices.some((n) => aboutReports.has(String(n["code"])))) return;
  if (yield* Effect.sync(() => firstToday("reports")))
    yield* stderr(
      say("follow.reportsNotice", { command: commandLine(["arroxy", "queue", "show"]) }),
    );
}).pipe(Effect.timeout("1 second"), Effect.ignoreCause);

// An add's report as `arroxy add` prints it, then, unless `noWait`, the wait
// for its tasks: the one reading of what an `add` call answers, for the `add`
// command and for an offered action whose call is an add.  Ends with the exit
// code of the add and its wait.
// `paused`: an add made paused, whose report ends with the command that
// starts it.
export const reportAdded = (
  json: unknown,
  o: {
    readonly noWait: boolean;
    readonly timeout: number | undefined;
    readonly paused?: boolean;
    // The inputs, by index, whose `in_downloads` skip the caller already
    // said, as `--from`'s summary of its links in Downloads does.
    readonly said?: ReadonlySet<number>;
    // What was typed, by input: for those the add left out, how to search
    // for the words, or which searches there are.
    readonly typed?: ReadonlyArray<string>;
    readonly search?: Obj | undefined;
    // The core searches (`searchesFor`), so what a song list could do instead is said.
    readonly searches?: boolean;
    // The inputs are names: once followed, what each took is said.
    readonly names?: boolean;
  },
) =>
  Effect.gen(function* () {
    const w = yield* Wording;
    const report = read(AddReport, json);
    const tasks = report.tasks;
    const torrents = report.torrents ?? [];
    const notices = report.notices as ReadonlyArray<Obj>;
    const addNotices = notices.filter((n) => n["code"] !== "terms_note");
    // Read for the commands its notices' actions are sent with, which the
    // text alone says.
    const added =
      report.add === undefined || !offersActions(addNotices) || (yield* Json)
        ? undefined
        : yield* recordAt(report.add as Obj);
    const offered = yield* Offered;
    yield* emit("add", json, () =>
      [
        say("follow.addedOutcome", {
          outcome: report.outcome,
          count: tasks.length + torrents.length,
        }),
        ...tasks.map((t) => `  ${say("follow.taskRef", { id: t.ref.id })}`),
        ...torrents.map(
          (t) =>
            `  ${say("torrent.added", {
              joined: t.joined === true,
              command: commandLine(["arroxy", "torrent", "show", String(t.ref.id)]),
            })}`,
        ),
        ...report.skipped
          .filter(
            (s) =>
              !(
                s.code === "in_downloads" &&
                s.path?.[0] === "inputs" &&
                o.said?.has(Number(s.path[1])) === true
              ),
          )
          .flatMap((s) => [
            ...skipLines(w, s, "  "),
            // A remake of a file another remake of it hasn't finished: that remake.
            ...(s.code === "remake_underway" && s.remaking?._tag === "task" && "id" in s.remaking
              ? [
                  `    ${say("follow.remakeUnderway", { show: commandLine(["arroxy", "task", "show", String(s.remaking.id)]) })}`,
                ]
              : []),
            // A link already in Downloads: the copy there, and how to add it again.
            ...(s.code === "in_downloads" && s.copy?._tag === "task" && "id" in s.copy
              ? [
                  `    ${say("follow.inDownloads", { show: commandLine(["arroxy", "task", "show", String(s.copy.id)]) })}`,
                ]
              : []),
          ]),
        ...noticesText(w, addNotices, "  ", offeredOn(offered, added)),
        ...(o.paused === true && tasks[0] !== undefined
          ? [
              say("follow.addedPaused", {
                command: commandLine(["arroxy", "task", "resume-add", String(tasks[0].ref.id)]),
              }),
            ]
          : []),
      ].join("\n"),
    );
    // What using Arroxy means, which the core says once.  Beside what a script
    // reads, never in it; `--json` has it among the report's notices.
    if (!(yield* Json))
      for (const n of notices.filter((x) => x["code"] === "terms_note"))
        yield* stderr(noticeLines(w, n).join("\n"));
    const leftOut = (code: string) =>
      report.skipped.flatMap((s) =>
        s.path?.[0] === "inputs" &&
        ((s.params as Obj | undefined)?.["reason"] as Obj | undefined)?.["code"] === code
          ? [Number(s.path[1])]
          : [],
      );
    // The add stands, and is followed, whatever these answer.
    yield* searchHint(leftOut("not_a_link").flatMap((n) => o.typed?.[n] ?? [])).pipe(
      Effect.catch(() => Effect.void),
    );
    if (o.searches === true && leftOut("copy_protected").length > 0)
      yield* emit("status", { code: "song_list", params: {} }, songListHint);
    if (o.search !== undefined && leftOut("not_searchable").length > 0)
      yield* searchesHint(o.search).pipe(Effect.catch(() => Effect.void));
    yield* sayStopped(report.skipped, o.noWait);
    const add = report.add as Obj | undefined;
    if (add !== undefined) yield* tellReports;
    if (o.noWait || (add === undefined && torrents.length === 0)) {
      const code = addFailed(report.outcome) ? exitCodes.failed : exitCodes.done;
      // Nothing added because no input was one Arroxy takes, as text that
      // isn't a link: ends as a mistyped command does.
      const noneTaken =
        report.outcome === "refused" &&
        report.skipped.length > 0 &&
        report.skipped.every((s) => s.code === "ignored_input") &&
        !["torrent_later", "torrent_not_fetched", "torrent_terms"].some(
          (code) => leftOut(code).length > 0,
        );
      if (code !== 0) return yield* new Exit({ code, ...(noneTaken ? { help: true } : {}) });
      return;
    }
    if (torrents.length > 0) {
      const ids = torrents.map((t) => String(t.ref.id));
      const [wait, theirs] = yield* Effect.all(
        [
          add === undefined ? Effect.succeed(undefined) : settle(add, o.timeout),
          settleTorrents(ids, o.timeout),
        ],
        { concurrency: "unbounded" },
      );
      const own = add === undefined ? exitCodes.done : exitOf(wait, report.outcome);
      const code =
        own !== exitCodes.done ? own : addFailed(report.outcome) ? exitCodes.failed : theirs;
      if (code !== exitCodes.done) return yield* new Exit({ code });
      return;
    }
    if (add === undefined) return;
    const wait = yield* settle(add, o.timeout);
    // The add stands as it ended, whether or not this could be read.
    if (o.names === true) yield* tellTaken(add).pipe(Effect.catch(() => Effect.void));
    const code = exitOf(wait, report.outcome);
    if (code !== 0) return yield* new Exit({ code });
  });

const searchExamples = [
  {
    command: 'arroxy add --search "lofi mix"',
    description: "Search YouTube and download the top result",
  },
  {
    command: 'arroxy add --search "lofi mix" --site youtube-music --ask',
    description: "Search another site, and pick from its results",
  },
  {
    command: "arroxy add --names songs.txt",
    description: "Find each song of a list, one name a line, and download it",
  },
];
// What an add takes where the core searches.
const searchFlags = {
  search: Flag.String("search").pipe(
    Flag.withDescription(
      "Search a site for these words in place of a link, and download the top result; --how-many takes more, --ask lists the results to pick from",
    ),
    Flag.optional,
  ),
  names: Flag.String("names").pipe(
    Flag.withDescription(
      "Search for each name in this file, one a line or a song list saved as a table, such as a Spotify playlist saved with Exportify or the ZIP of all of them, or - for stdin, and download the result that fits it best; the ones to check are listed at the end",
    ),
    Flag.optional,
  ),
  site: Flag.String("site").pipe(
    Flag.withDescription(
      "With --search or --names, where to search, such as youtube-music or bluesky (a name it doesn't know lists them all); else the site last picked in Arroxy's window, or YouTube",
    ),
    Flag.optional,
  ),
};

export const addCommand = (view: SchemaView) => {
  const searches = searchesFor(view);
  const flags = fieldFlags(
    view.choices,
    [
      "search",
      "names",
      "site",
      "profile",
      "remember",
      "ask",
      "again",
      "paused",
      "speed-limit",
      "start-at",
      "no-wait",
      "timeout",
      "set",
    ],
    {
      ask: true,
    },
  );
  return Command.make(
    "add",
    {
      inputs: Argument.String("link").pipe(Argument.withDescription("A link"), Argument.atLeast(0)),
      from: Flag.String("from").pipe(
        Flag.withDescription(
          "Also add the links in this file of links (notes, a CSV, a page, bookmarks), or - for stdin",
        ),
        Flag.optional,
      ),
      ...(searches ? searchFlags : {}),
      allSites: Flag.Boolean("all-sites").pipe(
        Flag.withDescription(
          "With --from, also send links no site Arroxy knows claims, which it leaves out otherwise",
        ),
        Flag.withDefault(false),
      ),
      profile: Flag.String("profile").pipe(
        Flag.withDescription("The profile to start from, as arroxy profile list shows it"),
        Flag.optional,
      ),
      remember: Flag.Boolean("remember").pipe(
        Flag.withDescription(
          "Also keep the profile each link gets as its site's, for that site's later links",
        ),
        Flag.withDefault(false),
      ),
      ask: Flag.Boolean("ask").pipe(
        Flag.withDescription("Ask about every choice the add leaves open"),
        Flag.withDefault(false),
      ),
      again: Flag.Boolean("again").pipe(
        Flag.withDescription(
          "Download a link again that is already in Downloads or that you have, making another copy. A list's entries follow --duplicates instead: use --duplicates again to copy them all, or --entries ask, then arroxy answer --again to pick some",
        ),
        Flag.withDefault(false),
      ),
      paused: Flag.Boolean("paused").pipe(
        Flag.withDescription("Add the downloads without starting them, and return once added"),
        Flag.withDefault(false),
      ),
      speedLimit: Flag.String("speed-limit").pipe(
        Flag.withDescription(
          "How fast each of these downloads may go, such as 5M, 500K or 1.5G bytes a second, within the speed limit for downloads together",
        ),
        Flag.filterMap(
          (typed) => Option.filter(Option.fromUndefinedOr(bytesOf(typed)), (n) => n > 0),
          () => say("follow.speedExpected"),
        ),
        Flag.optional,
      ),
      startAt: Flag.String("start-at").pipe(
        Flag.withDescription(
          `When its downloads start, such as 02:00 or ${dayAhead()} 02:00 on this computer: the links are looked up now`,
        ),
        Flag.filterMap(
          (typed) => Option.fromUndefinedOr(startTimeAhead(typed)),
          () => say("follow.startAtExpected", { day: dayAhead() }),
        ),
        Flag.optional,
      ),
      noWait: Flag.Boolean("no-wait").pipe(
        Flag.withDescription("Return once added, without following"),
        Flag.withDefault(false),
      ),
      timeout: timeoutFlag,
      set: Flag.String("set").pipe(
        Flag.withDescription("key=<JSON>, for a choice no flag types"),
        Flag.atLeast(0),
      ),
      ...flags.flags,
    },
    (input) =>
      Effect.gen(function* () {
        const i = input as unknown as Obj;
        const core = yield* Core;
        const choices = yield* chosen(flags, i);
        if (i["ask"] === true) choices["*"] = "ask";
        const profile = Option.getOrUndefined(i["profile"] as Option.Option<string>);
        const named = i["inputs"] as ReadonlyArray<string>;
        const from = Option.getOrUndefined(i["from"] as Option.Option<string>);
        if (from === undefined && i["allSites"] === true)
          return yield* usageSay("follow.allSitesNeedsFrom");
        const search = yield* searchOf(i, named, from !== undefined);
        const names = yield* namesFrom(
          i,
          from !== undefined || named.length > 0 || search !== undefined,
        );
        if (from === undefined && named.length === 0 && search === undefined && names === undefined)
          return yield* usageSay(searches ? "follow.nameToAdd" : "follow.linkToAdd");
        const found =
          from === undefined
            ? {
                links: [] as ReadonlyArray<string>,
                other: new Map<string, number>(),
                skipped: 0,
                had: 0,
                inDownloads: [] as ReadonlyArray<string>,
                inDownloadsAt: [] as ReadonlyArray<number>,
              }
            : yield* linksFrom(from, i["allSites"] === true, searches);
        const others = [...found.other.values()].reduce((a, b) => a + b, 0);
        if (from !== undefined && found.links.length === 0 && named.length === 0)
          return yield* usage(() =>
            others > 0
              ? say("follow.everyLinkElsewhere", {
                  from,
                  hosts: hostsText(found.other),
                  count: others,
                })
              : found.skipped > 0
                ? say("follow.noneDownloadable", { from })
                : say("follow.noLinks", { from }),
          );
        if (others > 0)
          yield* emit(
            "status",
            { code: "left_out", params: { count: others, hosts: Object.fromEntries(found.other) } },
            () => say("follow.leftOut", { count: others, hosts: hostsText(found.other) }),
          );
        if (found.skipped > 0)
          yield* emit("status", { code: "skipped", params: { count: found.skipped } }, () =>
            say("follow.skippedLinks", { count: found.skipped }),
          );
        if (found.had > 0)
          yield* emit("status", { code: "had", params: { count: found.had } }, () =>
            say("follow.hadLinks", { count: found.had }),
          );
        if (found.inDownloads.length > 0)
          yield* emit(
            "status",
            {
              code: "in_downloads",
              params: { count: found.inDownloads.length, tasks: found.inDownloads },
            },
            () =>
              say("follow.inDownloadsLinks", {
                count: found.inDownloads.length,
                command: commandLine(["arroxy", "task", "show", found.inDownloads[0]!]),
              }),
          );
        const json = yield* core
          .call("add", {
            inputs: [
              ...named.map(inputOf),
              ...found.links.map((url) => ({ _tag: "link", url })),
              ...(search === undefined ? [] : [search]),
              ...(names ?? []),
            ],
            ...(profile === undefined ? {} : { profile }),
            ...(i["remember"] === true ? { remember: true } : {}),
            ...(i["again"] === true ? { again: true } : {}),
            ...(i["paused"] === true ? { want: "paused" } : {}),
            ...Option.match(i["speedLimit"] as Option.Option<number>, {
              onNone: () => ({}),
              onSome: (speedLimit) => ({ speedLimit }),
            }),
            ...Option.match(i["startAt"] as Option.Option<string>, {
              onNone: () => ({}),
              onSome: (at) => ({ schedule: { _tag: "once", at } }),
            }),
            ...(Object.keys(choices).length === 0 ? {} : { choices }),
          })
          .pipe(
            // A search's refused words or site are its flags'.
            Effect.catchTag("Refused", (r) =>
              refused(r, { inputs: "link", words: "search", on: "site" }, [
                ...named,
                ...found.links,
              ]),
            ),
          );
        // Paused downloads wait for a resume: nothing to follow.
        yield* reportAdded(json, {
          said: new Set(found.inDownloadsAt.map((j) => named.length + j)),
          typed: named,
          searches,
          search: search ?? names?.[0],
          names: names !== undefined,
          noWait: i["noWait"] === true || i["paused"] === true,
          paused: i["paused"] === true,
          timeout: Option.getOrUndefined(i["timeout"] as Option.Option<number>),
        });
      }).pipe(Effect.catchTag("Refused", (r) => refused(r, { inputs: "link" }))),
  ).pipe(
    Command.withDescription(
      searches
        ? "Add links or a search, and follow their tasks to the end"
        : "Add links, and follow their tasks to the end",
    ),
    Command.withExamples([
      {
        command: "arroxy add <link>",
        description: "Download it with its site's profile, else the one this computer uses",
      },
      {
        command: "arroxy add --profile builtin.audio --remember <link>",
        description: "Only the sound, and the same for this site's later links",
      },
      { command: "arroxy add <link> <link>", description: "Several links in one add" },
      ...(searches ? searchExamples : []),
      {
        command: "arroxy add --from bookmarks.html",
        description: "Every link in a file that a site Arroxy knows claims",
      },
      { command: "arroxy add --kind audio <link>", description: "Only the sound" },
      { command: "arroxy add --quality.height 1080 <link>", description: "At most 1080p" },
      { command: "arroxy add --ask <link>", description: "Choose what the profile leaves open" },
      { command: "arroxy add --no-wait <link>", description: "Add it and return at once" },
      { command: "arroxy add --paused <link>", description: "Add it without starting it" },
      { command: "arroxy add --speed-limit 2M <link>", description: "At most 2 MB a second" },
      {
        command: "arroxy add --start-at 02:00 <link>",
        description: "Look it up now, download it at 2 in the morning",
      },
    ]),
  );
};

// What each `<field>` of the names stands for: known once the link is
// looked up, or a field the site doesn't give.
const unreadLines = (names: Read<typeof PlanAnswer>["planned"][number]["names"]) => {
  const fields = (state: string) => [
    ...new Set(
      names.flatMap((n) =>
        n.segments
          .filter((x) => x.field !== undefined && x.state === state)
          .map((x) => `<${String(x.field)}>`),
      ),
    ),
  ];
  const unknown = fields("unknown");
  const missing = fields("missing");
  return [
    ...(unknown.length === 0
      ? []
      : [`  ${say("follow.unreadUnknown", { fields: labels(unknown) })}`]),
    ...(missing.length === 0
      ? []
      : [`  ${say("follow.unreadMissing", { fields: labels(missing) })}`]),
  ];
};

// Each file a plan names, by what it is and its path.
const namedLines = (names: Read<typeof PlanAnswer>["planned"][number]["names"]) =>
  names.map((n) => {
    // A field the probe hasn't read yet shows as `<field>`.
    const segment = (x: Obj) =>
      x["field"] !== undefined && x["state"] !== "present"
        ? `<${String(x["field"])}>`
        : String(x["text"]);
    return say("follow.output", {
      output: n.output,
      fallback: n.output.replaceAll("_", " "),
      path: String(
        n.path ??
          (n.cleaned || n.shortened ? n.stem : undefined) ??
          n.segments.map((x) => segment(x as Obj)).join(""),
      ),
    });
  });

// Whether the link of `task`, looked up, leads straight to a file.
const isFile = (task: Obj) => (task["summary"] as Obj | undefined)?.["sort"] !== undefined;
// What a look-up found of one task: its title, for a file what it is and
// where it goes, as the plan of the question the look-up opened has it, and
// for a list its kind, the channel's tab it is and how many entries it
// holds, as that question says them.
const lookedUpText = (task: Obj, w: Wording): string => {
  const lines = [recordName(task, w)];
  lines.push(...fileLines(task, w).map((l) => `  ${l}`));
  const plan = (stateOf(task).fields["question"] as Obj | undefined)?.["plan"];
  if (isFile(task) && plan !== undefined)
    for (const p of read(PlanAnswer, plan).planned)
      lines.push(...namedLines(p.names).map((l) => `  ${l}`));
  for (const p of entriesPrompts(task)) {
    const list = (p["list"] as Obj | undefined) ?? {};
    if (typeof list["kind"] === "string")
      lines.push(`  ${say("follow.listKind", { kind: list["kind"] })}`);
    const tab = typeof list["tab"] === "string" ? list["tab"] : "";
    if (tabs.has(tab)) lines.push(`    ${say("follow.overTab", { tab })}`);
    const total = p["total"] as number | undefined;
    const held = total ?? ((p["listed"] as Obj | undefined)?.["count"] as number | undefined);
    if (held !== undefined)
      lines.push(
        `    ${say("follow.entryCount", {
          held,
          entryWord: String(list["entryWord"] ?? "items"),
          partial: total === undefined,
          had: (p["had"] as number | undefined) ?? 0,
          hadRest: (p["hadRest"] as number | undefined) ?? 0,
        })}`,
      );
    lines.push(...eachLines(stateOf(task).fields["question"] as Obj));
  }
  return lines.join("\n");
};

// `plan --look-up`: the plan's Look up, which the core holds for this
// command's session and removes when it ends, waited on until each link
// is looked up, then what each holds. `print` says the plan, less the inputs at
// the indexes it is given. For a person that waits for the look-up, since the
// plan of a link to a file is a video's until then, and leaves those links out;
// a program has the plan at once, whole.
const lookUp = <R>(
  answer: Read<typeof PlanAnswer>,
  print: (files: ReadonlySet<number>) => Effect.Effect<void, never, R>,
) =>
  Effect.gen(function* () {
    const core = yield* Core;
    const w = yield* Wording;
    const asJson = yield* Json;
    const all = print(new Set());
    const action = (answer.actions ?? []).find((a) => a.code === "look_up");
    if (asJson || action === undefined) yield* all;
    if (action === undefined) {
      yield* emit("error", { code: "nothing_to_look_up" }, () => say("follow.nothingToLookUp"));
      return yield* new Exit({ code: exitCodes.failed });
    }
    const looked = Effect.gen(function* () {
      const sent = forward(action.call as never, []);
      const report = read(AddReport, yield* core.call(sent.method, sent.payload));
      // Refused whole: the plan says why each link was left out.
      if (report.add === undefined) return yield* new Exit({ code: exitCodes.failed });
      const wait = read(WaitAnswer, yield* core.call("wait", { ref: report.add }));
      const found = yield* Effect.forEach(report.tasks, (t) =>
        Effect.map(core.call("get", { ref: t.ref }), (r) => ({ input: t.input, task: r as Obj })),
      );
      return { report, wait, found };
    });
    const { report, wait, found } = yield* asJson ? looked : Effect.tapError(looked, () => all);
    if (!asJson) yield* print(new Set(found.filter((f) => isFile(f.task)).map((f) => f.input)));
    for (const { task } of found) yield* emit("record", task, () => lookedUpText(task, w));
    // A looked-up link waits on the person's Download: that is its end here.
    const code = exitOf(wait, report.outcome);
    if (code !== exitCodes.done && code !== exitCodes.onPerson) return yield* new Exit({ code });
  });

// `plan`: what an add of these would make, without adding it.
export const planCommand = (view: SchemaView) => {
  const searches = searchesFor(view);
  const flags = fieldFlags(view.choices, ["profile", "set"], { ask: true });
  return Command.make(
    "plan",
    {
      inputs: Argument.String("link").pipe(Argument.withDescription("A link"), Argument.atLeast(1)),
      profile: Flag.String("profile").pipe(
        Flag.withDescription("The profile to start from, as arroxy profile list shows it"),
        Flag.optional,
      ),
      set: Flag.String("set").pipe(
        Flag.withDescription("key=<JSON>, for a choice no flag types"),
        Flag.atLeast(0),
      ),
      lookUp: Flag.Boolean("look-up").pipe(
        Flag.withDescription(
          "Also look each link up, without downloading it: its title, and a list's kind and size",
        ),
        Flag.withDefault(false),
      ),
      ...flags.flags,
    },
    (input) =>
      Effect.gen(function* () {
        const i = input as unknown as Obj;
        const core = yield* Core;
        const w = yield* Wording;
        const choices = yield* chosen(flags, i);
        const profile = Option.getOrUndefined(i["profile"] as Option.Option<string>);
        const named = i["inputs"] as ReadonlyArray<string>;
        const json = yield* core
          .call("plan", {
            of: {
              _tag: "add",
              inputs: named.map(inputOf),
              ...(profile === undefined ? {} : { profile }),
              ...(Object.keys(choices).length === 0 ? {} : { choices }),
            },
          })
          .pipe(Effect.catchTag("Refused", (r) => refused(r, { inputs: "link" }, named)));
        const answer = read(PlanAnswer, json);
        // With --look-up, what the plan can't know until a look-up follows
        // it isn't said to be unknown; the adds of one or of all stay.
        const lookingUp = i["lookUp"] === true;
        // An input the core leaves out, or takes as an earlier one's repeat, makes nothing of its
        // own: why, in the catalog's words, in place of a plan (the reason the core gave it).
        const leftOut = (p: (typeof answer.planned)[number]) =>
          p.input?.ignored !== undefined
            ? [
                w.code("ignored", p.input.ignored),
                ...(searches && p.input.ignored.code === "copy_protected" ? [songListHint()] : []),
              ].join("\n")
            : p.input?.repeatOf !== undefined
              ? w.code("skip", {
                  code: "repeat",
                  message: skips.repeat.message,
                  params: { of: p.input.repeatOf },
                })
              : undefined;
        // What a new add of the link would repeat, as the core says
        // (`InputPlan.verdict`), with the command that shows the copy in Downloads.
        const verdictLines = (i: (typeof answer.planned)[number]["input"]) => [
          ...verdictLine(i?.verdict),
          // The plan's Download again, as `add --again` sends it.
          ...(i?.actions.some((a) => a.code === "download_again")
            ? [`  ${say("follow.again", { command: againCommand(i!) })}`]
            : []),
        ];
        // `arroxy add --again` with the flags of the plan's Download again's own choices.
        const againCommand = (i: NonNullable<(typeof answer.planned)[number]["input"]>) => {
          const call = i.actions.find((a) => a.code === "download_again")?.call as Obj | undefined;
          const words = flags.words((call?.["choices"] as Obj | undefined) ?? {});
          return commandLine([
            "arroxy",
            "add",
            ...(profile === undefined ? [] : ["--profile", profile]),
            ...words.flat(),
            "--again",
            String((i.input as Obj)["url"] ?? ""),
          ]);
        };
        const verdictLine = (v: NonNullable<(typeof answer.planned)[number]["input"]>["verdict"]) =>
          v?._tag === "had"
            ? [
                say("follow.verdict", { verdict: "had", command: "" }),
                // What it is, unless it has no title or an older core didn't say.
                ...(v.title === undefined ? [] : [`  ${v.title}`]),
                ...(v.inFolder === undefined ? [] : [`  ${v.inFolder.path}`]),
              ]
            : v?._tag === "in_downloads" || v?._tag === "continues"
              ? [
                  say("follow.verdict", {
                    verdict: v._tag,
                    command: commandLine(["arroxy", "task", "show", v.task]),
                  }),
                ]
              : [];
        // A link that doesn't say whether it is an item or a list
        // (`InputPlan.names`), with the adds that take one of it, or all:
        // this plan's own add, its profile and choices, under that how many.
        const unsaidLines = (i: (typeof answer.planned)[number]["input"]) => {
          if (i?.names !== "unsaid") return [];
          const images = i.list?.kind === "gallery" ? "yes" : "no";
          const url = String((i.input as Obj)["url"] ?? "");
          const { howMany: _, ...rest } = choices;
          const words = flags.words(rest).flat();
          const add = (n: string) =>
            commandLine([
              "arroxy",
              "add",
              ...(profile === undefined ? [] : ["--profile", profile]),
              ...words,
              "--how-many",
              n,
              url,
            ]);
          return [
            say("follow.unsaid", { images }),
            `  ${say("follow.unsaidOne", { images, command: add("1") })}`,
            `  ${say("follow.unsaidAll", { images, command: add("all") })}`,
          ];
        };
        const print = (files: ReadonlySet<number>) =>
          emit("plan", json, () =>
            answer.planned
              .filter((_, n) => !files.has(n))
              .map((p) =>
                leftOut(p) !== undefined
                  ? [
                      inputText(p.input!.input as Obj, w),
                      `  ${say("report.skipped", { why: leftOut(p)! })}`,
                    ].join("\n")
                  : [
                      ...verdictLines(p.input),
                      ...(lookingUp
                        ? unsaidLines(p.input)
                            .slice(1)
                            .map((l) => l.trimStart())
                        : unsaidLines(p.input)),
                      ...(p.profile === null || p.profileFrom === undefined
                        ? []
                        : [
                            say("follow.profile", {
                              why: profileFromText(wordsFor(), p.profileFrom, {
                                profile: w.name.profile(p.profile.key),
                                site: w.name.site(p.line?.site ?? ""),
                              }),
                            }),
                          ]),
                      ...namedLines(p.names),
                      ...p.names.flatMap((n) =>
                        (["taken", "cleaned", "shortened"] as const).flatMap((r) =>
                          n[r]
                            ? [`  ${wordsFor()(codeKey("fileName", r), { defaultValue: r })}`]
                            : [],
                        ),
                      ),
                      ...(lookingUp ? [] : unreadLines(p.names)),
                      ...p.needs.map(
                        (x) => `  ${say("follow.needs", { what: w.code("need", x) })}`,
                      ),
                      ...p.notices.flatMap((x) =>
                        noticeLines(w, x as unknown as Obj).map((l) => `  ${l}`),
                      ),
                      ...picksText(p.picks as ReadonlyArray<Obj> | undefined, w),
                      ...decidedLegend(p.picks as ReadonlyArray<Obj> | undefined),
                    ].join("\n"),
              )
              .join("\n"),
          ).pipe(
            // For words the add would leave out, how to search for them.
            Effect.andThen(
              searchHint(
                answer.planned.flatMap((p, n) =>
                  p.input?.ignored?.code === "not_a_link" ? (named[n] ?? []) : [],
                ),
              ),
            ),
            Effect.catch(() => Effect.void),
          );
        yield* lookingUp ? lookUp(answer, print) : print(new Set());
      }).pipe(Effect.catchTag("Refused", (r) => refused(r, { inputs: "link" }))),
  ).pipe(Command.withDescription("Show what adding these would make, without adding them"));
};
