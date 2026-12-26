// The orders Downloads lists its finished part in, each one of `find`'s or one
// turned around: the core orders the pages, and a download the watch sends
// between two reads takes its place among the rows read by the same rule, or
// waits for its page when it belongs after them.  The table puts each section
// of what is still to come in the same order.  This window remembers the order
// last picked.
import { compareNames, qualityRank } from "@arroxy/contract/order";
import type { PageOrder, Paged, Task } from "@/store";
import { byOf, chosen, exact } from "./task";

export const doneSorts = [
  "ended",
  "ended_oldest",
  "largest",
  "smallest",
  "name",
  "name_back",
  "added",
  "added_oldest",
  "site",
  "site_back",
  "channel",
  "channel_back",
  "best",
  "worst",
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
  site: "site",
  site_back: { sort: "site", reverse: true },
  channel: "channel",
  channel_back: { sort: "channel", reverse: true },
  best: "quality",
  worst: { sort: "quality", reverse: true },
};

/** Whether the order runs by day, so that a day's heading can say each row's. */
export const runsByDay = (sort: DoneSort) => sort === "ended" || sort === "ended_oldest";

// A playlist still going, though its own task ended once it was listed.  Its end
// moves with each download it finishes, so it orders nothing yet.
const going = (t: Task) => t.downloads?.section !== undefined;
const end = (t: Task) => ("ended" in t.state && !going(t) ? Date.parse(t.state.ended) : 0);
/**
 * How many bytes a download got, or a list's downloads together, or, until it
 * ends, gets in all: what its site gives, else what its fetch says so far; none
 * for one cancelled after an earlier finish, which got nothing in its last run.
 */
export const sizeOf = (t: Task): number | undefined => {
  if (t.downloads?.size !== undefined) return t.downloads.size;
  if (t.state._tag === "done") return t.result?.size;
  if ("ended" in t.state) return undefined;
  const said = t.size ?? t.summary?.size;
  if (said !== undefined) return said;
  const p = t.steps.find((s) => s.kind === "fetch" && s.progress?.total)?.progress;
  return p?.unit === undefined || p.unit === "bytes" ? p?.total : undefined;
};

/**
 * How good a download's file is: its picture's size and its sound's bitrate,
 * read from the file once there is one, until then of the formats it takes;
 * before it begins, or where its site says no picture size, `most`, the size it
 * may go up to, unless exact formats were picked. Nothing for one that is over
 * without a file; one that failed may still be tried again.
 */
export const qualityOf = (
  t: Task,
): {
  readonly height?: number | undefined;
  readonly audioBitrate?: number | undefined;
  readonly most?: number;
} => {
  if (t.result?.media !== undefined) return t.result.media;
  const over = t.state._tag === "done" || t.state._tag === "cancelled";
  if (over && !going(t)) return {};
  if (t.kind !== "video" || t.picked?.height !== undefined) return t.picked ?? {};
  const most = exact(t) ? undefined : chosen(t, "quality.height");
  return typeof most === "number" ? { most } : {};
};
const rankOf = (t: Task) => {
  const { height, most, audioBitrate } = qualityOf(t);
  return qualityRank({ height: height ?? most, audioBitrate });
};

/**
 * Orders two tasks, those alike in the order the newest ended first; one
 * without what the order goes by comes last either way. `siteName`: a site's
 * name, as its rows show it.
 */
export const compareTasks = (sort: DoneSort, siteName: (site: string) => string) => {
  // Each site's name once, as wording it takes the time of a hundred comparisons.
  const names = new Map<string, string>();
  const nameOf = (t: Task) => {
    if (t.site === undefined) return undefined;
    const name = names.get(t.site) ?? siteName(t.site);
    names.set(t.site, name);
    return name;
  };
  return (a: Task, b: Task) => {
    const newest = end(b) - end(a);
    const by = <A>(of: (t: Task) => A | undefined, compare: (x: A, y: A) => number) => {
      const [x, y] = [of(a), of(b)];
      return x === undefined || y === undefined
        ? Number(x === undefined) - Number(y === undefined) || newest
        : compare(x, y) || newest;
    };
    const up = (x: number, y: number) => x - y;
    const down = (x: number, y: number) => y - x;
    const back = (x: string, y: string) => compareNames(y, x);
    switch (sort) {
      case "ended":
        return newest;
      case "ended_oldest":
        return -newest;
      case "largest":
        return by(sizeOf, down);
      case "smallest":
        return by(sizeOf, up);
      case "name":
        return compareNames(a.name, b.name) || newest;
      case "name_back":
        return compareNames(b.name, a.name) || newest;
      case "added":
        return Date.parse(b.added.at) - Date.parse(a.added.at) || newest;
      case "added_oldest":
        return Date.parse(a.added.at) - Date.parse(b.added.at) || newest;
      case "site":
        return by(nameOf, compareNames);
      case "site_back":
        return by(nameOf, back);
      case "channel":
        return by(byOf, compareNames);
      case "channel_back":
        return by(byOf, back);
      case "best":
        return by(rankOf, down);
      case "worst":
        return by(rankOf, up);
    }
  };
};

/** The records read in an order, without those that joined since and belong among rows not read yet. */
export const inOrder = (
  { records, ahead }: Pick<Paged<Task>, "records" | "ahead">,
  sort: DoneSort,
  siteName: (site: string) => string,
): ReadonlyArray<Task> => {
  const by = compareTasks(sort, siteName);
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
