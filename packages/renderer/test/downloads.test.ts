import { expect, it } from "vitest";
import type { Task } from "../src/store.ts";
import {
  allAmong,
  countedOf,
  type DownloadRow,
  openedByFind,
  pickAmong,
  rowsBy,
  rowsOf,
  wholeListsOf,
  withUnder,
} from "../src/view/downloadRows.ts";
import { everything, finishedUnder, within } from "../src/view/downloads.ts";
import { type How, none } from "../src/view/selection.ts";
import { sameRow } from "../src/view/sameRow.ts";

it("Move to trash on a playlist reaches only the finished downloads its row shows: none under Cancelled, and under a site, a kind, a time or Find those alone", () => {
  const under = (picked: Partial<typeof everything>) =>
    finishedUnder(["list"], within({ ...everything, ...picked }))?.where;

  expect(under({ chip: "cancelled" })).toBeUndefined();
  const all = { origin: ["list"], section: ["done"], state: ["done"], listTask: false };
  expect(under({})).toEqual(all);
  expect(under({ chip: "finished" })).toEqual(all);
  expect(
    under({ sites: ["vimeo"], kinds: ["audio"], after: "2026-12-24T00:00:00.000Z", text: "sea" }),
  ).toEqual({
    ...all,
    site: ["vimeo"],
    kind: ["audio"],
    ended: { after: "2026-12-24T00:00:00.000Z" },
    text: "sea",
  });
});

it("in a list of 5,000 downloads one that moves draws its own row again and no other, or its playlist's", () => {
  const task = (id: string, of?: string, percent = 0) =>
    ({
      ref: { _tag: "task", id },
      section: "downloading",
      state: { _tag: "active" },
      origin: of === undefined ? [] : [{ task: of, numbers: {} }],
      steps: [{ progress: { percent } }],
    }) as unknown as Task;
  const list = {
    ...task("list"),
    section: undefined,
    downloads: { section: "downloading" },
  } as unknown as Task;
  const tasks = Array.from({ length: 5_000 }, (_, i) =>
    task(`t${i}`, i < 1_000 ? "list" : undefined),
  );
  const rows = (of: ReadonlyArray<Task>) => {
    const all = [...of, list];
    const lists = wholeListsOf(of, all, () => false);
    return rowsOf({ key: "downloading", tasks: of, lists }, all, new Set());
  };
  const before = rows(tasks);
  expect(before).toHaveLength(4_001);
  const drawnFor = (moved: ReadonlyArray<Task>) =>
    rows(moved).flatMap((row, i) => (sameRow({ row }, { row: before[i]! }) ? [] : [row.key]));
  const moving = (id: string) =>
    tasks.map((t) => (t.ref.id === id ? task(id, t.origin[0]?.task, 50) : t));
  expect(drawnFor(tasks)).toEqual([]);
  expect(drawnFor(moving("t3000"))).toEqual(["t3000"]);
  expect(drawnFor(moving("t7"))).toEqual(["list:list"]);
});

it("the number beside a site is the rows it leaves: a playlist once, found by a finished video of its own too, and none under a chip that shows no such row", () => {
  const task = (id: string, site: string, section: string, of?: string) =>
    ({
      ref: { _tag: "task", id },
      site,
      section,
      origin: of === undefined ? [] : [{ task: of }],
    }) as unknown as Task;
  const list = { ...task("list", "a", "inLine"), section: undefined } as unknown as Task;
  const tasks = [
    task("v1", "a", "downloading", "list"),
    task("v2", "a", "inLine", "list"),
    task("v3", "a", "needsYou", "list"),
    task("alone", "b", "paused"),
  ];
  const lists = wholeListsOf(tasks, [...tasks, list], () => false);
  const done = [
    { list: "list", value: "a" },
    { list: "list", value: "c" },
  ];
  const by = (sections: ReadonlyArray<string>) =>
    Object.fromEntries(rowsBy("site", tasks, lists, sections, done));
  expect(by(["needsYou", "downloading", "inLine", "paused"])).toEqual({ a: 2, b: 1, c: 1 });
  expect(by(["needsYou"])).toEqual({ a: 1 });
});

