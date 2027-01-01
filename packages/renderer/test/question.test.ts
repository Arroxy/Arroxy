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
  it("where nothing reviews the rest as rows, with no lead, the first choice shows open", () => {
    const prompts = [choice("quality.height", 1080), choice("extras.nfo")];
    expect(layoutOf(prompts, [], true)).toEqual({ open: [0], review: [1] });
    expect(layoutOf([choice("folder"), choice("quality.formats")], [], true)).toEqual({
      open: [1],
      review: [0],
    });
  });
});

describe("Changed from ‹profile›", () => {
  const prompts = [choice("subtitles.languages", ["en"]), choice("itemOrList", "item"), entries];

  it("counts each choice whose pick differs from the preselection, never which entries", () => {
    expect(
      changedOf(prompts, [{ value: ["en", "de"] }, { value: "list" }, { value: ["e1"] }]),
    ).toEqual([0, 1]);
  });
});

describe("Subtitles in a question that suggests none", () => {
  const languages = {
    ...choice("subtitles.languages", "auto"),
    actsWhile: ["extras.subtitles", "embed.subtitles"].map((c) => [{ choice: c, values: [true] }]),
  } as unknown as Prompt;
  const prompts = [choice("extras.subtitles"), choice("embed.subtitles"), languages];

  it("Off is sent once a switch has turned them on, and is no change while they are off", () => {
    const none = { value: [] };
    expect(changedOf(prompts, [undefined, undefined, none])).toEqual([]);
    expect(changedOf(prompts, [{ value: true }, undefined, none])).toEqual([0, 2]);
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
});
