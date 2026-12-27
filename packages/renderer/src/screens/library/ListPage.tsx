// A list's page in the Library, such as a course's or an album's: its own
// order, each thing with its file or why it has none and what gets it, and
// one button for all that is missing.  Its rows are the list's entries; how
// each stands is its item's record's, read for those near the view.
import { useVirtualizer } from "@tanstack/react-virtual";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Download, FolderOpen, MoreHorizontal } from "lucide-react";
import { Chips } from "@/components/filter-bar";
import { FindBox } from "@/components/find-box";
import { Hinted } from "@/components/hint";
import {
  howOf,
  ListGrid,
  rowKeyOf,
  rowOf,
  useDoubleClick,
  useListRow,
} from "@/components/list-grid";
import { OnSight } from "@/components/on-sight";
import { column, columnOfRows, ScreenBar } from "@/components/page";
import { useStatusText } from "@/components/task-bits";
import { useLongPress } from "@/components/task-list";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownMenu, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { WorkingButton } from "@/components/working-button";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import {
  type Action,
  type Entry,
  type LibraryItem,
  type Task,
  useActedOn,
  useItems,
  useNamedTasks,
  usePaged,
} from "@/store";
import { useActionText } from "@/view/action";
import { keyOf } from "@/view/itemKey";
import {
  arrivedOf,
  isAway,
  isList,
  makerOf,
  sortOf,
  type Standing,
  standingOf,
  wordOf,
} from "@/view/libraryEntries";
import { type At, useGo, useItemPane } from "@/view/nav";
import { statusOf } from "@/view/task";
import { Picture, useItemWords } from "./bits";
import { ItemMenu } from "./ItemMenu";
import { enter, useFileKeys, useFocusBack } from "./keys";
import { useTyped } from "./LibraryScreen";
import { PickedBar, PickedMenu } from "./PickedBar";
import { type ItemActs, useItemActs } from "./useItemActs";
import { type Picks, usePicks } from "./usePicks";

/** How many entries' records are read together, near the view: a scroll then asks for more only at times. */
const BLOCK = 60;

