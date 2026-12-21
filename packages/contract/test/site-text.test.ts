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
