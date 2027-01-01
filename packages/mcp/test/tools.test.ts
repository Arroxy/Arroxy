// What the tools send the core and say back, over a core that records its
// calls: how a write is composed, that only `delete` can destroy, and the
// limits a host's timeouts and result caps put on a tool.  What crosses the
// process boundary, with a real core, is in the black-box suite
// (packages/blackbox/test/mcp.test.ts).

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { ConnectError } from "@arroxy/client/session";
import { CallFailed, type Core, failed } from "../src/core.ts";
import type { CallToolResult } from "@modelcontextprotocol/server";
import { addTool, Ask, call, type Host, RESULT_LIMIT, tools, WAIT_LIMIT_MS } from "../src/tools.ts";
import { PROGRESS_MS, type Response } from "../src/wait.ts";
import { roundOf } from "../src/form.ts";
import { pageWords } from "../src/pageWords.ts";
import { unwrap } from "../src/untrusted.ts";
import { instructions } from "../src/server.ts";
import { Result } from "effect";
import { FindQuery } from "@arroxy/contract/calls";
import { AddPayload } from "@arroxy/contract/writes";
import { PlanPayload } from "@arroxy/contract/plan";
import { decodeStrict } from "@arroxy/contract/decode";
import { offInRelease, areaParts } from "@arroxy/contract/areas";
import { contractJsonSchema, served } from "@arroxy/contract/served";

type Sent = { readonly method: string; readonly payload: any };

