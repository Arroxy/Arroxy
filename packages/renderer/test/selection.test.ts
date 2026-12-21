// DESIGN.md's list rules for selecting rows, as the queue follows them.
import { describe, expect, it } from "vitest";
import { all, choose, follow, hidden, none, prune, type Row } from "../src/view/selection.ts";

const rows: ReadonlyArray<Row> = ["a", "b", "c", "d", "e"].map((k) => ({ key: k, ids: [k] }));
const picked = (s: { picked: ReadonlySet<string> }) => [...s.picked].sort();

describe("selecting rows", () => {
  it("a row a plain pick took alone stays picked whole as its items change; it picks nothing while it is gone and comes back picked, until another pick", () => {
    const list: ReadonlyArray<Row> = [rows[0]!, { key: "list:x", ids: ["x1", "x2"] }, rows[1]!];
    const later: ReadonlyArray<Row> = [rows[0]!, { key: "list:x", ids: ["x1", "x3"] }, rows[1]!];
    const s = choose(none, list, "list:x", "plain");
    expect(picked(follow(s, later))).toEqual(["x1", "x3"]);
    // Its section emptied, the row is gone: nothing is picked, not the
    // items it stood for at the click, until it is back.
    const gone = follow(s, [rows[0]!, rows[1]!]);
    expect(picked(gone)).toEqual([]);
    expect(picked(follow(gone, [rows[0]!, { key: "list:x", ids: ["x4"] }]))).toEqual(["x4"]);
    for (const other of [
      choose(s, list, "a", "toggle"),
      choose(s, list, "b", "range"),
      all(s, [rows[0]!]),
    ])
      expect(picked(follow(other, later))).toEqual(picked(other));
  });

  it("select all takes every row shown, keeping a filter's hidden picks, which are counted", () => {
    const s = all(choose(none, rows, "a", "plain"), rows.slice(2));
    expect(picked(s)).toEqual(["a", "c", "d", "e"]);
    expect(hidden(s, rows.slice(2))).toBe(1);
  });

  it("an item that is gone leaves the selection; the rest stay", () => {
    const s = all(none, rows);
    expect(picked(prune(s, (id) => id !== "c"))).toEqual(["a", "b", "d", "e"]);
  });
});
