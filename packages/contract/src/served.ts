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
// (marks.ts).

import { Schema } from "effect";
import { CONTRACT_VERSION, methods, Refusal } from "./calls.ts";
import { Layer } from "./choices.ts";
import { literalOf, registry } from "./codec.ts";
import { actionOn, catalog } from "./codes.ts";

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
    includeAnnotationKey: (k) => k === "x-values" || k === "x-old" || k === "x-site-text",
  });
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    ...doc.schema,
    $defs: doc.definitions,
  };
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
      ...(kind === "action" ? { on: actionOn[code as keyof typeof actionOn] } : {}),
      message: entry.message,
      params: Schema.toJsonSchemaDocument(Schema.Struct(entry.params), {
        includeAnnotationKey: (k) => k === "x-site-text",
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

export const served = () => ({
  contract: CONTRACT_VERSION,
  jsonSchema: contractJsonSchema(),
  codes: [...codeInfos(), ...valueInfos()],
});
