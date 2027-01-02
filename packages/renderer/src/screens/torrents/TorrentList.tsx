// The torrents under their headings, drawn only near the view however many there
// are, with one menu for a right click, as Downloads has it.
import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import { ListGrid, rowKeyOf, rowOf, useDoubleClick } from "@/components/list-grid";
import { useArea, useCommand } from "@/commands/dispatch";
import { type Columns, TableCtx } from "@/components/downloads-table";
import { columnOfRows } from "@/components/page";
import { escapeIsFree } from "@/components/pane";
import { DropdownMenu } from "@/components/ui/dropdown-menu";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { useFocusBack } from "@/screens/library/keys";
import type { Torrent } from "@/store";
import type { How, Row } from "@/view/selection";
import { offeredOn, type Sharing } from "@/view/torrents";
import type { TorrentActs } from "./acts";
import { TorrentCard } from "./TorrentCard";
import { TorrentLine } from "./TorrentLine";
import { TorrentMenu } from "./TorrentMenu";

// Up to this many lines all are drawn, as in Downloads, so the browser's own Find works on them.
const drawnWhole = 150;

export type TorrentGroup = {
  readonly key: string;
  readonly label: string;
  /** It holds what needs the person. */
  readonly warn: boolean;
  readonly torrents: ReadonlyArray<Torrent>;
};

// How tall the table's headings are, in px, which its rows scroll under.
const HEADS = 33;

