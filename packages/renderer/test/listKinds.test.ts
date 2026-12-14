// Every English string that words a list by its kind names each kind the
// contract has (`ListKind`), and in the same word as every other such
// string, so one list reads the same on every screen and in every client,
// and a kind added later fails here until every such string names it. A
// select is about a list's kind when an option other than `playlist` is a
// list kind: a select on a file's output names only `playlist`, the
// playlist file. A label (its `playlist` option capitalised, as a list's
// description line starts) is compared with the other labels, a phrase
// ("Open the …") with the other phrases.
import { expect, it } from "vitest";
import { IntlMessageFormat } from "intl-messageformat";
import { ListKind } from "@arroxy/contract/values";
import { phraseFor } from "@arroxy/contract/codec";
import { catalogs } from "@arroxy/client/catalogs";
import en from "../src/locales/en.json" with { type: "json" };

type Node = {
  readonly type: number;
  readonly value?: unknown;
  readonly options?: Record<string, { readonly value: ReadonlyArray<Node> }>;
  readonly children?: ReadonlyArray<Node>;
};
// intl-messageformat's element types: a literal and a select.
const LITERAL = 0;
const SELECT = 5;
const kinds: ReadonlyArray<string> = ListKind.strict.literals;

const strings = function* (o: unknown, at: string): Generator<readonly [string, string]> {
  if (typeof o === "string") yield [at, o];
  else if (o !== null && typeof o === "object")
    for (const [k, v] of Object.entries(o)) yield* strings(v, at ? `${at}.${k}` : k);
};
const selects = function* (nodes: ReadonlyArray<Node>): Generator<Node> {
  for (const n of nodes) {
    if (n.type === SELECT) yield n;
    for (const o of Object.values(n.options ?? {})) yield* selects(o.value);
    yield* selects(n.children ?? []);
  }
};
// An option's words: its text when it is plain text, else its parse.
const wordsOf = (nodes: ReadonlyArray<Node>) =>
  nodes.length === 1 && nodes[0]!.type === LITERAL
    ? String(nodes[0]!.value)
    : JSON.stringify(nodes);

it("every English string that words a list by its kind has one for each kind the contract names, the same word as every other such string", () => {
  // kind → words → the strings that use them, for labels and for phrases.
  const used = { label: new Map<string, Map<string, Array<string>>>(), phrase: new Map() };
  const gaps: Array<string> = [];
  const keyed: Array<string> = [];
  for (const [catalog, tree] of [
    ["renderer", en],
    ["client", catalogs.en],
  ] as const)
    for (const [key, text] of strings(tree, "")) {
      const ast = new IntlMessageFormat(text, "en").getAst() as unknown as ReadonlyArray<Node>;
      for (const s of selects(ast)) {
        const options = s.options ?? {};
        if (!Object.keys(options).some((o) => o !== "playlist" && kinds.includes(o))) continue;
        const name = `${catalog} ${key}`;
        keyed.push(name);
        const missing = kinds.filter((k) => options[k] === undefined);
        if (missing.length) gaps.push(`${name}: ${missing.join(", ")}`);
        const playlist = options["playlist"] ? wordsOf(options["playlist"].value) : "";
        const group = /^[A-Z]/.test(playlist) ? used.label : used.phrase;
        for (const k of kinds) {
          if (options[k] === undefined) continue;
          const words = wordsOf(options[k].value);
          const byWords = group.get(k) ?? new Map<string, Array<string>>();
          byWords.set(words, [...(byWords.get(words) ?? []), name]);
          group.set(k, byWords);
        }
      }
    }
  // The check finds the strings it is about, in both catalogs.
  expect(keyed).toEqual(
    expect.arrayContaining(["renderer add.lookingUpKind", "client action.choose_list"]),
  );
  expect(gaps).toEqual([]);
  const differ = Object.entries(used).flatMap(([group, byKind]) =>
    [...byKind].flatMap(([kind, byWords]) =>
      byWords.size > 1 ? [`${group} ${kind}: ${JSON.stringify(Object.fromEntries(byWords))}`] : [],
    ),
  );
  expect(differ).toEqual([]);
  // The core's own English for an agent or a client with no catalog.
  expect(
    kinds.filter((k) => used.phrase.get(k)?.has(phraseFor(ListKind.strict, k)) !== true),
  ).toEqual([]);
});
