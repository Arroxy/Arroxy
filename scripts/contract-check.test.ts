// The contract-change check (ARCHITECTURE.md, Contract and handshake):
// what breaks an older client, by which way a schema crosses the
// wire, and the check's verdict against the contract a release saved.
// The small schemas are hand-written, in the JSON Schema shape the served
// contract has (packages/contract/src/served.ts).

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { expect, it } from "vitest";
import { contractJsonSchema, served } from "../packages/contract/src/served.ts";
import { pnpmSync } from "./launch.ts";
import { breaks, load, save, unreleased, verdict } from "./contract-check.ts";

type Json = { readonly [k: string]: unknown };
const obj = (properties: Json, required = Object.keys(properties)): Json => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});
const str = { type: "string" };
const values = (...v: Array<string>) => ({ type: "string", enum: v });
const tagged = (tag: string, fields: Json = {}) => obj({ _tag: values(tag), ...fields });
const one = { type: "boolean", enum: [false] };
// A contract with one method, `get`, its payload and its answer, and the
// refusal and choices every contract serves.
const doc = (
  payload: Json,
  answer: Json,
  o: {
    readonly $defs?: Json;
    readonly refusal?: Json;
    readonly choices?: Json;
    readonly stream?: Json;
  } = {},
): Json => ({
  type: "object",
  properties: {
    methods: {
      type: "object",
      properties: { get: obj({ payload, answer, stream: o.stream ?? one }) },
    },
    refusal: o.refusal ?? obj({}),
    choices: o.choices ?? obj({}),
  },
  $defs: o.$defs ?? {},
});
const sends = (before: Json, after: Json) => breaks(doc(obj({}), before), doc(obj({}), after));
const accepts = (before: Json, after: Json) => breaks(doc(before, obj({})), doc(after, obj({})));

it("breaks on what the core sends when a field goes, may be left out or is new and required, a type widens or a bound loosens", () => {
  const before = obj({ id: str, title: str, n: { type: "integer", maximum: 10 } });
  const with_ = (o: Json) => ({
    ...before,
    properties: { ...(before["properties"] as Json), ...o },
  });
  expect(sends(before, obj({ id: str, n: { type: "integer", maximum: 10 } }))).toEqual([
    "methods.get.answer: no longer sends title",
  ]);
  expect(sends(before, { ...before, required: ["id", "n"] })).toEqual([
    "methods.get.answer: title may now be left out",
  ]);
  expect(
    sends(before, obj({ id: str, title: str, n: { type: "integer", maximum: 10 }, size: str })),
  ).toEqual(["methods.get.answer: sends a new required size"]);
  expect(sends(before, with_({ id: { type: ["string", "number"] } }))).toEqual([
    "methods.get.answer.id: may now send number",
  ]);
  expect(sends(before, with_({ title: { anyOf: [str, { type: "null" }] } }))).toEqual([
    "methods.get.answer.title: may now send type null",
  ]);
  expect(sends(before, with_({ n: { type: "integer" } }))).toEqual([
    "methods.get.answer.n: upper bound 10 → none",
  ]);
});

it("breaks on what the core accepts when a field, value, type or union member goes, a field becomes required, a bound narrows or a map closes", () => {
  const before = obj({ ref: str, limit: { type: "integer", minimum: 1 } }, ["ref"]);
  expect(accepts(before, obj({ ref: str }))).toEqual([
    "methods.get.payload: no longer accepts limit",
  ]);
  expect(accepts(before, obj({ ref: str, limit: { type: "integer", minimum: 1 } }))).toEqual([
    "methods.get.payload: limit is now required",
  ]);
  expect(
    accepts(
      before,
      obj({ ref: str, limit: { type: "integer", minimum: 1 }, at: str }, ["ref", "at"]),
    ),
  ).toEqual(["methods.get.payload: newly requires at"]);
  expect(accepts(obj({ s: values("a", "b") }), obj({ s: values("a") }))).toEqual([
    'methods.get.payload.s: no longer accepts "b"',
  ]);
  expect(accepts(obj({ n: { type: ["string", "integer"] } }), obj({ n: str }))).toEqual([
    "methods.get.payload.n: no longer accepts integer",
  ]);
  expect(accepts(obj({ file: str }), obj({ file: values("a", "b") }))).toEqual([
    'methods.get.payload.file: now accepts only "a", "b"',
  ]);
  expect(accepts({ anyOf: [tagged("link"), tagged("file")] }, { anyOf: [tagged("link")] })).toEqual(
    ["methods.get.payload: no longer accepts tag file"],
  );
  expect(
    accepts(before, obj({ ref: str, limit: { type: "integer", minimum: 5 } }, ["ref"])),
  ).toEqual(["methods.get.payload.limit: lower bound 1 → 5"]);
  expect(
    accepts(
      { type: "object", properties: {}, additionalProperties: str },
      { type: "object", properties: {}, additionalProperties: false },
    ),
  ).toEqual(["methods.get.payload: no longer accepts keys it doesn't name"]);
});

