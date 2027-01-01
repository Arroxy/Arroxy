// A list of downloads as Downloads shows them: rows in groups,
// the tasks a list added kept together under the list's row, picked one or
// several at a time, with a bar for what a selection can do. Every button
// is an action the core sent, on a task or on a set of them; one marked
// `confirm` asks first, unless the person turned that question off.
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import {
  createContext,
  memo,
  useCallback,
  useContext,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { sortText } from "@arroxy/client/file";
import { keptLine, keptOf } from "@arroxy/client/status";
import { noticeWhy } from "@arroxy/client/text";
import { isPlace } from "@arroxy/contract/base";
import { ChevronDown, FileX, MoreHorizontal, X, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { WaitButtons } from "@/components/wait-buttons";
import { WorkingButton } from "@/components/working-button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  StatusBar,
  Thumb,
  ToneIcon,
  takenBy,
  useCountLine,
  useListLine,
  useStatusText,
} from "@/components/task-bits";
import { Hinted, isCut } from "@/components/hint";
import { LeftOutLine } from "@/components/left-out";
import { keysText } from "@/components/shortcut";
import { keysOf, runCommand, useArea, useCommand } from "@/commands/dispatch";
import { ariaKeys, type Keys } from "@/commands/keys";
import { Skeleton } from "@/components/ui/skeleton";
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
  type Counted,
  type Task,
  useListName,
  useNamedTasks,
  useOff,
  useCountsOnce,
  useWhole,
  useHeldNow,
  useSetActions,
  useRefSets,
  // oxlint-disable-next-line no-restricted-imports -- the lists here read it, their rows never
  useStore as useStoreInList,
  useStoreNow,
} from "@/store";
import { useText } from "@/i18n";
import {
  actionKey,
  asksValue,
  useAct,
  useActionText,
  useListActions,
  useOpenFile,
} from "@/view/action";
import { placeActions, type Placing, shownActions } from "@/view/bar";
import { heldWhy, isHeld } from "@/view/held";
import { takesAway } from "@/view/remake";
import { escapeIsFree } from "@/components/pane";
import { columnOfRows } from "@/components/page";
import { useWaited } from "@/view/plan";
import { cn } from "@/lib/utils";
import {
  type How,
  type Selection,
  choose,
  follow,
  hidden,
  isPicked,
  none,
  prune,
  settled,
  stillWhole,
  withComers,
} from "@/view/selection";
import {
  byOf,
  chosen,
  extraNameText,
  fetchParts,
  filesGone,
  firstFixOf,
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
import { CodedText, folderOf, OneLine, PathEnd, StatusLine, TaskTitle } from "@/components/coded";
import { siteLinkOf } from "@/view/link";
import { linkStoppedOf } from "@/view/linkStopped";
import { routeFixOf } from "@/view/routeFix";
import { type At, useActionPane, useGo } from "@/view/nav";
import { placeOf } from "@/view/openText";
import { ActionIcon, actionIcons } from "@/components/action-icon";
import { fileActions } from "@/view/fileActions";
import { unsavedIn } from "@/view/refused";
import { type Run, useAsked, useRunner } from "@/view/run";
import { useShown } from "@/view/shown";
import { trashAction, useTrash, withFiles } from "@/view/trash";
import {
  type Cells,
  type Columns,
  StatusCell,
  TableCells,
  TableCtx,
  tableLine,
  useDoneOf,
} from "@/components/downloads-table";
import { folderOfTask, progressOf, qualityOf, sizeOf } from "@/view/doneSort";
import { rowsWithin } from "@/view/downloads";
import { movedUnder, type Seen } from "@/view/place";
import { alike, sameRow } from "@/view/sameRow";
import { stuckOf } from "@/view/siteWait";
import { bareWords, valueText } from "@/view/value";
import {
  allAmong,
  countedOf,
  type DownloadRow,
  type Group,
  inSight,
  isOver,
  openedByFind,
  pickAmong,
  rowsOf,
  standsForList,
  unsettledByFind,
  type Trouble,
  type WholeList,
  withUnder,
} from "@/view/downloadRows";

/** The action as if on one thing, so its label names no count. */
export const unreached = (a: Action): Action => {
  const { reach, ...one } = a;
  void reach;
  return one;
};

const RunCtx = createContext<Run>(() => undefined);
/** Moves downloads' files to the trash, asking where it must. */
const TrashCtx = createContext<(tasks: ReadonlyArray<Task>) => void>(() => undefined);
/** What the picks leave of a finished list, as filters of the core (`TaskListState.within`). */
const WithinCtx = createContext<object>({});
const narrowing = (within: object) => Object.keys(within).length > 0;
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

/** What the bulk selection `of` was asked to do and hasn't shown done yet (`TaskListState.onSet`). */
type Work = {
  /** Its own, whatever its selection has lost since. */
  readonly key: object;
  readonly of: Selection;
  /** What it could do at the first press. */
  readonly actions: ReadonlyArray<Action>;
  readonly going: number;
  /** The codes of those the core refused or that failed, not pressed again since. */
  readonly refused: ReadonlyArray<string>;
};

// The troubles open now, kept for the window's life, so a trouble opened
// stays open as its rows change, Downloads is left and shown again, or a
// Find unfolds it for a while.
const openTroubles = new Set<string>();
// The finished lists the person opened or closed while words stand in Find, kept until the
// words change, as those are when Downloads is left and shown again.
type Turned = { readonly words: string; readonly to: ReadonlyMap<string, boolean> };
let turnedKept: Turned | undefined;

/** What narrows nothing. */
const nothing = {};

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
  within = nothing,
  coming,
  selected,
  onSelect,
  drawn = false,
}: {
  groups: ReadonlyArray<Group>;
  every?: ReadonlyArray<{
    readonly key: string;
    readonly tasks: ReadonlyArray<Task>;
    readonly troubles?: ReadonlyArray<Trouble> | undefined;
    readonly lists?: ReadonlyArray<WholeList> | undefined;
    readonly finished?: boolean;
  }>;
  all: ReadonlyArray<Task>;
  /** What narrows the finished part, as filters of the core, which an open list's finished downloads are read by, and its Remove and Move to trash reach by. */
  within?: object;
  /**
   * Which list these are the rows of, as its picks tell it, and whether more of
   * what is still to come has yet to join it: Select all then takes each as it
   * comes, and offers nothing until the last is in.
   */
  coming?: { readonly of: string; readonly more: boolean } | undefined;
  selected: string | undefined;
  /** Opens a task's details, or none; `through`: the tasks they step through. */
  onSelect: (id: string | undefined, through?: ReadonlyArray<string>) => void;
  /** A demonstration's rows: the lists the person opened in Downloads itself are neither read nor changed. */
  drawn?: boolean;
}) {
  const [chosen, setChosen] = useState<Selection>(none);
  // Counts the picks the person makes, and what takes one of them out of sight: until it goes up,
  // the bar's buttons stand while their downloads change.
  const [picks, setPicks] = useState(0);
  const setSel = (to: Selection) => {
    setChosen(to);
    setPicks((n) => n + 1);
  };
  const [work, drawWork] = useState<Work>();
  const nowWork = useRef(work);
  const setWork = (to: Work) => {
    nowWork.current = to;
    drawWork(to);
  };
  const working = work?.of === chosen && work.going > 0 ? work : undefined;
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set(openTroubles));
  /** What finished or was cancelled under these lists, of what the filters leave. */
  const finishedIn = (lists: ReadonlyArray<string>) => ({
    _tag: "task",
    where: { ...within, origin: [...lists].sort(), section: ["done"], listTask: false },
  });
  const read = new Set<string>(all.map((t) => t.ref.id));
  // The picks and the lists' heads `all` doesn't hold, read by id.
  const elsewhere = useNamedTasks({
    ids: [
      ...[...new Set([...chosen.picked, ...chosen.base])].filter((id) => !read.has(id)),
      // A list's one row is its outermost list's, any other its innermost's.
      ...all.flatMap((t) =>
        [t.origin[0]?.task, t.origin.at(-1)?.task].flatMap((head) =>
          head !== undefined && !read.has(head) ? [head] : [],
        ),
      ),
    ],
  });
  // What each open list's one row has in the finished part: read from the
  // core, and, for one still going, from the window's own tasks, which hold a
  // download as it finishes, before that read does, so its row is never
  // without it.
  const { tasks: live, downloadsComing } = useStoreInList();
  // While words stand in Find, the finished lists with a match open by themselves, and what
  // the person opens or closes of them holds until the words change: clearing them brings
  // back what was open before.
  const words = "text" in within && typeof within.text === "string" ? within.text : "";
  const foundIn =
    words === "" ? [] : groups.flatMap((g) => (g.finished ? g.tasks.filter(standsForList) : []));
  const counted = useCountsOnce(
    foundIn.length === 0 ? undefined : finishedIn(foundIn.map((t) => t.ref.id)),
    "origin",
  );
  // As a list joins or leaves them, the last answers for the same filters stay until the new
  // ones are whole, so no open list closes or empties meanwhile.
  const last = useRef<{
    readonly within: object;
    readonly counts?: ReadonlyArray<Counted>;
    readonly under?: ReadonlyArray<Task>;
  }>({ within });
  if (last.current.within !== within) last.current = { within };
  if (counted) last.current = { ...last.current, counts: counted };
  const [turned, setTurned] = useState(drawn ? undefined : turnedKept);
  const over = turned !== undefined && turned.words !== words;
  useEffect(() => {
    if (!over) return;
    turnedKept = undefined;
    setTurned(undefined);
  }, [over]);
  const found = new Set(foundIn.map((t) => `list:${t.ref.id}`));
  const counts = new Map(
    (last.current.counts ?? []).map((g) => [g.key["origin"]!, g.count] as const),
  );
  const expanded = new Set([...opened, ...openedByFind(foundIn, words, counts)]);
  if (!over)
    for (const [key, open] of turned?.to ?? [])
      // One going again is no longer Find's to open.
      if (!found.has(key)) continue;
      else if (open) expanded.add(key);
      else expanded.delete(key);
  const openLists = [
    ...new Set(
      groups.flatMap((g) =>
        (g.finished ? g.tasks.map((t) => t.ref.id) : (g.lists ?? []).map((l) => l.id)).filter(
          (id) => expanded.has(`list:${id}`),
        ),
      ),
    ),
  ];
  const under = useWhole<Task>(openLists.length > 0 ? finishedIn(openLists) : undefined, "added");
  if (under !== undefined && under.more === undefined)
    last.current = { ...last.current, under: under.records };
  const paged =
    openLists.length === 0
      ? []
      : under !== undefined && under.more === undefined
        ? under.records
        : [...(last.current.under ?? []), ...(under?.records ?? [])];
  const going = new Set(groups.flatMap((g) => (g.lists ?? []).map((l) => l.id)));
  const finished = [
    ...new Map(
      [
        ...paged,
        ...live.filter(
          (t) =>
            t.state._tag === "done" &&
            !t.summary?.list &&
            openLists.includes(t.origin[0]?.task ?? "") &&
            going.has(t.origin[0]?.task ?? ""),
        ),
      ].map((t) => [t.ref.id, t] as const),
    ).values(),
  ].filter((t) => !read.has(t.ref.id));
  const finishedIds = new Set<string>(finished.map((t) => t.ref.id));
  const known = [
    ...all,
    ...finished,
    ...elsewhere.tasks.filter((t) => !read.has(t.ref.id) && !finishedIds.has(t.ref.id)),
  ];
  const shown = groups.map((g) => ({
    ...g,
    rows: rowsOf(g, known, expanded, finished),
  }));
  const rows = shown.flatMap((g) => g.rows);
  const everyRow = every.flatMap((g) => rowsOf(g, known, expanded, finished));
  const there = new Set<string>(known.map((t) => t.ref.id));
  // What began the selection, where that decides whether it is a bulk one, until nothing is
  // picked or another pick. A long-press on a touch screen starts one, which stays on, even of
  // the task the details show; a right click picks one row for its menu, which is none, though
  // it opens no details.
  const [begun, setBegun] = useState<"press" | "menu">();
  const stands = prune(chosen, (id) => !elsewhere.complete || there.has(id));
  // What Select all took goes on taking rows until the last is in, whose draw it still takes, the
  // finished ones that wait for it too.  Of another list, as once a filter changes, it would act on
  // the part that had come, so it goes.
  const filled =
    stands.comes === undefined
      ? stands
      : stands.comes.of === coming?.of
        ? withComers(stands, rows, coming.of)
        : none;
  const taken = filled.comes !== undefined && coming?.more !== true ? settled(filled) : filled;
  // The one the details show stays picked, as they stay open.
  const detailed =
    begun !== "press" &&
    taken.picked.size === 1 &&
    selected !== undefined &&
    taken.picked.has(selected);
  const kept = detailed
    ? taken
    : inSight(
        taken,
        rows,
        everyRow,
        new Set([...expanded, ...unsettledByFind(foundIn, words, counts)]),
        [...known, ...(last.current.under ?? [])],
      );
  // What Select all takes, or what a row picked whole holds, a filter's matches or not, may have
  // yet to come, so the buttons would reach fewer than all.
  const waits =
    kept.comes !== undefined ||
    (downloadsComing !== undefined && (kept.whole !== undefined || !!kept.rows?.size));
  // Whether what the person sees as picked lost one, other than a list's own task or one that
  // ended under it, while the list stays picked and stands for both.
  const lost = () => {
    const lists = new Set<string>(
      rows.flatMap((r) => (r.listTask && isPicked(kept, r) ? [r.listTask] : [])),
    );
    return known.some(
      (t) =>
        chosen.picked.has(t.ref.id) &&
        !kept.picked.has(t.ref.id) &&
        !lists.has(t.ref.id) &&
        !(t.section === "done" && t.origin.some((o) => o.task && lists.has(o.task))),
    );
  };
  const unseen = kept !== chosen && lost();
  // A pick the core no longer has, or a row closed over, goes for good, so nothing later
  // brings it back.
  useEffect(() => {
    if (kept === chosen) return;
    setChosen(kept);
    if (unseen) setPicks((n) => n + 1);
    // Work that ends before the next draw finds it.
    nowChosen.current = kept;
    if (nowWork.current?.of === chosen) setWork({ ...nowWork.current, of: kept });
  }, [kept, chosen, unseen]);
  const own = follow(kept, everyRow);
  // Whether a selection is just what the details show: that task, or the
  // entries of the list's row whose task they show. Any other is a bulk selection, such as
  // an open finished list's row picked with the downloads under it, not by a plain pick.
  const shows = (x: Selection, id: string | undefined) =>
    (x.whole !== undefined || x.anchor === id || withUnder(x, rows) === x) &&
    ((x.picked.size === 1 && x.picked.has(id ?? "")) ||
      everyRow.some((r) => r.listTask !== undefined && r.listTask === id && same(r.ids, x.picked)));
  /** That task's row picked alone, as a plain pick does; one with no row yet by its id alone, its anchor. */
  const just = (id: string): Selection => {
    const list = rows.find((r) => r.listTask === id && r.over);
    return list
      ? choose(none, rows, list.key, "plain")
      : { picked: new Set([id]), anchor: id, base: new Set() };
  };
  useEffect(() => {
    if (begun && own.picked.size === 0) setBegun(undefined);
  }, [begun, own.picked.size]);
  const bulk =
    own.picked.size > 0 && (begun === "press" || (begun !== "menu" && !shows(own, selected)));
  const sel = bulk ? withUnder(own, rows) : own;
  const pickedTasks = known.filter((t) => sel.picked.has(t.ref.id));
  const asked = useAsked();
  // While an open list's downloads are still read, its row alone stands for them: each page
  // would be another set, whose actions the bar waits for.
  const reading = openLists.length > 0 && (under === undefined || under.more !== undefined);
  // A row closed or opened may drop picks as a click does, so nothing offered before it stands.
  const offered = useSetActions(
    bulk && !waits ? [...(reading ? own : sel).picked] : [],
    [picks, ...expanded].join(" "),
  );
  // While a pick narrows what a finished list's row shows, the Remove of a selection with one in
  // it takes what is left of that list, beside the other rows picked: the two sets' as one.
  // One the pick hides, or whose row isn't read, loses nothing to it.
  const narrowed = bulk && !waits && narrowing(within);
  const lists = new Set<string>(
    narrowed ? pickedTasks.flatMap((t) => (standsForList(t) && isOver(t) ? [t.ref.id] : [])) : [],
  );
  const unread = narrowed && [...sel.picked].some((id) => !there.has(id));
  // A download the pick hides isn't in its list's part, which an open list's rows show; nor is
  // one that failed or still goes, whose row is its own.
  const inView = new Set(rows.flatMap((r) => r.ids));
  const others = known.flatMap((t) =>
    sel.picked.has(t.ref.id) &&
    !lists.has(t.ref.id) &&
    !(
      t.section === "done" &&
      t.origin.some(
        ({ task: of }) =>
          of !== undefined &&
          lists.has(of) &&
          (!expanded.has(`list:${of}`) || inView.has(t.ref.id)),
      )
    )
      ? [t.ref.id]
      : [],
  );
  const parts = useRefSets(
    lists.size === 0
      ? []
      : [
          rowsWithin([...lists], within),
          ...(others.length === 0 ? [] : [{ _tag: "task", where: { ids: others.sort() } }]),
        ],
  );
  const setActions = (
    lists.size === 0 && !unread
      ? offered
      : [
          ...offered.filter((a) => a.code !== "remove"),
          ...(unread
            ? []
            : joined(parts.map((p) => p && (p.actions.find((a) => a.code === "remove") ?? null)))),
        ]
  ).map((a) => asked(a, { tasks: pickedTasks }));
  const nowOffered = useRef(setActions);
  nowOffered.current = setActions;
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
    // A selection at work has done its part: a pick meanwhile adds nothing to it, though a row
    // of it can still be taken out.
    const drops = how === "toggle" && rows.some((r) => r.key === key && isPicked(sel, r));
    setSel(stillWhole(pickAmong(working && !drops ? none : sel, rows, key, how, from), everyRow));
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
    setSel(just(id));
    setBegun(undefined);
    onSelect(id, through);
  };
  const open = (key: string) => {
    if (rows.some((r) => r.key === key)) pick(key, "plain");
  };
  // A long-press: while a selection is on it adds or removes the row; else it
  // starts one of the row alone, opening nothing.
  const press = (key: string) => {
    if (bulk && !working) return pick(key, "toggle");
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
    if (was && !selected && (own.picked.size === 0 || shows(own, was))) setSel(none);
    else if (was && selected && shows(own, was) && !shows(own, selected)) setSel(just(selected));
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- runs as the details close; `own` and `shows` are read as they are then
  }, [selected]);
  // Clears a bulk selection from its bar and gives focus back to the list,
  // since the bar it was in goes away.
  const grid = useRef<HTMLDivElement>(null);
  const nowChosen = useRef(chosen);
  nowChosen.current = chosen;
  const close = (o?: FocusOptions) => {
    setSel(none);
    requestAnimationFrame(() =>
      grid.current?.querySelector<HTMLElement>('[data-key][tabindex="0"]')?.focus(o),
    );
  };
  const deselect = () => close();
  const { run: send, runAsking, dialog } = useRunner(deselect);
  const showing = useShown(known);
  /** Settles once the window shows the change, which is when its button is done. */
  const run: Run = (a, fills, reached) => {
    const shows = showing(a);
    return send(a, fills, reached)?.then(shows);
  };
  const files = useTrash(within, () => bulk && deselect());
  const place = (at: ListMenu["at"]) =>
    at && {
      anchor: { getBoundingClientRect: () => new DOMRect(at.x, at.y, 0, 0) },
      align: "start" as const,
      sideOffset: 0,
      // Another menu that has opened since keeps the focus, and so does a question an item asks
      // or a field it opens.
      finalFocus: () =>
        menu?.at === at &&
        !document.activeElement?.closest("[role=dialog], input") &&
        (rowOf(grid.current, at.row) ?? true),
    };
  return {
    selected,
    /** Whether the core has answered or refused the read of the lists' tasks: one missing then is gone. */
    headsRead: !elsewhere.reading,
    run,
    runAsking,
    within,
    dialog: (
      <>
        {dialog}
        {files.dialog}
      </>
    ),
    /** Moves the files of these downloads to the trash, those of a finished list's row all of them. */
    trash: files.trash,
    /**
     * Runs an action from the bulk bar, which closes once the window shows it done, with every
     * other pressed meanwhile; one the core refused, that failed, or that asks in the side pane
     * first leaves the selection to press again.
     */
    onSet: (a: Action) => {
      // As the core offers it now: another's work may have changed the downloads since the bar drew it.
      const live = setActions.find((o) => o.code === a.code) ?? a;
      const sent = run(live, undefined, {
        tasks: pickedTasks,
        latest: () => nowOffered.current.find((o) => o.code === a.code),
      });
      if (sent === undefined) return undefined;
      const last = nowWork.current;
      const at =
        last?.of === chosen && last.going > 0
          ? last
          : { key: {}, of: chosen, actions: setActions, going: 0, refused: [] };
      const others = at.refused.filter((code) => code !== a.code);
      setWork({ ...at, going: at.going + 1, refused: others });
      // One pressed on another selection since has its own.
      const ended = (saved: boolean) => {
        const was = nowWork.current;
        if (was?.key !== at.key) return undefined;
        const refused = saved ? was.refused : [...was.refused, a.code];
        const now = { ...was, going: was.going - 1, refused };
        setWork(now);
        return now;
      };
      return sent.then(
        (r) => {
          const now = ended(r !== undefined && unsavedIn(r) === undefined);
          if (now === undefined || now.going > 0 || now.refused.length > 0) return;
          // A selection made meanwhile stays; one whose downloads all left still gives its focus back.
          if (nowChosen.current !== now.of) return;
          // A focus that has moved on meanwhile stays where it is.
          const focus = document.activeElement;
          const here =
            focus === null || focus === document.body || focus.closest("[role=toolbar]") !== null;
          // By now the rows may have moved to a long list's end, where it mustn't follow them.
          if (here) close({ preventScroll: true });
          else setSel(none);
        },
        (e: unknown) => {
          ended(false);
          throw e;
        },
      );
    },
    groups: shown,
    rows,
    /** The tasks the screen read, and any pick it didn't, by id. */
    known,
    pickedTasks,
    /** The ids picked, as a person counts them (`countedOf`). */
    counted: countedOf(sel, rows),
    sel,
    bulk,
    /** What a bulk selection can do; none until the core says. */
    setActions,
    /**
     * The same as its bar shows it: while any of it is at work, as it was at the first press, so
     * no Resume takes the place of the Pause just pressed.
     */
    barActions: working?.actions ?? setActions,
    /** Whether the bulk selection waits for rows still to come before it can do anything. */
    waits: bulk && waits,
    /** Whether an action of the bulk selection is at work (`onSet`). */
    working: working !== undefined,
    menus: { menu, setMenu, ask, place, removes },
    hiddenCount: hidden(sel, rows),
    pick,
    open,
    openTask,
    deselect,
    grid,
    expanded,
    toggle: (key: string) => {
      if (found.has(key)) {
        const to = new Map(over ? [] : turned?.to);
        turnedKept = { words, to: to.set(key, !expanded.has(key)) };
        return setTurned(turnedKept);
      }
      const next = flip(opened, key);
      if (rows.some((r) => r.key === key && r.trouble))
        if (next.has(key)) openTroubles.add(key);
        else openTroubles.delete(key);
      setOpened(next);
    },
    press,
    selectAll: () => {
      setSel(
        stillWhole(
          allAmong(working ? none : sel, rows, coming?.more ? coming.of : undefined),
          everyRow,
        ),
      );
      if (begun === "menu") setBegun(undefined);
    },
    /** Drops what is picked; none while that is just what the details show, which closing them drops. */
    clear: bulk || begun === "menu" ? () => setSel(none) : undefined,
  };
}
export type TaskListState = ReturnType<typeof useTaskList>;

