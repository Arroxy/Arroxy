import { describe, expect, it } from "@effect/vitest";
import { type Facts, pausedBy, type Want, verbsFor } from "../src/verbs.ts";

// Wants as stored, with their stamps; nothing written reads as go.
const none: Want = { want: null, at: null };
const w = (want: string, at: number): Want => ({ want, at });

describe("the pause rule", () => {
  it("reads no want anywhere as go", () => {
    expect(pausedBy(none, none, none)).toBeUndefined();
  });

  it("pauses a task by its own pause, whatever its add and the queue want", () => {
    expect(pausedBy(w("paused", 10), w("go", 20), w("go", 30))).toBe("task");
  });

  // The add's pause and the queue's work alike: only a newer now passes either.
  for (const [who, pause] of [
    ["add", (p: Want) => [p, none] as const],
    ["queue", (p: Want) => [none, p] as const],
  ] as const) {
    describe(`its ${who}'s pause`, () => {
      const by = (task: Want, p: Want) => pausedBy(task, ...pause(p));

      it("holds a task with no want, as a paused night holds links added later", () => {
        expect(by(none, w("paused", 20))).toBe(who);
      });

      it("holds a task whose go is newer, so Resume or Retry on it doesn't pass it", () => {
        expect(by(w("go", 30), w("paused", 20))).toBe(who);
      });

      it("is passed by a now newer than it, and only that", () => {
        expect(by(w("now", 30), w("paused", 20))).toBeUndefined();
        expect(by(w("now", 10), w("paused", 20))).toBe(who);
      });
    });
  }

  it("names the add before the queue when both pause a task", () => {
    expect(pausedBy(none, w("paused", 10), w("paused", 20))).toBe("add");
  });
});

// Each state a verb can meet, and the verbs that apply there.  The table is
// the one copy of the rule: a task's own actions and a set's reach both read it.
const f = (x: Partial<Facts>): Facts => ({
  state: "queued",
  want: "go",
  pausedBy: undefined,
  failure: undefined,
  ...x,
});
const codes = (x: Partial<Facts>) => verbsFor(f(x)).map((v) => v.code);

describe("the verb table", () => {
  it.each([
    [{}, ["pause", "start_now", "cancel"]],
    [{ state: "active" }, ["pause", "start_now", "cancel"]],
    [{ want: "now" }, ["pause", "back_in_line", "cancel"]],
    [{ want: "paused", pausedBy: "task" }, ["resume", "start_now", "cancel"]],
    [{ pausedBy: "add" }, ["pause", "start_now", "cancel"]],
    [{ pausedBy: "queue" }, ["pause", "start_now", "cancel"]],
    // A now the queue's later pause outweighs: Start now again passes it.
    [{ want: "now", pausedBy: "queue" }, ["pause", "start_now", "back_in_line", "cancel"]],
    // Try now: an unended task whose waiting step's hold it passes.
    [{ tryable: true }, ["pause", "start_now", "try_now", "cancel"]],
    [{ state: "failed", failure: "engine_error", tryable: true }, ["retry", "remove"]],
    // Download again: what a done task made, made again.
    [{ state: "done" }, ["download_again", "remove"]],
    // A list's task makes no output of its own to make again.
    [{ state: "done", list: true }, ["remove"]],
    [{ state: "failed", failure: "engine_error" }, ["retry", "remove"]],
    [{ state: "failed", failure: "gone" }, ["check_again", "remove"]],
    [{ state: "cancelled", want: "cancelled" }, ["retry", "remove"]],
    // Cancelled while its files move: nothing changes how it ends.
    [{ state: "active", want: "cancelled", tryable: true, older: true }, []],
    // Use current versions: an unended task an older version would change.
    [{ older: true }, ["pause", "start_now", "cancel", "current_versions"]],
    [{ state: "done", older: true }, ["download_again", "remove"]],
    // A link of a paste still looked up: never cancelled, ticked or not.
    [{ quiet: true }, ["pause", "start_now", "untick", "remove"]],
    [{ quiet: true, unticked: true }, ["pause", "start_now", "tick", "remove"]],
  ] as const)("%o: %o", (facts, expected) => {
    expect(codes(facts as Partial<Facts>)).toEqual(expected);
  });

  it("never offers a verb that writes go on an ended task, so none restarts it", () => {
    for (const state of ["done", "failed", "cancelled"] as const)
      for (const want of ["go", "now", "paused", "cancelled"] as const)
        for (const v of verbsFor(f({ state, want })))
          expect(v.write._tag === "want" && v.write.want !== "cancelled").toBe(false);
  });

  it("marks only the verbs that delete", () => {
    const deleting = verbsFor(f({}))
      .filter((v) => v.deletes)
      .map((v) => v.code);
    expect(deleting).toEqual(["cancel"]);
    expect(verbsFor(f({ state: "done" })).map((v) => v.deletes)).toEqual([false, true]);
  });
});
