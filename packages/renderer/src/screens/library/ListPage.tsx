// A list's page in the Library, such as a course's or an album's: its own
// order, each thing with its file or why it has none and what gets it, and
// one button for all that is missing.  Its rows are the list's entries, those of
// a list it holds under a heading that folds them; how each stands is its item's
// record's, read for those near the view.
import { useVirtualizer } from "@tanstack/react-virtual";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Download, FolderOpen, MoreHorizontal } from "lucide-react";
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
  nameOfEntry,
  playable,
  sortOf,
  type Standing,
  standingOf,
  wordOf,
  resultOf,
} from "@/view/libraryEntries";
import { GoOn } from "@/screens/playing/GoOn";
import { HowFar, Mark, PlayedBar, PlayLine, useHowFar } from "@/screens/playing/PlayOn";
import { listChoice } from "@/view/listChoices";
import { entriesOf, numbered, type Section, type Sectioned, sectioned } from "@/view/listSections";
import { type At, pageShown, useGo, useItemPane } from "@/view/nav";
import { useLibrarySite } from "@/view/ownFolders";
import { usePlayedTo } from "@/view/played";
import { statusOf } from "@/view/task";
import { BesideFiles } from "./BesideFiles";
import { Picture, useItemWords } from "./bits";
import { ItemMenu } from "./ItemMenu";
import { enter, useFileKeys, useFocusBack } from "./keys";
import { useTyped } from "./LibraryScreen";
import { PickedBar, PickedMenu } from "./PickedBar";
import { type ItemActs, useItemActs } from "./useItemActs";
import { type Picks, usePicks } from "./usePicks";

