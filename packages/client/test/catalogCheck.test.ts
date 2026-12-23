// The checks every language's catalog passes (src/catalogCheck.ts), run on
// each `locales/*.json` of the client and the renderer, so a language added
// later is held to them with no change here, and on small catalogs that
// each break one rule, so the checks can fail.
import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { type Catalog, checkSource, checkTranslation, completeness } from "../src/catalogCheck.ts";

const folders = ["../src/locales", "../../renderer/src/locales", "../../core/src/locales"].map(
  (p) => new URL(`${p}/`, import.meta.url),
);
const load = (folder: URL, file: string) =>
  JSON.parse(readFileSync(new URL(file, folder), "utf8")) as Catalog;

it("reads every English message as ICU, so none shows its raw text", () => {
  for (const f of folders) expect(checkSource(load(f, "en.json"))).toEqual([]);
});

it.each(
  folders.flatMap((f) =>
    readdirSync(f)
      .filter((n) => n.endsWith(".json") && !n.includes(".source.") && n !== "en.json")
      .map((n) => [`${f.pathname.split("/").slice(-4, -2).join("/")}/${n}`, f, n] as const),
  ),
)("%s keeps English's params, tags, choices and plural forms", (_, f, file) => {
  const lang = file.replace(/\.json$/, "");
  expect(checkTranslation(lang, load(f, "en.json"), load(f, file))).toEqual([]);
});

const en: Catalog = {
  count: "{count, plural, one {# video} other {# videos}}",
  bold: "Open <b>{name}</b>",
  kind: "{kind, select, audio {Audio} video {Video} other {Other}}",
  plain: "Cancel",
};
const wrongs = (lang: string, t: Catalog) => checkTranslation(lang, en, t);

it("refuses a # that a select inside a plural holds, which reads as the character and not the count", () => {
  const entries: Catalog = {
    row: "{count, plural, one {# {w, select, a {video} other {item}}} other {# {w, select, a {videos} other {items}}}}",
  };
  expect(
    checkTranslation("ru", entries, {
      row: "{count, plural, one {# {w, select, a {видео} other {элемент}}} few {# {w, select, a {видео} other {элемента}}} many {# {w, select, a {видео} other {элементов}}} other {# {w, select, a {видео} other {элемента}}}}",
    }),
  ).toEqual([]);
  expect(
    checkTranslation("ru", entries, {
      row: "{count, plural, one {{w, select, a {# видео} other {# элемент}}} few {{w, select, a {# видео} other {# элемента}}} many {{w, select, a {# видео} other {# элементов}}} other {{w, select, a {# видео} other {# элемента}}}}",
    }),
  ).toEqual([expect.stringMatching(/^row: .*#.*select/)]);
});

it("names what a translation breaks", () => {
  const wrong = wrongs("ru", {
    count: "{count, plural, one {# видео} other {# видео}}",
    bold: "Открыть <i>{title}</i>",
    kind: "{kind, select, audio {Аудио} other {Другое}}",
    plain: "Cancel",
    extra: "x",
  });
  expect(wrong).toEqual([
    "count: plural {count} lacks few, many",
    "bold: params {title:1}, English {name:1}",
    "bold: tags <i>, English <b>",
    "kind: select {kind} options audio/other, English audio/other/video",
    'plain: none of ru\'s script in "Cancel"',
    "extra: not a key of the English catalog",
  ]);
});

it("counts the share of English a translation has", () => {
  expect(completeness(en, { plain: "Annuler" })).toBe(0.25);
});

// The windows show the time left alone, and the CLI and a task's details at a line's end.
it("in every language a line's time left is worded as it is alone, as a length", () => {
  const locales = new URL("../src/locales/", import.meta.url);
  for (const file of readdirSync(locales).filter((f) => f !== "en.source.json")) {
    const { status } = JSON.parse(readFileSync(new URL(file, locales), "utf8")) as {
      status: Record<string, string>;
    };
    const alone = status["timeLeft"]!;
    expect(alone, file).toContain("{left}");
    for (const line of ["fetchingLeft", "passingLeft"])
      expect(status[line]!.endsWith(alone), `${file}, ${line}`).toBe(true);
  }
});
