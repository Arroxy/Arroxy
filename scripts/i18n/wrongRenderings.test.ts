import * as fs from "node:fs";
import * as path from "node:path";
import { expect, it } from "vitest";
import { entries, type Catalog } from "../../packages/client/src/catalogCheck.ts";
import { localesOf, PACKAGES } from "../i18n.ts";
import { loadGlossary } from "./state.ts";
import { loadWrong, wrongRenderings } from "./wrongRenderings.ts";

const root = path.join(import.meta.dirname, "..", "..");

it("finds a word that starts with a stem in any case and form, not inside another word; in Chinese and Japanese anywhere, in Arabic after a joined article or preposition; for a stem of several words, words starting with each in turn", () => {
  const words = (text: string, stem: string) =>
    wrongRenderings(text, { shortcut: [stem] }, { shortcut: "x" }).map(
      (w) => /«(.+?)»/.exec(w)![1],
    );
  expect(words("Сполучення {keys} зайняте, сполученням", "сполучен")).toEqual([
    "Сполучення",
    "сполученням",
  ]);
  expect(words("несполучений", "сполучен")).toEqual([]);
  expect(words("按下组合键即可", "组合键")).toEqual(["组合键"]);
  expect(words("والتركيبة جاهزة، بتركيبة", "تركيب")).toEqual(["والتركيبة", "بتركيبة"]);
  expect(words("Назву файлу змінено; назви  файлів, назва профілю", "назв файл")).toEqual([
    "Назву файлу",
    "назви  файлів",
  ]);
});

it("ships no translation that writes a glossary term the way its language lists as wrong", () => {
  const langs = fs
    .readdirSync(path.join(root, "i18n", "wrong"))
    .filter((f) => f.endsWith(".json"))
    .map((f) => f.slice(0, -".json".length));
  expect(langs.length).toBeGreaterThan(0);
  const found = langs.flatMap((lang) => {
    const wrong = loadWrong(root, lang);
    const glossary = loadGlossary(root, lang) ?? {};
    // Every listed term is one the glossary words, so the error can name its word.
    expect(
      Object.keys(wrong).filter((t) => glossary[t] === undefined),
      lang,
    ).toEqual([]);
    // A glossary word that writes a listed stem would refuse every string that uses it.
    expect(
      Object.values(glossary).flatMap((w) => wrongRenderings(w, wrong, glossary)),
      lang,
    ).toEqual([]);
    return PACKAGES.flatMap((pkg) => {
      const file = path.join(localesOf(pkg, root), `${lang}.json`);
      if (!fs.existsSync(file)) return [];
      return entries(JSON.parse(fs.readFileSync(file, "utf8")) as Catalog).flatMap((e) =>
        wrongRenderings(e.text, wrong, glossary).map((w) => `${lang} ${pkg}:${e.path}: ${w}`),
      );
    });
  });
  expect(found).toEqual([]);
});
