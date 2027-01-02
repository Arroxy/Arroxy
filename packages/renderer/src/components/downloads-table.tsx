// Downloads, or the Library, as a table: the columns' state, their headings
// and the cells a row draws.  The rows themselves, their picks, keys and menus
// are the list's own (task-list.tsx, the Library's EntryGrid.tsx), so its views
// do the same things.  The columns' sizes, order and visibility are TanStack
// Table's; the headings and every row lay their cells out by one CSS
// variable, so they always agree.
import { createContext, type ReactNode, useContext, useMemo, useState } from "react";
import {
  type ColumnDef,
  columnOrderingFeature,
  columnResizingFeature,
  columnSizingFeature,
  columnVisibilityFeature,
  tableFeatures,
  useTable,
} from "@tanstack/react-table";
import { ArrowDown, ArrowUp, Columns3 } from "lucide-react";
import { Hinted } from "@/components/hint";
import { Bar, ToneIcon } from "@/components/task-bits";
import { StatusLine } from "@/components/coded";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
// oxlint-disable-next-line no-restricted-imports -- the columns here read it, the rows' cells never
import { useStore as useStoreInList } from "@/store";
import {
  ascending,
  type CellId,
  type ColumnId,
  columnSizes,
  figures,
  keepLayout,
  type Layout,
  moved,
  orderIn,
  placedAt,
  readLayout,
  shareOf,
  sizeIn,
  startOf,
  type TableOf,
  untouched,
  visibleIn,
} from "@/view/tableColumns";
import type { Status } from "@/view/task";

const features = tableFeatures({
  columnVisibilityFeature,
  columnOrderingFeature,
  columnSizingFeature,
  columnResizingFeature,
});
const noRows: Array<Record<string, never>> = [];
/** How far one press of an arrow resizes a column, in px. */
const STEP = 16;

/** The columns of the table: what `TaskGrid` draws its rows by, and what their headings change. */
export type Columns<Sort extends string = string> = ReturnType<typeof useColumns<Sort>>;

/** The columns of the table `of` as this device last left them, in `room` rem at the usual text size, which says how many show (`visibleIn`). */
export function useColumns<Sort extends string>(of: TableOf<Sort>, room: number) {
  const x = useText();
  const { textSize, zoom } = useStoreInList().prefs;
  const scale = (zoom / 100) * (textSize / 14);
  const [layout, setLayout] = useState(() => readLayout(of));
  const change = (to: Layout) => {
    setLayout(to);
    keepLayout(of, to);
  };
  const visible = visibleIn(of, layout, room);
  // Room past what the columns start with goes to all of them alike, the name too.  A width the
  // person set leaves the share of the others as it is, so an edge follows the pointer that drags it.
  const share = Math.round(shareOf(of, visible, room) * 50) / 50;
  const statusStart = startOf(of, "status", visible, room);
  const defs = useMemo(
    (): Array<ColumnDef<typeof features, Record<string, never>>> =>
      of.ids.map((id) => ({
        id,
        size: Math.round(
          (id === "status" ? statusStart : sizeIn(of, id)) * scale * (id === "name" ? 1 : share),
        ),
        minSize: Math.round(columnSizes[id].min * scale),
        maxSize: Math.round(640 * scale),
        // The name takes what the others leave.
        enableResizing: id !== "name",
        enableHiding: id !== "name",
      })),
    [of, scale, share, statusStart],
  );
  const order = orderIn(of, layout);
  const table = useTable({
    features,
    columns: defs,
    data: noRows,
    columnResizeMode: "onChange",
    // Each heading's edge is at its start, since the name before them gives and takes the room:
    // a drag away from the column makes it wider, the other way round from an edge at its end.
    columnResizeDirection: x.dir === "rtl" ? "ltr" : "rtl",
    state: {
      columnVisibility: visible,
      columnOrder: [...order],
      // Kept at the usual text size, as the starting widths are.
      columnSizing: Object.fromEntries(
        Object.entries(layout.sizes).map(([id, size]) => [id, Math.round(size * scale)]),
      ),
    },
    onColumnSizingChange: (to) =>
      setLayout((l) => {
        const now = Object.fromEntries(
          Object.entries(l.sizes).map(([id, size]) => [id, Math.round(size * scale)]),
        );
        const sizes = typeof to === "function" ? to(now) : to;
        const next = {
          ...l,
          sizes: Object.fromEntries(
            Object.entries(sizes).map(([id, size]) => [
              id,
              size === now[id] ? (l.sizes[id as ColumnId] ?? size) : size / scale,
            ]),
          ),
        };
        keepLayout(of, next);
        return next;
      }),
  });
  const headers = table.getHeaderGroups()[0]?.headers ?? [];
  const cells = headers.map((h) => h.column.id as ColumnId).filter((id) => id !== "name");
  const widths = headers.filter((h) => h.column.id !== "name").map((h) => h.getSize());
  const least = Math.round(columnSizes.name.min * scale);
  return {
    of,
    headers,
    /** The columns after the name, in order. */
    cells: cells as ReadonlyArray<CellId>,
    /** What every row lays its cells out by, for the grid's own style. */
    style: {
      "--cols": [`minmax(${least}px,1fr)`, ...widths.map((w) => `${w}px`), "4.25rem"].join(" "),
      "--cols-min": `calc(${least + widths.reduce((n, w) => n + w, 0)}px + 5.25rem)`,
    } as React.CSSProperties,
    visible,
    /** Whether anything of the columns is other than as it comes. */
    changed:
      layout.order.length > 0 ||
      Object.keys(layout.shown).length > 0 ||
      Object.keys(layout.sizes).length > 0,
    toggle: (id: ColumnId) => change({ ...layout, shown: { ...layout.shown, [id]: !visible[id] } }),
    move: (id: ColumnId, by: 1 | -1) => change({ ...layout, order: moved(order, visible, id, by) }),
    drop: (id: ColumnId, on: ColumnId) => change({ ...layout, order: placedAt(order, id, on) }),
    resize: (id: ColumnId, by: number) => {
      const column = table.getColumn(id);
      if (!column) return;
      const { minSize = 0, maxSize = Number.MAX_SAFE_INTEGER } = column.columnDef;
      const size = Math.min(maxSize, Math.max(minSize, column.getSize() + by));
      change({ ...layout, sizes: { ...layout.sizes, [id]: size / scale } });
    },
    reset: () => change(untouched),
  };
}

