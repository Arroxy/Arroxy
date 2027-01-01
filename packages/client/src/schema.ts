// What a client builds its commands from, read from the core's `schema`
// record: per record type its filters, the fields its patch sets and the
// actions it offers, and the choices.  Read from the served JSON
// Schema, so a newer core's filter, choice or action reaches every client
// built on this with no client change (packages/cli/src/main.ts).
//
// A field is simple when a person can type its value: a closed set of
// words, a number, a boolean or a string, or a list of one of those.
// Anything else is `json`, which a client takes as JSON, or part by part:
// an object of simple fields, such as a span's ends, or a word or tagged
// object whose fields are simple, such as Gentle's levels or its
// `custom{factor}`.

import { type Names, names } from "./names.ts";
import { byteTypes, type BytesKind, typedBytes } from "./typedBytes.ts";

type Node = { readonly [k: string]: unknown };

export interface Field {
  readonly key: string;
  // The kinds of value it takes; `json` when it isn't simple.
  readonly takes: ReadonlyArray<"word" | "integer" | "number" | "boolean" | "string" | "json">;
  // The closed set, when it takes words; for a `tagged` field, its words
  // and its members' tags.
  readonly words: ReadonlyArray<string>;
  readonly list: boolean; // a list of such values, given once per value
  readonly required: boolean;
  // Whether `null` is a value of it, which unsets it.
  readonly unsets?: true;
  // Whether it is a point in time, an RFC 3339 instant.
  readonly instant?: true;
  // Whether its words are choices' keys (the contract's `ChoiceKey` or
  // `FilterKey`), which a client may spell as it spells choices elsewhere.
  readonly choice?: true;
  // Whether it is a place in the media, in milliseconds from its start (the
  // contract's `Offset`), which a person types as a time.
  readonly length?: true;
  // Whether it is a size or a speed in bytes (the contract's `Bytes`,
  // `ByteRate`), which a person types as 5M (bytes.ts).
  readonly bytes?: BytesKind;
  // For a list of the contract's troubles (`Trouble`), which a person types
  // as a code and what it is about: each code's `of`, hold or failure.
  readonly troubleOf?: { readonly [code: string]: string };
  // A choice that takes `none`, its off for one download (contract `None`),
  // beside its own values: a client lets a person type it, never lists it
  // as one of them.
  readonly off?: true;
  readonly description?: string;
  // A `json` field's own fields, when it takes an object (or a choice's
  // markers) and each of them is simple: its value is the object of those
  // a person gives.
  readonly parts?: ReadonlyArray<Field>;
  // A `json` field that takes a word or a tagged object, when each object's
  // fields are simple: each tagged member, by its `_tag`, with its fields
  // and what the member means.
  readonly tagged?: ReadonlyArray<{
    readonly tag: string;
    readonly parts: ReadonlyArray<Field>;
    readonly description?: string;
  }>;
}

export interface ActionInfo {
  readonly code: string;
  readonly message: string;
  readonly carries: string;
  readonly params: ReadonlyArray<Field>;
  // Offered only on one of the record's notices, never as its own action
  // (the schema's `onNotice`).
  readonly onNotice?: true;
}

// One shape a type's records take: a setting's value differs by key, so each
// key is a variant, told apart by the fixed values of its ref.
export interface Variant {
  readonly ref: ReadonlyArray<Field>; // the ref's fields, `_tag` left out
  readonly spec: ReadonlyArray<Field>;
}

export interface TypeInfo {
  readonly type: string;
  readonly description?: string;
  readonly variants: ReadonlyArray<Variant>;
  readonly filters: ReadonlyArray<Field> | undefined; // undefined: no `find`
  readonly sorts: ReadonlyArray<string>; // none: its `find` takes no sort
  // The keys its `find` counts records by; none: it takes no `groupBy`.
  readonly groupKeys: ReadonlyArray<string>;
  readonly gets: boolean; // `get` takes one by its ref
  readonly watches: boolean; // `watch` takes it, a set or one record
  /** The names its `find` reads one by one, which its `fields` takes; none where its find takes no `fields`. */
  readonly reads: ReadonlyArray<string>;
  readonly actions: ReadonlyArray<ActionInfo>;
  readonly creates: boolean; // an edit can create one from scratch
  /**
   * The fields an edit of one takes where its records show none of them: no
   * spec holds them and no action carries the edit, as with a site's limits.
   * A yes, which only a person gives, is left out.
   */
  readonly writes: ReadonlyArray<Field>;
}

