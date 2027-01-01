// What `describe` answers: Arroxy's record types, their filters, fields and
// actions, the choices and a code's meaning, read from the served schema
// through `client`'s reader (never a second reader of its layout).  Every
// answer is compact and fits one result: the index names the types, a
// type's view lists its fields shallowly, and a path narrows to one field,
// whose parts then show one level deeper.  The sizes come from the schema,
// never from a table here, so a field the core adds appears with no change.

import type { Field, SchemaView, TypeInfo } from "@arroxy/client/schema";
import { chosen } from "@arroxy/contract/codec";

type Obj = { readonly [k: string]: unknown };

/** Words listed in a compact field before the rest is left to a path. */
const WORDS = 12;
/** Words a narrowed field lists. */
const MANY = 200;

// A field as it reads in a list: its kind, a few of its words, and the names
// of the parts a path reaches.
const brief = (f: Field): Obj => ({
  key: f.key,
  // The adapter reads a typed size at any byte field (untrusted.ts, `sizesRead`).
  takes: f.bytes === undefined ? f.takes : [...f.takes, "a size such as 5M or 1.5G"],
  ...(f.list ? { list: true } : {}),
  ...(f.required ? { required: true } : {}),
  ...(f.unsets === true ? { unsets: true } : {}),
  ...(f.words.length === 0
    ? {}
    : f.words.length <= WORDS
      ? { words: f.words }
      : { words: f.words.slice(0, WORDS), moreWords: f.words.length - WORDS }),
  ...(f.description === undefined ? {} : { description: f.description }),
  ...(f.parts === undefined ? {} : { parts: f.parts.map((p) => p.key) }),
  ...(f.tagged === undefined ? {} : { tagged: f.tagged.map((t) => t.tag) }),
});

// A narrowed field: all its words, and its parts and members briefly.
const full = (f: Field): Obj => ({
  ...brief(f),
  moreWords: f.words.length > MANY ? f.words.length - MANY : undefined,
  ...(f.words.length === 0 ? {} : { words: f.words.slice(0, MANY) }),
  ...(f.parts === undefined ? {} : { parts: f.parts.map(brief) }),
  ...(f.tagged === undefined
    ? {}
    : {
        tagged: f.tagged.map((t) => ({
          tag: t.tag,
          ...(t.description === undefined ? {} : { description: t.description }),
          parts: t.parts.map(brief),
        })),
      }),
});

const partOf = (f: Field, key: string): Field | undefined =>
  f.parts?.find((p) => p.key === key) ??
  (() => {
    const t = f.tagged?.find((m) => m.tag === key);
    return t === undefined
      ? undefined
      : ({
          key: t.tag,
          takes: ["json"],
          words: [],
          list: false,
          required: false,
          ...(t.description === undefined ? {} : { description: t.description }),
          parts: t.parts,
        } satisfies Field);
  })();

const typeOf = (view: SchemaView, type: string): TypeInfo | undefined =>
  view.types.find((t) => t.type === type);

// What an edit of a type writes that no record of it shows (`TypeInfo.writes`),
// less the one thing only a program reports of itself: its own crash, which an
// agent would be making up.
const writesOf = (t: TypeInfo): ReadonlyArray<Field> => (t.type === "diagnostics" ? [] : t.writes);

/** The sections of a type's view a path starts with. */
export const SECTIONS = ["filters", "fields", "actions"] as const;

/** `describe` with nothing: every record type, and where to go next. */
export const index = (view: SchemaView): Obj => ({
  contract: view.contract,
  types: view.types.map((t) => ({
    type: t.type,
    ...(t.description === undefined ? {} : { description: t.description }),
    find: t.filters !== undefined,
    creates: t.creates,
    actions: t.actions.length,
  })),
  also: ["choices"],
  next: [
    { tool: "describe", arguments: { type: "<a type above>" } },
    { tool: "describe", arguments: { type: "choices" } },
    { tool: "describe", arguments: { code: "<a code an answer named>" } },
  ],
});

/**
 * A type's view: its `find` filters, sorts and the names its `fields` takes,
 * the fields an edit of its record writes, and its actions.
 */
const typeView = (t: TypeInfo): Obj => ({
  type: t.type,
  ...(t.description === undefined ? {} : { description: t.description }),
  find:
    t.filters === undefined
      ? false
      : { filters: t.filters.map(brief), sorts: t.sorts, fields: t.reads },
  creates: t.creates,
  variants: t.variants.map((v) => ({
    ref: v.ref.map(brief),
    fields: [...v.spec, ...writesOf(t)].map(brief),
  })),
  // An action only a notice of the record offers says so: get the record
  // to find the notice that has it.
  actions: t.actions.map((a) => ({
    code: a.code,
    message: a.message,
    carries: a.carries,
    params: a.params.map((p) => p.key),
    ...(a.onNotice === true ? { onNotice: true } : {}),
  })),
});

