// Ask (ARCHITECTURE.md, Texts and answers): summaries, questions and
// explanations about one file's text, and the answers kept of them
// (migrations/texts.ts, `ask_answers`).  What an AI is told is told.ts's; which
// one answers, the `answers_model` setting's alone.
//
// What callers rely on:
// - Nothing is sent but by a write that asks, and only once the person picked
//   an AI.  Nothing asks again by itself.
// - The same asked again while it is written joins it, so it is paid for once;
//   an explanation that is there is given again.
// - A file has one summary and one question's answer written at a time.
// - A restart leaves an answer `stopped` with what was written.
// - An answer stays, and goes on, when its file's text or the file itself is
//   made anew; only the end of the file's record ends it.

import { Cause, Effect, Exit, Fiber, type Scope, Semaphore, Stream } from "effect";
import type { SqlError as Sql } from "effect/sql";
import type { AnswerLength, AnswerState, AskKind } from "@arroxy/contract/texts";
import {
  type Ai,
  NoAnswer,
  type Pick as AiPick,
  SOON,
  type Terms,
  type Trouble,
  type Turn,
} from "../ai.ts";
import { randomId } from "../ids.ts";
import { linesNamed } from "../media-transcript.ts";
import {
  type Did,
  type FileOwner,
  noneById,
  noRecords,
  type Offered,
  type OwnedRecords,
} from "../owned.ts";
import type { PartDeps } from "../parts.ts";
import { shippedSettings } from "../settings.ts";
import { known } from "../text-files.ts";
import { type Heard, isSamePick, isTold } from "../texts/work.ts";
import { type Micros, now, rfc3339 } from "../time.ts";
import {
  type Asked,
  askedToExplain,
  type Explained,
  languageSaid,
  type Line,
  textGiven,
  toExplain,
  tokensOf,
  toReply,
  toSumUp,
} from "./told.ts";

type SqlError = Sql.SqlError;
type Obj = { readonly [k: string]: unknown };
type Kind = typeof AskKind.strict.Type;
type State = typeof AnswerState.strict.Type;
type Length = typeof AnswerLength.strict.Type;

export interface Ask {
  /** The `ai_chat` records, one for every file that can be read; a write of one asks. */
  readonly chats: OwnedRecords;
  /** The `ai_answer` records. */
  readonly answers: OwnedRecords;
  /** An answer's words, for a note, with what was asked: for an explanation, the word or line; absent for one that is gone. */
  readonly answerText: (
    id: string,
  ) => Effect.Effect<Pick<Answer, "kind" | "question" | "text"> | undefined, SqlError>;
  /** Ends what is being asked about a file whose record goes for good, waiting for none of it: no answer holds a file open. */
  readonly forgotten: (of: FileOwner) => Effect.Effect<void, SqlError>;
}

const chatKey = (of: FileOwner) => `${of._tag}:${of.id}`;
const ownerOf = (key: string): FileOwner => {
  const at = key.indexOf(":");
  return { _tag: key.slice(0, at) as FileOwner["_tag"], id: key.slice(at + 1) };
};
const chatNames = {
  keyOf: (ref: Obj) => chatKey(ref["of"] as FileOwner),
  refOf: (key: string) => ({ _tag: "ai_chat", of: ownerOf(key) }),
};
const answerRef = (id: string) => ({ _tag: "ai_answer", id });

/** Where Ask's area is off: nothing was asked. */
export const noAsk: Ask = {
  chats: noRecords(chatNames.keyOf, chatNames.refOf),
  answers: noneById("ai_answer"),
  answerText: () => Effect.succeed(undefined),
  forgotten: () => Effect.void,
};

interface Answer {
  readonly id: string;
  readonly of: FileOwner;
  readonly kind: Kind;
  /** The person's words; an explanation's word or line. */
  readonly question: string | undefined;
  readonly language: string | undefined;
  readonly at: Micros;
  text: string;
  state: State;
  trouble: Trouble | undefined;
  until: Micros | undefined;
  /** What answers, by its name. */
  madeWith: string;
}
/** One being written. */
interface Going {
  readonly answer: Answer;
  /** Equal for what is the same to ask: of the same text, in the same language. */
  readonly same: string;
  readonly pick: AiPick;
  /** The write that asks for it, for Ask again; without who was told of, which a press says anew. */
  readonly ask: Obj;
  /** What the person was told as they asked. */
  readonly under: Terms;
  /** What an explanation is of. */
  readonly of?: Explained | undefined;
  work?: Fiber.Fiber<unknown, unknown>;
}

