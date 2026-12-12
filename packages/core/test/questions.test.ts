// A task's question, worked out from its facts and its plan
// (ARCHITECTURE.md, Questions).
// The plans come from the planner itself, over offers written here.  Which
// steps a question holds is Tasks' (its order of steps), tested there; here
// `heldBy` stands in for it, holding the fetch.

import { describe, expect, it } from "@effect/vitest";
import type { Offer } from "@arroxy/engine/values";
import { type Homes, type Layers, type Reader, resolve } from "../src/planner.ts";
import { type QuestionFacts, questionOf } from "../src/questions.ts";

const homes: Homes = {
  downloads: "/home/u/Downloads",
  music: "/home/u/Music",
  videos: "/home/u/Videos",
  pictures: "/home/u/Pictures",
  documents: "/home/u/Documents",
  desktop: "/home/u/Desktop",
};
const video: Offer = {
  link: "https://fixture.test/one",
  catalog: { title: "One" },
  parts: [
    { id: "picture", kind: "picture" },
    { id: "sound", kind: "sound" },
    { id: "subtitle:en", kind: "subtitle", language: "en" },
  ],
  formats: [
    { id: "v", carries: ["picture"], height: 1080, videoCodec: "h264" },
    { id: "a", carries: ["sound"], audioCodec: "aac" },
    { id: "s", carries: ["subtitle:en"], container: "vtt" },
  ],
  outputs: ["media", "subtitles"],
};
const planOf = (add: { readonly [k: string]: unknown }, offer?: Offer) =>
  resolve({ types: {}, add } satisfies Layers, offer, { homes, home: homes.downloads });
const facts = (more: Partial<QuestionFacts> = {}): QuestionFacts => ({
  task: "t1",
  revision: 4,
  lands: "add",
  started: () => false,
  heldBy: () => ["fetch"],
  saves: false,
  ...more,
});
const ask = (
  add: { readonly [k: string]: unknown },
  offer?: Offer,
  f: Partial<QuestionFacts> = {},
) => questionOf(facts(f), planOf(add, offer), offer !== undefined);

describe("when a question exists", () => {
  it("is pending before the probe when the choices make it certain", () => {
    for (const add of [
      { "*": "ask" },
      { kind: "ask" },
      { folder: "ask" },
      { "names.item": "ask" },
    ]) {
      const q = ask(add);
      expect(q, JSON.stringify(add)).toMatchObject({ pending: true, prompts: [] });
      expect(q?.answer).toBeUndefined();
      expect(q?.accept).toBeUndefined();
    }
  });

  it("waits for the probe to ask a choice the item may not have", () => {
    expect(ask({ "quality.height": "ask" })).toBeUndefined();
    expect(ask({ "quality.height": "ask" }, video)?.prompts.map((p) => p.key)).toEqual([
      "quality.height",
    ]);
  });

  it("never holds a step that started, nor asks what it read", () => {
    const started = (r: Reader) => r === "subtitles";
    expect(
      ask({ "extras.subtitles": true, "subtitles.languages": "ask" }, video, { started }),
    ).toBeUndefined();
  });

  it("opens an Interactive question once the probe ends, even with nothing left to ask", () => {
    const fresh = ask({ "*": "ask" }, video);
    expect(fresh?.pending).toBe(false);
    const keys = fresh?.prompts.map((p) => p.key) ?? [];
    expect(keys).toContain("kind");
    const settled = Object.fromEntries(keys.map((k) => [k, "accepted"]));
    expect(ask({ "*": "ask", ...settled }, video)).toMatchObject({ prompts: [] });
    // Answered, as `"*": "accepted"` says, it never opens again.
    expect(ask({ "*": "accepted", ...settled }, video)).toBeUndefined();
  });
});

