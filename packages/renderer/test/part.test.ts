// The part picker's model: chapters by number and title, what a tick or a
// click on one does to the part, the edges' moves, the typed times, and
// what the core is sent. Hand-written chapters, modeled on a course a video
// site lists: an unnumbered introduction, then titles numbered "01-", "02.".
import { expect, it } from "vitest";
import {
  aloneOf,
  chapterNames,
  draggedTo,
  moved,
  OPEN,
  rangeOf,
  stepped,
  stuck,
  tickOf,
  typedPart,
  whatOf,
} from "../src/view/part.ts";

const s = (n: number) => n * 1000;
// 0:00, 1:00, 2:00, 3:00, 4:00 to 5:00.
const chapters = [
  { title: "Introduction", start: s(0), end: s(60) },
  { title: "01- Setup", start: s(60), end: s(120) },
  { title: "02. Levels", start: s(120), end: s(180) },
  { start: s(180), end: s(240) },
  { title: "04) Light", start: s(240), end: s(300) },
];
const L = s(300);
const names = chapterNames(chapters, (n) => `Chapter ${n}`);

it("chapters show the number their titles start with, none for one without, and a chapter with no title reads by its place", () => {
  expect(names).toEqual([
    { number: "", title: "Introduction", label: "Introduction" },
    { number: "01", title: "Setup", label: "01" },
    { number: "02", title: "Levels", label: "02" },
    { number: "", title: "Chapter 4", label: "Chapter 4" },
    { number: "04", title: "Light", label: "04" },
  ]);
  // With no numbered title, each is numbered by its place.
  expect(
    chapterNames(
      [
        { title: "A", start: 0, end: 1 },
        { title: "B", start: 1, end: 2 },
      ],
      String,
    ).map((n) => n.label),
  ).toEqual(["1", "2"]);
});

it("a tick takes the chapters up to one outside the part, grows the part over one partly in, shrinks it from an end, cuts it after one in the middle, and leaves the whole item when the only one goes", () => {
  const run = { from: s(60), to: s(240) }; // 01 to the untitled fourth
  expect(tickOf(chapters, undefined, 2)).toEqual({ from: s(120), to: s(180) });
  expect(tickOf(chapters, run, 4)).toEqual({ from: s(60), to: s(300) });
  expect(tickOf(chapters, { from: s(120), to: s(180) }, 0)).toEqual({ from: 0, to: s(180) });
  expect(tickOf(chapters, { from: s(90), to: s(200) }, 3)).toEqual({ from: s(90), to: s(240) });
  expect(tickOf(chapters, run, 1)).toEqual({ from: s(120), to: s(240) });
  expect(tickOf(chapters, run, 3)).toEqual({ from: s(60), to: s(180) });
  expect(tickOf(chapters, run, 2)).toEqual({ from: s(60), to: s(180) });
  expect(tickOf(chapters, { from: s(120), to: s(180) }, 2)).toBeUndefined();
  // A click takes one alone, and clears it when it alone is the part.
  expect(aloneOf(chapters, run, 2)).toEqual({ from: s(120), to: s(180) });
  expect(aloneOf(chapters, { from: s(120), to: s(180) }, 2)).toBeUndefined();
});

it("the summary names one chapter by its title, part of one by its label, a run by its ends, each end marked when only part of it is taken", () => {
  expect(whatOf(chapters, names, { from: s(120), to: s(180) })).toEqual({
    key: "chapter",
    title: "Levels",
  });
  expect(whatOf(chapters, names, { from: s(130), to: s(170) })).toEqual({
    key: "partOf",
    label: "02",
  });
  expect(whatOf(chapters, names, { from: 0, to: s(180) })).toEqual({
    key: "chapters",
    first: "Introduction",
    last: "02",
  });
  expect(whatOf(chapters, names, { from: s(30), to: s(180) }).key).toBe("partOfFirst");
  expect(whatOf(chapters, names, { from: 0, to: s(150) }).key).toBe("partOfLast");
  expect(whatOf(chapters, names, { from: s(30), to: s(150) }).key).toBe("partOfBoth");
  expect(whatOf([], [], { from: s(30), to: s(150) })).toEqual({ key: "part" });
});

