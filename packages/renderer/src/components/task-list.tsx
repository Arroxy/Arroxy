// A list of downloads as Downloads and Done show them: rows in groups,
// the tasks a list added kept together under the list's row, picked one or
// several at a time, with a bar for what a selection can do. Every button
// is an action the core sent, on a task or on a set of them; one marked
// `confirm` asks first.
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
import {
  ChevronDown,
  FileX,
  FolderOpen,
  MoreHorizontal,
  Pause,
  Play,
  RotateCcw,
  X,
  Zap,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { StatusBar, Thumb, ToneIcon, useStatusText } from "@/components/task-bits";
import { Hinted, isCut } from "@/components/hint";
import { NoticeIcon } from "@/components/notice";
import { ListGrid, howOf, useListRow } from "@/components/list-grid";
import { OnSight } from "@/components/on-sight";
import {
  type Action,
  type Fill,
  type Task,
  type WriteReport,
  useNamedTasks,
  useSetActions,
  useStore,
} from "@/store";
import { useText } from "@/i18n";
import { useAct, useActionText } from "@/view/action";
import { placeActions, type Placing, shownActions } from "@/view/bar";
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
  filesGone,
  hasTitle,
  questionOf,
  rowNoticeOf,
  statusOf,
  titleOf,
  troubleFixes,
  troubleStatus,
  untilApart,
} from "@/view/task";
import { CodedText, StatusLine, TaskTitle } from "@/components/coded";
import { siteLinkOf } from "@/view/link";

/** The action as already confirmed, so its label promises no further question. */
const sure = (a: Action): Action => {
  const { confirm, ...done } = a;
  void confirm;
  return done;
};
/** The action as if on one thing, so its label names no count. */
export const unreached = (a: Action): Action => {
  const { reach, ...one } = a;
  void reach;
  return one;
};

/** Runs an action, asking first when the core marked it `confirm`; settles with the call's report when it went straight to the core. */
/** `what`: the set the action reaches, in words, which its confirming dialog says first. */
type Run = (
  a: Action,
  fills?: ReadonlyArray<Fill>,
  what?: string,
) => Promise<WriteReport | undefined> | undefined;
const RunCtx = createContext<Run>(() => undefined);
/**
 * The row whose ⋯ menu is open, by key, kept above the rows: a row that moves
 * to another section is drawn anew there, and its menu opens again with it.
 */
const MenuCtx = createContext<readonly [string | undefined, (key: string | undefined) => void]>([
  undefined,
  () => {},
]);
const useRun = () => useContext(RunCtx);
/** What measures a drawn row's height for the grid's virtualizer, by its `data-index`. */
const MeasureCtx = createContext<((el: HTMLElement | null) => void) | undefined>(undefined);

/**
 * A screen's way to run actions: `run`, and the `dialog` to render, which
 * asks before an action the core marked `confirm` and calls `after` once
 * the user goes ahead.
 */
