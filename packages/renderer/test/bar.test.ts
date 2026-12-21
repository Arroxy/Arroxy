// The selection bar's buttons stay where they are as the core's answers
// change: an action that goes leaves its place to the next to arrive.
import { describe, expect, it } from "vitest";
import { placeActions, shownActions, type Placing } from "../src/view/bar.ts";

const offer = (...a: ReadonlyArray<readonly [string, number]>) =>
  a.map(([code, count]) => ({ code, reach: { count } }));
const start: Placing = { selection: "", codes: [] };

describe("the selection bar's places", () => {
  it("skips an action no longer offered when picking the buttons it shows", () => {
    let p = placeActions(start, "a b", offer(["pause", 2], ["start_now", 2], ["cancel", 2]));
    p = placeActions(p, "a b", offer(["start_now", 2], ["cancel", 2]));
    expect([...shownActions(p, offer(["start_now", 2], ["cancel", 2]), 2)]).toEqual([
      "start_now",
      "cancel",
    ]);
  });
});
