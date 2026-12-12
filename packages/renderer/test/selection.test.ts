// DESIGN.md's list rules for selecting rows, as the queue follows them.
import { describe, expect, it } from "vitest";
import { all, choose, follow, hidden, none, prune, type Row } from "../src/view/selection.ts";

const rows: ReadonlyArray<Row> = ["a", "b", "c", "d", "e"].map((k) => ({ key: k, ids: [k] }));
const picked = (s: { picked: ReadonlySet<string> }) => [...s.picked].sort();

describe("selecting rows", () => {
  it("a click selects only that row; Cmd+click adds or removes one", () => {
    let s = choose(none, rows, "b", "plain");
    s = choose(s, rows, "d", "plain");
    expect(picked(s)).toEqual(["d"]);
    s = choose(s, rows, "a", "toggle");
    expect(picked(s)).toEqual(["a", "d"]);
    s = choose(s, rows, "d", "toggle");
    expect(picked(s)).toEqual(["a"]);
  });

  it("Shift+click selects from the last row clicked without Shift, replacing the range it made before", () => {
    let s = choose(none, rows, "c", "plain");
    s = choose(s, rows, "e", "range");
    expect(picked(s)).toEqual(["c", "d", "e"]);
    s = choose(s, rows, "a", "range");
    expect(picked(s)).toEqual(["a", "b", "c"]);
  });

  it("a range keeps the rows Cmd+click picked before it", () => {
    let s = choose(none, rows, "a", "plain");
    s = choose(s, rows, "d", "toggle");
    s = choose(s, rows, "e", "range");
    expect(picked(s)).toEqual(["a", "d", "e"]);
  });

  it("a range starts at the anchor's item wherever its row moved, and never takes a row that isn't shown", () => {
    let s = choose(none, rows, "c", "plain");
    const filtered = rows.filter((r) => r.key !== "a" && r.key !== "d");
    s = choose(s, filtered, "e", "range");
    expect(picked(s)).toEqual(["c", "e"]);
  });

  it("a row that stands for several items selects them all", () => {
    const list: ReadonlyArray<Row> = [rows[0]!, { key: "list:x", ids: ["x1", "x2"] }, rows[1]!];
    const s = choose(none, list, "list:x", "plain");
    expect(picked(s)).toEqual(["x1", "x2"]);
    expect(picked(choose(s, list, "list:x", "toggle"))).toEqual([]);
    const partly = { ...none, picked: new Set(["x1"]), base: new Set(["x1"]) };
    expect(picked(choose(partly, list, "list:x", "toggle"))).toEqual(["x1", "x2"]);
    expect(picked(choose(choose(none, list, "a", "plain"), list, "b", "range"))).toEqual([
      "a",
      "b",
      "x1",
      "x2",
    ]);
  });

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

  it("a task picked alone stays picked while its row is gone, as when its list closes or it moves to a closed section", () => {
    const list: Row = { key: "list:x", ids: ["x1", "x2"] };
    const s = choose(none, [rows[0]!, list, { key: "x1", ids: ["x1"] }], "x1", "plain");
    // Its list closed: the task's own row is gone.
    expect(picked(follow(s, [rows[0]!, list]))).toEqual(["x1"]);
  });

  it("select all takes every row shown, keeping a filter's hidden picks, which are counted", () => {
    const s = all(choose(none, rows, "a", "plain"), rows.slice(2));
    expect(picked(s)).toEqual(["a", "c", "d", "e"]);
    expect(hidden(s, rows.slice(2))).toBe(1);
  });

  it("a range with no anchor shown starts where focus left and keeps every pick so far", () => {
    const start = { ...none, picked: new Set(["a", "e"]), base: new Set(["a", "e"]) };
    expect(picked(choose(start, rows, "c", "range", "b"))).toEqual(["a", "b", "c", "e"]);
    const hiddenAnchor = choose(none, rows, "a", "plain");
    expect(picked(choose(hiddenAnchor, rows.slice(1), "d", "range"))).toEqual(["a", "d"]);
  });

  it("an item that is gone leaves the selection; the rest stay", () => {
    const s = all(none, rows);
    expect(picked(prune(s, (id) => id !== "c"))).toEqual(["a", "b", "d", "e"]);
  });
});
