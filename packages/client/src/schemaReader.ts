// Reads a value beside the served JSON Schema (contract `served`): which
// definition a node stands for, and which member of a union a value is.  One
// reading for whatever walks a call or an answer by the schema: the sizes a
// person types (typedBytes.ts) and the MCP adapter's marks on a site's text.

type Obj = { readonly [k: string]: unknown };
export type SchemaNode = Obj;

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

// Keywords that only describe a schema, never shape its value.
const describing = new Set(["description", "title", "examples", "default"]);
const describes = (n: SchemaNode) => Object.keys(n).every((k) => describing.has(k));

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

export interface SchemaReader {
  /**
   * The schema a node stands for: a `$ref`'s definition, the document's own
   * object, and for a field that is one schema beside its description
   * (`allOf: [schema, {description}]`) that one schema.
   */
  readonly resolve: (node: SchemaNode) => SchemaNode;
  /**
   * The member of a union `v` is: of the members it fits (else of all),
   * those whose every constant it holds (its `_tag`, its `code`), the one
   * naming the most of them, then the one whose required fields it has and
   * which knows most of its keys; for a string, the member whose constant
   * or enum holds it, else a preferred one.  None when no member takes it,
   * as a newer core's code.
   */
  readonly member: (members: ReadonlyArray<SchemaNode>, v: unknown) => SchemaNode | undefined;
}

/**
 * A reader of `doc`.  `alsoTakes`: values a resolved node takes beside its
 * own type's, as a number's field a client reads from text.  `prefers`: the
 * resolved node picked first among those a string fits alike.
 */
export const schemaReader = (
  doc: SchemaNode,
  o: {
    readonly alsoTakes?: (node: SchemaNode, v: unknown) => boolean;
    readonly prefers?: (node: SchemaNode) => boolean;
  } = {},
): SchemaReader => {
  const resolve = (node: SchemaNode): SchemaNode => {
    for (let n = node; ;) {
      const ref = n["$ref"];
      if (typeof ref === "string") {
        n = (doc["$defs"] as Obj)[ref.replace("#/$defs/", "")] as SchemaNode;
        continue;
      }
      const all = n["allOf"];
      const shaping = Array.isArray(all)
        ? (all as ReadonlyArray<SchemaNode>).filter((a) => !describes(a))
        : [];
      if (shaping.length !== 1 || !Object.keys(n).every((k) => k === "allOf" || describing.has(k)))
        return n;
      n = shaping[0]!;
    }
  };

  const takes = (n: SchemaNode, v: unknown): boolean => {
    const type = n["type"];
    if (type === undefined || o.alsoTakes?.(n, v) === true) return true;
    const t = typeOf(v);
    const types = Array.isArray(type) ? type : [type];
    return types.includes(t) || (t === "integer" && types.includes("number"));
  };

  // The constants a member names its values by, such as `_tag` and `code`.
  const discriminators = (
    n: SchemaNode,
  ): ReadonlyArray<readonly [string, ReadonlyArray<unknown>]> =>
    Object.entries((n["properties"] as Obj | undefined) ?? {}).flatMap(([k, p]) => {
      const r = resolve(p as SchemaNode);
      const held =
        r["const"] !== undefined ? [r["const"]] : (r["enum"] as ReadonlyArray<unknown> | undefined);
      return held === undefined ? [] : [[k, held] as const];
    });

  // Whether `v` is a value of `node`, looked at `depth` levels down: its
  // type, constants and required fields, and no key a closed object lacks.
  const fits = (node: SchemaNode, v: unknown, depth: number): boolean => {
    const n = resolve(node);
    const union = (n["anyOf"] ?? n["oneOf"]) as ReadonlyArray<SchemaNode> | undefined;
    if (union !== undefined) return union.some((m) => fits(m, v, depth));
    if (!takes(n, v)) return false;
    if (n["const"] !== undefined && n["const"] !== v) return false;
    if (Array.isArray(n["enum"]) && !n["enum"].includes(v)) return false;
    if (!isObj(v) || depth === 0) return true;
    const props = (n["properties"] as Obj | undefined) ?? {};
    if (((n["required"] as ReadonlyArray<string> | undefined) ?? []).some((k) => !(k in v)))
      return false;
    if (n["additionalProperties"] === false && Object.keys(v).some((k) => !(k in props)))
      return false;
    return Object.entries(v).every(
      ([k, x]) => !(k in props) || fits(props[k] as SchemaNode, x, depth - 1),
    );
  };

  const member = (members: ReadonlyArray<SchemaNode>, v: unknown): SchemaNode | undefined => {
    const typed = members.map(resolve).filter((n) => takes(n, v));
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
    return exact ?? typed.find((n) => o.prefers?.(n) === true) ?? typed[0];
  };

  return { resolve, member };
};