function useRunner(after: () => void): { run: Run; dialog: ReactNode } {
  const x = useText();
  const label = useActionText();
  const act = useAct();
  const [confirming, setConfirming] = useState<{
    readonly a: Action;
    readonly fills: ReadonlyArray<Fill> | undefined;
    readonly what: string | undefined;
  }>();
  const asking = confirming?.a;
  const run: Run = (a, fills, what) => {
    if (!a.confirm) return act(a, fills);
    setConfirming({ a, fills, what });
    return undefined;
  };
  const dialog = (
    <Dialog open={asking !== undefined} onOpenChange={(o) => !o && setConfirming(undefined)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {asking
              ? x.t(`confirm.${asking.code}.title`, {
                  count: asking.reach?.count ?? 1,
                  defaultValue: label(asking),
                })
              : null}
          </DialogTitle>
          <DialogDescription>
            {confirming?.what ? <span className="block">{confirming.what}</span> : null}
            {asking ? x.t(`confirm.${asking.code}.body`, { defaultValue: "" }) : null}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => setConfirming(undefined)}>
            {x.t("confirm.keep")}
          </Button>
          <Button
            variant="destructive"
            onClick={() => {
              if (confirming) void act(confirming.a, confirming.fills);
              setConfirming(undefined);
              after();
            }}
          >
            {asking ? label(sure(asking)) : null}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
  return { run, dialog };
}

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
  /** The site its rows came from is named elsewhere, so they leave it out. */
  readonly omitSite?: boolean;
  /** The troubles the core counts among its tasks, each folding its tasks into one row. */
  readonly troubles?: ReadonlyArray<Trouble> | undefined;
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
        readonly nested?: boolean;
        readonly listTask?: undefined;
        readonly trouble?: undefined;
      }
    | {
        readonly task?: undefined;
        readonly listTask: string;
        readonly head?: Task;
        readonly kids: ReadonlyArray<Task>;
        readonly trouble?: undefined;
      }
    | {
        readonly task?: undefined;
        readonly listTask?: undefined;
        readonly trouble: Trouble;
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
): QRow[] {
  const out: QRow[] = [];
  // Each trouble 2 or more of whose tasks show folds them, first in the
  // group, in the core's order; one shown alone stays its own row.
  const folded = new Set<string>();
  for (const tr of troubles) {
    const ids = new Set(tr.tasks.map((t) => t.ref.id));
    const kids = list.filter((t) => ids.has(t.ref.id) && !folded.has(t.ref.id));
    if (tr.count < 2 || kids.length < 2) continue;
    for (const k of kids) folded.add(k.ref.id);
    out.push({ key: tr.key, ids: kids.map((k) => k.ref.id), trouble: tr, kids });
    if (expanded.has(tr.key))
      for (const k of kids) out.push({ key: k.ref.id, ids: [k.ref.id], task: k, nested: true });
  }
  const seen = new Set<string>();
  for (const t of list) {
    if (folded.has(t.ref.id)) continue;
    const from = t.origin.at(-1)?.task;
    if (!from) {
      out.push({ key: t.ref.id, ids: [t.ref.id], task: t });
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
 * has its task. Render `dialog`, which asks before an action the core
 * marked `confirm`.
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
  const known = [...all, ...elsewhere.tasks.filter((t) => !read.has(t.ref.id))];
  const shown = groups.map((g) => ({
    ...g,
    rows: rowsOf(g.key, g.tasks, known, expanded, g.troubles),
  }));
  const rows = shown.flatMap((g) => g.rows);
  const everyRow = every.flatMap((g) => rowsOf(g.key, g.tasks, known, expanded, g.troubles));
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
  const bulk = sel.picked.size > 0 && !shows(sel, selected);
  const pick = (key: string, how: How, from?: string) => {
    setSel(choose(sel, rows, key, how, from));
    const row = rows.find((r) => r.key === key);
    // A list's row opens its list's task, which it names before that
    // task's record has come.
    const opens = row?.task?.ref.id ?? row?.listTask;
    if (how === "plain" && opens) onSelect(opens);
  };
  // Every way into a task's details picks that task alone, so the two agree.
  const openTask = (id: string, through?: ReadonlyArray<string>) => {
    setSel({ picked: new Set([id]), anchor: id, base: new Set() });
    onSelect(id, through);
  };
  const open = (key: string) => {
    if (rows.some((r) => r.key === key)) pick(key, "plain");
  };
  // Closing the details drops a selection that was only that task, or a
  // row picked whole while it's gone, which would come back picked; the
  // details moving on to another, as a paste's questions step, take it along.
  const shownTask = useRef(selected);
  useEffect(() => {
    const was = shownTask.current;
    shownTask.current = selected;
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
  const { run, dialog } = useRunner(deselect);
  return {
    selected,
    run,
    dialog,
    /** Runs an action from the bulk bar, which a selection's end closes. */
    onSet: (a: Action) => {
      run(a);
      if (!a.confirm) deselect();
    },
    groups: shown,
    rows,
    /** The tasks the screen read, and any pick it didn't, by id. */
    known,
    sel,
    bulk,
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
    selectAll: () => setSel(allOf(sel, rows)),
    clear: () => setSel(none),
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
  const menu = useState<string>();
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
      <MenuCtx.Provider value={menu}>
        <MeasureCtx.Provider value={v.measureElement}>
          <ListGrid
            className="min-h-0 flex-1 overflow-y-auto border-t border-transparent px-2 pb-6 transition-colors data-scrolled:border-border"
            label={label}
            elementRef={list.grid}
            rows={list.rows}
            onPick={pick}
            onAll={list.selectAll}
            onClear={bulk ? list.clear : undefined}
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
              // before the heading is placed, every row draws.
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
                    className={cn("px-2", !g.dated && "pb-1", gi > 0 && "pt-3")}
                  >
                    <div
                      role="gridcell"
                      className={cn("flex items-center gap-2", g.dated && "sr-only")}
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
                          nested={r.nested}
                          on={selected === r.task.ref.id}
                          byDay={!!g.byDay}
                          dated={!!g.dated}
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
                          kids={r.kids}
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
    </RunCtx.Provider>
  );
}

/** The props every row shares: how it is picked, and whether a bulk selection is on, which shows every checkbox and hides the rows' own buttons. */
type RowProps = {
  row: QRow;
  /** Its place in the grid's virtualizer, which measures it. */
  index?: number;
  picked: boolean;
  bulk: boolean;
  pick: (key: string, how: How) => void;
};

/** A row's frame: focus, selection by click anywhere but its buttons, and its checkbox. */
function RowFrame({
  row,
  index,
  picked,
  bulk,
  pick,
  on,
  nested,
  title,
  onKeyed,
  children,
}: RowProps & {
  on?: boolean;
  nested?: boolean;
  title: string;
  /** Told, as the row itself gains or loses focus, whether the keyboard brought it there. */
  onKeyed?: (keyed: boolean) => void;
  children: React.ReactNode;
}) {
  const x = useText();
  const measure = useContext(MeasureCtx);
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
        pick(row.key, howOf(e));
      }}
      className={cn(
        "group flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 select-none hover:bg-muted/60 focus-visible:-outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring",
        picked && "bg-primary/10 hover:bg-primary/15",
        // The row whose details are open stands out from the rest of a selection. Its ring is a
        // shadow and focus an outline, so a focused row keeps both and neither is clipped at the corners.
        on && "bg-primary/15 ring-1 ring-primary/40 ring-inset",
        nested && "ms-8 rounded-s-none border-s",
      )}
    >
      <div role="gridcell" className="flex min-w-0 flex-1 items-center gap-2">
        <Checkbox
          tabIndex={-1}
          checked={picked}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            pick(row.key, e.shiftKey ? "range" : "toggle");
          }}
          aria-label={x.t("queue.selectOne", { title })}
          className={cn(
            "opacity-0 group-hover:opacity-100 pointer-coarse:opacity-100",
            (bulk || picked) && "opacity-100",
          )}
        />
        {children}
      </div>
    </div>
  );
}

