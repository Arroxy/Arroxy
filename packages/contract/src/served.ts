// What `get` on the schema ref serves (ARCHITECTURE.md, Contract and
// handshake, "Everything the core names is a code with parameters"): the
// whole contract as one JSON Schema document (draft 2020-12), built from
// the strict codecs, so every code and `where` field is a closed value; and
// the code catalog with each code's cause, English message and parameters'
// schema.  Schemas with an identifier, such as each record type's Where,
// Ref and Layer, are defined once in `$defs` and referred to everywhere
// else, which keeps a tool list built from it small.  Each choice carries
// its description on its key, each enum value its own in `x-values`, and
// each string that is a site's text, or made from it, marked `x-site-text`
// (marks.ts).  A code's param that is a ref is served as an object marked
// `x-ref`, to be read as `$defs/Ref`.

import { Schema } from "effect";
import { CONTRACT_VERSION, methods, Refusal } from "./calls.ts";
import { BUILT_IN_PREFIX } from "./base.ts";
import { Layer } from "./choices.ts";
import { literalOf, registry } from "./codec.ts";
import { actionOn, catalog, noticePlaces } from "./codes.ts";
import { type OffParts, type Area, partsOff, valuesEnum } from "./areas.ts";

const strictMethods = Object.fromEntries(
  Object.entries(methods).map(([name, m]) => [
    name,
    // `stream` as the method's own, so the served contract tells `watch`
    // from a call.
    Schema.Struct({
      payload: m.payload.strict,
      answer: m.success.strict,
      stream: literalOf("Stream", m.stream, m.stream ? "A stream of events" : "One answer"),
    }),
  ]),
);

const Contract = Schema.Struct({
  methods: Schema.Struct(strictMethods),
  refusal: Refusal.strict,
  choices: Layer.strict,
});

export const contractJsonSchema = (): { readonly [k: string]: unknown } => {
  const doc = Schema.toJsonSchemaDocument(Contract, {
    onExcessProperty: "error",
    includeAnnotationKey: (k) => k === "x-values" || k === "x-site-text" || k === "x-ref",
  });
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    ...doc.schema,
    $defs: doc.definitions,
  };
};

// An action's places as the schema serves them: `on`, every record type
// that offers it, its own or on its notices, and `onNotice`, those that
// offer it only on their notices.
const servedOn = (places: ReadonlyArray<string>) => {
  const noticeOf = Object.entries(noticePlaces).map(([type, place]) => [place, type] as const);
  const typeOf = new Map<string, string>(noticeOf);
  const on = [...new Set(places.map((p) => typeOf.get(p) ?? p))];
  const onNotice = on.filter((t) => !places.includes(t));
  return { on, ...(onNotice.length === 0 ? {} : { onNotice }) };
};

export const codeInfos = () =>
  Object.entries(catalog).flatMap(([kind, table]) =>
    Object.entries(
      table as {
        readonly [code: string]: {
          readonly message: string;
          readonly params: Schema.Struct.Fields;
        };
      },
    ).map(([code, entry]) => ({
      code,
      kind,
      ...("cause" in entry ? { cause: entry.cause as string } : {}),
      ...("carries" in entry ? { carries: entry.carries as string } : {}),
      ...(kind === "action" ? servedOn(actionOn[code as keyof typeof actionOn]) : {}),
      message: entry.message,
      params: Schema.toJsonSchemaDocument(Schema.Struct(entry.params), {
        includeAnnotationKey: (k) => k === "x-site-text" || k === "x-ref",
      }).schema,
    })),
  );

// Every other described value: each named enum's values and every `_tag`,
// so a client finds the message of any value it doesn't know.  The coded
// tables above are left out here, since they are served whole.
const tables = new Set([
  "NoticeCode",
  "HoldCode",
  "FailureCode",
  "TurnedAwayCode",
  "DraftTurnedAwayCode",
  "LeftOutCode",
  "WaitCode",
  "ActionCode",
  "SkipCode",
  "ProblemCode",
  "IgnoredCode",
  "ReasonCode",
  "EditableCode",
  "NeedCode",
  "FolderStateCode",
  "IfStoppedCode",
  "UpdateHowCode",
  "RankReasonCode",
  "SuggestionCode",
]);
// No value takes parameters: each is served with the schema of none, as a
// code without parameters is.
const none = () => Schema.toJsonSchemaDocument(Schema.Struct({})).schema;
export const valueInfos = () =>
  [...registry.entries()]
    .filter(([name]) => !tables.has(name))
    .flatMap(([name, values]) =>
      Object.entries(values).map(([code, message]) =>
        name === "Tag"
          ? { code, kind: "tag", message, params: none() }
          : { code, kind: "value", enum: name, message, params: none() },
      ),
    );

