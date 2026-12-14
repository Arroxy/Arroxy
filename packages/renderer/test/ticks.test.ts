// The playlist chooser's ticks (ARCHITECTURE.md, Lists): what each
// way of ticking sends as the list's answer, and how many it downloads.
import { describe, expect, it } from "vitest";
import {
  answerOf,
  countOf,
  fromAnswer,
  invert,
  isTicked,
  onlyFirst,
  profilesOf,
  reset,
  type Rest,
  rest,
  type TickRow,
  tickedHidden,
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
  pasted: false,
  out: false,
  ...o,
});
// A playlist of 300 with its first 4 listed: b is had, d its filters leave out.
const page = [row("a"), row("b", { had: true }), row("c"), row("d", { out: true })];
const theRest: Rest = { count: 296, preselected: true };
const ticked = (t: Parameters<typeof isTicked>[0], rows: ReadonlyArray<TickRow>, r?: Rest) =>
  rows.filter((x) => isTicked(t, x, r)).map((x) => x.id);

describe("a list's ticks", () => {
  it("with the rest ticked, unticking a row sends everything but it, and a row listed later downloads and shows ticked", () => {
    const t = turn(untouched, page, ["a"], false, theRest);
    expect(answerOf(t, page, theRest)).toEqual({ keep: { allBut: ["a", "b"] }, again: [] });
    const later = [...page, row("e")];
    expect(ticked(t, later, theRest)).toEqual(["c", "e"]);
    expect(answerOf(t, later, theRest)).toEqual({ keep: { allBut: ["a", "b"] }, again: [] });
  });

  it("with the rest unticked, only the ticked rows are sent, a row listed later comes in unticked, and nothing ticked is none", () => {
    const t = turn(untouched, page, [rest], false, theRest);
    expect(answerOf(t, page, theRest)).toEqual({ keep: ["a", "c"], again: [] });
    const later = [...page, row("e")];
    expect(ticked(t, later, theRest)).toEqual(["a", "c"]);
    // Touching another row leaves it as it came in.
    const touched = turn(t, later, ["a"], false, theRest);
    expect(ticked(touched, later, theRest)).toEqual(["c"]);
    expect(answerOf(touched, later, theRest)).toEqual({ keep: ["c"], again: [] });
    expect(countOf(t, page, theRest)).toMatchObject({ rest: false, total: 2 });
    expect(answerOf(reset(false, page), page, theRest)).toEqual({ keep: "none", again: [] });
  });

  it("once touched, the rows nobody turned and the rest read the core's preselection as it stands, so the rest shows what the answer keeps and the answer never keeps more than shown, and nothing listed later reads as unticked by you", () => {
    // A how many of 15 with 4 listed: a, b and c take 3 places, leaving 12 for the rest.
    const capped: Rest = { count: 296, preselected: true, upTo: 12 };
    const t = turn(untouched, page, ["a"], false, capped);
    expect(answerOf(t, page, capped)).toEqual({ keep: { preselected: { but: ["a"] } }, again: [] });
    expect(countOf(t, page, capped)).toMatchObject({ rest: true, total: 13 });
    // Listing more reaches the 15th: the core no longer preselects the rest, nor f.
    const reached: Rest = { count: 280, preselected: false };
    const later = [...page, row("e"), row("f", { preselected: false })];
    expect(ticked(t, later, reached)).toEqual(["c", "e"]);
    expect(countOf(t, later, reached)).toMatchObject({ rest: false, total: 2 });
    expect(answerOf(t, later, reached)).toEqual({ keep: ["c", "e"], again: [] });
    expect(untickedByYou(t, later[5]!, reached)).toBe(false);
    // Touched while the core leaves the rest, it shows ticked once the core takes it again.
    const left = turn(untouched, page, ["a"], false, { count: 296, preselected: false });
    const takenAgain: Rest = { count: 280, preselected: true, upTo: 5 };
    const more = [...page, row("e")];
    expect(ticked(left, more, takenAgain)).toEqual(["c", "e"]);
    expect(countOf(left, more, takenAgain)).toMatchObject({ rest: true, total: 7 });
    expect(answerOf(left, more, takenAgain)).toEqual({
      keep: { preselected: { but: ["a"] } },
      again: [],
    });
    expect(untickedByYou(left, more[4]!, takenAgain)).toBe(false);
  });

  it("a saved answer reopened ticks what it keeps, whatever the core's preselection now says, and the next touch keeps the rest of it", () => {
    // The core no longer preselects the rest, nor e, as when a profile's how many is reached.
    const reached: Rest = { count: 280, preselected: false };
    const rows = [...page, row("e", { preselected: false })];
    // All but a and b: every other entry, e and the rest included, and nothing to download again.
    const allBut = fromAnswer({ allBut: ["a", "b"] }, [])!;
    expect(ticked(allBut, rows, reached)).toEqual(["c", "e"]);
    expect(countOf(allBut, rows, reached)).toMatchObject({ rest: true, total: 282 });
    expect(untickedByYou(allBut, rows[0]!, reached)).toBe(true);
    // Untouched, it sends what was saved, not the core's preselection.
    expect(answerOf(allBut, rows, reached)).toEqual({ keep: { allBut: ["a", "b"] }, again: [] });
    const touched = turn(allBut, rows, ["c"], false, reached);
    expect(answerOf(touched, rows, reached)).toEqual({
      keep: { allBut: ["a", "b", "c"] },
      again: [],
    });
    // B, which you have, ticked to download again.
    const again = fromAnswer({ allBut: ["a"] }, ["b"])!;
    expect(ticked(again, rows, reached)).toEqual(["b", "c", "e"]);
    expect(answerOf(turn(again, rows, ["e"], false, reached), rows, reached)).toEqual({
      keep: { allBut: ["a", "e"] },
      again: ["b"],
    });
    // Only a and c: nothing else, the rest left out.
    const only = fromAnswer(["a", "c"], [])!;
    expect(answerOf(only, rows, theRest)).toEqual({ keep: ["a", "c"], again: [] });
    expect(ticked(only, rows, theRest)).toEqual(["a", "c"]);
    expect(countOf(only, rows, theRest)).toMatchObject({ rest: false, total: 2 });
    expect(ticked(fromAnswer("none", [])!, rows, theRest)).toEqual([]);
    expect(fromAnswer({ allBut: [3] }, [])).toBeUndefined();
  });

  it("a saved answer that keeps a video you have downloads it again only when its again names it", () => {
    // Saved as a, b and c with nothing again, as before b was downloaded, or as the CLI may write it.
    const saved = fromAnswer(["a", "b", "c"], [])!;
    expect(ticked(saved, page, theRest)).toEqual(["a", "c"]);
    expect(countOf(saved, page, theRest)).toMatchObject({ listed: 2, again: 0, total: 2 });
    expect(answerOf(saved, page, theRest)).toEqual({ keep: ["a", "c"], again: [] });
    expect(answerOf(turn(saved, page, ["c"], false, theRest), page, theRest)).toEqual({
      keep: ["a"],
      again: [],
    });
    // Named again, it is ticked and sent so.
    const again = fromAnswer(["a", "b"], ["b"])!;
    expect(ticked(again, page, theRest)).toEqual(["a", "b"]);
    expect(countOf(again, page, theRest)).toMatchObject({ listed: 2, again: 1 });
    expect(answerOf(turn(again, page, ["c"], true, theRest), page, theRest)).toEqual({
      keep: ["a", "b", "c"],
      again: ["b"],
    });
    // The preselection edited, its also naming h, which you have and the core doesn't preselect.
    const capped: Rest = { count: 296, preselected: true, upTo: 12 };
    const withH = [...page, row("h", { had: true, preselected: false })];
    const also = fromAnswer({ preselected: { also: ["h"] } }, [])!;
    expect(ticked(also, withH, capped)).toEqual(["a", "c"]);
    expect(countOf(also, withH, capped)).toMatchObject({ again: 0 });
    expect(answerOf(also, withH, capped)).toEqual({ keep: { preselected: {} }, again: [] });
    const alsoAgain = fromAnswer({ preselected: { also: ["h"] } }, ["h"])!;
    expect(ticked(alsoAgain, withH, capped)).toEqual(["a", "c", "h"]);
    expect(answerOf(alsoAgain, withH, capped)).toEqual({
      keep: { preselected: { also: ["h"] } },
      again: ["h"],
    });
    // Left out and named again at once, which the core refuses; the chooser reads it as left out.
    const both = fromAnswer({ preselected: { but: ["b", "y"] } }, ["b", "y"])!;
    expect(ticked(both, page, capped)).toEqual(["a", "c"]);
    expect(answerOf(both, page, capped)).toEqual({
      keep: { preselected: { but: ["y"] } },
      again: [],
    });
  });

  it("a video another link of the paste downloads starts unticked, as one you have, and a saved answer that keeps it reopens with it ticked and keeps it, never to download again", () => {
    // P: the core leaves it out of its preselection, since another link downloads it.
    const capped: Rest = { count: 296, preselected: true, upTo: 12 };
    const rows = [...page, row("p", { preselected: false, pasted: true })];
    expect(ticked(reset(true, rows), rows, theRest)).toEqual(["a", "c"]);
    expect(answerOf(reset(true, rows), rows, theRest)).toEqual({
      keep: { allBut: ["b", "p"] },
      again: [],
    });
    expect(ticked(onlyFirst(rows, 5), rows, theRest)).toEqual(["a", "c"]);
    // Ticked by the person, the answer keeps it, the duplicates choice deciding.
    const byYou = turn(reset(false, rows), rows, ["p"], true, theRest);
    expect(answerOf(byYou, rows, theRest)).toEqual({ keep: ["p"], again: [] });
    expect(countOf(byYou, rows, theRest)).toMatchObject({ listed: 1, again: 0, total: 1 });
    // Saved as the CLI may write it, naming p but not in again.
    const only = fromAnswer(["a", "p"], [])!;
    expect(ticked(only, rows, theRest)).toEqual(["a", "p"]);
    expect(answerOf(turn(only, rows, ["c"], true, theRest), rows, theRest)).toEqual({
      keep: ["a", "c", "p"],
      again: [],
    });
    // An all-but that leaves it in keeps it too.
    const allBut = fromAnswer({ allBut: ["a"] }, [])!;
    expect(ticked(allBut, rows, theRest)).toEqual(["c", "p"]);
    expect(answerOf(turn(allBut, rows, ["c"], false, theRest), rows, theRest)).toEqual({
      keep: { allBut: ["a", "b", "c"] },
      again: [],
    });
    // One listed once the rest is unticked comes in unticked, as any other.
    const restOff = turn(allBut, rows, [rest], false, theRest);
    const later = [...rows, row("q", { preselected: false, pasted: true })];
    expect(ticked(restOff, later, theRest)).toEqual(["c", "p"]);
    const also = fromAnswer({ preselected: { also: ["p"] } }, [])!;
    expect(ticked(also, rows, capped)).toEqual(["a", "c", "p"]);
    expect(answerOf(turn(also, rows, ["c"], false, capped), rows, capped)).toEqual({
      keep: { preselected: { but: ["c"], also: ["p"] } },
      again: [],
    });
  });

  it("a video the answer keeps, saved or ticked, stays in the answer the chooser sends and in its count while the chooser no longer lists it", () => {
    // Saved with x and y listed, past the first page the chooser lists again now; y you have.
    const allBut = fromAnswer({ allBut: ["a", "x"] }, ["y"])!;
    expect(answerOf(allBut, page, theRest)).toEqual({
      keep: { allBut: ["a", "b", "x"] },
      again: ["y"],
    });
    expect(answerOf(turn(allBut, page, ["c"], false, theRest), page, theRest)).toEqual({
      keep: { allBut: ["a", "b", "c", "x"] },
      again: ["y"],
    });
    // The rest counts x and y, which it holds.
    expect(countOf(allBut, page, theRest)).toMatchObject({ again: 1, total: 297 });
    const only = fromAnswer(["a", "x", "y"], ["y"])!;
    expect(answerOf(turn(only, page, ["c"], true, theRest), page, theRest)).toEqual({
      keep: ["a", "c", "x", "y"],
      again: ["y"],
    });
    expect(countOf(only, page, theRest)).toMatchObject({ again: 1, unlisted: 2, total: 3 });
    expect(countOf(fromAnswer(["x"], [])!, page, theRest)).toMatchObject({
      listed: 0,
      unlisted: 1,
      total: 1,
    });
    // The preselection edited: x left out, z and y kept outside the how many.
    const capped: Rest = { count: 296, preselected: true, upTo: 12 };
    const edited = fromAnswer({ preselected: { but: ["x"], also: ["z", "y"] } }, ["y"])!;
    expect(answerOf(edited, page, capped)).toEqual({
      keep: { preselected: { but: ["x"], also: ["z", "y"] } },
      again: ["y"],
    });
    expect(answerOf(turn(edited, page, ["c"], false, capped), page, capped)).toEqual({
      keep: { preselected: { but: ["c", "x"], also: ["z", "y"] } },
      again: ["y"],
    });
    // a and c, the rest's 12, and z and y outside them.
    expect(countOf(edited, page, capped)).toMatchObject({ again: 1, unlisted: 2, total: 16 });
    // One unticked while listed stays out once it isn't.
    const withX = [...page, row("x")];
    const named = turn(fromAnswer(["a", "x"], [])!, withX, ["x"], false, theRest);
    expect(answerOf(named, page, theRest)).toEqual({ keep: ["a"], again: [] });
    const withZ = [...page, row("z", { preselected: false })];
    const alsoZ = turn(
      fromAnswer({ preselected: { also: ["z"] } }, [])!,
      withZ,
      ["z"],
      false,
      capped,
    );
    // As it reads while listed: the preselection leaves it out.
    expect(answerOf(alsoZ, withZ, capped)).toEqual({ keep: { preselected: {} }, again: [] });
    expect(answerOf(alsoZ, page, capped)).toEqual({ keep: { preselected: {} }, again: [] });
    // Y, which you have, ticked and unticked: as while listed, no but, which would free its place.
    const later0 = [...page, row("x"), row("y", { had: true })];
    const yBack = turn(turn(untouched, later0, ["y"], true, capped), later0, ["y"], false, capped);
    expect(answerOf(yBack, later0, capped)).toEqual({ keep: { preselected: {} }, again: [] });
    expect(answerOf(yBack, page, capped)).toEqual({ keep: { preselected: {} }, again: [] });
    // Z ticked by hand outside the preselection stays in also, the count unchanged.
    const zOn = turn(untouched, withZ, ["z"], true, capped);
    expect(answerOf(zOn, page, capped)).toEqual({
      keep: { preselected: { also: ["z"] } },
      again: [],
    });
    expect(countOf(zOn, withZ, capped)).toMatchObject({ total: 15 });
    expect(countOf(zOn, page, capped)).toMatchObject({ unlisted: 1, total: 15 });
    // Listed again, they read as saved.
    const later = [...page, row("x"), row("y", { had: true })];
    expect(ticked(allBut, later, theRest)).toEqual(["c", "y"]);
    expect(ticked(only, later, theRest)).toEqual(["a", "x", "y"]);
    // With the rest unticked, every ticked video stays named once the page is listed again from its top:
    // ticked by the core's preselection, the rest unticked,
    const restOff = turn(untouched, later, [rest], false, theRest);
    expect(answerOf(restOff, page, theRest)).toEqual({ keep: ["a", "c", "x"], again: [] });
    expect(countOf(restOff, page, theRest)).toMatchObject({ unlisted: 1, total: 3 });
    // after Tick all, the rest unticked,
    const allOff = turn(reset(true, later), later, [rest], false, theRest);
    expect(answerOf(allOff, page, theRest)).toEqual({ keep: ["a", "c", "x"], again: [] });
    expect(countOf(allOff, page, theRest)).toMatchObject({ unlisted: 1, total: 3 });
    // unticked and ticked again,
    const again = turn(turn(restOff, later, ["x"], false, theRest), later, ["x"], true, theRest);
    expect(answerOf(again, page, theRest)).toEqual({ keep: ["a", "c", "x"], again: [] });
    expect(countOf(again, page, theRest)).toMatchObject({ unlisted: 1, total: 3 });
    // or ticked from an unticked start, y, which you have, to download again.
    const noRest = turn(untouched, page, [rest], false, theRest);
    const ticks = turn(noRest, later, ["x", "y"], true, theRest);
    expect(answerOf(ticks, later, theRest)).toEqual({ keep: ["a", "c", "x", "y"], again: ["y"] });
    expect(answerOf(ticks, page, theRest)).toEqual({ keep: ["a", "c", "x", "y"], again: ["y"] });
    expect(countOf(ticks, page, theRest)).toMatchObject({ again: 1, unlisted: 2, total: 4 });
    // One the preselection keeps, unticked and ticked again, is named in also once not listed,
    // so a how many lowered meanwhile can't drop it; while the preselection holds it, that costs
    // no place, and the count leaves it in the rest.
    const back = turn(turn(untouched, later, ["x"], false, capped), later, ["x"], true, capped);
    expect(answerOf(back, later, capped)).toEqual({ keep: { preselected: {} }, again: [] });
    expect(answerOf(back, page, capped)).toEqual({
      keep: { preselected: { also: ["x"] } },
      again: [],
    });
    expect(countOf(back, page, capped)).toMatchObject({ unlisted: 0, total: 14 });
    const lower: Rest = { count: 296, preselected: true, upTo: 1 };
    expect(answerOf(back, page, lower)).toEqual({
      keep: { preselected: { also: ["x"] } },
      again: [],
    });
    // Pushed out of the preselection by the lower how many, the core keeps x outside its place,
    // and the count is one short: counting x alone would say one too many while the preselection
    // still holds it, the usual case, as above.
    expect(countOf(back, page, lower)).toMatchObject({ unlisted: 0, total: 3 });
  });

  it("under a profile's how many that outlasts what is listed, the count is what the core's preselection keeps, untouched or not: the ticked rows and as many of the rest as the how many leaves room for, an unticked row keeping its place, and one it left out ticked beside them; Find or Show hides that many", () => {
    // A how many of 15: a, b (had, a duplicate it skips) and c take 3 places, leaving 12.
    const capped: Rest = { count: 296, preselected: true, upTo: 12 };
    expect(countOf(untouched, page, capped)).toMatchObject({ listed: 2, rest: true, total: 14 });
    // Fewer not listed than places left: the rest's own count.
    expect(countOf(untouched, page, { ...capped, count: 5 }).total).toBe(7);
    // Unknown how many are not listed: unknown.
    expect(countOf(untouched, page, { ...capped, count: undefined }).total).toBeUndefined();
    expect(tickedHidden(untouched, page, [], capped, false)).toBe(14);
    const t = turn(untouched, page, ["a"], false, capped);
    expect(answerOf(t, page, capped)).toEqual({ keep: { preselected: { but: ["a"] } }, again: [] });
    expect(countOf(t, page, capped)).toMatchObject({ rest: true, total: 13 });
    // One the preselection leaves out, as another link of the paste downloads it, ticked: kept
    // beside the rest's 12, as it takes no place.
    const pasted = [...page, row("p", { preselected: false })];
    const also = turn(t, pasted, ["p"], true, capped);
    expect(answerOf(also, pasted, capped)).toEqual({
      keep: { preselected: { but: ["a"], also: ["p"] } },
      again: [],
    });
    expect(countOf(also, pasted, capped)).toMatchObject({ total: 14 });
    // Tick all drops the how many: everything but the ones you have.
    expect(answerOf(reset(true, page), page, capped)).toEqual({
      keep: { allBut: ["b"] },
      again: [],
    });
    expect(countOf(reset(true, page), page, capped)).toMatchObject({ total: 298 });
    // The rest unticked and ticked again by Invert follows the preselection again.
    const all = [...page.map((x) => x.id), rest];
    const twice = invert(invert(t, page, all, capped), page, all, capped);
    expect(answerOf(twice, page, capped)).toEqual(answerOf(t, page, capped));
  });

  it("a saved answer of the preselection edited reopens with its ticks: the core's preselection less its but, with its also", () => {
    const capped: Rest = { count: 296, preselected: true, upTo: 12 };
    const rows = [...page, row("p", { preselected: false })];
    const t = fromAnswer({ preselected: { but: ["a"], also: ["p"] } }, [])!;
    expect(ticked(t, rows, capped)).toEqual(["c", "p"]);
    expect(answerOf(t, rows, capped)).toEqual({
      keep: { preselected: { but: ["a"], also: ["p"] } },
      again: [],
    });
  });

  it("Invert turns every row it is given and the rest, so one listed later comes in as the rest now is; a row you have, one the filters leave out or one Find hides stays as it is, and inverting twice gives the ticks back", () => {
    const rows = [...page, row("e")];
    const all = [...rows.map((x) => x.id), rest];
    // A, c and the rest ticked; b you have, unticked; e unticked by you.
    const t = turn(untouched, rows, ["e"], false, theRest);
    const once = invert(t, rows, all, theRest);
    expect(ticked(once, rows, theRest)).toEqual(["e"]);
    expect(answerOf(once, rows, theRest)).toEqual({ keep: ["e"], again: [] });
    expect(ticked(once, [...rows, row("f")], theRest)).toEqual(["e"]);
    // One you have, ticked to download again, stays ticked.
    const again = turn(t, rows, ["b"], true, theRest);
    expect(ticked(invert(again, rows, all, theRest), rows, theRest)).toEqual(["b", "e"]);
    const twice = invert(once, rows, all, theRest);
    expect(ticked(twice, rows, theRest)).toEqual(ticked(t, rows, theRest));
    expect(answerOf(twice, rows, theRest)).toEqual(answerOf(t, rows, theRest));
    // Given only some rows, as Find shows them, it turns only those, the rest staying ticked.
    expect(answerOf(invert(t, rows, ["a"], theRest), rows, theRest)).toEqual({
      keep: { allBut: ["a", "b", "e"] },
      again: [],
    });
    // A row listed since, hidden by Find, stays as it came in: unticked, as the rest was.
    const noRest = turn(untouched, rows, [rest], false, theRest);
    const more = [...rows, row("f")];
    expect(ticked(invert(noRest, more, ["a"], theRest), more, theRest)).toEqual(["c", "e"]);
  });

  it("a row is unticked by you only where you turned it off, cleared the list or took only the first few: not one you have, one the filters leave out, or one the core's own preselection left unticked", () => {
    const capped: Rest = { count: 296, preselected: false };
    const rows = [...page, row("e", { preselected: false })];
    const by = (t: Parameters<typeof isTicked>[0], r: Rest = capped) =>
      rows.filter((x) => untickedByYou(t, x, r)).map((x) => x.id);
    expect(by(untouched)).toEqual([]);
    expect(by(turn(untouched, rows, ["a"], false, capped))).toEqual(["a"]);
    expect(by(turn(untouched, rows, ["a"], true, capped))).toEqual([]);
    expect(by(reset(false, rows))).toEqual(["a", "c", "e"]);
    expect(by(onlyFirst(rows, 1))).toEqual(["c", "e"]);
    expect(by(reset(true, rows))).toEqual([]);
    // A row listed after the rest was unticked comes in unticked by that choice.
    const noRest = turn(untouched, page, [rest], false, theRest);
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
