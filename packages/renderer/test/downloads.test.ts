import { expect, it } from "vitest";
import type { Task } from "../src/store.ts";
import { rowsBy, rowsOf, wholeListsOf } from "../src/view/downloadRows.ts";
import { everything, finishedUnder, within } from "../src/view/downloads.ts";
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
