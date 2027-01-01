// One definition, two codecs (ARCHITECTURE.md, Contract and handshake, "One
// integer contract version").  Every schema in the contract is a `Def`: a
// pair built once from the same table, so the two can never disagree on a
// shape.
//
//   strict    the front's input codec.  Every enum and union is closed, and
//             the front decodes with excess properties as errors, so a field
//             or method the core doesn't know is `unsupported` and a value it
//             doesn't know `invalid`, with its path and allowed values
//             (decode.ts).  The core also encodes what it sends with it.
//   lenient   the client's read codec.  An unknown field is absent, except
//             in a value a user writes (`vstruct`), which keeps it, unread,
//             so writing back what was read loses nothing; an unknown enum
//             value, union member or record type stays in place as unknown,
//             keeping its code and message, so one newer value never fails
//             the record, page or event around it, nor blanks a screen.
//
// Only enums, unions and a shortcut's key (writes.ts, `Hotkey`) differ
// between the two; a struct, array or optional key is the same constructor
// applied to each side.  A field may be a plain schema when it is the same
// on both sides (ids, strings, numbers).

import { Schema, SchemaTransformation } from "effect";
import { tagMessages } from "./tags.ts";

export interface Def<S extends Schema.Top = Schema.Top, L extends Schema.Top = Schema.Top> {
  readonly strict: S;
  readonly lenient: L;
}
export type Field = Schema.Top | Def;
export type StrictOf<F> =
  F extends Def<infer S extends Schema.Top, Schema.Top> ? S : Extract<F, Schema.Top>;
export type LenientOf<F> =
  F extends Def<Schema.Top, infer L extends Schema.Top> ? L : Extract<F, Schema.Top>;

// What the core accepts, and what a client reads.
export type In<F extends Field> = StrictOf<F>["Type"];
export type Read<F extends Field> = LenientOf<F>["Type"];

const isDef = (f: Field): f is Def =>
  typeof f === "object" && f !== null && "strict" in f && "lenient" in f;
export const pair = <S extends Schema.Top, L extends Schema.Top>(
  strict: S,
  lenient: L,
): Def<S, L> => ({ strict, lenient });
const lift = (f: Field): Def => (isDef(f) ? f : pair(f, f));

export const Json = Schema.Json;
export const JsonObject = Schema.Record(Schema.String, Schema.Json);

// ---- Every string the core sends is decided where its field is declared
// (ARCHITECTURE.md, Contract and handshake, "Every string the core sends"): a site's text, or text the core made from it,
// is `SiteText`, which the served schema marks `x-site-text` so an agent's
// adapter sends it as data, never as an instruction; everything else is
// `OwnText`, the core's own words and values (a key, a version, a tool, a
// path the person chose).  A plain `Schema.String` in a shape the core sends
// fails the contract test.  `OwnJson` and `SiteJson` do the same for a free
// JSON value, where a site's mark covers every string inside it.  `OwnText`'s
// mark stays out of the served schema, which carries only what is site text.
const siteText = { "x-site-text": true } as never;
const ownText = { "x-own-text": true } as never;
export const SiteText = Schema.String.annotate(siteText);
export const OwnText = Schema.String.annotate(ownText);
export const SiteJson = Schema.Json.annotate(siteText);
export const OwnJson = Schema.Json.annotate(ownText);
export const SiteJsonObject = Schema.Record(Schema.String, SiteJson);
export const OwnJsonObject = Schema.Record(Schema.String, OwnJson);
// A ref as a code's param holds it: codes.ts can't name `Ref`, since refs.ts is
// built on it.  The served schema marks it `x-ref`, and a reader of the marks
// reads the value by `Ref`'s own definition, where a site's ids are marked.
export const RefJsonObject = OwnJsonObject.annotate({ "x-ref": true } as never);

export type Fields = { readonly [k: string]: Field };
export type SFields<F extends Fields> = { readonly [K in keyof F]: StrictOf<F[K]> };
export type LFields<F extends Fields> = { readonly [K in keyof F]: LenientOf<F[K]> };
export const side = (f: Fields, s: "strict" | "lenient") =>
  Object.fromEntries(Object.entries(f).map(([k, v]) => [k, lift(v)[s]])) as Schema.Struct.Fields;

export const struct = <const F extends Fields>(
  f: F,
): Def<Schema.Struct<SFields<F>>, Schema.Struct<LFields<F>>> =>
  pair(Schema.Struct(side(f, "strict")), Schema.Struct(side(f, "lenient"))) as never;

