// A list of downloads as Downloads and Done show them: rows in groups,
// the tasks a list added kept together under the list's row, picked one or
// several at a time, with a bar for what a selection can do. Every button
// is an action the core sent, on a task or on a set of them; one marked
// `confirm` asks first, unless the person turned that question off.
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { ChevronDown, FileX, MoreHorizontal, X, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  StatusBar,
  Thumb,
  ToneIcon,
  useCountLine,
  useListLine,
  useStatusText,
} from "@/components/task-bits";
import { Hinted, isCut } from "@/components/hint";
import { keysText } from "@/components/shortcut";
import { keysOf, useArea, useCommand } from "@/commands/dispatch";
import { ariaKeys, type Keys } from "@/commands/keys";
import { NoticeIcon } from "@/components/notice";
import {
  ListGrid,
  howOf,
  rowKeyOf,
  rowOf,
  useDoubleClick,
  useListRow,
} from "@/components/list-grid";
import { OnSight } from "@/components/on-sight";
import {
  type Action,
  type Result,
  type Task,
  useListName,
  useNamedTasks,
  usePaged,
  useSetActions,
  useStore,
} from "@/store";
import { useText } from "@/i18n";
import { useActionText, useListActions, useOpenFile } from "@/view/action";
import { placeActions, type Placing, shownActions } from "@/view/bar";
import { heldWhy, isHeld } from "@/view/held";
import { escapeIsFree } from "@/components/pane";
import { columnOfRows } from "@/components/page";
import { cn } from "@/lib/utils";
import {
  type Row as ListRowKey,
  type How,
  type Selection,
  all as allOf,
  choose,
  follow,
  hidden,
  isPicked,
  none,
  prune,
} from "@/view/selection";
import {
  byOf,
  fetchParts,
  filesGone,
  hasTitle,
  listRowStatusOf,
  listStatusOf,
  overDownloads,
  questionOf,
  rowNoticeOf,
  statusOf,
  titleOf,
  troubleFixes,
  troubleStatus,
  untilApart,
} from "@/view/task";
import { CodedText, OneLine, pathCut, StatusLine, TaskTitle } from "@/components/coded";
import { siteLinkOf } from "@/view/link";
import { useActionPane } from "@/view/nav";
import { ActionIcon, actionIcons } from "@/components/action-icon";
import { fileActions } from "@/view/fileActions";
import { type Run, useAsked, useRunner } from "@/view/run";

/** The action as if on one thing, so its label names no count. */
export const unreached = (a: Action): Action => {
  const { reach, ...one } = a;
  void reach;
  return one;
};

const RunCtx = createContext<Run>(() => undefined);
/**
 * A row's ⋯ menu for a right click: `none` while that would hold nothing, and
 * `kept` when it stays the row's own in a bulk selection the row is in.
 */
type RowsMenu = "none" | "own" | "kept";
/** A menu of the list: a row's, or what a bulk selection can do. */
type ListMenu = {
  /** The row whose menu it is, by key; none for the selection's. */
  readonly of: string | undefined;
  /** Where a right click asked for it and on which row; none when its ⋯ button opened it. */
  readonly at?: { readonly x: number; readonly y: number; readonly row: string };
  /** False while it closes, which it does where it was open. */
  readonly open: boolean;
};
/**
 * The list's one open menu, kept above the rows: a row that moves to another
 * section is drawn anew there, and its menu opens again with it. `ask` opens
 * the one a right click on a row asks for (`useTaskList`).
 */
const MenuCtx = createContext<{
  readonly menu: ListMenu | undefined;
  readonly setMenu: (menu: ListMenu) => void;
  readonly ask: (at: NonNullable<ListMenu["at"]>, menu: RowsMenu) => void;
  /** Puts a menu a right click asked for at the pointer, and focus back on its row as it closes. */
  readonly place: (
    at: ListMenu["at"],
  ) => Partial<React.ComponentProps<typeof DropdownMenuContent>> | undefined;
  /** The Remove each drawn row's own menu holds, by the row's key, for the key that runs it. */
  readonly removes: Map<string, Action>;
}>({
  menu: undefined,
  setMenu: () => {},
  ask: () => {},
  place: () => undefined,
  removes: new Map(),
});
const useRun = () => useContext(RunCtx);
/** What measures a drawn row's height for the grid's virtualizer, by its `data-index`. */
const MeasureCtx = createContext<((el: HTMLElement | null) => void) | undefined>(undefined);
/** The list's long-press on a row (`useTaskList`'s `press`). */
const PressCtx = createContext<(key: string) => void>(() => undefined);

/** A group of rows under its heading, such as a section of the queue or a day of Done. */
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
  /** Reads the group's next page once its end is in view. */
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
 * when the soonest of its holds lifts; and the actions on its set, each
 * reaching all of it, none until that set is read.
 */
export type Trouble = {
  /** Unique in the list and the same across reads, which keeps it open. */
  readonly key: string;
  readonly count: number;
  readonly until?: string | undefined;
  readonly tasks: ReadonlyArray<Task>;
  readonly actions: ReadonlyArray<Action>;
};

/**
 * A row: one task; a list's entries in one group, which follow it while
 * open, `listTask` being the list's task, which its details show, and `head`
 * that task's record once it has come; or a trouble's tasks in one group,
 * which follow it while open.
 */
