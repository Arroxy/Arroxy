// An answer from the person's own OpenCode, over the Agent Client Protocol
// and T3 Code's session for it (vendor/t3code/packages/provider-acp).
//
// OpenCode takes its settings for one run from its environment, over the
// person's own: every tool denied, so none is offered to the model, and no
// other, paid request: none that would title the chat, and none that would sum
// up a text too long for the model and answer from that.  OpenCode doesn't say
// which tools it runs with, so a version before 2, whose settings differ, is
// asked nothing, and a tool that starts ends the answer.  It has no switch for
// the person's global AGENTS.md, which goes along, nor for their MCP servers,
// which start with their tools denied.  It keeps every session in its history,
// so ours is deleted there once the answer ends.  A file goes along only where a
// client attaches one, whatever the words mention, and a command is read only at
// their very start, which is never a stranger's (`oneText`).

import { Effect, Queue, Stream } from "effect";
import { make } from "@t3tools/provider-acp/server/AcpSessionRuntime";
import { AnswerTrouble, type Look, type Question } from "./answers.ts";
import { fromWords, iterate, once, oneText, seen, system, type Run } from "./run.ts";

const settings = (instructions: string) =>
  JSON.stringify({
    permission: { "*": "deny" },
    compaction: { auto: false },
    agents: {
      title: { disabled: true },
      // Its own rule too: the person's rule for one tool would outlive the one for all.
      arroxy: { mode: "primary", system: instructions, permission: { "*": "deny" } },
    },
    default_agent: "arroxy",
    update: "disable",
    share: "disabled",
  });

/** Why OpenCode is about to ask again, which it says before it waits, for a limit up to its end. */
const retryOf = (meta: unknown): AnswerTrouble | undefined => {
  const retry = (
    meta as {
      readonly "opencode/retry"?: {
        readonly nextRetryAt?: string;
        readonly error?: { readonly type?: string; readonly message?: string };
      } | null;
    } | null
  )?.["opencode/retry"];
  if (retry == null) return undefined;
  const said = retry.error?.message ?? "OpenCode couldn't get an answer.";
  const { trouble } = fromWords(`${retry.error?.type ?? ""} ${said}`);
  const until = new Date(retry.nextRetryAt ?? "");
  return new AnswerTrouble(
    trouble,
    said,
    trouble === "limit" && !Number.isNaN(until.getTime()) ? until : undefined,
  );
};

/** `unread`: called for what OpenCode says that T3's files can't read, and would pass over. */
const connect = Effect.fnUntraced(function* (
  from: Run,
  instructions: string,
  unread: Effect.Effect<unknown> = Effect.void,
) {
  const session = yield* make({
    spawn: {
      command: from.file,
      args: ["acp"],
      cwd: from.folder,
      env: {
        ...from.env,
        OPENCODE_CONFIG_CONTENT: settings(instructions),
        OPENCODE_DISABLE_CLAUDE_CODE: "1", // else the person's CLAUDE.md goes along
      },
    },
    cwd: from.folder,
    clientInfo: { name: "arroxy", title: "Arroxy", version: "1" },
    onUndecodableNotification: () => Effect.asVoid(unread),
    authenticateOnAuthRequired: false, // a sign-in is the person's, in OpenCode itself
  });
  const { agentInfo } = yield* session.initialize();
  const version = agentInfo?.version ?? "";
  if (!(Number.parseInt(version, 10) >= 2))
    return yield* Effect.fail(
      new AnswerTrouble("outdated", "This OpenCode can't be asked without its tools."),
    );
  return { session, version };
});

export const opencodeAnswer = (from: Run, q: Question): AsyncIterable<string> =>
  iterate(
    q.signal,
    Stream.callback<string, unknown>((out) =>
      Effect.gen(function* () {
        const { session } = yield* connect(
          from,
          q.instructions,
          Queue.fail(out, new AnswerTrouble("outdated", "This OpenCode speaks another way.")),
        );
        yield* session.handleRequestPermission(() =>
          Effect.succeed({ outcome: { outcome: "cancelled" as const } }),
        );
        let message: string | null | undefined;
        yield* session.handleSessionUpdate(({ update: u }) => {
          if (u.sessionUpdate === "tool_call" || u.sessionUpdate === "tool_call_update")
            return Queue.fail(out, new AnswerTrouble("failed", "OpenCode tried to use a tool."));
          const again = retryOf("_meta" in u ? u._meta : undefined);
          if (again !== undefined) return Queue.fail(out, again);
          if (u.sessionUpdate === "compaction_update")
            return Queue.fail(out, new AnswerTrouble("too_long", "The text is too long for it."));
          if (
            u.sessionUpdate !== "agent_message_chunk" &&
            u.sessionUpdate !== "agent_thought_chunk"
          )
            return Effect.void;
          // A thought's id begins with its message's.  A message that ended with
          // neither words nor thoughts tells nothing, so one asked again after it goes unseen.
          const id = u.messageId?.split(":")[0];
          message ??= id;
          if (id !== undefined && id !== message)
            return Queue.fail(out, new AnswerTrouble("failed", "OpenCode began its answer again."));
          return u.sessionUpdate === "agent_message_chunk" && u.content.type === "text"
            ? Queue.offer(out, u.content.text)
            : Effect.void;
        });
        const { sessionId } = yield* session.start();
        yield* Effect.addFinalizer(() =>
          session.deleteSession(sessionId).pipe(Effect.timeout("2 seconds"), Effect.ignore),
        );
        if (q.model !== undefined)
          yield* session
            .setModel(q.model)
            .pipe(
              Effect.mapError((e) =>
                e._tag === "AcpRequestError" ? new AnswerTrouble("no_model", e.message) : e,
              ),
            );
        const { stopReason } = yield* session
          .prompt({ prompt: [{ type: "text", text: oneText(q) }] })
          .pipe(
            Effect.mapError((e) =>
              e._tag === "AcpRequestError" &&
              (e.data as { readonly errorName?: string } | null)?.errorName === "provider.quota"
                ? new AnswerTrouble("limit", e.message)
                : e,
            ),
          );
        return yield* stopReason === "end_turn"
          ? Queue.end(out)
          : Queue.fail(
              out,
              fromWords(`OpenCode stopped before its answer was whole: ${stopReason}`),
            );
      }).pipe(
        Effect.catch((e) => Queue.fail(out, e)),
        Effect.provide(system),
      ),
    ),
  );

export const opencodeLook = (from: Run, signal?: AbortSignal): Promise<Look> =>
  once(
    Effect.gen(function* () {
      const { session, version } = yield* connect(from, "");
      yield* session.start();
      const options = yield* session.getConfigOptions;
      const model = options.find((o) => o.category === "model" || o.id === "model");
      const models =
        model?.type === "select"
          ? model.options
              .flatMap((o) => ("options" in o ? o.options : [o]))
              .map((o) => ({ id: o.value, name: o.name }))
          : [];
      if (models.length === 0)
        return yield* Effect.fail(new AnswerTrouble("signed_out", "OpenCode has no model."));
      return { models, version, costs: true }; // by whatever the person set up there
    }).pipe(seen, Effect.scoped, Effect.provide(system)),
    signal,
  );
