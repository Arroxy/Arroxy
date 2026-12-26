// A site's text reaches an agent marked as data (ARCHITECTURE.md, Agents):
// every value the served schema marks `x-site-text` is sent as
// `{"untrusted": …}` in place of the bare value, and Arroxy's own words
// (codes, the catalog's messages, an action's name) stay bare, so an agent can
// tell the two apart where it reads them.  The marks are the core's
// knowledge, read from the schema this adapter ships with; the adapter
// keeps no list of fields.  A coded message made from site text is
// written from its code's English template instead, its placeholders
// (`{title}`) left in place beside the params, each wrapped.  What an
// agent sends back has the wrapping taken off (`unwrap`), so a call or a
// ref read from a wrapped answer reaches the core as the core wrote it.

import { type SchemaReader, schemaReader } from "@arroxy/client/schemaReader";
import { typedBytes } from "@arroxy/client/typedBytes";
import { chosen } from "@arroxy/contract/codec";
import { served } from "@arroxy/contract/served";

type Obj = { readonly [k: string]: unknown };
type Node = Obj;

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

let doc: Obj | undefined;
const schema = (): Obj => (doc ??= served().jsonSchema as Obj);

let read: SchemaReader | undefined;
const reader = () => (read ??= schemaReader(schema(), { prefers: marked }));
const resolve = (n: Node): Node => reader().resolve(n);
const member = (members: ReadonlyArray<Node>, v: unknown) => reader().member(members, v);

const marked = (n: Node): boolean =>
  n["x-site-text"] === true ||
  (Array.isArray(n["allOf"]) &&
    (n["allOf"] as ReadonlyArray<Node>).some((a) => marked(resolve(a))));

// A value the shipped schema doesn't describe, as a newer core's: every
// string in it is a site's until known otherwise, but for the names a value
// goes by (`_tag`, `code`).
const wrapAll = (v: unknown, key?: string): unknown =>
  typeof v === "string"
    ? key === "_tag" || key === "code"
      ? v
      : { untrusted: v }
    : Array.isArray(v)
      ? v.map((x) => wrapAll(x))
      : isObj(v)
        ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, wrapAll(x, k)]))
        : v;

// The schema of `field` of a record of `type`, as the record types' own
// definition gives it (`AnyRecord`), for a projected record's field; none
// for a field this adapter's schema doesn't know, as a newer core's.
const fieldOf = (type: string, field: string): Node | undefined => {
  const records = ((schema()["$defs"] as Obj)["AnyRecord"] as Node | undefined)?.["anyOf"] as
    | ReadonlyArray<Node>
    | undefined;
  for (const m of records ?? []) {
    const r = resolve(m);
    const props = (r["properties"] as Obj | undefined) ?? {};
    const tags = (resolve((props["_tag"] as Node | undefined) ?? {})["enum"] ??
      []) as ReadonlyArray<unknown>;
    if (tags.includes(type) && Object.hasOwn(props, field)) return props[field] as Node;
  }
  return undefined;
};

// The schema of key `key` of an object `node` describes, through its
// unions; none when no member has it, or when members that have it differ,
// which leaves the value to be wrapped whole.
const keyOf = (node: Node, key: string): Node | undefined => {
  const found: Array<Node> = [];
  const look = (n: Node) => {
    const r = resolve(n);
    for (const m of [
      ...((r["anyOf"] ?? r["oneOf"] ?? []) as ReadonlyArray<Node>),
      ...((r["allOf"] ?? []) as ReadonlyArray<Node>),
    ])
      look(m);
    const props = (r["properties"] as Obj | undefined) ?? {};
    if (Object.hasOwn(props, key)) found.push(props[key] as Node);
  };
  look(node);
  const [first, ...more] = found;
  return first !== undefined && more.every((m) => JSON.stringify(m) === JSON.stringify(first))
    ? first
    : undefined;
};

// The schema of a projected record's `path`: a field of its type, or a part
// of one named by a dotted path (`state.question.offer`), whose keys may hold
// dots themselves (`resolved.quality.height.value`).  None where the path fits
// two ways: the core picks by what the record holds, which no schema tells.
const partOf = (type: string, path: string): Node | undefined => {
  const [head, ...rest] = path.split(".");
  const reach = (at: Node, names: ReadonlyArray<string>): ReadonlyArray<Node> => {
    // A part under a site's text stays wrapped whole.
    if (names.length === 0 || marked(resolve(at))) return [at];
    return names.flatMap((_, i) => {
      const next = keyOf(at, names.slice(0, i + 1).join("."));
      return next === undefined ? [] : reach(next, names.slice(i + 1));
    });
  };
  const field = head === undefined ? undefined : fieldOf(type, head);
  const found = field === undefined ? [] : reach(field, rest);
  return found.length === 1 ? found[0] : undefined;
};

