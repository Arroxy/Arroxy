// A plural is the catalog's ICU `plural`, never code that picks a suffix or a
// word by a count: a language with other forms (Russian has three, Arabic six)
// can't word it, and a translator never sees it.
import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

/** The folders whose words reach a person through the catalogs. */
const folders = ["renderer", "client", "cli", "shell"];

const sources = (dir: URL): ReadonlyArray<URL> =>
  readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
    d.isDirectory()
      ? sources(new URL(`${d.name}/`, dir))
      : /\.tsx?$/.test(d.name)
        ? [new URL(d.name, dir)]
        : [],
  );

const word = String.raw`(?:"[^"\n]*"|'[^'\n]*'|\`[^\`\n]*\`)`;
const byCount = new RegExp(
  String.raw`(?:[=!<>]=?=?\s*[12]\b|\b[12]\s*[=!<>]=?=?\s*[A-Za-z_][\w.]*|\.(?:length|size)\s*[<>]=?\s*\d)\)?\s*\?\s*(${word})\s*:\s*(${word})`,
  "g",
);

/** A catalog key, which a branch may pick: `"queue.title"`, with no space. */
const isKey = (literal: string) => /^["'`][\w]+(?:\.[\w]+)+["'`]$/.test(literal);

/** The conditionals on a count that choose between two pieces of text, each with where it is. */
export const handPlurals = (code: string) =>
  [...code.matchAll(byCount)]
    .filter(([, one, many]) => !(isKey(one!) && isKey(many!)))
    .map((m) => code.slice(0, m.index).split("\n").length + `: ${m[0].slice(0, 70)}`);

it("words no plural in code: no suffix or word picked by a count", () => {
  const found = folders.flatMap((folder) =>
    sources(new URL(`../../${folder}/src/`, import.meta.url)).flatMap((file) =>
      handPlurals(readFileSync(file, "utf8")).map(
        (hit) => `${file.pathname.split("/packages/")[1]}:${hit}`,
      ),
    ),
  );
  expect(found).toEqual([]);
});

it("sees a suffix or a word picked by a count, and not a pick between two catalog keys", () => {
  expect(handPlurals('`${n} link${n === 1 ? "" : "s"}`')).toHaveLength(1);
  expect(handPlurals('say(count > 1 ? "them" : "it")')).toHaveLength(1);
  expect(handPlurals("x.length !== 1 ? `files` : `file`")).toHaveLength(1);
  expect(handPlurals('x.t(n === 1 ? "switcher.savesTo" : "switcher.savesToMany")')).toEqual([]);
  expect(handPlurals('say(1 === n ? "it" : "them")')).toHaveLength(1);
  expect(handPlurals('say((n === 1) ? "it" : "them")')).toHaveLength(1);
  expect(handPlurals("const order = 2 === 0 ? `a, b` : `b, a`")).toEqual([]);
  expect(handPlurals('const mode = depth === 1 ? "own" : undefined')).toEqual([]);
});
