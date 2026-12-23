// The orders Done lists its downloads in, each one of `find`'s: the core
// orders the pages, and a download the watch sends between two reads takes
// its place among the rows read by the same rule, or waits for its page
// when it belongs after them.  This window remembers the order last picked.
import { compareNames } from "@arroxy/contract/order";
import type { Paged, Task } from "@/store";

export const doneSorts = ["ended", "ended_oldest", "largest", "name"] as const;
export type DoneSort = (typeof doneSorts)[number];

/** Whether the order runs by day, so that a day's heading can say each row's. */
export const runsByDay = (sort: DoneSort) => sort === "ended" || sort === "ended_oldest";

const end = (t: Task) => ("ended" in t.state ? Date.parse(t.state.ended) : 0);
/** What a finished download got; one cancelled after an earlier finish got nothing in its last run. */
const size = (t: Task) => (t.state._tag === "done" ? (t.result?.size ?? -1) : -1);

/** Orders two tasks, those alike in the order the newest ended first. */
const compare = (sort: DoneSort) => (a: Task, b: Task) => {
  const newest = end(b) - end(a);
  switch (sort) {
    case "ended":
      return newest;
    case "ended_oldest":
      return -newest;
    case "largest":
      return size(b) - size(a) || newest;
    case "name":
      return compareNames(a.name, b.name) || newest;
  }
};

/** The records read in an order, without those that joined since and belong among rows not read yet. */
export const inOrder = (
  { records, ahead }: Pick<Paged<Task>, "records" | "ahead">,
  sort: DoneSort,
): ReadonlyArray<Task> => {
  const by = compare(sort);
  return records
    .filter((t) => ahead === undefined || !ahead.joined.has(t) || by(t, ahead.last) <= 0)
    .toSorted(by);
};

const key = "arroxy.done.sort";

/** The order last picked in this window, the newest first until one is. */
export const readSort = (): DoneSort => {
  try {
    const kept = localStorage.getItem(key);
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
