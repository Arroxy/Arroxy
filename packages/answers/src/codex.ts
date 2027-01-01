// An answer from the person's own Codex, through its app server and T3 Code's
// client for it (vendor/t3code/packages/effect-codex-app-server).
//
// Codex's many switches don't take every tool away: the data it holds of each
// of OpenAI's models brings some back, sent in the request's `input`, where
// its `tools` stays empty (0.180.0).  One does: a thread started with
// `isolatedDynamicTools` has only the tools its client names, here none, and
// neither the person's AGENTS.md nor their MCP servers, and a skill or a plugin
// that the words mention (`$name`) stays out of it.  Codex says in its
// reply that it is on, and a version that doesn't, which takes the
// field for a word it doesn't know, is asked nothing.

import { Context, Effect, Layer, Queue, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { resolveSpawnCommand } from "@t3tools/shared/shell";
import * as Client from "effect-codex-app-server/client";
import { AnswerTrouble, efforts, type Look, type Question, type Trouble } from "./answers.ts";
import { accountOf, fromWords, iterate, once, oneText, seen, system, type Run } from "./run.ts";

/** What Codex tells of a turn, as it says it; every field as it may be absent in another version. */
interface Notice {
  readonly method?: string;
  readonly params?: {
    readonly delta?: string;
    readonly item?: { readonly type?: string };
    readonly error?: Failure;
    readonly turn?: { readonly status?: string; readonly error?: Failure | null };
    readonly rateLimits?: Readonly<
      Record<string, { readonly usedPercent?: number; readonly resetsAt?: number | null } | null>
    >;
  };
}
interface Failure {
  readonly message?: string;
  readonly additionalDetails?: string | null;
  readonly codexErrorInfo?: string | Readonly<Record<string, unknown>> | null;
}

/**
 * Codex's app server, started and greeted, until the scope closes; `heard`
 * gets each of its notices.  They come from the client's log of the wire,
 * not its handlers, which leave out, in silence, any that differs from T3's
 * schema: a tool at work, the turn's end or words of the answer.
 */
const connect = Effect.fnUntraced(function* (
  from: Run,
  heard: (said: Notice) => Effect.Effect<unknown> = () => Effect.void,
) {
  const run = yield* resolveSpawnCommand(from.file, ["app-server"], { env: from.env });
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const child = yield* spawner
    .spawn(
      ChildProcess.make(run.command, run.args, {
        env: from.env,
        cwd: from.folder,
        shell: run.shell,
        forceKillAfter: "1 second",
      }),
    )
    .pipe(Effect.mapError(() => new AnswerTrouble("missing", `Nothing runs at ${from.file}.`)));
  const context = yield* Layer.build(
    Client.layerChildProcess(child, {
      logIncoming: true,
      logger: (e) =>
        e.stage === "decoded" && typeof e.payload === "object" && e.payload !== null
          ? Effect.asVoid(heard(e.payload))
          : Effect.void,
    }),
  );
  const client = Context.get(context, Client.CodexAppServerClient);
  // Raw, as each call here whose reply is of no use: T3 reads a reply strictly,
  // so one of another version of Codex would fail for a field nobody needs.
  const greeted = (yield* client.raw.request("initialize", {
    clientInfo: { name: "arroxy", title: "Arroxy", version: "1" },
    capabilities: { experimentalApi: true },
  })) as { readonly userAgent?: string } | null;
  yield* client.notify("initialized", undefined);
  // `arroxy/0.180.0 (Mac OS …)`: our name, Codex's version.
  return { client, version: /^[^/]+\/(\S+)/.exec(greeted?.userAgent ?? "")?.[1] };
});

/** Its start, which takes a moment, given up on when it takes minutes. */
const started = <A, E, R>(step: Effect.Effect<A, E, R>) =>
  Effect.timeoutOrElse(step, {
    duration: "90 seconds",
    orElse: () => Effect.fail(new AnswerTrouble("failed", "Codex didn't start.")),
  });

/** A thread with no tools, by its id, or `outdated` where Codex doesn't say that it has none. */
const startThread = Effect.fnUntraced(function* (
  client: Client.CodexAppServerClient["Service"],
  from: Run,
  q: Pick<Question, "instructions" | "model">,
) {
  // T3's schema of this call lacks the fields Codex counts as experimental, and would drop them.
  const thread = (yield* client.raw.request("thread/start", {
    ephemeral: true,
    isolatedDynamicTools: true,
    dynamicTools: [],
    environments: [],
    baseInstructions: q.instructions,
    developerInstructions: "Answer from the text you are given.",
    approvalPolicy: "never",
    sandbox: "read-only",
    cwd: from.folder,
    ...(q.model === undefined ? {} : { model: q.model }),
  })) as {
    readonly isolatedDynamicTools?: boolean;
    readonly thread?: { readonly id?: string };
  } | null;
  const id = thread?.thread?.id;
  if (thread?.isolatedDynamicTools !== true || id === undefined)
    return yield* Effect.fail(
      new AnswerTrouble("outdated", "This Codex can't turn its tools off."),
    );
  return id;
});

/** Codex's own codes for why a turn failed. */
const codes: Readonly<Record<string, Trouble>> = {
  contextWindowExceeded: "too_long",
  sessionBudgetExceeded: "limit",
  usageLimitExceeded: "limit",
  apiKeySpendLimitExceeded: "limit",
  projectSpendLimitExceeded: "limit",
  organizationSpendLimitExceeded: "limit",
  gatewaySpendLimitExceeded: "limit",
  rateLimitExceeded: "limit",
  modelNotFound: "no_model",
  unauthorized: "signed_out",
};

/** What a turn may hold: the question, the thinking and the answer.  Anything else is a tool at work. */
const harmless = new Set(["userMessage", "agentMessage", "reasoning"]);

export const codexAnswer = (from: Run, q: Question): AsyncIterable<string> =>
  iterate(
    q.signal,
    Stream.callback<string, unknown>((out) =>
      Effect.gen(function* () {
        let until: Date | undefined;
        let writing = false;
        const end = (e: Failure | null | undefined) => {
          // Before it tries again, `message` says only that it does.
          const said =
            e?.additionalDetails || e?.message || "Codex stopped before its answer was whole.";
          const code = e?.codexErrorInfo;
          const read = fromWords(said).trouble;
          const trouble =
            typeof code === "string"
              ? (codes[code] ?? read)
              : code != null &&
                  read === "failed" &&
                  /Connection|Stream/.test(Object.keys(code)[0] ?? "")
                ? "unreachable"
                : read;
          return Queue.fail(
            out,
            new AnswerTrouble(trouble, said, trouble === "limit" ? until : undefined),
          );
        };
        const { client } = yield* connect(from, ({ method, params: p }) => {
          switch (method) {
            case "account/rateLimits/updated": {
              const { primary, secondary } = p?.rateLimits ?? {};
              const ends = [primary, secondary].flatMap((w) =>
                (w?.usedPercent ?? 0) >= 100 && w?.resetsAt != null ? [w.resetsAt] : [],
              );
              until = ends.length === 0 ? undefined : new Date(Math.max(...ends) * 1000);
              return Effect.void;
            }
            case "item/started":
            case "item/completed": {
              const type = p?.item?.type ?? "";
              if (!harmless.has(type))
                return Queue.fail(out, new AnswerTrouble("failed", "Codex tried to use a tool."));
              if (type === "userMessage") return Effect.void;
              // After a connection that broke it may ask again in silence, and
              // the first thing it writes then finds the one before unfinished.
              if (method === "item/started" && writing)
                return Queue.fail(
                  out,
                  new AnswerTrouble("unreachable", "The connection was lost on the way."),
                );
              writing = method === "item/started";
              return Effect.void;
            }
            case "item/agentMessage/delta":
              return Queue.offer(out, p?.delta ?? "");
            case "error": // with `willRetry`, it would ask again, and say again what it has said
              return end(p?.error);
            case "turn/completed":
              return p?.turn?.status === "completed" ? Queue.end(out) : end(p?.turn?.error);
            default:
              return Effect.void;
          }
        }).pipe(started);
        const threadId = yield* startThread(client, from, q).pipe(started);
        yield* client.raw.request("turn/start", {
          threadId,
          input: [{ type: "text", text: oneText(q) }],
          ...(q.effort === undefined ? {} : { effort: q.effort }),
        });
        // A server that ends says so as a failure; else the turn's end closes the queue.
        yield* client.awaitTermination;
      }).pipe(
        Effect.catch((e) => Queue.fail(out, e)),
        Effect.provide(system),
      ),
    ),
  );

export const codexLook = (from: Run, signal?: AbortSignal): Promise<Look> =>
  once(
    Effect.gen(function* () {
      const { client, version } = yield* connect(from);
      const who = (yield* client.raw.request("account/read", {})) as {
        readonly account?: {
          readonly type?: string;
          readonly email?: string | null;
          readonly planType?: string;
        } | null;
        readonly requiresOpenaiAuth?: boolean;
      } | null;
      if (who?.account == null && who?.requiresOpenaiAuth !== false)
        return yield* Effect.fail(new AnswerTrouble("signed_out", "Codex isn't signed in."));
      yield* startThread(client, from, { instructions: "" });
      const { data } = yield* client.request("model/list", {});
      const account = accountOf(who?.account?.email, who?.account?.planType);
      return {
        costs: who?.account?.type !== "chatgpt",
        models: data.map((m) => {
          const takes = new Set(m.supportedReasoningEfforts.map((e) => String(e.reasoningEffort)));
          const all = efforts.every((e) => takes.has(e));
          return { id: m.model, name: m.displayName, ...(all ? { effort: true as const } : {}) };
        }),
        ...(version === undefined ? {} : { version }),
        ...(account === undefined ? {} : { account }),
      };
    }).pipe(seen, Effect.scoped, Effect.provide(system)),
    signal,
  );
