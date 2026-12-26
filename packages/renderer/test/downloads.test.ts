import { expect, it } from "vitest";
import type { Task } from "../src/store.ts";
import {
  allAmong,
  countedOf,
  type DownloadRow,
  inSight,
  openedByFind,
  pickAmong,
  rowsBy,
  rowsOf,
  unsettledByFind,
  wholeListsOf,
  withUnder,
} from "../src/view/downloadRows.ts";
import { compareTasks, progressTaken } from "../src/view/doneSort.ts";
import { everything, finishedUnder, within } from "../src/view/downloads.ts";
import { type How, none, stillWhole } from "../src/view/selection.ts";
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

// Bug: with two videos ticked and their playlist closed, the bar said "2 selected, 2 hidden by
// the filter" with no filter on, and its Remove took them unseen.
it("no action takes a download picked out of sight in a closed row, a playlist's or a trouble's, however it closed, while one a filter hides stays picked; and a going playlist picked beside another row takes in what comes, until one of its videos is unpicked", () => {
  const video = (id: string, section = "done", list = "l", state = "done") => ({
    ref: { id },
    section,
    state: { _tag: state },
    origin: list === "" ? [] : [{ task: list }],
  });
  const y = { key: "y", ids: ["y"], task: video("y", "done", "") };
  const nested = (...ids: ReadonlyArray<string>) =>
    ids.map((id) => ({ key: id, ids: [id], task: video(id), nested: true }));
  const rowsWith = (...rows: ReadonlyArray<object>) =>
    [...rows, y] as unknown as ReadonlyArray<DownloadRow>;
  const over = { key: "list:l", ids: ["l"], listTask: "l", over: true };
  const going = (...ids: ReadonlyArray<string>) => ({
    key: "list:l",
    ids,
    listTask: "l",
    section: "downloading",
  });
  const known = [
    ...["a", "b", "c"].map((id) => video(id)),
    video("x", "done", "l", "cancelled"),
    video("l", "downloading", ""),
  ] as unknown as ReadonlyArray<Task>;
  const open = new Set(["list:l"]);
  const shut = new Set<string>();
  const of = (...ids: ReadonlyArray<string>) => ({ picked: new Set(ids), base: new Set(ids) });
  const seen = (s: typeof none, rows: ReadonlyArray<DownloadRow>, expanded = shut) =>
    inSight(s, rows, rows, expanded, known);
  const pick = (s: typeof none, rows: ReadonlyArray<DownloadRow>, key: string, how: How) =>
    stillWhole(pickAmong(s, rows, key, how), rows);
  const ids = (s: typeof none) => [...s.picked].sort();

  // A finished playlist: closed over its videos, closed while picked itself, and open.
  expect(ids(seen(of("a", "y"), rowsWith(over)))).toEqual(["y"]);
  expect(ids(seen(of("l", "a", "y"), rowsWith(over)))).toEqual(["l", "y"]);
  expect(ids(seen(of("a", "y"), rowsWith(over, ...nested("a", "b")), open))).toEqual(["a", "y"]);
  // Open with a filter hiding one, or hiding its row too: the bar tells of it.
  expect(ids(seen(of("a", "y"), rowsWith(over, ...nested("b")), open))).toEqual(["a", "y"]);
  expect(ids(seen(of("a", "y"), rowsWith()))).toEqual(["a", "y"]);
  // A range made anew after it closed doesn't bring its video back.
  const ranged = { picked: new Set(["y"]), base: new Set(["a"]), anchor: "y" };
  expect(ids(pick(seen(ranged, rowsWith(over)), rowsWith(over), "y", "range"))).toEqual(["y"]);

  // Failures folded into one closed row, and more joining it once it is picked.
  const trouble = (...ids: ReadonlyArray<string>) => rowsWith({ key: "trouble", ids, trouble: {} });
  expect(ids(seen(of("f", "y"), trouble("f", "g")))).toEqual(["y"]);
  const both = trouble("f", "g");
  const folded = pick(of("y"), both, "trouble", "toggle");
  expect(ids(seen(folded, trouble("f", "g", "h")))).toEqual(["f", "g", "h", "y"]);
  // Each picked by itself, the closed row shows as picked, and is.
  expect(ids(seen(seen(of("f", "g"), both), trouble("f", "g", "h")))).toEqual(["f", "g", "h"]);
  // Gone, as once its downloads go on, it takes in none that fail that way later.
  const on = rowsWith({ key: "f", ids: ["f"], task: video("f", "downloading", "") });
  expect(ids(seen(seen(folded, on), trouble("h", "k")))).toEqual(["f", "g", "y"]);
  // Find unfolds it, and one of its downloads falls into another closed row: that pick goes for
  // good, not back and forth at each draw.
  const inLine = rowsWith({ key: "list:inLine:x", ids: ["f", "k"], listTask: "x" });
  const split = inSight(folded, inLine, [...both, ...inLine], shut, known);
  expect(ids(split)).toEqual(["g", "y"]);
  expect(inSight(split, inLine, [...both, ...inLine], shut, known)).toBe(split);

  // A playlist picked while its links are read, whose own task its row holds until then: it
  // takes in what comes, and is picked still once it is finished.
  const first = pick(of("y"), rowsWith(going("l", "a")), "list:l", "toggle");
  const later = seen(first, rowsWith(going("a", "b")));
  expect(ids(later)).toEqual(["a", "b", "y"]);
  expect(ids(seen(later, rowsWith(over)))).toEqual(["l", "y"]);
  // A picked link that turns out to be a playlist is the playlist picked.
  const link = seen(of("l", "y"), rowsWith(going("l")));
  expect(ids(seen(link, rowsWith(going("l", "a"))))).toEqual(["a", "l", "y"]);
  // One of its videos unpicked: nothing more joins, and closing it leaves none of it picked.
  const opened = rowsWith(going("l", "a", "b"), ...nested("a", "b"));
  const less = pick(seen(first, opened, open), opened, "a", "toggle");
  expect(
    ids(seen(less, rowsWith(going("l", "a", "b", "c"), ...nested("a", "b", "c")), open)),
  ).toEqual(["b", "y"]);
  expect(ids(seen(less, rowsWith(going("a", "b"))))).toEqual(["y"]);
  // One of them cancelled has no row while the playlist goes on; one that finished has.
  expect(
    ids(seen(of("x", "a", "y"), rowsWith(going("l", "b"), ...nested("b", "a")), open)),
  ).toEqual(["a", "y"]);
  // Its only video picked isn't the playlist picked.
  const only = pick(of("y"), rowsWith(going("a"), ...nested("a")), "a", "toggle");
  expect(ids(seen(only, rowsWith(going("a", "b"), ...nested("a", "b")), open))).toEqual(["a", "y"]);
  // Nor is it once closed over the last one to come, when it finishes with all it has.
  expect(ids(seen(seen(only, rowsWith(going("a"))), rowsWith(over)))).toEqual(["y"]);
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
  // Whether one with no match and no such title is open isn't known: its row is from the words before.
  expect(unsettledByFind(lists, "cats", counts)).toEqual(["list:none"]);
});