// A served schema without what clients read it by: the core's bug.
export class SchemaUnreadable extends Error {
  readonly missing: ReadonlyArray<string>;
  constructor(missing: ReadonlyArray<string>) {
    super(`The core's schema has no ${missing.join(", ")}`);
    this.missing = missing;
  }
}

export interface SchemaView {
  readonly contract: number;
  readonly types: ReadonlyArray<TypeInfo>;
  readonly choices: ReadonlyArray<Field>;
  /**
   * Every meaning the core gives `code`, in its codes' order: one per kind,
   * and for a `value`, one per enum that has it, with that enum's name.
   */
  readonly meanings: (code: string) => ReadonlyArray<Meaning>;
  /** A call's payload for `method`, the sizes a person typed in it read as bytes (`typedBytes`). */
  readonly typedBytes: (method: string, payload: unknown) => unknown;
  /** The core's sites and tools by their names for people. */
  readonly names: Names;
}

/** What a code means as one kind of code, or as one enum's value. */
export interface Meaning {
  readonly kind: string;
  readonly enum?: string;
  readonly message: string;
}

interface CodeInfo {
  readonly code: string;
  readonly kind: string;
  readonly enum?: string; // a `value`'s
  readonly carries?: string;
  readonly on?: ReadonlyArray<string>;
  readonly onNotice?: ReadonlyArray<string>; // those of `on` that offer it only on their notices
  readonly message: string;
  readonly params: Node;
}

// A choice's own markers, which a choice takes beside its values: `ask` and
// `accepted` every choice, `none` those whose off is no value (`off`).
const markers = new Set(["AskValue", "Accepted", "NoneValue"]);
// The enums whose values are choices' keys.
const choiceKeys = new Set(["ChoiceKey", "FilterKey"]);

const words = (n: Node): ReadonlyArray<string> | undefined =>
  Array.isArray(n["enum"]) && n["enum"].every((w) => typeof w === "string")
    ? (n["enum"] as ReadonlyArray<string>)
    : undefined;

const describe = (n: Node): string | undefined => {
  if (typeof n["description"] === "string") return n["description"];
  const all = n["allOf"];
  if (Array.isArray(all))
    for (const a of all as ReadonlyArray<Node>)
      if (typeof a["description"] === "string") return a["description"];
  return undefined;
};