const nothing = (what: string, near: ReadonlyArray<string>): Obj => ({
  error: `no such ${what}`,
  ...(near.length === 0 ? {} : { allowed: near }),
});

/**
 * `describe {type}`, and with `path` the one field, filter or action it
 * names: `["filters", key, ...parts]`, `["fields", key, ...parts]` or
 * `["actions", code, ...params]`, or a section alone, all it holds: a
 * type's fields as each variant of its ref has them.
 * `type` may also be `choices`.
 */
export const describeType = (
  view: SchemaView,
  type: string,
  path: ReadonlyArray<string> | undefined,
): Obj => {
  if (type === "choices") {
    if (path === undefined || path.length === 0) return { type, choices: view.choices.map(brief) };
    const [key, ...rest] = path;
    const f = view.choices.find((c) => c.key === key);
    if (f === undefined)
      return nothing(
        "choice",
        view.choices.map((c) => c.key),
      );
    return narrowed(f, rest, `choices ${key}`);
  }
  const t = typeOf(view, type);
  if (t === undefined) return nothing("record type", [...view.types.map((x) => x.type), "choices"]);
  if (path === undefined || path.length === 0) return typeView(t);
  const [section, key, ...rest] = path;
  if (section !== "filters" && section !== "fields" && section !== "actions")
    return nothing("section", SECTIONS);
  // A section alone: all it holds, the fields by variant as the type's view lists them.
  if (key === undefined) {
    const view = typeView(t);
    return section === "actions"
      ? { type: t.type, actions: view["actions"] }
      : section === "filters"
        ? { type: t.type, filters: (t.filters ?? []).map(brief) }
        : { type: t.type, variants: view["variants"] };
  }
  if (section === "actions") {
    const a = t.actions.find((x) => x.code === key);
    if (a === undefined)
      return nothing(
        "action",
        t.actions.map((x) => x.code),
      );
    if (rest.length === 0)
      return {
        action: a.code,
        message: a.message,
        carries: a.carries,
        params: a.params.map(full),
        ...(a.onNotice === true ? { onNotice: true } : {}),
      };
    const p = a.params.find((x) => x.key === rest[0]);
    if (p === undefined)
      return nothing(
        "param",
        a.params.map((x) => x.key),
      );
    return narrowed(p, rest.slice(1), `${a.code} ${p.key}`);
  }
  const fields =
    section === "filters"
      ? (t.filters ?? [])
      : [...t.variants.flatMap((v) => v.spec), ...writesOf(t)];
  const f = fields.find((x) => x.key === key);
  // A name a find reads is listed as its `fields` too, and is no field an
  // edit writes, which is all this path narrows.
  if (f === undefined && section === "fields" && t.reads.includes(key))
    return {
      error: `${key} is a name find takes in its fields, not a field an edit writes; describe tells more of those alone`,
      allowed: fields.map((x) => x.key),
    };
  if (f === undefined)
    return nothing(
      section === "filters" ? "filter" : "field",
      fields.map((x) => x.key),
    );
  return narrowed(f, rest, `${section} ${key}`);
};

const narrowed = (f: Field, rest: ReadonlyArray<string>, at: string): Obj => {
  let node = f;
  const walked: Array<string> = [];
  for (const step of rest) {
    const next = partOf(node, step);
    if (next === undefined)
      return nothing(`part of ${at}${walked.length === 0 ? "" : ` ${walked.join(" ")}`}`, [
        ...(node.parts?.map((p) => p.key) ?? []),
        ...(node.tagged?.map((t) => t.tag) ?? []),
      ]);
    walked.push(step);
    node = next;
  }
  return full(node);
};

/**
 * `describe {code}`: the English words of the code, whichever kinds of code
 * it is, in `kinds`' order, each `{param}` left in its place and a choice of
 * words between counts or values made as for any other.  A value several enums share has each of its
 * meanings, once each, with the enums that give it that meaning.
 */
export const describeCode = (view: SchemaView, code: string, kinds: ReadonlyArray<string>): Obj => {
  const found = view.meanings(code).filter((m) => kinds.includes(m.kind));
  const meanings = kinds.flatMap((kind) => {
    const own = found.filter((m) => m.kind === kind);
    if (kind !== "value") return own.map((m) => ({ kind, message: chosen(m.message, {}) }));
    const byMessage = new Map<string, Array<string>>();
    for (const m of own)
      byMessage.set(m.message, [
        ...(byMessage.get(m.message) ?? []),
        ...(m.enum === undefined ? [] : [m.enum]),
      ]);
    return [...byMessage].map(([message, enums]) => ({ kind, message, enums }));
  });
  return meanings.length === 0 ? nothing("code", []) : { code, meanings };
};