interface Row {
  readonly id: string;
  readonly result: string | null;
  readonly found: string | null;
  readonly kind: "summary" | "question";
  readonly question: string | null;
  readonly language: string | null;
  readonly text: string;
  readonly state: State;
  readonly trouble: Trouble | null;
  readonly until: number | null;
  readonly made_with: string;
  readonly at: number;
}
const answerOf = (r: Row): Answer => ({
  id: r.id,
  of: r.result === null ? { _tag: "found_file", id: r.found! } : { _tag: "result", id: r.result },
  kind: r.kind,
  question: r.question ?? undefined,
  language: r.language ?? undefined,
  at: r.at,
  text: r.text,
  state: r.state,
  trouble: r.trouble ?? undefined,
  until: r.until ?? undefined,
  madeWith: r.made_with,
});

// How often clients are told of more words, and a longer answer is kept.
const TOLD = "250 millis";
const KEPT_EVERY = 8;
// Explanations kept in memory, far more than a person goes back to.
const EXPLAINED = 200;

/** A question, its answer, if any, and the explanation it asks more about. */
interface Asking {
  readonly question: string;
  readonly text: string;
  readonly about: Going | undefined;
}
/** Questions as the turns an AI is given, one with no answer as the person's alone, and those explained before them. */
const turnsOf = (chat: ReadonlyArray<Asking>) => {
  const explained: Array<Explained> = [];
  const told = new Set<Going>();
  const turns = chat.flatMap(({ question, text, about }): ReadonlyArray<Turn> => {
    const first = about?.of !== undefined && !told.has(about);
    if (first) {
      told.add(about);
      explained.push(about.of!);
    }
    return [
      ...(first
        ? [
            { by: "person" as const, text: askedToExplain(explained.length) },
            { by: "ai" as const, text: about.answer.text },
          ]
        : []),
      { by: "person", text: question },
      ...(text.trim() === "" ? [] : [{ by: "ai" as const, text }]),
    ];
  });
  return { turns, explained };
};

const skipped = (code: "not_settable" | "not_found" | "no_ai" | "answer_underway"): Did => ({
  _tag: "skipped",
  code,
  params: {},
});

/** What Ask needs of the core. */
export interface AskDeps {
  readonly sql: PartDeps["sql"];
  readonly hub: Pick<PartDeps["hub"], "publishAll">;
  readonly settings: Pick<PartDeps["settings"], "read">;
  readonly library: Pick<PartDeps["library"], "textFacts" | "passages">;
  readonly ai: Pick<Ai, "look" | "reader" | "answer">;
  readonly host: Pick<PartDeps["host"], "used">;
}