function ListRow({
  head,
  kids,
  open,
  on,
  onToggle,
  ...p
}: RowProps & {
  head: Task | undefined;
  kids: ReadonlyArray<Task>;
  open: boolean;
  on: boolean;
  onToggle: () => void;
}) {
  const x = useText();
  const status = useStatusText();
  const label = useActionText();
  const run = useRun();
  const actions = useSetActions(kids.map((k) => k.ref.id));
  const startNow = actions.find((a) => a.code === "start_now");
  const title = head ? titleOf(head) : x.t("queue.aList");
  return (
    <RowFrame {...p} on={on} title={title}>
      {head ? <Thumb t={head} className="h-9 w-16" /> : <span className="h-9 w-16" />}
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
            {head ? <TaskTitle t={head} /> : <bdi>{title}</bdi>}
          </span>
        </span>
        <span className="block truncate text-xs text-muted-foreground">
          {/* Its downloads in this section, by what its site calls its entries once its record says. */}
          {head?.summary?.list
            ? x.t("queue.listRowOf", {
                count: kids.length,
                entryWord: head.summary.list.entryWord,
                status: status(statusOf(kids[0]!)),
              })
            : x.t("queue.listRow", { count: kids.length, status: status(statusOf(kids[0]!)) })}
        </span>
      </span>
      {/* While several are selected, the selection's bar holds the actions. */}
      {startNow && !p.bulk ? (
        <Hinted
          hint={label(startNow)}
          render={
            <Button
              size="icon-sm"
              variant="ghost"
              tabIndex={-1}
              className="opacity-50 group-hover:opacity-100 focus-visible:opacity-100"
              aria-label={label(startNow)}
              onClick={() => run(startNow)}
            />
          }
        >
          <Zap aria-hidden />
        </Hinted>
      ) : null}
      {p.bulk ? null : (
        <RowMenu rowKey={p.row.key} actions={actions} label={x.t("queue.moreForList")} />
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
  open,
  whole,
  onToggle,
  ...p
}: RowProps & {
  trouble: Trouble;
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
      onKeyed={(k) => {
        setCut(isCut(wordsRef.current));
        setKeyed(k);
      }}
    >
      {/* Where a task row has its picture: the chevron that shows its rows and
          its state's icon, on the row's own ground (a grey tile there read as a
          second box beside the checkbox), so its words start where a
          download's title does. */}
      <span className="flex h-9 w-16 shrink-0 items-center justify-center gap-1">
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
        <ToneIcon tone={s.tone} className="size-5" />
      </span>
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
          label={x.t("queue.moreForTrouble")}
          named={Object.fromEntries(trouble.actions.map((a) => [a.code, menuText(a)]))}
        />
      ) : null}
    </RowFrame>
  );
}