it("a finished playlist picked is all its videos shown, and one unpicked leaves the playlist unpicked, so Remove takes no video that doesn't look picked; open it counts as its videos, closed as one row, a video of its own picked beside it or not", () => {
  const rowsWith = (...under: ReadonlyArray<string>) =>
    [
      { key: "x", ids: ["x"] },
      { key: "list:l", ids: ["l"], listTask: "l", over: true },
      ...under.map((id) => ({ key: id, ids: [id], task: { ref: { id } }, nested: true })),
      { key: "y", ids: ["y"] },
    ] as unknown as ReadonlyArray<DownloadRow>;
  const rows = rowsWith("a", "b");
  const pick = (s: typeof none, key: string, how: How, among = rows) =>
    pickAmong(withUnder(s, among), among, key, how);
  const looks = (s: typeof none, among = rows) => [...withUnder(s, among).picked].sort();
  const every = allAmong(none, rows);
  expect(looks(every)).toEqual(["a", "b", "l", "x", "y"]);
  expect(looks(pick(every, "a", "toggle"))).toEqual(["b", "x", "y"]);
  // Its only video shown.
  const one = rowsWith("a");
  expect(looks(pick(allAmong(none, one), "a", "toggle", one), one)).toEqual(["x", "y"]);
  // Find's words change: those it now shows are picked, those it hid no longer.
  expect(looks(every, rowsWith("c"))).toEqual(["c", "l", "x", "y"]);
  // Its own row picks them with it and unpicks them, closed meanwhile or not.
  const list = pick(none, "list:l", "toggle");
  expect(looks(list)).toEqual(["a", "b", "l"]);
  expect(looks(pick(list, "list:l", "toggle"))).toEqual([]);
  expect(looks(pick(list, "list:l", "toggle", rowsWith()))).toEqual([]);
  const counts = (s: typeof none, among = rows) =>
    [...countedOf(withUnder(s, among), among)].sort();
  expect(counts(list)).toEqual(["a", "b"]);
  expect(counts(list, rowsWith())).toEqual(["l"]);
  expect(counts({ ...list, picked: new Set(["l", "failed"]) }, rowsWith())).toEqual([
    "failed",
    "l",
  ]);
  // A range that ends inside it takes the videos it covers, one that ends on its row them all.
  const from = pick(none, "x", "plain");
  expect(looks(pick(from, "a", "range"))).toEqual(["a", "x"]);
  expect(looks(pick(from, "b", "range"))).toEqual(["a", "b", "l", "x"]);
  expect(looks(pick(from, "list:l", "range"))).toEqual(["a", "b", "l", "x"]);
  const after = pick(pick(none, "b", "toggle"), "x", "toggle");
  expect(looks(pick(after, "list:l", "range"))).toEqual(["a", "b", "l", "x"]);
  // One made shorter again keeps what was picked before it.
  expect(looks(pick(pick(after, "y", "range"), "x", "range"))).toEqual(["b", "x"]);
  // Find's words change between two ranges with no row to start from: what it hid isn't back.
  const other = rowsWith("c");
  expect(looks(pick(pick(every, "y", "range"), "x", "range", other), other)).toEqual([
    "c",
    "l",
    "x",
    "y",
  ]);
});

it("Find opens the finished playlists a match is in, but none whose own title has the words, nor one with more matches than a page", () => {
  const list = (id: string, name: string) =>
    ({ ref: { _tag: "task", id }, name }) as unknown as Task;
  const lists = [
    list("one", "Holiday"),
    list("named", "Cats of 2026"),
    list("huge", "Animals"),
    list("none", "Trains"),
    list("last", "Zoo"),
  ];
  const counts = new Map([
    ["one", 1],
    ["named", 60],
    ["huge", 3_000],
    ["last", 2],
  ]);
  expect([...openedByFind(lists, "cats", counts)]).toEqual(["list:one", "list:last"]);
});
