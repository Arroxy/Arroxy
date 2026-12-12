// The steps of a paste's questions: where the pane goes once one is answered.
import { describe, expect, it } from "vitest";
import type { Task } from "../src/store";
import { type Answered, nextAsking, noteAnswered } from "../src/view/steps.ts";

// Hand-written records shaped as the core's (contract, Task): a queued task
// with a question opened at the stamp, or one without a question.
const asking = (id: string, opened?: string): Task =>
  ({
    ref: { id },
    state: { _tag: "queued", ...(opened === undefined ? {} : { question: { opened } }) },
  }) as unknown as Task;

describe("the step after an answer", () => {
  it("is the next still asking, after the answered one and then from the start", () => {
    const tasks = new Map([
      ["a", asking("a", "t1")],
      ["b", asking("b")],
      ["c", asking("c", "t1")],
    ]);
    const live = ["a", "b", "c"];
    expect(nextAsking(live, 1, (id) => tasks.get(id), new Map())).toBe("c");
    expect(nextAsking(live, 2, (id) => tasks.get(id), new Map())).toBe("a");
  });

  // The window the last Download of a paste can meet: the core has not yet
  // sent the record that closes the question answered just before, so it
  // still shows it, and the pane would jump back to a download that has
  // nothing left to ask.
  it("is none when the only question left is one already answered, whose record has not changed yet", () => {
    const tasks = new Map([
      ["q001", asking("q001", "t1")],
      ["q002", asking("q002", "t2")],
    ]);
    const answered: Answered = new Map();
    noteAnswered(answered, tasks.get("q001")!);
    expect(nextAsking(["q002", "q001"], 0, (id) => tasks.get(id), answered)).toBeUndefined();
  });

  it("is a task whose question was answered once it asks a new one", () => {
    const answered: Answered = new Map();
    noteAnswered(answered, asking("a", "t1"));
    const tasks = new Map([
      ["a", asking("a", "t3")],
      ["b", asking("b", "t2")],
    ]);
    expect(nextAsking(["b", "a"], 0, (id) => tasks.get(id), answered)).toBe("a");
  });
});
