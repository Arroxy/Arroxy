// The rows Downloads shows, worked out from the tasks the window read: the
// sections of what is still to come, a list as one row in each it stands in,
// and below them the finished part, whose rows the core gives, by the day each
// ended. The cards and the table draw the same rows.
import type { ReactNode } from "react";
import type { Action, Task } from "@/store";
import {
  all,
  choose,
  follow,
  type How,
  isPicked,
  type Row as RowKey,
  type Selection,
  stillWhole,
} from "./selection";
import { sections } from "./task";

/** A group of rows under its heading: a section of what is still to come, or a day of the finished part. */
export type Group = {
  readonly key: string;
  readonly label: string;
  /** Its tasks as shown, in order. */
  readonly tasks: ReadonlyArray<Task>;
  readonly warn?: boolean;
  /** The count beside its heading, when not its tasks'; null for none, where the tasks read so far aren't all of it. */
  readonly count?: number | null | undefined;
  /** Beside the count, such as the group's Clear. */
  readonly extra?: ReactNode | undefined;
  /** Reads the group's next page, as `Paged`'s does; called once its end is near the view. */
  readonly more?: (() => void) | undefined;
  /** Its heading names the day its tasks ended, so each row says the time of day and the site. */
  readonly byDay?: boolean;
  /** It has no heading, so each row says the day and time it ended. */
  readonly dated?: boolean;
  /** Its tasks are in order of size, so each row says all its files' size, as the order counts it. */
  readonly bySize?: boolean;
  /** The site its rows came from is named elsewhere, so they leave it out. */
  readonly omitSite?: boolean;
  /** The troubles the core counts among its tasks, each folding its tasks into one row. */
  readonly troubles?: ReadonlyArray<Trouble> | undefined;
  /**
   * The lists whose one row stands in the group, each for all of its
   * downloads still to come, whatever their sections; without it, a list
   * has a row in each group its downloads are in.
   */
  readonly lists?: ReadonlyArray<WholeList> | undefined;
  /**
   * It is of the finished part, whose rows the core gives (`finishedRow`): each
   * of its tasks is one, a list's task the whole list's.
   */
  readonly finished?: boolean;
  /** Its rows in this order, a list's by its own record and its downloads under it, as a table sorts them; troubles stay first. */
  readonly order?: ((a: Task, b: Task) => number) | undefined;
  /** Some of its tasks may still come, so a list's row doesn't say how many of it need the user. */
  readonly coming?: boolean;
};

/**
 * A list Downloads shows as one row: its task's id, the section its row
 * stands in, and its downloads that haven't ended, its own task among them
 * until it ends.
 */
export type WholeList = {
  readonly id: string;
  readonly section: string;
  readonly tasks: ReadonlyArray<Task>;
};

/**
 * A trouble the core counts in a group (the queue's record's `troubles`),
 * shown as one row while 2 or more of its tasks show: the group's tasks
 * whose own record carries its trouble, in the group's order; its count;
 * when the soonest of its holds lifts; the reason they all give for a sign-in;
 * and the actions on its set, each
 * reaching all of it, none until that set is read.
 */
export type Trouble = {
  /** Unique in the list and the same across reads, which keeps it open. */
  readonly key: string;
  readonly count: number;
  /** More of its tasks may still come, so its row says no count and offers nothing yet. */
  readonly coming?: boolean;
  readonly until?: string | undefined;
  readonly why?: string | undefined;
  readonly tasks: ReadonlyArray<Task>;
  readonly actions: ReadonlyArray<Action>;
};

/**
 * A row: one task; a list's entries in one group, which follow it while
 * open, `listTask` being the list's task, which its details show, and `head`
 * that task's record once it has come; or a trouble's tasks in one group,
 * which follow it while open.
 */
export type DownloadRow = RowKey &
  (
    | {
        readonly task: Task;
        /** The list it came from, where its row names it. */
        readonly from?: Task;
        readonly nested?: boolean;
        /** Under its trouble's row, which has the fixes for all of them. */
        readonly folded?: boolean;
        readonly listTask?: undefined;
        readonly section?: undefined;
        readonly trouble?: undefined;
      }
    | {
        readonly task?: undefined;
        readonly listTask: string;
        readonly head?: Task;
        readonly kids: ReadonlyArray<Task>;
        /**
         * One row for the whole list, not for its downloads in one group;
         * what of it needs the user, which stands for itself in Needs you.
         */
        readonly whole?: ReadonlyArray<Task>;
        /** The section that one row stands in; none in the finished part. */
        readonly section?: string;
        /** Its list's row in the finished part. */
        readonly over?: true;
        readonly trouble?: undefined;
      }
    | {
        readonly task?: undefined;
        readonly listTask?: undefined;
        readonly section?: undefined;
        readonly trouble: Trouble;
        /** The one list all its tasks came from, where its row names it. */
        readonly from?: Task;
        readonly kids: ReadonlyArray<Task>;
      }
  );