export const readSchema = (record: Node): SchemaView => {
  const doc = record["jsonSchema"] as Node;
  const defs = doc["$defs"] as { readonly [name: string]: Node };
  const codes = record["codes"] as ReadonlyArray<CodeInfo>;
  // A described field whose type is a shared schema comes as
  // `allOf: [{$ref}, {description}]`: its type is the member that isn't
  // only a description.
  const typed = (n: Node): Node => {
    const all = n["allOf"];
    if (!Array.isArray(all)) return n;
    const own = (all as ReadonlyArray<Node>).filter((a) =>
      Object.keys(a).some((k) => k !== "description"),
    );
    return own.length === 1 ? own[0]! : n;
  };
  const refName = (n: Node) => {
    const t = typed(n);
    return typeof t["$ref"] === "string" ? t["$ref"].replace("#/$defs/", "") : undefined;
  };
  const resolve = (n: Node): Node => {
    const name = refName(n);
    return name === undefined ? typed(n) : resolve(defs[name] ?? {});
  };
  const bytesAs = (bytes: BytesKind | undefined) => (bytes === undefined ? {} : { bytes });
  // The simple kinds a node takes, or undefined when it isn't simple.
  const simple = (
    n: Node,
  ):
    | {
        takes: Array<Field["takes"][number]>;
        words: Array<string>;
        unsets?: true;
        instant?: true;
        length?: true;
        bytes?: BytesKind;
        choice?: true;
      }
    | undefined => {
    if (markers.has(refName(n) ?? "")) return { takes: [], words: [] };
    const r = resolve(n);
    // `null`, which unsets, adds no kind of its own to a union.
    if (r["type"] === "null") return { takes: [], words: [], unsets: true };
    const ws = words(r);
    if (ws !== undefined)
      return {
        takes: ["word"],
        words: [...ws],
        ...(choiceKeys.has(refName(n) ?? "") ? { choice: true as const } : {}),
      };
    if (r["type"] === "integer")
      return {
        takes: ["integer"],
        words: [],
        ...(refName(n) === "Offset" || refName(n) === "Pause" ? { length: true as const } : {}),
        ...bytesAs(byteTypes[refName(n) ?? ""]),
      };
    if (r["type"] === "number") return { takes: ["number"], words: [] };
    // A boolean only one value of which is valid, such as `true` alone,
    // names it.
    if (r["type"] === "boolean")
      return {
        takes: ["boolean"],
        words: Array.isArray(r["enum"]) ? (r["enum"] as Array<unknown>).map(String) : [],
      };
    if (r["type"] === "string")
      return {
        takes: ["string"],
        words: [],
        ...(refName(n) === "Instant" ? { instant: true as const } : {}),
      };
    const any = r["anyOf"];
    if (!Array.isArray(any)) return undefined;
    const parts = (any as ReadonlyArray<Node>).map(simple);
    if (parts.some((p) => p === undefined)) return undefined;
    return {
      takes: [...new Set(parts.flatMap((p) => p!.takes))],
      words: [...new Set(parts.flatMap((p) => p!.words))],
      ...(parts.some((p) => p!.unsets) ? { unsets: true as const } : {}),
      ...(parts.some((p) => p!.instant) ? { instant: true as const } : {}),
      ...(parts.some((p) => p!.length) ? { length: true as const } : {}),
      ...bytesAs(parts.find((p) => p!.bytes !== undefined)?.bytes),
      ...(parts.some((p) => p!.choice) ? { choice: true as const } : {}),
    };
  };
  // Each trouble code's `of`, read from the members of the contract's `Trouble`.
  const troubleOf = (n: Node) =>
    Object.fromEntries(
      ((resolve(n)["anyOf"] as ReadonlyArray<Node> | undefined) ?? []).flatMap((m) => {
        const ps = (resolve(m)["properties"] as Node | undefined) ?? {};
        const of = words(resolve((ps["of"] as Node) ?? {}))?.[0];
        return of === undefined
          ? []
          : (words(resolve((ps["code"] as Node) ?? {})) ?? []).map((c) => [c, of]);
      }),
    );
  const field = (key: string, n: Node, required: boolean): Field => {
    const r = resolve(n);
    const one = r["type"] === "array" ? simple((r["items"] as Node) ?? {}) : undefined;
    const troubles =
      r["type"] === "array" && refName((r["items"] as Node) ?? {}) === "Trouble"
        ? troubleOf(r["items"] as Node)
        : undefined;
    const s = one ?? simple(n);
    // A place in the media or a size in its own words, never its type's
    // unit: a client takes it as a typed time or size.
    const typed = s?.length === true || s?.bytes === "size";
    const description = describe(n) ?? (typed ? undefined : describe(r));
    // The object it takes, beside a choice's markers.
    const values = Array.isArray(r["anyOf"])
      ? (r["anyOf"] as ReadonlyArray<Node>).filter(
          (a) => !markers.has(refName(a) ?? "") && resolve(a)["type"] !== "null",
        )
      : [r];
    const object = values.length === 1 ? resolve(values[0]!) : undefined;
    const parts =
      s === undefined && object?.["type"] === "object" ? fieldsOf(object, ["_tag"]) : [];
    const union = s === undefined && values.length > 1 ? membersOf(values) : undefined;
    const off =
      Array.isArray(r["anyOf"]) &&
      (r["anyOf"] as ReadonlyArray<Node>).some((a) => refName(a) === "NoneValue");
    return {
      key,
      takes: s === undefined || s.takes.length === 0 ? ["json"] : s.takes,
      words: s?.words ?? union?.words ?? [],
      list: one !== undefined,
      required,
      ...(s?.unsets === true ? { unsets: true as const } : {}),
      ...(s?.instant === true ? { instant: true as const } : {}),
      ...(s?.length === true ? { length: true as const } : {}),
      ...bytesAs(s?.bytes),
      ...(s?.choice === true ? { choice: true as const } : {}),
      ...(troubles === undefined ? {} : { list: true, troubleOf: troubles }),
      ...(off ? { off: true as const } : {}),
      ...(description === undefined ? {} : { description }),
      ...(parts.length > 0 && parts.every((p) => !p.takes.includes("json")) ? { parts } : {}),
      ...(union === undefined ? {} : { tagged: union.tagged }),
    };
  };
  // A union's words and tagged members, `null` (unset) left out, when every
  // other member is a set of words or a tagged object of simple fields.
  const membersOf = (values: ReadonlyArray<Node>) => {
    const out = {
      words: [] as Array<string>,
      tagged: [] as Array<NonNullable<Field["tagged"]>[number]>,
    };
    for (const m of values) {
      const r = resolve(m);
      if (r["type"] === "null") continue;
      const ws = words(r);
      const tag = r["type"] === "object" ? tagOf(r) : undefined;
      if (ws !== undefined) out.words.push(...ws);
      else if (tag !== undefined) {
        const own = fieldsOf(r, ["_tag"]);
        if (own.some((p) => p.takes.includes("json"))) return undefined;
        const said = ((r["properties"] as Node)["_tag"] as Node)["x-values"] as Node | undefined;
        const description = said?.[tag];
        out.words.push(tag);
        out.tagged.push({
          tag,
          parts: own,
          ...(typeof description === "string" ? { description } : {}),
        });
      } else return undefined;
    }
    return out.tagged.length > 0 ? out : undefined;
  };
  const fieldsOf = (n: Node | undefined, skip: ReadonlyArray<string> = []): Array<Field> => {
    if (n === undefined) return [];
    const r = resolve(n);
    const req = new Set((r["required"] as ReadonlyArray<string> | undefined) ?? []);
    return Object.entries((r["properties"] as { readonly [k: string]: Node } | undefined) ?? {})
      .filter(([k]) => !skip.includes(k))
      .map(([k, v]) => field(k, v, req.has(k)));
  };

  // A core whose contract version matches promises these; one without them
  // has broken its contract unbumped, and a client building from it would
  // quietly offer less.
  const missing = [
    ...(Array.isArray(defs["AnyRecord"]?.["anyOf"]) ? [] : ["AnyRecord"]),
    ...(Array.isArray(defs["FindQuery"]?.["anyOf"]) ? [] : ["FindQuery"]),
    ...(typeof (doc["properties"] as Node | undefined)?.["choices"] === "object"
      ? []
      : ["choices"]),
  ];
  if (missing.length > 0) throw new SchemaUnreadable(missing);
  const members = (defs["AnyRecord"]?.["anyOf"] as ReadonlyArray<Node> | undefined) ?? [];
  const tagOf = (m: Node) =>
    words(((m["properties"] as Node | undefined)?.["_tag"] as Node | undefined) ?? {})?.[0];
  const queries = (defs["FindQuery"]?.["anyOf"] as ReadonlyArray<Node> | undefined) ?? [];
  // A type's `find` query, by the `_tag` of its `of`.
  const queryOf = (type: string) =>
    queries.find((q) => {
      const of = resolve(((q["properties"] as Node)?.["of"] as Node) ?? {});
      const alts = (of["anyOf"] as ReadonlyArray<Node> | undefined) ?? [of];
      return alts.some((a) => tagOf(a) === type);
    });
  // The types a call's payload names by the `_tag`s of its `key` member's
  // alternatives; every type (undefined) where the served schema lacks the
  // payload or names none in it, a shape this client can't read.
  const tagsIn = (payload: string, key: string) => {
    const members = defs[payload]?.["anyOf"] as ReadonlyArray<Node> | undefined;
    const tags = new Set(
      (members ?? []).flatMap((m) => {
        const at = resolve(((resolve(m)["properties"] as Node | undefined)?.[key] as Node) ?? {});
        const alts = (at["anyOf"] as ReadonlyArray<Node> | undefined) ?? [at];
        return alts.map((a) => tagOf(resolve(a))).filter((t) => t !== undefined);
      }),
    );
    return tags.size === 0 ? undefined : tags;
  };
  const gettable = tagsIn("GetPayload", "ref");
  const watchable = tagsIn("WatchPayload", "of");
  const whereOf = (type: string) => {
    const q = queryOf(type);
    if (q === undefined) return undefined;
    const of = resolve(((q["properties"] as Node)["of"] as Node) ?? {});
    const alts = (of["anyOf"] as ReadonlyArray<Node> | undefined) ?? [of];
    const alt = alts.find((a) => tagOf(a) === type && "where" in ((a["properties"] as Node) ?? {}));
    return alt === undefined ? [] : fieldsOf((alt["properties"] as Node)["where"] as Node);
  };
  const sortsOf = (type: string) => {
    const sort = (queryOf(type)?.["properties"] as Node | undefined)?.["sort"] as Node | undefined;
    if (sort === undefined) return [];
    const r = resolve(sort);
    const by = r["type"] === "array" ? resolve((r["items"] as Node) ?? {}) : r;
    return words(resolve(((by["properties"] as Node | undefined)?.["by"] as Node) ?? by)) ?? [];
  };
  const groupKeysOf = (type: string) => {
    const g = (queryOf(type)?.["properties"] as Node | undefined)?.["groupBy"] as Node | undefined;
    return g === undefined ? [] : (words(resolve((resolve(g)["items"] as Node) ?? {})) ?? []);
  };
  // What a type's query takes in `fields`: one of these names, or a part of
  // one by a dotted path, which no list here names.
  const readsOf = (type: string) => {
    const fields = (queryOf(type)?.["properties"] as Node | undefined)?.["fields"] as
      | Node
      | undefined;
    if (fields === undefined) return [];
    const items = resolve((resolve(fields)["items"] as Node) ?? {});
    const alts = (items["anyOf"] as ReadonlyArray<Node> | undefined) ?? [items];
    return alts.flatMap((a) => words(resolve(a)) ?? []);
  };

  const order: Array<string> = [];
  const variants = new Map<string, Array<Variant>>();
  const descriptions = new Map<string, string>();
  for (const m of members) {
    const type = tagOf(m);
    if (type === undefined || type === "absent" || type === "schema") continue;
    if (!variants.has(type)) {
      order.push(type);
      variants.set(type, []);
    }
    const props = m["properties"] as Node;
    const d = (resolve((props["_tag"] as Node) ?? {})["x-values"] as Node | undefined)?.[type];
    if (typeof d === "string") descriptions.set(type, d);
    variants.get(type)!.push({
      ref: fieldsOf(props["ref"] as Node, ["_tag"]),
      spec: fieldsOf(props["spec"] as Node | undefined),
    });
  }
  const actionsOn = (type: string) =>
    codes
      .filter((c) => c.kind === "action" && (c.on ?? []).includes(type))
      .map((c) => ({
        code: c.code,
        message: c.message,
        carries: c.carries ?? "call",
        params: fieldsOf(c.params),
        ...((c.onNotice ?? []).includes(type) ? { onNotice: true as const } : {}),
      }));
  const edits = ((defs["EditItem"]?.["anyOf"] as ReadonlyArray<Node> | undefined) ?? []).map(
    (m) => m["properties"] as Node | undefined,
  );
  const writesOf = (type: string) =>
    variants.get(type)!.some((v) => v.spec.length > 0) || actionsOn(type).length > 0
      ? []
      : edits
          .filter((p) => tagOf(resolve((p?.["ref"] as Node) ?? {})) === type)
          .flatMap((p) => fieldsOf(p?.["patch"] as Node | undefined))
          .filter((f) => f.words.join() !== "true");
  // The types whose edit takes the `new` intent, which creates a record.
  const creating = new Set(
    edits
      .filter((p) => "new" in ((resolve((p?.["patch"] as Node) ?? {})["properties"] as Node) ?? {}))
      .map((p) => tagOf(resolve((p?.["ref"] as Node) ?? {})))
      .filter((t) => t !== undefined),
  );
  const meanings = new Map<string, Array<Meaning>>();
  for (const c of codes)
    meanings.set(c.code, [
      ...(meanings.get(c.code) ?? []),
      {
        kind: c.kind,
        ...(c.kind === "value" && c.enum !== undefined ? { enum: c.enum } : {}),
        message: c.message,
      },
    ]);
  const notBuilt = new Set(
    ((record["notBuilt"] as { readonly choices?: ReadonlyArray<string> } | undefined)?.choices ??
      []) as ReadonlyArray<string>,
  );
  return {
    contract: record["contract"] as number,
    typedBytes: typedBytes(() => doc),
    types: order.map((type) => ({
      type,
      ...(descriptions.has(type) ? { description: descriptions.get(type)! } : {}),
      variants: variants.get(type)!,
      filters: whereOf(type),
      sorts: sortsOf(type),
      groupKeys: groupKeysOf(type),
      gets: gettable?.has(type) ?? true,
      watches: watchable?.has(type) ?? true,
      reads: readsOf(type),
      actions: actionsOn(type),
      creates: creating.has(type),
      writes: writesOf(type),
    })),
    // What this core knows but doesn't act on isn't offered: no client lists it.
    choices: fieldsOf(((doc["properties"] as Node | undefined)?.["choices"] as Node) ?? {}).filter(
      (f) => !notBuilt.has(f.key),
    ),
    meanings: (code) => meanings.get(code) ?? [],
    names: names(record),
  };
};