describe("the answer", () => {
  it("is composed from what was saved, of the prompts still asked, and its Save sends the answer's choices and pick under savedAnswer, with the same slots and no yes to a size", () => {
    const saved = { choices: { "quality.height": 720, folder: "~/Old" }, pick: {} };
    const q = ask({ "quality.height": "ask", "container.video": "ask" }, video, {
      saves: true,
      saved,
    });
    const patch = { pick: {}, choices: { "quality.height": 720, "container.video": "accepted" } };
    expect(q?.saved).toEqual({ choices: { "quality.height": 720 } });
    expect(q?.answer?.["call"]).toMatchObject({ batch: [{ patch }] });
    expect(q?.accept?.["call"]).toMatchObject({ batch: [{ patch }] });
    expect(q?.save).toMatchObject({
      code: "save_answer",
      call: { batch: [{ patch: { savedAnswer: patch } }] },
      slots: [
        { at: ["batch", 0, "patch", "savedAnswer", "choices", "quality.height"], need: "answer" },
        { at: ["batch", 0, "patch", "savedAnswer", "choices", "container.video"], need: "answer" },
      ],
    });
    // Only a quiet look-up's answer can be saved.
    expect(ask({ "quality.height": "ask" }, video)?.save).toBeUndefined();
  });

  it("is an edit of the task with a slot per prompt, each holding accepted, at its revision", () => {
    const q = ask({ "quality.height": "ask", "container.video": "ask" }, video);
    expect(q?.answer).toEqual({
      code: "answer",
      message: "Answer",
      call: {
        _tag: "edit",
        batch: [
          {
            ref: { _tag: "task", id: "t1" },
            revision: "4",
            patch: {
              pick: {},
              choices: { "quality.height": "accepted", "container.video": "accepted" },
            },
          },
        ],
      },
      slots: [
        {
          at: ["batch", 0, "patch", "choices", "quality.height"],
          need: "answer",
          prompt: 0,
        },
        {
          at: ["batch", 0, "patch", "choices", "container.video"],
          need: "answer",
          prompt: 1,
        },
      ],
    });
    expect(q?.accept).toEqual({ code: "accept", message: "Accept", call: q?.answer?.["call"] });
  });

  // Bug: only a list's question offered Add without starting, so a single
  // video's pane ended in a Download with no way to add it paused.
  it("offers Add without starting: the same answer with want paused beside it", () => {
    const q = ask({ "quality.height": "ask" }, video);
    const answer = (q!.answer!["call"] as any).batch[0].patch;
    expect(q?.paused).toEqual({
      code: "answer_paused",
      message: "Add without starting",
      call: {
        _tag: "edit",
        batch: [
          { ref: { _tag: "task", id: "t1" }, revision: "4", patch: { ...answer, want: "paused" } },
        ],
      },
      slots: q?.answer?.["slots"],
    });
  });

  it('ends Interactive: its answer and a declining Discard write "*": "accepted"', () => {
    const q = ask({ "*": "ask" }, video);
    expect((q!.answer!["call"] as any).batch[0].patch.choices["*"]).toBe("accepted");
    expect(q!.declined["*"]).toBe("accepted");
  });
});

describe("leaving a prompt as preselected", () => {
  it("writes accepted, but writes back a value the answer's own layer gives", () => {
    const q = ask({ "*": "ask", folder: "/out" }, video);
    const choices = (q!.answer!["call"] as any).batch[0].patch.choices;
    expect(choices["folder"]).toBe("/out");
    expect(choices["kind"]).toBe("accepted");
    // On a task whose add has others, its answers land in its own layer.
    const other = ask({ "*": "ask", folder: "/out" }, video, { lands: "task" });
    expect((other!.answer!["call"] as any).batch[0].patch.choices["folder"]).toBe("accepted");
  });
});

describe("Discard", () => {
  // Bug: Discard was composed when the question was read, so two cards of
  // one add, each Discarded from a read made first, left an add with no task.
  it("is the discard intent on the task, at its revision", () => {
    const q = ask({ "quality.height": "ask" }, video);
    expect(q!.discard["call"]).toEqual({
      _tag: "edit",
      batch: [{ ref: { _tag: "task", id: "t1" }, revision: "4", patch: { discard: true } }],
    });
  });

  it("declines by keeping the rest as preselected and turning the asked extras off", () => {
    const q = ask({ "quality.height": "ask", "extras.thumbnail": "ask" }, video);
    expect(q!.declined).toEqual({ "quality.height": "accepted", "extras.thumbnail": false });
    // Bug: Discard turned off only a prompt that was an extra's own switch,
    // so a question about the subtitles' languages left the subtitles on.
    const languages = ask({ "extras.subtitles": true, "subtitles.languages": "ask" }, video);
    expect(languages!.declined).toEqual({
      "subtitles.languages": "accepted",
      "extras.subtitles": false,
    });
  });
});
