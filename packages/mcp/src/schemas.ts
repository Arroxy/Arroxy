// A tool's input schema, shallow by design: the whole contract as JSON
// Schema is 930 KB, so a tool names its top-level fields and says in words
// what each takes, one level down.  The core is the validator and refuses
// a bad payload naming each bad path and what it allows, which is the
// error an agent learns from; so a field's values are words, never `enum`
// or `const`, which a host would check before the core sees the call.  Only
// its JSON type is said, a list's items' too, and refused before the core:
// some hosts and models refuse a field without one, or write its value as
// text.  Each field's name, whether it is
// required, its values and their meanings and the forms a structure takes
// come from the contract's JSON Schema, so a field or a form the contract
// adds appears here with no change.

import { byteTypes } from "@arroxy/client/typedBytes";
import { offInRelease } from "@arroxy/contract/areas";
import { served as servedWithout } from "@arroxy/contract/served";

type Node = { readonly [k: string]: unknown };
type Schema = { readonly [k: string]: unknown };

/** The primitive types a tool keeps, as the contract's JSON Schema writes them. */
const primitive = new Set(["string", "integer", "number", "boolean"]);

/** Keys of an object a description names before it counts the rest. */
const KEYS = 12;
/** Values of an enum a description names before it counts the rest. */
const VALUES = 40;
/** Tags of a union whose meanings a description gives; past it, tags alone. */
const MEANT = 6;

const OPTIONAL = " A ? marks a key that may be left out.";
const RECORDS = ' describe {"type": <a tag>} says a record type\'s keys, filters and fields.';

/** What a description says beside its forms: the notes its words need. */
interface Notes {
  optional: boolean;
  records: boolean;
}

// The schema a release's core serves, without the areas it turns off, read once, with its `$ref`s resolved and its record
// types' tags, which `describe` takes as a type.
let reader:
  | {
      readonly doc: Node;
      readonly resolve: (n: Node) => Node;
      readonly records: ReadonlySet<string>;
    }
  | undefined;
const read = () => {
  if (reader !== undefined) return reader;
  const doc = servedWithout(offInRelease).jsonSchema as Node;
  const served = doc["$defs"] as { readonly [name: string]: Node };
  // A byte field takes a typed size too, which the adapter reads
  // (untrusted.ts, `sizesRead`); told as a number alone, a host would
  // refuse the text before the adapter sees it.
  const defs = { ...served };
  for (const name of Object.keys(byteTypes)) {
    const of = served[name];
    if (of !== undefined)
      defs[name] = {
        anyOf: [
          { type: of["type"], words: `a number of ${String(of["description"])}` },
          { type: "string", words: "a size such as 5M or 1.5G" },
        ],
      };
  }
  const resolve = (n: Node): Node => {
    for (let at = n; ;) {
      const ref = at["$ref"];
      if (typeof ref !== "string") return at;
      at = defs[ref.split("/").pop()!] ?? {};
    }
  };
  const records = new Set(
    ((defs["AnyRecord"]?.["anyOf"] as ReadonlyArray<Node> | undefined) ?? []).flatMap((m) => {
      const t = tagOf(resolve(m), resolve);
      return t === undefined ? [] : [t];
    }),
  );
  return (reader = { doc, resolve, records });
};

// The payload schema of the contract's call `method`, resolved.
const payloadOf = (method: string): Node => {
  const { doc, resolve } = read();
  const entry = (((doc["properties"] as Node)["methods"] as Node)["properties"] as Node)[
    method
  ] as Node;
  return resolve((entry["properties"] as Node)["payload"] as Node);
};

/**
 * The shallow input schema of the contract's call `method`: its payload's
 * top-level property names; a primitive's type, and its values with their
 * meanings in words; a structure's forms in words, a union of objects told
 * apart by `_tag` as each tag with its keys.  A payload that is a union of
 * shapes, as `find`'s is, gives the union of its shapes' property names,
 * none required, each property the union of its shapes' forms, or the
 * first shape's where they aren't told apart by a tag, saying so.
 * `required` adds fields a client must send though the contract allows
 * leaving them out, such as an add's `key`; `omit` leaves out fields the
 * tool sends itself, such as `noDelete`; `say` gives the tool's own words
 * for a field in place of the contract's, such as a limit the tool puts on it.
 */