type QRow = ListRowKey &
  (
    | {
        readonly task: Task;
        /** The list it came from, where its row names it. */
        readonly from?: Task;
        readonly nested?: boolean;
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
        /** The section that one row stands in. */
        readonly section?: string;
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

// The troubles open now, kept for the window's life, so a trouble opened
// stays open as its rows change, Downloads is left and shown again, or a
// Find unfolds it for a while.
const openTroubles = new Set<string>();

function rowsOf(
  group: string,
  list: ReadonlyArray<Task>,
  all: ReadonlyArray<Task>,
  expanded: ReadonlySet<string>,
  troubles: ReadonlyArray<Trouble> = [],
  lists?: ReadonlyArray<WholeList>,
  finished: ReadonlyArray<Task> = [],
): QRow[] {
  const out: QRow[] = [];
  // Each list's one row stands where its first task in the group would.
  const wholes = new Map((lists ?? []).flatMap((l) => l.tasks.map((t) => [t.ref.id, l] as const)));
  const placed = new Set<string>();
  // The one list `of` all came from, where a list's one row leaves them out:
  // their rows name it, so a person looking for the list finds them.
  const listNamed = (of: ReadonlyArray<Task>): { readonly from?: Task } => {
    const id = lists === undefined ? undefined : of[0]?.origin[0]?.task;
    const from =
      id !== undefined && of.every((k) => k.origin[0]?.task === id)
        ? all.find((k) => k.ref.id === id)
        : undefined;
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
      const head = all.find((k) => k.ref.id === whole.id);
      const kids = whole.tasks.filter((k) => k.ref.id !== whole.id);
      out.push({
        key,
        ids: whole.tasks.map((k) => k.ref.id),
        kids,
        listTask: whole.id,
        section: whole.section,
        whole: all.filter(
          (k) =>
            k.section === "needsYou" && (k.origin[0]?.task === whole.id || k.ref.id === whole.id),
        ),
        ...(head ? { head } : {}),
      });
      // Open: what is still to come, those that run first, then as the list
      // orders them, and what finished after it, the latest first.
      if (expanded.has(key))
        for (const k of [
          ...kids.toSorted(byComing),
          ...finished
            .filter((f) => f.origin[0]?.task === whole.id)
            .toSorted((a, b) => endOf(b).localeCompare(endOf(a))),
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
    const head = all.find((k) => k.ref.id === from);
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
  return out;
}

const comingOrder = ["downloading", "inLine", "paused"];
/** Orders a list's downloads still to come: by section, then by their places in it, a nested list's within that list's own. */
const byComing = (a: Task, b: Task) => {
  const placed = (t: Task) => t.origin.map((o) => o.numbers.place ?? Number.MAX_SAFE_INTEGER);
  const [x, y] = [placed(a), placed(b)];
  const at = x.findIndex((n, i) => n !== y[i]);
  return (
    comingOrder.indexOf(a.section ?? "") - comingOrder.indexOf(b.section ?? "") ||
    (at < 0 ? x.length - y.length : x[at]! - (y[at] ?? 0))
  );
};

const endOf = (t: Task) => ("ended" in t.state ? t.state.ended : "");

const same = (ids: ReadonlyArray<string>, set: ReadonlySet<string>) =>
  ids.length === set.size && ids.every((id) => set.has(id));

const flip = (set: ReadonlySet<string>, key: string) => {
  const n = new Set(set);
  if (!n.delete(key)) n.add(key);
  return n;
};

/**
 * The rows of `groups`, what is picked among them, and how actions on them
 * run. `every`: each group's rows a filter or search hides too, so a row
 * picked whole keeps its pick while hidden; `all`: the tasks the screen
 * read, where a list's row finds its head. A pick `all` doesn't hold, such
 * as one a filter the core applies hides, is kept while the core still
 * has its task. Render `dialog`, which asks before an action that asks first.
 */
export function useTaskList({
  groups,
  every = groups,
  all,
  selected,
  onSelect,
}: {
  groups: ReadonlyArray<Group>;
  every?: ReadonlyArray<{
    readonly key: string;
    readonly tasks: ReadonlyArray<Task>;
    readonly troubles?: ReadonlyArray<Trouble> | undefined;
    readonly lists?: ReadonlyArray<WholeList> | undefined;
  }>;
  all: ReadonlyArray<Task>;
  selected: string | undefined;
  /** Opens a task's details, or none; `through`: the tasks they step through. */
  onSelect: (id: string | undefined, through?: ReadonlyArray<string>) => void;
}) {
  const [chosen, setSel] = useState<Selection>(none);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set(openTroubles));
  const read = new Set<string>(all.map((t) => t.ref.id));
  // The picks and the lists' heads `all` doesn't hold, read by id.
  const elsewhere = useNamedTasks({
    ids: [
      ...[...chosen.picked].filter((id) => !read.has(id)),
      ...all.flatMap((t) => {
        const head = t.origin.at(-1)?.task;
        return head !== undefined && !read.has(head) ? [head] : [];
      }),
    ],
  });
  // What each open list's one row has finished, which left Downloads: read
  // from the core, and from the window's own tasks, which hold a download as
  // it finishes, before that read does, so its row is never without it.
  const { tasks: live } = useStore();
  const openLists = [
    ...new Set(
      groups.flatMap((g) =>
        (g.lists ?? []).flatMap((l) => (expanded.has(`list:${l.id}`) ? [l.id] : [])),
      ),
    ),
  ];
  const paged = usePaged<Task>(
    openLists.length > 0
      ? { _tag: "task", where: { origin: openLists.sort(), state: ["done"], listTask: false } }
      : undefined,
    "added",
    1000,
  )?.records;
  const finished = [
    ...new Map(
      [
        ...(paged ?? []),
        ...live.filter(
          (t) =>
            t.state._tag === "done" &&
            !t.summary?.list &&
            openLists.includes(t.origin[0]?.task ?? ""),
        ),
      ].map((t) => [t.ref.id, t] as const),
    ).values(),
  ].filter((t) => !read.has(t.ref.id));
  const known = [
    ...all,
    ...finished,
    ...elsewhere.tasks.filter(
      (t) => !read.has(t.ref.id) && !finished.some((f) => f.ref.id === t.ref.id),
    ),
  ];
  const shown = groups.map((g) => ({
    ...g,
    rows: rowsOf(g.key, g.tasks, known, expanded, g.troubles, g.lists, finished),
  }));
  const rows = shown.flatMap((g) => g.rows);
  const everyRow = every.flatMap((g) =>
    rowsOf(g.key, g.tasks, known, expanded, g.troubles, g.lists, finished),
  );
  const kept = prune(chosen, (id) => !elsewhere.complete || known.some((t) => t.ref.id === id));
  // A pick the core no longer has goes for good, so a later read can't bring it back.
  useEffect(() => {
    if (kept !== chosen) setSel(kept);
  }, [kept, chosen]);
  const sel = follow(kept, everyRow);
  // Whether a selection is just what the details show: that task, or the
  // entries of the list's row whose task they show. Any other is a bulk selection.
  const shows = (x: Selection, id: string | undefined) =>
    (x.picked.size === 1 && x.picked.has(id ?? "")) ||
    everyRow.some((r) => r.listTask !== undefined && r.listTask === id && same(r.ids, x.picked));
  // What began the selection, where that decides whether it is a bulk one, until nothing is
  // picked or another pick. A long-press on a touch screen starts one, which stays on, even of
  // the task the details show; a right click picks one row for its menu, which is none, though
  // it opens no details.
  const [begun, setBegun] = useState<"press" | "menu">();
  useEffect(() => {
    if (begun && sel.picked.size === 0) setBegun(undefined);
  }, [begun, sel.picked.size]);
  const bulk =
    sel.picked.size > 0 && (begun === "press" || (begun !== "menu" && !shows(sel, selected)));
  const pickedTasks = known.filter((t) => sel.picked.has(t.ref.id));
  const asked = useAsked();
  const setActions = useSetActions(bulk ? [...sel.picked] : []).map((a) =>
    asked(a, { tasks: pickedTasks }),
  );
  const [menu, setMenu] = useState<ListMenu>();
  const [removes] = useState(() => new Map<string, Action>());
  // A menu whose row or selection has gone closes for good, so neither brings it back by itself.
  const gone =
    menu !== undefined && !(menu.of === undefined ? bulk : rows.some((r) => r.key === menu.of));
  useEffect(() => {
    if (gone) setMenu(undefined);
  }, [gone]);
  // A right click on a row of a bulk selection asks for the selection's menu, once its actions
  // are read; on any other row it picks that row alone and asks for the row's own, so what is
  // picked is what the menu acts on, and is picked though its menu holds nothing yet.
  const ask = (at: NonNullable<ListMenu["at"]>, own: RowsMenu) => {
    const row = rows.find((r) => r.key === at.row);
    if (!row) return;
    const inBulk = bulk && isPicked(sel, row);
    if (inBulk && own !== "kept") {
      if (setActions.length > 0) setMenu({ of: undefined, at, open: true });
      return;
    }
    if (!inBulk && !same(row.ids, sel.picked)) {
      setSel(choose(none, rows, row.key, "plain"));
      setBegun("menu");
    }
    if (own !== "none") setMenu({ of: at.row, at, open: true });
  };
  const pick = (key: string, how: How, from?: string) => {
    setSel(choose(sel, rows, key, how, from));
    // Adding to a long-press's selection keeps it on; any pick after a right click's is its own.
    if (how === "plain" || begun === "menu") setBegun(undefined);
    const row = rows.find((r) => r.key === key);
    // A list's row opens its list's task, which it names before that
    // task's record has come.
    const opens = row?.task?.ref.id ?? row?.listTask;
    if (how === "plain" && opens) onSelect(opens);
  };
  // Every way into a task's details picks that task alone, so the two agree.
  const openTask = (id: string, through?: ReadonlyArray<string>) => {
    setSel({ picked: new Set([id]), anchor: id, base: new Set() });
    setBegun(undefined);
    onSelect(id, through);
  };
  const open = (key: string) => {
    if (rows.some((r) => r.key === key)) pick(key, "plain");
  };
  // A long-press: while a selection is on it adds or removes the row; else it
  // starts one of the row alone, opening nothing.
  const press = (key: string) => {
    if (bulk) return pick(key, "toggle");
    setSel(choose(none, rows, key, "plain"));
    setBegun("press");
  };
  // Closing the details drops a selection that was only that task, or a
  // row picked whole while it's gone, which would come back picked; the
  // details moving on to another, as a paste's questions step, take it along.
  const shownTask = useRef(selected);
  useEffect(() => {
    const was = shownTask.current;
    shownTask.current = selected;
    // A long-press's selection is the person's, whatever the details show.
    if (begun === "press") return;
    if (was && !selected && (sel.picked.size === 0 || shows(sel, was))) setSel(none);
    else if (was && selected && shows(sel, was) && !shows(sel, selected))
      setSel({ picked: new Set([selected]), anchor: selected, base: new Set() });
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- runs as the details close; `sel` and `shows` are read as they are then
  }, [selected]);
  // Clears a bulk selection from its bar and gives focus back to the list,
  // since the bar it was in goes away.
  const grid = useRef<HTMLDivElement>(null);
  const deselect = () => {
    setSel(none);
    requestAnimationFrame(() =>
      grid.current?.querySelector<HTMLElement>('[data-key][tabindex="0"]')?.focus(),
    );
  };
  const { run, runAsking, dialog } = useRunner(deselect);
  const place = (at: ListMenu["at"]) =>
    at && {
      anchor: { getBoundingClientRect: () => new DOMRect(at.x, at.y, 0, 0) },
      align: "start" as const,
      sideOffset: 0,
      // Another menu that has opened since keeps the focus, and so does a question an item asks.
      finalFocus: () =>
        menu?.at === at &&
        !document.activeElement?.closest("[role=dialog]") &&
        (rowOf(grid.current, at.row) ?? true),
    };
  return {
    selected,
    /** Whether every list's task still there was read, so one missing is gone. */
    headsRead: elsewhere.complete,
    run,
    runAsking,
    dialog,
    /** Runs an action from the bulk bar, which a selection's end closes. */
    onSet: (a: Action) => {
      run(a, undefined, { tasks: pickedTasks });
      if (!a.confirm) deselect();
    },
    groups: shown,
    rows,
    /** The tasks the screen read, and any pick it didn't, by id. */
    known,
    pickedTasks,
    sel,
    bulk,
    /** What a bulk selection can do; none until the core says. */
    setActions,
    menus: { menu, setMenu, ask, place, removes },
    hiddenCount: hidden(sel, rows),
    pick,
    open,
    openTask,
    deselect,
    grid,
    expanded,
    toggle: (key: string) => {
      const next = flip(expanded, key);
      if (rows.some((r) => r.key === key && r.trouble))
        if (next.has(key)) openTroubles.add(key);
        else openTroubles.delete(key);
      setExpanded(next);
    },
    press,
    selectAll: () => {
      setSel(allOf(sel, rows));
      if (begun === "menu") setBegun(undefined);
    },
    /** Drops what is picked; none while that is just what the details show, which closing them drops. */
    clear: bulk || begun === "menu" ? () => setSel(none) : undefined,
  };
}
export type TaskListState = ReturnType<typeof useTaskList>;

/**
 * How many rows the grid draws whole: past it, only those near the view
 * draw, so a queue of thousands, its troubles unfolded, scrolls and
 * updates as one of a few dozen does.
 */
const drawnWhole = 150;

/** The grid of a `useTaskList`'s groups, each under its heading, and under the last, a `footer` line. */
export function TaskGrid({
  list,
  label,
  footer,
}: {
  list: TaskListState;
  label: string;
  footer?: ReactNode;
}) {
  const x = useText();
  const { sel, bulk, pick, selected } = list;
  // The row focus is on runs its download's Open and Show in folder from the
  // keys, whatever is picked; on any other row they pass on.
  const area = useArea("list", list.grid);
  const file = useOpenFile();
  const focused = () => {
    const at = document.activeElement;
    const key = at && list.grid.current?.contains(at) ? rowKeyOf(at) : undefined;
    return list.rows.find((r) => r.key === key)?.task;
  };
  const offers = (where: "file" | "folder") => () => {
    const t = focused();
    return t !== undefined && file.offers(t, where);
  };
  useCommand("row.open", () => file.open(focused()!, "file"), { area, enabled: offers("file") });
  useCommand("row.reveal", () => file.open(focused()!, "folder"), {
    area,
    enabled: offers("folder"),
  });
  // Remove takes what is picked and nothing else: a bulk selection by its own Remove, or the one
  // row picked by its menu's, while focus is on it. Focus alone, moved by the arrows, picks nothing.
  const removal = () => {
    const at = document.activeElement;
    if (!escapeIsFree() || !at || !list.grid.current?.contains(at)) return undefined;
    const row = list.rows.find((r) => r.key === rowKeyOf(at));
    const a = bulk
      ? list.setActions.find((b) => b.code === "remove")
      : row && same(row.ids, sel.picked)
        ? list.menus.removes.get(row.key)
        : undefined;
    return a && !isHeld(a) ? a : undefined;
  };
  useCommand(
    "row.remove",
    () => {
      const tasks = list.pickedTasks;
      const count = sel.picked.size;
      const hidden = list.hiddenCount;
      // What no row shown says: the one download's name, or that a filter hides some.
      const what =
        count === 1 && tasks[0]
          ? titleOf(tasks[0])
          : hidden
            ? x.t("queue.selectedHidden", { count, hidden })
            : undefined;
      list.runAsking(removal()!, { what, tasks });
    },
    { area, enabled: () => removal() !== undefined },
  );
  // Each group's heading, then its rows, as one list the virtualizer places.
  const items = list.groups.flatMap((g) => [`group:${g.key}`, ...g.rows.map((r) => r.key)]);
  const heads = new Set<number>();
  for (let i = 0, at = 0; i < list.groups.length; at += 1 + list.groups[i]!.rows.length, i++)
    heads.add(at);
  // The row holding the Tab stop stays drawn wherever the list scrolls.
  const [focusAt, setFocusAt] = useState<string>();
  const onFocusRow = useCallback((k: string | undefined) => setFocusAt(k), []);
  const v = useVirtualizer({
    count: items.length,
    getScrollElement: () => list.grid.current,
    estimateSize: (i) => (heads.has(i) ? 28 : 52),
    getItemKey: (i) => items[i]!,
    // Until the grid is measured, the window's height stands in for its own:
    // with none, the first draw would draw every row, and each asks for its
    // picture.
    initialRect: { width: 0, height: window.innerHeight },
    overscan: 8,
    // Up to `drawnWhole` rows all draw; past it, those near the view, every
    // heading and the focused row.
    rangeExtractor: (range) => {
      if (range.count <= drawnWhole) return items.map((_, i) => i);
      const at = items.indexOf(focusAt ?? "");
      return [
        ...new Set([...heads, ...defaultRangeExtractor(range), ...(at < 0 ? [] : [at])]),
      ].sort((a, b) => a - b);
    },
  });
  const drawn = new Map(v.getVirtualItems().map((it) => [it.index, it]));
  let next = 0;
  return (
    <RunCtx.Provider value={list.run}>
      <PressCtx.Provider value={list.press}>
        <MenuCtx.Provider value={list.menus}>
          <MeasureCtx.Provider value={v.measureElement}>
            <ListGrid
              className={cn(
                "min-h-0 flex-1 overflow-y-auto border-t border-transparent pb-6 transition-colors data-scrolled:border-border",
                columnOfRows,
              )}
              label={label}
              elementRef={list.grid}
              rows={list.rows}
              onPick={pick}
              onAll={list.selectAll}
              onClear={list.clear}
              onOpen={list.open}
              onFocusRow={onFocusRow}
              rowCount={items.length}
              // A group's first row comes into view with its heading.
              reveal={(key) => {
                const i = items.indexOf(key);
                v.scrollToIndex(heads.has(i - 1) ? i - 1 : i);
              }}
            >
              {list.groups.map((g, gi) => {
                const id = `group-${g.key}`;
                const head = next;
                next += 1 + g.rows.length;
                // The rows not drawn take their room as gaps, so the scrollbar
                // and what is drawn stay where the whole list would put them;
                // with no heading placed, as in a window of no height, every
                // row draws.
                const placed = drawn.get(head);
                const end = drawn.get(next)?.start ?? v.getTotalSize();
                let edge = placed?.end ?? 0;
                const gap = (to: number, key: string) => {
                  const room = to - edge;
                  return placed && room > 0 ? (
                    <div key={key} aria-hidden style={{ height: room }} />
                  ) : null;
                };
                return (
                  <div key={g.key} role="rowgroup" aria-labelledby={id}>
                    <div
                      role="row"
                      data-index={head}
                      aria-rowindex={head + 1}
                      ref={v.measureElement}
                      // Its words start where its rows' pictures do.
                      className={cn("px-2", !g.dated && "pb-1", gi > 0 && "pt-3")}
                    >
                      <div
                        role="gridcell"
                        className={cn("flex flex-wrap items-center gap-x-2", g.dated && "sr-only")}
                      >
                        <span
                          id={id}
                          className={cn(
                            "text-xs font-medium text-muted-foreground",
                            g.warn && "text-warning",
                          )}
                        >
                          {g.label}
                        </span>
                        {g.count === null ? null : (
                          <span className="text-xs text-muted-foreground tabular-nums" aria-hidden>
                            {x.number(g.count ?? g.tasks.length)}
                          </span>
                        )}
                        {g.extra}
                      </div>
                    </div>
                    {g.rows.flatMap((r, k) => {
                      const index = head + 1 + k;
                      const it = drawn.get(index);
                      if (placed && it === undefined) return [];
                      const before = it ? gap(it.start, `gap:${r.key}`) : null;
                      if (it) edge = it.end;
                      return [
                        before,
                        r.trouble ? (
                          <TroubleRow
                            key={r.key}
                            index={index}
                            row={r}
                            trouble={r.trouble}
                            from={r.from}
                            open={list.expanded.has(r.key)}
                            picked={isPicked(sel, r)}
                            whole={same(r.ids, sel.picked)}
                            bulk={bulk}
                            pick={pick}
                            onToggle={() => list.toggle(r.key)}
                          />
                        ) : r.task ? (
                          <TaskRow
                            key={r.key}
                            index={index}
                            row={r}
                            t={r.task}
                            from={r.from}
                            nested={r.nested}
                            on={selected === r.task.ref.id}
                            byDay={!!g.byDay}
                            dated={!!g.dated}
                            bySize={!!g.bySize}
                            omitSite={!!g.omitSite}
                            picked={isPicked(sel, r)}
                            bulk={bulk}
                            pick={pick}
                            // Choose opens the question with focus in the
                            // pane, as it does from a paste.
                            onOpen={(id) =>
                              list.openTask(id, r.task && questionOf(r.task) ? [] : undefined)
                            }
                          />
                        ) : (
                          <ListRow
                            key={r.key}
                            index={index}
                            row={r}
                            head={r.head}
                            headsRead={list.headsRead}
                            kids={r.kids}
                            whole={r.whole}
                            open={list.expanded.has(r.key)}
                            on={
                              selected === r.listTask &&
                              (same(r.ids, sel.picked) || sel.picked.has(r.listTask))
                            }
                            picked={isPicked(sel, r)}
                            bulk={bulk}
                            pick={pick}
                            onToggle={() => list.toggle(r.key)}
                          />
                        ),
                      ];
                    })}
                    {gap(end, "gap:end")}
                    {g.more ? (
                      // Remounted per page, so one still in view reads the next.
                      <OnSight key={g.tasks.length} onSight={g.more} />
                    ) : null}
                  </div>
                );
              })}
            </ListGrid>
          </MeasureCtx.Provider>
          {footer ? (
            <p className="shrink-0 border-t px-4 py-1.5 text-center text-xs text-muted-foreground">
              {footer}
            </p>
          ) : null}
        </MenuCtx.Provider>
      </PressCtx.Provider>
    </RunCtx.Provider>
  );
}

/** How long a touch holds still on a row before it picks it, as a phone's own lists wait. */
const LONG_PRESS_MS = 500;
/** How far a touch may move, in px, and still be a press rather than a scroll. */
const PRESS_SLOP = 10;

/**
 * A row's long-press on a touch screen: `then` once a touch has held still
 * for `LONG_PRESS_MS`; a move past `PRESS_SLOP`, a lift or a cancel first
 * calls nothing.
 */
function useLongPress(then: () => void) {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const from = useRef<{ x: number; y: number }>(undefined);
  const stop = () => {
    clearTimeout(timer.current);
    timer.current = undefined;
  };
  useEffect(() => stop, []);
  return {
    onPointerDown: (e: React.PointerEvent) => {
      if (e.pointerType !== "touch") return;
      if ((e.target as HTMLElement).closest("button, [role=menuitem], a, [role=checkbox]")) return;
      from.current = { x: e.clientX, y: e.clientY };
      stop();
      timer.current = setTimeout(() => {
        timer.current = undefined;
        then();
      }, LONG_PRESS_MS);
    },
    onPointerMove: (e: React.PointerEvent) => {
      const at = from.current;
      if (timer.current !== undefined && at)
        if (Math.hypot(e.clientX - at.x, e.clientY - at.y) > PRESS_SLOP) stop();
    },
    onPointerUp: stop,
    onPointerCancel: stop,
  };
}

/**
 * The folder a file's path is in, as `PathText` cuts a path: its folders,
 * without their last separator unless they are a root (`/`, `C:\`); none
 * for a bare name.
 */
const folderOf = (path: string): string | undefined => {
  const { folders } = pathCut(path);
  if (folders === "") return undefined;
  return /^([\\/]+|[A-Za-z]:[\\/])$/.test(folders) ? folders : folders.replace(/[\\/]+$/, "");
};

/** The props every row shares: how it is picked, and whether a bulk selection is on, which shows every checkbox and hides the rows' own buttons. */
type RowProps = {
  row: QRow;
  /** Its place in the grid's virtualizer, which measures it. */
  index?: number;
  picked: boolean;
  bulk: boolean;
  pick: (key: string, how: How) => void;
};

/**
 * A row's frame: focus, selection by click anywhere but its buttons, and its
 * checkbox, drawn over the start of its `lead` (its picture, or what stands in
 * its place) rather than in a column of its own, which would stay empty
 * wherever the checkbox is hidden. The checkbox shows on hover, while the
 * keyboard's focus is in the row, and while a selection beyond the details'
 * own task is on (`bulk`) or this row is picked. On a touch screen, which
 * hovers nowhere, a long-press picks the row, which starts that selection,
 * and while it is on a tap adds or removes a row instead of opening it.
 * A lead with no picture keeps its first 24 px free for it. A right click, or
 * the keyboard's menu key, opens its `menu` at the pointer; a touch's opens
 * none, so the phone's own stays shut under a long-press too.
 */
function RowFrame({
  row,
  index,
  picked,
  bulk,
  pick,
  on,
  nested,
  title,
  lead,
  menu,
  onKeyed,
  onDouble,
  children,
}: RowProps & {
  on?: boolean;
  nested?: boolean;
  title: string;
  /** Its picture, 64 by 36 px, or what stands in its place, first in the row. */
  lead: React.ReactNode;
  menu: RowsMenu;
  /** Told, as the row itself gains or loses focus, whether the keyboard brought it there. */
  onKeyed?: (keyed: boolean) => void;
  /**
   * Its double-click, told whether Cmd or Ctrl was held. The clicks before it
   * pick as clicks do: a plain one picks the row again, and two with Cmd or
   * Ctrl add it and take it back again.
   */
  onDouble?: ((mod: boolean) => void) | undefined;
  children: React.ReactNode;
}) {
  const x = useText();
  const measure = useContext(MeasureCtx);
  const press = useContext(PressCtx);
  const { ask } = useContext(MenuCtx);
  // Whether the touch that ends in the next click was a long-press, which picked already, and
  // whether it was a touch: a click before Safari 18.2 doesn't say.
  const pressed = useRef(false);
  const touched = useRef(false);
  const longPress = useLongPress(() => {
    pressed.current = true;
    press(row.key);
  });
  const double = useDoubleClick((mod) => onDouble?.(mod));
  return (
    <div
      {...useListRow(row.key, picked)}
      data-index={index}
      // A trouble's row stands for its downloads and opens no details of its own.
      data-trouble={row.trouble ? "" : undefined}
      aria-rowindex={index === undefined ? undefined : index + 1}
      ref={index === undefined ? undefined : measure}
      aria-current={on || undefined}
      onFocus={(e) =>
        e.target === e.currentTarget && onKeyed?.(e.currentTarget.matches(":focus-visible"))
      }
      onBlur={(e) => e.target === e.currentTarget && onKeyed?.(false)}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest("button, [role=menuitem], a")) return;
        // The tap that ends a long-press picked the row already.
        if (pressed.current) {
          pressed.current = false;
          return;
        }
        pick(row.key, touched.current && bulk ? "toggle" : howOf(e));
      }}
      {...longPress}
      // A touch starts afresh: a long-press its browser followed with no tap leaves nothing behind.
      onPointerDownCapture={(e) => {
        pressed.current = false;
        touched.current = e.pointerType === "touch";
        double.onPointerDownCapture(e);
      }}
      onDoubleClick={double.onDoubleClick}
      onContextMenu={(e) => {
        e.preventDefault();
        // One on the row's open menu, or beside it, bubbles here from outside the row.
        if (!e.currentTarget.contains(e.target as Node)) return;
        if ((e.nativeEvent as PointerEvent).pointerType === "touch") return;
        ask({ x: e.clientX, y: e.clientY, row: row.key }, menu);
      }}
      className={cn(
        "group flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 select-none [-webkit-touch-callout:none] hover:bg-muted/60 focus-visible:-outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring",
        picked && "bg-primary/10 hover:bg-primary/15",
        // The row whose details are open stands out from the rest of a selection. Its ring is a
        // shadow and focus an outline, so a focused row keeps both and neither is clipped at the corners.
        on && "bg-primary/15 ring-1 ring-primary/40 ring-inset",
        nested && "ms-8 rounded-s-none border-s",
      )}
    >
      <div role="gridcell" className="flex min-w-0 flex-1 items-center gap-2">
        <span className="relative flex shrink-0">
          {lead}
          {/* Ringed in the page's colour, so it reads over any picture; its reach ends where a
              trouble's state icon starts. */}
          <Checkbox
            tabIndex={-1}
            checked={picked}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              if (pressed.current) {
                pressed.current = false;
                return;
              }
              // A tap where a hidden box sits opens the row, as on the rest of it, on a
              // touch screen whose pointer is fine too, such as a laptop's.
              pick(
                row.key,
                touched.current && !bulk && !picked ? "plain" : e.shiftKey ? "range" : "toggle",
              );
            }}
            aria-label={x.t("queue.selectOne", { title })}
            className={cn(
              "absolute start-1 top-1/2 -translate-y-1/2 not-data-checked:border-background after:-inset-x-1",
              "opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 group-has-focus-visible:opacity-100",
              // Hidden on a touch screen, it takes no tap: the tap opens the row.
              bulk || picked ? "opacity-100" : "pointer-coarse:pointer-events-none",
            )}
          />
        </span>
        {children}
      </div>
    </div>
  );
}

