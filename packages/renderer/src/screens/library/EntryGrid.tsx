// The Library's entries, as pictures, as many side by side as there is room
// for, or as the lines of a table: drawn only near the view however many
// there are, read a page at a time as the person nears the end.  Its place is
// kept while the person is on a list's page or another screen.
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { type Columns, TableCtx } from "@/components/downloads-table";
import { ListGrid, rowKeyOf, rowOf, useDoubleClick } from "@/components/list-grid";
import { OnSight } from "@/components/on-sight";
import { useWidth } from "@/components/split";
import { DropdownMenu } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { type LibraryItem, useTextSize } from "@/store";
import { keyOf } from "@/view/itemKey";
import { place } from "@/view/libraryEntries";
import type { Row } from "@/view/selection";
import { useItemPane } from "@/view/nav";
import { ItemMenu } from "./ItemMenu";
import { EntryLine } from "./EntryLine";
import { Tile } from "./Tile";
import { focusFromNowhere } from "@/lib/focus";
import { enter, useFileKeys, useFocusBack } from "./keys";
import type { ItemActs } from "./useItemActs";
import type { Picks } from "./usePicks";

// The narrowest a picture gets before one fewer stands beside it, and the room between two, in px.
const NARROWEST = 184;
const GAP = 8;
// Around a picture, the room between it and its words, and their two lines at 14 px, in px: a
// line's height before it is measured.
const EDGE = 6;
const WORDS = 36;
// A line of the table before it is measured, at the usual text size, in px; its headings have a
// border more.
const LINE = 32;

