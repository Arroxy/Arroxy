// The contract-change check (ARCHITECTURE.md, Contract and handshake):
// what breaks an older client, by which way a schema crosses the
// wire, and the check's verdict against the contract a release saved.
// The small schemas are hand-written, in the JSON Schema shape the served
// contract has (packages/contract/src/served.ts).

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { expect, it } from "vitest";
import { contractJsonSchema } from "../packages/contract/src/served.ts";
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

it("finds nothing breaking in the served contract against itself", () => {
  const c = contractJsonSchema();
  expect(breaks(c, structuredClone(c))).toEqual([]);
});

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

it("lets the core send an optional new field, a new value and a new tagged union member, and stop sending an optional field", () => {
  expect(sends(obj({ id: str }), obj({ id: str, size: str }, ["id"]))).toEqual([]);
  expect(sends(obj({ s: values("a") }), obj({ s: values("a", "b") }))).toEqual([]);
  expect(
    sends({ anyOf: [tagged("done")] }, { anyOf: [tagged("done"), tagged("seeding")] }),
  ).toEqual([]);
  expect(sends(obj({ id: str, size: str }, ["id"]), obj({ id: str }))).toEqual([]);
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

it("lets the core accept an optional new field and a new value, and an integer bound written either way", () => {
  expect(accepts(obj({ ref: str }), obj({ ref: str, at: str }, ["ref"]))).toEqual([]);
  expect(accepts(obj({ s: values("a") }), obj({ s: values("a", "b") }))).toEqual([]);
  // Past 0 is from 1 for an integer, either side of the wire.
  const n = (bound: Json) => obj({ n: { type: "integer", ...bound } });
  for (const way of [accepts, sends]) {
    expect(way(n({ minimum: 1 }), n({ exclusiveMinimum: 0 }))).toEqual([]);
    expect(way(n({ exclusiveMinimum: 0 }), n({ minimum: 1 }))).toEqual([]);
    expect(way(n({ maximum: 9 }), n({ exclusiveMaximum: 10 }))).toEqual([]);
    expect(way(n({ exclusiveMaximum: 10 }), n({ maximum: 9 }))).toEqual([]);
  }
});

it("reads string values as one set whichever union members hold them, so moving a value into a member of its own breaks nothing and dropping one still does", () => {
  const old = { $defs: { Old: values("b", "c") } };
  const split = { anyOf: [values("a"), { $ref: "#/$defs/Old" }] };
  const was = doc(obj({ s: values("a", "b", "c") }), obj({}));
  expect(breaks(was, doc(obj({ s: split }), obj({}), old))).toEqual([]);
  // The same on the way out of the core, and back.
  expect(
    breaks(doc(obj({}), obj({ s: values("a", "b", "c") })), doc(obj({}), obj({ s: split }), old)),
  ).toEqual([]);
  expect(breaks(doc(obj({ s: split }), obj({}), old), was)).toEqual([]);
  // A value that is in no member now is still one the core no longer accepts.
  expect(breaks(was, doc(obj({ s: { anyOf: [values("a"), values("b")] } }), obj({})))).toEqual([
    'methods.get.payload.s: no longer accepts "c"',
  ]);
  // A member that takes any string keeps its place beside the values.
  expect(
    breaks(
      doc(obj({ s: { anyOf: [values("a"), str] } }), obj({})),
      doc(obj({ s: { anyOf: [values("a", "b"), str] } }), obj({})),
    ),
  ).toEqual([]);
});

it("breaks on a change inside a definition an allOf of several members names, and on a member added or dropped", () => {
  // An allOf with two real members, the second a definition that loses a value.
  const both = { allOf: [obj({ id: str }, []), { $ref: "#/$defs/Mode" }] };
  const mode = (...v: Array<string>) => ({ $defs: { Mode: obj({ mode: values(...v) }, []) } });
  expect(
    breaks(
      doc(obj({ m: both }), obj({}), mode("a", "b")),
      doc(obj({ m: both }), obj({}), mode("a")),
    ),
  ).toEqual(['methods.get.payload.m & 2 > Mode.mode: no longer accepts "b"']);
  expect(
    breaks(
      doc(obj({ m: both }), obj({}), mode("a")),
      doc(obj({ m: both }), obj({}), mode("a", "b")),
    ),
  ).toEqual([]);
  expect(accepts(obj({ m: both }), obj({ m: { allOf: [obj({ id: str }, [])] } }))).toEqual([
    "methods.get.payload.m: allOf changed",
  ]);
});

it("reads through a definition wrapped with a description, and keys union members by their tag, never their definition's name", () => {
  // As the served contract wraps a described `$ref` (Theme, SignInMode).
  const wrapped = { allOf: [{ $ref: "#/$defs/Theme" }], description: "The app's look" };
  const theme = (...v: Array<string>) => ({ $defs: { Theme: values(...v) } });
  expect(
    breaks(
      doc(obj({ theme: wrapped }), obj({}), theme("light", "dark")),
      doc(obj({ theme: wrapped }), obj({}), theme("light")),
    ),
  ).toEqual(['methods.get.payload.theme > Theme: no longer accepts "dark"']);
  // The same member under another definition's name, a field dropped.
  const member = (name: string, fields: Json) => ({
    $defs: { [name]: tagged("link", fields) },
  });
  expect(
    breaks(
      doc(
        obj({}),
        { anyOf: [{ $ref: "#/$defs/Link" }, tagged("file")] },
        member("Link", { url: str }),
      ),
      doc(obj({}), { anyOf: [{ $ref: "#/$defs/Url" }, tagged("file")] }, member("Url", {})),
    ),
  ).toEqual(["methods.get.answer | tag link: no longer sends url"]);
  expect(
    breaks(
      doc({ anyOf: [{ $ref: "#/$defs/Link" }, tagged("file")] }, obj({}), member("Link", {})),
      doc({ anyOf: [{ $ref: "#/$defs/Url" }, tagged("file")] }, obj({}), member("Url", {})),
    ),
  ).toEqual([]);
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

it("holds the refusal to what the core sends and the choices to what it accepts", () => {
  expect(
    breaks(
      doc(obj({}), obj({}), { refusal: obj({ code: str, path: str }) }),
      doc(obj({}), obj({}), { refusal: obj({ code: str }) }),
    ),
  ).toEqual(["refusal: no longer sends path"]);
  expect(
    breaks(
      doc(obj({}), obj({}), { choices: obj({ kind: values("video", "audio") }, []) }),
      doc(obj({}), obj({}), { choices: obj({ kind: values("video") }, []) }),
    ),
  ).toEqual(['choices.kind: no longer accepts "audio"']);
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
    "methods.get.answer > AnyRecord | tag task.state > TaskStateForm | tag done: no longer sends ended",
  ]);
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

it("loads the contract and version it saved, and nothing where none was saved", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "contract-check-"));
  try {
    const file = path.join(dir, "released.json");
    expect(load(file)).toBeUndefined();
    const contract = contractJsonSchema();
    save(file, { version: 3, contract });
    expect(load(file)).toEqual({ version: 3, contract });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

it("lets a release build only on the contract and version released.json saved", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "contract-check-"));
  try {
    const file = path.join(dir, "released.json");
    const contract = contractJsonSchema();
    expect(unreleased(load(file), contract, 3)).toMatch(/^No contract is saved/);
    save(file, { version: 3, contract });
    expect(unreleased(load(file), contract, 3)).toBeUndefined();
    expect(unreleased(load(file), contract, 4)).toMatch(/version 3, this commit's is 4/);
    const other = { ...contract, title: "another" };
    expect(unreleased(load(file), other, 3)).toMatch(/another contract/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
