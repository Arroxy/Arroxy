// The eight tools over the contract's calls: `describe`, `plan`, `add`,
// `get`, `find`, `wait`, `write` and `delete`.  The same eight for every
// core of this contract version, so a host lists them with no core running
// and caches them: a feature that adds fields, refs or actions adds no tool.
// A tool holds no product rule.  It sends the call the agent composed or the
// action's call the core composed, and the core is the validator; the one
// choice an agent makes is whether a write destroys, and `write` holds it to
// that choice by sending `noDelete`, which the core refuses any part of that
// would delete something that can't come back (ARCHITECTURE.md, Agents).

import { readSchema, type SchemaView } from "@arroxy/client/schema";
import { forward } from "@arroxy/contract/decode";
import { catalog } from "@arroxy/contract/codes";
import { served } from "@arroxy/contract/served";
import type { CallToolResult, ToolAnnotations } from "@modelcontextprotocol/server";
import { CallFailed, type Core } from "./core.ts";
import { describeCode, describeType, index } from "./describe.ts";
import { shallow } from "./schemas.ts";
import { RESULT_LIMIT, WAIT_LIMIT_MS } from "./limits.ts";
import { answerOf, unwrap, wrap } from "./untrusted.ts";
import { Ask, type Host, waitRun } from "./wait.ts";

export { Ask, type Host, RESULT_LIMIT, WAIT_LIMIT_MS };

type Obj = { readonly [k: string]: unknown };

/** Records a `find` lists when its call names no page size. */
const PAGE = 10;

export interface Tool {
  readonly name: string;
  readonly description: string;
  readonly annotations: ToolAnnotations;
  readonly inputSchema: { readonly [k: string]: unknown };
  /** Its answer, or a form for the host to show the person (only `wait` asks). */
  readonly run: (args: Obj, core: Core, host: Host) => Promise<Obj | Ask>;
}

/** What a tool says to the agent when its input is no call. */
class Bad extends Error {}

const object = (v: unknown, what: string): Obj => {
  if (typeof v !== "object" || v === null || Array.isArray(v))
    throw new Bad(`${what} must be an object`);
  return v as Obj;
};

// ---- describe

let schemaView: SchemaView | undefined;
// The served schema this adapter ships with, read once: `describe` answers
// with no core, from the contract version this adapter was built with.
const schema = (): SchemaView => (schemaView ??= readSchema(served() as never));

/**
 * The add the server's instructions and describe's jobs show an agent,
 * written as add takes it, so an agent that copies it is never refused.
 */
export const ADD_EXAMPLE = JSON.stringify({
  key: "any-key-of-yours",
  inputs: [{ _tag: "link", url: "https://example.com/watch?v=1" }],
});

const JOBS = [
  `Download a link or a playlist: add ${ADD_EXAMPLE}, then wait {ref} until it settles.`,
  "Answer what a download asks: get its task, then write the question's answer action with its slots filled.",
  "Find out why something is stuck or failed: find tasks, or get one task.",
  "Fix what holds many downloads at once: get the queue and read its troubles, each a hold or failure about one site, tool or folder with how many it holds; find a trouble's of, then write the fix action that set offers, which reaches every download in it. Retry all failed is the queue's own retry action.",
  "Pause and resume: get the task, then write the action it offers.",
  "Find a file: get a task or find tasks, and read where its files are.",
];

const describeTool: Tool = {
  name: "describe",
  description:
    "Describe what Arroxy can do: the kinds of records (downloads, playlists, profiles, settings), their filters, fields and actions, the choices a download takes, and what a code means.",
  annotations: { readOnlyHint: true, openWorldHint: false },
  inputSchema: {
    type: "object",
    properties: {
      type: { type: "string", description: "A record type, or `choices`." },
      path: {
        type: "array",
        items: { type: "string" },
        description:
          "With `type`, narrows to one part: `filters`, `fields` or `actions`, then its key, then its parts.",
      },
      code: { type: "string", description: "A code an answer named, to read its words." },
    },
    required: [],
  },
  run: async (args) => {
    const view = schema();
    if (typeof args["code"] === "string") {
      const code = describeCode(view, args["code"], [...Object.keys(catalog), "value", "choice"]);
      if (typeof code["error"] === "string") throw new Bad(code["error"]);
      return code;
    }
    if (typeof args["type"] !== "string") return { ...index(view), jobs: JOBS };
    const path = args["path"];
    if (path !== undefined && !(Array.isArray(path) && path.every((p) => typeof p === "string")))
      throw new Bad("path must be a list of words");
    const found = describeType(view, args["type"], path as ReadonlyArray<string> | undefined);
    // A typo is no answer: the agent reads what it may name instead.
    if (typeof found["error"] === "string")
      throw new Bad(
        `${found["error"]}${Array.isArray(found["allowed"]) ? `: ${found["allowed"].join(", ")}` : ""}`,
      );
    return found;
  },
};

// ---- the reads