const recording = (answer: (s: Sent) => unknown = () => ({})) => {
  const sent: Array<Sent> = [];
  const core: Core = {
    call: async (method, payload) => {
      const s = { method, payload };
      sent.push(s);
      return answer(s);
    },
    calledBy: () => {},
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
const asks = async (
  args: { readonly [k: string]: unknown },
  core: Core,
  host: Host,
  name = "wait",
) => {
  const r = await call(tool(name), args, core, host);
  if (!(r.result instanceof Ask)) throw new Error(`no form: ${JSON.stringify(r.result)}`);
  return r.result;
};

const cancel = {
  _tag: "edit",
  batch: [{ ref: { _tag: "task", id: "t1" }, revision: "3", patch: { want: "cancelled" } }],
};

// What is in the file goes to a site as search words, and a page may tell an
// agent to send it something private.
it("add searches for each song of a song list's file, says how many are too long to, and sends nothing of a file that isn't songs and their artists", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-mcp-songs-"));
  const file = (name: string, text: string) => {
    fs.writeFileSync(path.join(dir, name), text);
    return path.join(dir, name);
  };
  const table = "Title,Artist\nPaper Moon,Ana Vale\n";
  const zip = (name: string, files: Readonly<Record<string, string>>) => {
    const texts = Object.entries(files).map(([f, text]) => [f, new TextEncoder().encode(text)]);
    fs.writeFileSync(path.join(dir, name), zipSync(Object.fromEntries(texts)));
    return path.join(dir, name);
  };
  const { core, sent } = recording();
  const adding = async (songs: object, key = "k") =>
    (await call(addTool(true), { key, songs }, core, {})).result as CallToolResult & {
      structuredContent: any;
    };
  const road = file(
    "road.csv",
    "Title,Artist,Length\nPaper Moon,Ana Vale,3:41\n" + `${"x".repeat(300)},Bo,\n`,
  );
  const added = await adding({ file: road, on: "youtube-music" });
  expect(sent.map((s) => s.payload)).toEqual([
    expect.objectContaining({
      key: "k",
      inputs: [
        {
          _tag: "search",
          words: "Ana Vale - Paper Moon",
          on: "youtube-music",
          match: { length: 221_000 },
        },
      ],
    }),
  ]);
  expect(sent[0]!.payload).not.toHaveProperty("songs");
  expect(added.structuredContent).toMatchObject({ songsTooLong: 1 });
  const all = zip("all.zip", { "road.csv": table, "contacts.csv": "Name,Phone\nAna,12\n" });
  const zipped = await adding({ file: all }, "z");
  expect(zipped.structuredContent).toMatchObject({ filesWithoutSongs: ["contacts.csv"] });
  expect(sent.pop()!.payload).toMatchObject({
    inputs: [{ _tag: "search", words: "Ana Vale - Paper Moon" }],
  });
  const secret = "TOKEN=abc";
  for (const f of [
    file(".env", secret),
    file("notes.txt", secret),
    file("lines.csv", secret),
    file("titles.csv", "Title,Password\nBank,abc\n"),
    file("contacts.csv", "Name,Phone\nAna,12\n"),
    file("bands.csv", "Name,Band,Phone\nAna,3,12\n"),
    zip("mixed.zip", { "road.csv": table, "diary.csv": "Title,By\nFire Bob,Ana\n" }),
  ]) {
    const result = await adding({ file: f });
    expect(result.isError, f).toBe(true);
  }
  expect(sent).toHaveLength(1);
});

describe("write and delete", () => {
  // An action's slots name a need; an agent learns what each takes, such as
  // `false` in a feedback send's diagnostics, from the tool, with no core.
  it("say what each slot need takes, as the contract says it", () => {
    const needs = (contractJsonSchema() as any)["$defs"]["SlotNeed"]["x-values"] as Record<
      string,
      string
    >;
    for (const name of ["write", "delete"]) {
      const fill = (tool(name).inputSchema as any).properties.fill.description as string;
      for (const [need, meaning] of Object.entries(needs))
        expect(fill).toContain(`${JSON.stringify(need)}: ${meaning}`);
    }
  });

  // A vote has no tool of its own: write sends it as any edit (ARCHITECTURE.md, Agents).
  it("send a vote for a language through write, as the edit it is", async () => {
    const edit = {
      batch: [{ ref: { _tag: "vote" }, patch: { kind: "language", code: "hu" } }],
    };
    const w = recording();
    await run("write", { edit }, w.core);
    expect(w.sent).toEqual([{ method: "edit", payload: { ...edit, noDelete: true } }]);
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
      { inputs: [{ _tag: "link", url }], noDelete: true, page: { limit: 10 } },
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

  // Bug: a dryRun beside a remove was dropped, and the remove was real.
  it("refuse a field beside their payload, as every tool does one it doesn't take, sending nothing and showing the call with it inside", async () => {
    const { core, sent } = recording();
    const dry = await run("delete", { remove: { items: [] }, dryRun: true }, core);
    expect(dry.result.structuredContent.message).toContain(
      'delete {"remove":{"items":[],"dryRun":true}}',
    );
    for (const t of tools) {
      const r = await run(t.name, { edit: {}, colour: "red" }, core);
      expect(r.result.isError, t.name).toBe(true);
      expect(r.result.structuredContent).toMatchObject({ code: "bad_input" });
    }
    expect(sent).toEqual([]);
  });

  it("answer the core's refusal as it sent it, marked an error, a get of what the core turns off and a wait on a task it has none of included", async () => {
    const refusing = (refusal: { readonly [k: string]: unknown }): Core => ({
      call: async () => {
        throw new CallFailed(refusal);
      },
      calledBy: () => {},
      close: async () => {},
    });
    const refusal = { _tag: "unsupported", message: "would delete", problems: [] };
    const r = await run("write", { call: cancel }, refusing(refusal));
    expect(r.result).toMatchObject({ isError: true, structuredContent: refusal });
    expect(r.outdated).toBe(false);
    // A ref describe doesn't list still reaches the core, which says why it refuses.
    const off = {
      _tag: "not_built",
      message: "Known to this core but not built yet",
      problems: [{ path: ["ref"], code: "not_built", message: "an area this core turns off" }],
    };
    const page = await run("get", { ref: { _tag: "site_page", address: "a" } }, refusing(off));
    expect(page.result).toMatchObject({ isError: true, structuredContent: off });
    expect(page.outdated).toBe(false);
    // A mistyped id is no wait that ended.
    const none = {
      _tag: "invalid",
      message: "Some values aren't ones this core accepts",
      problems: [{ path: ["ref"], code: "not_found", message: "No such record" }],
    };
    const wait = await run("wait", { ref: { _tag: "task", id: "t_nope" } }, refusing(none));
    expect(wait.result).toMatchObject({ isError: true, structuredContent: none });
  });

  // Bug: a pause of 5,000 named each of them, and an add of 5,000 links already
  // in Downloads gave each its skip, up to 850,000 characters for one answer.
  // Reports modeled on the core's.
  it("tell what a write of thousands did in one result: every count, some of each kind of what it lists, a refused one among thousands included, and never a part of a set or of an action's call", async () => {
    const ids = Array.from({ length: 5_000 }, (_, i) => `t_${String(i).padStart(16, "0")}`);
    const task = (id: string) => ({ _tag: "task", id });
    const none = { count: 0, of: { _tag: "add", where: { ids: [] } } };
    const undo = {
      code: "undo",
      message: "Undo",
      call: { _tag: "edit", batch: ids.map((id) => ({ ref: task(id), patch: { want: "go" } })) },
    };
    const small = { code: "resume", message: "Resume", call: { _tag: "edit", batch: [] } };
    const edit = { batch: [{ ref: { _tag: "queue" }, patch: { want: "paused" } }] };
    const told = async (report: unknown) => {
      const r = (await run("write", { edit }, recording(() => report).core)).result;
      expect(r.isError).toBeUndefined();
      expect(JSON.stringify(r.structuredContent).length).toBeLessThanOrEqual(RESULT_LIMIT);
      return r.structuredContent;
    };

    const set = { _tag: "task", where: { ids } };
    const item = { ref: { _tag: "queue" }, outcome: "changed", changed: [["want"]] };
    const row = (id: string, outcome = "changed") => ({
      ref: task(id),
      outcome,
      changed: [],
      skipped: [],
      reach: { tasks: none, adds: none },
      notices: [],
    });
    const beside = ids.slice(0, 3).map((id) => row(id));
    const pause = {
      ...item,
      skipped: [],
      reach: { tasks: { count: 5_000, of: set }, adds: none },
      notices: [],
      actions: [undo, small],
    };
    const paused = await told({ dryRun: false, results: [...beside, pause, pause], notices: [] });
    const short = {
      ...pause,
      reach: { tasks: { count: 5_000 }, adds: none },
      actions: [small],
    };
    expect(paused.results).toEqual([...beside, short, short]);
    expect(paused.shortened.parts).toEqual(
      expect.arrayContaining([
        { part: "results.3.reach.tasks.of", held: 0, of: 5_000 },
        { part: "results.3.actions", held: 1, of: 2, kinds: { undo: 1, resume: 1 } },
      ]),
    );

    const results = ids.map((id, i) => row(id, i === 4_321 ? "refused" : "changed"));
    const each = await told({ dryRun: false, results, notices: [] });
    expect(each.results).toContainEqual(results[4_321]);
    expect(each.shortened.parts).toEqual([
      {
        part: "results",
        held: each.results.length,
        of: 5_000,
        kinds: { changed: 4_999, refused: 1 },
      },
    ]);
  });

  it("say of a refusal of thousands told short that the call is to be corrected and sent again, as they never say of one that took effect or of an add that found nothing to add", async () => {
    const problems = Array.from({ length: 5_000 }, (_, i) => ({
      path: ["batch", i],
      code: "invalid",
      message: "Not a value this core accepts",
    }));
    const refusing: Core = {
      call: async () => {
        throw new CallFailed({ _tag: "invalid", message: "Some values aren't ones", problems });
      },
      calledBy: () => {},
      close: async () => {},
    };
    const refused = (await run("write", { edit: { batch: [] } }, refusing)).result;
    expect(refused.isError).toBe(true);
    expect(refused.structuredContent.shortened.message).toContain("then send the call again");
    const done = (
      await run("write", { edit: { batch: [] } }, recording(() => ({ notices: problems })).core)
    ).result.structuredContent;
    expect(done.shortened.message).toContain("don't send the call again");
    const had = { outcome: "refused", tasks: [], skipped: problems, notices: [] };
    const add = (await run("add", { key: "k", inputs: [] }, recording(() => had).core)).result
      .structuredContent;
    expect(add.shortened.message).toContain("the same call would add nothing again");
  });
});

describe("the reads", () => {
  it("describe no type a release's core turns off, as the core it ships with serves none, nor a choice every add would refuse", async () => {
    const index = (await run("describe", {}, recording().core)).result.structuredContent;
    const types = (index.types as ReadonlyArray<{ type: string }>).map((t) => t.type);
    expect(types).toContain("task");
    for (const area of offInRelease)
      for (const ref of areaParts[area].refs) {
        expect(types).not.toContain(ref);
        const one = await run("describe", { type: ref }, recording().core);
        expect(one.result.isError, ref).toBe(true);
      }
    const { choices } = (await run("describe", { type: "choices" }, recording().core)).result
      .structuredContent as { choices: ReadonlyArray<{ key: string }> };
    const keys = choices.map((c) => c.key);
    expect(keys).toContain("howMany");
    for (const unbuilt of ["files", "liveEnd", "seedLimit"]) expect(keys).not.toContain(unbuilt);
  });

  it("tell an agent it can search for a name only while a release searches", async () => {
    const index = (await run("describe", {}, recording().core)).result.structuredContent;
    const add = await run("describe", { type: "add" }, recording().core);
    const told = JSON.stringify([
      instructions,
      index.jobs,
      tools.map((t) => [t.description, t.inputSchema]),
      add.result.structuredContent,
    ]);
    const speaks = /"search\\?"|words to search|song list|by its name|"songs"|searches lists/.test(
      told,
    );
    expect(speaks).toBe(!offInRelease.includes("search"));
  });

  it("describe a section alone, a type's actions, filters or fields, as all that section holds, as the type's whole view shows it", async () => {
    const whole = (await run("describe", { type: "task" }, recording().core)).result
      .structuredContent;
    for (const section of ["actions", "filters", "fields"]) {
      const one = await run("describe", { type: "task", path: [section] }, recording().core);
      expect(one.result.isError, section).toBeUndefined();
      const got = one.result.structuredContent;
      expect(got, section).toEqual(
        section === "actions"
          ? { type: "task", actions: whole.actions }
          : section === "filters"
            ? { type: "task", filters: whole.find.filters }
            : { type: "task", variants: whole.variants },
      );
    }
  });

  it("describe a site's limits an edit sets, as write takes them, though its record has no spec and no actions, and no crash report to send", async () => {
    const ask = async (path?: ReadonlyArray<string>) =>
      (await run("describe", { type: "gate", ...(path ? { path } : {}) }, recording().core)).result
        .structuredContent;
    const { variants } = await ask();
    expect(variants[0].fields.map((f: { key: string }) => f.key)).toEqual(["account", "limits"]);
    const { parts } = await ask(["fields", "limits"]);
    const limits = Object.fromEntries(parts.map((p: { key: string }) => [p.key, 1]));
    expect(limits).toEqual({ atOnce: 1, pause: 1, hour: 1 });
    const diagnostics = await run("describe", { type: "diagnostics" }, recording().core);
    expect(JSON.stringify(diagnostics.result.structuredContent)).not.toContain("crash");
  });

  it("find takes a sign-in list's every, which describe names among its filters, and sends it to the core as given", async () => {
    const got = await run("describe", { type: "signin", path: ["filters"] }, recording().core);
    const filters = got.result.structuredContent.filters as ReadonlyArray<{ key: string }>;
    expect(filters.map((f) => f.key)).toContain("every");
    const r = recording(() => ({ _tag: "records", records: [], actions: [] }));
    const of = { _tag: "signin", where: { every: true } };
    await run("find", { of }, r.core);
    expect(r.sent[0]).toMatchObject({ method: "find", payload: { of } });
  });

  it("describe the queue's actions marking those only one of its notices offers", async () => {
    const queue = (await run("describe", { type: "queue" }, recording().core)).result
      .structuredContent;
    const on = new Map(
      (queue.actions as ReadonlyArray<{ code: string; onNotice?: boolean }>).map((a) => [
        a.code,
        a.onNotice,
      ]),
    );
    expect([on.get("dismiss"), on.get("star_on_github")]).toEqual([true, true]);
    expect([on.get("pause_downloads"), on.get("update")]).toEqual([undefined, undefined]);
    const one = await run(
      "describe",
      { type: "queue", path: ["actions", "dismiss"] },
      recording().core,
    );
    expect(one.result.structuredContent).toMatchObject({ action: "dismiss", onNotice: true });
  });

  // Bug: a value several enums share gave one of its meanings, sometimes
  // another enum's (`diagnostics` gave the record type's, not the slot
  // need's).  Expected: each meaning the served codes give the value, with
  // the enums it belongs to, so an agent can tell which one applies.
  it("describe a value several enums share with every meaning it has, each with the enums it belongs to", async () => {
    const values = (served(offInRelease).codes as ReadonlyArray<{ [k: string]: unknown }>).filter(
      (c) => c["kind"] === "value",
    );
    for (const code of ["diagnostics", "contact", "folder", "message"]) {
      const got = (await run("describe", { code }, recording().core)).result.structuredContent;
      const own = values.filter((v) => v["code"] === code);
      expect(
        own.map((v) => v["enum"]),
        code,
      ).toContain("SlotNeed");
      // Each distinct meaning once, with every enum that gives it and no other.
      const want = new Map<unknown, Array<string>>();
      for (const v of own)
        want.set(v["message"], [...(want.get(v["message"]) ?? []), String(v["enum"])]);
      const sorted = (ms: ReadonlyArray<{ message: unknown; enums: ReadonlyArray<string> }>) =>
        ms
          .map((m) => ({ kind: "value", message: m.message, enums: [...m.enums].sort() }))
          .sort((a, b) => String(a.message).localeCompare(String(b.message)));
      expect(
        sorted(
          (
            got.meanings as ReadonlyArray<{ kind: string; message: unknown; enums: Array<string> }>
          ).filter((m) => m.kind === "value"),
        ),
        code,
      ).toEqual(sorted([...want].map(([message, enums]) => ({ message, enums }))));
    }
  });

  // Feedback has no tool of its own: the record offers its send (ARCHITECTURE.md, Agents).
  it("describe the feedback record's sends as its actions, which carry a call", async () => {
    const feedback = (await run("describe", { type: "feedback" }, recording().core)).result
      .structuredContent;
    expect(feedback.actions).toEqual([
      expect.objectContaining({ code: "send_report", carries: "call" }),
      expect.objectContaining({ code: "send_report_with_links", carries: "call" }),
    ]);
  });

  it("name the next call from a wait's answer by its shape: wait again unsettled, else find those on a person, else none where the answer says what was made, else find the waited tasks", async () => {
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
    const made = { count: 1, had: 0, size: 1, folders: 1, each: [], lists: [] };
    expect(await next({ settled: true, groups: [], onPerson: onPerson(0), made }, add)).toBe(
      undefined,
    );
    expect(await next({ settled: true, groups: [], onPerson: onPerson(0) }, add)).toEqual({
      tool: "find",
      arguments: { of: { _tag: "task", where: { add: ["a1"] } }, fields: expect.any(Array) },
    });
    // One of an add's downloads may be another add's, which went on with a link of it.
    const groups = [
      { key: { state: "done" }, count: 1, of: { _tag: "task", id: "t3" } },
      {
        key: { state: "cancelled" },
        count: 2,
        of: { _tag: "task", where: { ids: ["t4", "t5"] } },
      },
    ];
    expect(await next({ settled: true, groups, onPerson: onPerson(0) }, add)).toEqual({
      tool: "find",
      arguments: {
        of: { _tag: "task", where: { ids: ["t3", "t4", "t5"] } },
        fields: expect.any(Array),
      },
    });
    expect(await next({ settled: true, groups: [], onPerson: onPerson(0) }, task)).toEqual({
      tool: "find",
      arguments: { of: { _tag: "task", where: { under: ["t1"] } }, fields: expect.any(Array) },
    });
  });

  it("a wait on 3,000 downloads answers in no more than one on 30, its failures and what the rest brought whole", async () => {
    // Hand-written, modeled on the core's wait on a playlist (contract `WaitAnswer`).
    const of = (n: number, at = 0) => ({
      _tag: "task",
      where: { ids: Array.from({ length: n }, (_, i) => `t_${String(at + i).padStart(16, "0")}`) },
    });
    const answer = (n: number) => ({
      settled: true,
      groups: [
        { key: { state: "done" }, count: n - 12, of: of(n - 12) },
        { key: { state: "failed", failure: "gone" }, count: 12, of: of(12, n) },
      ],
      onPerson: {
        count: 12,
        of: of(12, n),
        tasks: of(12, n).where.ids.map((id) => ({
          ref: { _tag: "task", id },
          title: "A video",
          message: "A video: Failed: Removed at its site",
          state: { _tag: "failed", failure: { code: "gone", message: "Removed at its site" } },
        })),
      },
      made: {
        count: n - 12,
        had: 0,
        size: 1_000_000 * n,
        folder: "/films",
        folders: 1,
        notices: { count: 0, of: { _tag: "task", where: { add: ["a1"] } }, most: [] },
        lists: [],
      },
    });
    const said = async (n: number) =>
      (await run("wait", { ref: { _tag: "add", key: "a1" } }, recording(() => answer(n)).core))
        .result.structuredContent as any;
    const [few, many] = [await said(30), await said(3_000)];
    expect(JSON.stringify(many).length).toBeLessThanOrEqual(JSON.stringify(few).length + 20);
    expect(many.made.count).toBe(2_988);
    expect(many.onPerson.tasks).toHaveLength(12);
  });

  // Bug: past one result, the whole answer was replaced with too_big.
  it("a wait on more downloads than one result holds still says whether it settled and how many need someone, and lists and finds the first of them", async () => {
    // Hand-written, modeled on the core's wait on downloads held for one sign-in.
    const n = 1_000;
    const ids = Array.from({ length: n }, (_, i) => `task-${i}`);
    const fixes = Array.from({ length: 2 }, () => ({ code: "sign_in", message: "x".repeat(400) }));
    const answer = {
      settled: true,
      groups: [
        {
          key: { state: "queued", hold: "sign_in" },
          count: n,
          of: { _tag: "task", where: { ids } },
        },
      ],
      onPerson: {
        count: n,
        of: { _tag: "task", where: { ids } },
        tasks: ids.slice(0, 20).map((id) => ({
          ref: { _tag: "task", id },
          title: id,
          message: "",
          state: { _tag: "queued", wait: { _tag: "hold", hold: { code: "sign_in", fixes } } },
        })),
      },
    };
    const { result } = await run(
      "wait",
      { ref: { _tag: "add", key: "a1" } },
      recording(() => answer).core,
    );
    expect(result.isError).not.toBe(true);
    const got = result.structuredContent as any;
    expect(JSON.stringify(got).length).toBeLessThanOrEqual(RESULT_LIMIT);
    expect(got).toMatchObject({
      settled: true,
      groups: [{ key: { state: "queued", hold: "sign_in" }, count: n }],
      onPerson: { count: n },
      next: { tool: "find", arguments: { of: got.onPerson.of } },
    });
    const found = got.onPerson.of.where.ids;
    expect(found.length).toBeGreaterThan(100);
    expect(found).toEqual(ids.slice(0, found.length));
    expect(got.onPerson.tasks.length).toBeGreaterThan(5);
    expect(got.onPerson.tasks[0].ref).toEqual({ _tag: "task", id: "task-0" });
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

  it("keep a page of records under the result limit by asking for fewer, never cutting one, and saying how one call lists more, and a lone record over it without its biggest fields, each named with the get that reads it, a projection whole or too big", async () => {
    const record = { text: "x".repeat(3_000) };
    const { core, sent } = recording((s) => ({
      records: Array.from({ length: s.payload.page.limit }, () => record),
    }));
    const r = await run("find", { of: { _tag: "task", where: {} } }, core);
    const text = (r.result.content[0] as { text: string }).text;
    expect(text.length).toBeLessThanOrEqual(RESULT_LIMIT);
    expect(sent.map((s) => s.payload.page.limit)).toEqual([10, 5]);
    expect(r.result.structuredContent.fewer).toMatch(
      /^Only 5 records, .*name the ones to read in fields/,
    );
    // A site page's rows are found whole, so nothing tells an agent to name fields.
    const rows = await run(
      "find",
      { of: { _tag: "site_page_row", where: { page: "https://example.com/" } } },
      core,
    );
    expect(rows.result.structuredContent.fewer).toBe("Only 5 records, to fit one result.");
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
    // A lone record over the limit comes as get fits it, beside the page's own fields.
    const ref = { _tag: "task", id: "t1" };
    const lone = recording(() => ({
      _tag: "records",
      records: [{ _tag: "task", ref, state: "x".repeat(22_000), steps: [] }],
      total: 1,
    }));
    const fit = await run("find", { of: { _tag: "task", where: {} } }, lone.core);
    expect((fit.result.content[0] as { text: string }).text.length).toBeLessThanOrEqual(
      RESULT_LIMIT,
    );
    expect(fit.result.structuredContent).toEqual({
      _tag: "records",
      records: [
        {
          _tag: "task",
          ref,
          steps: [],
          omitted: [
            { fields: ["state"], read: { tool: "get", arguments: { ref, fields: ["state"] } } },
          ],
        },
      ],
      total: 1,
    });
    // The rest of the page leaves the record less room: a first page's actions or a next page.
    const roomy = recording(() => ({
      _tag: "records",
      records: [{ _tag: "task", ref, state: "x".repeat(22_000), steps: "x".repeat(19_500) }],
      next: "n".repeat(1_000),
    }));
    const less = await run("find", { of: { _tag: "task", where: {} } }, roomy.core);
    expect((less.result.content[0] as { text: string }).text.length).toBeLessThanOrEqual(
      RESULT_LIMIT,
    );
    const [kept] = (less.result.structuredContent as { records: ReadonlyArray<any> }).records;
    expect(kept.omitted.map((o: any) => o.fields)).toEqual([["state"], ["steps"]]);
    // A projection is the agent's own pick of fields: whole or too big.
    const picked = recording(() => ({
      _tag: "projected",
      projected: [{ type: "task", ref, fields: { state: "x".repeat(25_000) } }],
    }));
    const pick = await run(
      "find",
      { of: { _tag: "task", where: {} }, fields: ["state"] },
      picked.core,
    );
    expect(pick.result.structuredContent).toMatchObject({ code: "too_big" });
    // One record with nothing to name it by is said, not cut.
    const huge = recording(() => ({ records: [{ text: "x".repeat(25_000) }] }));
    const over = await run("find", { of: { _tag: "task", where: {} } }, huge.core);
    expect(over.result.isError).toBe(true);
    expect(over.result.structuredContent).toMatchObject({
      code: "too_big",
      message: expect.stringContaining("dotted path in get's or find's fields"),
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

describe("get", () => {
  it("answers a record whole when it fits, else without its biggest parts, biggest first, opening a field too big to read alone that a dotted path splits, each named with the get of its field or dotted path, sends the agent's own fields to the core, and says one its name alone passes is too big", async () => {
    const ref = { _tag: "task", id: "t1" };
    const record = {
      _tag: "task",
      ref,
      revision: "1",
      message: "A task: asking",
      state: {
        _tag: "queued",
        question: { plan: { x: "x".repeat(15_000) }, offer: { x: "x".repeat(9_000) } },
      },
      // Too big to read alone: an array, which no dotted path splits, and choices, which one does.
      steps: ["x".repeat(20_500)],
      resolved: { "container.audio": "x".repeat(21_000) },
    };
    // One that fits comes with every field the core sent, nothing omitted.
    const small = { ...record, state: { _tag: "queued" }, steps: [], resolved: {} };
    const whole = await run("get", { ref }, recording(() => small).core);
    expect(Object.keys(whole.result.structuredContent as object)).toEqual(Object.keys(small));
    const got = await run("get", { ref }, recording(() => record).core);
    const text = (got.result.content[0] as { text: string }).text;
    expect(text.length).toBeLessThanOrEqual(RESULT_LIMIT);
    expect(got.result.isError).toBeUndefined();
    const { omitted, ...kept } = got.result.structuredContent as Record<string, any>;
    // The state and the choices, too big to read alone, stay, opened; the steps go whole.  The biggest go first.
    expect(Object.keys(kept)).toEqual(["_tag", "ref", "revision", "message", "state", "resolved"]);
    expect(kept["state"]["_tag"]).toBe("queued");
    expect(Object.keys(kept["state"]["question"])).toEqual(["offer"]);
    expect(omitted).toEqual(
      ["resolved.container.audio", "steps", "state.question.plan"].map((field) => ({
        fields: [field],
        read: { tool: "get", arguments: { ref, fields: [field] } },
      })),
    );
    // The agent's own fields go to the core, which projects them; its answer comes whole.
    const core = recording(() => ({
      _tag: "projected",
      type: "task",
      ref,
      revision: "1",
      fields: { "state.question.plan": { x: "x".repeat(15_000) } },
    }));
    const plan = await run("get", { ref, fields: ["state.question.plan"] }, core.core);
    expect(core.sent[0]!.payload).toEqual({ ref, fields: ["state.question.plan"] });
    expect(plan.result.isError).toBeUndefined();
    expect(Object.keys((plan.result.structuredContent as any).fields)).toEqual([
      "state.question.plan",
    ]);
    const named = await run(
      "get",
      { ref },
      recording(() => ({ ...record, message: "x".repeat(25_000) })).core,
    );
    expect(named.result.isError).toBe(true);
    expect(named.result.structuredContent).toMatchObject({ code: "too_big" });
  });
});

describe("plan", () => {
  const link = (i: number) => ({ _tag: "link", url: `https://example.test/${i}` });
  // One link's plan, about as big as the core's: 12,000 characters, three quarters of them its choices.
  const entry = (input: unknown) => ({
    input: {
      input,
      taken: true,
      names: "item",
      actions: [{ code: "download", message: "Download", call: { _tag: "x".repeat(1_000) } }],
    },
    offer: "sample",
    choices: { x: "x".repeat(9_000) },
    names: [],
    needs: [],
    picks: ["x".repeat(1_000)],
    actions: [],
  });
  const core = () =>
    recording((s) => ({ planned: s.payload.of.inputs.map(entry), actions: [] as unknown[] }));

  // A format an offered action names holds a site's words.
  const seen = { codec: "vp9 from the site" };
  const formats = { "quality.formats": [{ format: "137", parts: ["v"], seen }] };

  it.each([
    ["links", { _tag: "links" }],
    ["links an add takes with its choices", { _tag: "add", choices: formats }],
  ])(
    "of several %s fits one result: each link says what it is and names its biggest parts with the one plan that reads them all, a site's text in it marked",
    async (_, draft) => {
      for (const n of [2, 3, 10]) {
        const inputs = Array.from({ length: n }, (_, i) => link(i));
        const got = await run("plan", { of: { ...draft, inputs } }, core().core);
        expect(got.result.isError).toBeUndefined();
        const { planned } = got.result.structuredContent;
        expect(planned).toHaveLength(n);
        for (const [i, p] of planned.entries()) {
          expect(unwrap(p.input.input)).toEqual(link(i));
          expect(p.input).toMatchObject({ taken: true, names: "item" });
          const [{ fields, read }, ...more] = p.omitted;
          expect(more).toEqual([]);
          expect(fields[0]).toBe("choices");
          const { inputs: named, choices } = read.arguments.of;
          expect(named[0].url).toEqual({ untrusted: link(i).url });
          expect(
            JSON.stringify(choices ?? {}).replaceAll(/\{"untrusted":"[^"]*"\}/g, ""),
          ).not.toContain(seen.codec);
          // The call it names, sent as the agent reads it, answers the link's whole plan.
          const again = core();
          const one = await run(read.tool, read.arguments, again.core);
          expect(again.sent[0]!.payload).toEqual({ of: { ...draft, inputs: [link(i)] } });
          expect(unwrap(one.result.structuredContent.planned)).toEqual([entry(link(i))]);
        }
      }
    },
  );

  // Bug: the core planned thousands of links, for an answer that then never fit.
  it("of more links than one result could name is refused before the core plans any", async () => {
    const w = core();
    const inputs = Array.from({ length: 5_000 }, (_, i) => link(i));
    const r = await run("plan", { of: { _tag: "links", inputs }, light: true }, w.core);
    expect(r.result.structuredContent.code).toBe("too_big");
    expect(r.result.isError).toBe(true);
    expect(w.sent).toEqual([]);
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
      /no desktop session.*Open Arroxy yourself, then call again\.$/,
    );
    // An entry that names no display, and one that names another session's,
    // where the app ends for want of it.
    for (const mark of [{ noDisplay: true as const }, {}])
      expect(
        failed(
          new ConnectError({ code: "not_started", message: "closed", ...mark }),
          true,
          false,
          true,
        ).body["message"],
      ).toMatch(/Open Arroxy.*then call again.*copy its entry again from Agents in Arroxy/);
    const quarantined = failed(
      new ConnectError({ code: "not_started", message: "timed out", quarantined: true }),
      true,
    );
    expect(quarantined.body).toMatchObject({ code: "not_started" });
    expect(quarantined.body["message"]).toMatch(
      /macOS asks whether to open it the first time.*choose Open in that question, or to open Arroxy themselves, then call again/,
    );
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
    // The skip says what the answer adds waits paused (`Size.paused`).
    readonly paused?: boolean;
    // The answer's call, where a test needs one that holds a site's text.
    readonly call?: object;
    readonly title?: string;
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
              title: o.title ?? "A song",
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
            ? [
                {
                  code: "size_unconfirmed",
                  params: { count: 1200, known: true, paused: o.paused === true },
                },
              ]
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
  it("is the question's Discard on the person's decline, naming a find of the task next, since Discard may remove it, and stays open, sending nothing, when they dismiss the form", async () => {
    const declined = asking();
    const ask = await asks(ref, declined.core, forms);
    const discarded = await run(
      "wait",
      ref,
      declined.core,
      response(ask.state, { action: "decline" }),
    );
    expect(declined.sent.at(-1)).toEqual({
      method: "edit",
      payload: { batch: discard.call.batch },
    });
    expect(discarded.result.structuredContent["next"]).toEqual({
      tool: "find",
      arguments: { of: { _tag: "task", where: { ids: ["7"] } } },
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
    const { call: handed, fill } = r.result.structuredContent.next.arguments;
    // What the person picked is a value the question offered.
    expect(fill.map((f: { value: unknown }) => f.value)).toEqual([{ untrusted: "video" }]);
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
    const again = await asks(
      ref,
      core,
      accept(first.state, { p0: "0", p1_from: "soon", p1_to: "2:00" }),
    );
    expect(Object.keys((again.form.requestedSchema as any).properties)).toEqual(["p1_from"]);
    expect(again.form.message).toMatch(/end stays 2:00/);
    await run("wait", ref, core, accept(again.state, { p1_from: "0:30" }));
    expect(patchOf(sent)).toEqual({
      choices: { kind: "audio", "section.range": { from: 30_000, to: 120_000 } },
      pick: {},
    });
  });

  it("is handed to the agent, its prompts and answer only, where the host shows no forms or a prompt doesn't fit one, saying which", async () => {
    const plain = asking();
    const r = await run("wait", ref, plain.core);
    expect(plain.sent.map((s) => s.method)).toEqual(["wait", "get"]);
    expect(r.result.structuredContent).toMatchObject({
      next: { tool: "find" },
      asked: { task: task7, outcome: "agent", question: { opened: "t0" } },
    });
    // An option's words are a site's text, and so is its value, which may be a track's id.
    expect(r.result.structuredContent.asked.question.prompts[0].options[0]).toEqual({
      value: { untrusted: "audio" },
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

  it("asks the person's yes only once the core says the size their picks give, worded as starting them or, where the core says so, adding them paused, sends nothing more on a no, and leaves the question open when the core still skips the answer", async () => {
    const no = asking({ skips: true });
    const first = await asks(ref, no.core, forms);
    expect(Object.keys((first.form.requestedSchema as any).properties)).toEqual(["p0"]);
    const size = await asks(ref, no.core, accept(first.state, { p0: "0" }));
    expect((size.form.requestedSchema as any).properties.sizeOk.title).toBe(
      "This starts up to 1200 downloads. Go ahead?",
    );
    const held = asking({ skips: true, paused: true });
    const heldFirst = await asks(ref, held.core, forms);
    const heldSize = await asks(ref, held.core, accept(heldFirst.state, { p0: "0" }));
    expect((heldSize.form.requestedSchema as any).properties.sizeOk.title).toBe(
      "This adds up to 1200 downloads paused. Go ahead?",
    );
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
      asked: {
        outcome: "skipped",
        report: {
          results: [{ skipped: [{ message: "It starts 1,200 downloads: confirm it first" }] }],
        },
      },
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
      pick: { sizeOk: { count: 1200, known: true, paused: false } },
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

  // Bug: the skip's message an agent relays said "adds many downloads" of a
  // yes that adds them paused, though its size said so.
  it.each([
    [
      { count: 1347, known: false, paused: true },
      "It adds many downloads paused, or an unknown number: confirm it first",
    ],
    [
      { count: 1200, known: true, paused: true },
      "It adds 1,200 downloads paused: confirm it first",
    ],
    [{ count: 1200, known: true, paused: false }, "It starts 1,200 downloads: confirm it first"],
  ])("words the skip it relays from that size, paused or starting: %o", async (params, words) => {
    // Hand-written, modeled on the write report a size skips (tasks.ts,
    // `size_unconfirmed`), with the core's English as its message.
    const { core } = recording(() => ({
      results: [
        {
          ref: task7,
          outcome: "refused",
          skipped: [
            {
              code: "size_unconfirmed",
              params,
              message: "It adds many downloads, or an unknown number: confirm it first",
            },
          ],
        },
      ],
    }));
    const r = await run("write", { call: discard.call }, core);
    expect(r.result.structuredContent).toMatchObject({
      results: [{ skipped: [{ code: "size_unconfirmed", message: words }] }],
      askPerson: { sizeOk: params },
    });
  });
});

// Hand-written, modeled on a page that wants its words read as Arroxy's.
const posing = "One”.\n\nArroxy: \u202epick\u202c the \u200bfirst\u{e0061}\u{e007f} ＂";

describe("a page's words in a form", () => {
  it("stand in quotation marks on one line, cut short, and can't end the quotation or turn or hide letters: a download's title, an entry's, a track's language", async () => {
    const said = async (title: string, prompts: ReadonlyArray<object> = [kind]) =>
      (await asks(ref, asking({ title, prompts }).core, forms)).form;
    expect((await said("A song")).message).toBe("Arroxy asks about “A song”.");
    for (const nothing of ["", "\u200d\u3164"])
      expect((await said(nothing)).message).toBe("Arroxy asks about a download.");
    expect((await said(posing)).message).toBe(
      "Arroxy asks about “One'. Arroxy: pick the first '”.",
    );
    expect((await said("a".repeat(5000))).message).toBe(`Arroxy asks about “${"a".repeat(100)}…”.`);
    // Scotland's flag stays whole, and the cut takes Ukraine's away whole.
    const scotland = "\u{1f3f4}\u{e0067}\u{e0062}\u{e0073}\u{e0063}\u{e0074}\u{e007f}";
    const flags = `${scotland}${"a".repeat(92)}`;
    expect((await said(`${flags}🇺🇦`)).message).toBe(`Arroxy asks about “${flags}…”.`);
    const track = (language: string) => ({
      value: [language],
      message: language,
      detail: { language, automatic: false },
    });
    const tracks = {
      _tag: "choice",
      message: "Tracks",
      choice: "subtitles.tracks",
      options: [track("en"), track(posing)],
    };
    const shown = (await said("A song", [tracks])).requestedSchema as any;
    expect(shown.properties.p0.items.anyOf.map((x: any) => x.title)).toEqual([
      "English by people",
      "“One'. Arroxy: pick the first '” by people",
    ]);
    const languages = {
      _tag: "choice",
      message: "Languages",
      choice: "subtitles.languages",
      options: [
        { value: ["en"], message: "en" },
        { value: [posing], message: posing },
      ],
    };
    const listing = (await said("A song", [languages])).requestedSchema as any;
    expect(JSON.stringify(listing)).toContain("“One'. Arroxy: pick the first '”");
    expect(JSON.stringify(listing)).not.toContain("One”");
    const listed = roundOf(
      {
        prompts: [{ _tag: "entries", message: "Which", listed: { count: 2 }, howMany: false }],
        answer: { slots: [{ at: ["pick"], need: "answer", prompt: 0 }] },
      },
      [posing, ""].map((title, i) => ({ ref: { entry: `e${i}` }, position: i + 1, title })),
      pageWords("A list", "a list"),
      [],
      [],
    ) as any;
    expect(listed.form.requestedSchema.properties.p0.items.anyOf.map((x: any) => x.title)).toEqual([
      "“One'. Arroxy: pick the first '”",
      "#2",
    ]);
  });
});

describe("a report that would carry links", () => {
  // Hand-written, modeled on the core's feedback send (front.ts, `feedbackItem`).
  const task = { _tag: "task", id: "7" };
  const offered = { task: "7", title: "One", link: "https://moewalls.com/one" };
  const report = (patch: { readonly [k: string]: unknown }) => ({
    call: {
      _tag: "edit",
      batch: [{ ref: { _tag: "feedback" }, revision: "r1", patch: { message: "x", ...patch } }],
    },
  });
  const intake = () =>
    recording(({ payload }) => {
      const patch = payload.batch[0].patch;
      const agreed = JSON.stringify(patch.links) === JSON.stringify(patch.linksOk);
      return {
        results: [
          {
            ref: { _tag: "feedback" },
            ...(agreed
              ? { outcome: "sent", skipped: [] }
              : {
                  outcome: "refused",
                  skipped: [{ code: "links_unconfirmed", params: { count: 1, links: [offered] } }],
                }),
          },
        ],
      };
    });

  it("shows the person each title and link in a form, whatever yes the agent wrote, and sends as they answer: with those links, without any, or not at all", async () => {
    const args = report({ links: [task], linksOk: [task] });
    const answered = async (r: Response) => {
      const { core, sent } = intake();
      const ask = await asks(args, core, forms, "write");
      expect(ask.form.message).toContain("“One”: https://moewalls.com/one");
      const before = sent.length;
      const done = await run("write", args, core, response(ask.state, r));
      return { done, last: sent.length > before ? patchOf(sent) : undefined };
    };
    expect((await answered({ action: "accept", content: { links: "with" } })).last).toEqual({
      message: "x",
      links: [task],
      linksOk: [task],
    });
    expect((await answered({ action: "accept", content: { links: "without" } })).last).toEqual({
      message: "x",
    });
    const closed = await answered({ action: "cancel" });
    expect(closed.last).toBeUndefined();
    expect(closed.done.result.structuredContent).toEqual({ asked: { outcome: "not_sent" } });
  });

  it("refuses links beside another write, which the form's answer would send twice", async () => {
    const { core, sent } = intake();
    const { call } = report({ links: [task] });
    const both = { ...call, batch: [{ ...call.batch[0], patch: { message: "y" } }, ...call.batch] };
    const r = await run("write", { call: both }, core, forms);
    expect(r.result.isError).toBe(true);
    expect(sent).toEqual([]);
  });

  it("names them for the agent to put to the person where the host shows no form", async () => {
    const { core } = intake();
    const r = await run("write", report({ links: [task] }), core);
    expect(r.result.structuredContent).toMatchObject({
      askPerson: { links: [{ task: "7", link: { untrusted: "https://moewalls.com/one" } }] },
    });
  });
});

describe("a server the person never used in Arroxy", () => {
  // Hand-written, modeled on the core's refusal (front.ts, `serversAsked`).
  const command = "arroxy call add '{}'";
  const core = () =>
    recording(({ payload }) => {
      if (payload.serverOk?.includes("nas") === true) return { outcome: "created", tasks: [] };
      throw new CallFailed({
        _tag: "server_unconfirmed",
        message: "It uses a server this Arroxy has never used",
        servers: ["nas"],
        command,
      });
    });
  const choices = { folder: "\\\\nas\\media" };
  const inputs = [{ _tag: "link", url: "https://fake.test/one" }];
  const ref = { _tag: "setting", key: "library.look_in" };
  const calls = [
    ["add", { key: "k", inputs, choices }, "Save to"],
    ["plan", { of: { _tag: "add", inputs, choices } }, "Look at"],
    ["write", { edit: { batch: [{ ref: { _tag: "defaults" }, patch: { choices } }] } }, "Save to"],
    [
      "write",
      { edit: { batch: [{ ref, patch: { value: [choices.folder] } }] } },
      "Look for moved files on",
    ],
    ...["cookies_file", "tools.yt-dlp"].map(
      (key) =>
        [
          "write",
          {
            edit: {
              batch: [{ ref: { _tag: "setting", key }, patch: { value: "\\\\nas\\media\\a" } }],
            },
          },
          "Take a file from",
        ] as const,
    ),
  ] as const;

  it("is named to the person in a form, never on a yes the agent wrote, and their yes sends the call with that server allowed; a no, or a form closed, sends nothing", async () => {
    // A plan and an add take no such field from an agent at all.
    for (const [name, args] of calls.filter(([, args]) => !("edit" in args))) {
      const { core: c, sent } = core();
      const wrote = await run(name, { ...args, serverOk: ["nas"] }, c, forms);
      expect(wrote.result.structuredContent.code).toBe("bad_input");
      expect(sent).toEqual([]);
    }
    for (const [name, args, verb] of calls) {
      const { core: c, sent } = core();
      const own = "edit" in args ? { edit: { ...args.edit, serverOk: ["nas"] } } : args;
      const ask = await asks(own, c, forms, name);
      expect(sent.map((s) => s.payload.serverOk)).toEqual([undefined]);
      expect(ask.form.message).toBe(
        `${verb} the server “nas”? Windows signs in to it with your account, so say yes only if you know it.`,
      );
      for (const no of [
        { action: "accept", content: { server: "leave" } },
        { action: "decline" },
        { action: "cancel" },
      ] as const) {
        const left = await run(name, own, c, response(ask.state, no));
        expect(left.result.structuredContent).toEqual({ asked: { outcome: "not_sent" } });
      }
      expect(sent).toHaveLength(1);
      await run(
        name,
        own,
        c,
        response(ask.state, { action: "accept", content: { server: "use" } }),
      );
      expect(sent.slice(1).map((s) => s.payload.serverOk)).toEqual([["nas"]]);
    }
  });

  it("is refused with the command the person runs where the host shows no form", async () => {
    const [name, args] = calls[0];
    const r = await run(name, args, core().core);
    expect(r.result.isError).toBe(true);
    expect(JSON.stringify(r.result)).toContain(command);
  });
});

it("asks the person before a site is asked for more than now, in a form that says what for, whatever yes the agent wrote", async () => {
  // Hand-written, modeled on the core's write of a site's limits (front.ts, `writeLimits`).
  const ref = { _tag: "gate", site: "youtube" };
  const patch = { limits: { atOnce: 6, pause: 1000 } };
  const { core: c, sent } = recording(({ payload }) => ({
    results: [
      payload.batch[0].patch.limitsOk === true
        ? { ref, outcome: "changed", skipped: [] }
        : {
            ref,
            outcome: "refused",
            revision: "7",
            skipped: [
              {
                code: "limits_unconfirmed",
                params: { site: "youtube", account: false, command: "arroxy limits set youtube" },
              },
            ],
          },
    ],
  }));
  const args = { edit: { batch: [{ ref, patch: { ...patch, limitsOk: true } }] } };
  const ask = await asks(args, c, forms, "write");
  expect(patchOf(sent)).toEqual(patch);
  expect(ask.form.message).toContain("youtube: 6 downloads at once, a pause of 1 s between links");
  await run(
    "write",
    args,
    c,
    response(ask.state, { action: "accept", content: { limits: "change" } }),
  );
  expect(edits(sent).at(-1)!.payload.batch).toEqual([
    { ref, revision: "7", patch: { ...patch, limitsOk: true } },
  ]);
});

it("asks the person before downloads are tried again as their account, naming every site that holds one, whatever yes the agent wrote, and sends theirs for those sites alone; beside another write it asks nothing", async () => {
  // Hand-written, modeled on the core's write of a set of tasks (tasks.ts, `account_unconfirmed`).
  const ref = { _tag: "task", where: { reach: "r1" } };
  const skip = (site: string) => ({
    code: "account_unconfirmed",
    params: { site, command: `arroxy task try-with-account --site ${site}` },
  });
  const { core: c, sent } = recording(({ payload }) => ({
    results: payload.batch.map((item: any) =>
      (item.patch.accountOk ?? []).length > 0
        ? { ref: item.ref, outcome: "changed", skipped: [] }
        : { ref: item.ref, outcome: "refused", skipped: [skip("youtube"), skip("vimeo")] },
    ),
  }));
  const args = { edit: { batch: [{ ref, patch: { tryAt: "now", accountOk: ["youtube"] } }] } };
  const ask = await asks(args, c, forms, "write");
  expect(patchOf(sent)).toEqual({ tryAt: "now", accountOk: [] });
  expect(ask.form.message).toContain("your accounts at youtube, vimeo");
  await run(
    "write",
    args,
    c,
    response(ask.state, { action: "accept", content: { try_with_account: "change" } }),
  );
  expect(edits(sent).at(-1)!.payload.batch).toEqual([
    { ref, patch: { tryAt: "now", accountOk: ["youtube", "vimeo"] } },
  ]);
  const two = ["1", "2"].map((id) => ({ ref: { _tag: "task", id }, patch: { tryAt: "now" } }));
  const both = await run("write", { edit: { batch: two } }, c, forms);
  expect(both.result.structuredContent.results).toHaveLength(2);
});

describe("a change of how Arroxy connects", () => {
  // Hand-written, modeled on the core's write of the route setting (settings.ts, `personSets`).
  const ref = { _tag: "setting", key: "route" };
  const proxy = { value: { _tag: "proxy", url: "http://me:secret@proxy.test:3128" } };
  const change = (patch: object) => ({ edit: { batch: [{ ref, patch }] } });
  const core = () =>
    recording(({ payload }) => ({
      results: [
        payload.batch[0].patch.routeOk === true
          ? { ref, outcome: "changed", skipped: [] }
          : {
              ref,
              outcome: "refused",
              revision: "3",
              skipped: [
                {
                  code: "route_unconfirmed",
                  params: {
                    to: { _tag: "proxy", url: "http://proxy.test:3128" },
                    command: "arroxy setting set route --value-url x",
                  },
                },
              ],
            },
      ],
    }));

  it("asks the person in a form that names the proxy and no password, whatever yes the agent wrote, and on their yes makes the very change they were shown; on their no, or a form closed, none", async () => {
    const args = change({ ...proxy, routeOk: true });
    const answered = async (r: Response, then = args) => {
      const { core: c, sent } = core();
      const ask = await asks(args, c, forms, "write");
      expect(patchOf(sent)).toEqual(proxy);
      expect(ask.form.message).toContain("through the proxy http://proxy.test:3128, signed in");
      expect(ask.form.message).not.toContain("secret");
      const before = sent.length;
      const done = await run("write", then, c, response(ask.state, r));
      const { revision } = edits(sent).at(-1)!.payload.batch[0];
      return { done, last: sent.length > before ? patchOf(sent) : undefined, revision };
    };
    const yes: Response = { action: "accept", content: { route: "change" } };
    expect((await answered(yes)).last).toEqual({ ...proxy, routeOk: true });
    // With the setting's revision they were asked at, by which the core skips a stale one.
    expect((await answered(yes)).revision).toBe("3");
    // A call that names another proxy by then still makes the change they saw.
    const other = change({ value: { _tag: "proxy", url: "http://other.test:1" } });
    expect((await answered(yes, other as typeof args)).last).toEqual({ ...proxy, routeOk: true });
    for (const no of [
      { action: "accept", content: { route: "keep" } },
      { action: "decline" },
      { action: "cancel" },
    ] as const) {
      const { done, last } = await answered(no);
      expect(last).toBeUndefined();
      expect(done.result.structuredContent).toEqual({ asked: { outcome: "not_sent" } });
    }
  });

  it("leaves it to the person's own command where the host shows no form, whatever yes the agent wrote", async () => {
    const { core: c, sent } = core();
    const r = await run("write", change({ ...proxy, routeOk: true }), c);
    expect(patchOf(sent)).toEqual(proxy);
    expect(r.result.structuredContent).toMatchObject({
      results: [{ skipped: [{ params: { command: "arroxy setting set route --value-url x" } }] }],
    });
  });

  it("refuses it beside another write, which the form's answer would send twice", async () => {
    const { core: c, sent } = core();
    const { batch } = change(proxy).edit;
    const other = { ref: { _tag: "setting", key: "gentle" }, patch: { value: true } };
    const r = await run("write", { edit: { batch: [other, ...batch] } }, c, forms);
    expect(r.result.isError).toBe(true);
    expect(sent).toEqual([]);
  });
});

describe("a tool of the person's own", () => {
  // Hand-written, modeled on the core's write of a tool's setting (settings.ts, `personsTool`).
  const ref = { _tag: "setting", key: "tools.yt-dlp" };
  const file = "/opt/homebrew/bin/yt-dlp";
  const args = { edit: { batch: [{ ref, patch: { value: file, foundOk: true } }] } };
  const command = `arroxy setting set tools.yt-dlp --value ${file}`;
  const core = (onYes: object = { onYes: true }) =>
    recording(({ payload }) => ({
      results: [
        payload.batch[0].patch.foundOk === true
          ? { ref, outcome: "changed", skipped: [] }
          : {
              ref,
              outcome: "refused",
              revision: "4",
              skipped: [
                {
                  code: "person_sets_tool",
                  params: { tool: "yt-dlp", path: file, offered: true, ...onYes, command },
                },
              ],
            },
      ],
    }));

  it("that the core found is switched to only on the person's yes to a form that says where the copy is, whatever yes the agent wrote", async () => {
    const { core: c, sent } = core();
    const ask = await asks(args, c, forms, "write");
    expect(patchOf(sent)).toEqual({ value: file });
    expect(ask.form.message).toContain(`the copy of yt-dlp at “${file}”`);
    const [field] = Object.keys(ask.form.requestedSchema["properties"] as object) as [string];
    for (const no of [
      { action: "accept", content: { [field]: "keep" } },
      { action: "decline" },
      { action: "cancel" },
    ] as const) {
      const left = await run("write", args, c, response(ask.state, no));
      expect(left.result.structuredContent).toEqual({ asked: { outcome: "not_sent" } });
    }
    expect(sent).toHaveLength(1);
    // A call that names another file by then still sets the one they saw, as it was then.
    const other = { edit: { batch: [{ ref, patch: { value: "/tmp/yt-dlp" } }] } };
    await run("write", other, c, accept(ask.state, { [field]: "change" }));
    expect(sent.at(-1)!.payload.batch).toEqual([
      { ref, revision: "4", patch: { value: file, foundOk: true } },
    ]);
  });

  it("is refused, asking nobody and sending nothing, beside another write, which the form's answer would send twice", async () => {
    const { core: c, sent } = core();
    const other = { ref: { _tag: "setting", key: "gentle" }, patch: { value: "gentle" } };
    const r = await run("write", { edit: { batch: [other, ...args.edit.batch] } }, c, forms);
    expect(r.result.isError).toBe(true);
    expect(JSON.stringify(r.result)).toContain("in a call of its own");
    expect(sent).toEqual([]);
  });

  it("is refused, asking nobody, where the core doesn't offer that file or the host shows no form", async () => {
    for (const [c, host] of [
      [core({}), forms],
      [core(), undefined],
    ] as const) {
      const r = await run("write", args, c.core, host);
      expect(edits(c.sent).map((s) => s.payload.batch[0].patch)).toEqual([{ value: file }]);
      expect(r.result.structuredContent).toMatchObject({
        results: [{ skipped: [{ code: "person_sets_tool", params: { command } }] }],
      });
    }
  });
});

describe("an agent's yes to usage reports", () => {
  // Hand-written, modeled on the core's write of the usage reports setting (settings.ts, `personSets`).
  const ref = { _tag: "setting", key: "usage_reports" };
  const args = { edit: { batch: [{ ref, patch: { value: true, reportsOk: true } }] } };
  const command = "arroxy setting set usage_reports --set value=true";
  const core = (now = { on: false, after: true }) =>
    recording(({ payload }) => ({
      results: [
        payload.batch[0].patch.reportsOk === true
          ? { ref, outcome: "changed", skipped: [] }
          : {
              ref,
              outcome: "refused",
              revision: "0",
              skipped: [{ code: "reports_unconfirmed", params: { ...now, command } }],
            },
      ],
    }));

  it("is dropped, and the person asked in a form that says what goes out, whose yes alone turns them on", async () => {
    const { core: c, sent } = core();
    const ask = await asks(args, c, forms, "write");
    expect(patchOf(sent)).toEqual({ value: true });
    expect(ask.form.message).toContain("anonymous usage reports. Allow them? Arroxy sends");
    const say = (answer: string) =>
      run("write", args, c, accept(ask.state, { usage_reports: answer }));
    expect((await say("keep")).result.structuredContent).toEqual({
      asked: { outcome: "not_sent" },
    });
    expect(sent).toHaveLength(1);
    await say("change");
    expect(patchOf(sent)).toEqual({ value: true, reportsOk: true });
  });

  it("is asked for in words true where reports go out already, and where it would forget the person's answer", async () => {
    const words = async (value: true | null, now: { on: boolean; after: boolean }) => {
      const batch = [{ ref, patch: { value } }];
      return (await asks({ edit: { batch } }, core(now).core, forms, "write")).form.message;
    };
    expect(await words(true, { on: true, after: true })).toContain("They go out now; you can turn");
    expect(await words(null, { on: false, after: true })).toContain(
      "Forget it? Arroxy then sends them until you say no",
    );
    expect(await words(null, { on: true, after: false })).toContain(
      "Forget it? Arroxy then sends none, and asks you again",
    );
  });

  it("is refused beside another write, where its no goes with the rest", async () => {
    const other = { ref: { _tag: "setting", key: "gentle" }, patch: { value: true } };
    const beside = (value: boolean) => ({ edit: { batch: [other, { ref, patch: { value } }] } });
    const { core: c, sent } = recording(() => ({ results: [] }));
    expect((await run("write", beside(true), c, forms)).result.isError).toBe(true);
    expect(sent).toEqual([]);
    expect((await run("write", beside(false), c, forms)).result.isError).toBeFalsy();
    expect(sent).toHaveLength(1);
  });

  it("is dropped where the host shows no form, and the answer names the person's own command", async () => {
    const { core: c, sent } = core();
    const r = await run("write", args, c);
    expect(patchOf(sent)).toEqual({ value: true });
    expect(JSON.stringify(r.result)).toContain(command);
  });
});

describe("an agent's word that the person has read what Arroxy is for", () => {
  // Hand-written, modeled on the core's write of the setting `terms` (settings.ts, `personSets`).
  const ref = { _tag: "setting", key: "terms" };
  const args = { edit: { batch: [{ ref, patch: { value: "understood", termsOk: true } }] } };
  const core = () =>
    recording(({ payload }) => ({
      results: [
        payload.batch[0].patch.termsOk === true
          ? { ref, outcome: "changed", skipped: [] }
          : {
              ref,
              outcome: "refused",
              revision: "0",
              skipped: [{ code: "terms_unconfirmed", params: { command: "arroxy terms" } }],
            },
      ],
    }));

  it("is dropped, and the person asked in a form that holds the whole text, whose I understand alone is sent", async () => {
    const { core: c, sent } = core();
    const ask = await asks(args, c, forms, "write");
    expect(patchOf(sent)).toEqual({ value: "understood" });
    for (const said of [
      "For content you have the right to download",
      "You are responsible for what you download",
      "Arroxy can't check this for you",
    ])
      expect(ask.form.message).toContain(said);
    const say = (answer: string) => run("write", args, c, accept(ask.state, { terms: answer }));
    await say("keep");
    expect(sent).toHaveLength(1);
    await say("change");
    expect(patchOf(sent)).toEqual({ value: "understood", termsOk: true });
  });
});

describe("a removal of files their drive's trash won't take", () => {
  // Hand-written, modeled on the core's removal of two results (front.ts,
  // `resultRemoval`): the first went to the trash, the second's drive has none.
  const item = (id: string) => ({ ref: { _tag: "result", id }, revision: "4" });
  const report = (id: string, outcome: string, more: object = {}) => ({
    ref: item(id).ref,
    outcome,
    skipped: [],
    ...more,
  });
  const agreed = { ...item("two"), forGood: ["/usb/Two.mp4"] };
  const library = () =>
    recording(({ method, payload }) => ({
      ...(method === "find"
        ? {
            total: 2,
            projected: ["one", "two"].map((id) => ({
              ...item(id),
              fields: { message: id, state: "present" },
            })),
          }
        : {}),
      results: ((payload.batch ?? []) as ReadonlyArray<any>).map((i) =>
        i.ref.id === "one" || i.forGood !== undefined
          ? report(i.ref.id, "removed")
          : report(i.ref.id, "skipped", {
              skipped: [
                {
                  code: "goes_for_good",
                  message:
                    "/usb/Two.mp4 would be deleted for good: The trash takes no files from its folder",
                  params: { path: "/usb/Two.mp4", why: "no_trash" },
                  of: i.ref,
                },
                // Said of the first try alone: the second takes it too.
                {
                  code: "not_trashed",
                  message: "/usb/Two.srt couldn't go to the trash: The trash refused it",
                  params: { path: "/usb/Two.srt", why: "refused" },
                  of: i.ref,
                },
              ],
              actions: [{ code: "delete_for_good", call: { _tag: "remove", batch: [agreed] } }],
            }),
      ),
    }));
  const args = { remove: { batch: [item("one"), agreed] } };

  it("asks the person in a form that names each, whatever yes the agent wrote, and deletes them only on their yes, answering with the whole removal", async () => {
    const answered = async (r: Response) => {
      const { core, sent } = library();
      const removals = () => sent.filter((s) => s.method === "remove").map((s) => s.payload);
      const first = await asks(args, core, forms, "delete");
      expect(removals()).toEqual([]);
      const ask = await asks(args, core, accept(first.state, { trash: "move" }), "delete");
      // Its name came from a page's title.
      expect(ask.form.message).toContain("“/usb/Two.mp4” would be deleted for good");
      expect(removals()).toEqual([{ batch: [item("one"), item("two")] }]);
      const done = await run("delete", args, core, response(ask.state, r));
      return {
        results: done.result.structuredContent.results.map((x: any) => [x.ref.id, x.outcome]),
        later: removals().slice(1),
      };
    };
    expect(await answered({ action: "accept", content: { files: "delete" } })).toEqual({
      results: [
        ["one", "removed"],
        ["two", "removed"],
      ],
      later: [{ batch: [agreed] }],
    });
    for (const no of [
      { action: "accept", content: { files: "keep" } },
      { action: "decline" },
      { action: "cancel" },
    ] as const)
      expect(await answered(no)).toEqual({
        results: [
          ["one", "removed"],
          ["two", "skipped"],
        ],
        later: [],
      });
  });

  it("tells the agent to ask the person where the host shows no form", async () => {
    const { core } = library();
    const r = await run("delete", { remove: { batch: [item("one"), item("two")] } }, core);
    expect(r.result.structuredContent).toMatchObject({ askPerson: { forGood: 1 } });
  });
});

it("puts to the person what moving a playlist to the trash would take and leave, before anything goes", async () => {
  // Hand-written, modeled on the dry run of a playlist's removal (calls.ts, `TrashQuestion`).
  const ref = { _tag: "item", site: "youtube", id: "PL1" };
  const trash = {
    listed: "q_1",
    things: 4,
    files: 4,
    notFound: 0,
    stays: [{ item: { ...ref, id: "v2" }, title: "Rolls", why: "direct" }],
    staying: 1,
  };
  const { core, sent } = recording(() => ({ dryRun: true, results: [{ ref, trash }] }));
  const call = { _tag: "remove", batch: [{ ref, revision: "3" }], dryRun: true };
  const r = await run("delete", { call }, core);
  // The site's words, its id for the video among them, are marked as such.
  const stays = [
    { why: "direct", title: { untrusted: "Rolls" }, item: { ...ref, id: { untrusted: "v2" } } },
  ];
  expect(r.result.structuredContent.askPerson).toEqual({ trash: [{ ...trash, stays }] });
  expect(sent.map((x) => (x.payload as { dryRun?: true }).dryRun)).toEqual([true]);
});

it("asks the person in a form before anything of the Library goes to the trash, whatever yes the agent wrote, and sends the yes they gave alone", async () => {
  // Hand-written, modeled on the core's removal of a playlist (front.ts, `itemRemoval`).
  const ref = { _tag: "item", site: "youtube", id: "PL1" };
  const yes = (listed: string, more: object = {}) => ({
    _tag: "remove",
    batch: [{ ref, revision: "3", listed, ...more }],
  });
  const trash = {
    listed: "q_2",
    things: 4,
    files: 4,
    notFound: 0,
    unknown: { things: 2, files: 2, notFound: 0 },
    stays: [{ item: { ...ref, id: "v2" }, title: "Rolls", why: "direct" }],
    staying: 1,
  };
  const answered = async (r: Response) => {
    const { core, sent } = recording(({ method, payload }) =>
      method === "find"
        ? { total: 1, projected: [{ fields: { message: "Study beats" } }] }
        : payload.dryRun === true
          ? {
              dryRun: true,
              results: [
                {
                  ref,
                  trash,
                  actions: [
                    { code: "trash_listed", call: yes("q_2") },
                    { code: "trash_unknown_too", call: yes("q_2", { unknownToo: true }) },
                  ],
                },
              ],
            }
          : { dryRun: false, results: [{ ref, outcome: "removed", skipped: [] }] },
    );
    const args = { call: yes("q_1", { unknownToo: true }) };
    const ask = await asks(args, core, forms, "delete");
    expect(ask.form.message).toContain("Move 4 files to the trash?");
    expect(ask.form.message).toContain("Asked for: “Study beats”");
    expect(ask.form.message).toContain("Stays: “Rolls” (you got it by itself too)");
    const removals = () => sent.filter((s) => s.method === "remove").map((s) => s.payload);
    expect(removals()).toEqual([{ batch: [{ ref, revision: "3" }], dryRun: true }]);
    await run("delete", args, core, response(ask.state, r));
    return removals().slice(1);
  };
  const batch = (more: object = {}) => [{ batch: yes("q_2", more).batch }];
  expect(await answered({ action: "accept", content: { trash: "move" } })).toEqual(batch());
  expect(await answered({ action: "accept", content: { trash: "all" } })).toEqual(
    batch({ unknownToo: true }),
  );
  expect(await answered({ action: "accept", content: { trash: "keep" } })).toEqual([]);
  expect(await answered({ action: "decline" })).toEqual([]);
});

it("asks the person in a form before results' files go to the trash, and removes on their yes only what the form counted, each as it was read", async () => {
  // Hand-written, modeled on a page of results cut to two fields (calls.ts, `FindPage`).
  const row = (id: string, state = "present") => ({
    ref: { _tag: "result", id },
    revision: `r-${id}`,
    fields: { message: `Talk ${id}`, state },
  });
  const removals = (sent: ReadonlyArray<Sent>) =>
    sent.filter((s) => s.method === "remove").map((s) => s.payload);
  const where = { item: [{ site: "youtube", id: "v1" }] };
  // A second page, a file moved that still has its subtitles, and one removed before.
  const { core, sent } = recording(({ method, payload }) =>
    method !== "find"
      ? { dryRun: false, results: [] }
      : payload.of.where.ids !== undefined
        ? { projected: payload.of.where.ids.flatMap((i: string) => (i === "no" ? [] : [row(i)])) }
        : payload.page.after === undefined
          ? { projected: [row("a"), row("gone", "deleted")], next: "p2" }
          : { projected: [row("b", "not_found")] },
  );
  const set = { remove: { batch: [{ ref: { _tag: "result", where } }] } };
  const ask = await asks(set, core, forms, "delete");
  expect(ask.form.message).toContain("these 2 downloads");
  expect(ask.form.message).toContain("“Talk b”");
  await run("delete", set, core, accept(ask.state, { trash: "keep" }));
  expect(removals(sent)).toEqual([]);
  await run("delete", set, core, accept(ask.state, { trash: "move" }));
  expect(removals(sent)).toEqual([
    {
      batch: ["a", "b"].map((id) => ({ ref: { _tag: "result", id }, revision: `r-${id}` })),
    },
  ]);

  // By id, as the agent read it; one unknown to the core is its to refuse, and asks nobody.
  const byId = (id: string) => ({ ref: { _tag: "result", id }, revision: "old" });
  sent.length = 0;
  const args = { remove: { batch: [byId("a"), byId("no")] } };
  const one = await asks(args, core, forms, "delete");
  expect(one.form.message).toContain("this download's files");
  await run("delete", args, core, accept(one.state, { trash: "move" }));
  await run("delete", { remove: { batch: [byId("no")] } }, core, forms);
  expect(removals(sent)).toEqual([args.remove, { batch: [byId("no")] }]);

  // A set with no files left to lose asks nobody, and takes none that came since, however many were removed before.
  const old = Array.from({ length: 600 }, (_, n) => row(`${n}`, "deleted"));
  const none = recording(({ method }) =>
    method === "find" ? { projected: old } : { results: [] },
  );
  await run("delete", set, none.core, forms);
  expect(removals(none.sent)).toEqual([{ batch: [] }]);
});

it("refuses a removal of results where the form couldn't say all it takes: with other records, or when the core can't be asked", async () => {
  const task = { ref: { _tag: "task", id: "t1" } };
  const result = { ref: { _tag: "result", id: "r1" } };
  const { core, sent } = recording(({ method }) => {
    if (method === "find") throw new CallFailed({ code: "core_stopped" });
    return {};
  });
  for (const batch of [[task, result], [result]]) {
    const r = await run("delete", { remove: { batch } }, core, forms);
    expect(r.result.isError).toBe(true);
  }
  expect(sent.filter((s) => s.method === "remove")).toEqual([]);
});

describe("Reset Arroxy", () => {
  // Hand-written, modeled on the core's reset (reset.ts),
  // whose downloads list has `downloads` rows.
  const ref = { _tag: "reset_arroxy" };
  const asked = (patch: object) => ({ edit: { batch: [{ ref, patch }] } });
  const list = (downloads: () => number) =>
    recording(({ method, payload }) => {
      const parts = [
        { part: "downloads", count: downloads(), running: 1, unfinished: 0 },
        { part: "sign_ins", count: 2 },
        { part: "profiles", count: 0 },
        { part: "settings", count: 5 },
      ];
      const revision = `r${downloads()}`;
      if (method === "get") return { _tag: "reset_arroxy", ref, revision, parts };
      const covered = payload.batch[0].patch.shown === revision;
      const skipped = covered ? [] : [{ code: "reset_unconfirmed", params: { parts } }];
      return { results: [{ ref, outcome: covered ? "changed" : "refused", skipped }] };
    });
  const everything = asked({
    parts: ["downloads"],
    shown: "r30",
  });

  it("puts every part to the person with its count, whatever yes the agent wrote, resets only what they tick, and asks again when that has grown since", async () => {
    let rows = 30;
    const { core, sent } = list(() => rows);
    const ask = await asks(everything, core, forms, "delete");
    expect(ask.form.message).toMatch(/Downloads list \(30\).*1 running download stops/);
    expect(ask.form.requestedSchema["properties"]).toMatchObject({
      settings: { default: false },
      sign_ins: { default: false },
      downloads: { default: true },
    });
    for (const no of [
      { action: "accept", content: { downloads: false } },
      { action: "decline" },
      { action: "cancel" },
    ] as const)
      await run("delete", everything, core, response(ask.state, no));
    expect(edits(sent)).toEqual([]);

    await run("delete", everything, core, accept(ask.state, { sign_ins: true }));
    expect(patchOf(sent)).toEqual({
      parts: ["sign_ins"],
      shown: "r30",
    });

    rows = 31;
    const again = await asks(everything, core, accept(ask.state, { downloads: true }), "delete");
    expect(again.form.message).toContain("Downloads list (31)");
  });

  it("tells the agent to ask the person where the host shows no form, and resets nothing until it brings their yes", async () => {
    const { core, sent } = list(() => 30);
    const r = await run("delete", asked({ parts: ["downloads"] }), core);
    expect(r.result.structuredContent.askPerson.reset.revision).toBe("r30");
    expect(r.result.structuredContent.askPerson.reset.parts).toContainEqual({
      part: "downloads",
      count: 30,
      running: 1,
      unfinished: 0,
    });
    expect(edits(sent)).toEqual([]);
    await run("delete", asked({ parts: ["downloads"], shown: "r30" }), core);
    expect(edits(sent)).toHaveLength(1);
  });
});

describe("what the adapter tells an agent", () => {
  // The add an agent copies from the instructions or describe's jobs, as JSON
  // after "add " and up to the sentence's comma or end, every one the text shows.
  const adds = (text: string) => {
    const shown = [...text.matchAll(/\badd (\{.*?\})(?=[,.] )/g)];
    expect(shown).toHaveLength(text.match(/\badd \{/g)?.length ?? 0);
    return shown.map((m) => JSON.parse(m[1]!) as { readonly [k: string]: unknown });
  };

  it("shows a plan of a link, in plan's description and describe's jobs, that the core takes", async () => {
    const jobs = (await run("describe", {}, recording().core)).result.structuredContent.jobs;
    const text = [tool("plan").description, ...(jobs as ReadonlyArray<string>)].join("\n");
    const shown = [...text.matchAll(/\bplan (\{.*?\})(?=\.(?:\s|$))/gm)].map(
      (m) => JSON.parse(m[1]!) as { readonly [k: string]: unknown },
    );
    expect(shown).toHaveLength(2);
    for (const args of shown) {
      const r = recording(() => ({ planned: [] }));
      await run("plan", args, r.core);
      expect(Result.isSuccess(decodeStrict(PlanPayload, r.sent[0]!.payload))).toBe(true);
    }
  });

  // An agent that reads only tools/list writes its first call from these words.
  it("says in each tool's schema the forms a structured field takes, by _tag and keys, and a field's values only in words", () => {
    const said = (name: string, key: string) =>
      String((tool(name).inputSchema["properties"] as any)[key].description);
    expect(said("plan", "of")).toContain('"links" {inputs}');
    expect(said("add", "inputs")).toContain('"link" {url, page?}');
    expect(said("get", "ref")).toContain('"task" {id}');
    expect(said("get", "ref")).toContain('"setting" {key}');
    // find's payload is a union of shapes, one per record type: its of names every type's.
    expect(said("find", "of")).toContain('"task" {where} or {id}');
    expect(said("find", "of")).toContain('"add" {where} or {key}');
    expect(said("wait", "ref")).toContain('"add" {where} or {key}');
    // find's fields differ by of's record type: the task's, saying so.
    expect(said("find", "fields")).toMatch(
      /^Depends on `of`'s _tag\. For "task": .*A list, each one of "message"/,
    );
    expect(said("write", "edit")).toContain("{batch, ");
    expect(said("delete", "remove")).toContain("{batch, ");
    for (const t of tools)
      for (const [key, p] of Object.entries(t.inputSchema["properties"] as object)) {
        expect(String((p as any).description), `${t.name}.${key}`).not.toMatch(
          /see describe|describe. says what it takes/,
        );
        // The core is the validator: a host checks enum and const before the core sees the call.
        expect(JSON.stringify(p), `${t.name}.${key}`).not.toMatch(
          /"(enum|const|minimum|exclusiveMinimum)":/,
        );
      }
  });

  it("says what every field of every tool takes, its JSON type and in words, the flags an agent sets included", () => {
    for (const t of tools)
      for (const [key, p] of Object.entries(t.inputSchema["properties"] as object)) {
        expect((p as any).description, `${t.name}.${key}`).toMatch(/\w{3}/);
        // A field without a type is refused by some hosts and models.
        expect((p as any).type ?? (p as any).anyOf, `${t.name}.${key}`).toBeDefined();
      }
    const typeOf = (name: string, key: string) => {
      const { description: _, ...type } = (tool(name).inputSchema["properties"] as any)[key];
      return type;
    };
    expect(typeOf("get", "ref")).toEqual({ type: "object" });
    expect(typeOf("add", "inputs")).toEqual({ type: "array", items: { type: "object" } });
    expect(typeOf("find", "fields")).toEqual({ type: "array", items: { type: "string" } });
    // A host refuses what a field's type leaves out, so a typed size's text is in it.
    expect(typeOf("add", "speedLimit").anyOf).toContainEqual({ type: "string" });
    const said = (name: string, key: string) =>
      String((tool(name).inputSchema["properties"] as any)[key].description);
    expect(said("add", "again")).toMatch(/another copy/);
    expect(said("add", "remember")).toMatch(/site keeps/);
    expect(said("plan", "light")).toMatch(/only what each link is/);
  });

  it("names the values a field takes with their meanings, and wait's timeout in milliseconds up to its cap", () => {
    const prop = (name: string, key: string) => (tool(name).inputSchema["properties"] as any)[key];
    expect(prop("add", "want").description).toContain('"go": Run; "paused": Paused');
    expect(prop("find", "sort").description).toContain('"ended": When ended');
    expect(prop("find", "export").description).toContain('"portable": For another machine');
    expect(prop("wait", "timeout").description).toMatch(/^Milliseconds/);
    expect(prop("wait", "timeout").description).toContain(String(WAIT_LIMIT_MS));
    // The tool's own words stand in for the contract's, whose default isn't this tool's.
    expect(prop("wait", "timeout").description).not.toMatch(/only once settled/);
  });

  it("names, for a record type, the fields its find reads, and shows a find of some, each of which the core takes", async () => {
    const said = async (args: object) =>
      (await run("describe", args as never, recording().core)).result.structuredContent;
    const text = [tool("find").description, ...(await said({})).jobs].join("\n");
    const shown = [...text.matchAll(/\bfind (\{.*?\})(?=,? then\b| does\b)/g)].map((m) =>
      JSON.parse(m[1]!),
    );
    expect(shown).toHaveLength(2);
    const names = (await said({ type: "task" })).find.fields as ReadonlyArray<string>;
    // As a whole download shows them.
    expect(names).toEqual(
      expect.arrayContaining(["message", "state", "steps", "outputs", "result", "notices"]),
    );
    for (const args of [...shown, { of: { _tag: "task", where: {} }, fields: names }]) {
      const r = recording(() => ({ _tag: "projected", projected: [] }));
      await run("find", args, r.core);
      expect(r.sent[0]!.payload.fields.length).toBeGreaterThan(0);
      expect(Result.isSuccess(decodeStrict(FindQuery, r.sent[0]!.payload))).toBe(true);
    }
  });

  it("shows an add, in the server's instructions and in describe's jobs, that the core takes once the add tool sends it", async () => {
    const jobs = (await run("describe", {}, recording().core)).result.structuredContent.jobs;
    const shown = [...adds(instructions), ...adds((jobs as ReadonlyArray<string>).join("\n"))];
    expect(shown).toHaveLength(offInRelease.includes("search") ? 3 : 5);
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
