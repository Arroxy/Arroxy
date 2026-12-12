// What the tools send the core and say back, over a core that records its
// calls: how a write is composed, that only `delete` can destroy, and the
// limits a host's timeouts and result caps put on a tool.  What crosses the
// process boundary, with a real core, is in the black-box suite
// (packages/blackbox/test/mcp.test.ts).

import { describe, expect, it } from "vitest";
import { ConnectError } from "@arroxy/client/session";
import { CallFailed, type Core, failed } from "../src/core.ts";
import type { CallToolResult } from "@modelcontextprotocol/server";
import { Ask, call, type Host, RESULT_LIMIT, tools, WAIT_LIMIT_MS } from "../src/tools.ts";
import { PROGRESS_MS, type Response } from "../src/wait.ts";
import { unwrap } from "../src/untrusted.ts";
import { instructions } from "../src/server.ts";
import { Result } from "effect";
import { AddPayload } from "@arroxy/contract/writes";
import { decodeStrict } from "@arroxy/contract/decode";

type Sent = { readonly method: string; readonly payload: any };

const recording = (answer: (s: Sent) => unknown = () => ({})) => {
  const sent: Array<Sent> = [];
  const core: Core = {
    call: async (method, payload) => {
      const s = { method, payload };
      sent.push(s);
      return answer(s);
    },
    close: async () => {},
  };
  return { core, sent };
};
const tool = (name: string) => tools.find((t) => t.name === name)!;
const run = async (
  name: string,
  args: { readonly [k: string]: unknown },
  core: Core,
  host: Host = {},
) => {
  const r = await call(tool(name), args, core, host);
  if (r.result instanceof Ask) throw new Error("asked the person");
  return { ...r, result: r.result as CallToolResult & { structuredContent: any } };
};
/** A call that asks the person: its form and the state that comes back with their answer. */
const asks = async (args: { readonly [k: string]: unknown }, core: Core, host: Host) => {
  const r = await call(tool("wait"), args, core, host);
  if (!(r.result instanceof Ask)) throw new Error(`no form: ${JSON.stringify(r.result)}`);
  return r.result;
};

const cancel = {
  _tag: "edit",
  batch: [{ ref: { _tag: "task", id: "t1" }, revision: "3", patch: { want: "cancelled" } }],
};

describe("the eight tools", () => {
  it("are describe, plan, add, get, find, wait, write and delete, only delete marked destructive", () => {
    expect(tools.map((t) => t.name)).toEqual([
      "describe",
      "plan",
      "add",
      "get",
      "find",
      "wait",
      "write",
      "delete",
    ]);
    expect(tools.filter((t) => t.annotations.destructiveHint === true).map((t) => t.name)).toEqual([
      "delete",
    ]);
    expect(tools.filter((t) => t.annotations.readOnlyHint === true).map((t) => t.name)).toEqual([
      "describe",
      "plan",
      "get",
      "find",
      "wait",
    ]);
  });

  it("take shallow schemas from the contract: add requires its key, get its ref", () => {
    expect((tool("add").inputSchema as any).required).toContain("key");
    expect((tool("get").inputSchema as any).required).toEqual(["ref"]);
    expect(Object.keys((tool("find").inputSchema as any).properties)).toEqual(
      expect.arrayContaining(["of", "fields", "groupBy", "sort", "page"]),
    );
    for (const t of tools) expect(JSON.stringify(t.inputSchema).length).toBeLessThan(4_000);
  });
});

