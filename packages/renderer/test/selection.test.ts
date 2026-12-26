// DESIGN.md's list rules for selecting rows, as the queue follows them.
import { describe, expect, it } from "vitest";
import {
  all,
  choose,
  follow,
  hidden,
  none,
  prune,
  type Row,
  settled,
  stillWhole,
  withComers,
} from "../src/view/selection.ts";

const rows: ReadonlyArray<Row> = ["a", "b", "c", "d", "e"].map((k) => ({ key: k, ids: [k] }));
const picked = (s: { picked: ReadonlySet<string> }) => [...s.picked].sort();

describe("selecting rows", () => {
  it("a row a plain pick took alone stays picked whole as its items change; it picks nothing while it is gone and comes back picked; picked beside others it gains what joins it", () => {
    const list: ReadonlyArray<Row> = [rows[0]!, { key: "list:x", ids: ["x1", "x2"] }, rows[1]!];
    const later: ReadonlyArray<Row> = [rows[0]!, { key: "list:x", ids: ["x1", "x3"] }, rows[1]!];
    const s = choose(none, list, "list:x", "plain");
    expect(picked(follow(s, later))).toEqual(["x1", "x3"]);
    // Its section emptied, the row is gone: nothing is picked, not the
    // items it stood for at the click, until it is back.
    const gone = follow(s, [rows[0]!, rows[1]!]);
    expect(picked(gone)).toEqual([]);
    expect(picked(follow(gone, [rows[0]!, { key: "list:x", ids: ["x4"] }]))).toEqual(["x4"]);
    for (const [other, too] of [
      [choose(s, list, "a", "toggle"), "a"],
      [choose(s, list, "b", "range"), "b"],
      [all(s, [rows[0]!]), "a"],
    ] as const)
      expect(picked(follow(other, later))).toEqual([too, "x1", "x2", "x3"]);
  });

  it("select all takes every row shown, keeping a filter's hidden picks, which are counted", () => {
    const s = all(choose(none, rows, "a", "plain"), rows.slice(2));
    expect(picked(s)).toEqual(["a", "c", "d", "e"]);
    expect(hidden(s, rows.slice(2))).toBe(1);
  });

  it("select all while a list still loads takes each row that comes, but none the person has taken out, nor any of another list", () => {
    const s = choose(all(none, rows.slice(0, 3), "list"), rows.slice(0, 3), "b", "toggle");
    const more = withComers(s, rows.slice(0, 4), "list");
    expect(picked(more)).toEqual(["a", "c", "d"]);
    const less = choose(more, rows.slice(0, 4), "d", "toggle");
    expect(picked(withComers(less, rows, "list"))).toEqual(["a", "c", "e"]);
    expect(picked(withComers(less, rows, "another"))).toEqual(["a", "c"]);
    // A playlist's row taken out stays out, whatever of it comes later; one still picked takes it in.
    const lists = (n: number): ReadonlyArray<Row> =>
      ["x", "y"].map((k) => ({ key: k, ids: Array.from({ length: n }, (_, i) => `${k}${i}`) }));
    const one = choose(all(none, lists(2), "list"), lists(2), "x", "toggle");
    expect(picked(withComers(withComers(one, lists(3), "list"), lists(4), "list"))).toEqual([
      "y0",
      "y1",
      "y2",
      "y3",
    ]);
    // One that came after Select all is picked whole too, once all have come.
    const came = settled(withComers(all(none, rows, "list"), [...rows, ...lists(1)], "list"));
    expect(picked(follow(came, lists(2)))).toEqual([
      "a",
      "b",
      "c",
      "d",
      "e",
      "x0",
      "x1",
      "y0",
      "y1",
    ]);
    // Not one with a video taken out, even once that one has left it.
    const x1 = [{ key: "x1", ids: ["x1"] }];
    const less1 = stillWhole(choose(all(none, lists(2), "list"), x1, "x1", "toggle"), lists(2));
    const left = withComers(less1, [...lists(1), rows[0]!], "list");
    expect(picked(follow(left, lists(3)))).toEqual(["a", "x0", "y0", "y1", "y2"]);
    // A plain pick, or Select all of a list that has come whole, takes nothing later.
    for (const other of [choose(s, rows, "a", "plain"), all(none, rows.slice(0, 3))])
      expect(withComers(other, rows, "list")).toBe(other);
  });

  it("an item that is gone leaves the selection; the rest stay", () => {
    const s = all(none, rows);
    expect(picked(prune(s, (id) => id !== "c"))).toEqual(["a", "b", "d", "e"]);
  });
});