/**
 * The lists `tasks` hold, each with what its one row stands for: its
 * downloads and its own task that haven't ended and don't need the user,
 * those of a list in it too, the outermost being the link that was added.
 * `known`: where a list's own record is, which says the row's section.
 * `reading`: whether a list's record is still on its way. Until the record is
 * here and names a section, as in the moment its first download starts, the row
 * stands in the first section that holds one of its downloads, so a pick, the
 * focus and an open list stay on it.
 */
export const wholeListsOf = (
  tasks: ReadonlyArray<Task>,
  known: ReadonlyArray<Task>,
  reading: (list: string) => boolean,
): ReadonlyArray<WholeList> => {
  const by = new Map<string, Array<Task>>();
  const heads = new Map<string, Task>(known.map((t) => [t.ref.id, t]));
  for (const t of tasks) {
    const id = t.origin[0]?.task ?? (t.downloads === undefined ? undefined : t.ref.id);
    if (id === undefined || t.section === "needsYou") continue;
    if (!heads.has(id) && !reading(id)) continue;
    const of = by.get(id);
    if (of) of.push(t);
    else by.set(id, [t]);
  }
  return [...by].map(([id, of]) => ({
    id,
    section:
      heads.get(id)?.downloads?.section ??
      sections.find((g) => of.some((t) => t.section === g)) ??
      of[0]!.section!,
    tasks: of,
  }));
};
/** The tasks of `shown` whose row stands in a section: a list's all in its row's. */
export const placedIn = (shown: ReadonlyArray<Task>, wholes: ReadonlyArray<WholeList>) => {
  const at = new Map(wholes.flatMap((l) => l.tasks.map((t) => [t.ref.id, l.section] as const)));
  return (g: string) => shown.filter((t) => (at.get(t.ref.id) ?? t.section) === g);
};
/** How many rows and folded downloads a section holds, a list counted once. */
export const countOf = (here: ReadonlyArray<Task>, wholes: ReadonlyArray<WholeList>) => {
  const inList = new Map(wholes.flatMap((l) => l.tasks.map((t) => [t.ref.id, l.id] as const)));
  return new Set(here.map((t) => inList.get(t.ref.id) ?? t.ref.id)).size;
};
/**
 * How many rows still to come each site or kind leaves in these sections, a list
 * counted once for each its downloads have, finished ones too (`done`: the pairs of a
 * list and a value that occur). `tasks`: those that every other pick leaves.
 */
export const rowsBy = (
  by: "site" | "kind",
  tasks: ReadonlyArray<Task>,
  wholes: ReadonlyArray<WholeList>,
  sections: ReadonlyArray<string>,
  done: ReadonlyArray<{ readonly list: string; readonly value: string }>,
): ReadonlyMap<string, number> => {
  const rows = new Map<string, Set<string>>();
  const add = (value: string, row: string) =>
    rows.set(value, (rows.get(value) ?? new Set()).add(row));
  const inList = new Map(wholes.flatMap((l) => l.tasks.map((t) => [t.ref.id, l.id] as const)));
  const placed = placedIn(tasks, wholes);
  for (const g of sections)
    for (const t of placed(g)) {
      const value = t[by];
      if (value !== undefined) add(value, inList.get(t.ref.id) ?? t.ref.id);
    }
  const shown = new Set(wholes.filter((l) => sections.includes(l.section)).map((l) => l.id));
  for (const { list, value } of done) if (shown.has(list)) add(value, list);
  return new Map([...rows].map(([value, of]) => [value, of.size]));
};

/**
 * A group's rows. `all`: the tasks the screen read, where a list's row finds
 * its head; `expanded`: the keys of the rows open; `ended`: what the open
 * lists have in the finished part.
 */