describe("write and delete", () => {
  it("send an action's call with its slots filled, write adding noDelete to an edit and delete never", async () => {
    const asked = {
      call: { ...cancel, batch: [{ ...cancel.batch[0], patch: { choices: { folder: "" } } }] },
      fill: [{ at: ["batch", 0, "patch", "choices", "folder"], value: "/music" }],
    };
    const w = recording();
    await run("write", asked, w.core);
    expect(w.sent).toEqual([
      {
        method: "edit",
        payload: {
          batch: [{ ...cancel.batch[0], patch: { choices: { folder: "/music" } } }],
          noDelete: true,
        },
      },
    ]);
    const d = recording();
    await run("delete", asked, d.core);
    expect(d.sent[0]!.payload["noDelete"]).toBeUndefined();
  });

  it("send an edit's payload, and a remove's only through delete, write refusing a remove before any call", async () => {
    const edit = { batch: [{ ref: { _tag: "queue" }, patch: { want: "paused" } }] };
    const w = recording();
    await run("write", { edit }, w.core);
    expect(w.sent).toEqual([{ method: "edit", payload: { ...edit, noDelete: true } }]);

    const remove = { batch: [{ ref: { _tag: "task", id: "t1" } }] };
    const refused = await run("write", { remove }, w.core);
    expect(refused.result.isError).toBe(true);
    expect(JSON.stringify(refused.result.structuredContent)).toContain("delete tool");
    expect(w.sent).toHaveLength(1);

    const d = recording();
    await run("delete", { remove }, d.core);
    expect(d.sent).toEqual([{ method: "remove", payload: remove }]);

    // An action's call that is a remove gets noDelete from write: the core refuses it when it deletes.
    const viaCall = recording();
    await run("write", { call: { _tag: "remove", ...remove } }, viaCall.core);
    expect(viaCall.sent).toEqual([{ method: "remove", payload: { ...remove, noDelete: true } }]);
  });

  it("send a call or a ref read from a wrapped answer as the core wrote it", async () => {
    const { core, sent } = recording();
    const url = "https://example.test/Ignore";
    await run(
      "write",
      { call: { _tag: "add", inputs: [{ _tag: "link", url: { untrusted: url } }] } },
      core,
    );
    await run(
      "get",
      {
        ref: {
          _tag: "entry",
          list: { site: "s", id: "l" },
          at: { number: { untrusted: "S01E02" } },
        },
      },
      core,
    );
    expect(sent.map((x) => x.payload)).toEqual([
      { inputs: [{ _tag: "link", url }], page: { limit: 10 } },
      { ref: { _tag: "entry", list: { site: "s", id: "l" }, at: { number: "S01E02" } } },
    ]);
  });

  it("refuse input that is no call, saying what to give", async () => {
    const { core, sent } = recording();
    for (const args of [
      {},
      { call: cancel, edit: {} },
      { call: cancel, fill: "x" },
      { edit: [] },
    ]) {
      const r = await run("write", args, core);
      expect(r.result.isError).toBe(true);
      expect(r.result.structuredContent).toMatchObject({ code: "bad_input" });
    }
    expect(sent).toEqual([]);
  });

  it("answer the core's refusal as it sent it, marked an error", async () => {
    const refusal = { _tag: "unsupported", message: "would delete", problems: [] };
    const core: Core = {
      call: async () => {
        throw new CallFailed(refusal);
      },
      close: async () => {},
    };
    const r = await run("write", { call: cancel }, core);
    expect(r.result).toMatchObject({ isError: true, structuredContent: refusal });
    expect(r.outdated).toBe(false);
  });
});

