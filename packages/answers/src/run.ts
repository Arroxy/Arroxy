// What the three programs' files share: T3 Code's files run on Effect, so
// here is the system they start processes with, and the way out of Effect.

import { access, mkdtemp, rm } from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { NodeServices } from "@effect/platform-node";
import { Effect, Layer, Logger, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { resolveSpawnCommand } from "@t3tools/shared/shell";
import { AnswerTrouble, type Model, type Program, type Question, type Trouble } from "./answers.ts";

/** A program as it runs once: in an empty folder of ours, another each time. */
export interface Run extends Program {
  readonly folder: string;
}

/** `from` with such a folder, gone as it is disposed of; a model needs none. */
export const inFolder = async <S extends Program | Model>(
  from: S,
): Promise<AsyncDisposable & { readonly source: S extends Program ? Run : S }> => {
  type Placed = S extends Program ? Run : S;
  if (from.kind === "model")
    return { source: from as unknown as Placed, [Symbol.asyncDispose]: () => Promise.resolve() };
  // Looked for first, since on Windows a `.cmd` that is gone still starts cmd.exe.
  await access(from.file).catch(() => {
    throw new AnswerTrouble("missing", `Nothing is at ${from.file}.`);
  });
  const folder = await mkdtemp(path.join(os.tmpdir(), "arroxy-ai-"));
  return {
    source: { ...from, folder } as unknown as Placed,
    // On Windows a program that just ended may hold it for a moment more.
    [Symbol.asyncDispose]: () =>
      rm(folder, { recursive: true, force: true, maxRetries: 5 }).catch(() => {}),
  };
};

/** T3's files log what goes wrong, a stranger's text included; the caller gets it as a trouble instead. */
export const system: Layer.Layer<NodeServices.NodeServices> = Layer.merge(
  NodeServices.layer,
  Logger.layer([]),
);

/** The trouble that the words of a program tell, for what it gives no code for. */
export const fromWords = (words: string): AnswerTrouble => {
  const tells: ReadonlyArray<readonly [Trouble, RegExp]> = [
    [
      "no_model",
      /model.{0,60}(not ?found|not exist|not supported|unknown)|(unknown|no such) model/i,
    ],
    ["missing", /ENOENT|EACCES|not available on PATH|Failed to spawn|\bNotFound\b/i],
    [
      "signed_out",
      /not logged in|\/login|log ?in again|sign in|unauthorized|\b401\b|invalid.{0,20}api key|authenticat/i,
    ],
    [
      "limit",
      /limit reached|rate.?limit|hit your .*limit|usage limit|quota|credit balance|billing|\b429\b/i,
    ],
    ["too_long", /too long|context.{0,20}(length|window|size)|too many tokens|maximum context/i],
    [
      "unreachable",
      /couldn't reach|ECONN|ENOTFOUND|unable to connect|connection.{0,40}lost|error sending request/i,
    ],
  ];
  return new AnswerTrouble(tells.find(([, r]) => r.test(words))?.[0] ?? "failed", words);
};

/** Any failure of T3's files as a trouble. */
export const troubleOf = (e: unknown): AnswerTrouble =>
  e instanceof AnswerTrouble ? e : fromWords(e instanceof Error ? e.message : String(e));

/** The whole question as one text, for a program, which takes a single message. */
export const oneText = (q: Question): string =>
  [
    `<text>\n${q.about}\n</text>`,
    ...q.chat.map((t, i) =>
      i === q.chat.length - 1
        ? t.text
        : `<earlier by="${t.by === "person" ? "me" : "you"}">\n${t.text}\n</earlier>`,
    ),
  ].join("\n\n");

/** `make`'s stream as an iterable whose loop, however it ends, ends the stream's work first. */
export const iterate = (
  signal: AbortSignal | undefined,
  make: Stream.Stream<string, unknown>,
): AsyncIterable<string> => ({
  async *[Symbol.asyncIterator]() {
    signal?.throwIfAborted();
    const it = Stream.toAsyncIterable(Stream.mapError(make, troubleOf))[Symbol.asyncIterator]();
    let stop = () => {};
    const aborted = new Promise<never>((_, reject) => {
      stop = () => reject(signal?.reason);
    });
    aborted.catch(() => {});
    signal?.addEventListener("abort", stop, { once: true });
    try {
      for (;;) {
        const next = await Promise.race([it.next(), aborted]);
        signal?.throwIfAborted(); // what was written before the stop and not yet read stays out
        if (next.done === true) return;
        yield next.value;
      }
    } finally {
      signal?.removeEventListener("abort", stop);
      await it.return?.();
    }
  },
});

/** Runs `make` to its one value; rejects with an `AnswerTrouble`, or the signal's reason. */
export const once = async <A>(
  make: Effect.Effect<A, unknown>,
  signal?: AbortSignal,
): Promise<A> => {
  try {
    return await Effect.runPromise(make, signal === undefined ? undefined : { signal });
  } catch (e) {
    signal?.throwIfAborted();
    throw troubleOf(e);
  }
};

/**
 * Runs one of a program's own small commands to its end: its exit code, what
 * it printed, and its last words where it failed.  Its input stays open, as a
 * terminal's does.  An `AnswerTrouble` where it can't start.
 */
export const ran = (from: Run, args: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const run = yield* resolveSpawnCommand(from.file, args, { env: from.env });
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const child = yield* spawner
      .spawn(
        ChildProcess.make(run.command, run.args, {
          env: from.env,
          cwd: from.folder,
          shell: run.shell,
          stdin: { stream: Stream.never },
          forceKillAfter: "1 second",
        }),
      )
      .pipe(Effect.mapError(() => new AnswerTrouble("missing", `Nothing runs at ${from.file}.`)));
    const text = (of: typeof child.stdout) => of.pipe(Stream.decodeText(), Stream.mkString);
    const [printed, errors, code] = yield* Effect.all(
      [text(child.stdout), text(child.stderr), child.exitCode],
      { concurrency: "unbounded" },
    );
    return { code: Number(code), printed, said: errors.trim() || printed.trim() };
  }).pipe(Effect.scoped);

/** A look at a program, given up on after half a minute: a person waits for it. */
export const seen = <A, E, R>(look: Effect.Effect<A, E, R>) =>
  Effect.timeoutOrElse(look, {
    duration: "30 seconds",
    orElse: () => Effect.fail(new AnswerTrouble("failed", "The program didn't answer.")),
  });

/** Who is signed in and by which plan, in one line; undefined where the program says neither. */
export const accountOf = (
  email: string | null | undefined,
  plan: string | null | undefined,
): string | undefined =>
  [email, plan?.replace(/^./, (c) => c.toUpperCase())].filter((w) => w).join(", ") || undefined;