it("lets the core send a new code among those a union tells apart by code, wherever it is listed, and still breaks when one's params change", () => {
  const coded = (code: string, params: Json) => obj({ code: values(code), params: obj(params) });
  const before = { anyOf: [coded("paused", {}), coded("moved", { path: str })] };
  const added = coded("asks", { version: str });
  expect(
    sends(before, { anyOf: [coded("paused", {}), added, coded("moved", { path: str })] }),
  ).toEqual([]);
  expect(sends(before, { anyOf: [added, coded("paused", {}), coded("moved", {})] })).toEqual([
    "methods.get.answer | code moved.params: no longer sends path",
  ]);
});

it("lets an edit take a new setting, wherever it is listed, and still breaks when another setting goes, is renamed or takes less, one added or not", () => {
  const setting = (key: string, value: Json) =>
    obj({ ref: obj({ _tag: values("setting"), key: values(key) }), patch: obj({ value }) });
  const site = obj({ ref: obj({ _tag: values("site"), site: str }), patch: obj({ profile: str }) });
  const sound = setting("sound", str);
  const theme = setting("theme", { type: ["string", "null"] });
  const added = setting("pins", { type: "array", items: str });
  const before = { anyOf: [sound, theme, site] };
  for (const more of [[], [added]]) {
    const same = { anyOf: [sound, ...more, theme, site] };
    expect(accepts(before, same)).toEqual([]);
    expect(sends(before, same)).toEqual([]);
    expect(accepts(before, { anyOf: [...more, sound, site] })).toEqual([
      "methods.get.payload: no longer accepts edits setting theme",
    ]);
    expect(accepts(before, { anyOf: [sound, ...more, setting("look", theme), site] })).toEqual([
      "methods.get.payload: no longer accepts edits setting theme",
    ]);
    expect(accepts(before, { anyOf: [...more, sound, setting("theme", str), site] })).toEqual([
      "methods.get.payload | edits setting theme.patch.value: no longer accepts null",
    ]);
  }
  expect(accepts(before, { anyOf: [added, sound, theme] })).toEqual([
    "methods.get.payload: no longer accepts edits site",
  ]);
});

it("lets the core send a new setting's record, wherever it is listed, and still breaks when another setting's value widens", () => {
  const record = (key: string, value: Json) =>
    obj({
      _tag: values("setting"),
      ref: obj({ _tag: values("setting"), key: values(key) }),
      spec: obj({ value }),
    });
  const before = { anyOf: [record("limit", { type: "integer" }), record("theme", str)] };
  const added = record("pins", { type: "array", items: str });
  expect(sends(before, { anyOf: [added, ...before.anyOf] })).toEqual([]);
  expect(
    sends(before, {
      anyOf: [before.anyOf[0], added, record("theme", { type: ["string", "null"] })],
    }),
  ).toEqual(["methods.get.answer | tag setting theme.spec.value: may now send null"]);
});