/**
 * The enums whose values a client lists on their own, as a pick list a
 * newer core may grow, so the client has no words of its own for a value
 * it never saw: the schema record serves them as `enums`, which `find` with
 * `fields` fetches alone beside the names, where `codes` serves every enum
 * whole but only with the catalog.  Add an enum here when a screen or
 * command lists its values for a person to pick from; an enum a client
 * only meets inside a coded message reaches it through that message's
 * params.  Each is the registry's own entry, so its messages are stated once.
 */
export const listedEnums = ["SignInMode"] as const;
export const enumInfos = () =>
  listedEnums.map((name) => ({
    enum: name,
    values: Object.entries(registry.get(name) ?? {}).map(([value, message]) => ({
      value,
      message,
    })),
  }));

type Node = { [k: string]: unknown };
const isNode = (v: unknown): v is Node => typeof v === "object" && v !== null && !Array.isArray(v);
const pascal = (tag: string) =>
  tag
    .split("_")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join("");
// The values an enum of the served document loses with `off`, by the enum's
// name: a ref's tag where records are named, a setting's key, a group key, a
// sort, a built-in profile, a choice's value, a record's field, a code.
const offValues = (name: string, off: OffParts): ReadonlySet<string> =>
  name === "RecordType" || name === "Tag"
    ? off.refs
    : name === "SettingKey"
      ? off.settings
      : name === "ChoiceKey"
        ? off.choices
        : name.endsWith("GroupKey")
          ? off.groupBy
          : // A summary names some actions by what they did (`ActionDid`).
            name === "ActionCode" || name === "ActionDid"
            ? off.actions
            : name === "BuiltInCode"
              ? new Set([...off.builtIns].map((key) => key.slice(BUILT_IN_PREFIX.length)))
              : /(?:Code|Reason)$/.test(name)
                ? off.codes
                : name === "Sort"
                  ? off.sorts
                  : new Set([
                      ...(off.enums.get(name) ?? []),
                      ...[...off.values].flatMap(([key, vs]) =>
                        valuesEnum(key) === name ? vs : [],
                      ),
                      ...[...off.fields].flatMap(([tag, fs]) =>
                        `${pascal(tag)}Field` === name ? fs : [],
                      ),
                    ]);