export function ListPage({ list }: { list: NonNullable<At["list"]> }) {
  const x = useText();
  const go = useGo();
  const { items, read } = useItems([list]);
  const item = items[0];
  const [only, setOnly] = useState<"all" | "missing">("all");
  const [text, setText] = useState("");
  const [typed, setTyped] = useTyped(text, setText);
  const back = { name: x.t("nav.library"), go: () => go("library") };
  const of = {
    _tag: "entry",
    where: {
      list: [list],
      decision: ["kept"],
      ...(text === "" ? {} : { text }),
      ...(only === "all" ? {} : { result: ["none", "being_made"], gone: false }),
    },
  };
  const page = usePaged<Entry>(of, "number");
  const entries = useMemo(() => inOrder(page?.records ?? [], keyOf(list)), [page, list]);
  const more = page?.refused ? undefined : page?.more;
  const rows = useMemo(
    () => entries.map((e) => ({ key: keyOf(e.leadsTo), ids: [keyOf(e.leadsTo)] })),
    [entries],
  );
  const shown = useMemo(() => new Map(entries.map((e) => [keyOf(e.leadsTo), e])), [entries]);
  const picks = usePicks(rows, { complete: page !== undefined && more === undefined, more });
  const { acts, dialog } = useItemActs(picks.drop);
  // Read, and nothing of it in the Library, as after its trash: there is no page to show.
  const gone = read && item?.library === undefined;
  const get = item && (item.actions as ReadonlyArray<Action>).find((a) => a.code === "get_missing");
  const word = item ? wordOf(item) : "items";
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <ScreenBar title={item?.message ?? ""} under={back}>
        {item ? (
          <>
            <FindBox
              value={typed}
              onChange={setTyped}
              placeholder={x.t("library.searchThese", { word })}
              label={x.t("library.searchThese", { word })}
              className="ms-auto max-w-80 min-w-32 flex-1"
              cover="@max-lg/bar:inset-x-2 @max-lg/bar:inset-y-1.5 @max-lg/bar:ms-(--clear-start) @max-lg/bar:me-(--clear-end)"
            />
            {item.list?.folders[0] ? (
              <Hinted
                hint={x.name.homeShort(item.list.folders[0].folder)}
                render={
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-8 shrink-0 @max-3xl/bar:size-8 @max-3xl/bar:px-0 @max-lg/bar:hidden"
                    aria-label={x.t("action.reveal")}
                    onClick={() => acts.reveal(item)}
                  />
                }
              >
                <FolderOpen aria-hidden />
                <span className="@max-3xl/bar:sr-only">{x.t("action.reveal")}</span>
              </Hinted>
            ) : null}
            {get ? (
              <WorkingButton
                size="sm"
                className="h-8 shrink-0 @max-lg/bar:size-8 @max-lg/bar:px-0 @lg/bar:not-aria-busy:[&>svg]:hidden"
                icon={<Download aria-hidden />}
                press={() => acts.getMissing(item)}
              >
                <span className="@max-lg/bar:sr-only">
                  {x.t("library.getMissing", { count: get.size?.count ?? 0 })}
                </span>
              </WorkingButton>
            ) : null}
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    size="icon"
                    variant="outline"
                    className="size-8 shrink-0"
                    aria-label={x.t("queue.moreFor", { title: item.message })}
                  />
                }
              >
                <MoreHorizontal aria-hidden />
              </DropdownMenuTrigger>
              <ItemMenu item={item} acts={acts} opens={false} />
            </DropdownMenu>
          </>
        ) : null}
      </ScreenBar>
      <div
        data-ground="stage"
        data-column="list"
        className="@container/list flex min-h-0 flex-1 flex-col"
      >
        {gone ? (
          <div className="flex flex-col items-center gap-3 py-20 text-sm text-muted-foreground">
            <p>{x.t("library.listGone")}</p>
            <Button variant="outline" size="sm" onClick={back.go}>
              {x.t("pane.backTo", { screen: back.name })}
            </Button>
          </div>
        ) : item ? (
          <>
            <ListHead item={item} only={only} onOnly={setOnly} text={text} />
            {picks.bulk ? <Several picks={picks} acts={acts} shown={shown} /> : null}
            {entries.length > 0 ? (
              <EntryRows
                // Another set starts from its top.
                key={`${only} ${text}`}
                list={item}
                entries={entries}
                shown={shown}
                rows={rows}
                acts={acts}
                picks={picks}
                onBack={back.go}
                more={more}
                total={page?.total}
              />
            ) : page ? (
              <p className="py-16 text-center text-sm text-muted-foreground">
                {text !== ""
                  ? x.t("library.empty.search", { text })
                  : only === "missing"
                    ? x.t("library.empty.missing")
                    : x.t("library.empty.list")}
              </p>
            ) : null}
          </>
        ) : null}
      </div>
      {dialog}
    </div>
  );
}

/** The page's records in the list's order: list by list as the core gave them, each by its entries' numbers. Its own entry, which leads to the list itself, stands on no row. */
const inOrder = (read: ReadonlyArray<Entry>, own: string): ReadonlyArray<Entry> => {
  const lists = new Map<string, Entry[]>([[own, []]]);
  for (const e of read) {
    if (e.isList || keyOf(e.leadsTo) === keyOf(e.list)) continue;
    const key = keyOf(e.list);
    lists.set(key, [...(lists.get(key) ?? []), e]);
  }
  const seen = new Set<string>();
  return [...lists.values()].flatMap((es) =>
    es
      .sort((a, b) => (a.numbers.place ?? 0) - (b.numbers.place ?? 0))
      // A thing listed twice, as in two of a channel's playlists, stands where it comes first.
      .filter((e) => !seen.has(keyOf(e.leadsTo)) && seen.add(keyOf(e.leadsTo))),
  );
};