/** The columns the rows under it draw their cells by, the same until one shows, hides or moves; none while they are cards. */
export const TableCtx = createContext<Pick<Columns, "cells" | "visible"> | undefined>(undefined);
/** The class of a line of the table: a heading's, or a row's. */
export const tableLine = "grid items-center [grid-template-columns:var(--cols)]";

/** What a row says in each column; a column it leaves out stays empty. */
export type Cells = Partial<Record<CellId, ReactNode>>;

/** A row's cells after its name, one for each column shown, then its ⋯; that alone where its name runs across them. */
export function TableCells({ cells, end }: { cells: Cells | undefined; end: ReactNode }) {
  const columns = useContext(TableCtx)!;
  return (
    <>
      {(cells ? columns.cells : []).map((id) => (
        <div
          key={id}
          role="gridcell"
          className={cn(
            "min-w-0 truncate px-2 text-xs text-muted-foreground tabular-nums",
            figures.has(id) && "text-end",
          )}
        >
          {cells?.[id]}
        </div>
      ))}
      <div role="gridcell" className="flex items-center justify-end">
        {end}
      </div>
    </>
  );
}

/**
 * A row's status in one cell: its icon, how far it is, `words`, cut where the
 * column is narrow, and the row's main action.
 */
export function StatusCell({
  s,
  bar = true,
  words,
  action,
}: {
  s: Status;
  /** Whether it draws how far it is, where the status says so. */
  bar?: boolean;
  /** In place of the status's own words, which are long for a cell; null where `action` says it, but for a screen reader. */
  words?: ReactNode;
  action?: ReactNode;
}) {
  const x = useText();
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <ToneIcon tone={s.tone} className="size-3.5 shrink-0" />
      {!bar || s.ratio === undefined ? null : (
        <span className="w-10 shrink-0">
          <Bar ratio={s.ratio} tone={s.tone} label={x.t("task.progress")} />
        </span>
      )}
      {words == null ? (
        <StatusLine
          s={s}
          className={cn(
            words === null && "sr-only",
            s.tone === "failed" && "text-destructive",
            s.tone === "person" && "text-foreground",
          )}
        />
      ) : (
        <span className="truncate">{words}</span>
      )}
      {action}
    </span>
  );
}

/** How much of a list is done, short enough for any language's cell ("14 / 60"), whole in its hint and for a screen reader. */
export function useDoneOf() {
  const x = useText();
  return (done: number, of: number): ReactNode => {
    const whole = x.t("code.status.listDone", { count: done, of });
    return (
      <span title={whole}>
        <span aria-hidden>{`${x.number(done)} / ${x.number(of)}`}</span>
        <span className="sr-only">{whole}</span>
      </span>
    );
  };
}

/**
 * The table's headings, one line that stays over the rows: a press sorts by
 * a column, a second press turns the order around; a drag moves the column,
 * one of its start edge resizes it, and both have keys. After them, the menu
 * of columns.
 */
