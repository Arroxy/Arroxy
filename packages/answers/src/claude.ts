// An answer from the person's own Claude Code: one run of `claude -p`, with
// its tools, hooks and MCP servers off and nothing kept.  Its first line names
// the tools it runs with, and an answer ends there if it names any.
//
// It also puts a file in the question by itself, with no tool, wherever the
// question's words mention one as `@path`.  The words are a stranger's, so none
// reaches it as a mention (`unmentioned`).
//
// Adapted from T3 Code v0.1.18, apps/server/src/textGeneration/ClaudeTextGeneration.ts:
// its flags and its way of reading a failure; here the answer is plain text,
// passed on as Claude writes it.
//
// MIT License
//
// Copyright (c) 2026 T3 Tools Inc.
//
// Permission is hereby granted, free of charge, to any person obtaining a copy
// of this software and associated documentation files (the "Software"), to deal
// in the Software without restriction, including without limitation the rights
// to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
// copies of the Software, and to permit persons to whom the Software is
// furnished to do so, subject to the following conditions:
//
// The above copyright notice and this permission notice shall be included in all
// copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
// IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
// FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
// AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
// LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
// OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
// SOFTWARE.

import { writeFile } from "node:fs/promises";
import * as path from "node:path";
import { Deferred, Effect, Queue, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { resolveSpawnCommand } from "@t3tools/shared/shell";
import {
  AnswerTrouble,
  type Look,
  type ModelInfo,
  type Question,
  type Trouble,
} from "./answers.ts";
import {
  accountOf,
  fromWords,
  iterate,
  once,
  oneText,
  ran,
  seen,
  system,
  type Run,
} from "./run.ts";

// The person's own rules for coding (CLAUDE.md, memory) would bend a summary.
// And nothing is asked twice: not after a failure, nor whole after a broken
// stream, as Claude Code does by itself.  Nor does a mention attach its file.
const quiet = {
  CLAUDE_CODE_DISABLE_ATTACHMENTS: "1",
  CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1",
  CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
  CLAUDE_CODE_MAX_RETRIES: "0",
  CLAUDE_CODE_DISABLE_NONSTREAMING_FALLBACK: "1",
};

// The instructions go in a file: a line break in an argument would end the
// command of a `.cmd` on Windows, and lose the flags after it.
const flags = (q: Question, instructions: string): ReadonlyArray<string> => [
  "-p",
  "--output-format=stream-json",
  "--verbose",
  "--include-partial-messages",
  `--system-prompt-file=${instructions}`,
  ...(q.model === undefined ? [] : [`--model=${q.model}`]),
  ...(q.effort === undefined ? [] : [`--effort=${q.effort}`]),
  `--settings=${JSON.stringify({ disableAllHooks: true })}`,
  "--tools=",
  "--disable-slash-commands",
  "--no-session-persistence",
  "--strict-mcp-config",
  "--permission-mode=dontAsk",
  "--max-turns=1",
];

// Its own switch for attachments may change with a version, so the words hold no
// mention either.  A mention is an `@` with a name right after it; a wide `@` and
// a space read the same to a model, on the same line, and are found again in
// what it writes.  An `@` that stands alone is none, and stays.  One that was
// wide before, as in Japanese, gets two spaces, so it comes back wide.
/** `words` with nothing in them that Claude Code could take for a mention. */
const unmentioned = (words: string): string =>
  words.replace(/@(?![ \t\r\n]|$)|\uFF20/g, (sign) => (sign === "@" ? "\uFF20 " : "\uFF20  "));
/**
 * Gives pieces of an answer to `words` back with each `@` as it was; the last
 * one is `""`.  A model may leave the spaces out: then it is what `words` have.
 */
const mentioning = (words: string) => {
  const bare = words.includes("\uFF20") ? "\uFF20" : "@";
  let held = ""; // the spaces after it may come in the next piece
  return (piece: string): string => {
    const all = held + piece;
    held = piece === "" ? "" : (/\uFF20 ?$/.exec(all)?.[0] ?? "");
    return all
      .slice(0, all.length - held.length)
      .replace(/\uFF20( {0,2})/g, (_, spaces: string) =>
        spaces === "  " ? "\uFF20" : spaces === " " ? "@" : bare,
      );
  };
};

/** The lines `claude` prints that matter here; every field as it may be absent in another version. */
interface Line {
  readonly type?: string;
  readonly subtype?: string;
  readonly tools?: ReadonlyArray<string>;
  readonly mcp_servers?: ReadonlyArray<unknown>;
  readonly event?: {
    readonly type?: string;
    readonly content_block?: { readonly type?: string };
    readonly delta?: {
      readonly type?: string;
      readonly text?: string;
      readonly stop_reason?: string | null;
    };
  };
  readonly error?: string;
  readonly rate_limit_info?: { readonly status?: string; readonly resetsAt?: number };
  readonly is_error?: boolean;
  readonly result?: string;
  readonly errors?: ReadonlyArray<string>;
}
const lineOf = (text: string): Line => {
  try {
    const l: unknown = JSON.parse(text);
    return typeof l === "object" && l !== null ? l : {};
  } catch {
    return {};
  }
};

/** Claude Code's own codes for why a request failed. */
const codes: Readonly<Record<string, Trouble>> = {
  authentication_failed: "signed_out",
  oauth_org_not_allowed: "signed_out",
  billing_error: "limit",
  rate_limit: "limit",
  model_not_found: "no_model",
};

export const claudeAnswer = (from: Run, q: Question): AsyncIterable<string> =>
  iterate(
    q.signal,
    Stream.callback<string, unknown>((out) =>
      Effect.gen(function* () {
        const env = { ...from.env, ...quiet };
        const instructions = path.join(from.folder, "instructions.txt");
        yield* Effect.tryPromise(() => writeFile(instructions, q.instructions));
        const run = yield* resolveSpawnCommand(from.file, flags(q, instructions), { env });
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const child = yield* spawner
          .spawn(
            ChildProcess.make(run.command, run.args, {
              env,
              cwd: from.folder,
              shell: run.shell,
              stdin: { stream: Stream.encodeText(Stream.make(unmentioned(oneText(q)))) },
              forceKillAfter: "1 second",
            }),
          )
          .pipe(
            Effect.mapError(() => new AnswerTrouble("missing", `Nothing runs at ${from.file}.`)),
          );

        let bare = false; // it said that it runs with no tool
        let code: Trouble | undefined;
        let until: Date | undefined;
        const why = (l: Line | undefined, printed = "") => {
          const said =
            (l?.is_error === true ? l.result : undefined) ||
            l?.errors?.filter((e) => !e.startsWith("[ede_diagnostic]")).join("\n") ||
            printed;
          return new AnswerTrouble(
            /unknown option/.test(printed) ? "outdated" : (code ?? fromWords(said).trouble),
            said || "Claude Code stopped before its answer was whole.",
            code === "limit" ? until : undefined,
          );
        };
        let messages = 0;
        const asWas = mentioning(oneText(q));
        const say = (piece: string) => {
          const words = asWas(piece);
          return words === "" ? Effect.void : Effect.asVoid(Queue.offer(out, words));
        };
        const shut = yield* Deferred.make<void>();
        let stopped: string | null | undefined; // why the model says it stopped
        const read = (l: Line): Effect.Effect<void, AnswerTrouble> => {
          if (l.type === "system" && l.subtype === "init") {
            if (l.tools?.length !== 0 || (l.mcp_servers?.length ?? 0) > 0)
              return Effect.fail(
                new AnswerTrouble("outdated", "Claude Code didn't turn its tools off."),
              );
            bare = true;
          }
          if (l.type === "assistant" && l.error !== undefined) code ??= codes[l.error];
          if (l.type === "rate_limit_event" && l.rate_limit_info?.status === "rejected") {
            code = "limit";
            const at = l.rate_limit_info.resetsAt;
            if (at !== undefined) until = new Date(at * 1000);
          }
          if (l.type === "result") {
            // Not left to the exit, which a program may put off.
            return l.is_error !== true && stopped === "end_turn"
              ? Effect.andThen(say(""), Effect.asVoid(Queue.end(out)))
              : Effect.fail(why(l));
          }
          if (l.type !== "stream_event") return Effect.void;
          if (!bare || /tool_use/.test(l.event?.content_block?.type ?? ""))
            return Effect.fail(new AnswerTrouble("failed", "Claude Code tried to use a tool."));
          // With no tool there is one message; a second would be the question asked again.
          if (l.event?.type === "message_start" && ++messages > 1)
            return Effect.fail(new AnswerTrouble("failed", "Claude Code began its answer again."));
          if (l.event?.type === "message_delta") {
            stopped = l.event.delta?.stop_reason;
            // At its limit Claude Code would ask the model to go on, and pay for it.
            if (stopped !== "end_turn")
              return Effect.fail(
                new AnswerTrouble(
                  "failed",
                  `The model stopped before its answer was whole: ${stopped ?? "no reason given"}.`,
                ),
              );
          }
          return l.event?.delta?.type === "text_delta" && l.event.delta.text
            ? say(l.event.delta.text)
            : Effect.void;
        };
        const [, stderr, exit] = yield* Effect.all(
          [
            child.stdout.pipe(
              Stream.decodeText(),
              Stream.splitLines,
              Stream.runForEach((text) => read(lineOf(text))),
              Effect.ensuring(Deferred.succeed(shut, undefined)),
            ),
            child.stderr.pipe(Stream.decodeText(), Stream.mkString),
            // One that shut its output and lives on has nothing more to say.
            Deferred.await(shut).pipe(
              Effect.andThen(
                Effect.timeoutOrElse(child.exitCode, {
                  duration: "5 seconds",
                  orElse: () => Effect.succeed(-1),
                }),
              ),
            ),
          ],
          { concurrency: "unbounded" },
        );
        return yield* Effect.fail(
          why(undefined, stderr.trim() || `Claude Code ended with code ${exit}.`),
        );
      }).pipe(
        Effect.catch((e) => Queue.fail(out, e)),
        Effect.provide(system),
      ),
    ),
  );

/** By the names Claude Code itself keeps on the newest of each; it has no list to ask for. */
const known: ReadonlyArray<ModelInfo> = [
  { id: "opus", name: "Claude Opus", effort: true },
  { id: "sonnet", name: "Claude Sonnet", effort: true },
  { id: "haiku", name: "Claude Haiku", effort: true },
];

export const claudeLook = (from: Run, signal?: AbortSignal): Promise<Look> =>
  once(
    Effect.gen(function* () {
      const [{ printed }, status] = yield* Effect.all(
        [ran(from, ["--version"]), ran(from, ["auth", "status", "--json"])],
        { concurrency: "unbounded" },
      );
      const version = /^\d+\.\S+/.exec(printed.trim())?.[0];
      const who = lineOf(status.printed) as {
        readonly loggedIn?: boolean;
        readonly email?: string | null;
        readonly subscriptionType?: string | null;
      };
      if (who.loggedIn === undefined)
        return yield* Effect.fail(
          new AnswerTrouble("outdated", "This Claude Code doesn't say whether it is signed in."),
        );
      if (!who.loggedIn)
        return yield* Effect.fail(new AnswerTrouble("signed_out", "Claude Code isn't signed in."));
      // At another company's cloud `haiku` is an older one, which takes no effort.
      const cloud = Object.keys(from.env).some((k) => k.startsWith("CLAUDE_CODE_USE_"));
      const account = accountOf(who.email, who.subscriptionType);
      return {
        models: known.map(({ effort, ...m }) =>
          cloud && m.id === "haiku" ? m : { ...m, ...(effort ? { effort } : {}) },
        ),
        costs: !who.subscriptionType,
        ...(version === undefined ? {} : { version }),
        ...(account === undefined ? {} : { account }),
      };
    }).pipe(seen, Effect.provide(system)),
    signal,
  );
