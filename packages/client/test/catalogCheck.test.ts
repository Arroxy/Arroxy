// The checks every language's catalog passes (src/catalogCheck.ts), run on
// each `locales/*.json` of the client and the renderer, so a language added
// later is held to them with no change here, and on small catalogs that
// each break one rule, so the checks can fail.
import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";
import {
  type Catalog,
  checkSource,
  checkTranslation,
  completeness,
  pluralCategories,
} from "../src/catalogCheck.ts";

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

it("accepts a faithful translation", () => {
  expect(
    wrongs("ru", {
      count: "{count, plural, one {# видео} few {# видео} many {# видео} other {# видео}}",
      bold: "Открыть <b>{name}</b>",
      kind: "{kind, select, audio {Аудио} video {Видео} other {Другое}}",
      plain: "Отмена",
    }),
  ).toEqual([]);
});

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

it("takes a unit symbol, or a lone letter such as 1080p's p, as a symbol that needs none of the language's script", () => {
  const units: Catalog = {
    height: "{n}p",
    rate: "{n} kHz",
    bitrate: "128 kbit/s",
    frames: "{n} fps",
    word: "{n} left",
  };
  expect(
    checkTranslation("zh-Hans", units, {
      height: "{n}p",
      rate: "{n} kHz",
      bitrate: "128 kbit/s",
      frames: "{n} fps",
      word: "{n} left",
    }),
  ).toEqual(['word: none of zh-Hans\'s script in "{n} left"']);
});

it("refuses an unparsable message, an empty one and a hidden direction control", () => {
  expect(
    wrongs("ar", {
      plain: "{",
      bold: "",
      kind: `${String.fromCharCode(0x202e)}{kind, select, audio {صوت} video {فيديو} other {آخر}}`,
    }),
  ).toEqual([
    "plain: ICU: EXPECT_ARGUMENT_CLOSING_BRACE",
    "bold: empty",
    "kind: holds a direction control",
  ]);
});

it("refuses a plural form its language has no use for", () => {
  expect(wrongs("ja", { count: "{count, plural, one {#本} other {#本}}" })).toEqual([
    "count: plural {count} has one, which ja has no use for",
  ]);
});

it("knows the plural forms of the languages Arroxy ships", () => {
  expect(pluralCategories("ar")).toEqual(["zero", "one", "two", "few", "many", "other"]);
  expect(pluralCategories("ru")).toEqual(["one", "few", "many", "other"]);
  expect(pluralCategories("ja")).toEqual(["other"]);
});

it("counts the share of English a translation has", () => {
  expect(completeness(en, { plain: "Annuler" })).toBe(0.25);
});

it("takes a plural of one word for the language's own, whatever its keywords", () => {
  const one = { n: "{count, plural, one {# video} other {# videos}}" };
  expect(
    checkTranslation("ru", one, {
      n: "{count, plural, one {# видео} few {# видео} many {# видео} other {# видео}}",
    }),
  ).toEqual([]);
  expect(
    checkTranslation(
      "ru",
      { n: "{count, plural, one {#} other {#}}" },
      { n: "{count, plural, one {#} few {#} many {#} other {#}}" },
    ),
  ).toEqual([]);
});