export function ColumnHeads<Sort extends string>({
  columns,
  sort,
  onSort,
}: {
  columns: Columns<Sort>;
  sort: Sort;
  onSort: (to: Sort) => void;
}) {
  const x = useText();
  const [dragged, setDragged] = useState<ColumnId>();
  const [over, setOver] = useState<ColumnId>();
  const ahead = x.dir === "rtl" ? "ArrowLeft" : "ArrowRight";
  const back = x.dir === "rtl" ? "ArrowRight" : "ArrowLeft";
  return (
    <div role="rowgroup" data-sticks className="sticky top-0 z-10 bg-background">
      <div role="row" aria-rowindex={1} className={cn(tableLine, "border-b px-2")}>
        {columns.headers.map((h) => {
          const id = h.column.id as ColumnId;
          const sorts = columns.of.sorts[id];
          const on = sorts?.includes(sort) ?? false;
          const up = ((columns.of.ascending ?? ascending) as ReadonlySet<string>).has(sort);
          const Arrow = up ? ArrowUp : ArrowDown;
          const name = x.t(`table.${id}`);
          return (
            <div
              key={h.id}
              role="columnheader"
              aria-sort={on ? (up ? "ascending" : "descending") : sorts ? "none" : undefined}
              className={cn(
                "relative flex h-8 min-w-0 items-center",
                figures.has(id) && "justify-end",
                dragged !== undefined && over === id && dragged !== id && "bg-muted",
              )}
              onDragOver={(e) => {
                if (dragged === undefined || id === "name") return;
                e.preventDefault();
                setOver(id);
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (dragged !== undefined) columns.drop(dragged, id);
              }}
            >
              {id === "name" ? null : (
                // The edge between this column and what is before it; its keys are the heading's.
                <span
                  aria-hidden
                  className="absolute inset-y-1 -start-1 z-10 w-2 cursor-col-resize touch-none after:absolute after:inset-y-0 after:start-1 after:w-px after:bg-border hover:after:bg-primary"
                  onMouseDown={(e) => {
                    // The edge moves away from under the press, onto a heading that drags: without
                    // this the browser takes the press for a drag of that heading.
                    e.preventDefault();
                    h.getResizeHandler()(e);
                  }}
                  onTouchStart={h.getResizeHandler()}
                  onDoubleClick={() => h.column.resetSize()}
                />
              )}
              <Button
                variant="ghost"
                size="block"
                draggable={id !== "name"}
                onDragStart={(e) => {
                  e.dataTransfer.effectAllowed = "move";
                  setDragged(id);
                }}
                onDragEnd={() => {
                  setDragged(undefined);
                  setOver(undefined);
                }}
                aria-description={id === "name" ? undefined : x.t("table.headKeys")}
                className={cn(
                  "h-7 min-w-0 cursor-default gap-1 rounded-sm border-0 px-2 text-xs whitespace-nowrap text-muted-foreground hover:bg-transparent active:not-aria-[haspopup]:translate-y-0 dark:hover:bg-transparent",
                  !sorts && "hover:text-muted-foreground",
                  on && "text-foreground",
                  figures.has(id) && "flex-row-reverse",
                )}
                onClick={() => sorts && onSort(sort === sorts[0] ? sorts[1] : sorts[0])}
                onKeyDown={(e) => {
                  if (id === "name" || (e.key !== ahead && e.key !== back)) return;
                  const by = e.key === ahead ? 1 : -1;
                  if (e.altKey && !e.shiftKey) columns.move(id, by);
                  else if (e.shiftKey && !e.altKey) columns.resize(id, by * STEP);
                  else return;
                  e.preventDefault();
                }}
              >
                <span className="truncate">{name}</span>
                {on ? <Arrow aria-hidden className="size-3 shrink-0" /> : null}
              </Button>
            </div>
          );
        })}
        <div role="columnheader" aria-label={x.t("table.columns")} className="flex justify-end">
          <ColumnsMenu columns={columns} />
        </div>
      </div>
    </div>
  );
}

function ColumnsMenu<Sort extends string>({ columns }: { columns: Columns<Sort> }) {
  const x = useText();
  return (
    <DropdownMenu>
      <Hinted
        hint={x.t("table.columns")}
        render={
          <DropdownMenuTrigger
            render={<Button variant="ghost" size="icon-sm" aria-label={x.t("table.columns")} />}
          />
        }
      >
        <Columns3 aria-hidden />
      </Hinted>
      <DropdownMenuContent align="end" className="w-auto max-w-72 min-w-48">
        <DropdownMenuGroup>
          <DropdownMenuLabel>{x.t("table.columns")}</DropdownMenuLabel>
          {columns.of.ids
            .filter((id) => id !== "name")
            .map((id) => (
              <DropdownMenuCheckboxItem
                key={id}
                checked={columns.visible[id]}
                onCheckedChange={() => columns.toggle(id)}
              >
                {x.t(`table.${id}`)}
              </DropdownMenuCheckboxItem>
            ))}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={!columns.changed} onClick={columns.reset}>
          {x.t("table.reset")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