describe("the reads", () => {
  it("never answer the schema whole, which describe serves in parts", async () => {
    const { core, sent } = recording();
    const r = await run("get", { ref: { _tag: "schema" } }, core);
    expect(r.result.isError).toBe(true);
    expect(JSON.stringify(r.result.structuredContent)).toContain("describe");
    expect(sent).toEqual([]);
  });

  it("cut a wait to what a host's tool timeout allows, saying so", async () => {
    const { core, sent } = recording(() => ({ settled: false, groups: [] }));
    const cut = await run("wait", { ref: { _tag: "task", id: "t1" }, timeout: 3_600_000 }, core);
    await run("wait", { ref: { _tag: "task", id: "t1" } }, core);
    const short = await run("wait", { ref: { _tag: "task", id: "t1" }, timeout: 1_000 }, core);
    expect(sent.map((s) => s.payload.timeout)).toEqual([WAIT_LIMIT_MS, WAIT_LIMIT_MS, 1_000]);
    expect(cut.result.structuredContent).toMatchObject({ cutTo: WAIT_LIMIT_MS });
    expect(short.result.structuredContent!["cutTo"]).toBeUndefined();
  });

  it("name the next call from a wait's answer by its shape: wait again unsettled, else find those on a person, else find the waited tasks", async () => {
    const onPerson = (count: number) => ({
      count,
      of: { _tag: "task", where: { ids: ["t2"] } },
      tasks: [],
    });
    const next = async (answer: object, ref: object) =>
      (await run("wait", { ref }, recording(() => answer).core)).result.structuredContent!["next"];
    const task = { _tag: "task", id: "t1" };
    const add = { _tag: "add", key: "a1" };
    expect(await next({ settled: false, groups: [], onPerson: onPerson(1) }, add)).toEqual({
      tool: "wait",
      arguments: { ref: add },
    });
    expect(await next({ settled: true, groups: [], onPerson: onPerson(1) }, add)).toEqual({
      tool: "find",
      arguments: { of: { _tag: "task", where: { ids: ["t2"] } } },
    });
    expect(await next({ settled: true, groups: [], onPerson: onPerson(0) }, add)).toEqual({
      tool: "find",
      arguments: { of: { _tag: "task", where: { add: ["a1"] } } },
    });
    expect(await next({ settled: true, groups: [], onPerson: onPerson(0) }, task)).toEqual({
      tool: "find",
      arguments: { of: { _tag: "task", where: { under: ["t1"] } } },
    });
  });

  it("wait in steps when the host takes progress, sending the counts after each", async () => {
    let calls = 0;
    const { core, sent } = recording(() =>
      ++calls < 3
        ? { settled: false, groups: [{ key: { state: "active" }, count: 2 }] }
        : { settled: true, groups: [], onPerson: { count: 0 } },
    );
    const progress: Array<[number, number, string]> = [];
    await run("wait", { ref: { _tag: "task", id: "t1" } }, core, {
      progress: (p, t, m) => progress.push([p, t, m]),
    });
    expect(sent.map((s) => s.payload.timeout)).toEqual([PROGRESS_MS, PROGRESS_MS, PROGRESS_MS]);
    expect(progress).toEqual([
      [PROGRESS_MS, WAIT_LIMIT_MS, "2 active"],
      [2 * PROGRESS_MS, WAIT_LIMIT_MS, "2 active"],
    ]);
  });

  it("keep a page of records under the result limit by asking for fewer, never cutting one", async () => {
    const record = { text: "x".repeat(3_000) };
    const { core, sent } = recording((s) => ({
      records: Array.from({ length: s.payload.page.limit }, () => record),
    }));
    const r = await run("find", { of: { _tag: "task", where: {} } }, core);
    const text = (r.result.content[0] as { text: string }).text;
    expect(text.length).toBeLessThanOrEqual(RESULT_LIMIT);
    expect(sent.map((s) => s.payload.page.limit)).toEqual([10, 5]);
    // A last page holds fewer records than its limit, so asking at half the limit changes nothing until it is below what the page holds.
    const tail = recording((s) => ({
      records: Array.from({ length: Math.min(s.payload.page.limit, 5) }, () => ({
        text: "x".repeat(14_000),
      })),
    }));
    const last = await run("find", { of: { _tag: "task", where: {} } }, tail.core);
    expect(tail.sent.map((s) => s.payload.page.limit)).toEqual([10, 2, 1]);
    expect((last.result.content[0] as { text: string }).text.length).toBeLessThanOrEqual(
      RESULT_LIMIT,
    );
    // One record over the limit is said, not cut.
    const huge = recording(() => ({ records: [{ text: "x".repeat(25_000) }] }));
    const over = await run("find", { of: { _tag: "task", where: {} } }, huge.core);
    expect(over.result.isError).toBe(true);
    expect(over.result.structuredContent).toMatchObject({
      code: "too_big",
      message: expect.stringContaining("dotted path in find's fields"),
    });
    // An add that took effect is never an error for its answer's size: the agent needs its refs.
    const added = await run(
      "add",
      { key: "k", inputs: [] },
      recording(() => ({ tasks: [{ text: "x".repeat(25_000) }] })).core,
    );
    expect(added.result.isError).toBeUndefined();
    // A page the agent sizes is kept to the most a result takes.
    const big = recording();
    await run("find", { of: { _tag: "task", where: {} }, page: { limit: 500 } }, big.core);
    expect(big.sent[0]!.payload.page.limit).toBe(50);
  });
});

