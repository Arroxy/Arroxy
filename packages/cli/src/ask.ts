// `arroxy ask <file>`: what an AI the person has says about a finished
// download or a file of their own: an answer to a question, a summary, or what
// a word or line of it means.  It waits for the answer and prints it whole;
// Ctrl+C stops the answer it asked for.  Which AI answers is the `answers_model`
// setting's, and what an answer may be is the core's.

import { Effect, Option, Stream } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { lengthTyped } from "@arroxy/client/length";
import { read } from "@arroxy/contract/decode";
import type { SchemaView } from "@arroxy/client/schema";
import { WriteReport } from "@arroxy/contract/calls";
import { commandLine } from "@arroxy/os/commandLine";
import { Core, refused } from "./fixed.ts";
import { confirmed, emit, exact, Exit, exitCodes, printable, stderr } from "./out.ts";
import { reportWrite, setTo, whoAnswers } from "./report.ts";
import { say, wordsFor } from "./say.ts";
import { fileOf } from "./transcript.ts";
import { usageSay } from "./values.ts";
import { ReadyQuestion } from "@arroxy/contract/texts";

type Obj = { readonly [k: string]: unknown };

/** Why nothing was asked, and what to do about it. */
const notAsked = (report: unknown) =>
  Effect.gen(function* () {
    const skip = read(WriteReport, report).results[0]?.skipped[0];
    if (skip === undefined) return yield* reportWrite(report);
    yield* emit("write", report, () =>
      [skip.message, ...(skip.code === "language_unset" ? [say("ask.sayLanguage")] : [])].join(
        "\n",
      ),
    );
    return yield* new Exit({ code: exitCodes.failed });
  });

/**
 * Asks it in a file's chat, once it is said who answers and that it can cost
 * money: the core's report, and whether that was said, which it isn't where
 * nothing new is asked.  Where another would answer meanwhile, or it began to
 * cost, it asks again with a yes to that.  While no AI is picked it sends nothing.
 */
const sent = (chat: Obj, ask: Obj) =>
  Effect.gen(function* () {
    const core = yield* Core;
    const who = yield* whoAnswers;
    if (who === undefined) {
      yield* emit("error", { code: "no_ai" }, () => `${say("ask.noAi")}\n${say("ask.setUp")}`);
      return yield* new Exit({ code: exitCodes.failed });
    }
    let told: Obj = who.told;
    const send = (dryRun: boolean) =>
      core.call("edit", {
        batch: [{ ref: chat, patch: { ask: { ...ask, told } } }],
        ...(dryRun && { dryRun }),
      } as never);
    const dry = read(WriteReport, yield* send(true)).results[0];
    const asks = dry?.outcome !== "refused" && dry!.changed.length > 0;
    if (asks) yield* stderr(say("ask.asking", who.said));
    for (;;) {
      const report = yield* send(false);
      const skip = read(WriteReport, report).results[0]?.skipped[0];
      const ai = (skip?.params as Obj | undefined)?.["ai"] as Obj | undefined;
      if (skip?.code !== "ask_unconfirmed" || ai === undefined) return { report, asks };
      const costs = ai["costs"] === true;
      const now = say("ask.unconfirmed", { name: String(ai["name"]), costs });
      if (!(yield* confirmed(now, false))) return { report, asks };
      told = { pick: ai["pick"], ...(costs ? { costs } : {}) };
    }
  });

/** The answer `ref` names, once it is no longer being written; undefined for one that is gone. `told`: who writes it was said. */
const answered = (ref: Obj, told: boolean) =>
  Effect.gen(function* () {
    const core = yield* Core;
    const last = yield* core.watch({ of: ref } as never).pipe(
      Stream.map((e) => e as Obj),
      Stream.tap((e) => {
        const r = e["record"] as Obj | undefined;
        if (told || r?.["state"] !== "writing") return Effect.void;
        told = true;
        return stderr(say("ask.asking", { by: String(r["madeWith"]), costs: false }));
      }),
      Stream.filter(
        (e) =>
          e["_tag"] === "left" ||
          (e["_tag"] === "record" && (e["record"] as Obj)["state"] !== "writing"),
      ),
      Stream.runHead,
    );
    const e = Option.getOrUndefined(last);
    return e?.["_tag"] === "record" ? (e["record"] as Obj) : undefined;
  });

