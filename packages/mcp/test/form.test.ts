// A question as a flat MCP form, and the form's answer back in the answer's
// slots.  The questions are hand-written, modeled on the contract's
// `Question` and `Prompt` (questions.ts) and on the answer action the CLI's
// tests use: a slot per prompt, `need: answer`, and the list answer's
// `sizeOk` slot.

import { describe, expect, it } from "vitest";
import { readForm, roundOf } from "../src/form.ts";
import { pageWords } from "../src/pageWords.ts";

const at = (...p: ReadonlyArray<string>) => ["batch", 0, "patch", ...p];

const prompts = [
  {
    _tag: "choice",
    message: "Which kind",
    choice: "kind",
    options: [
      { value: "audio", message: "Audio" },
      { value: "video", message: "Video" },
    ],
    preselected: "video",
  },
  {
    _tag: "choice",
    message: "Which subtitles",
    choice: "subtitles.tracks",
    options: [
      { value: ["en"], message: "English" },
      { value: ["fr"], message: "French" },
    ],
    preselected: ["en"],
  },
  { _tag: "choice", message: "Which part", choice: "section.range" },
  {
    _tag: "missing",
    message: "It has no video",
    kind: "video",
    has: ["audio"],
    from: "profile",
    options: [{ value: "music", message: "Music" }],
    why: { code: "kind_missing", params: { kind: "video" }, message: "It has no video" },
  },
  {
    _tag: "entries",
    message: "Which entries",
    listed: { count: 3, of: { _tag: "listed", where: { walk: "w" } } },
    preselectsRest: true,
    howMany: false,
  },
  // Acts only while the kind is audio, which the preselection isn't.
  {
    _tag: "choice",
    message: "Which bitrate",
    choice: "audioBitrate",
    options: [
      { value: 128, message: "128 kbps" },
      { value: 320, message: "320 kbps" },
    ],
    actsWhile: [[{ choice: "kind", values: ["audio"] }]],
  },
];
const slots = [
  { at: at("choices", "kind"), need: "answer", prompt: 0 },
  { at: at("choices", "subtitles.tracks"), need: "answer", prompt: 1 },
  { at: at("choices", "section.range"), need: "answer", prompt: 2 },
  { at: at("pick", "missing"), need: "answer", prompt: 3 },
  { at: at("pick", "keep"), need: "answer", prompt: 4 },
  { at: at("choices", "audioBitrate"), need: "answer", prompt: 5 },
  { at: at("pick", "profile"), need: "profile", prompt: 4 },
  { at: at("pick", "sizeOk"), need: "sizeOk" },
];
const question = {
  prompts,
  answer: {
    code: "answer",
    call: { _tag: "edit", batch: [{ ref: { _tag: "task", id: "7" }, revision: "3", patch: {} }] },
    slots,
    size: { known: false, ask: true },
  },
  actions: [],
};
const entries = ["e1", "e2", "e3"].map((entry, i) => ({
  ref: { _tag: "listed", walk: "w", entry },
  position: i + 1,
  ...(i === 0 ? {} : { title: `Entry ${String(i + 1)}` }),
  ...(i < 2 ? { preselected: true } : {}),
}));

const first = () => {
  const r = roundOf(question, entries, pageWords("My list", "a list"), [], []);
  if (!("form" in r)) throw new Error("no form");
  return r;
};