const quick: Record<string, typeof Pause> = {
  pause: Pause,
  resume: Play,
  resume_add: Play,
  resume_downloads: Play,
  retry: RotateCcw,
  try_now: Zap,
  start_now: Zap,
  show_folder: FolderOpen,
};

export function TaskRow({
  t,
  on,
  nested,
  byDay,
  dated,
  omitSite,
  onOpen,
  ...p
}: RowProps & {
  t: Task;
  on: boolean;
  nested: boolean | undefined;
  byDay: boolean;
  dated: boolean;
  omitSite: boolean;
  onOpen: (id: string) => void;
}) {
  const x = useText();
  const statusText = useStatusText();
  const label = useActionText();
  const run = useRun();
  const s = statusOf(t);
  const title = titleOf(t);
  // A download its add or the queue pauses: the button is the way past that pause, since
  // its own Pause would change nothing the person sees; the menu leads with it, and
  // the download's own Pause says it is only this one.
  const past = t.actions.find((a) => a.code === "resume_add" || a.code === "resume_downloads");
  const primary = past ?? t.actions.find((a) => quick[a.code]);
  const Icon = primary ? quick[primary.code]! : null;
  const menu = past
    ? [
        past,
        ...t.actions.filter((a) => a.code === "start_now"),
        ...t.actions.filter((a) => a !== past && a.code !== "start_now"),
      ]
    : t.actions;
  // A resume that reaches more than this row says how many, as the core counts them.
  const buttonText = primary
    ? primary.reach && primary.code === "resume_add"
      ? x.t("queue.resumeReaches", { label: label(primary), count: primary.reach.count })
      : label(primary)
    : undefined;
  const by = byOf(t);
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
      : images === undefined
        ? x.bytes(size)
        : x.t("done.images", { count: images, size: x.bytes(imagesSize ?? size) });
  const told = rowNoticeOf(t);
  // What it says of an ended download's files that aren't where it put
  // them; a state a newer core adds reads as its code.
  const gone = filesGone(t);
  const files = gone ? x.t(`done.result.${gone}`, { defaultValue: gone }) : undefined;
  return (
    <RowFrame {...p} on={on} nested={!!nested} title={title}>
      <Thumb t={t} className="h-9 w-16" />
      <span className="min-w-0 flex-1">
        <span
          className={cn(
            "block truncate text-sm font-medium",
            !hasTitle(t) && "font-normal text-muted-foreground",
          )}
        >
          <TaskTitle t={t} />
        </span>
        <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          <ToneIcon tone={s.tone} className="size-3.5" />
          <StatusLine
            s={s}
            ended={byDay ? "timeOfDay" : dated ? "dateTime" : "relative"}
            className={cn(
              // Under a day's heading it is short, so the uploader and the site give way first.
              inDone && "shrink-0",
              s.tone === "failed" && "text-destructive",
              s.tone === "person" && "text-foreground",
            )}
            // Cut where the row is narrow, as beside the details: whole under the pointer.
            title={inDone ? undefined : statusText(s, "relative")}
          />
          {/* The uploader and the site, each a whole field: one line high and clipped, so a
              field that doesn't fit wraps out of sight, the site first, rather than shrinking
              to its dot and an ellipsis.  The empty first item is the line's, which lets the
              uploader be the one that wraps out when nothing fits.  The group gives way
              before the state's words do. */}
          {by || site ? (
            <span className="hidden h-4 min-w-0 shrink-[100] flex-wrap overflow-hidden sm:flex">
              <span aria-hidden className="w-0" />
              {by ? (
                <span className="whitespace-nowrap">
                  <bdi>{x.t("queue.by", { by })}</bdi>
                </span>
              ) : null}
              {site ? (
                <span className={cn("whitespace-nowrap", by && "ms-1.5")}>
                  <bdi>{x.t("done.also", { what: site })}</bdi>
                </span>
              ) : null}
            </span>
          ) : null}
          {got ? (
            <span className="hidden shrink-0 sm:inline">
              <bdi>{x.t("done.also", { what: got })}</bdi>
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
              <bdi>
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
      ) : primary && Icon ? (
        <Button
          size="icon-sm"
          variant="ghost"
          tabIndex={-1}
          className="opacity-50 group-hover:opacity-100 focus-visible:opacity-100"
          aria-label={buttonText}
          title={buttonText}
          onClick={() => run(primary)}
        >
          <Icon aria-hidden />
        </Button>
      ) : null}
      {p.bulk ? null : (
        <RowMenu
          rowKey={p.row.key}
          actions={menu}
          label={x.t("queue.moreFor", { title })}
          link={siteLinkOf(t)}
          named={past ? { pause: x.t("queue.pauseThisOne") } : undefined}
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
  const actions = useSetActions(ids);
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
      (t) => ids.includes(t.ref.id) && t.actions.some((b) => b.code === a.code),
    );
    const shown = on.slice(0, 3);
    const names = new Intl.ListFormat(x.lang, { type: "unit" }).format(shown.map(titleOf));
    const rest = (a.reach?.count ?? on.length) - shown.length;
    return rest > 0 ? x.t("queue.reachMore", { names, count: rest }) : names;
  };
  const button = (a: Action) => {
    const props = {
      size: "sm" as const,
      variant: "outline" as const,
      className: cn(a.deletes && "text-destructive"),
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
  const counted = { count: ids.length, hidden: hiddenCount, filter };
  return (
    <div
      ref={bar}
      className="flex min-w-0 flex-1 items-center gap-2 text-sm"
      role="toolbar"
      aria-label={x.t("queue.selection")}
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
            {more.map(item)}
            {underCopy ? (
              <DropdownMenuItem onClick={copy}>{x.t("task.copyLinks")}</DropdownMenuItem>
            ) : null}
            {(more.length || underCopy) && under.length ? <DropdownMenuSeparator /> : null}
            {under.map(item)}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      {apart.length ? (
        <span className="ms-auto flex shrink-0 items-center gap-2 ps-4">{apart.map(button)}</span>
      ) : null}
    </div>
  );
}

/** A row's ⋯ menu: its actions, then, for a download with a link, Copy link and Open at the site. */
function RowMenu({
  rowKey,
  actions,
  label,
  link,
  named,
}: {
  rowKey: string;
  actions: ReadonlyArray<Action>;
  label: string;
  link?: string | undefined;
  /** Words for actions of this menu in place of their usual ones, by code. */
  named?: Readonly<Record<string, string>> | undefined;
}) {
  const x = useText();
  const s = useStore();
  const text = useActionText();
  const run = useRun();
  const copy = (to: string) =>
    void (navigator.clipboard?.writeText(to) ?? Promise.reject(new Error("No clipboard")))
      .then(
        () => true,
        () => false,
      )
      .then((copied) => s.toast({ key: copied ? "task.linkCopied" : "task.linkNotCopied" }));
  const [openKey, setOpenKey] = useContext(MenuCtx);
  return (
    <DropdownMenu
      open={openKey === rowKey}
      onOpenChange={(open) => setOpenKey(open ? rowKey : undefined)}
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
      <DropdownMenuContent align="end" className="w-52">
        {actions.map((a) => (
          <DropdownMenuItem
            key={a.code}
            variant={a.deletes ? "destructive" : "default"}
            onClick={() => run(a)}
          >
            {named?.[a.code] ?? text(a)}
          </DropdownMenuItem>
        ))}
        {link ? (
          <>
            {actions.length ? <DropdownMenuSeparator /> : null}
            <DropdownMenuItem onClick={() => copy(link)}>{x.t("task.copyLink")}</DropdownMenuItem>
            <DropdownMenuItem render={<a href={link} target="_blank" rel="noreferrer" />}>
              {x.t("task.openAtSite")}
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
