// A site's text reaches an agent marked as data (ARCHITECTURE.md, Agents):
// every value the served schema marks `x-site-text` is sent as
// `{"untrusted": …}` in place of the bare value, and Arroxy's own words
// (codes, the catalog's messages, actions, refs) stay bare, so an agent can
// tell the two apart where it reads them.  The marks are the core's
// knowledge, read from the schema this adapter ships with; the adapter
// keeps no list of fields.  A coded message made from site text is
// written from its code's English template instead, its placeholders
// (`{title}`) left in place beside the params, each wrapped.  What an
// agent sends back has the wrapping taken off (`unwrap`), so a call or a
// ref read from a wrapped answer reaches the core as the core wrote it.

import { chosen } from "@arroxy/contract/codec";
import { served } from "@arroxy/contract/served";

type Obj = { readonly [k: string]: unknown };
type Node = Obj;

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

let doc: Obj | undefined;
const schema = (): Obj => (doc ??= served().jsonSchema as Obj);

// Keywords that only describe a schema, never shape its value.
const describing = new Set(["description", "title", "examples", "default"]);
const describes = (n: Node) => Object.keys(n).every((k) => describing.has(k));

// The schema a node stands for: a `$ref`'s definition, and a field's schema
// that is one schema beside its description (`allOf: [schema,
// {description}]`, as a described field naming a definition is served)
// that one schema, so its structure is walked as the definition's own.
const resolve = (node: Node): Node => {
  for (let n = node; ;) {
    const ref = n["$ref"];
    if (typeof ref === "string") {
      n = (schema()["$defs"] as Obj)[ref.replace("#/$defs/", "")] as Node;
      continue;
    }
    const all = n["allOf"];
    const shaping = Array.isArray(all)
      ? (all as ReadonlyArray<Node>).filter((a) => !describes(a))
      : [];
    if (shaping.length !== 1 || !Object.keys(n).every((k) => k === "allOf" || describing.has(k)))
      return n;
    n = shaping[0]!;
  }
};

const marked = (n: Node): boolean =>
  n["x-site-text"] === true ||
  (Array.isArray(n["allOf"]) &&
    (n["allOf"] as ReadonlyArray<Node>).some((a) => marked(resolve(a))));

const typeOf = (v: unknown): string =>
  v === null
    ? "null"
    : Array.isArray(v)
      ? "array"
      : typeof v === "number"
        ? Number.isInteger(v)
          ? "integer"
          : "number"
        : typeof v;

const takes = (n: Node, t: string): boolean => {
  const type = n["type"];
  if (type === undefined) return true;
  const types = Array.isArray(type) ? type : [type];
  return types.includes(t) || (t === "integer" && types.includes("number"));
};

// The constants a member names its values by, such as `_tag` and `code`.
const discriminators = (n: Node): ReadonlyArray<readonly [string, ReadonlyArray<unknown>]> =>
  Object.entries((n["properties"] as Obj | undefined) ?? {}).flatMap(([k, p]) => {
    const r = resolve(p as Node);
    const held =
      r["const"] !== undefined ? [r["const"]] : (r["enum"] as ReadonlyArray<unknown> | undefined);
    return held === undefined ? [] : [[k, held] as const];
  });

// The member of a union the value is: of the members it fits (else of all),
// those whose every constant
// the value holds (its `_tag`, its `code`), the one naming the most of them,
// then the one whose required fields it has and which knows most of its
// keys; for a string, the member whose constant or enum holds it, else a
// marked one.  None when no member takes it, as a newer core's code.
// Whether `v` is a value of `node`, looked at `depth` levels down: its
// type, constants and required fields, and no key a closed object lacks.
const fits = (node: Node, v: unknown, depth: number): boolean => {
  const n = resolve(node);
  const union = (n["anyOf"] ?? n["oneOf"]) as ReadonlyArray<Node> | undefined;
  if (union !== undefined) return union.some((m) => fits(m, v, depth));
  if (!takes(n, typeOf(v))) return false;
  if (n["const"] !== undefined && n["const"] !== v) return false;
  if (Array.isArray(n["enum"]) && !n["enum"].includes(v)) return false;
  if (!isObj(v) || depth === 0) return true;
  const props = (n["properties"] as Obj | undefined) ?? {};
  if (((n["required"] as ReadonlyArray<string> | undefined) ?? []).some((k) => !(k in v)))
    return false;
  if (n["additionalProperties"] === false && Object.keys(v).some((k) => !(k in props)))
    return false;
  return Object.entries(v).every(([k, x]) => !(k in props) || fits(props[k] as Node, x, depth - 1));
};

const member = (members: ReadonlyArray<Node>, v: unknown): Node | undefined => {
  const typed = members.map(resolve).filter((n) => takes(n, typeOf(v)));
  if (isObj(v)) {
    // Members told apart only below the top, as an edit's items by their ref, by how they fit.
    const fitting = typed.filter((n) => fits(n, v, 3));
    const ns = fitting.length > 0 ? fitting : typed;
    const scored = ns.flatMap((n) => {
      const ds = discriminators(n);
      if (ds.some(([k, held]) => k in v && !held.includes(v[k]))) return [];
      const named = ds.filter(([k]) => k in v).length;
      const required = ((n["required"] as ReadonlyArray<string> | undefined) ?? []).every(
        (k) => k in v,
      );
      if (!required && named === 0) return [];
      const known = Object.keys(v).filter((k) => k in ((n["properties"] as Obj) ?? {})).length;
      return [{ n, score: [named, required ? 1 : 0, known] as const }];
    });
    scored.sort(
      (a, b) => b.score[0] - a.score[0] || b.score[1] - a.score[1] || b.score[2] - a.score[2],
    );
    return scored[0]?.n;
  }
  const exact = typed.find(
    (n) => n["const"] === v || (Array.isArray(n["enum"]) && n["enum"].includes(v)),
  );
  return exact ?? typed.find(marked) ?? typed[0];
};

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
// of one named by a dotted path (`state.question.offer`).
const partOf = (type: string, path: string): Node | undefined => {
  const [head, ...rest] = path.split(".");
  let at = head === undefined ? undefined : fieldOf(type, head);
  for (const key of rest) {
    if (at === undefined) return undefined;
    // A part under a site's text stays wrapped whole.
    if (marked(resolve(at))) return at;
    at = keyOf(at, key);
  }
  return at;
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