export function TorrentList({
  table,
  open,
  under,
  groups,
  rows,
  usual,
  places,
  acts,
  picked,
  bulk,
  chosen,
  onPick,
  onPress,
  onDrag,
  onOnly,
  onAll,
  onClear,
  show,
  onShown,
  order,
}: {
  /** Its columns and their headings, for the table; else cards. */
  table: { readonly columns: Columns; readonly heads: ReactNode } | undefined;
  /** The one whose details show. */
  open: string | undefined;
  /** Whether they show under the list. */
  under: boolean;
  groups: ReadonlyArray<TorrentGroup>;
  rows: ReadonlyArray<Row>;
  /** What becomes of a downloaded torrent that has no rule of its own. */
  usual: Sharing;
  /** The place in line of each that waits. */
  places: ReadonlyMap<string, number>;
  acts: TorrentActs;
  picked: ReadonlySet<string>;
  bulk: boolean;
  /** Those picked that show. */
  chosen: ReadonlyArray<Torrent>;
  onPick: (key: string, how: How, from?: string) => void;
  onPress: (key: string) => void;
  onDrag: (key: string, data: DataTransfer) => void;
  /** Picks the one alone, as a right click does before its menu. */
  onOnly: (key: string) => void;
  onAll: () => void;
  onClear: (() => void) | undefined;
  /** One to bring into view, with the focus on it; `onShown` as that is done. */
  show: string | undefined;
  onShown: () => void;
  /** Another one starts from its top. */
  order: string;
}) {
  const x = useText();
  const grid = useRef<HTMLDivElement | null>(null);
  const items = groups.flatMap((g) => [`group:${g.key}`, ...g.torrents.map((t) => t.ref.id)]);
  const heads = new Set<number>();
  let at = 0;
  for (const g of groups) {
    heads.add(at);
    at += 1 + g.torrents.length;
  }
  // The row that holds the Tab stop stays drawn wherever the list scrolls.
  const [focusAt, setFocusAt] = useState<string>();
  const onFocusRow = useCallback((k: string | undefined) => setFocusAt(k), []);
  const v = useVirtualizer({
    count: items.length,
    getScrollElement: () => grid.current,
    estimateSize: (i) => (heads.has(i) ? 28 : table ? 32 : 56),
    scrollPaddingStart: table ? HEADS : 0,
    measureElement: (el, entry) =>
      entry?.borderBoxSize[0]?.blockSize ?? el.getBoundingClientRect().height,
    getItemKey: (i) => items[i]!,
    initialRect: { width: 0, height: window.innerHeight },
    overscan: 8,
    rangeExtractor: (range) => {
      if (items.length <= drawnWhole) return items.map((_, i) => i);
      const focused = items.indexOf(focusAt ?? "");
      return [
        ...new Set([...heads, ...defaultRangeExtractor(range), ...(focused < 0 ? [] : [focused])]),
      ].sort((a, b) => a - b);
    },
  });
  useLayoutEffect(() => {
    if (grid.current) grid.current.scrollTop = 0;
  }, [order]);
  // A line is another height than a card.
  const isTable = table !== undefined;
  useLayoutEffect(() => {
    v.measure();
    for (const el of grid.current?.querySelectorAll<HTMLElement>("[data-index]") ?? [])
      v.measureElement(el);
  }, [v, isTable]);
  useFocusBack(grid, bulk);
  const bring = (key: string) => {
    const i = items.indexOf(key);
    // A group's first row comes into view with its heading.
    v.scrollToIndex(heads.has(i - 1) ? i - 1 : i);
  };
  useEffect(() => {
    if (show === undefined || !items.includes(show)) return;
    bring(show);
    onShown();
    // Drawn on the next frame, and by then the window it was asked from is gone.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const row = rowOf(grid.current, show);
        row?.focus({ preventScroll: true });
        row?.scrollIntoView({ block: "nearest" });
      }),
    );
  });
  // The details take their room from the list, or turn its lines into cards: the row the person is
  // at stays in view.  The room changes a frame or two after the row is pressed.
  useLayoutEffect(() => {
    let frame = 0;
    const see = (again: number) => {
      const el = grid.current;
      const on = document.activeElement;
      const key = (on && el?.contains(on) ? rowKeyOf(on) : undefined) ?? open;
      if (el && key !== undefined && items.includes(key)) {
        const row = rowOf(el, key);
        if (row) row.scrollIntoView({ block: "nearest" });
        else bring(key);
      }
      if (again > 0) frame = requestAnimationFrame(() => see(again - 1));
    };
    see(3);
    return () => cancelAnimationFrame(frame);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- as the details open, move or close
  }, [open, under, isTable]);
  const of = (key: string | undefined) =>
    groups.flatMap((g) => g.torrents).find((t) => t.ref.id === key);
  // As in Downloads: what is picked and nothing else, from its own row or with several picked.
  const removal = () => {
    const on = document.activeElement;
    const key = on && grid.current?.contains(on) ? rowKeyOf(on) : undefined;
    if (key === undefined || !escapeIsFree() || !(bulk || picked.has(key))) return undefined;
    return offeredOn(chosen, "remove_torrent") && chosen;
  };
  useCommand("row.remove", () => acts.removeAsking(removal()!), {
    area: useArea("list", grid),
    enabled: () => removal() !== undefined,
  });
  // Of the row the keyboard is at, or the one picked.
  const alone = () => {
    const on = document.activeElement;
    const key = on && grid.current?.contains(on) ? rowKeyOf(on) : undefined;
    return bulk || !escapeIsFree() ? undefined : of(key);
  };
  const keys = { area: useArea("list", grid), enabled: () => alone() !== undefined };
  useCommand("row.rename", () => acts.rename(alone()!), keys);
  useCommand("row.reveal", () => acts.reveal(alone()!), keys);
  const [menu, setMenu] = useState<{ x: number; y: number; key: string; open: boolean }>();
  const on = menu && of(menu.key);
  const double = useDoubleClick((_, el) => {
    const t = of(rowKeyOf(el));
    if (t) acts.reveal(t);
  });
  // The same until a column shows, hides or moves, as every line reads it.
  const { cells, visible } = table?.columns ?? {};
  const columnsShown = cells?.join();
  const columns = useMemo(
    () => (cells && visible ? { cells, visible } : undefined),
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `columnsShown` stands for both
    [columnsShown],
  );
  const Row = table ? TorrentLine : TorrentCard;
  // The headings are the table's first row.
  const first = table ? 2 : 1;
  const drawn = new Map(v.getVirtualItems().map((i) => [i.index, i]));
  let next = 0;
  return (
    <div
      className="@container/list flex min-h-0 min-w-0 flex-1 flex-col"
      {...double}
      onContextMenu={(e) => {
        if (!e.currentTarget.contains(e.target as Node)) return;
        e.preventDefault();
        const key = rowKeyOf(e.target as Element);
        if (key === undefined || (e.nativeEvent as PointerEvent).pointerType === "touch") return;
        if (!(bulk && picked.has(key))) onOnly(key);
        setMenu({ x: e.clientX, y: e.clientY, key, open: true });
      }}
    >
      <ListGrid
        label={x.t("torrents.label")}
        elementRef={grid}
        rows={rows}
        rowCount={items.length + first - 1}
        {...(table ? { style: table.columns.style } : {})}
        className={cn(
          "min-h-0 flex-1 scroll-pb-2 pb-6",
          table
            ? "scroll-pt-9 overflow-auto px-2 *:min-w-[var(--cols-min)]"
            : cn("overflow-y-auto pt-2", columnOfRows),
        )}
        onPick={onPick}
        onAll={onAll}
        onClear={onClear}
        onOpen={(key) => onPick(key, "plain")}
        textOf={(key) => of(key)?.message}
        onFocusRow={onFocusRow}
        reveal={bring}
      >
        {table?.heads}
        <TableCtx.Provider value={columns}>
          {groups.map((g, n) => {
            const head = next;
            next += 1 + g.torrents.length;
            const end = drawn.get(next)?.start ?? v.getTotalSize();
            // Rows not drawn take their room as gaps, so the scrollbar stays as with all of them.
            let edge = drawn.get(head)?.end ?? 0;
            const gap = (to: number, key: string) =>
              to > edge ? <div key={key} aria-hidden style={{ height: to - edge }} /> : null;
            const id = `torrents-group-${n}`;
            return (
              <div key={g.key} role="rowgroup" aria-labelledby={id}>
                <div
                  ref={v.measureElement}
                  data-index={head}
                  role="row"
                  aria-rowindex={head + first}
                  className={cn("px-2 pb-1", n > 0 ? "pt-3" : table && "pt-2")}
                >
                  <div role="gridcell" className="flex items-center gap-x-2 text-xs">
                    <span
                      id={id}
                      className={cn("font-medium text-muted-foreground", g.warn && "text-warning")}
                    >
                      {g.label}
                    </span>
                    <span className="text-muted-foreground tabular-nums" aria-hidden>
                      {x.number(g.torrents.length)}
                    </span>
                  </div>
                </div>
                {g.torrents.flatMap((t, i) => {
                  const index = head + 1 + i;
                  const it = drawn.get(index);
                  if (it === undefined) return [];
                  const before = gap(it.start, `gap:${t.ref.id}`);
                  edge = it.end;
                  return [
                    before,
                    <div
                      key={t.ref.id}
                      ref={v.measureElement}
                      data-index={index}
                      role="presentation"
                    >
                      <Row
                        t={t}
                        usual={usual}
                        waits={places.get(t.ref.id)}
                        acts={acts}
                        picked={picked.has(t.ref.id)}
                        on={open === t.ref.id}
                        place={index + first}
                        bulk={bulk}
                        onPick={onPick}
                        onPress={onPress}
                        onDrag={onDrag}
                      />
                    </div>,
                  ];
                })}
                {gap(end, "gap:end")}
              </div>
            );
          })}
        </TableCtx.Provider>
      </ListGrid>
      <DropdownMenu
        open={menu?.open === true && on !== undefined}
        onOpenChange={(open) => !open && setMenu((m) => m && { ...m, open: false })}
      >
        {menu && on ? (
          <TorrentMenu
            ts={bulk ? chosen : [on]}
            acts={acts}
            anchor={{ getBoundingClientRect: () => new DOMRect(menu.x, menu.y, 0, 0) }}
            align="start"
            sideOffset={0}
            finalFocus={() => rowOf(grid.current, menu.key) ?? true}
          />
        ) : null}
      </DropdownMenu>
    </div>
  );
}
