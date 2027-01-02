// Asks a model about a text and gives the answer as it is written, whoever
// answers: an agent program the person already has (Claude Code, Codex,
// OpenCode), or a model behind an address, by the person's own key or on their
// own computer.
//
// A program is one of ours only while test/real.programs.ts proves, on the real
// one, that it is offered no tool: the text is a stranger's words, such as a
// video's captions, and could order it about.  Each program's file also checks
// at every answer what the program says of itself, and ends the answer, as
// `outdated` or `failed`, rather than let one run with tools.
//
// Nothing of T3 Code's (vendor/t3code), of OpenCode's library or of Effect's
// is in these types.
//
// Nothing here asks a second time by itself, or turns to another model: either
// could cost the person money they didn't mean to spend.  A program that does
// so by itself is ended as it begins to: Claude Code and OpenCode may have sent
// one request more by then, where an answer met its model's longest.

import type { Secret } from "@arroxy/os/keys";
import { claudeAnswer, claudeLook } from "./claude.ts";
import { codexAnswer, codexLook } from "./codex.ts";
import { modelAnswer, modelLook } from "./model.ts";
import { inFolder, type Run } from "./run.ts";
import { opencodeAnswer, opencodeLook } from "./opencode.ts";

/** An agent program on this computer, signed in by the person in the program itself. */
export interface Program {
  readonly kind: "claude" | "codex" | "opencode";
  readonly file: string;
  /** All of its environment: the person's own, as their terminal has it, and nothing of Arroxy's. */
  readonly env: Readonly<Record<string, string | undefined>>;
}

/** The services Arroxy knows by name, and `other`: any server that speaks as OpenAI's does. */
export type Service = "openai" | "anthropic" | "openrouter" | "ollama" | "lmstudio" | "other";

/** A model behind an address. */
export interface Model {
  readonly kind: "model";
  readonly service: Service;
  /** Where it answers (`addressOf`); each service but `other` has its usual one. */
  readonly address?: string;
  /** None for a server that asks for none. */
  readonly key?: Secret;
  /**
   * Sends its requests, with no limit of its own on the wait for the first
   * word, since a local model reads a long text for minutes in silence, where
   * Node's own `fetch`, taken when absent, gives up after five.  `far` goes out
   * as the person's other traffic does, by their proxy if they set one; `near`
   * goes straight to a server on this computer or beside it.
   */
  readonly send?: {
    readonly near: typeof globalThis.fetch;
    readonly far: typeof globalThis.fetch;
  };
}

export type Source = Program | Model;

export const efforts = ["low", "medium", "high"] as const;
export type Effort = (typeof efforts)[number];

export interface Question {
  /** What the model is to do, in our own words. */
  readonly instructions: string;
  /** What it is about, such as captions: a stranger's words, given to the model as such. */
  readonly about: string;
  /** The whole chat so far, the person's question last: no source remembers one. */
  readonly chat: ReadonlyArray<{ readonly by: "person" | "model"; readonly text: string }>;
  /** One of `look`'s models, by its id; a program's own choice when absent, and required of a `Model`. */
  readonly model?: string;
  /** How long it thinks before it answers; only for a model whose `ModelInfo` has `effort`. */
  readonly effort?: Effort;
  /** Ends the answer: no word comes after it aborts, and its reader gets its reason. */
  readonly signal?: AbortSignal;
}

/** Why no answer came, or why one broke off. */
export type Trouble =
  | "missing" // the program isn't at its path, or can't start
  | "outdated" // the program is too old to be run without its tools
  | "signed_out" // the program wants a sign-in, or the key is missing or refused
  | "limit" // used up for now, or no money left; `until` when the source says
  | "too_long" // the text doesn't fit the model
  | "unreachable" // no answer from the address, or the connection was lost on the way
  | "no_model" // the source has no such model
  | "failed"; // anything else

/**
 * An answer that ended before it was whole.  Its message is the source's own
 * words, or ours where it said none, for a person to read; it never holds a
 * key, and carries no `cause`, which could.
 */
export class AnswerTrouble extends Error {
  override readonly name = "AnswerTrouble";
  readonly trouble: Trouble;
  readonly until: Date | undefined;
  /** No connection was made, so nothing was asked and nothing can be charged; false wherever that isn't sure. */
  readonly unsent: boolean;
  constructor(trouble: Trouble, message: string, until?: Date, unsent = false) {
    super(message.trim().slice(0, 500));
    this.trouble = trouble;
    this.until = until;
    this.unsent = unsent;
  }
}

/**
 * The answer's text in pieces, in order.  Throws an `AnswerTrouble`, or the
 * signal's reason.  A loop that ends, however it does, has stopped the work
 * behind it: a program has exited, a request is closed.
 */
export const answer = async function* (from: Source, q: Question): AsyncIterable<string> {
  let said = false;
  await using at = await inFolder(from);
  for await (const words of wordsOf(at.source, q)) {
    said ||= words.trim() !== "";
    yield words;
  }
  if (!said) throw new AnswerTrouble("failed", "The model gave no answer.");
};

const wordsOf = (from: Run | Model, q: Question): AsyncIterable<string> =>
  from.kind === "model"
    ? modelAnswer(from, q)
    : from.kind === "claude"
      ? claudeAnswer(from, q)
      : from.kind === "codex"
        ? codexAnswer(from, q)
        : opencodeAnswer(from, q);

export interface ModelInfo {
  readonly id: string;
  readonly name: string;
  /** The tokens it reads at most, where its source says. */
  readonly reads?: number;
  /** It takes each `Effort`. */
  readonly effort?: true;
  /** Its server, an app such as Ollama, has it run elsewhere, as in the app's maker's cloud: the words go on there, and may be paid for. */
  readonly elsewhere?: true;
}

/** How a source stands: it can answer, by one of these models. */
export interface Look {
  /** In the source's own order. */
  readonly models: ReadonlyArray<ModelInfo>;
  /** A program's version. */
  readonly version?: string;
  /** Who is signed in to a program, and the plan, as it says. */
  readonly account?: string;
  /** Whether each answer may be paid for by itself, and not by a plan or at all; one of a model that runs `elsewhere` may be all the same. */
  readonly costs: boolean;
}

/**
 * Looks whether a source can answer now, and by which models.  Rejects with an
 * `AnswerTrouble` that says why it can't, or the signal's reason.  Costs
 * nothing: no model is asked.
 */
export const look = async (from: Source, signal?: AbortSignal): Promise<Look> => {
  await using at = await inFolder(from);
  const { source } = at;
  return await (source.kind === "model"
    ? modelLook(source, signal)
    : source.kind === "claude"
      ? claudeLook(source, signal)
      : source.kind === "codex"
        ? codexLook(source, signal)
        : opencodeLook(source, signal));
};