/** Made once, for as long as the core runs (parts.ts). */
export const makeAsk = ({
  sql,
  hub,
  settings,
  library,
  ai,
  host,
}: AskDeps): Effect.Effect<Ask, never, Scope.Scope> =>
  Effect.gen(function* () {
    const scope = yield* Effect.scope;
    // One that was being written as the core stopped may have been paid for, so none goes on.
    yield* Effect.orDie(sql`UPDATE ask_answers SET state = 'stopped' WHERE state = 'writing'`);
    const going = new Map<string, Going>();
    /** Explanations, which are kept nowhere else, in the order they were asked for. */
    const explained = new Map<string, Going>();
    /** Which of them a question asks more about, by the question's id: known as long as they are. */
    const follows = new Map<string, Going>();
    // What is asked is looked at, then begun, as one.
    const turn = Semaphore.makeUnsafe(1);

    const tell = (a: Answer, progress = false) =>
      hub.publishAll([
        { type: "ai_answer", key: a.id, ...(progress ? { progress: true as const } : {}) },
        ...(progress || a.kind === "explanation"
          ? []
          : [{ type: "ai_chat" as const, key: chatKey(a.of) }]),
      ]);

    // ---- What is kept.

    const rowsOf = (of: FileOwner) =>
      Effect.map(
        sql<Row>`SELECT * FROM ask_answers WHERE owner = ${of.id} ORDER BY at, rowid`,
        (rows) => rows.map((r) => going.get(r.id)?.answer ?? answerOf(r)),
      );
    const answer = (id: string) =>
      Effect.gen(function* () {
        const live = going.get(id) ?? explained.get(id);
        if (live !== undefined) return live.answer;
        const [row] = yield* sql<Row>`SELECT * FROM ask_answers WHERE id = ${id}`;
        return row && answerOf(row);
      });
    const keep = (a: Answer): Effect.Effect<unknown, SqlError> =>
      a.kind === "explanation"
        ? Effect.void
        : sql`UPDATE ask_answers SET text = ${a.text}, state = ${a.state},
            trouble = ${a.trouble ?? null}, until = ${a.until ?? null}, made_with = ${a.madeWith}
            WHERE id = ${a.id}`;
    const begin = (a: Answer): Effect.Effect<unknown, SqlError> =>
      a.kind === "explanation"
        ? Effect.void
        : sql`INSERT INTO ask_answers ${sql.insert({
            id: a.id,
            result: a.of._tag === "result" ? a.of.id : null,
            found: a.of._tag === "found_file" ? a.of.id : null,
            kind: a.kind,
            question: a.question ?? null,
            language: a.language ?? null,
            state: a.state,
            made_with: a.madeWith,
            at: a.at,
          })}`;
    const drop = (those: ReadonlyArray<Answer>) =>
      Effect.tap(
        sql`DELETE FROM ask_answers
          WHERE id IN (SELECT value FROM json_each(${JSON.stringify(those.map((a) => a.id))}))`,
        () => Effect.sync(() => those.forEach((a) => follows.delete(a.id))),
      );

    // ---- A file's text.

    /** Its title, its current transcript's lines or that one's, and which text that is; none for no file. */
    const textOf = (of: FileOwner, which?: unknown) =>
      known(
        Effect.gen(function* () {
          const facts = (yield* library.textFacts([of])).get(of.id);
          if (facts === undefined) return undefined;
          const passages = (yield* library.passages(of.id, {
            lines: true,
            ...(which === undefined ? {} : { transcript: which as { readonly source: string } }),
          })).map((p) => p.record());
          const lines: ReadonlyArray<Line> = passages.flatMap((p) => p.lines ?? []);
          return { title: facts.title, lines, id: passages[0]?.revision ?? "" };
        }),
      );

    // ---- Writing one.

    const finished = (g: Going, end: Pick<Answer, "state" | "trouble" | "until">) =>
      Effect.gen(function* () {
        const a = Object.assign(g.answer, end);
        yield* Effect.ignore(keep(a));
        going.delete(a.id);
        if (a.state === "done") yield* host.used("ai_answer");
        // A whole summary is the file's one.
        if (a.kind === "summary" && a.state === "done") {
          const before = (yield* rowsOf(a.of)).filter((o) => o.kind === "summary" && o.id !== a.id);
          yield* drop(before);
          yield* hub.publishAll(before.map((o) => ({ type: "ai_answer", key: o.id })));
        }
        yield* tell(a);
      }).pipe(Effect.ignore);
    const stopped = { state: "stopped", trouble: undefined, until: undefined } as const;
    const writing = (g: Going, asked: Asked) => {
      const a = g.answer;
      const answered = Effect.gen(function* (): Effect.fn.Return<void, NoAnswer> {
        a.madeWith = (yield* Effect.mapError(ai.look(g.pick), () => new NoAnswer("failed"))).name;
        yield* tell(a);
        yield* Stream.runForEach(ai.answer(g.pick, asked, g.under), (words) =>
          Effect.sync(() => void (a.text += words)),
        );
      });
      const telling = Effect.gen(function* () {
        let told = 0;
        let kept = 0;
        for (let n = 1; ; n++) {
          yield* Effect.sleep(TOLD);
          const { length } = a.text;
          if (length !== told) yield* tell(a, true);
          told = length;
          if (length === kept || n % KEPT_EVERY !== 0) continue;
          yield* Effect.ignore(keep(a));
          kept = length;
        }
      });
      return Effect.raceFirst(answered, telling).pipe(
        Effect.as({ state: "done", trouble: undefined, until: undefined } as const),
        Effect.catch((e) =>
          Effect.succeed({ state: "failed", trouble: e.trouble, until: e.until } as const),
        ),
        Effect.onExit((exit) =>
          finished(
            g,
            Exit.isSuccess(exit)
              ? exit.value
              : Cause.hasInterruptsOnly(exit.cause)
                ? stopped
                : { state: "failed", trouble: "failed", until: undefined },
          ),
        ),
      );
    };
    const stop = (g: Going) =>
      g.work === undefined ? Effect.void : Effect.asVoid(Fiber.interrupt(g.work));

    // ---- Asking.

    const askings = (chat: ReadonlyArray<Answer>): ReadonlyArray<Asking> =>
      chat
        .filter((a) => a.text.trim() !== "")
        .map((a) => ({ question: a.question!, text: a.text, about: follows.get(a.id) }));
    /** The whole explanation of this file's text that a question names. */
    const aboutOf = (of: FileOwner, ask: Obj): Going | undefined => {
      const g = explained.get(String((ask["about"] as Obj | undefined)?.["id"]));
      return g?.answer.of.id === of.id && g.answer.state === "done" ? g : undefined;
    };
    /** What a write's `ask` comes to for a file's text: what is sent, and what tells it from another. */
    const askedOf = (
      ask: Obj,
      text: { readonly title: string; readonly lines: ReadonlyArray<Line>; readonly id: string },
      chat: ReadonlyArray<Answer>,
      about: Going | undefined,
      length: Length,
    ) => {
      const { title, lines } = text;
      if ("question" in ask) {
        const question = String(ask["question"]).trim();
        if (question === "") return undefined;
        const { turns, explained: those } = turnsOf([
          ...askings(chat),
          { question, text: "", about },
        ]);
        return {
          kind: "question",
          question,
          same: `${about?.answer.id ?? ""} ${question}`,
          sent: toReply(title, lines, turns, those, length),
        };
      }
      const language = String(ask["language"]);
      const into = languageSaid(language);
      if (into === undefined) return undefined;
      if ("summary" in ask)
        return { kind: "summary", language, same: "", sent: toSumUp(title, lines, into, length) };
      const explain = ask["explain"] as {
        readonly line: { readonly from: number; readonly to: number };
        readonly word?: string;
      };
      const named = linesNamed(lines, explain.line);
      if (named === undefined) return undefined;
      const { first, last } = named;
      const word = explain.word?.trim() || undefined;
      const said = lines.slice(first, last + 1).map((l) => l.text);
      return {
        kind: "explanation",
        language,
        question: word ?? said.join(" ").trim(),
        same: `${first} ${last} ${word ?? ""}`,
        of: { at: lines[first]!.at, line: said.join(" "), ...(word && { word }) },
        sent: toExplain(title, lines, { first, last, ...(word && { word }) }, into),
      };
    };
    const begun = (of: FileOwner, { told, ...ask }: Obj, dryRun: boolean) =>
      Effect.gen(function* () {
        const line = (ask["explain"] as Obj | undefined)?.["line"] as Obj | undefined;
        const text = yield* textOf(of, line?.["transcript"]);
        if (text === undefined) return skipped("not_found");
        if (text.lines.every((l) => l.text.trim() === ""))
          return { _tag: "skipped", code: "no_text_from", params: { why: "no_text" } } as Did;
        const pick = (yield* known(settings.read("answers_model"))).value as AiPick | undefined;
        if (pick === undefined) return skipped("no_ai");
        // A write that says nothing of it told of no cost.
        const heard = (told as Heard | undefined) ?? { pick };

        const rows = yield* rowsOf(of);
        const chat = rows.filter((a) => a.kind === "question");
        const last = chat.at(-1);
        const again =
          last !== undefined &&
          last.state !== "done" &&
          last.question === String(ask["question"]).trim();
        const about = aboutOf(of, ask);
        const set = (yield* known(settings.read("answer_length"))).value;
        const length = (set ?? shippedSettings["answer_length"]) as Length;
        const what = askedOf(ask, text, again ? chat.slice(0, -1) : chat, about, length);
        if (what === undefined) return skipped("not_settable");
        const kind = what.kind as Kind;
        const same = JSON.stringify([kind, what.language, what.same, text.id]);
        const joined = (g: Going) =>
          ({ _tag: "changed", fields: [], created: answerRef(g.answer.id) }) as Did;
        const mine = [...going.values()].filter(
          (g) => g.answer.of.id === of.id && g.answer.kind === kind,
        );
        const its = mine.find((g) => g.same === same);
        if (its !== undefined) return joined(its);
        if (kind !== "explanation" && mine.length > 0) return skipped("answer_underway");
        const before = [...explained.values()].filter(
          (g) => g.answer.of.id === of.id && g.same === same,
        );
        const there = before.find((g) => g.answer.state === "done" && isSamePick(g.pick, pick));
        if (there !== undefined) return joined(there);
        // Known at once but for a service nobody has looked at yet, which no other write
        // waits long for: it is asked under what the person was told all the same.
        const seen = yield* ai.look(pick, SOON);
        const { name, costs } = seen;
        if (!isTold(heard, { pick, ...seen }))
          return {
            _tag: "skipped",
            code: "ask_unconfirmed",
            params: { ai: { pick, name, ...(costs && { costs: true }) } },
          } as Did;
        if (dryRun) return { _tag: "changed", fields: ["ask"] } as Did;

        const a: Answer = {
          id: randomId("a"),
          of,
          kind,
          question: what.question,
          language: what.language,
          at: yield* now,
          text: "",
          state: "writing",
          trouble: undefined,
          until: undefined,
          madeWith: name,
        };
        const g: Going = {
          answer: a,
          same,
          pick,
          ask,
          of: what.of,
          under: { goesTo: seen.goesTo, costs: heard.costs === true },
        };
        if (about !== undefined) follows.set(a.id, about);
        const gone =
          kind === "summary"
            ? rows.filter((o) => o.kind === "summary" && o.state !== "done")
            : again
              ? [last]
              : [];
        yield* sql.withTransaction(Effect.andThen(drop(gone), begin(a)));
        if (kind === "explanation") {
          for (const b of before) explained.delete(b.answer.id);
          explained.set(a.id, g);
          for (const [id, old] of explained)
            if (explained.size > EXPLAINED && old.answer.state !== "writing") explained.delete(id);
        }
        going.set(a.id, g);
        yield* hub.publishAll(gone.map((o) => ({ type: "ai_answer", key: o.id })));
        yield* tell(a);
        // At once: one stopped before its first step would never say that it ended.
        g.work = yield* Effect.forkIn(writing(g, what.sent), scope, { startImmediately: true });
        return { _tag: "changed", fields: ["ask"], created: answerRef(a.id) } as Did;
      });

    // ---- The records.

    const offers = (a: Answer): ReadonlyArray<Offered> => {
      if (a.state === "writing") return [{ code: "stop_answer", patch: { stop: true } }];
      const ask =
        a.kind === "question"
          ? {
              question: a.question,
              ...(follows.has(a.id) && { about: answerRef(follows.get(a.id)!.answer.id) }),
            }
          : a.kind === "summary"
            ? { summary: true, language: a.language }
            : explained.get(a.id)?.ask;
      // A whole explanation would only be given again.
      return ask === undefined || (a.kind === "explanation" && a.state === "done")
        ? []
        : [{ code: "ask_again", ref: chatNames.refOf(chatKey(a.of)), patch: { ask } }];
    };
    /** For a text its model can't read whole, one of the person's that can. */
    const instead = (a: Answer) =>
      Effect.gen(function* () {
        if (a.trouble !== "too_long") return undefined;
        const pick = (yield* known(settings.read("answers_model"))).value as AiPick | undefined;
        const text = yield* textOf(a.of);
        if (pick === undefined || text === undefined) return undefined;
        // A question goes with the chat before it.
        const before =
          a.kind === "question"
            ? (yield* rowsOf(a.of)).filter((o) => o.kind === "question" && o.at < a.at)
            : [];
        const sent = [
          textGiven(text.title, text.lines),
          ...turnsOf([
            ...askings(before),
            { question: a.question ?? "", text: "", about: follows.get(a.id) },
          ]).turns.map((t) => t.text),
        ];
        const other = yield* ai.reader(tokensOf(sent.join("\n")), pick);
        return other && { model: other.pick, name: other.name };
      });

    const chats: OwnedRecords = {
      ...chatNames,
      record: (key) =>
        Effect.gen(function* () {
          const of = ownerOf(key);
          const facts = (yield* known(library.textFacts([of]))).get(of.id);
          if (facts === undefined) return undefined;
          const rows = yield* rowsOf(of);
          const sums = rows.filter((a) => a.kind === "summary");
          const summary = sums.findLast((a) => a.state === "done");
          const since = sums.findLast((a) => a.state !== "done");
          const asked = rows.filter((a) => a.kind === "question");
          const answering = asked.find((a) => a.state === "writing");
          return {
            message: facts.title,
            fields: {
              ...(summary === undefined ? {} : { summary: answerRef(summary.id) }),
              ...(since === undefined ? {} : { summaryNow: answerRef(since.id) }),
              answers: {
                count: asked.length,
                of: { _tag: "ai_answer", where: { of, kind: ["question"] } },
              },
              ...(answering === undefined ? {} : { answering: answerRef(answering.id) }),
            },
            // What was asked goes for good.
            actions: asked.length === 0 ? [] : [{ code: "new_chat", confirm: true }],
          };
        }),
      // None is ever asked for as a set: a file's is read by the file.
      keys: () => Effect.succeed([]),
      write: (key, patch, _by, dryRun) =>
        patch["ask"] === undefined
          ? Effect.succeed({ _tag: "unchanged" })
          : turn.withPermits(1)(begun(ownerOf(key!), patch["ask"] as Obj, dryRun)),
      remove: (key, _by, dryRun) =>
        turn.withPermits(1)(
          Effect.gen(function* () {
            const of = ownerOf(key);
            const asked = (yield* rowsOf(of)).filter((a) => a.kind === "question");
            if (asked.length === 0) return { _tag: "unchanged" } as Did;
            if (dryRun) return { _tag: "removed" } as Did;
            for (const a of asked) {
              const g = going.get(a.id);
              if (g !== undefined) yield* stop(g);
            }
            yield* drop(asked);
            yield* hub.publishAll([
              ...asked.map((a) => ({ type: "ai_answer" as const, key: a.id })),
              { type: "ai_chat", key },
            ]);
            return { _tag: "removed" } as Did;
          }),
        ),
    };
    const answers: OwnedRecords = {
      keyOf: (ref) => String(ref["id"]),
      refOf: answerRef,
      record: (id) =>
        Effect.gen(function* () {
          const a = yield* answer(id);
          if (a === undefined) return undefined;
          const other = yield* instead(a);
          return {
            message: a.question ?? "Summary",
            fields: {
              of: a.of,
              kind: a.kind,
              ...(a.question === undefined ? {} : { question: a.question }),
              ...(a.language === undefined ? {} : { language: a.language }),
              text: a.text,
              state: a.state,
              ...(a.trouble === undefined ? {} : { trouble: a.trouble }),
              ...(a.until === undefined ? {} : { until: rfc3339(a.until) }),
              ...(other === undefined ? {} : { instead: other }),
              madeWith: a.madeWith,
              at: rfc3339(a.at),
            },
            actions: offers(a),
          };
        }),
      keys: (where) =>
        Effect.map(rowsOf(where["of"] as FileOwner), (rows) => {
          const { id } = where["of"] as FileOwner;
          const kinds = where["kind"] as ReadonlyArray<string> | undefined;
          return [...rows, ...[...explained.values()].map((g) => g.answer)]
            .filter((a) => a.of.id === id && (kinds === undefined || kinds.includes(a.kind)))
            .map((a) => a.id);
        }),
      write: (id, patch, _by, dryRun) =>
        Effect.gen(function* () {
          const g = going.get(id!);
          if (g === undefined || patch["stop"] !== true) return { _tag: "unchanged" } as Did;
          if (!dryRun) yield* stop(g);
          return { _tag: "changed", fields: ["stop"] } as Did;
        }),
    };
    return {
      chats,
      answers,
      answerText: answer,
      forgotten: (of) =>
        Effect.gen(function* () {
          for (const g of [...going.values()].filter((o) => o.answer.of.id === of.id))
            if (g.work !== undefined) yield* Effect.forkIn(Fiber.interrupt(g.work), scope);
          for (const [id, g] of explained) if (g.answer.of.id === of.id) explained.delete(id);
        }),
    };
  });
