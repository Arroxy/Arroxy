// Client journeys, typechecked against the contract.  A client here is the
// eight calls as promises over the codecs: it sends what the strict codec
// types, reads with the lenient one, and sends what the core composed (an
// action's call, a count's ref, a write-back) as JSON, unread.  How
// `client` reaches the core is not this contract's business.

import type { Schema } from "effect";
import type { AddKey, Duration, TaskId } from "../src/base.ts";
import type { methods, MethodName } from "../src/calls.ts";
import type { In, Read } from "../src/codec.ts";
import { edit, forward, writeBack } from "../src/decode.ts";
import type { Action } from "../src/outcomes.ts";
import type { AnyRecord } from "../src/records.ts";
import { AddW } from "../src/writes.ts";

type M = typeof methods;
interface Client {
  call<K extends Exclude<MethodName, "watch">>(
    method: K,
    payload: In<M[K]["payload"]>,
  ): Promise<Read<M[K]["success"]>>;
  watch(payload: In<M["watch"]["payload"]>): AsyncIterable<Read<M["watch"]["success"]>>;
  // What `forward`, `edit` and a count's ref hand over: a method and JSON, sent as they came.
  send(method: string, payload: unknown): Promise<unknown>;
}
declare const client: Client;
type Json = Schema.Json;

// Every verb in every client: send the action's call as the core wrote it,
// or carry out an action only a person can do (no call).  An action whose
// call comes on `get` only is fetched first.
export const run = async (
  a: Read<typeof Action>,
  fills: ReadonlyArray<{ readonly at: ReadonlyArray<string | number>; readonly value: Json }> = [],
) => {
  if (a.call === undefined) return a.code; // sign in, update, …: the client's own flow
  const { method, payload } = forward(a.call, fills);
  return client.send(method, payload);
};

// 1. A user pastes a playlist link under a profile that asks, and answers.
export const pastePlaylist = async (
  url: string,
  pick: (prompt: number, options: ReadonlyArray<Json>) => Json,
) => {
  const input = { _tag: "link", url } as const;
  // What is this link?  No site is asked; a re-paste shows as had or queued.
  const seen = await client.call("plan", { of: { _tag: "links", inputs: [input] } });
  if (seen.planned[0]?.input?.names !== "list") return;
  const added = await client.call("add", { inputs: [input], choices: { "*": "ask" } });
  // `add` answers each task's wait as far as the core knows it, so a
  // question its choices make certain shows before the add is reported done.
  const first = added.tasks[0];
  if (first === undefined) return;
  for await (const ev of client.watch({ of: first.ref })) {
    if (ev._tag !== "record" || ev.record._tag !== "task") continue;
    // A pending question has no answer yet: Arroxy is still looking the link up.
    const s = ev.record.state;
    const q = s._tag === "queued" || s._tag === "active" ? s.question : undefined;
    if (q?.answer === undefined) continue;
    const answer = q.answer;
    // The answer is the core's call: the client fills one slot per prompt
    // with the user's pick and builds no patch, so a choice it doesn't know
    // is answered as well as one it does.
    // A which-entries prompt's entries are records of their own, found by
    // the ref the prompt carries, sent as it came: its first page here.
    const fills: Array<{ at: ReadonlyArray<string | number>; value: Json }> = [];
    for (const slot of answer.slots ?? []) {
      const prompt = slot.prompt === undefined ? undefined : q.prompts[slot.prompt];
      if (prompt === undefined || prompt._tag === "unknown") continue;
      const options =
        prompt._tag === "choice" || prompt._tag === "missing"
          ? (prompt.options ?? []).map((o) => o.value)
          : (
              (await client.send("find", { of: prompt.listed.of })) as {
                readonly records: ReadonlyArray<{
                  readonly ref: { readonly entry: string };
                }>;
              }
            ).records.map((r) => r.ref.entry as Json);
      fills.push({ at: slot.at, value: pick(slot.prompt!, options) });
    }
    return run(answer, fills);
  }
};

// 2. `arroxy task wait <id> --timeout 10m`: answers once the task and every
// task its list added have ended or wait on a person, or when the timeout,
// counted on the core's clock, runs out.
export const taskWait = async (id: In<typeof TaskId>, timeout: In<typeof Duration>) => {
  const w = await client.call("wait", { ref: { _tag: "task", id }, timeout, limit: 20 });
  const failed = w.groups.filter((g) => g.key["state"] === "failed");
  return {
    settled: w.settled,
    counts: w.groups.map((g) => [g.key, g.count] as const),
    needYou: w.onPerson.tasks.map(({ title, state: s }) => [
      title,
      s._tag === "failed"
        ? s.failure.message
        : s._tag === "queued" || s._tag === "active"
          ? s.wait?.message
          : undefined,
    ]),
    exit: !w.settled ? 2 : failed.length > 0 ? 1 : 0,
  };
};

// 3. An agent asked "what's stuck?": only what needs a person, grouped by
// cause; what Arroxy will move on its own is counted apart, never as stuck.
export const whatsStuck = async () => {
  const needYou = await client.call("find", {
    of: { _tag: "task", where: { movedBy: ["person"], state: ["queued", "active", "failed"] } },
    groupBy: ["cause", "failure", "hold"],
  });
  const onTheirOwn = await client.call("find", {
    of: { _tag: "task", where: { movedBy: ["arroxy"], state: ["queued", "active"] } },
    groupBy: ["cause"],
  });
  const groups = (p: typeof needYou) => (p._tag === "groups" ? p.groups : []);
  return { needYou: groups(needYou), onTheirOwn: groups(onTheirOwn) };
};

// Following a count: its ref is opaque, so it goes back as the core wrote it
// and a set is never widened by a field this client doesn't know.
export const listCounted = (g: { readonly of: { readonly [k: string]: Json } }) =>
  client.send("find", { of: g.of });

// 4. Retry an add's failed tasks: a view of them, and its retry action, whose
// reach the core counted and whose call reaches only those, less any changed
// since; a `gone` task gets check_again instead, which is its own action.
export const retryFailed = async (add: In<typeof AddKey>) => {
  const page = await client.call("find", {
    of: { _tag: "task", where: { add: [add], state: ["failed"] } },
    fields: ["state"],
  });
  if (page._tag !== "projected") return;
  const retry = page.actions?.find((a) => a.code === "retry");
  if (retry !== undefined) return run(retry);
};

// 5. An older client changes one choice of a subscription a newer core
// filled: it edits the record it read and writes it back, losing nothing.
export const changeKind = async (rec: Read<typeof AnyRecord>) => {
  if (rec._tag !== "add") return;
  const spec = writeBack(AddW.spec, {
    ...rec.spec,
    choices: { ...rec.spec.choices, kind: "audio" },
  });
  const { method, payload } = edit([
    { ref: rec.ref as unknown as Json, patch: spec, revision: rec.revision },
  ]);
  return client.send(method, payload);
};