// ---- Every value the core sends is described.  Each enum is registered
// under its name with each value's English message, served in the catalog
// and as `x-values`, so a client shows the message of a value it doesn't
// know (decode.ts, `messageFor`) and no enum goes undescribed.  A `_tag`'s
// message comes from `tags.ts`.

export const registry = new Map<string, { [value: string]: string }>();
const register = (name: string, messages: { readonly [value: string]: string }) => {
  const known = registry.get(name) ?? {};
  for (const [v, m] of Object.entries(messages)) {
    if (known[v] !== undefined && known[v] !== m) throw new Error(`${name}.${v} has two messages`);
    known[v] = m;
  }
  registry.set(name, known);
};
const described = <S extends Schema.Top>(
  s: S,
  name: string,
  messages: { readonly [value: string]: string },
): S => {
  register(name, messages);
  return s.annotate({ "x-values": messages } as never) as S;
};

type TagF<T extends string> = { readonly _tag: Schema.Literal<T> };
const tagLiteral = <T extends string>(tag: T): Schema.Literal<T> => {
  const message = tagMessages[tag];
  if (message === undefined) throw new Error(`the tag ${tag} has no message in tags.ts`);
  return described(Schema.Literal(tag), "Tag", { [tag]: message });
};
export const tagged = <const T extends string, const F extends Fields>(
  tag: T,
  f: F,
): Def<Schema.Struct<TagF<T> & SFields<F>>, Schema.Struct<TagF<T> & LFields<F>>> => {
  const t = tagLiteral(tag);
  return pair(
    Schema.Struct({ _tag: t, ...side(f, "strict") }),
    Schema.Struct({ _tag: t, ...side(f, "lenient") }),
  ) as never;
};

// A value a user writes, such as a choice's or a setting's.  On the read
// side it keeps every key it doesn't know, at any depth, and encodes them
// back, so an older client that writes back what it read, or exports it,
// never unsets what a newer core added.
type Rest = readonly [typeof JsonObject];
export const vstruct = <const F extends Fields>(
  f: F,
): Def<Schema.Struct<SFields<F>>, Schema.StructWithRest<Schema.Struct<LFields<F>>, Rest>> =>
  pair(
    Schema.Struct(side(f, "strict")),
    Schema.StructWithRest(Schema.Struct(side(f, "lenient")), [JsonObject]),
  ) as never;

export const vtagged = <const T extends string, const F extends Fields>(
  tag: T,
  f: F,
): Def<
  Schema.Struct<TagF<T> & SFields<F>>,
  Schema.StructWithRest<Schema.Struct<TagF<T> & LFields<F>>, Rest>
> => {
  const t = tagLiteral(tag);
  return pair(
    Schema.Struct({ _tag: t, ...side(f, "strict") }),
    Schema.StructWithRest(Schema.Struct({ _tag: t, ...side(f, "lenient") }), [JsonObject]),
  ) as never;
};

// A check only the core applies, such as a range's min at most its max; a
// client reads what the core sent without judging it.  `problem` names the
// refusal's problem code when it isn't `invalid`.
export const checked = <D extends Def>(d: D, filter: Parameters<D["strict"]["check"]>[0]): D =>
  pair((d.strict.check as (f: unknown) => Schema.Top)(filter), d.lenient) as never;

export const opt = <F extends Field>(
  f: F,
): Def<Schema.optionalKey<StrictOf<F>>, Schema.optionalKey<LenientOf<F>>> =>
  pair(Schema.optionalKey(lift(f).strict), Schema.optionalKey(lift(f).lenient)) as never;

export const arr = <F extends Field>(
  f: F,
): Def<Schema.$Array<StrictOf<F>>, Schema.$Array<LenientOf<F>>> =>
  pair(Schema.Array(lift(f).strict), Schema.Array(lift(f).lenient)) as never;

export const nullOr = <F extends Field>(
  f: F,
): Def<Schema.NullOr<StrictOf<F>>, Schema.NullOr<LenientOf<F>>> =>
  pair(Schema.NullOr(lift(f).strict), Schema.NullOr(lift(f).lenient)) as never;

// A field's description is English documentation the served schema carries
// for a person or agent reading it, shown beside the field: no code stands
// behind it, so no client catalog replaces it.  It sits on the key itself,
// so a shared, identified schema is referred to, never copied to carry it.
// An optional key; without a description, plain `opt`.
export const optDescribed = <F extends Field>(
  f: F,
  description: string | undefined,
): Def<Schema.optionalKey<StrictOf<F>>, Schema.optionalKey<LenientOf<F>>> =>
  description === undefined
    ? opt(f)
    : (pair(
        Schema.optionalKey(lift(f).strict).annotateKey({ description }),
        Schema.optionalKey(lift(f).lenient).annotateKey({ description }),
      ) as never);