describe("a question's form", () => {
  it("leaves the question to the agent, naming each prompt that doesn't fit: a formats picker, a value with no options, an entries list past 100", () => {
    const one = (prompt: object) =>
      roundOf(
        {
          prompts: [prompt],
          answer: { call: {}, slots: [{ at: at("x"), need: "answer", prompt: 0 }] },
        },
        [],
        pageWords("it", "a list"),
        [],
        [],
      );
    expect(
      one({ _tag: "choice", message: "Formats", choice: "quality.formats", options: [] }),
    ).toEqual({
      unfit: [{ prompt: 0, choice: "quality.formats", why: "formats" }],
    });
    expect(one({ _tag: "choice", message: "Folder", choice: "folder" })).toEqual({
      unfit: [{ prompt: 0, choice: "folder", why: "free_value" }],
    });
    expect(
      one({ _tag: "entries", message: "Which", listed: { count: 101 }, howMany: false }),
    ).toEqual({ unfit: [{ prompt: 0, why: "too_many_entries" }] });
    // How many fits whatever the list's length.
    expect(
      one({ _tag: "entries", message: "How many", listed: { count: 500 }, howMany: true }),
    ).toHaveProperty("form");
  });

  // Bug: a field's title was the prompt's message, the contract's
  // description of its choice ("Which of a list's entries: all, or ask").
  // Expected: the names the window gives what each prompt asks (the client
  // catalog's choice names and reasons), the core's words only for a choice
  // a newer core asks that the catalog has no name for.
  it("titles each field with the name the window gives what it asks, never the contract's description", () => {
    const titles = Object.fromEntries(
      Object.entries(first().form.requestedSchema["properties"] as object).map(([k, v]) => [
        k,
        (v as { title: string }).title,
      ]),
    );
    expect(titles).toEqual({
      p0: "What to download",
      p1: "Subtitle tracks",
      p2_from: "Part to download: start",
      p2_to: "Part to download: end",
      p3: "This link has no video",
      p4: "Which items",
    });
    const howMany = roundOf(
      {
        prompts: [{ _tag: "entries", message: "How many entries", howMany: true }],
        answer: { call: {}, slots: [{ at: at("x"), need: "answer", prompt: 0 }] },
      },
      [],
      pageWords("it", "a list"),
      [],
      [],
    );
    const newer = roundOf(
      {
        prompts: [
          {
            _tag: "choice",
            message: "Which future thing",
            choice: "future.thing",
            options: [{ value: 1, message: "One" }],
          },
        ],
        answer: { call: {}, slots: [{ at: at("x"), need: "answer", prompt: 0 }] },
      },
      [],
      pageWords("it", "a list"),
      [],
      [],
    );
    // On a list's question, the entries that lack the kind, by how many.
    const listMissing = roundOf(
      {
        prompts: [
          {
            ...prompts[3],
            entries: 3,
            why: { code: "kind_missing", params: { kind: "video" }, message: "It has no video" },
          },
        ],
        answer: { call: {}, slots: [{ at: at("x"), need: "answer", prompt: 0 }] },
      },
      [],
      pageWords("it", "a list"),
      [],
      [],
    );
    expect(
      [howMany, newer, listMissing].map((r) =>
        "form" in r ? (r.form.requestedSchema as any).properties.p0.title : r,
      ),
    ).toEqual(["How many", "Which future thing", "3 of these have no video"]);
  });
});

