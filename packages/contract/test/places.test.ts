// The folders and files a call names, found by their type (places.ts), which
// the rule about servers an AI agent names rests on.

import { Result, Schema, SchemaAST, SchemaParser } from "effect";
import { expect, test } from "vitest";
import { isPathType } from "../src/base.ts";
import { methods } from "../src/calls.ts";
import { Layer } from "../src/choices.ts";
import { decodeRequest } from "../src/decode.ts";
import { placesIn } from "../src/places.ts";

// Whether a node takes any JSON value, whose parts have no type.
const isFree = (n: SchemaAST.AST) =>
  n._tag === "Declaration" ||
  n._tag === "Unknown" ||
  n._tag === "Any" ||
  n._tag === "ObjectKeyword" ||
  (SchemaAST.isObjects(n) && n.indexSignatures.length > 0);
// Every node of a call's payload that takes a text or a free value, with where it stands.
const nodes = (ast: SchemaAST.AST, at: string, seen = new Set<SchemaAST.AST>()) => {
  const out: Array<readonly [string, SchemaAST.AST]> = [];
  const go = (n: SchemaAST.AST, p: string) => {
    if (seen.has(n)) return;
    seen.add(n);
    if (SchemaAST.isString(n) || isFree(n)) out.push([p, n]);
    else if (SchemaAST.isSuspend(n)) go(n.thunk(), p);
    else if (SchemaAST.isUnion(n)) n.types.forEach((t) => go(t, p));
    else if (SchemaAST.isArrays(n)) [...n.elements, ...n.rest].forEach((t) => go(t, `${p}[]`));
    else if (SchemaAST.isObjects(n)) {
      n.propertySignatures.forEach((s) => go(s.type, `${p}.${String(s.name)}`));
    }
  };
  go(ast, at);
  return out;
};

test("every field of a call that takes only a path is known by its type to name a place, so no rule about places misses it", () => {
  const all = [
    ...Object.entries(methods).flatMap(([m, d]) => nodes(d.payload.strict.ast, m)),
    ...nodes(Layer.strict.ast, "choices"),
  ];
  const takes = (ast: SchemaAST.AST) => {
    const decode = SchemaParser.decodeUnknownResult(
      Schema.make(ast) as unknown as Schema.ConstraintDecoder<unknown>,
    );
    return (v: string) => Result.isSuccess(decode(v));
  };
  // A free value has no type to go by: the walk knows a draft's choices, and
  // a review is only compared with what the core has.
  const free = all.filter(([, ast]) => isFree(ast)).map(([at]) => at.split(".").at(-1));
  expect(new Set(free)).toEqual(new Set(["choices", "before", "after"]));
  const paths = all.filter(([, ast]) => {
    if (isFree(ast)) return false;
    const ok = takes(ast);
    return ok("/a/b") && ok("C:\\a\\b") && ok("\\\\server\\share\\a") && !ok("a b");
  });
  expect(paths.length).toBeGreaterThan(1);
  expect(paths.filter(([, ast]) => !isPathType({ ast })).map(([at]) => at)).toEqual([]);
});

const folder = "\\\\nas\\media";
const choices = { folder };
const link = { _tag: "link", url: "\\\\not\\a-place" };
const edit = (ref: object, patch: object) => ({ batch: [{ ref, patch }] });
const draft = (ref: object) => ({ of: { _tag: "edit", ...edit(ref, { choices }) } });
test.each([
  ["plan", "an add's folder", { of: { _tag: "add", inputs: [link], choices } }],
  ["plan", "a download's", draft({ _tag: "task", id: "t1" })],
  ["plan", "your defaults'", draft({ _tag: "defaults" })],
  ["add", "a folder", { inputs: [link], choices }],
  ["add", "a file", { inputs: [{ _tag: "file", path: folder }] }],
  ["edit", "a download's folder", edit({ _tag: "task", id: "t1" }, { choices })],
  ["edit", "an add's", edit({ _tag: "add", key: "k" }, { choices })],
  ["edit", "a profile's", edit({ _tag: "profile", key: "p" }, { choices })],
  ["edit", "your defaults'", edit({ _tag: "defaults" }, { choices })],
  [
    "edit",
    "the folders to look in",
    edit({ _tag: "setting", key: "library.look_in" }, { value: ["/a", folder] }),
  ],
  ["edit", "a cookies file", edit({ _tag: "setting", key: "cookies_file" }, { value: folder })],
  [
    "edit",
    "a file picked in Find it",
    edit({ _tag: "result", id: "r1" }, { locate: { file: folder } }),
  ],
] as const)("%s: %s is found, and a link that looks like one is not", (method, _what, payload) => {
  const decoded = decodeRequest(method, payload);
  if (Result.isFailure(decoded)) throw new Error(JSON.stringify(decoded.failure));
  expect(placesIn(method, decoded.success).filter((p) => p !== "/a")).toEqual([folder]);
});