// A required key; without a description, the field as it is.
export const reqDescribed = <F extends Field>(f: F, description: string | undefined): F =>
  description === undefined
    ? f
    : (pair(
        lift(f).strict.annotateKey({ description }),
        lift(f).lenient.annotateKey({ description }),
      ) as never);

export const annotate = <F extends Field>(f: F, a: Schema.Annotations.Annotations): F =>
  (isDef(f)
    ? pair(f.strict.annotate(a as never), f.lenient.annotate(a as never))
    : f.annotate(a as never)) as never;

// ---- What stays in place on the read side.

// A value of an enum this client doesn't know.  Branded so client code can
// hold one only by reading it: a typo in client code fails to compile.
export const UnknownCode = OwnText.pipe(Schema.brand("UnknownCode"));
// A member of an untagged union this client doesn't know, kept as it came.
export const UnknownValue = OwnJson.pipe(Schema.brand("UnknownValue"));

// A member of a tagged union (a record type, an event, a wait reason, …) this
// client doesn't know, or one whose body it can't read.  `message` is the
// core's English text, which a client shows for what it can't render.
// "unknown" is reserved: no union uses it as a tag.
export const Unknown = Schema.TaggedStruct("unknown", {
  tag: Schema.String,
  message: Schema.optionalKey(Schema.String),
  body: JsonObject,
});
const Wire = Schema.StructWithRest(Schema.Struct({ _tag: Schema.String }), [JsonObject]);
const Kept = Wire.pipe(
  Schema.decodeTo(
    Unknown,
    SchemaTransformation.transform({
      decode: ({ _tag, ...body }: typeof Wire.Type) =>
        typeof body["message"] === "string"
          ? { _tag: "unknown" as const, tag: _tag, message: body["message"], body }
          : { _tag: "unknown" as const, tag: _tag, body },
      encode: ({ tag, body }: typeof Unknown.Encoded) => ({ ...body, _tag: tag }),
    }),
  ),
);

type Strict<M extends ReadonlyArray<Field>> = { readonly [K in keyof M]: StrictOf<M[K]> };
type Lenient<M extends ReadonlyArray<Field>> = { readonly [K in keyof M]: LenientOf<M[K]> };

// A closed set of string values on input; open on read.  `messages` maps
// each value to its English message; its keys are the values, in order.
// Each name is defined once: the served schema refers to it by name, and
// asking for a name again returns the same enum.  A message describes its
// value for a list or a catalog ("The network: downloads"), which reads
// wrong inside a code's message ("Waiting for a free {resource} slot"), so
// `phrases`, when given, words each value there ("download"): lowercase
// unless it starts with a name, and fit for every message that takes it.
// A message that needs other words for a value carries them itself (core
// english.ts).  Without either, a code's message puts in the value.
type Keys<M> = Extract<keyof M, string>;
type EnumDef<M> = Def<
  Schema.Literals<readonly [Keys<M>, ...Array<Keys<M>>]>,
  Schema.Union<
    readonly [Schema.Literals<readonly [Keys<M>, ...Array<Keys<M>>]>, typeof UnknownCode]
  >
>;
type Words = { readonly [value: string]: string };
const enums = new Map<string, Def>();
const defineEnum = (name: string, messages: Words, phrases: Words | undefined): Def => {
  const values = Object.keys(messages) as unknown as readonly [string, ...Array<string>];
  if (values.length === 0) throw new Error(`${name} has no values`);
  const known = enums.get(name);
  if (known !== undefined) {
    if (
      JSON.stringify(registry.get(name)) !== JSON.stringify(messages) ||
      JSON.stringify(known.strict.ast.annotations?.["x-phrases"]) !== JSON.stringify(phrases)
    )
      throw new Error(`the enum ${name} is defined twice, differently`);
    return known;
  }
  // One value is a bare literal, so its description sits on the value itself.
  const literals = values.length === 1 ? Schema.Literal(values[0]) : Schema.Literals(values);
  const strict = described(literals, name, messages).annotate({
    identifier: name,
    ...(phrases === undefined ? {} : { "x-phrases": phrases }),
  } as never);
  const d = pair(strict, Schema.Union([strict, UnknownCode]));
  enums.set(name, d);
  return d;
};
export const enumOf = <const M extends Words>(
  name: string,
  messages: M,
  phrases?: { readonly [K in Keys<M>]: string },
): EnumDef<M> => defineEnum(name, messages, phrases) as never;
/**
 * An enum whose messages are its phrases: each is written to read inside a
 * code's message in place of the value, as "couldn't go to the trash: on a
 * volume that isn't mounted" or "Converted the picture to H.264 (AVC)".
 */