export function EntryGrid({
  table,
  items,
  rows,
  acts,
  picks,
  label,
  total,
  more,
  foot,
  saysOut,
  bulkMenu,
}: {
  /** Its columns and their headings, for the table; else pictures. */
  table: { readonly columns: Columns; readonly heads: ReactNode } | undefined;
  items: ReadonlyArray<LibraryItem>;
  /** The same, as the list's rows. */
  rows: ReadonlyArray<Row>;
  acts: ItemActs;
  picks: Picks;
  label: string;
  total: number | undefined;
  /** Reads the next page; none after the last. */
  more: (() => void) | undefined;
  /** The line under the last picture. */
  foot: ReactNode;
  /** Whether one taken out says so (`Tile`). */
  saysOut: boolean;
  /** What several picked offer, at the pointer. */
  bulkMenu: (at: object) => ReactNode;
}) {
  const pane = useItemPane();
  const grid = useRef<HTMLDivElement | null>(null);
  const [box, rems] = useWidth();
  // The virtual lines are placed in px.
  const width = rems * (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16);
  // Larger text needs larger pictures for the same words; a phone's width still holds two.
  const text = useTextSize() / 14;
  const least = NARROWEST * text;
  const across = table ? 1 : Math.max(2, Math.floor((width - 2 * 10 + GAP) / (least + GAP)));
  const gap = table ? 0 : GAP;
  const lines = Math.ceil(items.length / across);
  const [focusAt, setFocusAt] = useState<string>();
  const onFocusRow = useCallback((k: string | undefined) => setFocusAt(k), []);
  const at = useMemo(() => new Map(rows.map((r, i) => [r.key, i])), [rows]);
  const focused = Math.floor((at.get(focusAt ?? "") ?? -1) / across);
  const tile = (width - 20 - (across - 1) * GAP) / across;
  const tall = table ? LINE * text : (tile - 2 * EDGE) * (9 / 16) + 3 * EDGE + WORDS * text;
  // The headings stay over the lines, so a line scrolled to the bottom goes that much further.
  const heads = table ? LINE * text + 1 : 0;
  const v = useVirtualizer({
    count: width === 0 ? 0 : lines,
    getScrollElement: () => grid.current,
    estimateSize: () => tall,
    gap,
    paddingStart: 2,
    paddingEnd: 8,
    scrollPaddingEnd: heads,
    initialOffset: place.top,
    initialRect: { width: 0, height: window.innerHeight },
    overscan: 2,
    // The line that holds the Tab stop stays drawn wherever the list scrolls.
    rangeExtractor: ({ startIndex, endIndex, overscan, count }) => {
      const out: number[] = [];
      for (
        let i = Math.max(0, startIndex - overscan);
        i <= Math.min(count - 1, endIndex + overscan);
        i++
      )
        out.push(i);
      if (focused >= 0 && focused < count && !out.includes(focused)) out.push(focused);
      return out.sort((a, b) => a - b);
    },
  });
  // How far they were scrolled, until they are back there.
  const [toTop, setToTop] = useState(place.top);
  // The entries in view as last drawn, and the first of the topmost line that shows whole.
  const inView = useRef<ReadonlyArray<string>>([]);
  const first = useRef<string>(undefined);
  // Another number side by side, as between the table and the pictures or once the details take
  // room, is another height for every line: what was at the top stays there, and still after a
  // change back, unless the row the details show, or the one with the Tab stop, would then leave
  // the view.  Focus, whose row may be drawn anew, goes back to it.
  const kept = useRef<string>(undefined);
  const was = useRef(across);
  useLayoutEffect(() => {
    v.measure();
    for (const el of grid.current?.querySelectorAll<HTMLElement>("[data-index]") ?? [])
      v.measureElement(el);
    if (was.current === across) return;
    was.current = across;
    const lineOf = (key: string | undefined) => {
      const n = key === undefined ? undefined : at.get(key);
      return n === undefined ? undefined : Math.floor(n / across);
    };
    // One taken out meanwhile gives its place to the first that shows.
    kept.current = [kept.current, first.current, ...inView.current].find(
      (k) => k !== undefined && at.has(k),
    );
    const top = lineOf(kept.current);
    if (top === undefined) return;
    const own = [pane.shown, focusAt].find((k) => k !== undefined && inView.current.includes(k));
    const line = lineOf(own);
    const whole = Math.floor(((grid.current?.clientHeight ?? 0) - heads) / (tall + gap));
    setToTop(0);
    if (line !== undefined && line >= top + whole) v.scrollToIndex(line, { align: "end" });
    else v.scrollToIndex(Math.min(top, line ?? top), { align: "start" });
    if (own !== undefined) focusFromNowhere(() => rowOf(grid.current, own));
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- runs as the room changes
  }, [across, tall]);
  useEffect(() => {
    const range = v.range;
    if (range === null) return;
    inView.current = items
      .slice(range.startIndex * across, (range.endIndex + 1) * across)
      .map((i) => keyOf(i.ref));
    const from = (v.scrollOffset ?? 0) - 1;
    const whole = v.getVirtualItems().find((l) => l.start >= from)?.index ?? range.startIndex;
    first.current = inView.current[(whole - range.startIndex) * across];
  });
  useFocusBack(grid, picks.bulk);
  // Back to how far they were scrolled, reading on until that much is there, unless the person
  // moves first.
  useEffect(() => {
    const el = grid.current;
    if (!el || width === 0 || toTop === 0) return;
    el.scrollTop = toTop;
    if (el.scrollTop >= toTop - 1 || more === undefined) setToTop(0);
    else more();
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- once for each page read
  }, [width === 0, toTop, more]);
  const stay = () => {
    setToTop(0);
    kept.current = undefined;
  };
  // Back from a list's page, focus is on that list again, unless the person put it elsewhere.
  const [opened] = useState(place.opened);
  const back = opened === undefined ? undefined : at.get(opened);
  useEffect(() => {
    if (width === 0 || back === undefined || place.opened === undefined) return;
    place.opened = undefined;
    if (toTop === 0) v.scrollToIndex(Math.floor(back / across));
    requestAnimationFrame(() => {
      const on = document.activeElement;
      if (on === null || on === document.body) rowOf(grid.current, opened!)?.focus();
    });
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- once, as the list is among those read
  }, [width === 0, back]);
  // The one menu a right click or the menu key opens, at the pointer.
  const [menu, setMenu] = useState<{ x: number; y: number; key: string; open: boolean }>();
  const of = menu && items[at.get(menu.key) ?? -1];
  useFileKeys(grid, (key) => items[at.get(key) ?? -1], acts);
  const itemAt = (el: Element) => items[at.get(rowKeyOf(el) ?? "") ?? -1];
  const double = useDoubleClick((mod, el) => {
    const i = itemAt(el);
    if (i) (mod ? acts.reveal : acts.start)(i);
  });
  // The same until a column shows, hides or moves, as every line reads it.
  const { cells, visible } = table?.columns ?? {};
  const shown = cells?.join();
  const columns = useMemo(
    () => (cells && visible ? { cells, visible } : undefined),
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `shown` stands for both
    [shown],
  );
  const Shown = table ? EntryLine : Tile;
  return (
    <div
      ref={box}
      className="flex min-h-0 min-w-0 flex-1 flex-col"
      onWheel={stay}
      onKeyDownCapture={stay}
      onPointerDownCapture={(e) => (stay(), double.onPointerDownCapture(e))}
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
        label={label}
        elementRef={grid}
        rows={rows}
        {...(opened === undefined ? {} : { start: opened })}
        {...(table ? { style: table.columns.style } : { columns: across })}
        rowCount={(total ?? items.length) + (table ? 1 : 0)}
        className={cn(
          "min-h-0 flex-1 pb-4",
          table
            ? "scroll-pt-8 overflow-auto px-2 *:min-w-[var(--cols-min)]"
            : "overflow-y-auto border-t border-transparent px-2.5 transition-colors data-scrolled:border-border",
        )}
        onPick={picks.pick}
        onAll={picks.selectAll}
        onClear={picks.clear}
        onOpen={(key) => {
          const i = items[at.get(key) ?? -1];
          if (i) enter(i, acts, picks);
        }}
        textOf={(key) => items[at.get(key) ?? -1]?.message}
        onFocusRow={onFocusRow}
        reveal={(key) => v.scrollToIndex(Math.floor((at.get(key) ?? 0) / across))}
      >
        {toTop === 0 ? <Kept grid={grid} /> : null}
        {table?.heads}
        <TableCtx.Provider value={columns}>
          <div role="presentation" className="relative" style={{ height: v.getTotalSize() }}>
            {v.getVirtualItems().map((l) => (
              <div
                key={l.key}
                ref={v.measureElement}
                data-index={l.index}
                role="presentation"
                className="absolute inset-x-0 grid"
                style={{
                  top: l.start,
                  gap,
                  gridTemplateColumns: `repeat(${across}, minmax(0, 1fr))`,
                }}
              >
                {items.slice(l.index * across, (l.index + 1) * across).map((i, n) => {
                  const key = keyOf(i.ref);
                  return (
                    <Shown
                      key={key}
                      item={i}
                      acts={acts}
                      picked={picks.picked(key)}
                      on={pane.shown === key}
                      bulk={picks.bulk}
                      onPick={picks.pick}
                      onPress={picks.press}
                      saysOut={saysOut}
                      place={l.index * across + n + 1}
                    />
                  );
                })}
              </div>
            ))}
          </div>
        </TableCtx.Provider>
        {more ? <OnSight onSight={more} /> : null}
        {foot ? (
          <p className={cn("pt-3 text-center text-xs text-muted-foreground")}>{foot}</p>
        ) : null}
      </ListGrid>
      <DropdownMenu
        open={menu?.open === true && of !== undefined}
        onOpenChange={(open) => !open && setMenu((m) => m && { ...m, open: false })}
      >
        {menu && of
          ? (() => {
              const where = {
                anchor: { getBoundingClientRect: () => new DOMRect(menu.x, menu.y, 0, 0) },
                align: "start" as const,
                sideOffset: 0,
                finalFocus: () =>
                  !document.activeElement?.closest("[role=dialog]") &&
                  (rowOf(grid.current, menu.key) ?? true),
              };
              return picks.bulk ? bulkMenu(where) : <ItemMenu item={of} acts={acts} {...where} />;
            })()
          : null}
      </DropdownMenu>
    </div>
  );
}

/** Keeps how far the pictures are scrolled, for coming back to them. */
function Kept({ grid }: { grid: React.RefObject<HTMLDivElement | null> }) {
  useEffect(() => {
    const el = grid.current;
    if (!el) return;
    const keep = () => void (place.top = el.scrollTop);
    el.addEventListener("scroll", keep, { passive: true });
    return () => el.removeEventListener("scroll", keep);
  }, [grid]);
  return null;
}
