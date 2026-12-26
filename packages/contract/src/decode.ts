// The two edges of the wire.  The front decodes a payload strictly and turns
// every problem into one refusal with paths; a client reads leniently and
// forwards an action's call unread (ARCHITECTURE.md, Contract and handshake,
// "One integer contract version").

import { Option, Result, Schema, SchemaAST, SchemaIssue, SchemaParser } from "effect";
import { methods, type MethodName, Refusal } from "./calls.ts";
import { refusals } from "./codes.ts";
import { type Def, type In, type Read } from "./codec.ts";
import { Projected, recordTypes } from "./records.ts";
import { taken, type Taken, type TakesName, type Why } from "./takes.ts";
import { Call } from "./writes.ts";

type Problem = Extract<In<typeof Refusal>, { _tag: "invalid" }>["problems"][number];
type Path = Array<string | number>;
type Expected = NonNullable<Problem["expected"]>[number];

type Lit = string | number | boolean;
const literalsOf = (ast: SchemaAST.AST): Array<Lit> | undefined => {
  if (SchemaAST.isLiteral(ast))
    return [typeof ast.literal === "bigint" ? String(ast.literal) : ast.literal];
  if (SchemaAST.isUnion(ast)) {
    const out: Array<Lit> = [];
    for (const t of ast.types) {
      const l = literalsOf(t);
      if (l === undefined) return undefined;
      out.push(...l);
    }
    return out;
  }
  return undefined;
};

// A tagged member's `_tag`, for naming the members a union allows.
const tagOf = (ast: SchemaAST.AST): string | undefined => {
  if (!SchemaAST.isObjects(ast)) return undefined;
  const p = ast.propertySignatures.find((p) => p.name === "_tag");
  return p !== undefined && SchemaAST.isLiteral(p.type) ? String(p.type.literal) : undefined;
};

// Where a union member's own literals (its `_tag`, its ref's `_tag`, a
// setting item's key) didn't match: a member that misses one is not the
// member the caller meant, so its other problems aren't theirs.  Under a
// discriminating key, a tagged value given with no `_tag` (`absent`), or
// given as another kind of value than an object (`kind`, at the value's own
// path), misses its tag too.
interface Miss {
  readonly path: Path;
  readonly literal: Lit;
  readonly how?: "absent" | "kind";
}
// A union inside a member that no candidate matched counts as a miss only
// under a member's discriminating keys, `ref` and `of` (an edit item's
// ref, a query's set): anywhere else it is an invalid value of the member
// the caller meant.
const discriminating = new Set<PropertyKey>(["ref", "of"]);
const isObject = (v: unknown): v is object =>
  typeof v === "object" && v !== null && !Array.isArray(v);
// The misses of tagged members whose tags `input`, at `at`, didn't name.
const tagMisses = (at: Path, tags: ReadonlyArray<string>, input: unknown): Array<Miss> =>
  tags.map((literal) =>
    !isObject(input)
      ? { path: at, literal, how: "kind" }
      : "_tag" in input
        ? { path: [...at, "_tag"], literal }
        : { path: [...at, "_tag"], literal, how: "absent" },
  );
const missesOf = (
  i: SchemaIssue.Issue,
  path: Path,
  out: Array<Miss>,
  under = false,
): Array<Miss> => {
  if (i._tag === "Pointer") {
    const at = [...path, ...(i.path as Path)];
    const disc = under || i.path.some((k) => discriminating.has(k));
    const own = i.issue._tag === "InvalidType" ? tagOf(i.issue.ast) : undefined;
    if (i.issue._tag === "InvalidType" && SchemaAST.isLiteral(i.issue.ast)) {
      const l = i.issue.ast.literal;
      out.push({ path: at, literal: typeof l === "bigint" ? String(l) : l });
    } else if (disc && own !== undefined) out.push(...tagMisses(at, [own], i.issue.input));
    else if (disc && i.issue._tag === "AnyOf" && i.issue.issues.length === 0) {
      const tags = flat(i.issue.ast).map(tagOf);
      out.push(
        ...tagMisses(
          at,
          tags.filter((t): t is string => t !== undefined),
          i.issue.input,
        ),
      );
    } else missesOf(i.issue, at, out, disc);
  } else if (i._tag === "Composite") {
    const own = under ? tagOf(i.ast) : undefined;
    for (const x of i.issues)
      if (
        own !== undefined &&
        x._tag === "Pointer" &&
        x.path.length === 1 &&
        x.path[0] === "_tag" &&
        x.issue._tag === "MissingKey"
      )
        out.push({ path: [...path, "_tag"], literal: own, how: "absent" });
      else missesOf(x, path, out, under);
  }
  return out;
};

