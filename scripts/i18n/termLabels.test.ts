import * as fs from "node:fs";
import * as path from "node:path";
import { expect, it } from "vitest";
import { entries, type Catalog } from "../../packages/client/src/catalogCheck.ts";
import { localesOf } from "../i18n.ts";

const root = path.join(import.meta.dirname, "..", "..");

const read = (file: string): Record<string, string> | undefined =>
  fs.existsSync(file)
    ? (JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, string>)
    : undefined;

const label = (ref: string, lang: string) => {
  const [pkg, key] = ref.split(":") as [string, string];
  const catalog = read(path.join(localesOf(pkg, root), `${lang}.json`));
  return catalog === undefined
    ? undefined
    : entries(catalog as unknown as Catalog).find((e) => e.path === key)?.text;
};

it("words each term a Settings row or a screen's label is named by as that label words it, in every glossary", () => {
  const map = read(path.join(root, "i18n", "term-labels.json")) ?? {};
  expect(Object.keys(map).length).toBeGreaterThan(0);
  const glossaries = fs
    .readdirSync(path.join(root, "i18n", "glossary"))
    .filter((f) => f.endsWith(".json"))
    .map((f) => f.slice(0, -".json".length));
  expect(glossaries.length).toBeGreaterThan(0);
  const problems = Object.entries(map).flatMap(([term, ref]) => {
    const english = label(ref, "en");
    if (english?.toLowerCase().includes(term) !== true)
      return [`${term}: the English label ${ref} is ${JSON.stringify(english)}`];
    return glossaries.flatMap((lang) => {
      const shown = label(ref, lang);
      if (shown === undefined) return [];
      const word = read(path.join(root, "i18n", "glossary", `${lang}.json`))?.[term];
      // A new term waits for its word as a new text waits for its translation (check.ts).
      if (word === undefined) return [];
      return shown.toLocaleLowerCase(lang).includes(word.toLocaleLowerCase(lang))
        ? []
        : [`${lang} ${term}: the glossary says ${JSON.stringify(word)}, Settings shows «${shown}»`];
    });
  });
  expect(problems).toEqual([]);
});