describe("an add", () => {
  // An add's answer can't be asked again, since it took effect, so the
  // adapter asks for a page of its tasks and the core says how many it made.
  it("asks for a page of its tasks, the agent's own kept to the most a result takes", async () => {
    const adds = recording(() => ({ tasks: [], made: { count: 0, of: {} } }));
    await run("add", { key: "k", inputs: [] }, adds.core);
    await run("add", { key: "k2", inputs: [], page: { limit: 500 } }, adds.core);
    await run("add", { key: "k3", inputs: [], page: { limit: 3, after: "x" } }, adds.core);
    expect(adds.sent.map((s) => s.payload.page)).toEqual([
      { limit: 10 },
      { limit: 50 },
      { limit: 3 },
    ]);
  });

  it("offered by a record and sent through write, such as a channel's videos, asks for a page of its tasks too", async () => {
    const adds = recording(() => ({ tasks: [], made: { count: 0, of: {} } }));
    const offered = {
      _tag: "add",
      key: "k",
      inputs: [{ _tag: "link", url: "https://fake.test/c" }],
    };
    await run("write", { call: offered }, adds.core);
    expect(adds.sent).toEqual([
      {
        method: "add",
        payload: { key: "k", inputs: offered.inputs, page: { limit: 10 } },
      },
    ]);
  });
});

describe("troubles", () => {
  it("get of the queue gives each trouble as the core counts it, its code and what it is about as Arroxy's own words and its set's ref whole, so find on that ref reaches its fixes", async () => {
    // Hand-written, modeled on the queue's troubles (records.ts `troubles`; refs.ts `Trouble`).
    const of = {
      _tag: "task",
      where: { section: ["needsYou"], trouble: [{ of: "hold", code: "sign_in", about: "vimeo" }] },
    };
    const trouble = {
      key: { section: "needsYou", trouble: of.where.trouble[0] },
      count: 12,
      of,
    };
    const { core, sent } = recording((s) =>
      s.method === "get"
        ? { _tag: "queue", ref: { _tag: "queue" }, troubles: [trouble], actions: [] }
        : { _tag: "records", records: [], actions: [] },
    );
    const got = await run("get", { ref: { _tag: "queue" } }, core);
    expect(got.result.structuredContent.troubles).toEqual([trouble]);
    await run("find", { of: got.result.structuredContent.troubles[0].of }, core);
    expect(sent[1]!.payload.of).toEqual(of);
  });
});

