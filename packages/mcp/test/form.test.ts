// A question as a flat MCP form, and the form's answer back in the answer's
// slots.  The questions are hand-written, modeled on the contract's
// `Question` and `Prompt` (questions.ts) and on the answer action the CLI's
// tests use: a slot per prompt, `need: answer`, and the list answer's
// `sizeOk` slot.

import { describe, expect, it } from "vitest";
import { askAgain, readForm, roundOf, sizeForm } from "../src/form.ts";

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
  const r = roundOf(question, entries, "My list", [], []);
  if (!("form" in r)) throw new Error("no form");
  return r;
};

describe("a question's form", () => {
  it("asks the prompts that act under the preselection, each as the flat field its prompt's type takes, and never the yes to a size the picks may change", () => {
    const { form, asked } = first();
    expect(asked).toEqual([0, 1, 2, 3, 4]);
    const p = form.requestedSchema["properties"] as Record<string, any>;
    // One of the options, the preselected one as the default.
    expect(p["p0"]).toMatchObject({
      type: "string",
      oneOf: [
        { const: "0", title: "Audio" },
        { const: "1", title: "Video" },
      ],
      default: "1",
    });
    // Options that are each a list: several of them, joined.
    expect(p["p1"]).toMatchObject({ type: "array", default: ["0"] });
    // A part: its start and end, as times typed.
    expect(p["p2_from"]).toMatchObject({ type: "string" });
    expect(p["p2_to"]).toMatchObject({ type: "string" });
    // A kind the link lacks has no Accept: it is answered.
    expect(form.requestedSchema["required"]).toEqual(["p3"]);
    // The listed entries, those the preselection keeps ticked.
    expect(p["p4"]).toMatchObject({
      type: "array",
      items: {
        anyOf: [
          { const: "e1", title: "#1" },
          { const: "e2", title: "Entry 2" },
          { const: "e3", title: "Entry 3" },
        ],
      },
      default: ["e1", "e2"],
    });
    expect(p["sizeOk"]).toBeUndefined();
    expect(p["p5"]).toBeUndefined();
    expect(form.message).toContain("My list");
  });

  it("leaves the question to the agent, naming each prompt that doesn't fit: a formats picker, a value with no options, an entries list past 100", () => {
    const one = (prompt: object) =>
      roundOf(
        {
          prompts: [prompt],
          answer: { call: {}, slots: [{ at: at("x"), need: "answer", prompt: 0 }] },
        },
        [],
        "it",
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

  it("asks in another round the prompts the person's pick of a switch turns on, and nothing more once none is left", () => {
    const audio = roundOf(question, [], "My list", [0, 1, 2, 3, 4], [["kind", "audio"]]);
    expect(audio).toMatchObject({ asked: [5] });
    expect(Object.keys((audio as any).form.requestedSchema.properties)).toEqual(["p5"]);
    expect(roundOf(question, [], "My list", [0, 1, 2, 3, 4], [["kind", "video"]])).toEqual({
      done: true,
    });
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
      { at: at("choices", "kind"), value: "audio" },
      { at: at("choices", "subtitles.tracks"), value: ["en", "fr"] },
      { at: at("choices", "section.range"), value: { from: 90_000 } },
      { at: at("pick", "missing"), value: "music" },
    ]);
    expect(read.picks).toEqual([
      ["kind", "audio"],
      ["subtitles.tracks", ["en", "fr"]],
      ["section.range", { from: 90_000 }],
    ]);
  });

  it("keeps the entries ticked: all but the unticked under a preselection that takes the rest, none when none is ticked", () => {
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
      "it",
      [],
      [],
    );
    expect(readForm((closed as any).form.fields, { p4: ["e3"] }).fills).toEqual([
      { at: at("pick", "keep"), value: ["e3"] },
    ]);
  });

  it("names a time that reads as none, which is asked again alone, as the round asked it", () => {
    const read = readForm(form.fields, { p0: "0", p2_from: "soon", p2_to: "2:00" });
    expect(read.bad).toEqual(["p2_from"]);
    const again = askAgain(form, read.bad, "My list");
    expect(again.fields.map((f) => f.name)).toEqual(["p2"]);
    expect(Object.keys(again.requestedSchema["properties"] as object)).toEqual([
      "p2_from",
      "p2_to",
    ]);
    expect(again.message).toContain("Which part: start");
  });

  it("of a size, echoes the size the core said, in the sizeOk slot, only on a yes", () => {
    const asked = sizeForm({ count: 1200, known: true }, at("pick", "sizeOk"), "My list");
    expect((asked.requestedSchema["properties"] as any).sizeOk.title).toContain("1200");
    expect(readForm(asked.fields, { sizeOk: true })).toMatchObject({
      sizeOk: true,
      fills: [{ at: at("pick", "sizeOk"), value: { count: 1200, known: true } }],
    });
    expect(readForm(asked.fields, { sizeOk: false })).toMatchObject({ sizeOk: false, fills: [] });
  });
});