it("by progress the rows stay as the heading's press put them while downloads run, and one that begins later, or is tried again, comes last, moving no other", () => {
  const at = (id: string, done?: number, epoch = 1) =>
    ({
      ref: { _tag: "task", id },
      section: "downloading",
      state: { _tag: "active" },
      origin: [],
      epoch,
      steps: [
        {
          kind: "fetch",
          state: "running",
          ...(done === undefined ? {} : { progress: { done, total: 100, unit: "bytes" } }),
        },
      ],
    }) as unknown as Task;
  const order = (sort: "furthest" | "least", tasks: ReadonlyArray<Task>) => {
    const progress = progressTaken(sort, tasks);
    return tasks
      .toSorted(compareTasks(sort, { site: (s) => s, folder: (f) => f, progress }))
      .map((t) => t.ref.id);
  };
  expect(order("furthest", [at("a", 10), at("b", 60), at("c")])).toEqual(["b", "a", "c"]);
  const later = [at("a", 90), at("b", 61), at("c", 99), at("new", 95)];
  expect(order("furthest", later)).toEqual(["b", "a", "c", "new"]);
  // Pressed again, it is taken anew.
  expect(order("least", later)).toEqual(["b", "a", "new", "c"]);
  expect(order("least", [at("b", 5, 2), at("a", 91), at("c", 100)])).toEqual(["a", "c", "b"]);
});
