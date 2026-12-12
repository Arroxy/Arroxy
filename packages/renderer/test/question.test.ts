// How a question lays out: what the user came to decide shows open, every
// other choice an interactive add asks is reviewed as a row of the editor,
// and the picks that differ from the preselection are the ones sent.
import { describe, expect, it } from "vitest";
import type { Task } from "../src/store.ts";
import { changedOf, layoutOf, type Prompt, resolvedNow } from "../src/view/question.ts";

// Hand-written prompts shaped as the contract's (questions.ts, Prompt).
const choice = (c: string, preselected: unknown = false): Prompt =>
  ({ _tag: "choice", message: c, choice: c, preselected, why: {} }) as unknown as Prompt;
const entries = { _tag: "entries" } as unknown as Prompt;

describe("a question's layout", () => {
  it.each([
    [
      "an interactive add shows its formats open, wherever they are asked, and every other choice in the review",
      [choice("folder"), choice("quality.formats"), choice("extras.nfo")],
      [1],
      [0, 2],
    ],
    [
      "a link's item or list and its entries show open, the rest in the review",
      [choice("itemOrList", "item"), entries, choice("extras.nfo"), choice("names.list", "{list}")],
      [0, 1],
      [2, 3],
    ],
    [
      "with no item or list, entries or formats, no choice shows open: each is reviewed",
      [choice("quality.height", 1080), choice("extras.nfo")],
      [],
      [0, 1],
    ],
  ])("%s", (_, prompts, open, review) => {
    expect(layoutOf(prompts)).toEqual({ open, review });
  });

  it("where nothing reviews the rest as rows, with no lead, the first choice shows open", () => {
    const prompts = [choice("quality.height", 1080), choice("extras.nfo")];
    expect(layoutOf(prompts, [], true)).toEqual({ open: [0], review: [1] });
    expect(layoutOf([choice("folder"), choice("quality.formats")], [], true)).toEqual({
      open: [1],
      review: [0],
    });
  });
});

describe("a prompt that acts only under some answers", () => {
  // Shaped as the core asks (core planner.test.ts, actsWhile): a picture's
  // settings while the kind keeps the picture, SponsorBlock's categories
  // while it does and the mode marks or cuts, how cuts are made while a
  // section is taken or SponsorBlock cuts, the chapters while no section is
  // taken, and the subtitle format while subtitles are on, which this
  // question doesn't ask.
  const acting = (c: string, actsWhile: unknown, preselected: unknown = false): Prompt =>
    ({ ...choice(c, preselected), actsWhile }) as unknown as Prompt;
  const moving = { choice: "kind", values: ["as_served", "video", "picture"] };
  const prompts = [
    choice("kind", "as_served"),
    acting("quality.height", [[moving]]),
    acting("sponsorBlock.mode", [[moving]], "mark"),
    acting("sponsorBlock.categories", [
      [moving, { choice: "sponsorBlock.mode", values: ["mark", "cut"] }],
    ]),
    choice("section.range", null),
    acting("cut", [
      [{ choice: "section.range" }],
      [{ choice: "sponsorBlock.mode", values: ["cut"] }],
    ]),
    acting("embed.chapters", [[{ choice: "section.range", values: [null] }]]),
    acting("subtitles.format", [[{ choice: "extras.subtitles", values: [true] }]]),
  ];
  const at = (i: number, value: unknown) => Object.assign([], { [i]: { value } });
  it.each([
    [
      "left alone, each choice reads as preselected, a section not taken as null, and a condition on a choice the question doesn't ask is met",
      [],
      [0, 1, 2, 3, 4, 6, 7],
    ],
    [
      "a pick wins over the preselection, hiding all a condition needs it for",
      at(0, "audio"),
      [0, 4, 6, 7],
    ],
    ["every condition of a term must hold", at(2, "off"), [0, 1, 2, 4, 6, 7]],
    ["one term holding is enough", at(2, "cut"), [0, 1, 2, 3, 4, 5, 6, 7]],
    [
      "a condition with no values holds once its choice is set, [null] only while unset",
      at(4, { from: 1, to: 2 }),
      [0, 1, 2, 3, 4, 5, 7],
    ],
  ])("%s", (_, picks, shown) => {
    const l = layoutOf(prompts, picks);
    expect([...l.open, ...l.review].sort((a, b) => a - b)).toEqual(shown);
  });

  it("with its only lead hidden, every prompt shown is reviewed, or where nothing reviews them as rows, the first shows open", () => {
    const p = [
      choice("extras.nfo"),
      acting("quality.formats", [[{ choice: "extras.nfo", values: [true] }]]),
    ];
    expect(layoutOf(p)).toEqual({ open: [], review: [0] });
    expect(layoutOf(p, [], true)).toEqual({ open: [0], review: [] });
  });
});

