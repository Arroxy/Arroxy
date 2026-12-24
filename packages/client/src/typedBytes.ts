// A size or a speed as a person or an agent types it, wherever a call takes
// one: 5M goes as 5000000 at every field the served contract names a
// `Bytes` or a `ByteRate`, and nowhere else, so a link or a name that reads
// like 5M is never touched.
import { bytesOf } from "./bytes.ts";
import { type SchemaNode, schemaReader } from "./schemaReader.ts";

type Obj = { readonly [k: string]: unknown };
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/** What a byte field holds: a size, or a speed in bytes per second. */
export type BytesKind = "size" | "rate";
/** The contract's types whose numbers are bytes, by their names in the schema. */
export const byteTypes: { readonly [name: string]: BytesKind } = {
  Bytes: "size",
  ByteRate: "rate",
};

// Whether any text in `v` reads as a size, so most calls never walk the schema.
const anySize = (v: unknown): boolean =>
  typeof v === "string"
    ? bytesOf(v) !== undefined
    : Array.isArray(v)
      ? v.some(anySize)
      : isObj(v) && Object.values(v).some(anySize);

/**
 * Reads a call's payload for `method` with the sizes typed in it as bytes,
 * by `schema`, the served contract, read once a call first holds one.
 * Numbers, and text that is no size, go as they were, for the core to judge.
 */
export const typedBytes = (schema: () => SchemaNode) => {
  const make = () => {
    const doc = schema();
    const defs = (doc["$defs"] as Obj | undefined) ?? {};
    const isSize = (v: unknown) => typeof v === "string" && bytesOf(v) !== undefined;
    const { resolve, member } = schemaReader(doc, {
      alsoTakes: (n, v) => sizes.has(n) && isSize(v),
    });
    const sizes = new Set(
      Object.keys(byteTypes)
        .filter((name) => name in defs)
        .map((name) => resolve({ $ref: `#/$defs/${name}` })),
    );
    const walk = (node: SchemaNode, v: unknown): unknown => {
      const n = resolve(node);
      if (sizes.has(n)) return typeof v === "string" ? (bytesOf(v) ?? v) : v;
      const union = (n["anyOf"] ?? n["oneOf"]) as ReadonlyArray<SchemaNode> | undefined;
      if (union !== undefined) {
        const m = member(union, v);
        return m === undefined ? v : walk(m, v);
      }
      if (Array.isArray(v)) {
        const items = n["items"];
        return isObj(items) ? v.map((x) => walk(items, x)) : v;
      }
      if (!isObj(v)) return v;
      const props = (n["properties"] as Obj | undefined) ?? {};
      const rest = n["additionalProperties"];
      return Object.fromEntries(
        Object.entries(v).map(([k, x]) => {
          const at = Object.hasOwn(props, k) ? props[k] : rest;
          return [k, isObj(at) ? walk(at, x) : x];
        }),
      );
    };
    const methods = ((doc["properties"] as Obj | undefined)?.["methods"] as Obj | undefined)?.[
      "properties"
    ] as Obj | undefined;
    const payloadOf = (method: string) => {
      const m = methods?.[method];
      const at = isObj(m) ? (resolve(m)["properties"] as Obj | undefined)?.["payload"] : undefined;
      return isObj(at) ? at : {};
    };
    return { walk, payloadOf };
  };
  let made: ReturnType<typeof make> | undefined;
  return (method: string, payload: unknown): unknown => {
    if (!anySize(payload)) return payload;
    const { walk, payloadOf } = (made ??= make());
    const read = walk(payloadOf(method), payload);
    // `plan` takes a draft's choices as any object, so a draft is read by
    // the call it drafts, which types them.
    const of = method === "plan" && isObj(payload) ? payload["of"] : undefined;
    return isObj(of) && (of["_tag"] === "add" || of["_tag"] === "edit")
      ? { ...(read as Obj), of: walk(payloadOf(of["_tag"]), of) }
      : read;
  };
};
