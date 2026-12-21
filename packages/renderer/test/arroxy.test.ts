// The Arroxy view's own places and its list of followed channels: what Back
// and Forward do over them, and which channel comes first.
import { describe, expect, it } from "vitest";
import {
  back,
  byNewestUpload,
  canBack,
  canForward,
  forward,
  noHistory,
  park,
  placeOf,
  visit,
} from "../src/view/arroxy.ts";

const at = (address: string) => ({ address });

describe("the Arroxy view's places", () => {
  it("move back and forward over the places visited, and a new place drops those forward of it", () => {
    let h = [at("a"), at("b"), at("c")].reduce(visit, noHistory);
    expect(placeOf(h)).toEqual(at("c"));
    h = back(back(h));
    expect(placeOf(h)).toEqual(at("a"));
    expect([canBack(h), canForward(h)]).toEqual([false, true]);
    h = forward(h);
    h = visit(h, at("d"));
    expect(h.stack).toEqual([at("a"), at("b"), at("d")]);
    expect([canBack(h), canForward(h)]).toEqual([true, false]);
  });

  it("keep their stack while parked, which offers no Back or Forward, and show it again when visited", () => {
    const h = park(visit(visit(noHistory, at("a")), at("b")));
    expect([h.active, canBack(h), canForward(h)]).toEqual([false, false, false]);
    expect(back(h)).toBe(h);
    const again = visit(h, at("b"));
    expect([again.active, canBack(again)]).toEqual([true, true]);
  });
});

describe("the followed channels in the rail", () => {
  it("come with the newest upload first and those with none last, in the order given", () => {
    const channel = (name: string, newestUpload?: string) => ({ name, newestUpload });
    const given = [
      channel("none 1"),
      channel("old", "2026-01-01T00:00:00Z"),
      channel("none 2"),
      channel("new", "2026-11-01T00:00:00Z"),
      channel("middle", "2026-06-01T00:00:00Z"),
    ];
    expect(byNewestUpload(given).map((c) => c.name)).toEqual([
      "new",
      "middle",
      "old",
      "none 1",
      "none 2",
    ]);
    // The list given is left as it was.
    expect(given[0]!.name).toBe("none 1");
  });
});