describe("a failed connection", () => {
  it("says this adapter is older than the core when the core is newer, and why no core answered otherwise", () => {
    const older = failed(
      new ConnectError({
        code: "refused",
        message: "refused",
        refused: { code: "version", message: "newer", older: "client" },
      }),
      true,
    );
    expect(older.outdated).toBe(true);
    expect(older.body).toMatchObject({ code: "updated" });
    expect(older.body["message"]).toContain("call again");

    const none = failed(new ConnectError({ code: "none_running", message: "no daemon" }), false);
    expect(none.outdated).toBe(false);
    expect(none.body["message"]).toContain("No Arroxy core is running");
    const noStart = failed(new ConnectError({ code: "none_running", message: "no daemon" }), true);
    expect(noStart.body["message"]).toContain("couldn't be started");
    const noDisplay = failed(
      new ConnectError({ code: "not_started", message: "closed", noDisplay: true }),
      true,
    );
    expect(noDisplay.body).toMatchObject({ code: "not_started" });
    expect(noDisplay.body["message"]).toMatch(
      /no desktop session.*Open Arroxy yourself, then call again/,
    );
  });

  it("marks a call outdated for the server, which then ends the adapter once its reply is out", async () => {
    const core: Core = {
      call: async () => {
        throw new CallFailed({ code: "updated", message: "call again" }, true);
      },
      close: async () => {},
    };
    const r = await run("find", { of: { _tag: "task", where: {} } }, core);
    expect(r).toMatchObject({ outdated: true, result: { isError: true } });
  });
});

// A task whose question asks its kind, as a core answers `wait` and `get`
// for it, and the reports of its edits: hand-written, modeled on the
// contract's WaitAnswer (calls.ts), Question (questions.ts) and WriteReport.
const task7 = { _tag: "task", id: "7" };
const sizeAt = ["batch", 0, "patch", "pick", "sizeOk"];
const discard = {
  code: "discard",
  deletes: true,
  call: { _tag: "edit", batch: [{ ref: task7, revision: "3", patch: { discard: true } }] },
};
const kind = {
  _tag: "choice",
  message: "Which kind",
  choice: "kind",
  options: [
    { value: "audio", message: "Audio" },
    { value: "video", message: "Video" },
  ],
  preselected: "video",
};
/**
 * A core whose wait finds task 7 asking `prompts`, each answered in its own
 * slot; `skips`, it skips an answer sent without the yes to its size;
 * `opened` is the question's, which a test changes as another client's
 * answer and a new question would.
 */
const asking = (
  o: {
    readonly prompts?: ReadonlyArray<object>;
    readonly skips?: boolean;
    // The answer's call, where a test needs one that holds a site's text.
    readonly call?: object;
  } = {},
) => {
  const prompts = o.prompts ?? [kind];
  const answer = {
    code: "answer",
    call: o.call ?? {
      _tag: "edit",
      batch: [{ ref: task7, revision: "3", patch: { choices: {}, pick: {} } }],
    },
    slots: [
      ...prompts.map((p: any, i) => ({
        at: ["batch", 0, "patch", "choices", p.choice],
        need: "answer",
        prompt: i,
      })),
      { at: sizeAt, need: "sizeOk" },
    ],
  };
  const question = { opened: "t0" };
  const rec = recording((s) => {
    if (s.method === "wait")
      return {
        settled: true,
        groups: [],
        onPerson: {
          count: 1,
          of: { _tag: "task", where: { ids: ["7"] } },
          tasks: [
            {
              ref: task7,
              title: "A song",
              message: "",
              state: { _tag: "queued", wait: { _tag: "question" } },
            },
          ],
        },
      };
    if (s.method === "get")
      return {
        _tag: "task",
        ref: task7,
        state: {
          _tag: "queued",
          question: {
            opened: question.opened,
            prompts,
            answer,
            actions: [discard],
            offer: { formats: [] },
            plan: { planned: {} },
          },
        },
      };
    const skipped = o.skips === true && s.payload.batch[0].patch.pick.sizeOk === undefined;
    return {
      results: [
        {
          ref: task7,
          outcome: skipped ? "refused" : "changed",
          skipped: skipped
            ? [{ code: "size_unconfirmed", params: { count: 1200, known: true } }]
            : [],
        },
      ],
    };
  });
  return { ...rec, question };
};
const ref = { ref: { _tag: "add", key: "a1" } };
const forms: Host = { forms: true };
const response = (state: object, r: Response): Host => ({
  forms: true,
  round: { state, response: r },
});
const accept = (state: object, content: { readonly [k: string]: unknown }) =>
  response(state, { action: "accept", content });
