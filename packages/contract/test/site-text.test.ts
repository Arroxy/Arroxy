// What an agent is told about a string (ARCHITECTURE.md, Contract and
// handshake, "Every string the core sends"): a site's text is marked in the
// served schema, and no string the core sends is left undecided.

import { Schema, type SchemaAST } from "effect";
import { expect, test } from "vitest";
import { methods, Refusal } from "../src/calls.ts";
import { Layer } from "../src/choices.ts";
import { catalog, coded } from "../src/codes.ts";
import { enumOf, OwnText, SiteText } from "../src/codec.ts";
import { markOf, unmarked } from "../src/marks.ts";
import { served } from "../src/served.ts";

type Node = { readonly [k: string]: unknown };
type Objects = {
  readonly propertySignatures: ReadonlyArray<{
    readonly name: string;
    readonly type: SchemaAST.AST;
  }>;
};

test("every string the core sends is marked a site's text or the core's own", () => {
  const sent: ReadonlyArray<readonly [string, Schema.Top]> = [
    ...Object.entries(methods).map(([name, m]) => [name, m.success.strict] as const),
    ["refusal", Refusal.strict],
    ["choices", Layer.strict],
    ...Object.entries(catalog).flatMap(([kind, table]) =>
      Object.entries(
        table as { readonly [code: string]: { readonly params: Schema.Struct.Fields } },
      ).map(([code, entry]) => [`${kind}.${code}`, Schema.Struct(entry.params)] as const),
    ),
  ];
  expect(sent.flatMap(([name, schema]) => unmarked(schema, name))).toEqual([]);
});

// What a person pastes or a site names reaches an agent as data, so these
// are the fields a reader of the served schema must be able to tell.
const defs = (served().jsonSchema as { readonly $defs: { readonly [k: string]: Node } }).$defs;
const prop = (def: string, ...path: Array<string>) =>
  path.reduce<Node | undefined>(
    (n, k) =>
      n === undefined ? undefined : (((n["properties"] ?? n["items"]) as Node)?.[k] as Node),
    defs[def],
  );

test("the served schema marks the text a site wrote and nothing the core named itself", () => {
  const titles: ReadonlyArray<readonly [string, ReadonlyArray<string>]> = [
    ["TaskSummary", ["title"]],
    ["TaskSummary", ["by"]],
    ["TaskSummary", ["link"]],
    ["Catalog", ["title"]],
    ["Catalog", ["uploader"]],
  ];
  expect(titles.map(([d, p]) => prop(d, ...p)?.["x-site-text"])).toEqual(titles.map(() => true));
  // An answer to `wait` names the tasks that need a person by their title and message.
  expect(JSON.stringify(defs["WaitAnswer"] ?? served().jsonSchema)).toMatch(
    /"onPerson".*"title":\{[^}]*"x-site-text":true/,
  );
  // A chapter's title sits inside an array, so it is found by its text.
  expect(JSON.stringify(defs["Offer"])).toMatch(/"chapters".*"title":\{[^}]*"x-site-text":true/);
  // The core's own words and keys stay bare, so an agent can tell them apart.
  expect(prop("TaskSummary", "list", "kind")?.["x-site-text"]).toBeUndefined();
  expect(JSON.stringify(served().jsonSchema)).not.toContain("x-own-text");
});

test("the served code catalog marks a code's site-text params too", () => {
  const taken = served().codes.find((c) => c.code === "name_taken");
  expect(JSON.stringify(taken?.params)).toContain('"x-site-text":true');
  const unmarkedParam = served().codes.find((c) => c.code === "not_found");
  expect(JSON.stringify(unmarkedParam?.params)).not.toContain("x-site-text");
});

test("a coded message is a site's text exactly when one of its params can be", () => {
  const table = {
    titled: { message: "{title} is gone", params: { title: SiteText } },
    plain: { message: "Done in {tool}", params: { tool: OwnText } },
  };
  const def = coded(
    "TestCode",
    table,
    enumOf("TestCode", { titled: "{title} is gone", plain: "Done in {tool}" }),
  );
  const members = (def.strict.ast as unknown as { readonly types: ReadonlyArray<Objects> }).types;
  const messages = members.map((m) =>
    markOf(m.propertySignatures.find((p) => p.name === "message")!.type),
  );
  expect(messages).toEqual(["site", "own"]);
});