describe("Changed from ‹profile›", () => {
  const prompts = [choice("subtitles.languages", ["en"]), choice("itemOrList", "item"), entries];

  it("counts each choice whose pick differs from the preselection, never which entries", () => {
    expect(
      changedOf(prompts, [{ value: ["en", "de"] }, { value: "list" }, { value: ["e1"] }]),
    ).toEqual([0, 1]);
  });

  it("leaves out a pick put back to the preselection, and prompts left alone", () => {
    expect(changedOf(prompts, [{ value: ["en"] }])).toEqual([]);
    expect(changedOf(prompts, [])).toEqual([]);
  });
});

describe("a task's choices while its question is open", () => {
  // Hand-written, shaped as the core sends them (contract/src/questions.ts): a question
  // that asks the kind and its quality, which acts only for video, preselecting what
  // `kind` gives; another that asks the kind alone, the quality left to its terms
  // (`unasked`); and the task's choices resolved under the preselection, a quality
  // that doesn't act marked so.
  const notForAudio = { code: "not_for_kind", params: { kind: "audio" } };
  const forVideo = [[{ choice: "kind", values: ["video"] }]];
  const quality = { value: 1080, layer: "shipped", source: "automatic" };
  const folder = { value: "~/Downloads", layer: "shipped", source: "automatic" };
  const resolvedUnder = (kind: string) => ({
    kind: { value: kind, layer: "profile", source: "built_in" },
    "quality.height": kind === "video" ? quality : { ...quality, inactive: notForAudio },
    folder,
  });
  const task = (kind: string, prompts: ReadonlyArray<Prompt>, more: object, own: object = {}) =>
    ({
      state: { _tag: "queued", question: { prompts, ...more } },
      resolved: { ...resolvedUnder(kind), ...own },
    }) as unknown as Task;
  const kindOnly = (kind: string, saved?: object) =>
    task(kind, [choice("kind", kind)], {
      unasked: [{ choice: "quality.height", actsWhile: forVideo }],
      ...(saved ? { savedAnswer: { choices: saved } } : {}),
    });
  const both = (kind: string, saved?: object) =>
    task(
      kind,
      [
        choice("kind", kind),
        { ...choice("quality.height", 1080), actsWhile: forVideo } as unknown as Prompt,
      ],
      saved ? { savedAnswer: { choices: saved } } : {},
    );

  it("leave Arroxy's own value of a choice the answer as it stands doesn't make act, asked or not, keeping one someone set", () => {
    for (const question of [kindOnly("audio"), both("audio")])
      expect(resolvedNow(question)).toEqual({
        kind: resolvedUnder("audio").kind,
        folder,
      });
    const set = { value: 720, layer: "user", source: "set", inactive: notForAudio };
    expect(
      resolvedNow(task("audio", [choice("kind", "audio")], {}, { "quality.height": set }))[
        "quality.height"
      ],
    ).toEqual(set);
  });

  it("read the paste's saved answer, which its Download sends: its picks as the person's, a prompt it leaves as preselected (`accepted`) as the core resolved it, and the choices it makes act or not", () => {
    // Left as preselected, as the core saves a prompt the person didn't touch.
    expect(resolvedNow(both("video", { kind: "accepted", "quality.height": "accepted" }))).toEqual(
      resolvedUnder("video"),
    );
    // A choice it doesn't ask acts as the preselection makes it act.
    expect(resolvedNow(kindOnly("video", { kind: "accepted" }))).toEqual(resolvedUnder("video"));
    const video = { ...resolvedUnder("audio").kind, value: "video", source: "set" };
    expect(resolvedNow(kindOnly("audio", { kind: "video" }))).toEqual({
      kind: video,
      "quality.height": quality,
      folder,
    });
    expect(resolvedNow(both("audio", { kind: "video", "quality.height": 720 }))).toEqual({
      kind: video,
      "quality.height": { ...quality, value: 720, source: "set" },
      folder,
    });
    // Saved as audio under a video preselection: Arroxy's quality no longer acts.
    expect(resolvedNow(both("video", { kind: "audio" }))).toEqual({
      kind: { ...resolvedUnder("video").kind, value: "audio", source: "set" },
      folder,
    });
  });

  it("are the task's own with no question open", () => {
    const own = { state: { _tag: "queued" }, resolved: resolvedUnder("audio") } as unknown as Task;
    expect(resolvedNow(own)).toEqual(resolvedUnder("audio"));
  });
});
