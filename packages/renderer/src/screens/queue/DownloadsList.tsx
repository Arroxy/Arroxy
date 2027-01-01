// The list of Downloads, apart from the screen it stands on: its filters, the
// lines under them and the rows, what needs the user and what is going on, by
// section, and below them what finished or was cancelled, by day
// (`useDownloads`).  What is picked, the order and cards or table are the
// window's, the same wherever the list stands.
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Mascot } from "@/components/mascot";
import { ColumnHeads, useColumns } from "@/components/downloads-table";
import { useWidth } from "@/components/split";
import { BulkBar, TaskGrid } from "@/components/task-list";
import { Button } from "@/components/ui/button";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { type Action, useAhead, useStore } from "@/store";
import { keepSort, readSort } from "@/view/doneSort";
import { finishedRows, narrows, type Picked, withSpan } from "@/view/downloads";
import { pick, showEverything, usePicked } from "@/view/picked";
import { isPicked } from "@/view/selection";
import {
  downloadsTable,
  keepHinted,
  keepLineSeen,
  keepView,
  readView,
  type View,
  views,
  WIDE_ROOM,
} from "@/view/tableColumns";
import { bareWords, valueText } from "@/view/value";
import { DownloadsBar, PickedLine, showAll } from "./DownloadsBar";
import { AnyFile } from "./AnyFile";
import { ledTo, QueueView } from "./QueueView";
import { firstAsks, useDownloads } from "./useDownloads";

/**
 * The room the table needs, in rem at the usual text size, of the place the
 * list stands in: under it, cards show whatever is picked.  From
 * `WIDE_ROOM` a tip offers the table.
 */
const TABLE_ROOM = 45;
/** How long Find's words wait for the core's answer, or for the next key, in ms. */
const FIND_WAITS = 250;

/**
 * What `DownloadsList` draws, held by the place it stands in, which also opens
 * a download (`list.openTask`), runs an action and draws `list.dialog`.
 * `ref`: goes on the element whose width the list has.
 */
export function useDownloadsList({
  selected,
  onSelect,
}: {
  selected: string | undefined;
  /** Opens a task's details, or none; `through`: the tasks they step through. */
  onSelect: (id: string | undefined, through?: ReadonlyArray<string>) => void;
}) {
  const s = useStore();
  const picked = usePicked();
  const [find, setFind] = useState(picked.text);
  // Everything shown again from elsewhere, as after an add, empties Find too: in the same redraw,
  // since an effect below would ask for the words still in it, which then narrow the list again.
  const [was, setWas] = useState(picked);
  if (was !== picked) {
    setWas(picked);
    if (!narrows(picked)) setFind("");
  }
  // A span's start holds until this computer's next midnight: Today is then the new day.
  useEffect(() => {
    if (picked.span === "any") return;
    const now = new Date();
    const midnight = new Date(now);
    midnight.setHours(24, 0, 0, 0);
    const later = setTimeout(
      () => pick(withSpan(picked, picked.span, new Date())),
      midnight.getTime() - now.getTime(),
    );
    return () => clearTimeout(later);
  }, [picked]);
  const [sort, setSort] = useState(readSort);
  const onSort = (to: typeof sort) => {
    setSort(to);
    keepSort(to);
  };
  const [ref, width] = useWidth();
  // Larger text needs more room for the same columns.
  const room = width / (s.prefs.textSize / 14);
  const [view, setView] = useState(readView);
  const onView = (to: View) => {
    setView(to);
    keepView(to);
    if (to === "table") keepHinted();
    if (to === "line") keepLineSeen();
  };
  const table = view === "table" && room >= TABLE_ROOM;
  // A download's details lead to its place in the line, whatever Downloads was narrowed to.
  const lead = ledTo.use();
  useEffect(() => {
    if (lead === undefined) return;
    onView("line");
    showEverything();
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- once for each place led to
  }, [lead]);
  const columns = useColumns(downloadsTable, room);
  const shows = useDownloads({ picked, sort, table, selected, onSelect });
  // Find's words as typed.  The core is asked for them at once, and the list changes with its
  // answer, all in one redraw, or after `FIND_WAITS` without one, which shows that it waits.  While
  // the first rows of the words before are still to come, only the newest are asked for, once
  // those are in or `FIND_WAITS` after the last key; and those an input method is still at work
  // on, that long after its last key.
  const [composing, setComposing] = useState(false);
  const words = find.trim();
  const ahead = useAhead(picked, FIND_WAITS);
  // The words asked for whose rows aren't shown yet.
  const asking = useRef<string | undefined>(undefined);
  const ask = (text: string) => {
    const to = { ...picked, text };
    asking.current = text;
    // An emptied box needs no answer: the window holds the rows it brings back.
    ahead(text === "" ? [] : firstAsks(to, sort), () => pick(to));
  };
  const atOnce = shows.begun && !composing;
  const onFind = (text: string, composing: boolean) => {
    setFind(text);
    setComposing(composing);
    const words = text.trim();
    if (words === picked.text) {
      asking.current = undefined;
      ahead([], () => {});
    } else if (words === "" || (shows.begun && !composing && asking.current === undefined))
      ask(words);
  };
  useEffect(() => {
    asking.current = undefined;
  }, [picked]);
  useEffect(() => {
    if (words === picked.text || words === asking.current) return;
    const waits = atOnce && asking.current === undefined ? 0 : FIND_WAITS;
    const later = setTimeout(() => ask(words), waits);
    return () => clearTimeout(later);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `ask` is of `picked`, and asks in the order now shown
  }, [words, picked, atOnce]);
  return {
    ...shows,
    // Until the words typed are the ones shown, nobody can press what acts on the ones before.
    foundWaits: shows.foundWaits || words !== picked.text,
    clear: words === picked.text ? shows.clear : undefined,
    ref,
    picked,
    find,
    setFind,
    onFind,
    sort,
    onSort,
    view,
    onView,
    /** Cards until this list closes, without changing what the person picked. */
    showCards: () => setView("cards"),
    offered: room >= TABLE_ROOM ? views : views.filter((v) => v !== "table"),
    /** Whether the queue by site shows: under a chip that has some of it. */
    line: view === "line" && (picked.chip === "all" || picked.chip === "inProgress"),
    selected,
    table,
    columns,
    /** For the tips about the other views (`useDayTip`). */
    forTip:
      width === 0
        ? undefined
        : {
            view,
            take: {
              line: () => onView("line"),
              table: room >= WIDE_ROOM ? () => onView("table") : undefined,
            },
            rows: shows.any,
          },
  };
}