const insteadLine = ({ name, model }: Obj) => {
  const { service, model: id } = model as Obj;
  return say("ask.instead", {
    name: String(name),
    command: commandLine(["arroxy", "ai", "use", String(service), String(id)]),
  });
};
/** An answer's own lines, each safe for a terminal. */
const linesOf = (answer: Obj) =>
  String(exact(answer)["text"]).split(/\r?\n/u).map(printable).join("\n");
/** An answer's words, and why they aren't all of it where they aren't. */
const wordsOf = (answer: Obj) =>
  [
    ...(answer["text"] === "" ? [] : [linesOf(answer)]),
    ...(answer["state"] === "done"
      ? []
      : [
          say("ask.notWhole", {
            state: String(answer["state"]),
            trouble: String(answer["trouble"] ?? "none"),
            by: String(answer["madeWith"]),
          }),
          ...(answer["instead"] === undefined ? [] : [insteadLine(answer["instead"] as Obj)]),
        ]),
  ].join("\n\n");

/** What was asked about a file so far: its summary, then its questions with their answers. */
const soFar = (of: Obj) =>
  Effect.gen(function* () {
    const core = yield* Core;
    const all: Array<Obj> = [];
    let after: unknown;
    do {
      const page = (yield* core.call("find", {
        of: { _tag: "ai_answer", where: { of, kind: ["summary", "question"] } },
        ...(after === undefined ? {} : { page: { after } }),
      } as never)) as Obj;
      all.push(...(page["records"] as ReadonlyArray<Obj>));
      after = page["next"];
    } while (after !== undefined);
    const isSummary = (a: Obj) => a["kind"] === "summary";
    const sorted = [...all.filter(isSummary), ...all.filter((a) => !isSummary(a))];
    if (sorted.length === 0) yield* stderr(say("ask.nothingYet"));
    for (const a of sorted)
      yield* emit("record", a, () =>
        [
          say(isSummary(a) ? "ask.summaryBy" : "ask.questionBy", {
            question: String(a["question"] ?? ""),
            by: String(a["madeWith"]),
          }),
          wordsOf(a),
          "",
        ].join("\n"),
      );
  });

/**
 * What the ready question `named` asks: Arroxy's by its id or its name, shown over
 * the chat or not, or the person's own by its name.
 */
const readyAsk = (named: string) =>
  Effect.gen(function* () {
    const t = wordsFor();
    const kept = (yield* setTo("ready_questions")) as
      | { readonly own?: ReadonlyArray<{ readonly name: string; readonly ask: string }> }
      | undefined;
    const ids = ReadyQuestion.strict.literals;
    const all = [
      ...(kept?.own ?? []).map(({ name, ask }) => ({ name, also: name, ask })),
      ...ids.map((id) => ({
        name: id,
        also: t(`code.ready_question.${id}.name`, { defaultValue: id }),
        ask: t(`code.ready_question.${id}.ask`, { defaultValue: id }),
      })),
    ];
    const fold = (s: string) => s.trim().toLowerCase();
    const found = all.find((q) => [q.name, q.also].some((n) => fold(n) === fold(named)));
    return (
      found?.ask ??
      (yield* usageSay("ask.noReady", { given: named, names: all.map((q) => q.name).join(", ") }))
    );
  });