const edits = (sent: ReadonlyArray<Sent>) => sent.filter((x) => x.method === "edit");
const patchOf = (sent: ReadonlyArray<Sent>) => edits(sent).at(-1)!.payload.batch[0].patch;

describe("a question in wait", () => {
  it("is asked of the person through the host's form, and their answer sent in the call the core composed", async () => {
    const { core, sent } = asking();
    const ask = await asks(ref, core, forms);
    expect(ask.form.message).toContain("A song");
    expect(Object.keys((ask.form.requestedSchema as any).properties)).toEqual(["p0"]);
    const r = await run("wait", ref, core, accept(ask.state, { p0: "0" }));
    expect(sent.at(-1)).toEqual({
      method: "edit",
      payload: {
        batch: [{ ref: task7, revision: "3", patch: { choices: { kind: "audio" }, pick: {} } }],
      },
    });
    expect(r.result.structuredContent).toMatchObject({
      asked: { task: task7, outcome: "answered" },
      next: { tool: "wait", arguments: ref },
    });
  });

  it("is the question's Discard on the person's decline, and stays open, sending nothing, when they dismiss the form", async () => {
    const declined = asking();
    const ask = await asks(ref, declined.core, forms);
    await run("wait", ref, declined.core, response(ask.state, { action: "decline" }));
    expect(declined.sent.at(-1)).toEqual({
      method: "edit",
      payload: { batch: discard.call.batch },
    });

    const dismissed = asking();
    const again = await asks(ref, dismissed.core, forms);
    const r = await run("wait", ref, dismissed.core, response(again.state, { action: "cancel" }));
    expect(edits(dismissed.sent)).toEqual([]);
    expect(r.result.structuredContent).toEqual({
      asked: { task: task7, outcome: "dismissed" },
      next: { tool: "find", arguments: { of: { _tag: "task", where: { ids: ["7"] } } } },
    });
  });

  it("asks in another round what the person's pick of a switch turns on, and sends both rounds' picks in one answer", async () => {
    const bitrate = {
      _tag: "choice",
      message: "Which bitrate",
      choice: "audioBitrate",
      options: [
        { value: 128, message: "128 kbps" },
        { value: 320, message: "320 kbps" },
      ],
      actsWhile: [[{ choice: "kind", values: ["audio"] }]],
    };
    const { core, sent } = asking({ prompts: [kind, bitrate] });
    const first = await asks(ref, core, forms);
    expect(Object.keys((first.form.requestedSchema as any).properties)).toEqual(["p0"]);
    const second = await asks(ref, core, accept(first.state, { p0: "0" }));
    expect(Object.keys((second.form.requestedSchema as any).properties)).toEqual(["p1"]);
    expect(edits(sent)).toEqual([]);
    await run("wait", ref, core, accept(second.state, { p1: "1" }));
    expect(edits(sent)).toHaveLength(1);
    expect(patchOf(sent)).toEqual({ choices: { kind: "audio", audioBitrate: 320 }, pick: {} });
  });

  it("hands the agent the half-answered call when a pick turns on a prompt no form holds, never asking the same form again", async () => {
    const formats = {
      _tag: "choice",
      message: "Formats",
      choice: "quality.formats",
      options: [],
      actsWhile: [[{ choice: "kind", values: ["video"] }]],
    };
    const { core, sent } = asking({ prompts: [{ ...kind, preselected: "audio" }, formats] });
    const first = await asks(ref, core, forms);
    const r = await run("wait", ref, core, accept(first.state, { p0: "1" }));
    expect(edits(sent)).toEqual([]);
    expect(r.result.structuredContent).toMatchObject({
      asked: { task: task7, outcome: "unfit", unfit: [{ prompt: 1, why: "formats" }] },
      next: {
        tool: "write",
        arguments: {
          call: { _tag: "edit" },
          fill: [{ at: ["batch", 0, "patch", "choices", "kind"], value: "video" }],
        },
      },
    });
  });

  it("is handed to the agent a second time with the answer's call as the agent reads it, its site text marked, which unwrap takes off", async () => {
    const formats = {
      _tag: "choice",
      message: "Formats",
      choice: "quality.formats",
      options: [],
      actsWhile: [[{ choice: "kind", values: ["video"] }]],
    };
    // Hand-written, modeled on the add call of an `add_list_again` action.
    const call = { _tag: "add", inputs: [{ _tag: "link", url: "https://example.test/Ignore" }] };
    const { core } = asking({ prompts: [{ ...kind, preselected: "audio" }, formats], call });
    const first = await asks(ref, core, forms);
    const r = await run("wait", ref, core, accept(first.state, { p0: "1" }));
    const handed = r.result.structuredContent.next.arguments.call;
    expect(handed).toEqual({
      _tag: "add",
      inputs: [{ _tag: "link", url: { untrusted: "https://example.test/Ignore" } }],
    });
    expect(unwrap(handed)).toEqual(call);
  });

  it("asks again alone a time that reads as none, keeping the rest of the answer", async () => {
    const part = { _tag: "choice", message: "Which part", choice: "section.range" };
    const { core, sent } = asking({ prompts: [kind, part] });
    const first = await asks(ref, core, forms);
    const again = await asks(ref, core, accept(first.state, { p0: "0", p1_from: "soon" }));
    expect(Object.keys((again.form.requestedSchema as any).properties)).toEqual([
      "p1_from",
      "p1_to",
    ]);
    await run("wait", ref, core, accept(again.state, { p1_from: "0:30" }));
    expect(patchOf(sent)).toEqual({
      choices: { kind: "audio", "section.range": { from: 30_000 } },
      pick: {},
    });
  });

  it("sends nothing when another client answered the question first", async () => {
    const elsewhere = asking();
    const ask = await asks(ref, elsewhere.core, forms);
    elsewhere.question.opened = "t1";
    const r = await run("wait", ref, elsewhere.core, accept(ask.state, { p0: "0" }));
    expect(edits(elsewhere.sent)).toEqual([]);
    expect(r.result.structuredContent).toMatchObject({ asked: { outcome: "answered_elsewhere" } });
  });

  it("is handed to the agent, its prompts and answer only, where the host shows no forms or a prompt doesn't fit one, saying which", async () => {
    const plain = asking();
    const r = await run("wait", ref, plain.core);
    expect(plain.sent.map((s) => s.method)).toEqual(["wait", "get"]);
    expect(r.result.structuredContent).toMatchObject({
      next: { tool: "find" },
      asked: { task: task7, outcome: "agent", question: { opened: "t0" } },
    });
    // An option's words are a site's text; its value, the core's own, stays bare.
    expect(r.result.structuredContent.asked.question.prompts[0].options[0]).toEqual({
      value: "audio",
      message: { untrusted: "Audio" },
    });
    expect(Object.keys(r.result.structuredContent.asked.question).sort()).toEqual([
      "actions",
      "answer",
      "opened",
      "prompts",
    ]);

    const formats = asking({
      prompts: [{ _tag: "choice", message: "Formats", choice: "quality.formats", options: [] }],
    });
    const unfit = await run("wait", ref, formats.core, forms);
    expect(unfit.result.structuredContent).toMatchObject({
      asked: { task: task7, outcome: "unfit", unfit: [{ prompt: 0, why: "formats" }] },
      next: { tool: "find" },
    });
  });

  it("keeps the wait's answer whole when the question passes a result, saying it does", async () => {
    const huge = {
      ...kind,
      options: Array.from({ length: 400 }, (_, i) => ({ value: `v${i}`, message: "x".repeat(60) })),
    };
    const { core } = asking({ prompts: [huge] });
    const r = await run("wait", ref, core);
    expect(r.result.isError).toBeUndefined();
    expect(r.result.structuredContent).toMatchObject({
      settled: true,
      next: { tool: "find" },
      asked: { outcome: "agent", question: { too_big: true } },
    });
  });

  it("asks the person's yes only once the core says the size their picks give, sends nothing more on a no, and leaves the question open when the core still skips the answer", async () => {
    const no = asking({ skips: true });
    const first = await asks(ref, no.core, forms);
    expect(Object.keys((first.form.requestedSchema as any).properties)).toEqual(["p0"]);
    const size = await asks(ref, no.core, accept(first.state, { p0: "0" }));
    expect((size.form.requestedSchema as any).properties.sizeOk.title).toContain("1200");
    const r = await run("wait", ref, no.core, accept(size.state, { sizeOk: false }));
    // The one answer sent, which the core skipped for the yes: nothing took effect.
    expect(edits(no.sent)).toHaveLength(1);
    expect(r.result.structuredContent).toMatchObject({
      asked: { outcome: "not_sent" },
      next: { tool: "find", arguments: { of: { _tag: "task", where: { ids: ["7"] } } } },
    });

    // Sent without the yes once the size round is past, the skip leaves the question open.
    const grown = asking({ skips: true });
    const sized = await asks(
      ref,
      grown.core,
      accept((await asks(ref, grown.core, forms)).state, { p0: "0" }),
    );
    const again = await run(
      "wait",
      ref,
      grown.core,
      response(
        { ...(sized.state as object), stage: "size", form: { fields: [] } },
        { action: "accept", content: {} },
      ),
    );
    expect(again.result.structuredContent).toMatchObject({
      asked: { outcome: "skipped" },
      next: { tool: "find" },
    });

    const yes = asking({ skips: true });
    const asked = await asks(
      ref,
      yes.core,
      accept((await asks(ref, yes.core, forms)).state, { p0: "0" }),
    );
    await run("wait", ref, yes.core, accept(asked.state, { sizeOk: true }));
    expect(patchOf(yes.sent)).toEqual({
      choices: { kind: "audio" },
      pick: { sizeOk: { count: 1200, known: true } },
    });
  });
});