/**
 * The filters, the lines under them and the rows, or the words for none.
 * `actions`: what the queue offers of every download, beside the filters.
 * `tip`: the day's, over the rows.  `pasted` and `quiet`: as `NoDownloads` has them.
 */
export function DownloadsList({
  of: shows,
  actions,
  tip,
  pasted,
  quiet = false,
}: {
  of: ReturnType<typeof useDownloadsList>;
  actions: ReadonlyArray<Action>;
  tip?: ReactNode;
  pasted?: number | undefined;
  quiet?: boolean;
}) {
  const s = useStore();
  const x = useText();
  const { list, told, clear, picked, table, sort, onSort, columns } = shows;
  const clearing = useClearing(picked);
  const total = shows.counts[picked.chip];
  const { coming } = shows;
  // What a chip, site or time picked now goes with: the words in the box, shown yet or not.
  const typed = { ...picked, text: shows.find.trim() };
  const onPick = (to: Picked) => {
    if (to.text !== typed.text) shows.setFind(to.text);
    pick(to);
  };
  // Said as of now, not told as it moves: a screen reader would read out every step.
  const soFar =
    coming === undefined
      ? undefined
      : coming.of === undefined || coming.of < coming.read
        ? x.t("done.soFar", { read: coming.read })
        : x.t("done.soFarOf", { read: coming.read, count: coming.of });
  const footer =
    total === undefined || finishedRows(picked) === undefined
      ? undefined
      : x.t(shows.more ? "done.footer" : "done.footerAll", { count: total });

  return (
    // Never shorter than what it holds, a line of the list at least: past that its place scrolls.
    <div
      data-ground="stage"
      data-column="list"
      data-table={table || undefined}
      // What a row has room for goes by the list's width, which open details take from.
      className="@container/list flex min-h-fit flex-1 flex-col"
    >
      <DownloadsBar
        picked={typed}
        onPick={onPick}
        find={shows.find}
        onFind={shows.onFind}
        counts={shows.counts}
        toCome={shows.toCome}
        sort={sort}
        onSort={onSort}
        sorts={finishedRows(picked) !== undefined}
        view={shows.view}
        onView={shows.onView}
        offered={shows.offered}
        shows={table ? "table" : "cards"}
        bulk={
          list.bulk ? (
            <BulkBar
              list={list}
              filter={picked.chip === "all" ? undefined : x.t(`queue.filter.${picked.chip}`)}
              copyLinks
            />
          ) : undefined
        }
        actions={actions}
        found={shows.found}
        foundWaits={shows.foundWaits}
        run={list.run}
        onClear={clear && (() => list.run(clear, undefined, { what: clearing }))}
        queue={s.queue}
      />
      <PickedLine
        picked={typed}
        onPick={onPick}
        hidden={shows.hidden}
        wide={table}
        unread={list.bulk && shows.more && list.rows.every((r) => isPicked(list.sel, r))}
        refused={shows.refused !== undefined && shows.any}
      />
      {tip}
      {shows.line && (shows.counts.inProgress ?? 1) > 0 ? (
        <QueueView
          picked={picked}
          onPick={onPick}
          onList={shows.showCards}
          selected={shows.selected}
          open={list.openTask}
          needYou={shows.counts.needsYou ?? 0}
          coming={s.downloadsComing !== undefined}
        />
      ) : shows.any ? (
        <TaskGrid
          list={list}
          // Another pick starts at the top as another order does.
          order={`${sort} ${JSON.stringify(picked)}`}
          label={x.t("queue.label")}
          footer={footer}
          coming={soFar}
          table={
            table
              ? {
                  columns,
                  heads: <ColumnHeads columns={columns} sort={sort} onSort={onSort} />,
                }
              : undefined
          }
        />
      ) : soFar !== undefined ? (
        <p className="px-4 py-20 text-center text-sm text-muted-foreground tabular-nums">{soFar}</p>
      ) : shows.answered ? (
        <NoDownloads
          picked={picked}
          refused={shows.refused !== undefined}
          pasted={pasted}
          quiet={quiet}
          needed={pasted !== undefined && told.some((n) => n.needsPerson)}
          waves={pasted !== undefined}
        />
      ) : null}
    </div>
  );
}

