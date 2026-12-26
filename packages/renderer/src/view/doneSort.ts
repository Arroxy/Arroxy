// The orders Downloads lists its finished part in, each one of `find`'s or one
// turned around: the core orders the pages, and a download the watch sends
// between two reads takes its place among the rows read by the same rule, or
// waits for its page when it belongs after them.  The table puts each section
// of what is still to come in the same order.  This window remembers the order
// last picked.
import {
  compareNames,
  endedStanding,
  folderHolding,
  liveStanding,
  qualityRank,
  type Standing,
  statusKey,
} from "@arroxy/contract/order";
import type { PageOrder, Paged, Task } from "@/store";
import { keptOf } from "@arroxy/client/status";
import { byOf, chosen, exact, listStatusOf, rowNoticeOf, waitOf } from "./task";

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
  "status",
  "status_back",
  "folder",
  "folder_back",
  "furthest",
  "least",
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
  status: "status",
  status_back: { sort: "status", reverse: true },
  folder: "folder",
  folder_back: { sort: "folder", reverse: true },
  furthest: "progress",
  least: { sort: "progress", reverse: true },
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
 * How a download stands, as the core orders it by `status` once it is over;
 * until then by what its row says it does or waits for.
 */
export const standingOf = (t: Task): Standing | undefined => {
  const { _tag: state } = t.state;
  if ((state === "done" || state === "cancelled") && !going(t))
    return endedStanding({
      cancelled: state === "cancelled",
      files: t.result?.state,
      lacks: rowNoticeOf(t) !== undefined,
    });
  const wait = waitOf(t)?._tag;
  const runs = (...kinds: ReadonlyArray<string>) =>
    t.steps.some((s) => kinds.includes(s.kind) && s.state === "running");
  return liveStanding({
    // Its own task may need the person while its downloads run.
    section: t.section === "needsYou" ? t.section : (t.downloads?.section ?? t.section),
    asks: wait === "question",
    failed: state === "failed",
    does: runs("pass") ? "making" : runs("probe", "entry_probe") ? "lookingUp" : "fetching",
    held: wait === "held",
  });
};

/**
 * Where a download's files are, or a list's downloads' together; until it is
 * over the folder chosen for it, under which a list makes its own.
 */
export const folderOfTask = (t: Task): string | undefined => {
  if (t.downloads?.folder !== undefined) return t.downloads.folder;
  const made = t.outputs.find((o) => o.output === "media" && o.state === "delivered")?.files ?? [];
  const held = folderHolding(made.flatMap((f) => (typeof f === "string" ? [f] : [])));
  if (held !== undefined) return held;
  const over = t.state._tag === "done" || t.state._tag === "cancelled";
  const folder = over && !going(t) ? undefined : chosen(t, "folder");
  return typeof folder === "string" ? folder : undefined;
};

/** How a window words what an order goes by. */
export type OrderWords = {
  /** A site's name, as its rows show it. */
  readonly site: (site: string) => string;
  /** A folder choice as a path, a place by its folder. */
  readonly folder: (choice: string) => string;
  /** How much of a download was here when the order was taken (`progressTaken`). */
  readonly progress: (t: Task) => number | undefined;
};

/**
 * How much of a download is here, from 0 to 1, until it ends: all of it once
 * its files are joined, converted or moved. Of a list, what its bar says with
 * `under`, its downloads still to come. None where that isn't known.
 */
export const progressOf = (t: Task, under: ReadonlyArray<Task> = []): number | undefined => {
  if (t.downloads !== undefined) return going(t) ? listStatusOf(t, under).ratio : undefined;
  if ("ended" in t.state) return undefined;
  const fetches = t.steps.filter((s) => s.kind === "fetch");
  const makes = t.steps.some(
    (s) => (s.kind === "pass" || s.kind === "deliver") && s.state === "running",
  );
  // Its fetch may be over while the rest waits its turn; a cover may be converted before it is.
  if (
    !fetches.some((s) => s.state === "running") &&
    (makes || (fetches.length > 0 && fetches.every((s) => s.state === "done")))
  )
    return 1;
  const kept = keptOf(t);
  const p =
    kept.done !== undefined && kept.size !== undefined
      ? { done: kept.done, total: kept.size }
      : t.steps.find((s) => s.kind === "fetch" && s.progress?.total)?.progress;
  return p?.total ? Math.min(1, (p.done ?? 0) / p.total) : undefined;
};
type Taken = { readonly epoch: number; readonly far: number | undefined };
let taken: { readonly sort: DoneSort; readonly had: ReadonlyMap<string, Taken> } | undefined;
/**
 * `progressOf` as it was when the order by it was picked, `tasks` being all
 * that is still to come then: the order stays as it was taken, since rows that
 * changed places each second would move under the pointer. One that begins
 * later has none, so it moves no other, nor has one tried again since. Kept
 * while the window is open, whatever it shows meanwhile; a window that starts
 * with the order takes it from the first tasks it reads, so none are given
 * until the lists among them are read too.
 */
export const progressTaken = (
  sort: DoneSort,
  tasks: ReadonlyArray<Task>,
): OrderWords["progress"] => {
  if (sort !== "furthest" && sort !== "least") {
    taken = undefined;
    return () => undefined;
  }
  if (taken?.sort !== sort && tasks.length > 0) {
    const under = new Map<string, Array<Task>>();
    for (const t of tasks)
      for (const { task } of t.origin)
        if (task !== undefined && under.get(task)?.push(t) === undefined) under.set(task, [t]);
    const far = (t: Task) => progressOf(t, under.get(t.ref.id));
    taken = {
      sort,
      had: new Map(tasks.map((t) => [t.ref.id, { epoch: t.epoch, far: far(t) }])),
    };
  }
  const had = taken?.sort === sort ? taken.had : undefined;
  return (t) => {
    const was = had?.get(t.ref.id);
    return was?.epoch === t.epoch ? was.far : undefined;
  };
};

/**
 * Orders two tasks, those alike in the order the newest ended first; one
 * without what the order goes by comes last either way.
 */
export const compareTasks = (sort: DoneSort, words: OrderWords) => {
  // Each site's name once, as wording it takes the time of a hundred comparisons.
  const names = new Map<string, string>();
  const nameOf = (t: Task) => {
    if (t.site === undefined) return undefined;
    const name = names.get(t.site) ?? words.site(t.site);
    names.set(t.site, name);
    return name;
  };
  // What takes some work to read of a record, once for each.
  const once = <A>(of: (t: Task) => A) => {
    const had = new Map<Task, A>();
    return (t: Task): A => {
      if (!had.has(t)) had.set(t, of(t));
      return had.get(t) as A;
    };
  };
  const standsAs = once((t) => {
    const stands = standingOf(t);
    return (
      stands && statusKey(stands, t.trouble && "code" in t.trouble ? t.trouble.code : undefined)
    );
  });
  const folderOf = once((t) => {
    const folder = folderOfTask(t);
    return folder === undefined ? undefined : words.folder(folder);
  });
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
      case "status":
        return by(standsAs, compareNames);
      case "status_back":
        return by(standsAs, back);
      case "folder":
        return by(folderOf, compareNames);
      case "folder_back":
        return by(folderOf, back);
      case "furthest":
        return by(words.progress, down);
      case "least":
        return by(words.progress, up);
    }
  };
};

/** The records read in an order, without those that joined since and belong among rows not read yet. */
export const inOrder = (
  { records, ahead }: Pick<Paged<Task>, "records" | "ahead">,
  sort: DoneSort,
  words: OrderWords,
): ReadonlyArray<Task> => {
  const by = compareTasks(sort, words);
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