// Whether a member's issue came from reading an object, so the value was
// one of that member's shape; a leaf issue only says it was another kind.
const objectTried = (i: SchemaIssue.Issue): boolean =>
  i._tag === "Composite" ||
  i._tag === "Pointer" ||
  i._tag === "Filter" || // a whole-struct check: the shape matched
  (i._tag === "AnyOf" && i.issues.some(objectTried));

// A union's members with nested unions flattened, as the caller sees them.
const flat = (ast: SchemaAST.AST): Array<SchemaAST.AST> =>
  SchemaAST.isUnion(ast) ? ast.types.flatMap(flat) : [ast];

const same = (a: ReadonlyArray<number>, b: ReadonlyArray<number>) => a.every((x, i) => x === b[i]);

const invalid = (
  path: Path,
  more: Partial<Pick<Problem, "allowed" | "expected" | "message">> & {
    readonly code?: "invalid" | "conflict";
  } = {},
): Problem => ({
  path,
  code: "invalid",
  message: "Not a value this core accepts",
  ...more,
});

// Names in one English list, the last after `last`: "a, b and c".
const listOf = (names: ReadonlyArray<string>, last: "and" | "or") =>
  names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} ${last} ${names.at(-1)}`;
// A tagged value that names no tag: its `_tag` is missing, with the tags it may be.
const missingTag = (path: Path, allowed: ReadonlyArray<Lit>): Problem => ({
  path,
  code: "missing",
  message: "Required",
  allowed: [...allowed],
});

// A kind of value as `expected` names it for a person, like the filters'
// own `expected`: a number, not the schema's `Number`.
const kindCodes: { readonly [tag: string]: TakesName } = {
  Number: "number",
  String: "text",
  Boolean: "true_or_false",
  Null: "null",
  Objects: "object",
  Arrays: "list",
};
const kindOf = (ast: SchemaAST.AST) => taken(kindCodes[ast._tag] ?? "value") as Expected;
// A value that isn't an object where only tagged objects take one: refused
// as the kinds it may be, an object by default, with its `_tag` named as
// missing, so the caller learns which objects it may send.
const notAnObject = (
  path: Path,
  tags: ReadonlyArray<Lit>,
  kinds: Partial<Pick<Problem, "allowed" | "expected">> = {
    expected: [taken("object") as Expected],
  },
): Array<Problem> => [invalid(path, kinds), missingTag([...path, "_tag"], tags)];

const anyOf = (i: SchemaIssue.AnyOf, path: Path, out: Array<Problem>): void => {
  const all = literalsOf(i.ast);
  if (all !== undefined) return void out.push(invalid(path, { allowed: all }));
  const tried = i.issues.map((x) => ({ x, misses: missesOf(x, path, []) }));
  // Of the members whose literals matched, such as a task's one ref and its
  // set, the caller meant the one whose keys fit best: first the one with
  // every required key present, then the fewest unknown keys, then the
  // fewest problems.
  const meant = tried
    .filter((t) => t.misses.length === 0 && objectTried(t.x))
    .map((t) => {
      const ps: Array<Problem> = [];
      problemsOf(t.x, path, ps);
      const n = (code: Problem["code"]) => ps.filter((p) => p.code === code).length;
      return { ps, score: [n("missing"), n("unsupported"), ps.length] as const };
    });
  if (meant.length > 0) {
    const better = (a: readonly [number, number, number], b: readonly [number, number, number]) =>
      a[0] !== b[0] ? a[0] < b[0] : a[1] !== b[1] ? a[1] < b[1] : a[2] < b[2];
    const best = meant.reduce((b, m) => (better(m.score, b.score) ? m : b)).score;
    const fit = meant.filter((m) => same(m.score, best));
    // Members that fit alike, each missing one key of its own, such as a
    // query's where beside its one record's key: the caller gave neither,
    // and one of them is what is needed, not each.  "Exactly one" holds only
    // while strict decoding's excess-key refusal keeps the members apart: a
    // member that took the other's key as optional would accept both.
    const keys = fit.map(({ ps: [p, ...rest] }) =>
      rest.length === 0 &&
      p?.code === "missing" &&
      p.path.length === path.length + 1 &&
      typeof p.path.at(-1) === "string"
        ? (p.path.at(-1) as string)
        : undefined,
    );
    const names = [...new Set(keys)];
    if (fit.length > 1 && names.length === keys.length && names.every((k) => k !== undefined))
      return void out.push(
        invalid(path, {
          expected: [taken("exactly_one_of", { names: listOf(names, "and") }) as Expected],
        }),
      );
    return void out.push(...fit.flatMap((m) => m.ps));
  }
  // No member's literals matched.  Name what is allowed where the closest
  // members missed: a member that matched its `_tag` and missed a deeper
  // literal, such as a setting's key, is closer than one that missed its
  // tag.  A tag missed is named as where no member was tried: a `_tag` left
  // out as `missing`, and a value that isn't an object as taking one, its
  // `_tag` named as missing too.
  const missed = tried.filter((t) => t.misses.length > 0).map((t) => t.misses);
  if (missed.length > 0) {
    const offTag = missed.filter((ms) =>
      ms.every((m) => m.how !== "kind" && m.path.at(-1) !== "_tag"),
    );
    const pool = (offTag.length > 0 ? offTag : missed).flat();
    const byPath = new Map<string, { path: Path; allowed: Set<Lit>; how: Miss["how"] }>();
    for (const m of pool) {
      const k = JSON.stringify(m.path);
      const g = byPath.get(k) ?? { path: m.path, allowed: new Set<Lit>(), how: m.how };
      g.allowed.add(m.literal);
      byPath.set(k, g);
    }
    return void out.push(
      ...[...byPath.values()].flatMap((g) =>
        g.how === "absent"
          ? [missingTag(g.path, [...g.allowed])]
          : g.how === "kind"
            ? notAnObject(g.path, [...g.allowed])
            : [invalid(g.path, { allowed: [...g.allowed] })],
      ),
    );
  }
  // None was tried: an unknown `_tag`, or a value of none of the members' kinds.
  const types = flat(i.ast);
  const tags = types.map(tagOf).filter((t): t is string => t !== undefined);
  const input = i.input;
  const tagged = typeof input === "object" && input !== null && "_tag" in input;
  if (tags.length > 0 && tagged)
    return void out.push(invalid([...path, "_tag"], { allowed: [...new Set(tags)] }));
  // An object with no `_tag` where every member that takes an object is
  // tagged (beside literals or null, as a choice's ask): the caller left out
  // the one key that says which member it means, so it is named, with what
  // it may be.
  const object = isObject(input);
  const objects = types.filter((t) => literalsOf(t) === undefined && t._tag !== "Null");
  const objectTags = objects.map(tagOf).filter((t): t is string => t !== undefined);
  const onlyTagged = objects.length > 0 && objectTags.length === objects.length;
  if (object && onlyTagged)
    return void out.push(missingTag([...path, "_tag"], [...new Set(objectTags)]));
  const literals = types.flatMap((t) => literalsOf(t) ?? []);
  const kinds = [
    ...new Map(
      types
        .filter((t) => literalsOf(t) === undefined)
        .map(kindOf)
        .map((k) => [k.code, k]),
    ).values(),
  ];
  const takes = {
    ...(literals.length > 0 ? { allowed: literals } : {}),
    ...(kinds.length > 0 ? { expected: kinds } : {}),
  };
  out.push(
    ...(onlyTagged ? notAnObject(path, [...new Set(objectTags)], takes) : [invalid(path, takes)]),
  );
};

const problemsOf = (i: SchemaIssue.Issue, path: Path, out: Array<Problem>): void => {
  switch (i._tag) {
    case "Pointer":
      return problemsOf(i.issue, [...path, ...(i.path as Path)], out);
    case "Composite":
      return i.issues.forEach((x) => problemsOf(x, path, out));
    case "Encoding":
      return problemsOf(i.issue, path, out);
    case "Filter": {
      const a = i.filter.annotations as
        | { readonly "x-takes"?: Taken; readonly "x-problem"?: "conflict" }
        | undefined;
      // A filter that says why it refused (by answering a string) gives
      // the problem's message, such as a name template's reason.
      const note = i.issue._tag === "InvalidValue" ? i.issue.annotations : undefined;
      const why = note?.message;
      const reason = (note as { readonly "x-why"?: Why } | undefined)?.["x-why"];
      const expected = a?.["x-takes"] !== undefined ? { expected: [a["x-takes"] as Expected] } : {};
      return void out.push(
        a?.["x-problem"] === "conflict"
          ? { path, code: "conflict", message: "Can't be given together", ...expected }
          : reason !== undefined
            ? ({ path, ...reason, ...expected } as unknown as Problem)
            : invalid(path, { ...expected, ...(typeof why === "string" ? { message: why } : {}) }),
      );
    }
    case "UnexpectedKey":
      return void out.push({ path, code: "unsupported", message: "Not a name this core knows" });
    case "MissingKey":
      return void out.push({ path, code: "missing", message: "Required" });
    case "AnyOf":
      return anyOf(i, path, out);
    case "InvalidType": {
      const l = literalsOf(i.ast);
      return void out.push(
        invalid(path, l !== undefined ? { allowed: l } : { expected: [kindOf(i.ast)] }),
      );
    }
    default:
      out.push(invalid(path, { message: SchemaIssue.makeFormatterDefault()(i) }));
  }
};

const dedupe = (ps: Array<Problem>) => {
  const seen = new Set<string>();
  return ps.filter((p) => {
    const k = `${p.path.join("/")}:${p.code}`;
    return seen.has(k) ? false : (seen.add(k), true);
  });
};

// The front's strict decode: every bad path is a problem; any unknown field
// makes the call `unsupported`, otherwise it is `invalid`.
export const decodeStrict = <D extends Def>(
  def: D,
  json: unknown,
): Result.Result<In<D>, In<typeof Refusal>> => {
  const r = SchemaParser.decodeUnknownResult(
    def.strict as unknown as Schema.ConstraintDecoder<unknown>,
    {
      onExcessProperty: "error",
      errors: "all",
      reportInput: true, // only to tell a mistyped tag from a value of another kind; never sent back
    },
  )(json);
  if (Result.isSuccess(r)) return Result.succeed(r.success as In<D>);
  const ps: Array<Problem> = [];
  problemsOf(r.failure, [], ps);
  const problems = dedupe(ps);
  return Result.fail(
    problems.some((p) => p.code === "unsupported")
      ? {
          _tag: "unsupported",
          message: refusals.unsupported.message,
          problems,
        }
      : { _tag: "invalid", message: refusals.invalid.message, problems },
  );
};

// The paths to take out of a value the core sends so that the strict codec
// takes it: each part it refuses, and for a required one that is missing, what
// requires it.  None when it takes the value.
export const refusedAt = (def: Def, value: unknown): ReadonlyArray<Path> => {
  const r = SchemaParser.encodeUnknownResult(
    def.strict as unknown as Schema.ConstraintEncoder<unknown>,
    { errors: "all", reportInput: true },
  )(value);
  if (Result.isSuccess(r)) return [];
  const ps: Array<Problem> = [];
  problemsOf(r.failure, [], ps);
  return dedupe(ps).map((p) => (p.code === "missing" ? p.path.slice(0, -1) : p.path) as Path);
};

// What the front runs on every request before any handler.
export const decodeRequest = (method: string, json: unknown) =>
  method in methods
    ? decodeStrict(methods[method as MethodName].payload, json)
    : Result.fail<In<typeof Refusal>>({
        _tag: "unsupported",
        message: "Not a method this core knows",
        problems: [{ path: [], code: "unsupported", message: method }],
      });

// The client's read: never fails on anything a newer core may add.
export const read = <D extends Def>(def: D, json: unknown): Read<D> =>
  Schema.decodeUnknownSync(def.lenient as unknown as Schema.ConstraintDecoder<unknown>)(
    json,
  ) as Read<D>;

type JsonObject = { readonly [k: string]: Schema.Json };
type Fill = { readonly at: ReadonlyArray<string | number>; readonly value: Schema.Json };

// Every verb in every client: send the action's call as the core wrote it.
// `_tag` names the method; the rest goes back byte for byte, so a field this
// client doesn't know still reaches the core that wrote it.  An action with
// slots (a picked folder, a question's answers) names where each value
// goes; `fills` puts the client's values there and touches nothing else.
export const forward = (call: JsonObject, fills: ReadonlyArray<Fill> = []) => {
  const filled = fills.reduce<Schema.Json>((c, f) => put(c, f.at, f.value), call) as JsonObject;
  const { _tag, ...payload } = filled;
  return { method: typeof _tag === "string" ? _tag : "", payload };
};
const put = (
  node: Schema.Json,
  at: ReadonlyArray<string | number>,
  value: Schema.Json,
): Schema.Json => {
  const [head, ...rest] = at;
  if (head === undefined) return value;
  if (Array.isArray(node) && typeof head === "number")
    return node.map((x, i) => (i === head ? put(x, rest, value) : x));
  const obj = (
    typeof node === "object" && node !== null && !Array.isArray(node) ? node : {}
  ) as JsonObject;
  return { ...obj, [head]: put(obj[head] ?? null, rest, value) };
};

// Writing back what was read: encode a lenient read to JSON with every
// unknown kept, as the patch of an edit item.  `edit` sends such JSON the
// way `forward` sends a call, so an older client that changes one known
// field of a newer record loses none of the fields or values it can't read.
export const writeBack = <D extends Def>(def: D, value: Read<D>): JsonObject =>
  Schema.encodeSync(def.lenient as unknown as Schema.Codec<unknown, unknown>)(value) as JsonObject;
export const edit = (
  batch: ReadonlyArray<{
    readonly ref: Schema.Json;
    readonly patch: JsonObject;
    readonly revision?: string;
  }>,
  options: { readonly dryRun?: boolean; readonly managedBy?: string } = {},
) => ({ method: "edit" as const, payload: { batch, ...options } as JsonObject });

// The English message of any value the core sends, from the catalog its
// schema ref serves (records.ts, SchemaRecord.codes), for a value this
// client doesn't know.  `kind` is a catalog table (`notice`, `hold`, …) or
// `value` with the enum's name, or `tag` for a `_tag`.
export const messageFor = (
  codes: ReadonlyArray<{
    readonly kind: string;
    readonly code: string;
    readonly enum?: string;
    readonly message: string;
  }>,
  kind: string,
  code: string,
  enumName?: string,
): string | undefined =>
  codes.find(
    (c) => c.kind === kind && c.code === code && (enumName === undefined || c.enum === enumName),
  )?.message;

// For a client that wants to show what a call will do, such as a dry run's
// count: a typed copy, read leniently, which is never what gets sent.
export const inspectCall = (call: JsonObject): Read<typeof Call> => read(Call, call);

// A projected row's fields, each read with its record type's own codec;
// a field this client doesn't know is left out, and so is a part named by a
// dotted path (`state.question.prompts`), which a client that asks for one
// reads from the row as the core sent it.
export const readProjected = (row: Read<typeof Projected>): { readonly [k: string]: unknown } => {
  const types = recordTypes[row.type as keyof typeof recordTypes];
  if (types === undefined) return {};
  const out: { [k: string]: unknown } = {};
  for (const [k, v] of Object.entries(row.fields)) {
    const one = fieldReader(String(row.type), types, k)?.({ [k]: v });
    if (one?._tag === "Some") out[k] = (one.value as { readonly [k: string]: unknown })[k];
  }
  return out;
};

type FieldReader = (one: { readonly [k: string]: unknown }) => Option.Option<unknown>;
// Kept, since making one takes far longer than reading a field with it, and a
// list reads the same fields of thousands of rows.
const fieldReaders = new Map<string, FieldReader | undefined>();
const fieldReader = (
  type: string,
  types: (typeof recordTypes)[keyof typeof recordTypes],
  k: string,
): FieldReader | undefined => {
  const key = `${type} ${k}`;
  if (fieldReaders.has(key)) return fieldReaders.get(key);
  const f = types
    .map((t) => (t.lenient.fields as { readonly [k: string]: Schema.Top })[k])
    .find((f) => f !== undefined);
  const reader =
    f === undefined
      ? undefined
      : (Schema.decodeUnknownOption(
          Schema.Struct({ [k]: f }) as unknown as Schema.ConstraintDecoder<unknown>,
        ) as FieldReader);
  // Only a field some record type has: a newer core's names could be any number.
  if (reader !== undefined) fieldReaders.set(key, reader);
  return reader;
};