// The sections of each list the person folded, kept on this device.
const folded = listChoice(
  "arroxy.library.folded",
  (v): v is ReadonlyArray<string> => Array.isArray(v) && v.every((k) => typeof k === "string"),
);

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
  const narrowed = text !== "" || only === "missing";
  // Read whatever narrows the page, since it has the sections' names and every number.
  const whole = usePaged<Entry>(entriesOf(list), "number");
  const some = usePaged<Entry>(
    narrowed
      ? entriesOf(list, {
          ...(text === "" ? {} : { text }),
          ...(only === "all" ? {} : { result: ["none", "being_made"], gone: false }),
        })
      : undefined,
    "number",
  );
  const page = narrowed ? some : whole;
  const all = useMemo(() => sectioned(whole?.records ?? [], list), [whole, list]);
  const shownIn = useMemo(
    () => (narrowed ? sectioned(some?.records ?? [], list, whole?.records) : all),
    [narrowed, some, whole, all, list],
  );
  const { entries } = shownIn;
  const inSections = all.sections.length > 0;
  const numbers = useMemo(() => numbered(all), [all]);
  const more = page?.refused ? undefined : page?.more;
  // A thing's number in a list in sections counts those before it.
  const rest = narrowed && inSections && some && !whole?.refused ? whole?.more : undefined;
  useEffect(() => rest?.(), [rest]);
  const rows = useMemo(
    () => entries.map((e) => ({ key: keyOf(e.leadsTo), ids: [keyOf(e.leadsTo)] })),
    [entries],
  );
  const shown = useMemo(() => new Map(entries.map((e) => [keyOf(e.leadsTo), e])), [entries]);
  useEffect(() => {
    const on = { list, has: (key: string) => numbers.has(key) || shown.has(key) };
    pageShown.set(on);
    return () => {
      if (pageShown.get() === on) pageShown.set(undefined);
    };
  }, [list, numbers, shown]);
  const set = `${only} ${text}`;
  const total = page?.total;
  // How many rows there will be: of what is read, its own entry, a list in it and one listed
  // twice stand on none.
  const count =
    page === undefined || total === undefined
      ? undefined
      : total - page.records.length + rows.length;
  const picks = usePicks(rows, {
    of: set,
    complete: page !== undefined && more === undefined,
    more,
    total: count,
  });
  const { acts, dialog } = useItemActs(picks.drop, item?.ref);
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
            <GoOn list={item} inBar />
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
                variant="outline"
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
            <div className={cn("pb-3 empty:hidden", column)}>
              <BesideFiles key={keyOf(item.ref)} item={item} />
            </div>
            {picks.bulk ? <Several picks={picks} acts={acts} shown={shown} /> : null}
            {entries.length > 0 ? (
              <EntryRows
                // Another set starts from its top.
                key={set}
                list={item}
                of={shownIn}
                narrowed={narrowed}
                numbers={numbers}
                shown={shown}
                acts={acts}
                picks={picks}
                onBack={back.go}
                more={more}
                count={more === undefined ? rows.length : count}
              />
            ) : more ? (
              // So far the lists it holds alone: what they hold comes after them.
              <OnSight onSight={more} />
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
  const siteOf = useLibrarySite();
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
  const { progress } = usePlayedTo(item);
  const far = useHowFar();
  const played = progress && far(item, progress);
  const by = makerOf(item);
  const about = [
    // Under how far it was played, without what that says already.
    ...(played ? (have < all ? facts : facts.slice(1)) : []),
    x.t(`library.sort.${sortOf(item)}`),
    ...(by ? [by] : []),
    siteOf(item.ref.site),
    ...(l?.takenOut ? [x.t("library.countTakenOut", { count: l.takenOut })] : []),
    ...(l?.gone ? [x.t("library.countGone", { count: l.gone })] : []),
  ];
  return (
    <div className={cn("flex flex-wrap items-center gap-3 pt-3 pb-3", column)}>
      <Picture item={item.ref} chip={l?.chip} className="h-14 w-25" />
      <div className="min-w-0 flex-1 basis-56">
        <p className="truncate text-sm font-medium tabular-nums">
          {(played ? [played.count, ...(played.left ? [played.left] : [])] : facts).join(" · ")}
        </p>
        <p
          className={cn(
            "text-xs text-muted-foreground tabular-nums",
            played ? "line-clamp-2" : "truncate",
          )}
        >
          {wrong ? <span className="font-medium text-foreground">{wrong.text} · </span> : null}
          <bdi>{about.join(" · ")}</bdi>
        </p>
        {played ? <PlayedBar of={progress} className="mt-1.5 max-w-80" /> : null}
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
  const read = useActedOn(picks.items, shown);
  const items = picks.coming ? undefined : read;
  return (
    <div className={cn("pb-2", column)}>
      <PickedBar
        items={items ?? []}
        busy={items === undefined}
        count={picks.count}
        hidden={picks.hidden}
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
  const items = useActedOn(picks.items, shown);
  return picks.coming ? null : <PickedMenu items={items ?? []} acts={acts} place={place} />;
}
/** The entries on rows, by their things' keys. */
type Shown = ReadonlyMap<string, Entry>;
/** A row: a thing of the list, or the heading of a section. */
type Line =
  | { readonly key: string; readonly entry: Entry; readonly section?: undefined }
  | {
      readonly key: string;
      readonly entry?: undefined;
      readonly section: Section;
      readonly folded: boolean;
    };
/** The rows that show: a folded section's heading stands for it and the sections in it. */
const linesOf = ({ own, sections }: Sectioned, shut: ReadonlySet<string>): ReadonlyArray<Line> => {
  const line = (entry: Entry): Line => ({ key: keyOf(entry.leadsTo), entry });
  return [
    ...own.map(line),
    ...sections.flatMap((section) => {
      if (section.within.some((k) => shut.has(k))) return [];
      const is = shut.has(section.key);
      return [{ key: section.key, section, folded: is }, ...(is ? [] : section.entries.map(line))];
    }),
  ];
};

function EntryRows({
  list,
  of,
  narrowed,
  numbers,
  shown,
  acts,
  picks,
  onBack,
  more,
  count,
}: {
  list: LibraryItem;
  of: Sectioned;
  /** A search or a filter took some out: every section then opens with what it has of the rest, and folds for now alone. */
  narrowed: boolean;
  /** What number each thing read has, by its key. */
  numbers: ReadonlyMap<string, number>;
  shown: Shown;
  acts: ItemActs;
  picks: Picks;
  /** Escape with nothing picked steps back to the Library. */
  onBack: () => void;
  more: (() => void) | undefined;
  /** How many rows there are, drawn or not. */
  count: number | undefined;
}) {
  const x = useText();
  const pane = useItemPane();
  const grid = useRef<HTMLDivElement | null>(null);
  const [focusAt, setFocusAt] = useState<string>();
  const onFocusRow = useCallback((k: string | undefined) => setFocusAt(k), []);
  const kept = folded.use(list.ref);
  const [now, setNow] = useState<ReadonlyArray<string>>([]);
  const shut = useMemo(() => new Set(narrowed ? now : kept), [narrowed, now, kept]);
  const lines = useMemo(() => linesOf(of, shut), [of, shut]);
  const rows = useMemo(() => lines.map(({ key }) => ({ key, ids: [key] })), [lines]);
  const at = useMemo(() => new Map(rows.map((r, i) => [r.key, i])), [rows]);
  const fold = (key: string) => {
    const to = shut.has(key) ? [...shut].filter((k) => k !== key) : [...shut, key];
    if (narrowed) setNow(to);
    else folded.keep(list.ref, to.length === 0 ? undefined : to);
  };
  const isHeading = (key: string) => lines[at.get(key) ?? -1]?.section !== undefined;
  const focused = at.get(focusAt ?? "") ?? -1;
  const v = useVirtualizer({
    count: lines.length,
    getScrollElement: () => grid.current,
    getItemKey: (i) => lines[i]!.key,
    estimateSize: (i) => (lines[i]!.section ? HEADING : 56),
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
  // A part that starts, as Play opened this page, comes into sight.
  // In a folded section, its heading does.
  const shownOn = useMemo(() => {
    if (pane.shown === undefined || at.has(pane.shown)) return pane.shown;
    const its = of.sections.find((s) => s.entries.some((e) => keyOf(e.leadsTo) === pane.shown));
    return its && [...its.within, its.key].find((k) => shut.has(k));
  }, [pane.shown, at, of, shut]);
  const shownAt = shownOn === undefined ? undefined : at.get(shownOn);
  useEffect(() => {
    if (shownAt !== undefined) v.scrollToIndex(shownAt, { align: "auto" });
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- as it is another, or is read
  }, [shownAt]);
  const drawn = v.getVirtualItems();
  // The blocks the view is in, read whole, so a scroll within one asks nothing.
  const inView = drawn.map((d) => d.index).filter((i) => i !== focused);
  const from = Math.floor((inView[0] ?? 0) / BLOCK) * BLOCK;
  const to = (Math.floor((inView.at(-1) ?? 0) / BLOCK) + 1) * BLOCK;
  const near = lines.slice(from, to);
  const { items } = useItems(near.map((l) => (l.section?.entry ?? l.entry!).leadsTo));
  const itemOf = new Map(items.map((i) => [keyOf(i.ref), i]));
  const standing = new Map(
    near.flatMap((l) => (l.section ? [] : [[l.entry, standingOf(l.entry, itemOf.get(l.key))]])),
  );
  // Why one didn't arrive, and what gets it, is its download's to say.
  const asked = [...standing.values()].flatMap((s) =>
    s._tag === "missing" && s.task !== undefined ? [s.task] : [],
  );
  const { tasks } = useNamedTasks({ ids: asked });
  const taskOf = new Map(tasks.map((t) => [String(t.ref.id), t]));
  const [menu, setMenu] = useState<{ x: number; y: number; key: string; open: boolean }>();
  const menuOf = menu && itemOf.get(menu.key);
  useFileKeys(grid, (key) => itemOf.get(key), acts);
  const double = useDoubleClick((mod, el) => {
    const key = rowKeyOf(el) ?? "";
    const i = itemOf.get(key);
    // A heading's two clicks fold and unfold it.
    if (i && !isHeading(key)) (mod ? acts.reveal : acts.start)(i);
  });
  const entryRow = (e: Entry, key: string, place: number) => {
    const s = standing.get(e) ?? standingOf(e, itemOf.get(key));
    return (
      <EntryRow
        e={e}
        number={numbers.get(key) ?? (of.sections.length === 0 ? e.numbers.place : undefined)}
        item={itemOf.get(key)}
        standing={s}
        task={s._tag === "missing" ? taskOf.get(s.task ?? "") : undefined}
        acts={acts}
        picked={picks.picked(key)}
        on={pane.shown === key}
        picks={picks}
        place={place}
      />
    );
  };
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
        rowCount={
          more === undefined ? rows.length : (count ?? of.entries.length) + of.sections.length
        }
        className={cn(
          "min-h-0 flex-1 overflow-y-auto border-t border-transparent pb-4 transition-colors data-scrolled:border-border",
          columnOfRows,
        )}
        onPick={(key, how, from) => {
          // A range goes past a heading, which is no thing to pick.
          if (!isHeading(key)) picks.pick(key, how, from && isHeading(from) ? key : from);
          else if (how === "toggle") fold(key);
        }}
        onAll={picks.selectAll}
        onClear={picks.clear ?? onBack}
        onOpen={(key) => {
          if (isHeading(key)) return fold(key);
          const i = itemOf.get(key);
          if (i) enter(i, acts, picks);
        }}
        textOf={(key) => {
          const l = lines[at.get(key) ?? -1];
          return l && nameOfEntry(l.section?.entry ?? l.entry!, itemOf.get(key));
        }}
        onFocusRow={onFocusRow}
        reveal={(key) => v.scrollToIndex(at.get(key) ?? 0)}
      >
        <div role="presentation" className="relative" style={{ height: v.getTotalSize() }}>
          {drawn.map((d) => {
            const l = lines[d.index]!;
            return (
              <div
                key={d.key}
                ref={v.measureElement}
                data-index={d.index}
                role="presentation"
                className="absolute inset-x-0"
                style={{ top: d.start }}
              >
                {l.section ? (
                  <SectionRow
                    section={l.section}
                    folded={l.folded}
                    onFold={() => fold(l.key)}
                    item={itemOf.get(l.key)}
                    on={shownOn === l.key}
                    place={d.index + 1}
                  />
                ) : (
                  entryRow(l.entry, l.key, d.index + 1)
                )}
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

/** The least height of a section's heading, in px. */
const HEADING = 44;
/** The heading of a list this one holds: its name, which folds it, how much of it was played, and the tick for all of it. */
function SectionRow({
  section,
  folded: is,
  onFold,
  item,
  on,
  place,
}: {
  section: Section;
  folded: boolean;
  onFold: () => void;
  item: LibraryItem | undefined;
  /** What plays is in it, out of sight. */
  on: boolean;
  place: number;
}) {
  const title = item?.message ?? nameOfEntry(section.entry, item);
  return (
    <div
      {...useListRow(section.key, false)}
      aria-rowindex={place}
      aria-current={on || undefined}
      className={cn(
        "group flex cursor-default items-center gap-3 rounded-md px-2 pt-2 pb-1 text-sm select-none hover:bg-muted/60 focus-visible:-outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring",
        on && "bg-primary/15 ring-1 ring-primary/40 ring-inset",
      )}
      style={{ minHeight: HEADING, paddingInlineStart: `${0.5 + section.within.length}rem` }}
      onClick={(ev) => {
        if (!(ev.target as HTMLElement).closest("button, [role=menuitem]")) onFold();
      }}
    >
      <span role="gridcell" className="flex min-w-0 flex-1">
        <Button
          size="block"
          variant="ghost"
          // The heading is the row's own stop, whose Enter and Space do the same.
          tabIndex={-1}
          aria-expanded={!is}
          title={title}
          className="min-w-0 items-center gap-3 rounded-sm p-0 font-semibold whitespace-nowrap hover:bg-transparent aria-expanded:bg-transparent dark:hover:bg-transparent"
          onClick={onFold}
        >
          <span className="flex w-7 shrink-0 justify-end">
            <ChevronDown
              aria-hidden
              className={cn(
                "size-4 transition-transform motion-reduce:transition-none",
                is && "-rotate-90 rtl:rotate-90",
              )}
            />
          </span>
          <span className="min-w-0 truncate">
            <bdi>{title}</bdi>
          </span>
        </Button>
      </span>
      <span role="gridcell" className="flex shrink-0 items-center gap-2">
        {item === undefined ? null : <SectionFar item={item} />}
      </span>
    </div>
  );
}
function SectionFar({ item }: { item: LibraryItem }) {
  const x = useText();
  const far = useHowFar();
  const { progress } = usePlayedTo(item);
  const count = item.library?.things ?? 0;
  // Of documents or pictures, nothing is played.
  if (progress === undefined && !playable(item))
    return (
      <span className="text-xs text-muted-foreground tabular-nums">
        {x.t("library.things", { count, word: wordOf(item) })}
      </span>
    );
  const its = progress ?? { played: 0, of: count, left: 0 };
  const { count: said, left } = far(item, its);
  const whole = [said, ...(left ? [left] : [])].join(" · ");
  return (
    <>
      <Mark item={item} />
      <PlayedBar of={its} className="w-14 @max-sm/list:hidden" />
      <span title={whole} className="min-w-10 text-end text-xs text-muted-foreground tabular-nums">
        <span aria-hidden>{x.t("library.sectionCount", { count: its.played, total: its.of })}</span>
        <span className="sr-only">{whole}</span>
      </span>
    </>
  );
}

function EntryRow({
  e,
  number,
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
  /** What number it has on the page; none for one not known, or that has none. */
  number: number | undefined;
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
  const title = nameOfEntry(e, item);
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
        {number === undefined ? null : x.number(number)}
      </span>
      <span role="gridcell" className="flex min-w-0 flex-1 items-center gap-3">
        <span className="relative shrink-0">
          <Picture item={e.leadsTo} chip={item?.library?.chip} dim={dim} className="h-9 w-16" />
          <Checkbox
            tabIndex={-1}
            checked={picked}
            aria-label={x.t("queue.selectOne", { title })}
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
            title={title}
          >
            <bdi>{title}</bdi>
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
          ) : length === undefined ? null : (
            // Beside the name it would leave that no room here.
            <span className="text-xs text-muted-foreground tabular-nums @sm/list:hidden">
              <HowFar item={item!} bare />
            </span>
          )}
        </span>
      </span>
      <span role="gridcell" className="flex shrink-0 items-center gap-2">
        {length === undefined || why ? null : (
          <span className="text-xs text-muted-foreground tabular-nums @max-sm/list:hidden">
            <HowFar item={item!} bare />
          </span>
        )}
        {picks.bulk
          ? null
          : back && item
            ? button(label(back), () => acts.putBack([item]))
            : way
              ? button(label(way), () => acts.run(way))
              : item && wrong && item.library?.notFound && resultOf(item) !== undefined
                ? button(x.action({ code: "find_it", message: "Find it" } as never), () =>
                    acts.find(item),
                  )
                : null}
        {item?.library && !picks.bulk ? (
          <>
            <Mark item={item} />
            <PlayLine item={item} onPlay={() => acts.play(item)} className="ms-0" />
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
                    aria-label={x.t("queue.moreFor", { title })}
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