const answer = async (
  core: Core,
  method: string,
  payload: Obj,
  signal?: AbortSignal,
): Promise<Obj> => {
  const a = await core.call(method, payload, signal);
  // A site's text reaches the agent marked as data (`untrusted.ts`).
  const w = wrap(a, answerOf(method));
  return typeof w === "object" && w !== null && !Array.isArray(w) ? (w as Obj) : { value: w };
};

const read = (
  name: string,
  method: string,
  description: string,
  o: { readonly required?: ReadonlyArray<string> } = {},
): Tool => ({
  name,
  description,
  annotations: { readOnlyHint: true, openWorldHint: false },
  inputSchema: shallow(method, o),
  run: (args, core, host) => answer(core, method, args, host.signal),
});

const plan: Tool = read(
  "plan",
  "plan",
  "Read what links are and what adding them would download, without adding anything: a dry run of add for a link, a video, a playlist or a channel.",
);

// The schema is `describe`'s, never a result: it is 930 KB.
const get: Tool = {
  ...read(
    "get",
    "get",
    "Get one record: a download's state, why it waits, is stuck or failed, its question, its notices and the actions that apply now.",
  ),
  run: async (args, core, { signal }) => {
    const ref = args["ref"];
    if (typeof ref === "object" && ref !== null && (ref as Obj)["_tag"] === "schema")
      throw new Bad("the schema is too big to read whole: call describe");
    return answer(core, "get", args, signal);
  },
};

// A page of records that fits one result, by its size, never cut: when the
// answer is over the limit, the same page is asked again at half its size.
const find: Tool = {
  ...read(
    "find",
    "find",
    "Find a page of records by any filter, with counts by group: which downloads are stuck, failed, done, added since, or from which site; the queue, the library, profiles and settings. A record too big for one result is read in parts: name a part of a field by a dotted path in fields, such as state.question.prompts.",
  ),
  run: async (args, core, { signal }) => {
    // The schema's own query takes no page; every record's does.
    const of = args["of"] as Obj | undefined;
    if (of?.["_tag"] === "schema") return answer(core, "find", args, signal);
    const page = (args["page"] ?? {}) as Obj;
    // A limit that is no number goes to the core as it is, which refuses it.
    if (page["limit"] !== undefined && typeof page["limit"] !== "number")
      return answer(core, "find", args, signal);
    let limit = typeof page["limit"] === "number" ? Math.min(page["limit"], 50) : PAGE;
    for (;;) {
      const a = await answer(core, "find", { ...args, page: { ...page, limit } }, signal);
      if (limit === 1 || JSON.stringify(a).length <= RESULT_LIMIT) return a;
      // A last page holds fewer records than its limit: halve what it holds.
      const held = Array.isArray(a["records"]) ? a["records"].length : limit;
      if (held <= 1) return a;
      limit = Math.max(1, Math.floor(Math.min(limit, held) / 2));
    }
  },
};

// A wait never outlives a host's tool timeout, names the next call, and
// asks the person a question where the host shows forms (`wait.ts`).
const wait: Tool = {
  ...read(
    "wait",
    "wait",
    "Wait for a download, or for the downloads of an add, to settle: done, failed or asking you something. Returns within 50 seconds, settled or not, naming the next call.",
    { required: ["ref"] },
  ),
  run: waitRun,
};

// ---- the writes

const add: Tool = {
  name: "add",
  description:
    "Download links: add one or more links, or a playlist or channel, to Arroxy's queue. A key is required, so a retried call never adds twice. A big add answers its first tasks, and made.of lists all of them through find.",
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: true,
  },
  inputSchema: shallow("add", { required: ["key"] }),
  // The answer of an add can't be asked again, so the page is asked for in
  // the call: a task list past one result would be the agent's only refs.
  run: (args, core, { signal }) => {
    const page = (args["page"] ?? {}) as Obj;
    // A limit that is no number goes to the core as it is, which refuses it.
    if (page["limit"] !== undefined && typeof page["limit"] !== "number")
      return answer(core, "add", args, signal);
    const limit = typeof page["limit"] === "number" ? Math.min(page["limit"], 50) : PAGE;
    return answer(core, "add", { ...args, page: { limit } }, signal);
  },
};

const FILL = {
  type: "array",
  description:
    "A value for each slot the action named: [{at, value}], `at` being the slot's own path.",
  items: {
    type: "object",
    properties: { at: { type: "array", items: { type: ["string", "integer"] } }, value: {} },
    required: ["at", "value"],
  },
} as const;