function ListRow({
  head,
  kids,
  whole,
  open,
  on,
  onToggle,
  headsRead,
  ...p
}: RowProps & {
  head: Task | undefined;
  /** Whether every list's task still there was read, so one missing is gone. */
  headsRead: boolean;
  kids: ReadonlyArray<Task>;
  whole: ReadonlyArray<Task> | undefined;
  open: boolean;
  on: boolean;
  onToggle: () => void;
}) {
  const x = useText();
  const status = useStatusText();
  const line = useCountLine();
  const listLine = useListLine();
  const label = useActionText();
  const run = useRun();
  const ofKids = useSetActions(whole ? [] : kids.map((k) => k.ref.id));
  // The whole list's takes its downloads that wait for the user too.
  const ofWhole = useListActions(whole ? p.row.listTask : undefined);
  // Until its look-up ends, the whole list's actions are its own task's,
  // which reach what it added and what it still adds; then its downloads'.
  const goes =
    whole !== undefined &&
    head !== undefined &&
    !("ended" in head.state) &&
    head.section !== "needsYou";
  const set = goes ? head.actions : whole ? ofWhole : ofKids;
  // Entries one pause holds, their add's or the queue's: as each entry's row
  // does, the button is the way past it, the menu leads with that and then
  // Start now, and the set's Pause says it keeps them paused past it, since
  // they are paused already.  The way past is the same pause's when its
  // call names the same ref, whatever revision each entry's record read.
  const pastOf = (k: Task) =>
    k.actions.find((a) => a.code === "resume_add" || a.code === "resume_downloads");
  const refOf = (a: Action) =>
    JSON.stringify([
      a.code,
      (a.call as { batch?: ReadonlyArray<{ ref?: unknown }> }).batch?.[0]?.ref,
    ]);
  const pasts = (goes ? [head] : kids).map(pastOf);
  const past =
    pasts[0] !== undefined && pasts.every((a) => a !== undefined && refOf(a) === refOf(pasts[0]!))
      ? pasts[0]
      : undefined;
  const startNow = set.find((a) => a.code === "start_now");
  const actions = past
    ? [past, ...(startNow ? [startNow] : []), ...set.filter((a) => a !== startNow)]
    : set;
  // The whole list's row leads with its pause, which holds what the list
  // still adds too, or, all of it paused, with its resume; either where it
  // offers only that one.
  // A row of what finished speaks for the downloads done, not for the
  // cancelled beside them, and says of how many while some still go, or
  // once some failed.
  const done = kids.filter((k) => k.state._tag === "done");
  const said = done.length > 0 ? done : kids;
  const { total = 0, done: allDone = 0 } = head?.downloads ?? {};
  const of = head?.going?.own ?? (total > allDone ? total : undefined);
  const doing = whole ? listStatusOf(head, [...kids, ...whole]) : listRowStatusOf(head, said[0]!);
  const button =
    past ??
    (whole
      ? (p.row.section === "paused" ? ["resume", "pause"] : ["pause", "resume"])
          .map((code) => set.find((a) => a.code === code))
          .find((a) => a !== undefined)
      : startNow);
  const ButtonIcon = button ? (actionIcons[button.code] ?? Zap) : Zap;
  // Its list's task removed, its downloads are still that list's, once the
  // read of the heads `all` doesn't hold says it is gone.
  const named = useListName(head || !headsRead ? undefined : kids[0]?.origin.at(-1)?.list);
  const title = head ? titleOf(head) : (named ?? x.t("queue.aList"));
  return (
    <RowFrame
      {...p}
      on={on}
      title={title}
      lead={head ? <Thumb t={head} className="h-9 w-16" /> : <span className="h-9 w-16" />}
      menu={actions.length === 0 ? "none" : "own"}
    >
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1 text-sm font-medium">
          <Button
            size="icon-xs"
            variant="ghost"
            tabIndex={-1}
            className="size-5"
            aria-expanded={open}
            aria-label={x.t(open ? "queue.hideEntries" : "queue.showEntries")}
            onClick={onToggle}
          >
            <ChevronDown
              className={cn(
                "size-3.5 text-muted-foreground transition-transform",
                !open && "-rotate-90 rtl:rotate-90",
              )}
              aria-hidden
            />
          </Button>
          <span className="min-w-0 truncate">
            {head ? <TaskTitle t={head} /> : <OneLine>{title}</OneLine>}
          </span>
        </span>
        <span className="block truncate text-xs text-muted-foreground">
          {/* The whole list: how far it is.  In Done: how many it holds, of how many. */}
          {whole ? listLine(head, doing) : line(head, said.length, of, status(doing))}
          {whole !== undefined && whole.length > 0 ? (
            <span className="text-warning">
              {" "}
              {x.t("done.also", { what: x.t("nav.needYou", { count: whole.length }) })}
            </span>
          ) : null}
        </span>
        {whole ? <StatusBar s={doing} className="mt-1 pe-8" /> : null}
      </span>
      {/* While several are selected, the selection's bar holds the actions. */}
      {button && !p.bulk ? (
        <Hinted
          hint={label(button)}
          render={
            <Button
              size="icon-sm"
              variant="ghost"
              tabIndex={-1}
              className="opacity-50 group-hover:opacity-100 focus-visible:opacity-100"
              aria-label={label(button)}
              onClick={() => run(button)}
            />
          }
        >
          <ButtonIcon aria-hidden />
        </Hinted>
      ) : null}
      {p.bulk ? null : (
        <RowMenu
          rowKey={p.row.key}
          actions={actions}
          tasks={[...kids, ...(whole ?? [])]}
          label={x.t("queue.moreForList")}
          keys={rowKeys}
          hints={past ? { pause: x.t("queue.keepsPaused") } : undefined}
        />
      )}
    </RowFrame>
  );
}

