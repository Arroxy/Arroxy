// Questions: what a task asks, printed with its options, and `arroxy answer`, which puts the user's picks in the slots of
// the answer the core composed and sends it unread.  A choice flag fills
// the prompt asking that choice; the CLI never builds a patch.

import { Clock, Effect, Option } from "effect";
import { Argument, Command, Flag, type GlobalFlag } from "effect/cli";
import type { SchemaView } from "@arroxy/client/schema";
import { answerSlot, type Fill, slotNeeding } from "@arroxy/client/slots";
import { Core, refused } from "./fixed.ts";
import {
  emitQuestion,
  exitOf,
  listedOf,
  insteadOf,
  insteadShown,
  pickOption,
  questionText,
  readsProfileName,
  sendAnswer,
  settle,
  lookingUp,
  untilLookedUp,
  waitText,
  timeoutFlag,
} from "./follow.ts";
import { fieldFlags } from "./flags.ts";
import { reportWrite } from "./report.ts";
import { entriesValue, howManyValue, setPairs, stateOf, usage, usageSay } from "./values.ts";
import { emit, Exit, exitCodes } from "./out.ts";
import { Wording } from "./words.ts";

type Obj = { readonly [k: string]: unknown };
type Needs =
  | GlobalFlag.Setting.Identifier<"json">
  | GlobalFlag.Setting.Identifier<"no-input">
  | Core;

// An add's Download, or with `paused` its Add without starting, as the
// core composed it: every question its tasks ask, or will once probed or
// listed, answered as preselected.  Reported, never waited on.
const answerAdd = (key: string, paused: boolean, yes: boolean) =>
  Effect.gen(function* () {
    const core = yield* Core;
    const add = (yield* core.call("get", { ref: { _tag: "add", key } })) as Obj;
    const code = paused ? "answer_paused" : "accept";
    const action = ((add["actions"] as ReadonlyArray<Obj> | undefined) ?? []).find(
      (a) => a["code"] === code,
    );
    if (action === undefined) return yield* usageSay("questions.noQuestionLeft", { key });
    yield* reportWrite(yield* sendAnswer(action, [], yes));
  });

// Entries as typed, each position sent as the id the question lists at it,
// as the window sends the rows ticked: the person names what the question
// printed, and a list whose positions change at each listing takes no
// positions.  A range that reaches a position not listed, or counts
// backwards, goes as typed, for the core to refuse with why.
const byListed =
  (listed: ReadonlyArray<Obj>) =>
  (text: string): ReadonlyArray<unknown> => {
    const at = new Map(listed.map((e) => [e["position"], String((e["ref"] as Obj)["entry"])]));
    return entriesValue(text).flatMap((x) => {
      if (typeof x === "string") return [x];
      const { from, to } = x as { readonly from: number; readonly to: number };
      if (to < from || to - from >= at.size) return [x];
      const ids: Array<string> = [];
      for (let p = from; p <= to; p++) {
        const id = at.get(p);
        if (id === undefined) return [x];
        ids.push(id);
      }
      return ids;
    });
  };