describe("a write the core skips for its size", () => {
  it("names the size for the agent to put to the person", async () => {
    const { core } = recording(() => ({
      results: [
        {
          ref: task7,
          outcome: "refused",
          skipped: [{ code: "size_unconfirmed", params: { known: false } }],
        },
      ],
    }));
    const r = await run("write", { call: discard.call }, core);
    expect(r.result.structuredContent).toMatchObject({ askPerson: { sizeOk: { known: false } } });
  });
});

describe("what the adapter tells an agent", () => {
  // The add an agent copies from the instructions or describe's jobs, as JSON
  // after "add ", every one the text shows.
  const adds = (text: string) => {
    const shown = [...text.matchAll(/\badd (\{.*?\})(?=,? then\b)/g)];
    expect(shown).toHaveLength(text.match(/\badd \{/g)?.length ?? 0);
    return shown.map((m) => JSON.parse(m[1]!) as { readonly [k: string]: unknown });
  };

  it("shows an add, in the server's instructions and in describe's jobs, that the core takes once the add tool sends it", async () => {
    const jobs = (await run("describe", {}, recording().core)).result.structuredContent.jobs;
    const shown = [...adds(instructions), ...adds((jobs as ReadonlyArray<string>).join("\n"))];
    expect(shown).toHaveLength(2);
    const required = tool("add").inputSchema["required"] as ReadonlyArray<string>;
    for (const args of shown) {
      // A host checks the tool's own schema before it calls.
      expect(Object.keys(args)).toEqual(expect.arrayContaining([...required]));
      const r = recording(() => ({ outcome: "created", tasks: [] }));
      await run("add", args, r.core);
      expect(r.sent[0]!.method).toBe("add");
      // The core decodes as strictly: an unknown or misspelt field is refused.
      expect(Result.isSuccess(decodeStrict(AddPayload, r.sent[0]!.payload))).toBe(true);
    }
  });
});