export function rowsOf(
  {
    key: group,
    tasks: list,
    troubles = [],
    lists,
    finished = false,
    order,
    coming = false,
  }: Pick<Group, "key" | "tasks" | "troubles" | "lists" | "finished" | "order" | "coming">,
  all: ReadonlyArray<Task>,
  expanded: ReadonlySet<string>,
  ended: ReadonlyArray<Task> = [],
): DownloadRow[] {
  if (finished) return list.flatMap((t) => finishedRow(t, expanded, ended));
  const out: DownloadRow[] = [];
  const byId = new Map<string, Task>(all.map((t) => [t.ref.id, t] as const));
  // What needs the user, by the list that was added for it, itself among them.
  const needing = new Map<string, Array<Task>>();
  for (const t of coming ? [] : all) {
    if (t.section !== "needsYou") continue;
    const id = t.origin[0]?.task ?? t.ref.id;
    const of = needing.get(id);
    if (of) of.push(t);
    else needing.set(id, [t]);
  }
  // Each list's one row stands where its first task in the group would.
  const wholes = new Map((lists ?? []).flatMap((l) => l.tasks.map((t) => [t.ref.id, l] as const)));
  const placed = new Set<string>();
  // The one list `of` all came from, where a list's one row leaves them out:
  // their rows name it, so a person looking for the list finds them.
  const listNamed = (of: ReadonlyArray<Task>): { readonly from?: Task } => {
    const id = lists === undefined ? undefined : of[0]?.origin[0]?.task;
    const from =
      id !== undefined && of.every((k) => k.origin[0]?.task === id) ? byId.get(id) : undefined;
    return from === undefined ? {} : { from };
  };
  // Each trouble 2 or more of whose tasks show folds them, first in the
  // group, in the core's order; one shown alone stays its own row.
  const folded = new Set<string>();
  for (const tr of troubles) {
    const ids = new Set(tr.tasks.map((t) => t.ref.id));
    const kids = list.filter(
      (t) => ids.has(t.ref.id) && !folded.has(t.ref.id) && !wholes.has(t.ref.id),
    );
    if (tr.count < 2 || kids.length < 2) continue;
    for (const k of kids) folded.add(k.ref.id);
    // A list's row says its own trouble, so the trouble's counts the rest.
    const trouble = lists === undefined ? tr : { ...tr, count: kids.length };
    out.push({
      key: tr.key,
      ids: kids.map((k) => k.ref.id),
      trouble,
      kids,
      ...listNamed(kids),
    });
    if (expanded.has(tr.key))
      for (const k of kids)
        out.push({
          key: k.ref.id,
          ids: [k.ref.id],
          task: k,
          nested: true,
          folded: true,
          ...listNamed([k]),
        });
  }
  const seen = new Set<string>();
  for (const t of list) {
    if (folded.has(t.ref.id)) continue;
    const whole = wholes.get(t.ref.id);
    if (whole !== undefined) {
      if (placed.has(whole.id)) continue;
      placed.add(whole.id);
      const key = `list:${whole.id}`;
      const head = byId.get(whole.id);
      const kids = whole.tasks.filter((k) => k.ref.id !== whole.id);
      out.push({
        key,
        ids: whole.tasks.map((k) => k.ref.id),
        kids,
        listTask: whole.id,
        section: whole.section,
        whole: needing.get(whole.id) ?? [],
        ...(head ? { head } : {}),
      });
      // Open: what is still to come, those that run first, then as the list
      // orders them, and what finished after it, the latest first.
      if (expanded.has(key))
        for (const k of [
          ...kids.toSorted(byComing),
          ...underList(ended, whole.id).filter(
            (f) => f.origin[0]?.task === whole.id && f.state._tag === "done",
          ),
        ])
          out.push({ key: k.ref.id, ids: [k.ref.id], task: k, nested: true });
      continue;
    }
    // In Downloads a video of a list that needs the user stands for itself,
    // naming its list.  The rest of a list with no row of its own, as one
    // whose task was removed, share a row in each group.
    const from =
      lists === undefined || t.section !== "needsYou" ? t.origin.at(-1)?.task : undefined;
    if (!from) {
      out.push({ key: t.ref.id, ids: [t.ref.id], task: t, ...listNamed([t]) });
      continue;
    }
    if (seen.has(from)) continue;
    seen.add(from);
    const kids = list.filter((k) => k.origin.at(-1)?.task === from && !folded.has(k.ref.id));
    // A list may have rows in several groups, one per group.
    const key = `list:${group}:${from}`;
    const head = byId.get(from);
    out.push({
      key,
      ids: kids.map((k) => k.ref.id),
      kids,
      listTask: from,
      ...(head ? { head } : {}),
    });
    if (expanded.has(key))
      for (const k of kids) out.push({ key: k.ref.id, ids: [k.ref.id], task: k, nested: true });
  }
  return order === undefined ? out : sorted(out, order);
}