export const answerCommand = (view: SchemaView) => {
  // Each typeable choice's flags, under a key of its own, so no choice can
  // take the place of answer's own flags.
  const inputKey = (key: string) => `choice:${key}`;
  const flags = fieldFlags(
    view.choices,
    [
      "add",
      "keep",
      "all-but",
      "but",
      "also",
      "again",
      "profile",
      "profile-for-all",
      "paused",
      "yes",
      "how-many",
      "instead",
      "no-wait",
      "timeout",
      "set",
    ],
    { as: inputKey },
  );
  return Command.make(
    "answer",
    {
      task: Argument.String("task").pipe(Argument.optional),
      add: Flag.String("request").pipe(
        Flag.withDescription(
          "Answer every question this request asks, or will ask, as preselected: a paste's Download",
        ),
        Flag.optional,
      ),
      keep: Flag.String("keep").pipe(
        Flag.withDescription("Keep only these entries: ids or positions such as 3 or 3-7, or none"),
        Flag.optional,
      ),
      allBut: Flag.String("all-but").pipe(
        Flag.withDescription("Keep every entry but these, entries listed later included"),
        Flag.optional,
      ),
      but: Flag.String("but").pipe(
        Flag.withDescription(
          "Keep what is preselected but these, each still counting toward How many",
        ),
        Flag.optional,
      ),
      also: Flag.String("also").pipe(
        Flag.withDescription(
          "Also keep these, beside what is preselected; they don't count toward How many",
        ),
        Flag.optional,
      ),
      again: Flag.String("again").pipe(
        Flag.withDescription("Download these kept entries again, though you have them"),
        Flag.optional,
      ),
      profile: Flag.String("profile").pipe(
        Flag.withDescription("<entries>=<profile>: these kept entries take another profile"),
        Flag.atLeast(0),
      ),
      profileForAll: Flag.String("profile-for-all").pipe(
        Flag.withDescription("Every kept entry takes this profile"),
        Flag.optional,
      ),
      paused: Flag.Boolean("paused").pipe(
        Flag.withDescription(
          "Add the kept entries, or with --request every download, without starting them",
        ),
        Flag.withDefault(false),
      ),
      yes: Flag.Boolean("yes").pipe(
        Flag.withDescription("Start them however many downloads that is"),
        Flag.withDefault(false),
      ),
      howMany: Flag.String("how-many").pipe(
        Flag.withDescription(
          "How many entries to keep, for a question that asks how many: a number, or all",
        ),
        Flag.optional,
      ),
      instead: Flag.String("instead").pipe(
        Flag.withDescription(
          "The profile to download a link with that has none of the kind the profile asks for: the number its question shows it by, its key or its name",
        ),
        Flag.optional,
      ),
      noWait: Flag.Boolean("no-wait").pipe(
        Flag.withDescription("Return once answered, without following"),
        Flag.withDefault(false),
      ),
      timeout: timeoutFlag,
      set: Flag.String("set").pipe(
        Flag.withDescription("key=<JSON>: the prompt asking key, for a value no flag types"),
        Flag.atLeast(0),
      ),
      ...flags.flags,
    },
    (input) =>
      Effect.gen(function* () {
        const i = input as unknown as Obj;
        const core = yield* Core;
        const id = Option.getOrUndefined(i["task"] as Option.Option<string>);
        const addKey = Option.getOrUndefined(i["add"] as Option.Option<string>);
        if (addKey !== undefined) {
          if (id !== undefined) return yield* usageSay("questions.downloadOrRequest");
          const picks = [
            ...["keep", "allBut", "but", "also", "again", "howMany", "profileForAll"].map(
              (k) => i[k] !== undefined && Option.isSome(i[k] as Option.Option<string>),
            ),
            Object.keys(flags.values(i)).length > 0,
            (i["profile"] as ReadonlyArray<string>).length > 0,
            (i["set"] as ReadonlyArray<string>).length > 0,
          ];
          if (picks.some(Boolean)) return yield* usageSay("questions.requestPreselected");
          return yield* answerAdd(addKey, i["paused"] === true, i["yes"] === true);
        }
        if (id === undefined) return yield* usageSay("questions.nameDownload");
        const ref = { _tag: "task", id };
        let task = (yield* core.call("get", { ref })) as Obj;
        const questionOf = (t: Obj) => stateOf(t).fields["question"] as Obj | undefined;
        let timeout = Option.getOrUndefined(i["timeout"] as Option.Option<number>);
        if (lookingUp(task)) {
          const since = yield* Clock.currentTimeMillis;
          const waited = yield* untilLookedUp(ref, timeout);
          task = (yield* core.call("get", { ref })) as Obj;
          if (lookingUp(task)) {
            const w = yield* Wording;
            if (waited !== undefined)
              yield* emit("wait", waited.json, () => waitText(waited.wait, ref, w));
            yield* emitQuestion(task);
            return yield* new Exit({ code: exitOf(waited?.wait) || exitCodes.failed });
          }
          // What is left of it is for the download's own wait.
          if (timeout !== undefined)
            timeout = Math.max(0, timeout - ((yield* Clock.currentTimeMillis) - since));
        }
        const q = questionOf(task);
        // Add without starting is the same answer with the pause beside it.
        const action = (
          i["paused"] === true
            ? ((q?.["actions"] as ReadonlyArray<Obj> | undefined) ?? []).find(
                (a) => a["code"] === "answer_paused",
              )
            : q?.["answer"]
        ) as Obj | undefined;
        if (i["paused"] === true && q !== undefined && action === undefined)
          return yield* usageSay("questions.cantAddWithoutStarting", { id: ref.id });
        if (q === undefined || action === undefined) {
          yield* emitQuestion(task);
          return yield* new Exit({ code: exitCodes.failed });
        }
        const prompts = (q["prompts"] as ReadonlyArray<Obj>) ?? [];
        const slotOf = (index: number) => answerSlot(action, index);
        const fills: Array<Fill> = [];
        const w = yield* Wording;
        // Each typed choice: what was typed for it, and the value it sends
        // to its prompt, or none for an option the prompt doesn't offer.
        const typed: Array<{
          readonly key: string;
          readonly given: string;
          readonly valueFor: (p: Obj) => { readonly value: unknown } | undefined;
        }> = [];
        // A typeable choice picks one of its prompt's options by the text
        // typed; one typed part by part answers with the object of its parts.
        for (const [k, v] of Object.entries(flags.values(i))) {
          // A yes-or-no flag reads back as a boolean, its value already.
          const text = i[inputKey(k)] as Option.Option<unknown> | undefined;
          typed.push(
            text !== undefined &&
              Option.isOption(text) &&
              Option.isSome(text) &&
              typeof text.value === "string"
              ? {
                  key: k,
                  given: text.value,
                  valueFor: (p) => pickOption(p, text.value as string, w),
                }
              : { key: k, given: JSON.stringify(v), valueFor: () => ({ value: v }) },
          );
        }
        for (const [k, v] of yield* setPairs(i["set"] as ReadonlyArray<string>))
          typed.push({ key: k, given: JSON.stringify(v), valueFor: () => ({ value: v }) });
        for (const { key, given, valueFor } of typed) {
          const index = prompts.findIndex((p) => p["_tag"] === "choice" && p["choice"] === key);
          const slot = slotOf(index);
          if (index < 0 || slot === undefined)
            return yield* usageSay("questions.doesntAskFlag", {
              id: ref.id,
              flag: w.flag(key),
            });
          const chosen = valueFor(prompts[index]!);
          if (chosen === undefined)
            return yield* usageSay("questions.insteadUnknown", {
              id: ref.id,
              given,
              offered: insteadShown(prompts[index]!, w),
            });
          fills.push({ at: slot["at"] as ReadonlyArray<string>, value: chosen.value });
        }
        const keep = Option.getOrUndefined(i["keep"] as Option.Option<string>);
        const allBut = Option.getOrUndefined(i["allBut"] as Option.Option<string>);
        const howMany = Option.getOrUndefined(i["howMany"] as Option.Option<string>);
        const but = Option.getOrUndefined(i["but"] as Option.Option<string>);
        const also = Option.getOrUndefined(i["also"] as Option.Option<string>);
        const edits = but !== undefined || also !== undefined;
        const again = Option.getOrUndefined(i["again"] as Option.Option<string>);
        const profiles = i["profile"] as ReadonlyArray<string>;
        // What the question lists, read once and only when it is needed.
        const listing = yield* Effect.cached(listedOf(task));
        const ids = (text: string) =>
          entriesValue(text).every((x) => typeof x === "string")
            ? Effect.succeed(entriesValue(text))
            : Effect.map(listing, (listed) => byListed(listed)(text));
        if (keep !== undefined && allBut !== undefined)
          return yield* usageSay("questions.keepOrAllBut");
        if (edits && (keep !== undefined || allBut !== undefined))
          return yield* usageSay("questions.keepOrEdits");
        if (edits || keep !== undefined || allBut !== undefined || howMany !== undefined) {
          const index = prompts.findIndex((p) => p["_tag"] === "entries");
          const slot = slotOf(index);
          if (slot === undefined)
            return yield* usageSay("questions.doesntAskEntries", { id: ref.id });
          // The entries prompt asks one of the two, which its answer takes.
          const asksHowMany = prompts[index]!["howMany"] === true;
          if (
            asksHowMany
              ? edits || keep !== undefined || allBut !== undefined
              : howMany !== undefined
          )
            return yield* usageSay(
              asksHowMany ? "questions.asksHowMany" : "questions.asksWhichEntriesOr",
              {
                id: ref.id,
              },
            );
          const at = slot["at"] as ReadonlyArray<string | number>;
          if (keep !== undefined)
            fills.push({ at, value: keep === "none" ? keep : yield* ids(keep) });
          if (allBut !== undefined) fills.push({ at, value: { allBut: yield* ids(allBut) } });
          // An --also its filters or the library turn away all the same is
          // refused, so it can't be mistaken for one that keeps the entry.
          // What --but and --also do to the preselection is the core's:
          // --also of an entry it keeps frees that entry's place, --but of
          // one it doesn't changes nothing.
          if (edits) {
            const listed = yield* listing;
            const named = (text: string) => {
              const sel = entriesValue(text) as ReadonlyArray<
                string | { from: number; to: number }
              >;
              return listed.filter((e) =>
                sel.some((x) => {
                  const pos = e["position"] as number | undefined;
                  return typeof x === "string"
                    ? x === (e["ref"] as Obj)["entry"]
                    : pos !== undefined && pos >= x.from && pos <= x.to;
                }),
              );
            };
            const nameOf = (e: Obj) => String(e["position"] ?? (e["ref"] as Obj)["entry"]);
            const alsoNamed = also === undefined ? [] : named(also);
            // One its filters leave out is turned away all the same, unless
            // the answer changes the choices beside it; one you have is
            // skipped as a duplicate unless Download again names it.
            const setsChoices =
              Object.keys(flags.values(i)).length > 0 ||
              (i["set"] as ReadonlyArray<string>).length > 0;
            const filtered = setsChoices ? [] : alsoNamed.filter((e) => e["out"] !== undefined);
            if (filtered.length > 0)
              return yield* usageSay("questions.alsoFilteredOut", {
                entries: filtered.map(nameOf).join(", "),
                count: filtered.length,
              });
            const againText = Option.getOrUndefined(i["again"] as Option.Option<string>);
            const againNamed = new Set(
              (againText === undefined ? [] : named(againText)).map((e) => nameOf(e)),
            );
            const have = alsoNamed.filter((e) => e["had"] === true && !againNamed.has(nameOf(e)));
            if (have.length > 0)
              return yield* usageSay("questions.alsoHave", {
                entries: have.map(nameOf).join(", "),
                count: have.length,
              });
          }
          if (edits)
            fills.push({
              at,
              value: {
                preselected: {
                  ...(but === undefined ? {} : { but: yield* ids(but) }),
                  ...(also === undefined ? {} : { also: yield* ids(also) }),
                },
              },
            });
          if (howMany !== undefined) fills.push({ at, value: howManyValue(howMany) });
        }
        const instead = Option.getOrUndefined(i["instead"] as Option.Option<string>);
        if (instead !== undefined) {
          const index = prompts.findIndex((p) => p["_tag"] === "missing");
          const slot = slotOf(index);
          if (slot === undefined)
            return yield* usageSay("questions.doesntAskInstead", { id: ref.id });
          const chosen = insteadOf(prompts[index]!, instead, w);
          if (chosen === undefined)
            return yield* usageSay("questions.insteadUnknown", {
              id: ref.id,
              given: instead,
              offered: insteadShown(prompts[index]!, w),
            });
          fills.push({ at: slot["at"] as ReadonlyArray<string | number>, value: chosen.value });
        }
        // Download again and kept entries' own profiles fill slots of their own.
        const needSlot = (
          need: string,
          flag: string,
          ask:
            | "questions.noSlotEntries"
            | "questions.noSlotEntriesOrCount" = "questions.noSlotEntries",
        ) =>
          Effect.gen(function* () {
            const slot = slotNeeding(action, need);
            if (slot === undefined) return yield* usageSay(ask, { id: ref.id, flag });
            return slot["at"] as ReadonlyArray<string | number>;
          });
        if (again !== undefined)
          fills.push({ at: yield* needSlot("again", "again"), value: yield* ids(again) });
        const forAll = Option.getOrUndefined(i["profileForAll"] as Option.Option<string>);
        if (forAll !== undefined)
          fills.push({
            at: yield* needSlot("profile", "profile-for-all", "questions.noSlotEntriesOrCount"),
            value: forAll,
          });
        if (profiles.length > 0) {
          const value: Array<Obj> = [];
          for (const p of profiles) {
            const eq = p.lastIndexOf("=");
            if (eq <= 0 || eq === p.length - 1)
              return yield* usageSay("questions.profileTakes", { given: p });
            value.push({
              entries: yield* ids(p.slice(0, eq)),
              profile: p.slice(eq + 1),
            });
          }
          fills.push({ at: yield* needSlot("profiles", "profile"), value });
        }
        if (fills.length === 0 && i["paused"] !== true && i["yes"] !== true) {
          const wording = yield* Wording;
          const listed = yield* listing;
          const reads = yield* readsProfileName(task);
          return yield* usage(() => questionText(task, wording, listed, reads));
        }
        // `--yes` with no pick sends the question's Accept, its answer as it
        // stands; a question that only a person answers, such as one about
        // a kind the link lacks, has none.
        const accept =
          fills.length > 0 || i["paused"] === true
            ? action
            : ((q["actions"] as ReadonlyArray<Obj> | undefined) ?? []).find(
                (a) => a["code"] === "accept",
              );
        if (accept === undefined)
          return yield* usageSay("questions.noAnswerAsItStands", { id: ref.id });
        yield* reportWrite(yield* sendAnswer(accept, fills, i["yes"] === true));
        if (i["noWait"] === true) return;
        const wait = yield* settle(ref, timeout);
        const code = exitOf(wait);
        if (code !== 0) return yield* new Exit({ code });
      }).pipe(Effect.catchTag("Refused", refused)),
  ).pipe(
    Command.withDescription(
      "Answer a download's question, such as which entries to keep: without flags it shows the choices, their flags and the command that takes what is suggested",
    ),
  ) as Command.Command<"answer", any, any, any, Needs>;
};