// A projected record (`find` with `fields`): the contract types its `fields`
// as one free value, but each is a field of its record type or a part of one
// named by a dotted path, so each is wrapped by that field's or part's own
// schema, not whole.
const projected = (value: Obj, properties: Obj): { readonly [k: string]: unknown } | undefined => {
  const fields = resolve((properties["fields"] as Node | undefined) ?? {});
  const free = fields["additionalProperties"];
  const type = value["type"];
  if (!isObj(free) || !marked(resolve(free)) || typeof type !== "string" || !isObj(value["fields"]))
    return undefined;
  return Object.fromEntries(
    Object.entries(value["fields"]).map(([k, v]) => {
      const at = partOf(type, k);
      return [k, at === undefined ? { untrusted: v } : wrap(v, at)];
    }),
  );
};

/** `value` with each part `node` marks as a site's text wrapped as `{untrusted: …}`. */
export const wrap = (value: unknown, node: Node): unknown => {
  const n = resolve(node);
  const union = (n["anyOf"] ?? n["oneOf"]) as ReadonlyArray<Node> | undefined;
  if (union !== undefined) {
    const m = member(union, value);
    return m === undefined ? wrapAll(value) : wrap(value, m);
  }
  // A string or a free value a site wrote, wrapped whole.
  if (marked(n)) return { untrusted: value };
  // A code's param that is a ref, whose ids may be a site's.
  if (n["x-ref"] === true) return wrap(value, { $ref: "#/$defs/Ref" });
  if (Array.isArray(value)) {
    const prefix = (n["prefixItems"] as ReadonlyArray<Node> | undefined) ?? [];
    const items = n["items"] as Node | undefined;
    return value.map((x, i) => {
      const at = prefix[i] ?? items;
      return at === undefined ? x : wrap(x, at);
    });
  }
  if (!isObj(value)) return value;
  const properties = (n["properties"] as Obj | undefined) ?? {};
  const rest = n["additionalProperties"];
  const out: { [k: string]: unknown } = {};
  const fields = projected(value, properties);
  for (const [k, v] of Object.entries(value)) {
    if (k === "fields" && fields !== undefined) {
      out[k] = fields;
      continue;
    }
    const at = (properties[k] as Node | undefined) ?? (isObj(rest) ? rest : undefined);
    // A key a closed object doesn't know is a newer core's; an open one is a free value the core owns.
    out[k] = at !== undefined ? wrap(v, at) : rest === false ? wrapAll(v, k) : v;
  }
  // A coded message made from site text: the code's own words, as its count
  // or its reason picks them, each param's place left named and the params beside it.
  const message = properties["message"] as Node | undefined;
  if (message !== undefined && marked(resolve(message)) && typeof value["code"] === "string") {
    const code = resolve((properties["code"] as Node | undefined) ?? {});
    const template = (code["x-values"] as Obj | undefined)?.[value["code"]];
    if (typeof template === "string")
      out["message"] = chosen(template, isObj(value["params"]) ? value["params"] : {});
  }
  return out;
};

const methodsOf = () =>
  ((schema()["properties"] as Obj)["methods"] as Obj)["properties"] as {
    readonly [m: string]: Node;
  };

const partOfMethod = (method: string, part: "payload" | "answer"): Node =>
  ((methodsOf()[method]?.["properties"] as Obj | undefined)?.[part] as Node | undefined) ?? {};

/** The schema of `method`'s answer, or of a refusal. */
export const answerOf = (method: string | "refusal"): Node =>
  method === "refusal"
    ? ((schema()["properties"] as Obj)["refusal"] as Node)
    : partOfMethod(method, "answer");

/** A call's payload for `method`, the sizes typed in it read as bytes. */
export const sizesRead = typedBytes(schema);

/**
 * A plan's payload as an agent would send it again, its site text wrapped
 * as in any answer.  Plan's own schema takes a draft's choices as any
 * object, so an add draft is read by the add it drafts, which types them.
 */
export const wrapPlanPayload = (payload: Obj): Obj => {
  const of = payload["of"];
  const wrapped = wrap(payload, partOfMethod("plan", "payload")) as Obj;
  return isObj(of) && of["_tag"] === "add"
    ? { ...wrapped, of: wrap(of, partOfMethod("add", "payload")) }
    : wrapped;
};

/**
 * `value` with this adapter's own wrapping taken off: what an agent sends
 * back, such as an action's call or a ref read from a wrapped answer, goes
 * to the core as the core wrote it.
 */
export const unwrap = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(unwrap)
    : isObj(value)
      ? Object.keys(value).length === 1 && "untrusted" in value
        ? value["untrusted"]
        : Object.fromEntries(Object.entries(value).map(([k, v]) => [k, unwrap(v)]))
      : value;
