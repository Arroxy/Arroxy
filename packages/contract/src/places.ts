// The folders and files on the core's computer a call names, found by their
// type (base.ts, `Path` and `Folder`), wherever in the call they stand, so a
// rule about them holds for a field added later with either type too.

import { SchemaAST } from "effect";
import { isPathType } from "./base.ts";
import { methods, type MethodName } from "./calls.ts";
import { Layer } from "./choices.ts";

type Node = SchemaAST.AST;
type Obj = { readonly [k: string]: unknown };
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

// Whether `v` names another member of a union than `ast` by its `_tag`.
const anotherTag = (ast: Node, v: unknown): boolean => {
  if (!SchemaAST.isObjects(ast) || !isObj(v)) return false;
  const tag = ast.propertySignatures.find((p) => p.name === "_tag")?.type;
  return tag !== undefined && SchemaAST.isLiteral(tag) && tag.literal !== v["_tag"];
};

const walk = (ast: Node, v: unknown, key: string, out: Set<string>): void => {
  if (typeof v === "string") {
    if (isPathType({ ast })) out.add(v);
    else if (SchemaAST.isUnion(ast)) for (const t of ast.types) walk(t, v, key, out);
    else if (SchemaAST.isSuspend(ast)) walk(ast.thunk(), v, key, out);
    return;
  }
  if (typeof v !== "object" || v === null) return;
  if (SchemaAST.isSuspend(ast)) return walk(ast.thunk(), v, key, out);
  if (SchemaAST.isUnion(ast)) {
    for (const t of ast.types) if (!anotherTag(t, v)) walk(t, v, key, out);
    return;
  }
  if (Array.isArray(v)) {
    if (!SchemaAST.isArrays(ast)) return;
    v.forEach((x, i) => {
      for (const t of ast.elements[i] === undefined ? ast.rest : [ast.elements[i]])
        walk(t, x, key, out);
    });
    return;
  }
  if (!SchemaAST.isObjects(ast) || ast.propertySignatures.length === 0) {
    // A plan's draft takes its choices as any object (writes.ts, `AddDraft`),
    // the one free value of a call that can name a place.
    if (key === "choices") return walk(Layer.strict.ast, v, key, out);
    if (!SchemaAST.isObjects(ast)) return;
  }
  for (const [k, x] of Object.entries(v)) {
    const own = ast.propertySignatures.find((p) => p.name === k);
    if (own !== undefined) walk(own.type, x, k, out);
    else for (const s of ast.indexSignatures) walk(s.type, x, k, out);
  }
};

/** Every folder and file on the core's computer that `payload`, a call of `method` as decoded, names, each once. */
export const placesIn = (method: MethodName, payload: unknown): ReadonlyArray<string> => {
  const out = new Set<string>();
  walk(methods[method].payload.strict.ast, payload, "", out);
  return [...out];
};