/** What Clear's question says it removes: the finished part, or only what the picks leave of it. */
function useClearing(p: Picked): string {
  const x = useText();
  const parts = [
    ...(p.chip === "finished" ? [x.t("done.scope.done")] : []),
    ...(p.chip === "cancelled" ? [x.t("done.scope.cancelled")] : []),
    ...(p.span === "any" ? [] : [x.t(`done.scope.${p.span}`)]),
    ...(p.text ? [x.t("done.scope.text", { text: p.text })] : []),
    ...p.kinds.map((k) => valueText(bareWords(x), "kind", k)),
    ...p.sites.map((site) => x.t("done.scope.site", { site: x.name.site(site) })),
  ];
  return parts.length === 0
    ? x.t("queue.clearAll")
    : x.t("done.clearWhat", {
        what: x.lists({ type: "unit", style: "long" }).format(parts),
      });
}

/**
 * What Downloads shows with no row to show, for what is picked and `pasted`
 * links on the paste bar, undefined beside Explore's page, which has none.
 * `quiet`: no words, while the one pasted link is read and its buttons are
 * still to come.  `needed`: a line of Arroxy's own above needs the person, such
 * as a broken tool, so nothing here cheers or says that nothing does.  `waves`:
 * the mascot greets with a wave where the whole list is empty; not beside
 * Explore's page.
 */
export function NoDownloads({
  picked,
  refused,
  pasted,
  quiet,
  needed = false,
  waves = false,
}: {
  picked: Picked;
  /** Whether the core refused the read, as one too old for a filter does. */
  refused: boolean;
  pasted: number | undefined;
  quiet: boolean;
  needed?: boolean;
  waves?: boolean;
}) {
  const x = useText();
  const found = picked.text !== "" || picked.sites.length > 0 || picked.kinds.length > 0;
  const text = refused
    ? x.t("done.empty.refused")
    : found || picked.span !== "any"
      ? x.t("queue.empty.find")
      : picked.chip === "needsYou"
        ? needed
          ? undefined
          : x.t("queue.empty.needsYou")
        : narrows(picked)
          ? x.t("queue.empty.chip")
          : quiet
            ? undefined
            : x.t(
                pasted === undefined
                  ? "queue.empty.explore"
                  : pasted > 0
                    ? "queue.empty.pasted"
                    : "queue.empty.all",
              );
  const anyFile = pasted === 0 && !narrows(picked) && !refused && !quiet;
  return (
    <div
      className={cn(
        "flex flex-col items-center gap-3 px-4 py-20 text-center text-sm text-muted-foreground",
        // What it says has to show in a small window too, so the room over it gives way first.
        anyFile && "pt-14 pb-8 @max-2xl/list:pt-3",
      )}
    >
      {found || refused || needed ? null : (
        <Mascot
          pose={picked.chip === "needsYou" ? "finished" : "hi"}
          waves={waves && !narrows(picked) ? "downloads" : undefined}
          className={cn("h-24", anyFile && "@max-2xl/list:h-16")}
        />
      )}
      {text === undefined ? null : <p>{text}</p>}
      {anyFile ? <AnyFile /> : null}
      {narrows(picked) ? (
        <Button variant="outline" size="sm" onClick={showAll}>
          {x.t("queue.showAll")}
        </Button>
      ) : null}
    </div>
  );
}
