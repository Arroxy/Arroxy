// The orders Downloads lists its finished part in, each one of `find`'s or one
// turned around: the core orders the pages, and a download the watch sends
// between two reads takes its place among the rows read by the same rule, or
// waits for its page when it belongs after them.  The table puts each section
// of what is still to come in the same order.  This window remembers the order
// last picked.
import { compareNames } from "@arroxy/contract/order";
import type { PageOrder, Paged, Task } from "@/store";

export const doneSorts = [
  "ended",
  "ended_oldest",
  "largest",
  "smallest",
  "name",
  "name_back",
  "added",
  "added_oldest",
] as const;
export type DoneSort = (typeof doneSorts)[number];

/** Those the cards' menu offers; the table's headings give the rest. */
export const menuSorts: ReadonlyArray<DoneSort> = ["ended", "ended_oldest", "largest", "name"];

/** How `find` gives each order; `added` alone lists the oldest first. */
export const pageOrder: Readonly<Record<DoneSort, PageOrder>> = {
  ended: "ended",
  ended_oldest: "ended_oldest",
  largest: "largest",
  smallest: { sort: "largest", reverse: true },
  name: "name",
  name_back: { sort: "name", reverse: true },
  added: { sort: "added", reverse: true },
  added_oldest: "added",
};

/** Whether the order runs by day, so that a day's heading can say each row's. */
export const runsByDay = (sort: DoneSort) => sort === "ended" || sort === "ended_oldest";

const end = (t: Task) => ("ended" in t.state ? Date.parse(t.state.ended) : 0);
/**
 * How many bytes a download got, or a list's downloads together, or, until it
 * ends, will get as far as is known, by its fetch or, for a link straight to a
 * file, by its look-up; none for one cancelled after an earlier finish, which
 * got nothing in its last run.
 */
export const sizeOf = (t: Task): number | undefined => {
  if (t.downloads?.size !== undefined) return t.downloads.size;
  if (t.state._tag === "done") return t.result?.size;
  if ("ended" in t.state) return undefined;
  const p = t.steps.find((s) => s.kind === "fetch" && s.progress?.total)?.progress;
  if (p === undefined) return t.summary?.size;
  return p.unit === undefined || p.unit === "bytes" ? p.total : undefined;
};

/** Orders two tasks, those alike in the order the newest ended first; one without a size comes last either way. */
export const compareTasks = (sort: DoneSort) => (a: Task, b: Task) => {
  const newest = end(b) - end(a);
  const [x, y] = [sizeOf(a), sizeOf(b)];
  const unsized = Number(x === undefined) - Number(y === undefined);
  switch (sort) {
    case "ended":
      return newest;
    case "ended_oldest":
      return -newest;
    case "largest":
      return unsized || (y ?? 0) - (x ?? 0) || newest;
    case "smallest":
      return unsized || (x ?? 0) - (y ?? 0) || newest;
    case "name":
      return compareNames(a.name, b.name) || newest;
    case "name_back":
      return compareNames(b.name, a.name) || newest;
    case "added":
      return Date.parse(b.added.at) - Date.parse(a.added.at) || newest;
    case "added_oldest":
      return Date.parse(a.added.at) - Date.parse(b.added.at) || newest;
  }
};

/** The records read in an order, without those that joined since and belong among rows not read yet. */
export const inOrder = (
  { records, ahead }: Pick<Paged<Task>, "records" | "ahead">,
  sort: DoneSort,
): ReadonlyArray<Task> => {
  const by = compareTasks(sort);
  return records
    .filter((t) => ahead === undefined || !ahead.joined.has(t) || by(t, ahead.last) <= 0)
    .toSorted(by);
};

const key = "arroxy.downloads.sort";
// Where versions with a Done screen kept its order, one of these too.
const doneKey = "arroxy.done.sort";

/** The order last picked in this window, the newest first until one is. */
export const readSort = (): DoneSort => {
  try {
    const kept = localStorage.getItem(key) ?? localStorage.getItem(doneKey);
    return doneSorts.find((s) => s === kept) ?? "ended";
  } catch {
    return "ended";
  }
};

/** Keeps the order picked in this window's storage, a convenience that may not be kept. */
export const keepSort = (sort: DoneSort) => {
  try {
    localStorage.setItem(key, sort);
  } catch {
    // Not kept: the next window starts with the newest first.
  }
};