export const shallow = (
  method: string,
  o: {
    readonly required?: ReadonlyArray<string>;
    readonly omit?: ReadonlyArray<string>;
    readonly say?: { readonly [key: string]: string };
  } = {},
): Schema => {
  const { resolve } = read();
  const body = payloadOf(method);
  const shapes = ((body["anyOf"] ?? body["oneOf"]) as ReadonlyArray<Node> | undefined)?.map(
    resolve,
  );
  const members = shapes ?? [body];
  const raws = new Map<string, Array<Node>>();
  for (const m of members)
    for (const [key, raw] of Object.entries((m["properties"] as Node | undefined) ?? {})) {
      if (o.omit?.includes(key) === true) continue;
      const seen = raws.get(key) ?? [];
      if (!seen.some((s) => JSON.stringify(s) === JSON.stringify(raw))) seen.push(raw as Node);
      raws.set(key, seen);
    }
  const properties = Object.fromEntries(
    [...raws].map(([key, nodes]) => {
      const said = o.say?.[key];
      // The description every shape gives the field, as find's shapes give `of`.
      const shapesSay = new Set(nodes.map((n) => merged(n)["description"]));
      const common = shapesSay.size === 1 ? [...shapesSay][0] : undefined;
      return [
        key,
        nodes.length === 1
          ? property(nodes[0]!, said)
          : tagged(nodes.flatMap(forms))
            ? structure({ anyOf: nodes }, said ?? (typeof common === "string" ? common : undefined))
            : differs(members, key, nodes, said),
      ];
    }),
  );
  const required =
    shapes === undefined ? ((body["required"] as ReadonlyArray<string> | undefined) ?? []) : [];
  return {
    type: "object",
    properties,
    required: [...new Set([...required, ...(o.required ?? [])])],
  };
};

/** The payload of the contract's call `method` in words, as `shallow` says a structured field. */
export const payloadWords = (method: string): string =>
  structure(payloadOf(method))["description"] as string;

// A value with a description of its own, which the served schema writes as
// `allOf` beside the value (`{type, allOf: [{description}]}`) or around it
// (`{allOf: [{$ref}, {description}]}`): the value, with that description.
const merged = (n: Node): Node => {
  const { resolve } = read();
  const r = resolve(n);
  const all = r["allOf"] as ReadonlyArray<Node> | undefined;
  if (all === undefined) return r;
  const { allOf: _allOf, ...beside } = r;
  const own = all.find((a) => typeof a["description"] === "string")?.["description"];
  const around = all.map(resolve).find((a) => Object.keys(a).some((k) => k !== "description"));
  const body = around === undefined ? beside : { ...beside, ...merged(around) };
  return typeof own === "string" ? { ...body, description: own } : body;
};

const listed = (values: ReadonlyArray<string>, most: number): string =>
  `${values.slice(0, most).join(", ")}${values.length > most ? `, and ${values.length - most} more` : ""}`;

// An enum's values in words, each with its meaning where the served schema's
// `x-values` gives one and `meant` asks for it; none for a lone yes, which
// says nothing.
const values = (n: Node, meant = true): string | undefined => {
  const vs = n["enum"] as ReadonlyArray<unknown> | undefined;
  if (vs === undefined || (vs.length === 1 && vs[0] === true)) return undefined;
  const said = meant ? (n["x-values"] as { readonly [v: string]: unknown } | undefined) : undefined;
  return vs
    .slice(0, VALUES)
    .map((v) => {
      const m = said?.[String(v)];
      return typeof m === "string" ? `${JSON.stringify(v)}: ${m}` : JSON.stringify(v);
    })
    .concat(vs.length > VALUES ? [`and ${vs.length - VALUES} more`] : [])
    .join(said === undefined ? ", " : "; ");
};

/** The values of the contract's enum `name` in words, each with its meaning. */
export const enumWords = (name: string): string => {
  const defs = read().doc["$defs"] as { readonly [name: string]: Node };
  return values(defs[name] ?? {}) ?? "";
};

// `said`, a tool's own words for the field, stand in for the contract's description.
const property = (raw: Node, said?: string): Schema => {
  const p = merged(raw);
  if (!primitive.has(String(p["type"]))) return structure(raw, said);
  const own = said ?? p["description"];
  const words = [typeof own === "string" ? own : undefined, values(p)].filter(
    (w) => w !== undefined,
  );
  return { type: p["type"], ...(words.length === 0 ? {} : { description: words.join(". ") }) };
};

// The forms of a union, its nested unions flattened.
const forms = (n: Node): ReadonlyArray<Node> => {
  const r = merged(n);
  const union = (r["anyOf"] ?? r["oneOf"]) as ReadonlyArray<Node> | undefined;
  return union === undefined ? [r] : union.flatMap(forms);
};

// The one `_tag` an object form names, if it names one.
const tagOf = (n: Node, resolve = read().resolve): string | undefined => {
  const t = (n["properties"] as Node | undefined)?.["_tag"];
  if (t === undefined) return undefined;
  const r = resolve(t as Node);
  const held = r["const"] ?? (r["enum"] as ReadonlyArray<unknown> | undefined)?.[0];
  return typeof held === "string" ? held : undefined;
};