describe("the form's answer", () => {
  const { form } = first();

  it("goes into the slots the core named, a field left as its default writing nothing", () => {
    const read = readForm(form.fields, {
      p0: "0",
      p1: ["0", "1"],
      p2_from: "1:30",
      p2_to: "",
      p3: "0",
      p4: ["e1", "e2"],
    });
    expect(read.bad).toEqual([]);
    // Video and English alone are the preselection: their slots keep what the core wrote.
    expect(readForm(form.fields, { p0: "1", p1: ["0"] }).fills).toEqual([]);
    expect(read.fills).toEqual([
      { at: at("choices", "kind"), value: "audio", offered: true },
      { at: at("choices", "subtitles.tracks"), value: ["en", "fr"], offered: true },
      { at: at("choices", "section.range"), value: { from: 90_000 } },
      { at: at("pick", "missing"), value: "music", offered: true },
    ]);
    expect(read.picks).toEqual([
      ["kind", "audio"],
      ["subtitles.tracks", ["en", "fr"]],
      ["section.range", { from: 90_000 }],
    ]);
  });

  // A clip's link gives its stretch as the part, which no answer keeps.
  it("takes the whole video of a clip for a start of 0 with no end, and its own part for both left empty", () => {
    const clip = { ...prompts[2]!, preselected: { from: 90_000, to: 105_000 } };
    const r = roundOf(
      {
        ...question,
        prompts: [clip],
        answer: { ...question.answer, slots: [{ ...slots[2]!, prompt: 0 }] },
      },
      [],
      pageWords("A clip", "a list"),
      [],
      [],
    );
    if (!("form" in r)) throw new Error("no form");
    const { fields } = r.form;
    const value = (from: string, to: string) =>
      readForm(fields, { p0_from: from, p0_to: to }).fills.map((f) => f.value);
    expect(value("0", "")).toEqual(["none"]);
    expect(value("", "")).toEqual([]);
    expect(value("0", "1:00")).toEqual([{ from: 0, to: 60_000 }]);
    // An end that is no time is asked again, and says nothing of the whole.
    expect(value("0", "soon")).not.toContain("none");
  });

  it("keeps the entries ticked: all but the unticked under a preselection that takes the rest, that preselection less the unticked and with the ticked it left out when a how many caps it, none when none is ticked", () => {
    const entriesOf = (p4: unknown) => readForm(form.fields, { p4 }).fills;
    expect(entriesOf(["e1", "e3"])).toEqual([
      { at: at("pick", "keep"), value: { allBut: ["e2"] } },
    ]);
    expect(entriesOf([])).toEqual([{ at: at("pick", "keep"), value: "none" }]);
    const closed = roundOf(
      {
        ...question,
        prompts: prompts.map((p) =>
          p._tag === "entries" ? { ...p, preselectsRest: undefined } : p,
        ),
      },
      entries,
      pageWords("it", "a list"),
      [],
      [],
    );
    expect(readForm((closed as any).form.fields, { p4: ["e3"] }).fills).toEqual([
      { at: at("pick", "keep"), value: ["e3"] },
    ]);
    const capped = roundOf(
      {
        ...question,
        prompts: prompts.map((p) => (p._tag === "entries" ? { ...p, preselectsRestUpTo: 5 } : p)),
      },
      entries,
      pageWords("it", "a list"),
      [],
      [],
    );
    expect(readForm((capped as any).form.fields, { p4: ["e2", "e3"] }).fills).toEqual([
      { at: at("pick", "keep"), value: { preselected: { but: ["e1"], also: ["e3"] } } },
    ]);
  });

  it("names a choice's languages as every client does, not by the code the core's message gives", () => {
    const r = roundOf(
      {
        prompts: [
          {
            _tag: "choice",
            message: "Sound",
            choice: "soundTracks",
            options: [{ value: { _tag: "selected", languages: ["ar"] }, message: "ar" }],
          },
          {
            _tag: "choice",
            message: "Subtitles",
            choice: "subtitles.languages",
            options: [
              { value: "auto", message: "Add a language" },
              { value: ["zh-hans"], message: "zh-hans" },
            ],
          },
          {
            _tag: "choice",
            message: "Tracks",
            choice: "subtitles.tracks",
            options: [
              {
                value: ["s1"],
                message: "de, made automatically",
                detail: { part: "s1", language: "de", automatic: true },
              },
            ],
          },
        ],
        answer: {
          call: {},
          slots: [0, 1, 2].map((prompt) => ({ at: at("x"), need: "answer", prompt })),
        },
      },
      [],
      pageWords("it", "a list"),
      [],
      [],
    );
    const asked = (r as any).form.requestedSchema.properties;
    expect(asked.p0.oneOf).toEqual([{ const: "0", title: "Arabic" }]);
    expect(asked.p1.oneOf[1]).toEqual({ const: "1", title: "Simplified Chinese" });
    expect(asked.p2.items.anyOf[0].title).toMatch(/^German\b.*automatically$/);
  });
});