export const phrasesOf = <const M extends Words>(name: string, messages: M): EnumDef<M> =>
  defineEnum(name, messages, messages) as never;
/** `value`'s phrase when `schema` is an enum with phrases that holds it, else undefined. */
export const phraseFor = (schema: unknown, value: unknown): string | undefined => {
  const words = (schema as { readonly ast?: Schema.Top["ast"] } | undefined)?.ast?.annotations?.[
    "x-phrases"
  ] as Words | undefined;
  return typeof value === "string" && words !== undefined && Object.hasOwn(words, value)
    ? words[value]
    : undefined;
};

// One string value, described, open on read like any enum.
export const lit = <const V extends string>(name: string, value: V, message: string) =>
  enumOf(name, { [value]: message } as { readonly [K in V]: string });
// One literal of a named enum, described, for a schema built per value.
export const literal = <const V extends string>(
  name: string,
  value: V,
  message: string,
): Schema.Literal<V> => described(Schema.Literal(value), name, { [value]: message });
// One boolean value of a named field, described.
export const literalOf = <const V extends boolean>(
  name: string,
  value: V,
  message: string,
): Schema.Literal<V> => described(Schema.Literal(value), name, { [String(value)]: message });
// `true`, the only value of a flag such as `new`.
export const Yes = described(Schema.Literal(true), "Yes", { true: "Yes" });
export const No = described(Schema.Literal(false), "No", { false: "No" });

// Members discriminated by `_tag`.
export const oneOf = <const M extends ReadonlyArray<Field>>(
  members: M,
): Def<Schema.Union<Strict<M>>, Schema.Union<readonly [...Lenient<M>, typeof Kept]>> =>
  pair(
    Schema.Union(members.map((m) => lift(m).strict)),
    Schema.Union([...members.map((m) => lift(m).lenient), Kept]),
  ) as never;

// Members told apart by shape (an integer or "all").
export const anyOf = <const M extends ReadonlyArray<Field>>(
  members: M,
): Def<Schema.Union<Strict<M>>, Schema.Union<readonly [...Lenient<M>, typeof UnknownValue]>> =>
  pair(
    Schema.Union(members.map((m) => lift(m).strict)),
    Schema.Union([...members.map((m) => lift(m).lenient), UnknownValue]),
  ) as never;

// Typed on the core's side, opaque JSON on the client's: an action's call,
// which a client forwards unread (decode.ts, `forward`), so decoding it can
// never strip a field a newer core put in it.
export const opaque = <F extends Field>(f: F): Def<StrictOf<F>, typeof JsonObject> =>
  pair(lift(f).strict, JsonObject) as never;

// A code's message with its params put in: each `{name}` its param's
// value, one with no value left as written.
export const fill = (template: string, params?: { readonly [k: string]: unknown }) =>
  template.replace(/\{(\w+)\}/g, (m, k: string) =>
    params?.[k] === undefined || params[k] === null ? m : String(params[k]),
  );

/**
 * `template` with each `{param, select, value {words} other {words}}` and
 * `{param, plural, one {words} other {words}}`, written as the client
 * catalog's ICU, made the words `params` picks, else its `other`, a plural's
 * `#` its `{param}`.  Every plain `{name}` stays for `fill`, or for a reader
 * who may not see a param's value; a template it can't read stays as it is.
 */
export const chosen = (template: string, params: { readonly [k: string]: unknown }): string => {
  const m = /\{(\w+), (select|plural), /.exec(template);
  if (m === null) return template;
  const options = new Map<string, string>();
  let i = m.index + m[0].length;
  while (template[i] !== "}") {
    const key = /^\s*(\w+)\s*\{/.exec(template.slice(i));
    if (key === null) return template;
    i += key[0].length;
    const start = i;
    for (let depth = 1; depth > 0; i++) {
      if (i >= template.length) return template;
      if (template[i] === "{") depth++;
      else if (template[i] === "}") depth--;
    }
    options.set(key[1]!, template.slice(start, i - 1));
    while (template[i] === " ") i++;
  }
  const [param, plural] = [m[1]!, m[2] === "plural"];
  const value = plural && params[param] === 1 ? "one" : String(params[param]);
  const words = options.get(value) ?? options.get("other") ?? "";
  const picked = plural ? words.replaceAll("#", `{${param}}`) : words;
  return (
    template.slice(0, m.index) + chosen(picked, params) + chosen(template.slice(i + 1), params)
  );
};
