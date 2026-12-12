// A tool's input schema, shallow by design: the whole contract as JSON
// Schema is 930 KB, so a tool names its top-level fields and says where to
// read the rest (`describe`).  The core is the validator and refuses a bad
// payload naming each bad path and what it allows, which is the error an
// agent learns from; no tool checks a value itself.  Each field's name and
// whether it is required come from the contract's JSON Schema, so a field
// the contract adds appears here with no change.

import { contractJsonSchema } from "@arroxy/contract/served";

type Node = { readonly [k: string]: unknown };
type Schema = { readonly [k: string]: unknown };

/** The primitive types a tool keeps, as the contract's JSON Schema writes them. */
const primitive = new Set(["string", "integer", "number", "boolean"]);

const SEE = "A structure: `describe` says what it takes.";

/**
 * The shallow input schema of the contract's call `method`: its payload's
 * top-level property names and primitive types, each other property
 * `{description}`.  A payload that is a union of shapes, as `find`'s is,
 * gives the union of its shapes' property names, none required.
 * `required` adds fields a client must send though the contract allows
 * leaving them out, such as an add's `key`.
 */
export const shallow = (
  method: string,
  o: { readonly required?: ReadonlyArray<string> } = {},
): Schema => {
  const doc = contractJsonSchema() as Node;
  const defs = doc["$defs"] as { readonly [name: string]: Node };
  const resolve = (n: Node): Node => {
    const ref = n["$ref"];
    return typeof ref === "string" ? (defs[ref.split("/").pop()!] ?? n) : n;
  };
  const entry = (((doc["properties"] as Node)["methods"] as Node)["properties"] as Node)[
    method
  ] as Node;
  const body = resolve((entry["properties"] as Node)["payload"] as Node);
  const shapes = ((body["anyOf"] ?? body["oneOf"]) as ReadonlyArray<Node> | undefined)?.map(
    resolve,
  );
  const members = shapes ?? [body];
  const properties: Record<string, Schema> = {};
  for (const m of members)
    for (const [key, raw] of Object.entries((m["properties"] as Node | undefined) ?? {})) {
      const p = resolve(raw as Node);
      properties[key] ??= primitive.has(String(p["type"]))
        ? {
            type: p["type"],
            ...(typeof p["description"] === "string" ? { description: p["description"] } : {}),
          }
        : { description: SEE };
    }
  const required =
    shapes === undefined ? ((body["required"] as ReadonlyArray<string> | undefined) ?? []) : [];
  return {
    type: "object",
    properties,
    required: [...new Set([...required, ...(o.required ?? [])])],
  };
};
