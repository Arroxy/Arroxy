// Which files a list left out, a level under its details: a chip for each
// reason with its count, and the files, read a page at a time as they are
// scrolled to, since a list may leave out thousands.  Each can be downloaded
// anyway.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Check, Download } from "lucide-react";
import { text } from "@arroxy/client/text";
import { Chips } from "@/components/filter-bar";
import { Hinted } from "@/components/hint";
import { ListGrid, useListRow } from "@/components/list-grid";
import { OnSight } from "@/components/on-sight";
import { Pane } from "@/components/pane";
import { Picture } from "@/components/task-bits";
import { Spinner } from "@/components/ui/spinner";
import { WorkingButton } from "@/components/working-button";
import { useText } from "@/i18n";
import { type Action, type Entry, type Task, usePages } from "@/store";
import { useAct } from "@/view/action";
import { useWaited } from "@/view/plan";
import { titleOf } from "@/view/task";

type Left = NonNullable<Task["leftOut"]>;

export function LeftOut({
  t,
  left,
  onBack,
  onClose,
}: {
  t: Task;
  left: Left;
  /** To the list's details. */
  onBack: () => void;
  onClose: () => void;
}) {
  const x = useText();
  const [picked, setPicked] = useState("all");
  const reasons = left.reasons.map((r) => ({ key: JSON.stringify([r.code, kindOf(r)]), r }));
  // The chips keep the places they came in: the commonest first moves as the files are counted.
  const came = useRef<ReadonlyArray<string>>([]);
  came.current = [
    ...came.current,
    ...reasons.map((r) => r.key).filter((k) => !came.current.includes(k)),
  ];
  const inPlace = came.current.flatMap((k) => reasons.filter((r) => r.key === k));
  const only = inPlace.find((r) => r.key === picked)?.r;
  const shown = only ?? left;
  const count = only ? (only.params as { readonly count: number }).count : left.count;
  const pages = usePages<Entry>(shown.of as object, count);
  const long = useWaited(pages === undefined, 1000);
  // Opened by the details' line, which it takes the place of, it takes that line's focus.
  const title = useRef<HTMLElement>(null);
  useEffect(() => {
    const on = document.activeElement;
    if (on === null || on === document.body) title.current?.focus();
  }, []);
  return (
    <Pane
      title={<bdi>{titleOf(t)}</bdi>}
      context={x.t("leftOut.count", { count: left.count })}
      closeLabel={x.t("details.close")}
      onClose={onClose}
      focusRef={title}
      onEscape={onBack}
      backTo={{ label: x.t("details.label"), onClick: onBack }}
    >
      <div className="flex h-full min-h-0 flex-col">
        {inPlace.length > 1 ? (
          <div className="px-3 pt-3">
            <Chips
              label={x.t("queue.show")}
              short={false}
              wrap
              picked={only ? picked : "all"}
              onPick={setPicked}
              options={[
                {
                  key: "all",
                  label: x.t("queue.filter.all"),
                  count: left.count,
                  unit: "",
                },
                ...inPlace.map(({ key, r }) => ({
                  key,
                  label: text(x.t, "left_out", r, undefined, x.name),
                  count: undefined,
                  unit: "",
                })),
              ]}
            />
          </div>
        ) : null}
        {pages === undefined ? (
          long ? (
            <Spinner className="m-4" />
          ) : null
        ) : pages === null ? (
          <p className="p-4 text-sm text-muted-foreground">{x.t("leftOut.unread")}</p>
        ) : (
          <Rows
            // Another reason's files start at their top.
            key={only ? picked : "all"}
            label={x.t("leftOut.count", { count })}
            entries={pages.records}
            total={pages.total}
            more={pages.more}
            add={t.add}
          />
        )}
      </div>
    </Pane>
  );
}

/** The entry's own place in its list, which an item listed twice has two of. */
const idOf = (e: Entry) => JSON.stringify(e.ref.at);

const kindOf = (r: Left["reasons"][number]) =>
  (r.params as { readonly kind?: string } | undefined)?.kind;