/** Rows in an order of their records, those nested under one going with it. */
const sorted = (
  rows: ReadonlyArray<DownloadRow>,
  by: (a: Task, b: Task) => number,
): DownloadRow[] => {
  const blocks: Array<Array<DownloadRow>> = [];
  for (const r of rows)
    if (r.task !== undefined && r.nested) blocks.at(-1)?.push(r);
    else blocks.push([r]);
  const recordOf = ([r]: ReadonlyArray<DownloadRow>) =>
    r === undefined || r.trouble !== undefined
      ? undefined
      : (r.task ?? (r.listTask === undefined ? undefined : (r.head ?? r.kids[0])));
  return blocks
    .toSorted((a, b) => {
      const [x, y] = [recordOf(a), recordOf(b)];
      return x && y ? by(x, y) : Number(x !== undefined) - Number(y !== undefined);
    })
    .flat();
};

/** Whether a record is a list's task its downloads stand for, whose row in the finished part is the list's. */
export const standsForList = (t: Task) => t.section === undefined && t.downloads !== undefined;

/**
 * `ended` by every list a download came from, since the outermost may be one whose task was
 * removed, the last to end first. Kept for the array, which every row of one drawing reads.
 */
const underLists = new WeakMap<ReadonlyArray<Task>, ReadonlyMap<string, ReadonlyArray<Task>>>();
const underList = (ended: ReadonlyArray<Task>, list: string): ReadonlyArray<Task> => {
  let by = underLists.get(ended);
  if (by === undefined) {
    const lists = new Map<string, Array<Task>>();
    for (const t of ended.toSorted(lastEnded))
      for (const id of new Set(t.origin.map((o) => o.task))) {
        if (id === undefined) continue;
        const of = lists.get(id);
        if (of) of.push(t);
        else lists.set(id, [t]);
      }
    underLists.set(ended, (by = lists));
  }
  return by.get(list) ?? [];
};

const finishedRow = (
  t: Task,
  expanded: ReadonlySet<string>,
  ended: ReadonlyArray<Task>,
): ReadonlyArray<DownloadRow> => {
  if (!standsForList(t)) return [{ key: t.ref.id, ids: [t.ref.id], task: t }];
  const key = `list:${t.ref.id}`;
  const kids = underList(ended, t.ref.id);
  return [
    { key, ids: [t.ref.id], kids, listTask: t.ref.id, head: t, over: true },
    ...(expanded.has(key)
      ? kids.map((k) => ({ key: k.ref.id, ids: [k.ref.id], task: k, nested: true }))
      : []),
  ];
};

/**
 * The open finished lists among `rows`: the row's key, its list's id, and the ids of the
 * downloads under it. A finished list's row stands for all its downloads the screen shows, so
 * while it is picked they are too: a selection holds the row alone, `withUnder` adds them
 * where it is drawn or acted on, and `pickAmong` and `allAmong` keep it so. What Remove or
 * Move to trash takes is then what looks picked, as downloads come, go or are filtered.
 */
const openLists = (rows: ReadonlyArray<DownloadRow>) => {
  const lists: Array<{ readonly key: string; readonly id: string; readonly under: string[] }> = [];
  let at: string[] | undefined;
  for (const r of rows) {
    if (r.task !== undefined && r.nested) {
      at?.push(r.task.ref.id);
      continue;
    }
    at = undefined;
    if (r.listTask === undefined || !r.over) continue;
    at = [];
    lists.push({ key: r.key, id: r.listTask, under: at });
  }
  return lists;
};

/** The selection as it looks and acts: the downloads under a picked finished list's row with it. */
export const withUnder = (s: Selection, rows: ReadonlyArray<DownloadRow>): Selection => {
  const under = openLists(rows).flatMap((l) => (s.picked.has(l.id) ? l.under : []));
  return under.length === 0 ? s : { ...s, picked: new Set([...s.picked, ...under]) };
};

const without = (ids: ReadonlySet<string>, gone: ReadonlySet<string>) =>
  new Set([...ids].filter((id) => !gone.has(id)));

/**
 * What a selection holds as a person counts it, by id: an open finished list's row is no
 * download beside those picked under it; a closed one's is one, whatever else is picked of
 * that list.
 */