export const askCommand = (view: SchemaView) =>
  Command.make(
    "ask",
    {
      file: Argument.String("file").pipe(
        Argument.withDescription(
          "A finished download, as arroxy task list shows it, or a file of yours, as arroxy library list or arroxy open names it",
        ),
      ),
      question: Argument.String("question").pipe(
        Argument.withDescription(
          "What to ask, in quotes, in any language; with --explain, the word to explain",
        ),
        Argument.optional,
      ),
      ready: Flag.String("ready").pipe(
        Flag.withDescription(
          "Ask a ready question by its name: summary, points, chapters, quiz, or one of your own, as the window's AI settings list them",
        ),
        Flag.optional,
      ),
      summary: Flag.Boolean("summary").pipe(
        Flag.withDescription("Sum it up instead"),
        Flag.withDefault(false),
      ),
      explain: Flag.String("explain").pipe(
        Flag.withDescription(
          "Say what the line said at this time means, such as 1:23, or the word you give in it",
        ),
        Flag.optional,
      ),
      language: Flag.String("language").pipe(
        Flag.withDescription(
          "With --summary or --explain: the language to write in, such as de; without it, the first of your languages",
        ),
        Flag.optional,
      ),
      history: Flag.Boolean("history").pipe(
        Flag.withDescription("Show its summary and what you asked so far; asks nothing"),
        Flag.withDefault(false),
      ),
      fresh: Flag.Boolean("new").pipe(
        Flag.withDescription("Begin a new chat: forget what you asked about it before"),
        Flag.withDefault(false),
      ),
      yes: Flag.Boolean("yes").pipe(
        Flag.withDescription("With --new: forget it without asking"),
        Flag.withDefault(false),
      ),
    },
    (i) =>
      Effect.gen(function* () {
        const core = yield* Core;
        const typed = Option.getOrUndefined(i.question);
        const ready = Option.getOrUndefined(i.ready);
        const at = Option.getOrUndefined(i.explain);
        const language = Option.match(i.language, {
          onNone: () => ({}),
          onSome: (l) => ({ language: l }),
        });
        const ways = [
          i.summary,
          at !== undefined,
          i.history,
          ready !== undefined,
          typed !== undefined && at === undefined,
        ];
        const count = ways.filter(Boolean).length;
        if (
          count > 1 ||
          (count === 0 && !i.fresh) ||
          (i.fresh && (i.history || at !== undefined || i.summary))
        )
          return yield* usageSay("ask.oneOf");
        if (Option.isSome(i.language) && !i.summary && at === undefined)
          return yield* usageSay("ask.languageOfSummary");
        const time = at === undefined ? undefined : lengthTyped(at);
        if (time !== undefined && (!time.ok || time.value === undefined))
          return yield* usageSay("transcript.badTime", { flag: "--explain", given: at! });
        const question = ready === undefined ? typed : yield* readyAsk(ready);
        const of = yield* fileOf(view, i.file);
        if (i.history) return yield* soFar(of);
        const chat = { _tag: "ai_chat", of };
        if (i.fresh) {
          const had = (yield* core.call("get", { ref: chat } as never)) as Obj;
          const asked = Number((had["answers"] as Obj | undefined)?.["count"] ?? 0);
          if (asked > 0) {
            if (!(yield* confirmed(say("ask.newAsk", { count: asked }), i.yes)))
              return yield* usageSay("ask.newNeedsYes");
            const gone = yield* core.call("remove", { batch: [{ ref: chat }] } as never);
            if (read(WriteReport, gone).results[0]?.outcome === "refused")
              return yield* reportWrite(gone);
          }
          if (question === undefined) return yield* stderr(say("ask.newBegun"));
        }
        const ask =
          time?.value !== undefined
            ? {
                explain: {
                  line: { from: time.value, to: time.value },
                  ...(question === undefined ? {} : { word: question }),
                },
                ...language,
              }
            : question === undefined
              ? { summary: true, ...language }
              : { question };
        const { report, asks } = yield* sent(chat, ask);
        const did = read(WriteReport, report).results[0];
        const created = did?.created as Obj | undefined;
        if (created === undefined) return yield* notAsked(report);
        const stop = core.call("edit", {
          batch: [{ ref: created, patch: { stop: true } }],
        } as never);
        const answer = yield* answered(created, asks).pipe(
          // One that another device asked for goes on there.
          Effect.onInterrupt(() => (did!.changed.length === 0 ? Effect.void : Effect.ignore(stop))),
        );
        if (answer === undefined) {
          yield* emit("error", { code: "not_found" }, () => say("ask.gone"));
          return yield* new Exit({ code: exitCodes.failed });
        }
        yield* emit("record", answer, () => wordsOf(answer));
        if (answer["state"] !== "done") return yield* new Exit({ code: exitCodes.failed });
      }).pipe(Effect.catchTag("Refused", refused)),
  ).pipe(
    Command.withDescription("Ask an AI you have about what a video says, or have it summed up"),
    Command.withExamples([
      { command: "arroxy ask <id> --summary", description: "Know what it says" },
      { command: 'arroxy ask <id> "Which tools does she use?"', description: "Ask about it" },
      { command: "arroxy ask <id> --ready points", description: "Get its key points" },
      {
        command: "arroxy ask <id> knead --explain 1:23",
        description: "What a word said there means",
      },
      { command: "arroxy ai list", description: "See which AIs Arroxy can ask" },
    ]),
  );