/**
 * What the rows take of `list` and `table`, the same objects while only
 * records change: a core message then draws the rows whose own record it
 * moved, not every row in view. Each call reaches the list as it is then.
 */
function useRowsTake(list: TaskListState, columns: Columns | undefined) {
  const at = useRef(list);
  at.current = list;
  const [calls] = useState(() => ({
    run: ((...a) => at.current.run(...a)) as Run,
    trash: (tasks: ReadonlyArray<Task>) => at.current.trash(tasks),
    press: (key: string) => at.current.press(key),
    pick: (key: string, how: How) => at.current.pick(key, how),
    toggle: (key: string) => at.current.toggle(key),
    openTask: (id: string, through?: ReadonlyArray<string>) => at.current.openTask(id, through),
    ask: (to: NonNullable<ListMenu["at"]>, own: RowsMenu) => at.current.menus.ask(to, own),
    place: (to: ListMenu["at"]) => at.current.menus.place(to),
  }));
  const { menu, setMenu, removes } = list.menus;
  const menus = useMemo(
    () => ({ menu, setMenu, removes, ask: calls.ask, place: calls.place }),
    [menu, setMenu, removes, calls],
  );
  const kept = useRef(columns);
  if (
    columns === undefined ||
    kept.current === undefined ||
    !alike(columns.cells, kept.current.cells)
  )
    kept.current = columns;
  return { ...calls, menus, columns: kept.current };
}