/**
 * A trouble's row: what holds its downloads or why they failed, in a
 * download's own status words, its icon and tone, how many downloads it
 * stands for and when the soonest tries again, and the actions on its set:
 * as buttons, what the details lead with for one of them (`troubleFixes`:
 * the fix that lifts the trouble first, then Retry or Try now), the rest
 * under ⋯; its chevron shows its rows. The fixes stay outlined, as every
 * row's buttons are: a filled one on each row would make many primaries in
 * one list (DESIGN.md, Components). `whole`: the selection is just its
 * rows, which keeps its buttons, since a selection's bar offers no
 * trouble's fix.
 */
function TroubleRow({
  trouble,
  from,
  open,
  whole,
  onToggle,
  ...p
}: RowProps & {
  trouble: Trouble;
  from: Task | undefined;
  open: boolean;
  whole: boolean;
  onToggle: () => void;
}) {
  const x = useText();
  const statusText = useStatusText();
  const label = useActionText();
  const run = useRun();
  const one = trouble.tasks[0]!;
  // When it tries again goes beside the count, so the words keep still as it counts down.
  const { status: s, until } = untilApart(troubleStatus(one, trouble.until, trouble.count));
  const words = statusText(s);
  const lead = troubleFixes(one, trouble.actions);
  // The row says how many, so its buttons don't; its menu does, where the catalog words a set's.
  const menuText = (a: Action) => (x.has(`set.${a.code}`) ? label(a) : label(unreached(a)));
  const buttons = !p.bulk || whole;
  // Cut words show whole in a hint on hover and while the row has keyboard focus.
  const wordsRef = useRef<HTMLElement>(null);
  const [cut, setCut] = useState(false);
  const [keyed, setKeyed] = useState(false);
  const [hovered, setHovered] = useState(false);
  return (
    <RowFrame
      {...p}
      title={words}
      menu={trouble.actions.length === 0 ? "none" : whole ? "kept" : "own"}
      // Where a task row has its picture: room for the checkbox, its state's icon and the
      // chevron that shows its rows, on the row's own ground (a grey tile there read as a
      // second box), so its words start where a download's title does.
      lead={
        <span className="flex h-9 w-16 items-center ps-6">
          <ToneIcon tone={s.tone} className="size-5" />
          <Button
            size="icon-xs"
            variant="ghost"
            tabIndex={-1}
            className="size-5"
            aria-expanded={open}
            aria-label={x.t(open ? "queue.hideTrouble" : "queue.showTrouble")}
            onClick={onToggle}
          >
            <ChevronDown
              className={cn(
                "size-3.5 text-muted-foreground transition-transform",
                !open && "-rotate-90 rtl:rotate-90",
              )}
              aria-hidden
            />
          </Button>
        </span>
      }
      onKeyed={(k) => {
        setCut(isCut(wordsRef.current));
        setKeyed(k);
      }}
    >
      <span className="min-w-0 flex-1">
        <Hinted
          hint={words}
          open={(keyed || hovered) && cut}
          render={
            <span
              ref={wordsRef}
              className={cn("flex text-sm font-medium", s.tone === "failed" && "text-destructive")}
              onPointerEnter={() => {
                setCut(isCut(wordsRef.current));
                setHovered(true);
              }}
              onPointerLeave={() => setHovered(false)}
            />
          }
        >
          <StatusLine s={s} />
        </Hinted>
        <span className="block truncate text-xs text-muted-foreground tabular-nums">
          {until
            ? x.t("queue.troubleCountUntil", { count: trouble.count, until: x.due(until) })
            : x.t("queue.troubleCount", { count: trouble.count })}
          <FromList from={from} />
        </span>
      </span>
      {buttons
        ? lead.map((a) => (
            <Button
              key={a.code}
              size="xs"
              variant="outline"
              tabIndex={-1}
              // On a phone the words keep the room, and ⋯ holds these too.
              className="shrink-0 max-sm:hidden"
              onClick={() => run(a)}
            >
              {label(unreached(a))}
            </Button>
          ))
        : null}
      {/* None until its set is read: an empty ⋯ would open nothing. */}
      {buttons && trouble.actions.length > 0 ? (
        <RowMenu
          rowKey={p.row.key}
          actions={trouble.actions}
          tasks={trouble.tasks}
          label={x.t("queue.moreForTrouble")}
          keys={rowKeys}
          named={Object.fromEntries(trouble.actions.map((a) => [a.code, menuText(a)]))}
        />
      ) : null}
    </RowFrame>
  );
}