// The one value a member's property `prop` takes, as a union member of a
// tagged union names its tag.
const only = (m: unknown, prop: string): string | undefined => {
  const e = isNode(m) && isNode(m["properties"]) ? m["properties"][prop] : undefined;
  const values = isNode(e) ? e["enum"] : undefined;
  return Array.isArray(values) && values.length === 1 ? String(values[0]) : undefined;
};
const onlyTag = (m: unknown) => only(m, "_tag");
// A union member that is all an off area's: one of its refs or records,
// a call on one (its `of` or `ref`), a setting's edit or record, an action,
// or another of its codes.
const isOff = (m: unknown, off: OffParts): boolean => {
  if (!isNode(m) || !isNode(m["properties"])) return false;
  const p = m["properties"];
  const tag = onlyTag(m) ?? "";
  const code = only(m, "code") ?? "";
  if (off.refs.has(tag) || off.actions.has(code) || off.codes.has(code)) return true;
  return [p["of"], p["ref"]].some(
    (r) =>
      off.refs.has(onlyTag(r) ?? "") ||
      (onlyTag(r) === "setting" && off.settings.has(only(r, "key") ?? "")),
  );
};
// The fields `off` owns of a record's schema, which its tag names, of a
// removal's item, which its ref does, of a set's page, of a write's report on
// one, or of a plan's word on an input.
const ownedFields = (node: Node, off: OffParts): ReadonlyArray<string> => {
  const p = node["properties"];
  if (!isNode(p)) return [];
  const own = off.fields.get(onlyTag(node) ?? "");
  if (own !== undefined) return own;
  if (p["next"] !== undefined && p["actions"] !== undefined) return off.page;
  if (isNode(p["ref"]) && p["ref"]["$ref"] === "#/$defs/RemovableRef") return off.removal;
  if (p["taken"] !== undefined && p["repeatOf"] !== undefined) return [...off.planned];
  return p["outcome"] !== undefined && p["reach"] !== undefined ? off.report : [];
};
// Whether a value is an off ref, or can't be given without one, as what it needs is.
const needsOff = (v: unknown, off: OffParts): boolean => {
  if (!isNode(v)) return false;
  // A list of such things.
  if (isNode(v["items"])) return needsOff(v["items"], off);
  if (!isNode(v["properties"])) return false;
  const p = v["properties"];
  return (
    off.refs.has(onlyTag(v) ?? "") ||
    ((v["required"] ?? []) as ReadonlyArray<string>).some((k) => needsOff(p[k], off))
  );
};
// What an edit's intent takes, `node`, without the forms of it `own` names: a
// union's member that needs one goes, and any other loses the field.
const withoutForms = (node: unknown, own: ReadonlyArray<string> | undefined): unknown => {
  if (own === undefined || !isNode(node)) return node;
  const needs = (m: unknown) =>
    isNode(m) && ((m["required"] ?? []) as ReadonlyArray<string>).some((f) => own.includes(f));
  if (Array.isArray(node["anyOf"]))
    return {
      ...node,
      anyOf: node["anyOf"].filter((m) => !needs(m)).map((m) => withoutForms(m, own)),
    };
  const props = node["properties"];
  return !isNode(props)
    ? node
    : {
        ...node,
        properties: Object.fromEntries(Object.entries(props).filter(([f]) => !own.includes(f))),
      };
};
// `node` without what `off` owns, within the definition named `name`: each
// union member of an off ref, each property that needs one (`needsOff`), each property of an off choice, setting or preference, an off input of an add, an
// off field of a ref's `where`, of its record, of a set's page, of its edit's
// patch, of a removal or of a report, and an off value of the enums `offValues` names.
const strip = (node: unknown, off: OffParts, name: string): unknown => {
  if (Array.isArray(node)) return node.map((x) => strip(x, off, name));
  if (!isNode(node)) return node;
  const out: Node = {};
  const fields = new Set([
    ...off.settings,
    ...off.preferences,
    ...[...off.where].flatMap(([tag, fs]) => (`${pascal(tag)}Where` === name ? fs : [])),
    ...ownedFields(node, off),
    ...(isNode(node["properties"])
      ? Object.entries(node["properties"]).flatMap(([p, v]) => (needsOff(v, off) ? [p] : []))
      : []),
  ]);
  for (const [k, v] of Object.entries(node)) {
    if (k === "anyOf" && Array.isArray(v)) {
      out[k] = v
        .filter(
          (m) =>
            !isOff(m, off) &&
            !(name === "RemovableRef" && off.removes.has(onlyTag(m) ?? "")) &&
            !(name === "Input" && off.inputs.has(onlyTag(m) ?? "")),
        )
        .map((m) => withoutPatchFields(m, off))
        .filter((m) => m !== undefined)
        .map((m) => strip(m, off, name));
    } else if (k === "properties" && isNode(v)) {
      out[k] = Object.fromEntries(
        Object.entries(v)
          .filter(([p]) => !off.choices.has(p) && !fields.has(p))
          .map(([p, x]) => [p, strip(withoutForms(x, off.forms.get(p)), off, name)]),
      );
    } else if (k === "required" && Array.isArray(v)) {
      out[k] = v.filter((p) => !off.choices.has(p) && !fields.has(p));
    } else if ((k === "enum" || k === "x-values") && offValues(name, off).size > 0) {
      const gone = offValues(name, off);
      out[k] = Array.isArray(v)
        ? v.filter((x) => !gone.has(String(x)))
        : isNode(v)
          ? Object.fromEntries(Object.entries(v).filter(([x]) => !gone.has(x)))
          : v;
    } else out[k] = strip(v, off, name);
  }
  return out;
};
// An edit item of a ref whose patch has fields `off` owns, without them; none
// for one that needs such a field, as nothing it asks is left.
const withoutPatchFields = (m: unknown, off: OffParts): unknown => {
  if (!isNode(m) || !isNode(m["properties"])) return m;
  const ref = m["properties"]["ref"];
  const patch = m["properties"]["patch"];
  const gone = off.patch.get(onlyTag(ref) ?? "");
  if (gone === undefined || !isNode(patch) || !isNode(patch["properties"])) return m;
  if (((patch["required"] ?? []) as ReadonlyArray<string>).some((p) => gone.includes(p)))
    return undefined;
  const props = Object.fromEntries(
    Object.entries(patch["properties"]).filter(([p]) => !gone.includes(p)),
  );
  return { ...m, properties: { ...m["properties"], patch: { ...patch, properties: props } } };
};
// The definitions the document still refers to, from its root: one only an
// off area used goes with it.
const reachable = (doc: Node, defs: Node): Node => {
  const kept = new Set<string>();
  const visit = (v: unknown): void => {
    if (Array.isArray(v)) return v.forEach(visit);
    if (!isNode(v)) return;
    const ref = v["$ref"];
    if (typeof ref === "string" && ref.startsWith("#/$defs/")) {
      const def = ref.slice("#/$defs/".length);
      if (!kept.has(def)) {
        kept.add(def);
        visit(defs[def]);
      }
    }
    for (const [k, x] of Object.entries(v)) if (k !== "$defs") visit(x);
  };
  visit(doc);
  return Object.fromEntries(Object.entries(defs).filter(([k]) => kept.has(k)));
};
// The whole document, built once: building it takes a while, and every
// caller gets a copy of its own.
let whole: Node | undefined;
const wholeSchema = () => (whole ??= contractJsonSchema() as Node);
const servedSchema = (off: OffParts) => {
  const doc = wholeSchema();
  if (off.none) return JSON.parse(JSON.stringify(doc)) as Node;
  const defs = Object.fromEntries(
    Object.entries(doc["$defs"] as Node).map(([name, d]) => [name, strip(d, off, name)]),
  );
  const root = strip({ ...doc, $defs: undefined }, off, "") as Node;
  return { ...root, $defs: reachable(root, defs) };
};
// The catalog without an off area's actions, other codes and ref tags, and
// without the values `schema`, the document served with it, has lost: those
// `offValues` names, and every value of an enum only an off area used.
const servedCodes = (off: OffParts, schema: Node) => {
  const codes = [...codeInfos(), ...valueInfos()];
  if (off.none) return codes;
  const defs = schema["$defs"] as Node;
  // A tag an input shares with something still served stays.
  const document = JSON.stringify(schema);
  const inputGone = (tag: string) => off.inputs.has(tag) && !document.includes(`"enum":["${tag}"]`);
  const gone = (name: string) =>
    Object.hasOwn(whole!["$defs"] as Node, name) && !Object.hasOwn(defs, name);
  return codes
    .filter((c) =>
      c.kind === "action"
        ? !off.actions.has(c.code)
        : c.kind === "tag"
          ? !off.refs.has(c.code) && !inputGone(c.code)
          : "enum" in c
            ? !gone(c.enum) && !offValues(c.enum, off).has(c.code)
            : !off.codes.has(c.code),
    )
    .map((c) => ({
      ...c,
      // Nor is an action said to be on a record nobody is served.
      ...("on" in c ? { on: c.on.filter((t) => !off.refs.has(t)) } : {}),
      params: strip(c.params, off, ""),
    }));
};

/**
 * `served`, built a part at each `next`, for a core that lets its other
 * clients in between them.
 */
export const servedInParts = function* (off: ReadonlyArray<Area> = []) {
  const parts = partsOff(off);
  wholeSchema();
  yield;
  const jsonSchema = servedSchema(parts);
  yield;
  return { contract: CONTRACT_VERSION, jsonSchema, codes: servedCodes(parts, jsonSchema) };
};

/**
 * The whole contract as a core serves it with the areas `off` turned
 * off (areas.ts): without what they own, so no client built from it
 * names any of it.
 */
export const served = (off: ReadonlyArray<Area> = []) => {
  const building = servedInParts(off);
  for (;;) {
    const part = building.next();
    if (part.done) return part.value;
  }
};