/** The one call a write or a delete sends, from what the agent gave. */
const composed = (args: Obj, destroys: boolean): { method: string; payload: Obj } => {
  const given = (["call", "edit", "remove"] as const).filter((k) => args[k] !== undefined);
  if (given.length !== 1)
    throw new Bad(
      destroys
        ? "give exactly one of call (with fill), edit or remove"
        : "give exactly one of call (with fill) or edit",
    );
  const which = given[0]!;
  if (which === "remove" && !destroys)
    throw new Bad("a remove deletes: send it through the delete tool");
  if (which === "call") {
    const fill = args["fill"] ?? [];
    if (
      !Array.isArray(fill) ||
      !fill.every(
        (f) =>
          typeof f === "object" && f !== null && Array.isArray((f as Obj)["at"]) && "value" in f,
      )
    )
      throw new Bad("fill must be a list of {at, value}");
    const sent = forward(object(args["call"], "call") as never, fill as never);
    return { method: sent.method, payload: sent.payload as Obj };
  }
  if (args["fill"] !== undefined) throw new Bad("fill goes with call");
  return { method: which, payload: object(args[which], which) };
};

// The size the core skipped a write for, until the person says yes (`size_unconfirmed`).
const sizeSkip = (report: Obj): unknown =>
  ((report["results"] as ReadonlyArray<Obj> | undefined) ?? [])
    .flatMap((r) => (r["skipped"] as ReadonlyArray<Obj> | undefined) ?? [])
    .find((s) => s["code"] === "size_unconfirmed")?.["params"];

const writes =
  (destroys: boolean): Tool["run"] =>
  async (args, core, { signal }) => {
    const { method, payload } = composed(args, destroys);
    // The core refuses a whole call, naming each ref, when any part of it
    // deletes something that can't come back: an additive tool can't destroy.
    const guarded =
      !destroys && (method === "edit" || method === "remove")
        ? { ...payload, noDelete: true }
        : payload;
    // A record's offered add, such as a channel's videos, is still an add,
    // whose answer can't be asked again: its tasks are asked for a page at a
    // time, as the add tool asks.
    const sent = method === "add" ? { ...guarded, page: { limit: PAGE } } : guarded;
    const report = await answer(core, method, sent, signal);
    // Past 1,000 downloads, or an unknown number, the yes is the person's,
    // never the agent's: the size to put to them, as data.
    const size = sizeSkip(report);
    return size === undefined ? report : { ...report, askPerson: { sizeOk: size } };
  };

const write: Tool = {
  name: "write",
  description:
    "Do what a record offers or change what you may change: pause, resume, retry, a fix or a question's answer, settings, profiles, your defaults, a download's choices. Never deletes: use delete for that.",
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  },
  inputSchema: {
    type: "object",
    properties: {
      call: { type: "object", description: "An action's call, exactly as the record offered it." },
      fill: FILL,
      edit: { type: "object", description: "An edit's payload: see describe." },
    },
    required: [],
  },
  run: writes(false),
};

const del: Tool = {
  name: "delete",
  description:
    "Delete what can't come back: cancel a download and its partial files, remove a record, a sign-in's cookies, a result's files. Your agent host asks first.",
  annotations: {
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: false,
    openWorldHint: true,
  },
  inputSchema: {
    type: "object",
    properties: {
      call: { type: "object", description: "An action's call, exactly as the record offered it." },
      fill: FILL,
      edit: { type: "object", description: "An edit's payload: see describe." },
      remove: { type: "object", description: "A remove's payload: see describe." },
    },
    required: [],
  },
  run: writes(true),
};

/** The eight tools, in the order a host lists them. */
export const tools: ReadonlyArray<Tool> = [describeTool, plan, add, get, find, wait, write, del];

// ---- results

const result = (value: Obj, isError: boolean): CallToolResult => ({
  content: [{ type: "text", text: JSON.stringify(value) }],
  structuredContent: value as { [k: string]: unknown },
  ...(isError ? { isError: true } : {}),
});

/**
 * Runs `tool`: its answer as JSON in `structuredContent` and in one text
 * block; a core's refusal as the core sent it, and a failure as a code with
 * its words, both marked as errors, so the agent reads what to change; a
 * form for the person (`Ask`) as the tool gave it, for the server to send.
 */
export const call = async (
  tool: Tool,
  args: Obj,
  core: Core,
  host: Host = {},
): Promise<{ readonly result: CallToolResult | Ask; readonly outdated: boolean }> => {
  try {
    const answered = await tool.run(unwrap(args) as Obj, core, host);
    if (answered instanceof Ask) return { result: answered, outdated: false };
    // A result no page size can shrink (one record over the limit) is said, never cut by a host.
    // Only a read: an add or a write has taken effect, and its answer is the agent's only refs to it.
    if (tool.annotations.readOnlyHint === true && JSON.stringify(answered).length > RESULT_LIMIT)
      return {
        result: result(
          {
            code: "too_big",
            message: `This answer is over ${RESULT_LIMIT} characters, more than one result holds, and can't be made smaller: ask for a narrower record, or a part of it by a dotted path in find's fields, such as state.question.prompts.`,
          },
          true,
        ),
        outdated: false,
      };
    return { result: result(answered, false), outdated: false };
  } catch (e) {
    if (e instanceof CallFailed) return { result: result(e.body, true), outdated: e.outdated };
    if (e instanceof Bad)
      return { result: result({ code: "bad_input", message: e.message }, true), outdated: false };
    throw e;
  }
};