/** The list a row's downloads came from, by its name, after what the row says. */
function FromList({ from }: { from: Task | undefined }) {
  const x = useText();
  return from === undefined ? null : (
    <span className="min-w-0 truncate">
      {" "}
      <bdi dir={x.dir}>{x.t("done.also", { what: titleOf(from) })}</bdi>
    </span>
  );
}

// A row's actions the list's keys run on the row focus is on, Remove once it is picked, with those keys.
const rowKeys = {
  open_file: keysOf("row.open"),
  show_folder: keysOf("row.reveal"),
  remove: keysOf("row.remove"),
};

// The actions a row offers as its one button, with their icon.
const quick = new Set([
  "pause",
  "resume",
  "resume_add",
  "resume_downloads",
  "retry",
  "try_now",
  "start_now",
  "show_folder",
]);

export function TaskRow({
  t,
  from,
  on,
  nested,
  byDay,
  dated,
  bySize,
  omitSite,
  onOpen,
  ...p
}: RowProps & {
  t: Task;
  from: Task | undefined;
  on: boolean;
  nested: boolean | undefined;
  byDay: boolean;
  dated: boolean;
  bySize: boolean;
  omitSite: boolean;
  onOpen: (id: string) => void;
}) {
  const x = useText();
  const statusText = useStatusText();
  const label = useActionText();
  const run = useRun();
  const file = useOpenFile();
  const s = statusOf(t);
  const title = titleOf(t);
  // A download its add or the queue pauses: the button is the way past that pause, since
  // its own Pause would change nothing the person sees; the menu leads with it, and
  // the download's own Pause says it is only this one.
  const past = t.actions.find((a) => a.code === "resume_add" || a.code === "resume_downloads");
  const primary = past ?? t.actions.find((a) => quick.has(a.code) && !overDownloads(t, a));
  const Icon = primary ? (actionIcons[primary.code] ?? null) : null;
  const menu = past
    ? [
        past,
        ...t.actions.filter((a) => a.code === "start_now"),
        ...t.actions.filter((a) => a !== past && a.code !== "start_now"),
      ]
    : t.actions;
  const buttonText = primary ? label(primary) : undefined;
  // Show in folder's hint names the folder its file is in, the home as ~ as every path shows it.
  const revealed = primary?.code === "show_folder" ? primary.params?.["path"] : undefined;
  const folder = typeof revealed === "string" ? folderOf(revealed) : undefined;
  const shownIn = folder === undefined ? undefined : (x.name?.homeShort(folder) ?? folder);
  const by = byOf(t);
  const parts = fetchParts(x, s);
  // In Done, whether under a day's heading or with its own day: the site it came from, unless the path names it.
  const inDone = byDay || dated;
  const site = inDone && !omitSite && t.item ? x.name.site(t.item.site) : undefined;
  // Under a day's heading: what a finished download got, its images
  // counted first where the core counts them, as a post's.  A download
  // cancelled after an earlier one finished still names that result, so
  // only a finished one says it.
  const result = inDone && t.state._tag === "done" ? t.result : undefined;
  const size = result?.size;
  const images = result?.images;
  // The images' own bytes beside their count, never the whole result's.
  const imagesSize = result?.imagesSize;
  const got =
    size === undefined
      ? undefined
      : images === undefined || bySize
        ? x.bytes(size)
        : x.t("done.images", { count: images, size: x.bytes(imagesSize ?? size) });
  const link = siteLinkOf(t);
  const told = rowNoticeOf(t);
  // What it says of an ended download's files that aren't where it put
  // them; a state a newer core adds reads as its code.
  const gone = filesGone(t);
  const files = gone ? x.t(`done.result.${gone}`, { defaultValue: gone }) : undefined;
  // What the user ended before it finished reads dimmed, so what did finish stands out.
  const cancelled = t.state._tag === "cancelled";
  return (
    <RowFrame
      {...p}
      on={on}
      nested={!!nested}
      title={title}
      lead={<Thumb t={t} className={cn("h-9 w-16", cancelled && "opacity-50 grayscale")} />}
      menu={menu.length > 0 || link || result ? "own" : "none"}
      onDouble={(mod) => file.open(t, mod ? "folder" : "file")}
    >
      <span className="min-w-0 flex-1">
        <span
          className={cn(
            "block truncate text-sm font-medium",
            (!hasTitle(t) || cancelled) && "font-normal text-muted-foreground",
          )}
        >
          <TaskTitle t={t} />
        </span>
        <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
          <ToneIcon tone={s.tone} className="size-3.5" />
          {parts?.left ? (
            // The time left leads in the markup and ends the line, so in little room the sizes
            // before it, which the bar shows too, are what wraps out of sight, whole: they have
            // no height, so the box is as tall as the time left, which takes a second line where
            // its words alone are too long for one, as in Italian on a phone.
            <span
              className="flex min-w-0 flex-row-reverse flex-wrap justify-end gap-x-1 overflow-hidden"
              title={statusText(s, "relative")}
            >
              <bdi className="max-w-full">{parts.left}</bdi>
              <span className="flex h-0 items-start gap-x-1 whitespace-nowrap">
                <bdi dir={x.dir}>{statusText(parts.sizes, "relative")}</bdi>
                <span aria-hidden>·</span>
              </span>
            </span>
          ) : (
            <StatusLine
              s={parts?.sizes ?? s}
              ended={byDay ? "timeOfDay" : dated ? "dateTime" : "relative"}
              className={cn(
                // Under a day's heading it is short, so the uploader and the site give way first.
                inDone && "shrink-0",
                // In little room the day alone, below: a date cut short reads as another.
                dated && "max-sm:hidden",
                s.tone === "failed" && "text-destructive",
                s.tone === "person" && "text-foreground",
              )}
              // Cut where the row is narrow, as beside the details: whole under the pointer.
              title={inDone ? undefined : statusText(s, "relative")}
            />
          )}
          {dated ? <StatusLine s={s} ended="day" className="shrink-0 sm:hidden" /> : null}
          <FromList from={from} />
          {/* The speed, the uploader and the site, each a whole field: one line high and clipped, so a
              field that doesn't fit wraps out of sight, the site first, rather than shrinking
              to its dot and an ellipsis.  The empty first item is the line's, which lets the
              uploader be the one that wraps out when nothing fits; it is a line high, or the
              first line would have no height and the wrapped field would show in its place, cut.
              The speed keeps the width of most speeds, so the uploader stays still as it changes.
              The group takes only the room the rest of the line leaves, up to its whole width,
              so it gives way before the state's words do: a shrink weighted against their
              width still cut them. */}
          {parts || by || site ? (
            <span className="hidden h-[1lh] max-w-max grow basis-0 flex-wrap overflow-hidden sm:flex">
              <span aria-hidden className="h-[1lh] w-0" />
              {parts ? (
                <span className="min-w-[11ch] whitespace-nowrap">
                  <bdi dir={x.dir}>{x.t("done.also", { what: parts.speed })}</bdi>
                </span>
              ) : null}
              {by ? (
                <span className={cn("whitespace-nowrap", parts && "ms-1.5")}>
                  <bdi dir={x.dir}>{x.t("queue.by", { by })}</bdi>
                </span>
              ) : null}
              {site ? (
                <span className={cn("whitespace-nowrap", by && "ms-1.5")}>
                  <bdi dir={x.dir}>{x.t("done.also", { what: site })}</bdi>
                </span>
              ) : null}
            </span>
          ) : null}
          {got ? (
            <span className={cn("shrink-0", !dated && "hidden sm:inline")}>
              <bdi dir={x.dir}>{x.t("done.also", { what: got })}</bdi>
            </span>
          ) : null}

          {/* An ended download's files as the core finds them now: said only when not there. */}
          {files ? (
            <span className="flex shrink-0 items-center gap-1">
              <FileX aria-hidden className="size-3.5" />
              {files}
            </span>
          ) : null}
        </span>
        {told ? (
          <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            <NoticeIcon code={told.code} className="size-3.5" />
            {/* Cut where the row is narrow: whole under the pointer, as the state's words are. */}
            <span className="truncate" title={x.code("notice", told)}>
              <bdi dir={x.dir}>
                <CodedText kind="notice" c={told} />
              </bdi>
            </span>
          </span>
        ) : null}
        <StatusBar s={s} className="mt-1 pe-8" />
      </span>
      {/* While several are selected, the selection's bar holds the actions. */}
      {p.bulk ? null : questionOf(t) ? (
        <Button size="xs" variant="outline" tabIndex={-1} onClick={() => onOpen(t.ref.id)}>
          {x.t("queue.choose")}
        </Button>
      ) : t.state._tag === "failed" ? (
        <Button size="xs" variant="outline" tabIndex={-1} onClick={() => onOpen(t.ref.id)}>
          {x.t("queue.seeWhy")}
        </Button>
      ) : primary && Icon && shownIn ? (
        <Hinted
          hint={x.t("action.revealIn", { folder: shownIn })}
          keys={keysOf("row.reveal")}
          render={
            <Button
              size="icon-sm"
              variant="ghost"
              tabIndex={-1}
              className="opacity-50 group-hover:opacity-100 focus-visible:opacity-100"
              aria-label={buttonText}
              onClick={() => run(primary)}
            />
          }
        >
          <Icon aria-hidden />
        </Hinted>
      ) : primary && Icon ? (
        <Button
          size="icon-sm"
          variant="ghost"
          tabIndex={-1}
          className="opacity-50 group-hover:opacity-100 focus-visible:opacity-100"
          aria-label={buttonText}
          title={isHeld(primary) ? `${buttonText}: ${x.code("skip", heldWhy)}` : buttonText}
          disabled={isHeld(primary)}
          onClick={() => run(primary)}
        >
          <Icon aria-hidden />
        </Button>
      ) : null}
      {p.bulk ? null : (
        <RowMenu
          rowKey={p.row.key}
          actions={menu}
          tasks={[t]}
          label={x.t("queue.moreFor", { title })}
          link={link}
          named={past ? { pause: x.t("queue.pauseThisOne") } : undefined}
          keys={rowKeys}
          result={result?.ref.id}
        />
      )}
    </RowFrame>
  );
}