const tagged = (fs: ReadonlyArray<Node>): boolean =>
  fs.length > 0 && fs.every((f) => tagOf(f) !== undefined);

// An object form's keys but its tag, a `?` after each it may leave out.
const keysOf = (n: Node, notes: Notes): string => {
  const required = new Set((n["required"] as ReadonlyArray<string> | undefined) ?? []);
  const keys = Object.keys((n["properties"] as Node | undefined) ?? {})
    .filter((k) => k !== "_tag")
    .map((k) => (required.has(k) ? k : `${k}?`));
  if (keys.some((k) => k.endsWith("?"))) notes.optional = true;
  return keys.length === 0 ? "{}" : `{${listed(keys, KEYS)}}`;
};

// A union's forms in words: objects told apart by `_tag` as each tag once
// with the key sets it takes, its meaning while there are few; else each
// form by its shape.
const union = (fs: ReadonlyArray<Node>, notes: Notes): string => {
  if (!tagged(fs)) return [...new Set(fs.map((f) => form(f, notes)))].join(", or ");
  const byTag = new Map<string, Array<Node>>();
  for (const f of fs) byTag.set(tagOf(f)!, [...(byTag.get(tagOf(f)!) ?? []), f]);
  const { resolve, records } = read();
  if ([...byTag.keys()].some((t) => records.has(t))) notes.records = true;
  return `an object told by its _tag, one of: ${[...byTag]
    .map(([tag, ofTag]) => {
      const meaning = (
        resolve((ofTag[0]!["properties"] as Node)["_tag"] as Node)["x-values"] as Node | undefined
      )?.[tag];
      const shapes = [...new Set(ofTag.map((f) => keysOf(f, notes)))].join(" or ");
      return `"${tag}" ${shapes}${byTag.size <= MEANT && typeof meaning === "string" ? ` (${meaning})` : ""}`;
    })
    .join("; ")}`;
};

// One form in words: a list by its items, an object by its keys, a value by
// its values (bare: a list's values are names, as find's fields) or type;
// a byte field's as `read` words them.
const form = (n: Node, notes: Notes): string => {
  if (typeof n["words"] === "string") return n["words"];
  if (n["type"] === "array")
    return `a list, each ${union(forms((n["items"] as Node | undefined) ?? {}), notes)}`;
  if (n["type"] === "object" || n["properties"] !== undefined)
    return `an object with ${keysOf(n, notes)}`;
  const vs = values(n, false);
  if (vs !== undefined) return `one of ${vs}`;
  return typeof n["type"] === "string" ? `a ${n["type"]}` : "any value";
};

// The JSON type every form of `raws` has, or `anyOf` those they have; a
// list's with its items'.  None where a form takes any value.
const typed = (raws: ReadonlyArray<Node>): Schema => {
  const items = new Map<string, Array<Node>>();
  for (const f of raws.flatMap(forms)) {
    const type = f["type"] ?? (f["properties"] === undefined ? undefined : "object");
    if (typeof type !== "string") return {};
    items.set(type, [
      ...(items.get(type) ?? []),
      ...(type === "array" ? [(f["items"] as Node | undefined) ?? {}] : []),
    ]);
  }
  const types = [...items].map(([type, of]) =>
    type === "array" ? { type, items: typed(of) } : { type },
  );
  return types.length === 1 ? types[0]! : { anyOf: types };
};

const sentence = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;

const structure = (raw: Node, said?: string): Schema => {
  const notes: Notes = { optional: false, records: false };
  const own = said ?? merged(raw)["description"];
  const words =
    sentence(union(forms(raw), notes)) +
    (notes.optional ? OPTIONAL : "") +
    (notes.records ? RECORDS : "");
  return { ...typed([raw]), description: typeof own === "string" ? `${own}. ${words}` : words };
};

// A key of a union payload whose forms differ between its shapes and aren't
// told apart by a tag, as find's `fields` by its `of`: the first shape's,
// naming the tag that tells that shape.
const differs = (
  shapes: ReadonlyArray<Node>,
  key: string,
  nodes: ReadonlyArray<Node>,
  said?: string,
): Schema => {
  const shape = shapes.find((s) => (s["properties"] as Node | undefined)?.[key] !== undefined)!;
  const props = shape["properties"] as Node;
  const by = Object.entries(props).flatMap(([k, v]) => {
    const tags = new Set(forms(v as Node).map((f) => tagOf(f)));
    const [tag] = tags;
    return k !== key && tags.size === 1 && tag !== undefined ? [[k, tag] as const] : [];
  })[0];
  const first = structure(props[key] as Node, said)["description"] as string;
  return {
    ...typed(nodes),
    description:
      by === undefined ? first : `Depends on \`${by[0]}\`'s _tag. For "${by[1]}": ${first}`,
  };
};