it("the core is sent nothing for the whole item, no start at 0 and no end at the length, but an end past it, for the core to refuse", () => {
  expect(rangeOf({ from: 0, to: L }, L)).toBeUndefined();
  expect(rangeOf({ from: 0, to: OPEN }, undefined)).toBeUndefined();
  expect(rangeOf({ from: s(232), to: L }, L)).toEqual({ from: s(232) });
  expect(rangeOf({ from: 0, to: s(90) }, L)).toEqual({ to: s(90) });
  expect(rangeOf({ from: 0, to: s(400) }, L)).toEqual({ to: s(400) });
  expect(rangeOf({ from: s(10), to: OPEN }, undefined)).toEqual({ from: s(10) });
});

it("typed times are a part, the whole item when both are empty, or say which is wrong: a start or an end that isn't a time, or a part that doesn't end after it starts", () => {
  expect(typedPart({ from: "1:30.5", to: "2:00" }, L)).toEqual({
    span: { from: 90_500, to: s(120) },
  });
  expect(typedPart({ from: "", to: "" }, L)).toEqual({ whole: true });
  expect(typedPart({ from: "90", to: "" }, undefined)).toEqual({
    span: { from: s(90), to: OPEN },
  });
  expect(typedPart({ from: "1:x", to: "nope" }, L)).toEqual({ wrong: "from", why: "notStart" });
  expect(typedPart({ from: "", to: "nope" }, L)).toEqual({ wrong: "to", why: "notEnd" });
  expect(typedPart({ from: "2:00", to: "2:00" }, L)).toEqual({ wrong: "from", why: "order" });
  // An empty end is the length: a start at it leaves no part.
  expect(typedPart({ from: "5:00", to: "" }, L)).toEqual({ wrong: "from", why: "order" });
  // With no length, a start alone is a part to the end, whatever it is.
  expect(typedPart({ from: "99:00", to: "" }, undefined)).toEqual({
    span: { from: s(5940), to: OPEN },
  });
});

it("an edge sticks to the item's start, a chapter's start or the end within its reach unless Alt is held, keeps a second from the other edge, and moves by the keys", () => {
  expect(stuck(s(118), chapters, L, s(3), false)).toBe(s(120));
  expect(stuck(s(118), chapters, L, s(1), false)).toBe(s(118));
  expect(stuck(s(118), chapters, L, s(3), true)).toBe(s(118));
  expect(stuck(s(298), chapters, L, s(3), false)).toBe(L);
  const p = { from: s(60), to: s(120) };
  expect(moved(p, "from", s(200), L)).toEqual({ from: s(119), to: s(120) });
  expect(moved(p, "to", s(10), L)).toEqual({ from: s(60), to: s(61) });
  expect(moved(p, "to", s(900), L)).toEqual({ from: s(60), to: L });
  expect(stepped(p, "to", "ArrowRight", false, L)).toEqual({ from: s(60), to: s(121) });
  expect(stepped(p, "to", "ArrowDown", true, L)).toEqual({ from: s(60), to: s(61) });
  expect(stepped(p, "from", "PageDown", false, L)).toEqual({ from: 0, to: s(120) });
  expect(stepped(p, "from", "End", false, L)).toEqual({ from: s(119), to: s(120) });
  expect(stepped(p, "from", "a", false, L)).toBeUndefined();
});

it("a dragged edge stands where it is held and takes the nearest second, and at the item's end takes the end itself, a fraction past its last second, with Alt held or not", () => {
  const length = L + 400;
  const p = { from: s(60), to: s(120) };
  const to = (ms: number, free = false) => draggedTo(p, "to", ms, chapters, length, s(3), free);
  expect(to(s(90) + 400)).toEqual({ drawn: s(90) + 400, part: { from: s(60), to: s(90) } });
  // Within reach of a chapter, it stands at its start wherever it is held.
  for (const near of [-1400, -400, 0, 400])
    expect(to(s(180) + near)).toEqual({ drawn: s(180), part: { from: s(60), to: s(180) } });
  // Stopped by the other edge, a second away.
  expect(to(s(20) + 300)).toEqual({ drawn: s(61), part: { from: s(60), to: s(61) } });
  for (const alt of [false, true])
    expect(to(length, alt)).toEqual({ drawn: length, part: { from: s(60), to: length } });
});