/**
 * What a bulk selection can do, in its filters' place: ✕ with the count,
 * the two actions that take the most of the selected rows (fewer where the
 * bar can't hold them), the rest under More, and those that delete last,
 * apart. An action that takes fewer rows than are selected says how many,
 * and its hint names them. `filter`: the filter shown, when it isn't All.
 * `copyLinks`: offers Copy links, which puts the selected downloads' links
 * on the clipboard, one to a line, a list's row standing for its entries; it sits under More
 * where the bar is narrow.
 */
export function BulkBar({
  list,
  filter,
  copyLinks = false,
}: {
  list: TaskListState;
  filter: string | undefined;
  copyLinks?: boolean;
}) {
  const ids = [...list.sel.picked];
  const { hiddenCount, deselect: onDeselect, onSet: onRun } = list;
  const s = useStore();
  const x = useText();
  const label = useActionText();
  const { menu, setMenu, place } = list.menus;
  const actions = list.setActions;
  const kept = actions.filter((a) => !a.deletes);
  const last = actions.filter((a) => a.deletes);
  // Placed as the core's answer brings them, so a button never moves under the pointer.
  const selection = ids.join(" ");
  const [ranked, setRanked] = useState<Placing>({ selection: "", codes: [] });
  const placing = placeActions(ranked, selection, kept);
  if (placing !== ranked) setRanked(placing);
  // As many of the two as the bar holds, and below none, those that delete go
  // under More too; a resize tries two again.
  const bar = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(2);
  useLayoutEffect(() => {
    const el = bar.current;
    if (el && room >= 0 && el.scrollWidth > el.clientWidth) setRoom(room - 1);
  });
  useEffect(() => {
    const el = bar.current;
    if (!el) return;
    const watch = new ResizeObserver(() => setRoom(2));
    watch.observe(el);
    return () => watch.disconnect();
  }, [selection]);
  const most = shownActions(placing, kept, Math.max(room, 0));
  const more = kept.filter((a) => !most.has(a.code));
  const apart = room < 0 ? [] : last;
  const under = room < 0 ? last : [];
  const every = (a: Action) => (a.reach?.count ?? ids.length) >= ids.length;
  const text = (a: Action) => label(every(a) ? unreached(a) : a);
  // The rows an action takes, those of the selection whose record offers it, and how many in all.
  const named = (a: Action) => {
    const on = s.tasks.filter(
      (t) =>
        ids.includes(t.ref.id) &&
        t.actions.some((b) => b.code === a.code && !isHeld(b) && !overDownloads(t, b)),
    );
    const shown = on.slice(0, 3);
    const names = x.lists({ type: "unit" }).format(shown.map(titleOf));
    const rest = (a.reach?.count ?? on.length) - shown.length;
    const reached = isHeld(a)
      ? undefined
      : rest > 0
        ? x.t("queue.reachMore", { names, count: rest })
        : names;
    // The tasks it leaves out because another remake of their result hasn't ended.
    const left = a.leftOut ? x.t("queue.leftOut", { count: a.leftOut.count }) : undefined;
    return [reached, left].filter((p) => p !== undefined).join(" · ");
  };
  const button = (a: Action) => {
    const props = {
      size: "sm" as const,
      variant: "outline" as const,
      // Held, it stays hoverable, so its hint says why; `aria-disabled` only marks it, so it is drawn dim.
      className: cn(a.deletes && "text-destructive", isHeld(a) && "opacity-50"),
      disabled: isHeld(a),
      focusableWhenDisabled: true,
      onClick: () => onRun(a),
    };
    return every(a) ? (
      <Button key={a.code} {...props}>
        {text(a)}
      </Button>
    ) : (
      <Hinted key={a.code} hint={named(a)} render={<Button {...props} />}>
        {text(a)}
      </Hinted>
    );
  };
  const item = (a: Action) => (
    <DropdownMenuItem
      key={a.code}
      variant={a.deletes ? "destructive" : "default"}
      disabled={isHeld(a)}
      onClick={() => onRun(a)}
    >
      {every(a) ? (
        text(a)
      ) : (
        <span className="flex flex-col">
          {text(a)}
          <span className="text-xs text-muted-foreground">{named(a)}</span>
        </span>
      )}
    </DropdownMenuItem>
  );
  // The links of every selected download, each once, hidden picks too, in the order the rows
  // show them and those they don't after.
  const links = copyLinks
    ? [
        ...new Map(
          [...list.rows.flatMap((r) => (r.task ? [r.task] : (r.kids ?? []))), ...list.known]
            .filter((t) => list.sel.picked.has(t.ref.id))
            .map((t) => [t.ref.id, t] as const),
        ).values(),
      ].flatMap((t) => siteLinkOf(t) ?? [])
    : [];
  const copy = () =>
    void (
      navigator.clipboard?.writeText(links.join("\n")) ?? Promise.reject(new Error("No clipboard"))
    )
      .then(
        () => true,
        () => false,
      )
      .then((copied) =>
        s.toast(
          copied
            ? { key: "task.linksCopied", values: { count: links.length } }
            : { key: "task.linkNotCopied" },
        ),
      );
  const showCopy = links.length > 0 && room >= 0;
  const underCopy = links.length > 0 && room < 0;
  const items = (
    these: ReadonlyArray<Action>,
    copied: boolean,
    deleting: ReadonlyArray<Action>,
  ) => (
    <>
      {these.map(item)}
      {copied ? <DropdownMenuItem onClick={copy}>{x.t("task.copyLinks")}</DropdownMenuItem> : null}
      {(these.length || copied) && deleting.length ? <DropdownMenuSeparator /> : null}
      {deleting.map(item)}
    </>
  );
  const counted = { count: ids.length, hidden: hiddenCount, filter };
  return (
    <div
      ref={bar}
      className="flex min-w-0 flex-1 items-center gap-2 text-sm"
      role="toolbar"
      aria-label={x.t("queue.selection")}
      // One on the selection's open menu, or beside it, bubbles here.
      onContextMenu={(e) => {
        if (!e.currentTarget.contains(e.target as Node)) e.preventDefault();
      }}
      // One Escape in the bar clears the selection, before the window's
      // commands see it. An open More menu takes its own Escape, from its
      // items or its button.
      onKeyDownCapture={(e) => {
        const from = e.target as HTMLElement;
        if (
          e.key !== "Escape" ||
          !e.currentTarget.contains(from) ||
          from.closest("[aria-expanded=true]")
        )
          return;
        e.preventDefault();
        onDeselect();
      }}
    >
      <Hinted
        hint={x.t("queue.deselectHint")}
        render={
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={x.t("queue.deselect")}
            onClick={onDeselect}
          />
        }
      >
        <X aria-hidden />
      </Hinted>
      <span className="shrink-0 font-medium" aria-live="polite">
        {x.t(`queue.selected${filter ? "In" : ""}${hiddenCount ? "Hidden" : ""}`, counted)}
      </span>
      {kept.filter((a) => most.has(a.code)).map(button)}
      {showCopy ? (
        <Button size="sm" variant="outline" onClick={copy}>
          {x.t("task.copyLinks")}
        </Button>
      ) : null}
      {more.length || under.length || underCopy ? (
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button size="sm" variant="outline" />}>
            {x.t("queue.moreActions")}
            <ChevronDown aria-hidden />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-auto min-w-44">
            {items(more, underCopy, under)}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      {/* What a right click on a selected row opens: all of it, whatever the bar has room for. */}
      {menu && menu.of === undefined ? (
        <DropdownMenu open={menu.open} onOpenChange={(open) => setMenu({ ...menu, open })}>
          <DropdownMenuContent
            {...place(menu.at)}
            aria-label={x.t("queue.selection")}
            className="w-auto min-w-44"
            // With no button of its own, Base UI's Tab would leave focus on nothing.
            onKeyDown={(e) => {
              if (e.key !== "Tab") return;
              e.preventDefault();
              setMenu({ ...menu, open: false });
            }}
          >
            {items(kept, links.length > 0, last)}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      {apart.length ? (
        <span className="ms-auto flex shrink-0 items-center gap-2 ps-4">{apart.map(button)}</span>
      ) : null}
    </div>
  );
}

/**
 * A row's ⋯ menu, which a right click on the row opens too: its actions; for
 * a finished download, the actions on its file, the copies first, then,
 * under Change this file, those that remake it, each opening in the side
 * pane; then, for a download with a link, Copy link and Open at the site.
 */
function RowMenu({
  rowKey,
  actions,
  tasks,
  label,
  link,
  named,
  hints: own,
  keys,
  result,
}: {
  rowKey: string;
  actions: ReadonlyArray<Action>;
  /** The downloads its actions reach. */
  tasks: ReadonlyArray<Task>;
  label: string;
  link?: string | undefined;
  /** Words for actions of this menu in place of their usual ones, by code. */
  named?: Readonly<Record<string, string>> | undefined;
  /** A line under an action's words saying what it does here, by code. */
  hints?: Readonly<Record<string, string>> | undefined;
  /** The keys that run an action of this menu from its row, by code, shown beside its words. */
  keys?: Readonly<Record<string, Keys>> | undefined;
  /** The result a finished download made, whose actions the menu reads as it opens. */
  result?: string | undefined;
}) {
  const x = useText();
  const s = useStore();
  const text = useActionText();
  // Start now beside Try now: each says which wait it ends.
  const both = ["start_now", "try_now"].every((code) => actions.some((a) => a.code === code));
  const hints: typeof own = both
    ? { start_now: x.t("queue.startNowHint"), try_now: x.t("queue.tryNowHint"), ...own }
    : own;
  const run = useRun();
  const copy = (to: string) =>
    void (navigator.clipboard?.writeText(to) ?? Promise.reject(new Error("No clipboard")))
      .then(
        () => true,
        () => false,
      )
      .then((copied) => s.toast({ key: copied ? "task.linkCopied" : "task.linkNotCopied" }));
  const { menu, setMenu, place, removes } = useContext(MenuCtx);
  const remove = actions.find((a) => a.code === "remove");
  const asked = useAsked();
  useEffect(() => {
    if (!remove) return;
    removes.set(rowKey, remove);
    return () => {
      // The row may be drawn anew in another section by now.
      if (removes.get(rowKey) === remove) removes.delete(rowKey);
    };
  }, [removes, rowKey, remove]);
  const mine = menu?.of === rowKey ? menu : undefined;
  const open = mine?.open === true;
  // Kept from when it last opened, so it still closes there once another menu has opened.
  const [at, setAt] = useState(mine?.at);
  if (mine && mine.at !== at) setAt(mine.at);
  const pane = useActionPane();
  // The file's actions as they stand when the menu opens, read again at
  // each opening; none while that read is on its way, or when it failed.
  const [record, setRecord] = useState<Result>();
  useEffect(() => {
    if (!open || result === undefined) return;
    let live = true;
    s.getResult(result).then(
      (r) => live && setRecord(r),
      () => {},
    );
    return () => {
      live = false;
      setRecord(undefined);
    };
    // `s` changes with every record; the menu reads the result as it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, result]);
  const { copies, remakes, away, find } = fileActions(
    record?.ref.id === result ? (record?.actions ?? []) : [],
  );
  const onFile = [...copies, ...remakes];
  const fileItem = (a: Action) => (
    <DropdownMenuItem
      key={a.code}
      disabled={a.unavailable !== undefined}
      onClick={() => record && pane.show({ action: a, result: record })}
    >
      <ActionIcon code={a.code} />
      {text(a)}
    </DropdownMenuItem>
  );
  return (
    <DropdownMenu
      open={open}
      onOpenChange={(open) => setMenu(open ? { of: rowKey, open } : { ...mine, of: rowKey, open })}
    >
      <DropdownMenuTrigger
        render={
          <Button
            size="icon-sm"
            variant="ghost"
            tabIndex={-1}
            aria-label={label}
            className="opacity-50 group-hover:opacity-100 focus-visible:opacity-100 data-popup-open:opacity-100"
          />
        }
      >
        <MoreHorizontal aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52" {...place(at)}>
        {actions
          .map((a) => asked(a, { tasks }))
          .map((a) => (
            <DropdownMenuItem
              key={a.code}
              variant={a.deletes ? "destructive" : "default"}
              disabled={isHeld(a)}
              title={isHeld(a) ? x.code("skip", heldWhy) : undefined}
              // Its words and its hint's, as one name.
              aria-label={
                hints?.[a.code] === undefined
                  ? undefined
                  : `${named?.[a.code] ?? text(a)}: ${hints[a.code]}`
              }
              aria-keyshortcuts={keys?.[a.code] === undefined ? undefined : ariaKeys(keys[a.code]!)}
              onClick={() => run(a, undefined, { tasks })}
            >
              <ActionIcon code={a.code} />
              {hints?.[a.code] === undefined ? (
                (named?.[a.code] ?? text(a))
              ) : (
                <span className="flex flex-col">
                  <span>{named?.[a.code] ?? text(a)}</span>
                  <span className="text-xs text-muted-foreground">{hints[a.code]}</span>
                </span>
              )}
              {keys?.[a.code] === undefined ? null : (
                <DropdownMenuShortcut dir="ltr" aria-hidden>
                  {keysText(keys[a.code]!)}
                </DropdownMenuShortcut>
              )}
            </DropdownMenuItem>
          ))}
        {onFile.length ? (
          <>
            <DropdownMenuSeparator />
            {away ? (
              // While the file is away, its state names the group the
              // disabled actions are in, after the way to find the file.
              <DropdownMenuGroup>
                <DropdownMenuLabel>
                  {x.t(`done.result.${away}`, { defaultValue: away })}
                </DropdownMenuLabel>
                {find.map((a) => (
                  <DropdownMenuItem key={a.code} onClick={() => run(a)}>
                    <ActionIcon code={a.code} />
                    {text(a)}
                  </DropdownMenuItem>
                ))}
                {copies.map(fileItem)}
              </DropdownMenuGroup>
            ) : (
              copies.map(fileItem)
            )}
            {remakes.length ? (
              <DropdownMenuGroup>
                <DropdownMenuSeparator />
                <DropdownMenuLabel>{x.t("actionPane.changeThisFile")}</DropdownMenuLabel>
                {remakes.map(fileItem)}
              </DropdownMenuGroup>
            ) : null}
          </>
        ) : null}
        {link ? (
          <>
            {actions.length || onFile.length ? <DropdownMenuSeparator /> : null}
            <DropdownMenuItem onClick={() => copy(link)}>
              <ActionIcon code="copy_link" />
              {x.t("task.copyLink")}
            </DropdownMenuItem>
            <DropdownMenuItem render={<a href={link} target="_blank" rel="noreferrer" />}>
              <ActionIcon code="open_at_site" />
              {x.t("task.openAtSite")}
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