export const countedOf = (s: Selection, rows: ReadonlyArray<DownloadRow>): ReadonlySet<string> =>
  without(
    s.picked,
    new Set(openLists(rows).flatMap((l) => (l.under.some((id) => s.picked.has(id)) ? [l.id] : []))),
  );

/**
 * `choose` on a selection as `withUnder` gives it. A download unpicked under a picked
 * list's row leaves the others picked, without the row; a range that ends among them takes
 * those it covers, one that ends on the row them all. Unpicking the row unpicks them all.
 */
export const pickAmong = (
  s: Selection,
  rows: ReadonlyArray<DownloadRow>,
  key: string,
  how: How,
  from?: string,
): Selection => {
  const next = choose(s, rows, key, how, from);
  const gone = new Set<string>();
  // What a range adds to keeps the downloads picked before it, for when it shrinks again.
  const goneBase = how === "range" ? new Set<string>() : gone;
  for (const l of openLists(rows)) {
    const some = l.under.some((id) => next.picked.has(id));
    const apart =
      how === "toggle"
        ? l.under.includes(key)
        : some &&
          l.key !== key &&
          !next.base.has(l.id) &&
          !l.under.every((id) => next.picked.has(id));
    if (apart) gone.add(l.id);
    else if (next.picked.has(l.id) || l.key === key)
      for (const id of l.under) {
        gone.add(id);
        if (next.base.has(l.id)) goneBase.add(id);
      }
  }
  return { ...next, picked: without(next.picked, gone), base: without(next.base, goneBase) };
};

/** `all`, each finished list's row standing for the downloads under it. */
export const allAmong = (
  s: Selection,
  rows: ReadonlyArray<DownloadRow>,
  coming?: string,
): Selection => {
  const every = all(s, rows, coming);
  const under = new Set(openLists(rows).flatMap((l) => l.under));
  return { ...every, picked: without(every.picked, under), base: without(every.base, under) };
};

/** Whether a key is a list's one row, which may be missing: as it moves to the finished part, or under a filter. */
const isOneRow = (key: string) =>
  key.startsWith("list:") && !sections.some((g) => key.startsWith(`list:${g}:`));

/**
 * `s` as the rows now stand. A row picked whole gains what joined it, as
 * `follow` says; then what no person sees to be picked goes: what is in a
 * closed row, a list's or a trouble's, unless that row is picked and stands
 * for it, a list's own task while its row isn't picked, and a list's cancelled
 * download, which has no row while the list goes on. A pick a filter hides
 * stays, as the bar says so, and so does one whose open row is still being
 * read. A closed row that shows as picked is picked whole from then on, but not
 * a list's one row by its downloads alone: it holds only those still to come,
 * and would stand for all of them once it finishes. So they go as it finishes,
 * or as another joins them. One no longer picked whole, or gone, but for a
 * list's one row, is forgotten, so nothing that went comes back. A row a plain
 * pick took alone is `follow`'s to keep.
 *
 * `every`: as `follow` takes it; `open`: the keys of the rows open, or not
 * known yet to be closed; `tasks`: where the picked ones' records are. `s`
 * itself when nothing changes, as its answer given back does.
 */
export const inSight = (
  s: Selection,
  rows: ReadonlyArray<DownloadRow>,
  every: ReadonlyArray<DownloadRow>,
  open: ReadonlySet<string>,
  tasks: ReadonlyArray<Task>,
): Selection => {
  if (s.whole !== undefined || (s.picked.size === 0 && s.base.size === 0)) return s;
  const grown = follow(s, every);
  const shown = new Set<string>();
  const folded = new Set<string>();
  const whole = new Set(s.rows);
  // The lists with one row for all of them: what finished has no other row.
  const lists = new Map<string, { readonly closed: boolean; readonly going: boolean }>();
  for (const r of rows) {
    const closed = r.task === undefined && !open.has(r.key);
    const oneRow = r.listTask !== undefined && (r.over || r.section !== undefined);
    if (oneRow) lists.set(r.listTask, { closed, going: !r.over });
    const picked = isPicked(grown, r);
    if (closed && picked && (!oneRow || grown.picked.has(r.listTask))) whole.add(r.key);
    if (r.task !== undefined || picked) for (const id of r.ids) shown.add(id);
    else if (closed) for (const id of r.ids) folded.add(id);
  }
  for (const t of lists.size === 0 ? [] : tasks)
    if (
      t.section !== "needsYou" &&
      (lists.has(t.ref.id) ||
        t.origin.some((o) => o.task && lists.get(o.task)?.closed) ||
        (lists.get(t.origin[0]?.task ?? "")?.going && t.state._tag === "cancelled"))
    )
      folded.add(t.ref.id);
  const gone = new Set(
    [...grown.picked, ...grown.base].filter((id) => folded.has(id) && !shown.has(id)),
  );
  const left =
    gone.size === 0
      ? grown
      : { ...grown, picked: without(grown.picked, gone), base: without(grown.base, gone) };
  if (whole.size === 0) return left;
  const now = new Set(stillWhole({ ...left, rows: whole }, every).rows);
  const there = new Set(every.map((r) => r.key));
  for (const key of whole) if (!there.has(key) && isOneRow(key)) now.add(key);
  const same = now.size === (s.rows?.size ?? 0) && [...now].every((key) => s.rows?.has(key));
  return same ? left : { ...left, rows: now };
};

