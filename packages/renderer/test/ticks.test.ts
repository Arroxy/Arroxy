// The playlist chooser's ticks (ARCHITECTURE.md, Lists): what each
// way of ticking sends as the list's answer, and how many it downloads.
import { describe, expect, it } from "vitest";
import {
  answerOf,
  countOf,
  isTicked,
  onlyFirst,
  profilesOf,
  reset,
  type Rest,
  rest,
  type TickRow,
  turn,
  untickedByYou,
  untouched,
} from "../src/view/ticks.ts";

// As the core lists them: its preselection keeps every row the filters
// don't leave out, a row you have too, as a duplicate it skips.
const row = (id: string, o: Partial<TickRow> = {}): TickRow => ({
  id,
  preselected: !o.out,
  had: false,
  out: false,
  ...o,
});
// A playlist of 300 with its first 4 listed: b is had, d its filters leave out.
const page = [row("a"), row("b", { had: true }), row("c"), row("d", { out: true })];
const theRest: Rest = { count: 296, preselected: true };
const ticked = (t: Parameters<typeof isTicked>[0], rows: ReadonlyArray<TickRow>, r?: Rest) =>
  rows.filter((x) => isTicked(t, x, r)).map((x) => x.id);

describe("a list's ticks", () => {
  it("untouched, the answer is the core's preselection, however many rows are listed meanwhile", () => {
    expect(ticked(untouched, page, theRest)).toEqual(["a", "c"]);
    expect(answerOf(untouched, page, theRest)).toBeUndefined();
    expect(answerOf(untouched, [...page, row("e")], theRest)).toBeUndefined();
    expect(countOf(untouched, page, theRest)).toMatchObject({ listed: 2, rest: true, total: 298 });
  });

  it("with the rest ticked, unticking a row sends everything but it, and a row listed later downloads and shows ticked", () => {
    const t = turn(untouched, page, ["a"], false);
    expect(answerOf(t, page, theRest)).toEqual({ keep: { allBut: ["a", "b"] }, again: [] });
    const later = [...page, row("e")];
    expect(ticked(t, later, theRest)).toEqual(["c", "e"]);
    expect(answerOf(t, later, theRest)).toEqual({ keep: { allBut: ["a", "b"] }, again: [] });
  });

  it("with the rest unticked, only the ticked rows are sent, a row listed later comes in unticked, and nothing ticked is none", () => {
    const t = turn(untouched, page, [rest], false);
    expect(answerOf(t, page, theRest)).toEqual({ keep: ["a", "c"], again: [] });
    expect(ticked(t, [...page, row("e")], theRest)).toEqual(["a", "c"]);
    expect(countOf(t, page, theRest)).toMatchObject({ rest: false, total: 2 });
    expect(answerOf(reset(false, page), page, theRest)).toEqual({ keep: "none", again: [] });
  });

  it("a row you have starts unticked, and touching another row doesn't download it again", () => {
    expect(isTicked(untouched, page[1]!, theRest)).toBe(false);
    expect(answerOf(turn(untouched, page, ["c"], false), page, theRest)).toEqual({
      keep: { allBut: ["b", "c"] },
      again: [],
    });
    expect(isTicked(reset(true, page), page[1]!, theRest)).toBe(false);
  });

  it("a ticked row you have downloads again and is named so; one listed later stays unticked", () => {
    const t = turn(untouched, page, ["b"], true);
    expect(answerOf(t, page, theRest)).toEqual({ keep: { allBut: [] }, again: ["b"] });
    expect(countOf(t, page, theRest)).toMatchObject({ listed: 3, again: 1 });
    const later = [...page, row("f", { had: true })];
    expect(ticked(t, later, theRest)).toEqual(["a", "b", "c"]);
  });

  it("a row the filters leave out is never ticked nor named, whatever turns it", () => {
    const t = turn(reset(true, page), page, ["d"], true);
    expect(ticked(t, page, theRest)).toEqual(["a", "c"]);
    expect(answerOf(turn(t, page, [rest], false), page, theRest)).toEqual({
      keep: ["a", "c"],
      again: [],
    });
  });

  it("Tick all ticks every row but the ones you have and the rest, past where the core's preselection stopped", () => {
    const capped: Rest = { count: 296, preselected: false };
    const rows = [...page, row("e", { preselected: false })];
    expect(ticked(untouched, rows, capped)).toEqual(["a", "c"]);
    expect(answerOf(reset(true, rows), rows, capped)).toEqual({
      keep: { allBut: ["b"] },
      again: [],
    });
  });

  it("a list listed to its end sends only the ticked rows, with nothing left to stand for", () => {
    const t = turn(untouched, page, ["c"], false);
    expect(answerOf(t, page, undefined)).toEqual({ keep: ["a"], again: [] });
    expect(countOf(t, page, undefined)).toMatchObject({ rest: false, total: 1 });
  });

  it("where the core's preselection stops within what is listed, as a profile's how many does, the rest starts unticked and counts nothing", () => {
    const capped: Rest = { count: 296, preselected: false };
    expect(countOf(untouched, page, capped)).toMatchObject({ rest: false, total: 2 });
    expect(answerOf(turn(untouched, page, ["c"], false), page, capped)).toEqual({
      keep: ["a"],
      again: [],
    });
  });

  it("Only the first 3 you don't have ticks the first three the filters keep that you don't have, and sends only them, the rest left out", () => {
    const rows = [...page, row("e"), row("f")];
    const t = onlyFirst(rows, 3);
    expect(ticked(t, rows, theRest)).toEqual(["a", "c", "e"]);
    expect(answerOf(t, rows, theRest)).toEqual({ keep: ["a", "c", "e"], again: [] });
    expect(countOf(t, rows, theRest)).toMatchObject({ rest: false, total: 3 });
  });

  it("the rest's size unknown, the count is unknown while the rest is ticked", () => {
    const unknown: Rest = { count: undefined, preselected: true };
    expect(countOf(untouched, page, unknown).total).toBeUndefined();
    expect(countOf(turn(untouched, page, [rest], false), page, unknown).total).toBe(2);
  });

  it("a row is unticked by you only where you turned it off, cleared the list or took only the first few: not one you have, one the filters leave out, or one the core's own preselection left unticked", () => {
    const capped: Rest = { count: 296, preselected: false };
    const rows = [...page, row("e", { preselected: false })];
    const by = (t: Parameters<typeof isTicked>[0], r: Rest = capped) =>
      rows.filter((x) => untickedByYou(t, x, r)).map((x) => x.id);
    expect(by(untouched)).toEqual([]);
    expect(by(turn(untouched, rows, ["a"], false))).toEqual(["a"]);
    expect(by(turn(untouched, rows, ["a"], true))).toEqual([]);
    expect(by(reset(false, rows))).toEqual(["a", "c", "e"]);
    expect(by(onlyFirst(rows, 1))).toEqual(["c", "e"]);
    expect(by(reset(true, rows))).toEqual([]);
    // A row listed after the rest was unticked comes in unticked by that choice.
    const noRest = turn(untouched, page, [rest], false);
    expect(by(noRest, theRest)).toEqual(["e"]);
  });

  it("every row given a profile other than the download's goes with it, grouped by profile; the download's own sends nothing", () => {
    const given = new Map([
      ["a", "builtin.480p"],
      ["c", "builtin.480p"],
      ["e", "mine"],
    ]);
    const rows = [...page, row("e")];
    expect(profilesOf(rows, given, "mine")).toEqual([
      { entries: ["a", "c"], profile: "builtin.480p" },
    ]);
    expect(profilesOf(rows, given, "builtin.1080p")).toEqual([
      { entries: ["a", "c"], profile: "builtin.480p" },
      { entries: ["e"], profile: "mine" },
    ]);
  });
});