/** The Removes of sets with nothing in common as one, null where a set offers none; none while a set isn't read. */
const joined = (removes: ReadonlyArray<Action | null | undefined>): ReadonlyArray<Action> => {
  if (removes.some((a) => a === undefined)) return [];
  const all = removes.filter((a) => a != null);
  const [first] = all;
  if (first === undefined || all.length === 1) return all;
  const count = all.reduce((n, a) => n + (a.reach?.count ?? 0), 0);
  const batch = all.flatMap((a) => (a.call as { batch: ReadonlyArray<unknown> }).batch);
  return [
    { ...first, confirm: true, reach: { ...first.reach, count }, call: { ...first.call, batch } },
  ] as ReadonlyArray<Action>;
};

/**
 * How many rows the grid draws whole: past it, only those near the view
 * draw, so a queue of thousands, its troubles unfolded, scrolls and
 * updates as one of a few dozen does.
 */
const drawnWhole = 150;
/** How tall the table's headings are, in px, which its rows scroll under. */
const headsHeight = 33;

/** The grid of a `useTaskList`'s groups, each under its heading, and under the last, a `footer` line. */
export function TaskGrid({
  list,
  label,
  footer,
  coming,
  table,
  order,
}: {
  list: TaskListState;
  label: string;
  /** What picks the rows and what they run by: another starts the list from its top. */
  order?: string;
  footer?: ReactNode;
  /** While more rows are still to come: how far that is, under the grid, in place of `footer`. */
  coming?: ReactNode;
  /** Draws the rows as a table of these columns, under `heads`; as cards without it. */
  table?: { readonly columns: Columns; readonly heads: ReactNode } | undefined;
}) {
  const x = useText();
  const { sel, bulk, selected } = list;
  const take = useRowsTake(list, table?.columns);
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
      const count = list.counted.size;
      const hidden = list.hiddenCount;
      const one = tasks.find((t) => list.counted.has(t.ref.id));
      // What no row shown says: the one download's name, or that a filter hides some.
      const what =
        count === 1 && one
          ? titleOf(one)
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
  const kind = table ? "table" : "cards";
  // Where many rows are new, as at a letter in Find, those near the view show first and the rest of
  // a list drawn whole right after, so nobody waits for rows out of sight.  One drawn stays drawn.
  const short = items.length <= drawnWhole ? items.join() : undefined;
  const whole = useDeferredValue(short) === short;
  const drawnLast = useRef<ReadonlySet<string>>(new Set());
  // How tall a row not drawn yet is taken to be: as most of those drawn are, which the text size
  // decides (below).
  const rowHeight = useRef({ cards: 48, table: 32 });
  const v = useVirtualizer({
    count: items.length,
    getScrollElement: () => list.grid.current,
    estimateSize: (i) => (heads.has(i) ? 28 : rowHeight.current[kind]),
    // Never rounded, as its own measuring is: with larger text a row has parts of a pixel, and the
    // rows drawn would take another room than their places say.
    measureElement: (el, entry) =>
      entry?.borderBoxSize[0]?.blockSize ?? el.getBoundingClientRect().height,
    // The table's headings stay over the rows.
    scrollPaddingStart: table ? headsHeight : 0,
    getItemKey: (i) => items[i]!,
    // Until the grid is measured, the window's height stands in for its own:
    // with none, the first draw would draw every row, and each asks for its
    // picture.
    initialRect: { width: 0, height: window.innerHeight },
    overscan: 8,
    // Up to `drawnWhole` rows all draw; past it, those near the view, every
    // heading and the focused row.
    rangeExtractor: (range) => {
      if (short !== undefined) {
        if (whole) return items.map((_, i) => i);
        const near = new Set(defaultRangeExtractor(range));
        return items.flatMap((k, i) =>
          heads.has(i) || near.has(i) || drawnLast.current.has(k) ? [i] : [],
        );
      }
      const at = items.indexOf(focusAt ?? "");
      return [
        ...new Set([...heads, ...defaultRangeExtractor(range), ...(at < 0 ? [] : [at])]),
      ].sort((a, b) => a - b);
    },
  });
  // Rows that come or go above the view leave those in view where they are, but not at the very
  // top, where what is new shows at once, except while the list loads under the pointer or with
  // focus in it, nor while the person scrolls, nor as another order starts from its top.  The browser's own scroll anchoring is off (`overflow-anchor`), or both
  // would move the list.
  const seen = useRef<{
    readonly at: number;
    readonly rows: ReadonlyArray<Seen>;
    /** Noted while the person scrolled, who may have gone on from there since. */
    readonly passing: boolean;
  }>({ at: 0, rows: [], passing: false });
  const placed = useRef({ items, order });
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- any draw may move or measure rows; it redraws only after moving the view, which the next run finds in place
  useLayoutEffect(() => {
    const el = list.grid.current;
    if (!el) return;
    const last = placed.current;
    placed.current = { items, order };
    // Takes in the sizes of rows measured as they were drawn just now.
    drawnLast.current = new Set(v.getVirtualItems().map((r) => String(r.key)));
    const startOf = (i: number) => v.measurementsCache[i]?.start;
    const offset = v.scrollOffset ?? 0;
    // A scroll whose event is still to come, as to a row the keys went to, stands: the place it
    // leaves is none to keep.  Where the list got too short for its place, the browser moved it
    // up to its end, which is no scroll of anyone's.
    const past = el.scrollTop - offset;
    const goes = past > 1 || (past < -1 && el.scrollTop < el.scrollHeight - el.clientHeight - 1);
    const scrolling = v.scrollDirection !== null;
    const still = !scrolling && !seen.current.passing && !goes;
    if (still && last.order === order && !alike(last.items, items)) {
      const by = movedUnder(seen.current.rows, ({ key, index }) =>
        startOf(items[index] === key ? index : items.indexOf(key)),
      );
      // From the place the rows were seen at: the virtualizer has already made up for some of
      // the sizes that `by` holds whole.
      const to = by === undefined ? offset : seen.current.at + by;
      if (Math.abs(to - offset) >= 1) {
        el.scrollTop = to;
        // Told at once, or a row it measures before the scroll's event would scroll from the old place.
        v.scrollOffset = el.scrollTop;
        // The rows near the new place are drawn before anything shows, not with that event.
        redraw();
      }
    }
    // The rows in view by their places, not by what is drawn, which is still around the old one
    // after a write above.
    const at = v.scrollOffset ?? 0;
    const rows: Array<Seen> = [];
    if (
      at >= (v.measurementsCache[0]?.end ?? 0) ||
      (coming !== undefined && el.matches(":hover, :focus-within"))
    )
      for (let i = v.getVirtualItemForOffset(at)?.index ?? items.length; i < items.length; i++) {
        const start = startOf(i);
        if (start === undefined || start >= at + el.clientHeight) break;
        if (!heads.has(i)) rows.push({ key: items[i]!, index: i, start });
      }
    seen.current = { at, rows, passing: scrolling };
  });
  // A pane opened beside the list turns the table into cards, whose rows are taller, and closed
  // turns them back: they are measured again, and the row the person was at stays in view, the
  // one with focus, else the first that showed.
  const scrolled = v.scrollOffset ?? 0;
  // Noted as each view is drawn: while the next one is, the places are already by its heights.
  const top = useRef<string>(undefined);
  // Every row drawn is measured anew.  The places are read in between: a height is kept only
  // where it differs from the one its row's place has, which `measure` leaves as it was.
  const measureAgain = (el: HTMLElement) => {
    v.measure();
    v.getTotalSize();
    for (const row of el.querySelectorAll<HTMLElement>("[data-index]")) v.measureElement(row);
  };
  // Takes the rows not drawn to be as tall as most of those drawn are, and says whether that is
  // another height than before.
  const guessAgain = (el: HTMLElement) => {
    const sizes = v
      .getVirtualItems()
      .filter((it) => !heads.has(it.index))
      .map((it) => it.size)
      .sort((a, b) => a - b);
    const usual = sizes[sizes.length >> 1];
    // None, or no height, as while the list is hidden.
    if (!usual || Math.abs(usual - rowHeight.current[kind]) < 0.01) return false;
    if (sizes.filter((h) => Math.abs(h - usual) < 0.01).length * 2 <= sizes.length) return false;
    rowHeight.current[kind] = usual;
    measureAgain(el);
    return true;
  };
  const was = useRef({ kind, order });
  useLayoutEffect(() => {
    const el = list.grid.current;
    const last = was.current;
    was.current = { kind, order };
    if (!el) return;
    if (last.order !== order) return v.scrollToOffset(0);
    if (last.kind === kind) return;
    measureAgain(el);
    // Before it scrolls: a guess changed after it would leave the row where the old one put it.
    guessAgain(el);
    if (scrolled === 0 && !el.contains(document.activeElement)) return;
    const focusedRow = document.activeElement && el.contains(document.activeElement);
    const at = items.indexOf(
      (focusedRow ? rowKeyOf(document.activeElement!) : undefined) ?? top.current ?? "",
    );
    if (at >= 0) v.scrollToIndex(at, { align: focusedRow ? "center" : "start" });
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- runs as the view or the order changes; the rest is read as it is then
  }, [kind, order]);
  // A wrong guess changes the list's height with each row drawn, and a browser drops the moves of
  // a pulled scroll bar during which it changed: pulled to its end, the bar left a list of
  // thousands halfway.  So a wrong guess is put right as soon as rows are drawn, and the first row
  // in view stays where it is.
  useLayoutEffect(() => {
    const el = list.grid.current;
    if (!el) return;
    const at = el.scrollTop;
    const first = v.getVirtualItems().find((it) => !heads.has(it.index) && it.end > at);
    top.current = first && items[first.index];
    if (!guessAgain(el) || !first || at === 0) return;
    v.getTotalSize();
    const now = v.measurementsCache[first.index]?.start;
    if (now !== undefined) v.scrollToOffset(now + at - first.start);
  });
  const drawn = new Map(v.getVirtualItems().map((it) => [it.index, it]));
  let next = 0;
  // The headings are the table's first row.
  const first = table ? 2 : 1;
  return (
    <TableCtx.Provider value={take.columns}>
      <RunCtx.Provider value={take.run}>
        <TrashCtx.Provider value={take.trash}>
          <WithinCtx.Provider value={list.within}>
            <PressCtx.Provider value={take.press}>
              <MenuCtx.Provider value={take.menus}>
                <MeasureCtx.Provider value={v.measureElement}>
                  <ListGrid
                    className={cn(
                      // A place as tall as what it holds counts one row of it, under the headings of a
                      // table: `flex-1`, whose basis is a percentage, would count them all.
                      "shrink grow basis-0 pb-6 [overflow-anchor:none]",
                      table ? "min-h-24" : "min-h-14",
                      table
                        ? "scroll-pt-8 overflow-auto px-2 *:min-w-[var(--cols-min)]"
                        : cn(
                            "overflow-y-auto border-t border-transparent transition-colors data-scrolled:border-border",
                            columnOfRows,
                          ),
                    )}
                    {...(table ? { style: table.columns.style } : {})}
                    label={label}
                    elementRef={list.grid}
                    rows={list.rows}
                    onPick={list.pick}
                    onAll={list.selectAll}
                    onClear={list.clear}
                    onOpen={list.open}
                    onFocusRow={onFocusRow}
                    rowCount={items.length + first - 1}
                    // A group's first row comes into view with its heading.
                    reveal={(key) => {
                      const i = items.indexOf(key);
                      v.scrollToIndex(heads.has(i - 1) ? i - 1 : i);
                    }}
                  >
                    {table?.heads}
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
                            aria-rowindex={head + first}
                            ref={v.measureElement}
                            // Its words start where its rows' pictures do.
                            className={cn(
                              "px-2",
                              !g.dated && "pb-1",
                              gi > 0 ? "pt-3" : table && "pt-2",
                            )}
                          >
                            <div
                              role="gridcell"
                              className={cn(
                                "flex flex-wrap items-center gap-x-2",
                                g.dated && "sr-only",
                              )}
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
                                <span
                                  className="text-xs text-muted-foreground tabular-nums"
                                  aria-hidden
                                >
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
                                <DrawnTroubleRow
                                  key={r.key}
                                  index={index}
                                  row={r}
                                  trouble={r.trouble}
                                  from={r.from}
                                  open={list.expanded.has(r.key)}
                                  picked={isPicked(sel, r)}
                                  whole={same(r.ids, sel.picked)}
                                  bulk={bulk}
                                  pick={take.pick}
                                  onToggle={() => take.toggle(r.key)}
                                />
                              ) : r.task ? (
                                <DrawnTaskRow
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
                                  pick={take.pick}
                                  // Choose opens the question with focus in the
                                  // pane, as it does from a paste.
                                  onOpen={(id) =>
                                    take.openTask(id, r.task && questionOf(r.task) ? [] : undefined)
                                  }
                                />
                              ) : r.over && r.head ? (
                                <DrawnFinishedListRow
                                  key={r.key}
                                  index={index}
                                  row={r}
                                  head={r.head}
                                  open={list.expanded.has(r.key)}
                                  on={selected === r.listTask}
                                  byDay={!!g.byDay}
                                  bySize={!!g.bySize}
                                  picked={isPicked(sel, r)}
                                  bulk={bulk}
                                  pick={take.pick}
                                  onToggle={() => take.toggle(r.key)}
                                />
                              ) : (
                                <DrawnListRow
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
                                  pick={take.pick}
                                  onToggle={() => take.toggle(r.key)}
                                />
                              ),
                            ];
                          })}
                          {gap(end, "gap:end")}
                          {g.more ? <OnSight onSight={g.more} /> : null}
                        </div>
                      );
                    })}
                  </ListGrid>
                </MeasureCtx.Provider>
                {(coming ?? footer) ? (
                  <p className="shrink-0 border-t px-4 py-1.5 text-center text-xs text-muted-foreground tabular-nums">
                    {coming ?? footer}
                  </p>
                ) : null}
              </MenuCtx.Provider>
            </PressCtx.Provider>
          </WithinCtx.Provider>
        </TrashCtx.Provider>
      </RunCtx.Provider>
    </TableCtx.Provider>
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
export function useLongPress(then: () => void) {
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

/** The props every row shares: how it is picked, and whether a bulk selection is on, which shows every checkbox and hides the rows' own buttons. */
type RowProps = {
  row: DownloadRow;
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
  name,
  cells,
  end,
  menu,
  onKeyed,
  onDouble,
  children,
}: RowProps & {
  on?: boolean;
  nested?: boolean;
  title: string;
  /** Its picture, or what stands in its place, first in the row, of the size `box` gives, `small` in a table. */
  lead: (box: string, small: boolean) => React.ReactNode;
  /** What it is called, drawn as a card draws it: a table's first column. */
  name: React.ReactNode;
  /** What it says in a table's other columns, in place of `children`; none for a row whose name runs across them. */
  cells?: () => Cells;
  /** Its ⋯ menu, last in a row of the table; a card's is among its `children`. */
  end: React.ReactNode;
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
  const columns = useContext(TableCtx);
  const table = columns !== undefined;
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
      aria-rowindex={index === undefined ? undefined : index + (table ? 2 : 1)}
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
        "group cursor-default rounded-md px-2 select-none [-webkit-touch-callout:none] hover:bg-muted/60 focus-visible:-outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring",
        table ? cn(tableLine, "min-h-8 py-0.5") : "flex items-center gap-2 py-1.5",
        picked && "bg-primary/10 hover:bg-primary/15",
        // The row whose details are open stands out from the rest of a selection. Its ring is a
        // shadow and focus an outline, so a focused row keeps both and neither is clipped at the corners.
        on && "bg-primary/15 ring-1 ring-primary/40 ring-inset",
        nested && !table && "ms-8 rounded-s-none border-s",
      )}
    >
      <div
        role="gridcell"
        {...(columns && !cells ? { "aria-colspan": columns.cells.length + 1 } : {})}
        className={cn(
          "flex min-w-0 items-center gap-2",
          table ? cn(nested && "ps-8", !cells && "[grid-column:1/-2]") : "flex-1",
        )}
      >
        <span className="group/lead relative flex shrink-0">
          {lead(table ? "h-5 w-9" : "h-9 w-16", table)}
          {/* Ringed in the page's colour over a picture, so it reads on any; its reach ends where a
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
            aria-label={x.t("queue.selectOne", { title: x.name.homeShort(title) })}
            className={cn(
              "absolute top-1/2 -translate-y-1/2 group-has-data-picture/lead:not-data-checked:border-background after:-inset-x-1",
              table ? "start-0 group-has-data-picture/lead:start-1" : "start-1",
              "opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 group-has-focus-visible:opacity-100",
              // Hidden on a touch screen, it takes no tap: the tap opens the row.
              bulk || picked ? "opacity-100" : "pointer-coarse:pointer-events-none",
            )}
          />
        </span>
        {table ? <span className="flex min-w-0 flex-1 items-center gap-1">{name}</span> : children}
      </div>
      {table ? <TableCells cells={cells?.()} end={end} /> : null}
    </div>
  );
}

/**
 * How a row's own buttons beside its ⋯ show: on a card always, on a line of the table under the
 * pointer, while the row has the keyboard's focus or one is at work, and never on a touch screen, where ⋯ holds it.
 */
const rowButton = (table: boolean) =>
  table
    ? "opacity-0 aria-busy:opacity-100 group-hover:opacity-100 group-focus-visible:opacity-100 focus-visible:opacity-100 pointer-coarse:hidden"
    : "opacity-50 aria-busy:opacity-100 group-hover:opacity-100 focus-visible:opacity-100";

/** A row's name, on one line; a list's chevron stands behind it, so every name starts at one edge. */
const rowName = "min-w-0 truncate text-sm font-medium";

/**
 * A finished row's notice (`rowNoticeOf`) in the few words a cell holds; its
 * own words where they are as few, or where none were written for its code.
 */
const noticeInShort = (x: ReturnType<typeof useText>, n: Task["notices"][number]) =>
  x.t(`table.told.${n.code}`, { ...n.params, defaultValue: x.code("notice", n) });

/**
 * A download's quality in a cell (`qualityOf`): its picture's size, the most
 * it may take while no more is known, and for sound its file type with its
 * bitrate. Undefined where nothing is known of it yet.
 */
const qualityText = (x: ReturnType<typeof useText>, t: Task, file: string | undefined) => {
  const { height, most, audioBitrate } = qualityOf(t);
  if (height !== undefined) return valueText(bareWords(x), "quality.height", height);
  if (most !== undefined) return x.t("add.line.height", { n: most });
  const type =
    t.kind !== "audio"
      ? undefined
      : file === undefined
        ? chosen(t, "container.audio")
        : /\.([a-z0-9]+)$/i.exec(file)?.[1]?.toLowerCase();
  const name = type === "auto" || type === "ask" ? undefined : (type as string | undefined);
  return (
    [
      name && x.t(`code.choice.container.audio.${name}`, { defaultValue: name.toUpperCase() }),
      audioBitrate && x.t("code.format.kbps", { n: Math.round(audioBitrate / 1000) }),
    ]
      .filter(Boolean)
      .join(" ") || undefined
  );
};

/** What a table's columns say of a record, whatever its state but for its status; a day's heading leaves the day to itself. */
function useRecordCells() {
  const x = useText();
  return (t: Task, byDay: boolean): Cells => {
    const size = sizeOf(t);
    const sort = t.summary?.sort;
    const file = t.outputs.find((o) => o.required && o.state === "delivered")?.files[0];
    const made = typeof file === "string" ? file : undefined;
    const folder = folderOfTask(t);
    const progress = progressOf(t);
    const quality = qualityText(x, t, made);
    const fetching = fetchParts(x, statusOf(t));
    const until = statusOf(t).values?.["left"];
    return {
      type:
        sort !== undefined
          ? sortText(x.t, sort)
          : t.kind && valueText(bareWords(x), "kind", t.kind),
      progress: progress === undefined ? undefined : <bdi>{x.percent(progress)}</bdi>,
      size: size === undefined ? undefined : <bdi>{x.bytes(size)}</bdi>,
      speed: fetching && <bdi>{fetching.speed}</bdi>,
      left: fetching && typeof until === "string" ? <bdi>{x.left(until)}</bdi> : undefined,
      channel: byOf(t) && <bdi title={byOf(t)}>{byOf(t)}</bdi>,
      site: t.site && <bdi>{x.name.site(t.site)}</bdi>,
      quality: quality && <span title={quality}>{quality}</span>,
      added: <span title={x.dateTime(t.added.at)}>{x.dayTime(t.added.at)}</span>,
      ended:
        "ended" in t.state ? (
          <span title={x.dateTime(t.state.ended)}>
            {byDay ? x.timeOfDay(t.state.ended) : x.dayTime(t.state.ended)}
          </span>
        ) : undefined,
      folder:
        folder === undefined ? undefined : isPlace(folder) ? (
          <span title={valueText(x, "folder", folder)}>
            {valueText(bareWords(x), "folder", folder)}
          </span>
        ) : (
          <PathEnd path={folder} />
        ),
    };
  };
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
  /** Whether the core has answered or refused the read of the lists' tasks: one missing then is gone. */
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
  const doneOf = useDoneOf();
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
  const first = useHeldNow(goes ? head : kids[0]);
  const pasts = (goes ? [head] : kids).map((k, i) => pastOf(i === 0 ? first! : k));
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
  const doing = whole
    ? listStatusOf(head, [...kids, ...whole])
    : listRowStatusOf(head, !goes && said[0] === kids[0] ? first! : said[0]!);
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
  const list = kids[0]?.origin.find((o) => o.task === p.row.listTask)?.list;
  const named = useListName(head || !headsRead ? undefined : list);
  // The heads are read again as another list or pick comes or goes: what was found once, a name
  // or that there is none, stays through that.
  const found = useRef<string | null>(undefined);
  if (named !== undefined) found.current = named;
  // The generic words show only for a list nothing names any more. Until that is known, a bar
  // holds the title's place, and a screen reader hears them.
  const coming = !head && found.current === undefined && (!headsRead || list !== undefined);
  const cue = useWaited(coming, 100);
  const title = head ? titleOf(head) : (found.current ?? x.t("queue.aList"));
  const table = useContext(TableCtx) !== undefined;
  const record = useRecordCells();
  const need =
    whole !== undefined && whole.length > 0
      ? x.t("done.also", { what: x.t("nav.needYou", { count: whole.length }) })
      : undefined;
  const chevron = <EntriesChevron open={open} onToggle={onToggle} />;
  const name = head ? (
    <TaskTitle t={head} />
  ) : coming ? (
    <>
      <span className="sr-only">{title}</span>
      <Skeleton className={cn("inline-block h-3.5 w-40 align-middle", !cue && "invisible")} />
    </>
  ) : (
    <OneLine>{title}</OneLine>
  );
  const end = p.bulk ? null : (
    <RowMenu
      rowKey={p.row.key}
      name={title}
      actions={actions}
      tasks={[...kids, ...(whole ?? [])]}
      label={x.t("queue.moreForList")}
      keys={rowKeys}
      hints={past ? { pause: x.t("queue.keepsPaused") } : undefined}
    />
  );
  // While several are selected, the selection's bar holds the actions.
  const quickButton =
    button && !p.bulk ? (
      <Hinted
        key={button.code}
        hint={label(button)}
        render={
          <WorkingButton
            size="icon-sm"
            variant="ghost"
            tabIndex={-1}
            className={rowButton(table)}
            aria-label={label(button)}
            press={() => run(button)}
            icon={<ButtonIcon aria-hidden />}
          />
        }
      >
        {null}
      </Hinted>
    ) : null;
  return (
    <RowFrame
      {...p}
      on={on}
      title={title}
      lead={(box, small) =>
        head ? <Thumb t={head} small={small} className={box} /> : <span className={box} />
      }
      name={
        <>
          <span className={rowName}>{name}</span>
          {chevron}
        </>
      }
      cells={() => ({
        ...(head ? { ...record(head, false), ended: undefined, size: undefined } : {}),
        progress: doing.ratio === undefined ? undefined : <bdi>{x.percent(doing.ratio)}</bdi>,
        status: (
          <StatusCell
            s={doing}
            // The count says how far it is where what needs the person takes the bar's room.
            bar={need === undefined}
            words={
              whole && doing.tone === "running" && total > 0 ? doneOf(allDone, total) : undefined
            }
            action={
              <>
                {need ? <span className="shrink-0 text-warning">{need}</span> : null}
                {whole && head ? <LeftOutLine t={head} form="cell" still={p.bulk} /> : null}
              </>
            }
          />
        ),
      })}
      end={
        <>
          {quickButton}
          {end}
        </>
      }
      menu={actions.length === 0 ? "none" : "own"}
    >
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1 text-sm font-medium">
          <span className="min-w-0 truncate">{name}</span>
          {chevron}
        </span>
        <span className="block truncate text-xs text-muted-foreground">
          {/* The whole list: how far it is; else how many it holds here, of how many. */}
          {whole ? listLine(head, doing) : line(head, said.length, of, status(doing))}
          {need ? <span className="text-warning"> {need}</span> : null}
        </span>
        {whole ? <StatusBar s={doing} className="mt-1 pe-8" /> : null}
        {whole && head ? <LeftOutLine t={head} still={p.bulk} className="mt-0.5" /> : null}
      </span>
      {quickButton}
      {end}
    </RowFrame>
  );
}

/**
 * A list's row in the finished part: how many downloads it has, of how many
 * where some failed, when the last of them ended and the size of all their
 * files; its chevron shows them.
 */
function FinishedListRow({
  head,
  open,
  on,
  byDay,
  bySize,
  onToggle,
  ...p
}: RowProps & {
  head: Task;
  open: boolean;
  on: boolean;
  byDay: boolean;
  /** Whether the rows run by size, which each then says in any room. */
  bySize: boolean;
  onToggle: () => void;
}) {
  const x = useText();
  const statusText = useStatusText();
  const line = useCountLine();
  const doneOf = useDoneOf();
  // One that needs the person is still to come for its record, and stands in Needs you by itself.
  const { going: _, ...ended } = head;
  const s = statusOf(ended);
  const said = statusText(s, byDay ? "timeOfDay" : "dateTime");
  const { done = 0, total, size } = head.downloads ?? {};
  const title = titleOf(head);
  // A search that shows as the result it took says what to check of it, as that download would.
  const told = takenBy(head) && rowNoticeOf(head);
  const record = useRecordCells();
  const chevron = <EntriesChevron open={open} onToggle={onToggle} />;
  // While a pick narrows the rows, its Remove takes what is left of it, read once it can be asked for.
  const within = useContext(WithinCtx);
  const { menu } = useContext(MenuCtx);
  const asked = narrowing(within) && (p.picked || (menu?.of === p.row.key && menu.open));
  const [left] = useRefSets(asked ? [rowsWithin([head.ref.id], within)] : []);
  const isRemove = (a: Action) => a.code === "remove";
  const actions = narrowing(within)
    ? [...head.actions.filter((a) => !isRemove(a)), ...(left?.actions.filter(isRemove) ?? [])]
    : head.actions;
  const end = p.bulk ? null : (
    <RowMenu
      rowKey={p.row.key}
      name={title}
      actions={actions}
      tasks={[]}
      label={x.t("queue.moreForList")}
      keys={rowKeys}
      files={head}
    />
  );
  return (
    <RowFrame
      {...p}
      on={on}
      title={title}
      lead={(box, small) => <Thumb t={head} small={small} className={box} />}
      name={
        <>
          <span className={rowName}>
            <TaskTitle t={head} />
          </span>
          {chevron}
        </>
      }
      cells={() => ({
        ...record(head, byDay),
        status: (
          <StatusCell
            s={s}
            words={
              told
                ? noticeInShort(x, told)
                : done === 0
                  ? x.t(`table.is.${head.state._tag === "done" ? "finished" : "cancelled"}`)
                  : doneOf(done, total ?? done)
            }
            action={<LeftOutLine t={head} form="cell" still={p.bulk} />}
          />
        ),
      })}
      end={end}
      menu={head.actions.length === 0 ? "none" : "own"}
    >
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1 text-sm font-medium">
          <span className="min-w-0 truncate">
            <TaskTitle t={head} />
          </span>
          {chevron}
        </span>
        <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
          <ToneIcon tone={s.tone} className="size-3.5" />
          <span className="truncate">{done === 0 ? said : line(head, done, total, said)}</span>
          {size === undefined ? null : (
            <span className={cn("shrink-0", !bySize && "hidden @lg/list:inline")}>
              <bdi dir={x.dir}>{x.t("done.also", { what: x.bytes(size) })}</bdi>
            </span>
          )}
        </span>
        {told ? <ToldLine told={told} line={{ kind: "notice", c: told }} /> : null}
        <LeftOutLine t={head} still={p.bulk} className="mt-0.5" />
      </span>
      {end}
    </RowFrame>
  );
}

/** The line under a finished row's state that says its notice `told`: in its own words, or why (`line`). */
function ToldLine({
  told,
  line,
}: {
  told: Task["notices"][number];
  line: React.ComponentProps<typeof CodedText>;
}) {
  const x = useText();
  return (
    <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
      <NoticeIcon code={told.code} className="size-3.5" />
      {/* Cut where the row is narrow: whole under the pointer, as the state's words are. */}
      <span className="truncate" title={x.code(line.kind, line.c)}>
        <bdi dir={x.dir}>
          <CodedText kind={line.kind} c={line.c} />
        </bdi>
      </span>
    </span>
  );
}

/** The chevron that shows or hides a list's downloads under its row. */
function EntriesChevron({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const x = useText();
  return (
    <Button
      size="icon-xs"
      variant="ghost"
      tabIndex={-1}
      className="size-5 shrink-0"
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
  );
}

/**
 * A trouble's row: what holds its downloads or why they failed, in a
 * download's own status words, its icon and tone, how many downloads it
 * stands for and when the soonest tries again, and the actions on its set:
 * as buttons, what the details lead with for one of them (`troubleFixes`:
 * the fix that lifts the trouble first, then Retry or Try now), the rest
 * under ⋯; its chevron shows its rows. The fixes stay outlined, several to a
 * row, where a download that can't start has one, filled (DESIGN.md,
 * Components). `whole`: the selection is just its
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
  const { status: s, until } = untilApart(
    troubleStatus(one, trouble.until, trouble.count, trouble.why),
  );
  const words = statusText(s);
  const lead = troubleFixes(one, trouble.actions, trouble.why);
  // The row says how many, so its buttons don't; its menu does, where the catalog words a set's.
  const menuText = (a: Action) => (x.has(`set.${a.code}`) ? label(a) : label(unreached(a)));
  const buttons = (!p.bulk || whole) && trouble.coming !== true;
  // Cut words show whole in a hint on hover and while the row has keyboard focus.
  const wordsRef = useRef<HTMLElement>(null);
  const [cut, setCut] = useState(false);
  const [keyed, setKeyed] = useState(false);
  const [hovered, setHovered] = useState(false);
  // The proxy its first button is about, which only these words name.
  const route = routeFixOf(one);
  const help = route && x.holdHelp(route.hold);
  const count = trouble.coming
    ? undefined
    : until
      ? x.t("queue.troubleCountUntil", { count: trouble.count, until: x.due(until) })
      : x.t("queue.troubleCount", { count: trouble.count });
  const button = (a: Action, n: number) => {
    const props = {
      size: "xs",
      variant: "outline",
      tabIndex: -1,
      // In little room the words keep it, and ⋯ holds these too.
      className: cn("shrink-0", n === 0 ? "@max-lg/list:hidden" : "@max-4xl/list:hidden"),
    } as const;
    // A route is asked first whether the site answers, which can take seconds.
    return a.code === route?.fix.code ? (
      <WorkingButton key={a.code} {...props} press={() => run(a)}>
        {label(unreached(a))}
      </WorkingButton>
    ) : (
      <Button key={a.code} {...props} onClick={() => run(a)}>
        {label(unreached(a))}
      </Button>
    );
  };
  // None until its set is read: an empty ⋯ would open nothing.
  const end =
    buttons && trouble.actions.length > 0 ? (
      <RowMenu
        rowKey={p.row.key}
        name={x.t("queue.troubleCount", { count: trouble.count })}
        actions={trouble.actions}
        tasks={trouble.tasks}
        label={x.t("queue.moreForTrouble")}
        keys={rowKeys}
        named={Object.fromEntries(trouble.actions.map((a) => [a.code, menuText(a)]))}
      />
    ) : null;
  const chevron = (
    <Button
      size="icon-xs"
      variant="ghost"
      tabIndex={-1}
      className="size-5 shrink-0"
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
  );
  return (
    <RowFrame
      {...p}
      title={words}
      menu={trouble.actions.length === 0 ? "none" : whole ? "kept" : "own"}
      name={
        <>
          <span
            className={cn(rowName, s.tone === "failed" && "text-destructive")}
            title={statusText.whole(s)}
          >
            {words}
          </span>
          {chevron}
          <span className="shrink-0 pe-1 text-xs text-muted-foreground tabular-nums">{count}</span>
          {buttons ? lead.slice(0, 1).map(button) : null}
        </>
      }
      end={end}
      // Where a task row has its picture: its state's icon, on the row's own ground (a grey
      // tile there read as a second box), so its words start where a download's title does.
      lead={(box, small) => (
        <span className={cn("flex items-center", small ? "justify-end" : "justify-center", box)}>
          <ToneIcon tone={s.tone} className={small ? "size-4" : "size-5"} />
        </span>
      )}
      onKeyed={(k) => {
        setCut(isCut(wordsRef.current));
        setKeyed(k);
      }}
    >
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-center gap-1">
          <Hinted
            hint={statusText.whole(s)}
            open={(keyed || hovered) && cut}
            render={
              <span
                ref={wordsRef}
                className={cn(
                  "flex min-w-0 text-sm font-medium",
                  s.tone === "failed" && "text-destructive",
                )}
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
          {chevron}
        </span>
        <span className="block truncate text-xs text-muted-foreground tabular-nums">
          {count}
          <FromList from={from} />
        </span>
        {help ? <HelpLine help={help} /> : null}
      </span>
      {buttons ? lead.map(button) : null}
      {end}
    </RowFrame>
  );
}

/** What a hold's button is about, under its status: whole where the row is narrow, as on a phone, else on one line. */
function HelpLine({ help }: { help: string }) {
  const x = useText();
  return (
    <span className="mt-0.5 block text-xs text-muted-foreground @lg/list:truncate" title={help}>
      <bdi dir={x.dir}>{help}</bdi>
    </span>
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

function TaskRow({
  t: watched,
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
  const t = useHeldNow(watched);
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
  // Its link stopped working: how much of the file is here, where that is known, and the way to
  // a new link, which its wait offers.
  const stopped = linkStoppedOf(t);
  const { done: here = 0 } = stopped ? keptOf(t) : {};
  const holds = stopped && here > 0 ? keptLine(keptOf(t)) : undefined;
  const kept = holds && statusText(holds, "relative");
  // What keeps it from starting, whose fix its row offers.
  const stuck = stuckOf(t);
  // A row whose fix another row speaks for: a trouble's has the fix for all under it, and of a
  // list's entries held at once Arroxy lets one try at a time.
  const whyOnly =
    ("folded" in p.row && p.row.folded === true) || (nested === true && !t.needsPerson);
  // The proxy its button is about, which only these words name.
  const route = routeFixOf(t);
  const help = route && !(stuck && whyOnly) ? x.holdHelp(route.hold) : undefined;
  const first = stuck ? firstFixOf(t) : route?.fix;
  // Its menu leads with it too, unless it is among the download's own actions there.
  const fix =
    first === undefined || first.deletes || t.actions.some((a) => a.code === first.code)
      ? undefined
      : first;
  const menu = past
    ? [
        past,
        ...t.actions.filter((a) => a.code === "start_now"),
        ...t.actions.filter((a) => a !== past && a.code !== "start_now"),
      ]
    : stopped?.takes
      ? [stopped.takes, ...t.actions]
      : t.actions;
  const buttonText = primary ? label(primary) : undefined;
  // Show in folder's hint names the folder its file is in, the home as ~ as every path shows it.
  const revealed = primary?.code === "show_folder" ? primary.params?.["path"] : undefined;
  const folder = typeof revealed === "string" ? folderOf(revealed) : undefined;
  const shownIn = folder === undefined ? undefined : x.name.homeShort(folder);
  // The site gives way to what is kept.
  const by = kept === undefined ? byOf(t) : undefined;
  const parts = fetchParts(x, s);
  // In the finished part, whether under a day's heading or with its own day: the site it came from, unless the chip names it.
  const isOver = byDay || dated;
  // A link's own file says its site in place of who made it (`byOf`).
  const site =
    isOver && !omitSite && t.item && t.summary?.sort === undefined
      ? x.name.site(t.item.site)
      : undefined;
  // Under a day's heading: what a finished download got, its images
  // counted first where the core counts them, as a post's.  A download
  // cancelled after an earlier one finished still names that result, so
  // only a finished one says it.
  const result = isOver && t.state._tag === "done" ? t.result : undefined;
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
  // The one thing asked for wasn't made: its line says why, where that is known.
  const none = told?.code === "extra_not_made";
  const why = none ? noticeWhy(told) : undefined;
  const line =
    // `had` speaks of a download's own extras, not of a transcript asked for by itself.
    why && "reason" in why && why.reason.code !== "had"
      ? { kind: why.kind, c: why.reason }
      : told && { kind: "notice" as const, c: told };
  // What it says of an ended download's files that aren't where it put
  // them; a state a newer core adds reads as its code.
  const gone = filesGone(t);
  const files = gone ? x.t(`done.result.${gone}`, { defaultValue: gone }) : undefined;
  // What the user ended before it finished reads dimmed, so what did finish stands out.
  const cancelled = t.state._tag === "cancelled";
  const record = useRecordCells();
  const columns = useContext(TableCtx);
  const muted = (!hasTitle(t) || cancelled) && "font-normal text-muted-foreground";
  // What the person has to do next, which leads the row.
  const takes = stopped?.takes;
  const q = questionOf(t);
  const asks = stuck
    ? undefined
    : // Until its look-up has ended there is nothing to choose.
      q && !q.pending
      ? x.t("queue.choose")
      : t.state._tag === "failed"
        ? x.t("queue.seeWhy")
        : takes && label(takes);
  // The whole of it, for a cell or a narrow row that shows less.
  const waits =
    takes && [statusText(s), kept && x.t("done.also", { what: kept })].filter(Boolean).join(" ");
  const main = p.bulk ? null : stuck ? (
    <WaitButtons
      t={t}
      wait={stuck}
      whyOnly={whyOnly}
      table={columns !== undefined}
      onOpen={() => onOpen(t.ref.id)}
    />
  ) : route ? (
    <WorkingButton
      key={route.fix.code}
      size="xs"
      variant="outline"
      tabIndex={-1}
      // In little room the words keep it, and ⋯ holds it too.
      className="shrink-0 @max-lg/list:hidden"
      title={help}
      press={() => run(route.fix)}
    >
      {label(route.fix)}
    </WorkingButton>
  ) : asks === undefined ? null : (
    <Button
      size="xs"
      variant="outline"
      tabIndex={-1}
      className="shrink-0"
      title={waits}
      onClick={() => {
        onOpen(t.ref.id);
        // Its details open at the field for the link.
        if (takes) run(takes);
      }}
    >
      {asks}
    </Button>
  );
  const toText =
    p.bulk || !result?.hasTranscript ? null : (
      <ToText t={t} className={rowButton(columns !== undefined)} />
    );
  const end = p.bulk ? null : (
    <RowMenu
      rowKey={p.row.key}
      name={x.name.homeShort(title)}
      actions={menu}
      tasks={[t]}
      label={x.t("queue.moreFor", { title: x.name.homeShort(title) })}
      link={link}
      named={past ? { pause: x.t("queue.pauseThisOne") } : undefined}
      keys={rowKeys}
      result={result?.ref.id}
      files={t}
      fix={fix}
    />
  );
  const quickButton =
    p.bulk || asks || stuck || route ? null : primary && Icon && shownIn ? (
      <Hinted
        hint={x.t("action.revealIn", { folder: shownIn })}
        keys={keysOf("row.reveal")}
        render={
          <Button
            size="icon-sm"
            variant="ghost"
            tabIndex={-1}
            className={rowButton(columns !== undefined)}
            aria-label={buttonText}
            onClick={() => run(primary)}
          />
        }
      >
        <Icon aria-hidden />
      </Hinted>
    ) : primary && Icon ? (
      <WorkingButton
        key={primary.code}
        size="icon-sm"
        variant="ghost"
        tabIndex={-1}
        className={rowButton(columns !== undefined)}
        aria-label={buttonText}
        title={isHeld(primary) ? `${buttonText}: ${x.code("skip", heldWhy)}` : buttonText}
        disabled={isHeld(primary)}
        press={() => run(primary)}
        icon={<Icon aria-hidden />}
      />
    ) : null;
  // A table's status in few words: its icon and bar say the rest, and so do the columns shown.
  const inShort = () => {
    if (t.state._tag === "done") {
      if (files || !told || !line) return files ?? x.t("table.is.finished");
      // Why it wasn't made says nothing of what, so the hint begins with that.
      const why = x.code(line.kind, line.c);
      const whole =
        line.kind === "notice"
          ? why
          : `${x.code("notice", told)} ${x.t("done.also", { what: why })}`;
      return (
        <span title={whole} className="flex items-center gap-1">
          <NoticeIcon code={told.code} className="size-3.5" />
          <span className="sr-only">
            {x.t("table.is.finished")} {x.t("done.also", { what: whole })}
          </span>
          <span aria-hidden className="truncate">
            {noticeInShort(x, told)}
          </span>
        </span>
      );
    }
    if (cancelled) return x.t("table.is.cancelled");
    // Its button and the hand say what it waits for.
    if (q && !q.pending) return null;
    // A stopped link's why comes first, then how much is kept where there is room.
    if (takes)
      return (
        <span title={waits}>
          <span className="sr-only">{waits}</span>
          {/* One line high: an amount without room for the whole of it wraps out of sight. */}
          <span aria-hidden className="flex h-lh flex-wrap gap-x-1 overflow-hidden">
            <span className="truncate">{x.t("table.is.linkStopped")}</span>
            {kept ? <span>· {x.bytes(here)}</span> : null}
          </span>
        </span>
      );
    if (!s.key.startsWith("status.fetching")) return undefined;
    // Of a size the site doesn't say, how much so far.
    const got = s.values?.["done"];
    const far =
      s.ratio === undefined
        ? typeof got === "number"
          ? x.bytes(got)
          : ""
        : columns?.visible.progress
          ? undefined
          : x.percent(s.ratio);
    const speed = columns?.visible.speed ? undefined : fetchParts(x, s)?.speed;
    const until = s.values?.["left"];
    const left = columns?.visible.left || typeof until !== "string" ? undefined : x.left(until);
    // Each of them has a column of its own, or isn't known.
    if (far === undefined && !speed && !left)
      return statusText({ tone: "running", key: "status.downloading" });
    const also = (what: string) => <bdi dir={x.dir}>{x.t("done.also", { what })}</bdi>;
    return (
      // One line high: what has no room for the whole of it wraps out of sight, the time left
      // first. Room for the usual digits, so little moves as the numbers change.
      <span
        title={statusText(s)}
        className="flex h-lh flex-wrap gap-x-1 overflow-hidden whitespace-nowrap"
      >
        {far === undefined ? null : <span className="min-w-[4ch] text-end">{far}</span>}
        {speed && (
          <span className="min-w-[8ch]">
            {far === undefined ? <bdi>{speed}</bdi> : also(speed)}
          </span>
        )}
        {left && <span>{far === undefined && !speed ? <bdi>{left}</bdi> : also(left)}</span>}
      </span>
    );
  };
  return (
    <RowFrame
      {...p}
      on={on}
      nested={!!nested}
      title={title}
      lead={(box, small) => (
        <Thumb t={t} small={small} className={cn(box, cancelled && "opacity-50 grayscale")} />
      )}
      name={
        <>
          <span className={cn(rowName, muted)}>
            <TaskTitle t={t} />
          </span>
        </>
      }
      cells={() => ({
        ...record(t, byDay),
        // With New link… there is no room for the bar too, whose amount the words say.
        status: (
          <StatusCell
            s={s}
            bar={!takes}
            words={inShort()}
            action={
              <>
                {main}
                <LeftOutLine t={t} form="cell" still={p.bulk} />
              </>
            }
          />
        ),
      })}
      end={
        <>
          {toText}
          {quickButton}
          {end}
        </>
      }
      menu={menu.length > 0 || link || result ? "own" : "none"}
      onDouble={(mod) => file.open(t, mod ? "folder" : "file")}
    >
      <span className="min-w-0 flex-1">
        <span className={cn("block truncate text-sm font-medium", muted)}>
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
              title={statusText.whole(s)}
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
                isOver && "shrink-0",
                // In little room the day alone, below: a date cut short reads as another.
                dated && "@max-lg/list:hidden",
                s.tone === "failed" && "text-destructive",
                s.tone === "person" && "text-foreground",
              )}
              // Cut where the row is narrow, as beside the details: whole under the pointer.
              title={isOver ? undefined : statusText.whole(s)}
            />
          )}
          {dated ? <StatusLine s={s} ended="day" className="shrink-0 @lg/list:hidden" /> : null}
          {/* It gives way before the state's words do. */}
          {kept ? (
            <span className="max-w-max min-w-0 grow basis-0 truncate" title={kept}>
              <bdi dir={x.dir}>{x.t("done.also", { what: kept })}</bdi>
            </span>
          ) : null}
          <FromList from={from} />
          {/* The speed, the uploader and the site, each a whole field: one line high and clipped, so a
              field that doesn't fit wraps out of sight, the site first, rather than shrinking
              to its dot and an ellipsis.  The empty first item is the line's, which lets the
              uploader be the one that wraps out when nothing fits; it is a line high, or the
              first line would have no height and the wrapped field would show in its place, cut.
              The speed keeps the width of most speeds, so the uploader stays still as it changes.
              The group takes only the room the rest of the line leaves, up to its whole width,
              so it gives way before the state's words do: a shrink weighted against their
              width still cut them.  It shows last, after the size and the files, so the room it
              keeps when a field wraps out falls at the line's end, not between the time and the
              size. */}
          {parts || by || site ? (
            <span className="order-last hidden h-[1lh] max-w-max grow basis-0 flex-wrap overflow-hidden @lg/list:flex">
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
            <span className={cn("shrink-0", !dated && "hidden @lg/list:inline")}>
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
        {told && line ? <ToldLine told={told} line={line} /> : null}
        <LeftOutLine t={t} still={p.bulk} className="mt-0.5" />
        {help ? <HelpLine help={help} /> : null}
        <StatusBar s={s} className="mt-1 pe-8" />
      </span>
      {/* While several are selected, the selection's bar holds the actions. */}
      {toText}
      {main ?? quickButton}
      {end}
    </RowFrame>
  );
}

// The bar's room for two actions and Copy links (`BulkBar`).
const ALL_FIT = 3;

/**
 * What a bulk selection can do, in its filters' place: ✕ with the count,
 * the two actions that take the most of the selected rows (fewer where the
 * bar can't hold them), the rest under More, and those that delete last,
 * apart. An action that takes fewer rows than are selected says how many,
 * and its hint names them. `filter`: the filter shown, when it isn't All.
 * `copyLinks`: offers Copy links, which puts the selected downloads' links
 * on the clipboard, one to a line, an open finished list's row standing for its entries and
 * a closed one's giving the list's own link; it is the first to go under More where the bar
 * is narrow.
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
  const { counted, hiddenCount, deselect: onDeselect, onSet: onRun } = list;
  const s = useStoreInList();
  const x = useText();
  const label = useActionText();
  const { menu, setMenu, place } = list.menus;
  const selection = ids.join(" ");
  // The bar is in Find's place, and has nothing left to do but show the work.
  useCommand(
    "find",
    () => {
      flushSync(() => list.clear?.());
      runCommand("find");
    },
    { enabled: () => list.working },
  );
  const actions = list.barActions;
  const kept = actions.filter((a) => !takesAway(a));
  const last = actions.filter(takesAway);
  // Placed as the core's answer brings them, so a button never moves under the pointer.
  const [ranked, setRanked] = useState<Placing>({ selection: "", codes: [] });
  const placing = placeActions(
    ranked,
    selection,
    kept.filter((a) => !asksValue(a)),
  );
  if (placing !== ranked) setRanked(placing);
  // As many of the two as the bar holds, and Copy links while it holds more; below none, those
  // that delete go under More too. A resize tries all again, and measures again even where the
  // bar already held them, as when a side pane opens beside the list.
  const bar = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(ALL_FIT);
  const [, setWidth] = useState(0);
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- what it measures changes with any draw, and `room` only goes down, to -1
  useLayoutEffect(() => {
    const el = bar.current;
    // A button at work is wider by its spinner, and folding it away would hide that.
    if (el?.querySelector("[aria-busy=true]")) return;
    if (el && room >= 0 && el.scrollWidth > el.clientWidth) setRoom(room - 1);
  });
  useEffect(() => {
    const el = bar.current;
    if (!el) return;
    const watch = new ResizeObserver(([e]) => {
      setRoom(ALL_FIT);
      setWidth(e?.contentRect.width ?? 0);
    });
    watch.observe(el);
    return () => watch.disconnect();
  }, [selection]);
  const most = shownActions(placing, kept, Math.min(Math.max(room, 0), 2));
  const more = kept.filter((a) => !most.has(a.code));
  const apart = room < 0 ? [] : last;
  const under = room < 0 ? last : [];
  // The row's own `a`, where the bar's takes the row: a Remove leaves a list still going, and,
  // while the rows are narrowed, a picked list they show nothing of.
  const shows = new Set(list.rows.flatMap((r) => r.ids));
  const taken = (t: Task, a: Action) =>
    a.code === "remove" &&
    standsForList(t) &&
    (!isOver(t) || (narrowing(list.within) && !shows.has(t.ref.id)))
      ? undefined
      : t.actions.find((b) => b.code === a.code && !isHeld(b) && !overDownloads(t, b));
  // Only a Remove counts the downloads under a closed list's row, so its count alone can't tell
  // that it leaves another row.
  const every = (a: Action) =>
    (a.reach?.count ?? counted.size) >= counted.size &&
    !(a.code === "remove" && list.known.some((t) => counted.has(t.ref.id) && !taken(t, a)));
  // A remake's words name one file, so it says how many even where it takes them all.
  const text = (a: Action) =>
    label(every(a) && !(a.code === "rework" && counted.size > 1) ? unreached(a) : a);
  // The rows an action takes, those of the selection whose record offers it, and how many in all.
  const named = (a: Action) => {
    const on = list.known.filter(
      (t) =>
        // Where an open list's videos are picked with it, it is they that go.
        (a.code === "remove" ? counted : list.sel.picked).has(t.ref.id) &&
        taken(t, a) !== undefined,
    );
    const shown = on.slice(0, 3);
    const names = x.lists({ type: "unit" }).format(shown.map(titleOf));
    // A list's name stands for every download its own Remove takes.
    const standing = shown.reduce(
      (n, t) => n + (standsForList(t) ? (taken(t, a)?.reach?.count ?? 1) : 1),
      0,
    );
    // Never fewer than the picked rows left: a narrowed list's Remove takes less than its own does.
    const rest = Math.max((a.reach?.count ?? on.length) - standing, on.length - shown.length);
    const reached =
      isHeld(a) || shown.length === 0
        ? undefined
        : rest > 0
          ? x.t("queue.reachMore", { names, count: rest })
          : names;
    // The tasks it leaves out because another remake of their result hasn't ended.
    const left = a.leftOut ? x.t("queue.leftOut", { count: a.leftOut.count }) : undefined;
    return [reached, left].filter((p) => p !== undefined).join(" · ");
  };
  // Nothing for an action that takes every row, nor where none it takes is read yet.
  const hintOf = (a: Action) => (every(a) ? "" : named(a));
  const button = (a: Action) => {
    const props = {
      size: "sm" as const,
      variant: "outline" as const,
      // Held, it stays hoverable, so its hint says why; `aria-disabled` only marks it, so it is drawn dim.
      className: cn(takesAway(a) && "text-destructive", isHeld(a) && "opacity-50"),
      disabled: isHeld(a),
      focusableWhenDisabled: true,
      press: () => onRun(a),
    };
    const hint = hintOf(a);
    return hint === "" ? (
      <WorkingButton key={a.code} {...props}>
        {text(a)}
      </WorkingButton>
    ) : (
      <Hinted key={a.code} hint={hint} render={<WorkingButton {...props} />}>
        {text(a)}
      </Hinted>
    );
  };
  const item = (a: Action) => (
    <DropdownMenuItem
      key={a.code}
      variant={takesAway(a) ? "destructive" : "default"}
      disabled={isHeld(a)}
      onClick={() => {
        void onRun(a);
        // Its menu closes with the press, so nothing here could show it at work.
        // While a button is, the bar closes with the last to end.
        if (!a.confirm && !asksValue(a) && !list.working) onDeselect();
      }}
    >
      {hintOf(a) === "" ? (
        text(a)
      ) : (
        <span className="flex flex-col">
          {text(a)}
          <span className="text-xs text-muted-foreground">{hintOf(a)}</span>
        </span>
      )}
    </DropdownMenuItem>
  );
  // The links of every selected download, each once, hidden picks too, in the order the rows
  // show them and those they don't after.
  const links =
    copyLinks && !list.waits
      ? [
          ...new Map(
            [...list.rows.flatMap((r) => (r.task ? [r.task] : (r.kids ?? []))), ...list.known]
              .filter((t) => counted.has(t.ref.id))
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
  // Their files, whatever the bar has room for: under More, last.
  const filed = list.waits ? [] : withFiles(list.pickedTasks, list.within);
  const showCopy = links.length > 0 && room === ALL_FIT;
  const underCopy = links.length > 0 && !showCopy;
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
      {filed.length ? (
        <>
          {these.length || copied || deleting.length ? <DropdownMenuSeparator /> : null}
          <DropdownMenuItem variant="destructive" onClick={() => list.trash(filed)}>
            {label(trashAction)}
          </DropdownMenuItem>
        </>
      ) : null}
    </>
  );
  const said = { count: counted.size, hidden: hiddenCount, filter };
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
        {x.t(`queue.selected${filter ? "In" : ""}${hiddenCount ? "Hidden" : ""}`, said)}
      </span>
      {list.waits ? (
        <span className="min-w-0 truncate text-muted-foreground">
          {x.t("queue.selectedComing")}
        </span>
      ) : null}
      {kept.filter((a) => most.has(a.code)).map(button)}
      {showCopy ? (
        <Button size="sm" variant="outline" onClick={copy}>
          {x.t("task.copyLinks")}
        </Button>
      ) : null}
      {more.length || under.length || underCopy || filed.length ? (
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
            <MenuName>{x.t("queue.troubleCount", { count: ids.length })}</MenuName>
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

/** A menu's first line, on one line: what it acts on, since it covers part of the row it is for. */
function MenuName({ children }: { children: string }) {
  return (
    <DropdownMenuGroup>
      <DropdownMenuLabel title={children}>
        <OneLine>{children}</OneLine>
      </DropdownMenuLabel>
    </DropdownMenuGroup>
  );
}

/** Where the text of a finished download's file opens, where this core makes and reads texts on a page of their own. */
function useTextAt(): (t: Task | undefined) => At | undefined {
  const speech = useOff()?.has("reading") === false;
  return (t) =>
    speech && t?.item && t.result
      ? placeOf({
          of: { _tag: "result", id: t.result.ref.id },
          item: { site: t.item.site, id: t.item.id },
          task: t.ref.id,
        })
      : undefined;
}

/** From a finished download's row into its text, in one press; in little room ⋯ holds it. */
function ToText({ t, className }: { t: Task; className: string }) {
  const x = useText();
  const go = useGo();
  const at = useTextAt()(t);
  return at === undefined ? null : (
    <Hinted
      hint={x.t("transcripts.read")}
      render={
        <Button
          size="icon-sm"
          variant="ghost"
          tabIndex={-1}
          className={cn(className, "@max-lg/list:hidden")}
          aria-label={x.t("transcripts.read")}
          onClick={() => go("transcripts", at)}
        />
      }
    >
      <ActionIcon code="get_transcript" />
    </Hinted>
  );
}

/** A wait's fix in a row's menu, done as the row's own button does it, for its download. */
function FixItem({ t, fix }: { t: Task; fix: Action }) {
  const text = useActionText();
  const act = useAct(t.ref.id);
  return (
    <DropdownMenuItem disabled={isHeld(fix)} onClick={() => void act(fix, [], "hold")}>
      <ActionIcon code={fix.code} />
      {text(fix)}
    </DropdownMenuItem>
  );
}

/**
 * A row's ⋯ menu, which a right click on the row opens too: what it is for, its actions; for
 * a finished download, the actions on its file, the copies first, then,
 * under Change this file, those that remake it, each opening in the side
 * pane; then, for a download with a link, Copy link and Open at the site.
 */
function RowMenu({
  rowKey,
  name,
  actions,
  tasks,
  label,
  link,
  named,
  hints: own,
  keys,
  result,
  files,
  fix,
}: {
  rowKey: string;
  /** What it acts on, its first line: a download's or a list's name, or how many downloads. */
  name: string;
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
  /** The download, or the finished list, whose files Move to trash takes. */
  files?: Task | undefined;
  /** The way past its one download's wait, first in the menu. */
  fix?: Action | undefined;
}) {
  const x = useText();
  const now = useStoreNow();
  const text = useActionText();
  // Start now beside Try now: each says which wait it ends.
  const both = ["start_now", "try_now"].every((code) => actions.some((a) => a.code === code));
  const hints: typeof own = both
    ? { start_now: x.t("queue.startNowHint"), try_now: x.t("queue.tryNowHint"), ...own }
    : own;
  const run = useRun();
  const trash = useContext(TrashCtx);
  const within = useContext(WithinCtx);
  const copy = (to: string) =>
    void (navigator.clipboard?.writeText(to) ?? Promise.reject(new Error("No clipboard")))
      .then(
        () => true,
        () => false,
      )
      .then((copied) => now().toast({ key: copied ? "task.linkCopied" : "task.linkNotCopied" }));
  const { menu, setMenu, place, removes } = useContext(MenuCtx);
  const remove = actions.find((a) => a.code === "remove");
  const asked = useAsked();
  const offered = useRef(actions);
  offered.current = actions;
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
    now()
      .getResult(result)
      .then(
        (r) => live && setRecord(r),
        () => {},
      );
    return () => {
      live = false;
      setRecord(undefined);
    };
  }, [open, result, now]);
  const { copies, remakes, away, find } = fileActions(
    record?.ref.id === result ? (record?.actions ?? []) : [],
    record?.state,
  );
  const onFile = [...copies, ...remakes];
  // Its transcript: the way to it, or to get it, which its details show.
  const go = useGo();
  const toTranscript = () => {
    if (files) go("queue", { task: files.ref.id, tab: "transcript" });
  };
  const its = record?.ref.id === result ? record : undefined;
  const textAt = useTextAt()(files);
  const getIt =
    its?.actions.find((a) => a.code === "make_text") ??
    its?.actions.find((a) => a.code === "get_transcript");
  const transcript =
    textAt && (its?.transcripts ?? []).length > 0 ? (
      <DropdownMenuItem onClick={() => go("transcripts", textAt)}>
        <ActionIcon code="get_transcript" />
        {x.t("transcripts.read")}
      </DropdownMenuItem>
    ) : its && ((its.transcripts ?? []).length > 0 || its.transcriptGetting || its.makingText) ? (
      <DropdownMenuItem onClick={toTranscript}>
        <ActionIcon code="get_transcript" />
        {x.t("queue.showTranscript")}
      </DropdownMenuItem>
    ) : getIt ? (
      <DropdownMenuItem
        disabled={getIt.unavailable !== undefined}
        onClick={() => {
          run(getIt);
          toTranscript();
        }}
      >
        <ActionIcon code={getIt.code} />
        {text(getIt)}
      </DropdownMenuItem>
    ) : null;
  const getSubtitles = its?.actions.find((a) => a.code === "get_subtitles");
  const drops = actions.filter((a) => a.code === "drop_extra");
  // One that opens no pane: there is nothing to choose.
  const atOnce = (a: Action) => (
    <DropdownMenuItem key={a.code} disabled={a.unavailable !== undefined} onClick={() => run(a)}>
      <ActionIcon code={a.code} />
      {text(a)}
    </DropdownMenuItem>
  );
  const finds = find.map(atOnce);
  const fileItem = (a: Action) => (
    <DropdownMenuItem
      key={a.code}
      disabled={a.unavailable !== undefined}
      // One that asks for no choice goes as it is.
      onClick={() =>
        a.slots === undefined ? run(a) : record && pane.show({ action: a, result: record })
      }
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
        <MenuName>{name}</MenuName>
        {fix && tasks[0] ? <FixItem t={tasks[0]} fix={fix} /> : null}
        {actions
          // Its details say why a file can't be made again; its ways on are here.
          .filter((a) => a.refused === undefined)
          .map((a) => asked(a, { tasks }))
          .map((a) =>
            // Each extra still to come has its Don't make, so with two or
            // more they sit in one submenu at the first one's place.
            a.code === "drop_extra" && drops.length > 1 ? (
              a.params === drops[0]!.params ? (
                <DropdownMenuSub key={a.code}>
                  <DropdownMenuSubTrigger>
                    <ActionIcon code={a.code} />
                    {x.t("queue.dropExtras")}
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent>
                    {drops.map((d) => (
                      <DropdownMenuItem key={actionKey(d)} onClick={() => run(d)}>
                        {extraNameText(x.t, String((d.params as { output?: unknown })?.output))}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
              ) : null
            ) : (
              <DropdownMenuItem
                key={actionKey(a)}
                variant={takesAway(a) ? "destructive" : "default"}
                disabled={isHeld(a)}
                title={isHeld(a) ? x.code("skip", heldWhy) : undefined}
                // Its words and its hint's, as one name.
                aria-label={
                  hints?.[a.code] === undefined
                    ? undefined
                    : `${named?.[a.code] ?? text(a)}: ${hints[a.code]}`
                }
                aria-keyshortcuts={
                  keys?.[a.code] === undefined ? undefined : ariaKeys(keys[a.code]!)
                }
                onClick={() =>
                  run(a, undefined, {
                    tasks,
                    latest: () => offered.current.find((o) => o.code === a.code),
                  })
                }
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
            ),
          )}
        {onFile.length || find.length || transcript ? (
          <>
            <DropdownMenuSeparator />
            {transcript}
            {getSubtitles && its?.state === "present" ? fileItem(getSubtitles) : null}
            {away ? (
              // While the file is away, its state names the group the
              // disabled actions are in, after the way to find the file.
              <DropdownMenuGroup>
                <DropdownMenuLabel>
                  {x.t(`done.result.${away}`, { defaultValue: away })}
                </DropdownMenuLabel>
                {finds}
                {copies.map(fileItem)}
              </DropdownMenuGroup>
            ) : (
              <>
                {copies.map(fileItem)}
                {finds}
              </>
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
            {actions.length || onFile.length || find.length ? <DropdownMenuSeparator /> : null}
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
        {/* Last, apart from Remove from list, which keeps the files. */}
        {files && withFiles([files], within).length > 0 ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onClick={() => trash([files])}>
              <ActionIcon code="move_to_trash" />
              {text(trashAction)}
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const DrawnTroubleRow = memo(TroubleRow, sameRow);
const DrawnTaskRow = memo(TaskRow, sameRow);
const DrawnFinishedListRow = memo(FinishedListRow, sameRow);
const DrawnListRow = memo(ListRow, sameRow);