function Rows({
  label,
  entries,
  total,
  more,
  add,
}: {
  label: string;
  entries: ReadonlyArray<Entry>;
  total: number;
  more: (() => void) | undefined;
  add: string | undefined;
}) {
  const grid = useRef<HTMLDivElement | null>(null);
  const [focusAt, setFocusAt] = useState<string>();
  const onFocusRow = useCallback((k: string | undefined) => setFocusAt(k), []);
  // Those downloaded anyway from here, which their list still left out.
  const [added, setAdded] = useState<ReadonlySet<string>>(new Set());
  const rows = useMemo(() => entries.map((e) => ({ key: idOf(e), ids: [idOf(e)] })), [entries]);
  const at = useMemo(() => new Map(rows.map((r, i) => [r.key, i])), [rows]);
  const focused = at.get(focusAt ?? "") ?? -1;
  const v = useVirtualizer({
    count: entries.length,
    getScrollElement: () => grid.current,
    estimateSize: () => 48,
    getItemKey: (i) => rows[i]!.key,
    paddingEnd: 8,
    initialRect: { width: 0, height: window.innerHeight },
    overscan: 6,
    // The row with the keyboard's place stays drawn, wherever the list is scrolled.
    rangeExtractor: ({ startIndex, endIndex, overscan, count }) => {
      const from = Math.max(0, startIndex - overscan);
      const to = Math.min(count - 1, endIndex + overscan);
      const out = Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i);
      return focused >= 0 && focused < count && (focused < from || focused > to)
        ? [...out, focused].toSorted((a, b) => a - b)
        : out;
    },
  });
  return (
    <ListGrid
      label={label}
      pick="one"
      elementRef={grid}
      rows={rows}
      rowCount={total}
      className="min-h-0 flex-1 overflow-y-auto px-1 pt-2"
      // A row has nothing to open: what it offers is its button.
      onPick={() => {}}
      onOpen={() => {}}
      textOf={(key) => entries[at.get(key) ?? -1]?.message}
      onFocusRow={onFocusRow}
      reveal={(key) => v.scrollToIndex(at.get(key) ?? 0)}
    >
      <div role="presentation" className="relative" style={{ height: v.getTotalSize() }}>
        {v.getVirtualItems().map((d) => {
          const e = entries[d.index]!;
          return (
            <div
              key={d.key}
              ref={v.measureElement}
              data-index={d.index}
              role="presentation"
              className="absolute inset-x-0"
              style={{ top: d.start }}
            >
              <Row
                e={e}
                add={add}
                place={d.index + 1}
                added={added.has(idOf(e))}
                onAdded={() => setAdded((had) => new Set([...had, idOf(e)]))}
              />
            </div>
          );
        })}
      </div>
      {more ? <OnSight onSight={more} /> : null}
    </ListGrid>
  );
}

/** Why the add `add` left the entry out, in the decision's words. */
const whyOf = (e: Entry, add: string | undefined) => {
  const all = e.decisions.flatMap(({ add: by, decision: d }) =>
    d._tag === "turned_away" ? [{ by, reason: d.reason }] : [],
  );
  return (
    (all.find((d) => d.by === add) ?? all[0])?.reason ??
      // One in line past the day its list ended at has no decision (`TaskRecord.leftOut`).
      { code: "filter", message: "", params: { filter: "filter.date" } }
  );
};

function Row({
  e,
  add,
  place,
  added,
  onAdded,
}: {
  e: Entry;
  add: string | undefined;
  place: number;
  added: boolean;
  onAdded: () => void;
}) {
  const x = useText();
  const act = useAct();
  const why = whyOf(e, add);
  const byDate = (why.params as { readonly filter?: string } | undefined)?.filter === "filter.date";
  const anyway = (e.actions as ReadonlyArray<Action>).find((a) => a.code === "add_item_again");
  const label = x.t("leftOut.anyway");
  return (
    <div
      {...useListRow(idOf(e), false)}
      aria-rowindex={place}
      className="group flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 select-none hover:bg-muted/60 focus-visible:-outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
    >
      <span role="gridcell" className="flex min-w-0 flex-1 items-center gap-2">
        <Picture item={e.leadsTo} className="h-9 w-16" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium" title={e.message}>
            <bdi>{e.message}</bdi>
          </span>
          <span className="block truncate text-xs text-muted-foreground">
            {x.joined([
              ...(byDate && e.catalog?.date ? [x.day(e.catalog.date)] : []),
              x.code("turned_away", why),
            ])}
          </span>
        </span>
      </span>
      <span role="gridcell" className="flex shrink-0 justify-end">
        {added ? (
          <span className="flex items-center gap-1 px-2 text-xs text-muted-foreground">
            <Check className="size-3.5" aria-hidden />
            {x.t("leftOut.added")}
          </span>
        ) : anyway ? (
          <Hinted
            hint={label}
            render={
              <WorkingButton
                size="icon-sm"
                variant="ghost"
                tabIndex={-1}
                className="opacity-50 group-hover:opacity-100 focus-visible:opacity-100 aria-busy:opacity-100"
                aria-label={label}
                press={() =>
                  act(anyway).then((r) => {
                    if ((r as { added?: ReadonlyArray<string> } | undefined)?.added?.length)
                      onAdded();
                  })
                }
                icon={<Download aria-hidden />}
              />
            }
          >
            {null}
          </Hinted>
        ) : null}
      </span>
    </div>
  );
}