/** The list's own line: its picture, what it has of all, how long and large that is, and what it is. */
function ListHead({
  item,
  only,
  onOnly,
  text,
}: {
  item: LibraryItem;
  only: "all" | "missing";
  onOnly: (to: "all" | "missing") => void;
  text: string;
}) {
  const x = useText();
  const { away, count } = useItemWords();
  const { have, all } = arrivedOf(item);
  const l = item.library;
  const word = wordOf(item);
  const wrong = away(item);
  const lacks = (l?.missing ?? 0) + (l?.coming ?? 0);
  // Every row of the page: what was taken out and what left its site too.
  const listed = all + (l?.takenOut ?? 0) + (l?.removed ?? 0) + (l?.gone ?? 0);
  const facts = [
    have < all ? x.t("library.thingsOf", { count: have, total: all, word }) : count(item, have),
    ...(l?.length === undefined ? [] : [x.length(l.length)]),
    ...(l?.size ? [x.bytes(l.size)] : []),
  ];
  const by = makerOf(item);
  const about = [
    x.t(`library.sort.${sortOf(item)}`),
    ...(by ? [by] : []),
    x.name.site(item.ref.site),
    ...(l?.takenOut ? [x.t("library.countTakenOut", { count: l.takenOut })] : []),
    ...(l?.gone ? [x.t("library.countGone", { count: l.gone })] : []),
  ];
  return (
    <div className={cn("flex flex-wrap items-center gap-3 pt-3 pb-3", column)}>
      <Picture item={item.ref} chip={l?.chip} className="h-14 w-25" />
      <div className="min-w-0 flex-1 basis-56">
        <p className="truncate text-sm font-medium tabular-nums">{facts.join(" · ")}</p>
        <p className="truncate text-xs text-muted-foreground">
          {wrong ? <span className="font-medium text-foreground">{wrong.text} · </span> : null}
          <bdi>{about.join(" · ")}</bdi>
        </p>
      </div>
      {lacks > 0 || only === "missing" ? (
        <Chips
          label={x.t("queue.show")}
          short={false}
          picked={only}
          onPick={onOnly}
          options={[
            {
              key: "all",
              label: x.t("queue.filter.all"),
              count: text === "" ? listed : undefined,
              unit: x.t("library.unit", { count: listed }),
            },
            {
              key: "missing",
              label: x.t("library.missingOnly"),
              count: text === "" ? lacks : undefined,
              unit: x.t("library.unit", { count: lacks }),
            },
          ]}
        />
      ) : null}
    </div>
  );
}

/** The bar for several picked, whose records are read for what each offers. */
function Several({ picks, acts, shown }: { picks: Picks; acts: ItemActs; shown: Shown }) {
  const { of, hidden } = shownOf(picks, shown);
  const items = useActedOn(of, shown);
  return (
    <div className={cn("pb-2", column)}>
      <PickedBar
        items={items ?? []}
        busy={items === undefined}
        count={picks.sel.picked.size}
        hidden={hidden}
        acts={acts}
        onDrop={picks.drop}
      />
    </div>
  );
}
function SeveralMenu({
  picks,
  acts,
  shown,
  place,
}: {
  picks: Picks;
  acts: ItemActs;
  shown: Shown;
  place: object;
}) {
  const items = useActedOn(shownOf(picks, shown).of, shown);
  return <PickedMenu items={items ?? []} acts={acts} place={place} />;
}
/** The entries on rows, by their things' keys. */
type Shown = ReadonlyMap<string, Entry>;
/** Those picked that a row shows, which alone are acted on, and how many none does, such as after a search. */
const shownOf = (picks: Picks, shown: Shown) => {
  const of = picks.items.filter((i) => shown.has(keyOf(i)));
  return { of, hidden: picks.items.length - of.length };
};

