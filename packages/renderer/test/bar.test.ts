// The selection bar's buttons stay where they are as the core's answers
// change: an action that goes leaves its place to the next to arrive.
import { describe, expect, it } from "vitest";
import { placeActions, shownActions, type Placing } from "../src/view/bar.ts";

const offer = (...a: ReadonlyArray<readonly [string, number]>) =>
  a.map(([code, count]) => ({ code, reach: { count } }));
const start: Placing = { selection: "", codes: [] };

describe("the selection bar's places", () => {
  it("places the first answer's actions by how many rows each reaches", () => {
    const p = placeActions(start, "a b c", offer(["start_now", 1], ["pause", 3], ["cancel", 2]));
    expect(p.codes).toEqual(["pause", "cancel", "start_now"]);
  });

  it("gives Pause's place to Resume once the rows are paused, not the end of the bar", () => {
    let p = placeActions(start, "a b c", offer(["pause", 3], ["start_now", 2], ["cancel", 1]));
    expect(p.codes).toEqual(["pause", "start_now", "cancel"]);
    // Resume takes fewer rows than Start now, and still takes Pause's place.
    p = placeActions(p, "a b c", offer(["resume", 1], ["start_now", 2], ["cancel", 1]));
    expect(p.codes).toEqual(["resume", "start_now", "cancel"]);
  });

  it("keeps each button where it is when the counts change", () => {
    const p = placeActions(start, "a b c", offer(["pause", 1], ["start_now", 3]));
    expect(placeActions(p, "a b c", offer(["pause", 3], ["start_now", 1]))).toBe(p);
  });

  it("skips an action no longer offered when picking the buttons it shows", () => {
    let p = placeActions(start, "a b", offer(["pause", 2], ["start_now", 2], ["cancel", 2]));
    p = placeActions(p, "a b", offer(["start_now", 2], ["cancel", 2]));
    expect([...shownActions(p, offer(["start_now", 2], ["cancel", 2]), 2)]).toEqual([
      "start_now",
      "cancel",
    ]);
  });

  it("starts a new selection's places afresh", () => {
    const p = placeActions(start, "a", offer(["pause", 1], ["cancel", 1]));
    expect(placeActions(p, "b", offer(["cancel", 1], ["pause", 1])).codes).toEqual([
      "cancel",
      "pause",
    ]);
  });
});
