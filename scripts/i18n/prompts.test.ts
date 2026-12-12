import { expect, it } from "vitest";
import { LANGUAGES } from "./languages.ts";
import { glossaryPrompt, reviewPrompt, translatePrompt } from "./prompts.ts";

const russian = { tag: "ru", name: "Russian", categories: ["one", "few", "many", "other"] };

it("tells a translator the note, the limit, the glossary, the names to keep and the language's plural forms", () => {
  const prompt = translatePrompt(
    russian,
    { download: "загрузка" },
    ["Arroxy", "yt-dlp"],
    [
      {
        key: "queue.pause",
        text: "Pause",
        note: "Button in a download's row that holds it.",
        limit: 10,
      },
      {
        key: "n",
        text: "{n, plural, one {# file} other {# files}}",
        note: "Count under the list.",
        previous: "x",
        errors: ["lacks few"],
      },
    ],
  );
  expect(prompt).toContain("into Russian (ru)");
  expect(prompt).toContain("Button in a download's row that holds it.");
  expect(prompt).toContain('"limit":10');
  expect(prompt).toContain('"download": "загрузка"');
  expect(prompt).toContain("Arroxy, yt-dlp");
  expect(prompt).toContain("one, few, many, other");
  expect(prompt).toContain('"errors":["lacks few"]');
  expect(JSON.parse(prompt.split("\n").at(-1)!)).toHaveLength(2);
  expect(prompt).toContain("l'{x} written l''{x}");
  expect(prompt).toContain("Keep # directly inside plural branches");
  expect(prompt).toContain("never inside a select within one");
  expect(prompt).toContain("add an =1 branch");
  expect(prompt).toContain("answer with previous unchanged");
});

it("asks a reader whether each translation says the same, with the note and the translation, and says style is a note and never a difference", () => {
  const check = [
    {
      key: "k",
      text: "Stop",
      note: "Button that stops a download.",
      limit: 12,
      translation: "Остановить",
    },
  ];
  const prompt = reviewPrompt(russian, { download: "загрузка" }, ["Arroxy", "yt-dlp"], check);
  expect(prompt).toContain('"download": "загрузка"');
  expect(prompt).toContain("Arroxy, yt-dlp");
  expect(prompt).toContain('"limit":12');
  expect(prompt).toContain("a shorter label than the English is fine");
  expect(prompt).toContain("Button that stops a download.");
  expect(prompt).toContain("Остановить");
  expect(prompt).toContain('"verdict": "same" or "differs"');
  expect(prompt).toContain("style, never");
  expect(prompt).toContain("one may hold 21");
  expect(prompt).not.toContain('"bad"');
  expect(prompt).not.toContain("Reading 2 of 2");
  const second = reviewPrompt(russian, { download: "загрузка" }, ["Arroxy"], check, {}, 2);
  expect(second).toContain("Reading 2 of 2");
});

it("asks for every term of the glossary", () => {
  const prompt = glossaryPrompt(russian, { queue: "The list of downloads." }, ["Arroxy"]);
  expect(prompt).toContain('"queue": "The list of downloads."');
  expect(prompt).toContain("Russian");
});

it("quotes a language's style in the glossary, the translation and the read-back, and none for a language without one", () => {
  const ukrainian = {
    ...russian,
    tag: "uk",
    name: "Ukrainian",
    style: "never a calque from Russian",
  };
  const item = { key: "k", text: "Stop", note: "Button.", translation: "Зупинити" };
  for (const prompt of [
    glossaryPrompt(ukrainian, { queue: "The list." }, []),
    translatePrompt(ukrainian, {}, [], [item]),
    reviewPrompt(ukrainian, {}, [], [item]),
  ])
    expect(prompt).toContain("never a calque from Russian");
  expect(translatePrompt(russian, {}, [], [item])).not.toContain("calque");
});

it.each([
  ["es", "# de archivos"],
  ["fr", "# de tâches"],
  ["pt-BR", "# de downloads"],
])(
  "tells a %s translator that a noun after the count in a many branch takes «de»",
  (tag, example) => {
    const item = { key: "k", text: "{n, plural, one {# file} other {# files}}", note: "Count." };
    const prompt = translatePrompt(
      { tag, ...LANGUAGES[tag]!, categories: ["one", "many", "other"] },
      {},
      [],
      [item],
    );
    expect(prompt).toContain("`many` branch");
    expect(prompt).toContain(example);
  },
);