function EntryRows({
  list,
  entries,
  shown,
  rows,
  acts,
  picks,
  onBack,
  more,
  total,
}: {
  list: LibraryItem;
  entries: ReadonlyArray<Entry>;
  shown: Shown;
  rows: ReadonlyArray<{ readonly key: string; readonly ids: ReadonlyArray<string> }>;
  acts: ItemActs;
  picks: Picks;
  /** Escape with nothing picked steps back to the Library. */
  onBack: () => void;
  more: (() => void) | undefined;
  total: number | undefined;
}) {
  const x = useText();
  const pane = useItemPane();
  const grid = useRef<HTMLDivElement | null>(null);
  const [focusAt, setFocusAt] = useState<string>();
  const onFocusRow = useCallback((k: string | undefined) => setFocusAt(k), []);
  const at = useMemo(() => new Map(rows.map((r, i) => [r.key, i])), [rows]);
  const focused = at.get(focusAt ?? "") ?? -1;
  const v = useVirtualizer({
    count: entries.length,
    getScrollElement: () => grid.current,
    estimateSize: () => 56,
    paddingEnd: 8,
    initialRect: { width: 0, height: window.innerHeight },
    overscan: 6,
    rangeExtractor: ({ startIndex, endIndex, overscan, count }) => {
      const from = Math.max(0, startIndex - overscan);
      const to = Math.min(count - 1, endIndex + overscan);
      const out = Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i);
      return focused >= 0 && focused < count && (focused < from || focused > to)
        ? [...out, focused].sort((a, b) => a - b)
        : out;
    },
  });
  useFocusBack(grid, picks.bulk);
  // Opened from the keyboard or by a click, whose entry went with the pictures, focus starts here.
  useEffect(() => {
    const on = document.activeElement;
    if (on === null || on === document.body)
      rowOf(grid.current, rows[0]!.key)?.focus({ preventScroll: true });
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- once, as the rows first show
  }, []);
  const drawn = v.getVirtualItems();
  // The blocks the view is in, read whole, so a scroll within one asks nothing.
  const inView = drawn.map((d) => d.index).filter((i) => i !== focused);
  const from = Math.floor((inView[0] ?? 0) / BLOCK) * BLOCK;
  const to = (Math.floor((inView.at(-1) ?? 0) / BLOCK) + 1) * BLOCK;
  const near = entries.slice(from, to);
  const { items } = useItems(near.map((e) => e.leadsTo));
  const itemOf = new Map(items.map((i) => [keyOf(i.ref), i]));
  const standing = new Map(near.map((e) => [e, standingOf(e, itemOf.get(keyOf(e.leadsTo)))]));
  // Why one didn't arrive, and what gets it, is its download's to say.
  const asked = [...standing.values()].flatMap((s) =>
    s._tag === "missing" && s.task !== undefined ? [s.task] : [],
  );
  const { tasks } = useNamedTasks({ ids: asked });
  const taskOf = new Map(tasks.map((t) => [String(t.ref.id), t]));
  const [menu, setMenu] = useState<{ x: number; y: number; key: string; open: boolean }>();
  const menuOf = menu && itemOf.get(menu.key);
  useFileKeys(grid, (key) => itemOf.get(key), acts);
  // Its own entry, a list in it and one listed twice stand on no row: read whole, the rows count.
  const count = more === undefined ? rows.length : total;
  const double = useDoubleClick((mod, el) => {
    const i = itemOf.get(rowKeyOf(el) ?? "");
    if (i) (mod ? acts.reveal : acts.open)(i);
  });
  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      onPointerDownCapture={double.onPointerDownCapture}
      onDoubleClick={double.onDoubleClick}
      onContextMenu={(e) => {
        const key = rowKeyOf(e.target as Element);
        if (!e.currentTarget.contains(e.target as Node)) return;
        e.preventDefault();
        if (key === undefined || (e.nativeEvent as PointerEvent).pointerType === "touch") return;
        if (!(picks.bulk && picks.picked(key))) picks.only(key);
        setMenu({ x: e.clientX, y: e.clientY, key, open: true });
      }}
    >
      <ListGrid
        label={list.message}
        elementRef={grid}
        rows={rows}
        rowCount={count ?? rows.length}
        className={cn(
          "min-h-0 flex-1 overflow-y-auto border-t border-transparent pb-4 transition-colors data-scrolled:border-border",
          columnOfRows,
        )}
        onPick={picks.pick}
        onAll={picks.selectAll}
        onClear={picks.clear ?? onBack}
        onOpen={(key) => {
          const i = itemOf.get(key);
          if (i) enter(i, acts, picks);
        }}
        textOf={(key) => entries[at.get(key) ?? -1]?.message}
        onFocusRow={onFocusRow}
        reveal={(key) => v.scrollToIndex(at.get(key) ?? 0)}
      >
        <div role="presentation" className="relative" style={{ height: v.getTotalSize() }}>
          {drawn.map((d) => {
            const e = entries[d.index]!;
            const key = keyOf(e.leadsTo);
            const s = standing.get(e) ?? standingOf(e, itemOf.get(key));
            return (
              <div
                key={d.key}
                ref={v.measureElement}
                data-index={d.index}
                role="presentation"
                className="absolute inset-x-0"
                style={{ top: d.start }}
              >
                <EntryRow
                  e={e}
                  item={itemOf.get(key)}
                  standing={s}
                  task={s._tag === "missing" ? taskOf.get(s.task ?? "") : undefined}
                  acts={acts}
                  picked={picks.picked(key)}
                  on={pane.shown === key}
                  picks={picks}
                  place={d.index + 1}
                />
              </div>
            );
          })}
        </div>
        {more ? <OnSight onSight={more} /> : null}
        {count === undefined ? null : (
          <p className="pt-3 text-center text-xs text-muted-foreground">
            {x.t("library.things", { count, word: wordOf(list) })}
          </p>
        )}
      </ListGrid>
      <DropdownMenu
        open={menu?.open === true && (menuOf !== undefined || picks.bulk)}
        onOpenChange={(open) => !open && setMenu((m) => m && { ...m, open: false })}
      >
        {menu
          ? (() => {
              const where = {
                anchor: { getBoundingClientRect: () => new DOMRect(menu.x, menu.y, 0, 0) },
                align: "start" as const,
                sideOffset: 0,
                finalFocus: () =>
                  !document.activeElement?.closest("[role=dialog]") &&
                  (rowOf(grid.current, menu.key) ?? true),
              };
              return picks.bulk ? (
                <SeveralMenu picks={picks} acts={acts} shown={shown} place={where} />
              ) : menuOf ? (
                <ItemMenu item={menuOf} acts={acts} {...where} />
              ) : null;
            })()
          : null}
      </DropdownMenu>
    </div>
  );
}