it("breaks when a method goes or its stream flag changes, and on any change to a keyword it doesn't read", () => {
  const before = doc(obj({}), obj({})) as { properties: { methods: { properties: Json } } };
  const none = structuredClone(before);
  none.properties.methods.properties = {};
  expect(breaks(before as unknown as Json, none as unknown as Json)).toEqual([
    "methods.get: removed",
  ]);
  expect(
    breaks(
      doc(obj({}), obj({})),
      doc(obj({}), obj({}), { stream: { type: "boolean", enum: [true] } }),
    ),
  ).toEqual(["methods.get: its stream flag changed"]);
  expect(accepts(obj({ s: str }), obj({ s: { type: "string", minLength: 1 } }))).toEqual([
    "methods.get.payload.s: minLength changed",
  ]);
});

it("lets a text become a site's and a free value a ref, and breaks when either is no longer marked so", () => {
  const ref = { type: "object", "x-ref": true };
  expect(sends(obj({ of: { type: "object" } }), obj({ of: ref }))).toEqual([]);
  expect(sends(obj({ of: ref }), obj({ of: { type: "object" } }))).toEqual([
    "methods.get.answer.of: x-ref changed",
  ]);
  const site = { ...str, "x-site-text": true };
  expect(sends(obj({ id: str }), obj({ id: site }))).toEqual([]);
  expect(sends(obj({ id: site }), obj({ id: str }))).toEqual([
    "methods.get.answer.id: x-site-text changed",
  ]);
});

it("names a break inside the served contract by the definitions it sits in", () => {
  const before = contractJsonSchema();
  const after = structuredClone(before) as {
    $defs: { TaskStateForm: { anyOf: Array<{ properties: Json; required: Array<string> }> } };
  };
  const done = after.$defs.TaskStateForm.anyOf.find(
    (m) => (m.properties["_tag"] as { enum: Array<string> }).enum[0] === "done",
  )!;
  delete (done.properties as { ended?: unknown }).ended;
  done.required = done.required.filter((k) => k !== "ended");
  expect(breaks(before, after as unknown as Json)).toEqual([
    "methods.get.answer > GetAnswer | tag task.state > TaskStateForm | tag done: no longer sends ended",
  ]);
});

it("lets what a release turned off change or go, and breaks when one turns off what the last one served", () => {
  const parts = (off: Parameters<typeof served>[0]) => served(off).jsonSchema;
  const gone = parts(["library", "transcripts"]);
  expect(breaks(gone, gone)).toEqual([]);
  expect(breaks(gone, parts(["library"]))).toEqual([]);
  expect(breaks(parts(["library"]), gone).join()).toContain("extras.transcript");
});

it("holds nothing until a release is saved, then refuses a breaking change unless the version is bumped, and refuses a version below the release's", () => {
  const v1 = doc(obj({}), obj({ id: str, title: str }));
  const broken = doc(obj({}), obj({ id: str }));
  expect(verdict(undefined, broken, 1).ok).toBe(true);
  expect(verdict({ version: 1, contract: v1 }, v1, 1).ok).toBe(true);
  const refused = verdict({ version: 1, contract: v1 }, broken, 1);
  expect(refused.ok).toBe(false);
  expect(refused.lines).toContain("  methods.get.answer: no longer sends title");
  expect(verdict({ version: 1, contract: v1 }, broken, 2).ok).toBe(true);
  expect(verdict({ version: 2, contract: v1 }, v1, 1).ok).toBe(false);
});

it("lets a release build only on the contract and version released.json saved", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "contract-check-"));
  try {
    const file = path.join(dir, "released.json");
    const contract = contractJsonSchema();
    expect(unreleased(load(file), contract, 3)).toMatch(/^No contract is saved/);
    await save(file, { version: 3, contract });
    expect(unreleased(load(file), contract, 3)).toBeUndefined();
    expect(unreleased(load(file), contract, 4)).toMatch(/version 3, this commit's is 4/);
    const other = { ...contract, title: "another" };
    expect(unreleased(load(file), other, 3)).toMatch(/another contract/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

it("saves released.json as the format check wants it, so the commit that saves it passes", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "contract-check-"));
  try {
    const file = path.join(dir, "released.json");
    await save(file, { version: 3, contract: contractJsonSchema() });
    const root = path.join(import.meta.dirname, "..");
    expect(pnpmSync(["exec", "oxfmt", "--check", file], root).status).toBe(0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
