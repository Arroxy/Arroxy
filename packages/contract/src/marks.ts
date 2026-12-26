// Which strings the core sends are a site's text (codec.ts, `SiteText`): the
// walk over a schema that the contract's test and `coded` share.  A node that
// can hold text, a string or a free JSON value, is decided when it is
// declared, as `x-site-text` or `x-own-text`; `unmarked` lists those that are
// not, which no string the core sends may be.

import type { Schema, SchemaAST } from "effect";

type Node = SchemaAST.AST;
type Walked = { readonly [k: string]: unknown };

// What a node says of itself, nothing for a node with no mark.
export const markOf = (ast: Node): "site" | "own" | undefined => {
  const a = ast.annotations as { readonly [k: string]: unknown } | undefined;
  return a?.["x-site-text"] === true ? "site" : a?.["x-own-text"] === true ? "own" : undefined;
};

// A node that holds text and so needs a mark: a string, a template or a free
// JSON value.  Any other declaration is a type the contract never sends.
const holdsText = (ast: Node) =>
  ast._tag === "String" ||
  ast._tag === "TemplateLiteral" ||
  ast._tag === "Declaration" ||
  ast._tag === "Unknown" ||
  ast._tag === "Any" ||
  ast._tag === "ObjectKeyword";

const children = (ast: Node): ReadonlyArray<{ readonly at: string; readonly node: Node }> => {
  const a = ast as unknown as Walked;
  const out: Array<{ at: string; node: Node }> = [];
  const take = (key: string, at: (x: Walked, i: number) => string, node: (x: Walked) => Node) => {
    const xs = a[key] as ReadonlyArray<Walked> | undefined;
    xs?.forEach((x, i) => out.push({ at: at(x, i), node: node(x) }));
  };
  take(
    "propertySignatures",
    (x) => `.${String(x["name"])}`,
    (x) => x["type"] as Node,
  );
  // An index signature's key is the core's own name for a thing, never text.
  take(
    "indexSignatures",
    () => "[]",
    (x) => x["type"] as Node,
  );
  take(
    "elements",
    (_, i) => `[${i}]`,
    (x) => x as unknown as Node,
  );
  take(
    "rest",
    () => "[]",
    (x) => x as unknown as Node,
  );
  take(
    "types",
    (_, i) => `|${i}`,
    (x) => x as unknown as Node,
  );
  if (ast._tag === "Suspend") out.push({ at: "()", node: (a["thunk"] as () => Node)() });
  return out;
};

const walk = (
  ast: Node,
  at: string,
  seen: Set<Node>,
  visit: (ast: Node, at: string) => void,
): void => {
  if (seen.has(ast)) return;
  seen.add(ast);
  visit(ast, at);
  if (holdsText(ast) && markOf(ast) !== undefined) return;
  for (const c of children(ast)) walk(c.node, at + c.at, seen, visit);
};

/** The paths of every string or free JSON value in `schema` that no one decided. */
export const unmarked = (schema: Schema.Top, root = ""): ReadonlyArray<string> => {
  const out: Array<string> = [];
  walk(schema.ast, root, new Set(), (ast, at) => {
    if (holdsText(ast) && markOf(ast) === undefined) out.push(at);
  });
  return out;
};

/**
 * Whether `schema` has room for words, whoever wrote them: a string or a free
 * JSON value, or a record's keys.  One of numbers, yes or no and fixed words
 * has none.
 */
export const holdsWords = (schema: Schema.Top): boolean => {
  let found = false;
  walk(schema.ast, "", new Set(), (ast) => {
    const keyed = (ast as unknown as Walked)["indexSignatures"] as
      | ReadonlyArray<unknown>
      | undefined;
    if (holdsText(ast) || (keyed?.length ?? 0) > 0) found = true;
  });
  return found;
};

/** Whether any string or free JSON value in `schema` is a site's text. */
export const holdsSiteText = (schema: Schema.Top): boolean => {
  let found = false;
  walk(schema.ast, "", new Set(), (ast) => {
    if (holdsText(ast) && markOf(ast) === "site") found = true;
  });
  return found;
};