/** What a missing entry's button does: what its download's own state offers, else its Retry, else adding it again. */
const wayOf = (e: Entry, t: Task | undefined): Action | undefined => {
  const state = t?.state;
  const fixes =
    state?._tag === "failed"
      ? ((state.failure as { readonly actions?: ReadonlyArray<Action> }).actions ?? [])
      : [];
  return (
    fixes[0] ??
    (t?.actions as ReadonlyArray<Action> | undefined)?.find((a) => a.code === "retry") ??
    (e.actions as ReadonlyArray<Action>).find((a) => a.code === "add_item_again")
  );
};

function EntryRow({
  e,
  item,
  standing,
  task,
  acts,
  picked,
  on,
  picks,
  place,
}: {
  e: Entry;
  item: LibraryItem | undefined;
  standing: Standing;
  task: Task | undefined;
  acts: ItemActs;
  picked: boolean;
  on: boolean;
  picks: Picks;
  place: number;
}) {
  const x = useText();
  const label = useActionText();
  const statusText = useStatusText();
  const { away } = useItemWords();
  const key = keyOf(e.leadsTo);
  const touched = useRef(false);
  const long = useRef(false);
  const longPress = useLongPress(() => {
    long.current = true;
    picks.press(key);
  });
  const wrong = item && away(item);
  const way = standing._tag === "missing" ? wayOf(e, task) : undefined;
  const why =
    standing._tag === "missing"
      ? task
        ? statusText(statusOf(task), "relative")
        : x.t("library.didntArrive")
      : standing._tag === "here"
        ? wrong?.text
        : standing._tag === "gone"
          ? x.t("library.goneFrom", { site: x.name.site(e.leadsTo.site) })
          : x.t(`library.standing.${standing._tag}`);
  const back =
    standing._tag === "taken_out"
      ? (item?.actions as ReadonlyArray<Action> | undefined)?.find((a) => a.code === "put_back")
      : undefined;
  const dim = standing._tag !== "here" || (item !== undefined && isAway(item));
  const length = item?.library?.length;
  const button = (text: string, press: () => unknown) => (
    <Button size="xs" variant="outline" className="shrink-0" onClick={() => void press()}>
      {text}
    </Button>
  );
  return (
    <div
      {...useListRow(key, picked)}
      aria-rowindex={place}
      aria-current={on || undefined}
      className={cn(
        "group flex cursor-default items-center gap-3 rounded-md px-2 py-1.5 text-sm select-none [-webkit-touch-callout:none] hover:bg-muted/60 focus-visible:-outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring",
        picked && "bg-primary/10 hover:bg-primary/15",
        on && "bg-primary/15 ring-1 ring-primary/40 ring-inset",
      )}
      {...longPress}
      onPointerDownCapture={(ev) => {
        long.current = false;
        touched.current = ev.pointerType === "touch";
      }}
      onClick={(ev) => {
        if ((ev.target as HTMLElement).closest("button, [role=menuitem], [role=checkbox]")) return;
        if (long.current) return void (long.current = false);
        picks.pick(key, touched.current && picks.bulk ? "toggle" : howOf(ev));
      }}
    >
      <span
        role="gridcell"
        className="w-7 shrink-0 text-end text-xs text-muted-foreground tabular-nums"
      >
        {e.numbers.place === undefined ? null : x.number(e.numbers.place)}
      </span>
      <span role="gridcell" className="flex min-w-0 flex-1 items-center gap-3">
        <span className="relative shrink-0">
          <Picture item={e.leadsTo} chip={item?.library?.chip} dim={dim} className="h-9 w-16" />
          <Checkbox
            tabIndex={-1}
            checked={picked}
            aria-label={x.t("queue.selectOne", { title: e.message })}
            onClick={(ev) => {
              ev.preventDefault();
              ev.stopPropagation();
              picks.pick(key, ev.shiftKey ? "range" : "toggle");
            }}
            className={cn(
              "absolute start-1 top-1/2 -translate-y-1/2 not-data-checked:border-white not-data-checked:bg-black/30",
              "opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 group-has-focus-visible:opacity-100",
              picks.bulk || picked ? "opacity-100" : "pointer-coarse:pointer-events-none",
            )}
          />
        </span>
        <span className="flex min-w-0 flex-1 flex-col @2xl/list:flex-row @2xl/list:items-center @2xl/list:gap-3">
          <span
            className={cn(
              "min-w-0 truncate font-medium @2xl/list:flex-1",
              dim && "text-muted-foreground",
            )}
            title={e.message}
          >
            <bdi>{e.message}</bdi>
          </span>
          {why ? (
            <span
              className={cn(
                "min-w-0 truncate text-xs @2xl/list:max-w-1/2",
                standing._tag === "missing" || standing._tag === "here"
                  ? "text-foreground"
                  : "text-muted-foreground",
              )}
              title={why}
            >
              {why}
            </span>
          ) : null}
        </span>
      </span>
      <span role="gridcell" className="flex shrink-0 items-center gap-2">
        {length === undefined || why ? null : (
          <span className="text-xs text-muted-foreground tabular-nums">{x.length(length)}</span>
        )}
        {picks.bulk
          ? null
          : back && item
            ? button(label(back), () => acts.putBack([item]))
            : way
              ? button(label(way), () => acts.run(way))
              : item && wrong && item.library?.notFound
                ? button(x.action({ code: "find_it", message: "Find it" } as never), () =>
                    acts.find(item),
                  )
                : null}
        {item?.library && !picks.bulk ? (
          <>
            {wrong || isList(item) ? null : (
              <Hinted
                hint={x.t("action.reveal")}
                render={
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    // In little room its menu has it.
                    className="text-muted-foreground @max-lg/list:hidden"
                    aria-label={x.t("action.reveal")}
                    onClick={() => acts.reveal(item)}
                  />
                }
              >
                <FolderOpen aria-hidden />
              </Hinted>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    className="text-muted-foreground"
                    aria-label={x.t("queue.moreFor", { title: e.message })}
                  />
                }
              >
                <MoreHorizontal aria-hidden />
              </DropdownMenuTrigger>
              <ItemMenu item={item} acts={acts} />
            </DropdownMenu>
          </>
        ) : (
          <span className="size-6" />
        )}
      </span>
    </div>
  );
}