/**
 * How many videos Find shows by itself under the finished lists they are in: as many as
 * one page holds, so a letter that matches thousands opens nothing.
 */
const FOUND = 100;

const namedBy = (list: Task, words: string) =>
  list.name.toLowerCase().includes(words.toLowerCase());
/**
 * The keys of the finished lists Find opens, first to last while their matches fit in
 * `FOUND` together, so what matched is named. One whose own title has the words stays
 * closed, as that says why it shows, and every video in it matches by it. `counts`: how many downloads of each list match, by its id.
 */
export const openedByFind = (
  lists: ReadonlyArray<Task>,
  words: string,
  counts: ReadonlyMap<string, number>,
): ReadonlySet<string> => {
  const open = new Set<string>();
  let room = FOUND;
  for (const t of lists) {
    const n = counts.get(t.ref.id) ?? 0;
    if (n === 0 || n > room || namedBy(t, words)) continue;
    room -= n;
    open.add(`list:${t.ref.id}`);
  }
  return open;
};

/**
 * The keys of the finished lists Find's words don't account for yet: their rows
 * are from the words before, or `counts` is still on its way, so whether they
 * are open isn't known.
 */
export const unsettledByFind = (
  lists: ReadonlyArray<Task>,
  words: string,
  counts: ReadonlyMap<string, number>,
): ReadonlyArray<string> =>
  lists.flatMap((t) => (counts.get(t.ref.id) || namedBy(t, words) ? [] : [`list:${t.ref.id}`]));

/**
 * Orders a list's downloads still to come: those that run first, then by their places in it, a
 * nested list's within that list's own.  A paused one keeps its place: were it below those in
 * line, a pause of thousands, told one by one, would run them all past whoever looks.
 */
const byComing = (a: Task, b: Task) => {
  const placed = (t: Task) => t.origin.map((o) => o.numbers.place ?? Number.MAX_SAFE_INTEGER);
  const [x, y] = [placed(a), placed(b)];
  const at = x.findIndex((n, i) => n !== y[i]);
  return (
    Number(b.section === "downloading") - Number(a.section === "downloading") ||
    (at < 0 ? x.length - y.length : x[at]! - (y[at] ?? 0))
  );
};

const endOf = (t: Task) => ("ended" in t.state ? t.state.ended : "");
const lastEnded = (a: Task, b: Task) => {
  const [x, y] = [endOf(a), endOf(b)];
  return x === y ? 0 : x < y ? 1 : -1;
};

/**
 * Whether a record still stands in the finished part, read before the core's
 * set says it left, as a download tried again a moment ago has.
 */
export const isOver = (t: Task) =>
  (t.state._tag === "done" || t.state._tag === "cancelled") &&
  (t.section === "done" || standsForList(t)) &&
  t.downloads?.section === undefined;

/** A day of the finished part: when its first row ended, and its rows in order. */
export type Day = { readonly key: string; readonly at: Date; readonly tasks: ReadonlyArray<Task> };

/** A day on this computer's calendar, as a key. */
export const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;

/** `ordered` rows of the finished part by the day each ended, the days in the order of their first. */
export const daysOf = (ordered: ReadonlyArray<Task>): ReadonlyArray<Day> => {
  const out = new Map<string, { at: Date; tasks: Array<Task> }>();
  for (const t of ordered) {
    const end = endOf(t);
    if (end === "") continue;
    const at = new Date(end);
    const day = out.get(dayKey(at));
    if (day) day.tasks.push(t);
    else out.set(dayKey(at), { at, tasks: [t] });
  }
  return [...out].map(([key, d]) => ({ key, ...d }));
};
