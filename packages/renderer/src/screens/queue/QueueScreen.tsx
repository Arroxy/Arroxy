// Downloads: the paste bar on top, then every download: what needs the user
// and what is going on, by section, and below them what finished or was
// cancelled, by day (`useDownloads`).  Every button is an action the core
// sent, on a task or on a set of them; one marked `confirm` asks first.
import { useEffect, useState } from "react";
import { Pause } from "lucide-react";
import { CrashGuard } from "@/components/crash-guard";
import { Mascot } from "@/components/mascot";
import { NoticeLine } from "@/components/notice";
import { column, ScreenBar } from "@/components/page";
import { ColumnHeads, useColumns } from "@/components/downloads-table";
import { useWidth } from "@/components/split";
import { BulkBar, TaskGrid } from "@/components/task-list";
import { Button } from "@/components/ui/button";
import { WorkingButton } from "@/components/working-button";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { CameOverNotice } from "@/screens/upgrade/CameOver";
import type { Imported } from "@/screens/upgrade/oldData";
import { usePaste, useStore } from "@/store";
import { useActionText } from "@/view/action";
import { keepSort, readSort } from "@/view/doneSort";
import { finishedRows, narrows, type Picked, withSpan } from "@/view/downloads";
import { pasteIsOne } from "@/view/paste";
import { usePasteTasks } from "@/view/pasteTasks";
import { pick, usePicked } from "@/view/picked";
import { isPicked } from "@/view/selection";
import { questionOf } from "@/view/task";
import {
  keepHinted,
  keepView,
  readHinted,
  readView,
  type View,
  WIDE_ROOM,
} from "@/view/tableColumns";
import { bareWords, valueText } from "@/view/value";
import { DownloadsBar, PickedLine, showAll, TableHint } from "./DownloadsBar";
import { LinksOffer } from "./LinksOffer";
import { PasteBar } from "./PasteBar";
import { useDownloads } from "./useDownloads";

/**
 * The room the table needs, in rem at the usual text size, of the screen
 * beside any open pane: under it, cards show whatever is picked.  From
 * `WIDE_ROOM` the line that offers the table shows.
 */
const TABLE_ROOM = 45;

export function QueueScreen({
  selected,
  onSelect,
}: {
  selected: string | undefined;
  /** Opens a task's details, or none; `through`: the tasks they step through. */
  onSelect: (id: string | undefined, through?: ReadonlyArray<string>) => void;
}) {
  const s = useStore();
  const x = useText();
  const label = useActionText();
  const paste = usePaste();
  // A paste of one link holds its buttons on its row, which is not there while the link is read.
  const pasted = usePasteTasks(paste);
  const buttonsComing = pasteIsOne(paste) && pasted.reading;
  const picked = usePicked();
  // Find's words as typed; the core is asked a moment after typing stops.
  const [find, setFind] = useState(picked.text);
  useEffect(() => {
    if (find.trim() === picked.text) return;
    const later = setTimeout(() => pick({ ...picked, text: find.trim() }), 250);
    return () => clearTimeout(later);
  }, [find, picked]);
  // Everything shown again from elsewhere, as after an add, empties Find too.
  useEffect(() => {
    if (!narrows(picked)) setFind("");
  }, [picked]);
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
  const [hinted, setHinted] = useState(readHinted);
  const onHinted = () => {
    setHinted(true);
    keepHinted();
  };
  const onView = (to: View) => {
    setView(to);
    keepView(to);
    if (to === "table") onHinted();
  };
  const table = view === "table" && room >= TABLE_ROOM;
  const columns = useColumns(room);
  const shows = useDownloads({ picked, sort, table, selected, onSelect });
  const { list, told, clear } = shows;
  // The paused queue's way back, which the banner holds, and what the going
  // queue offers of every download, in the core's order, on the chips' line.
  const resume = s.queue.actions.find((a) => a.code === "resume_downloads");
  const ofAll = s.queue.actions.filter(
    (a) => a.code === "resume_all" || a.code === "pause_downloads",
  );
  // The downloads in Paused its Resume leaves there: all but those it reaches.
  const stay =
    resume?.reach === undefined
      ? 0
      : (s.queue.sections?.find((c) => c.key.section === "paused")?.count ?? 0) -
        resume.reach.count;
  const clearing = useClearing(picked);
  const total = shows.counts[picked.chip];
  const footer =
    total === undefined || finishedRows(picked) === undefined
      ? undefined
      : x.t(shows.more ? "done.footer" : "done.footerAll", { count: total });

  return (
    <div ref={ref} className="flex min-h-0 min-w-0 flex-1 flex-col">
      <ScreenBar title={x.t("nav.queue")} />
      {/* What doesn't fit, as under a pasted link beside a pane, scrolls here, so the top row stays. */}
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <CrashGuard part="paste-bar" row>
          <PasteBar
            shown={selected}
            onChoose={(ids, at) => {
              // The one asked for, else the first that asks, else the first,
              // which asks once looked up.
              const first = ids.find((id) => {
                const t = s.tasks.find((u) => u.ref.id === id);
                return t !== undefined && questionOf(t) !== undefined;
              });
              const open = at ?? first ?? ids[0];
              if (open !== undefined) list.openTask(open, ids);
            }}
          />
        </CrashGuard>
        <div data-ground="stage" data-column="notices">
          {resume ? (
            <div
              className={cn("flex items-center gap-2 border-b bg-muted/60 py-2 text-sm", column)}
            >
              <Pause className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <span>
                {x.t("queue.pausedBanner")}
                {stay > 0 ? ` ${x.t("queue.pausedBannerStay", { count: stay })}` : null}
              </span>
              <WorkingButton
                size="xs"
                variant="outline"
                className="ms-auto shrink-0"
                press={() => list.run(resume)}
              >
                {label(resume)}
              </WorkingButton>
            </div>
          ) : null}
          <LinksOffer />
          {told.map((n) => {
            const imported =
              n.code === "updated" || n.code === "old_data_came"
                ? (n.params as { readonly imported?: Imported } | undefined)?.imported
                : undefined;
            const row = cn("border-b bg-muted/60 py-2", column);
            if (imported !== undefined)
              return (
                <CameOverNotice
                  key={n.id}
                  n={n}
                  imported={imported}
                  run={list.run}
                  className={row}
                />
              );
            return <NoticeLine key={n.id} n={n} run={list.run} className={row} />;
          })}
        </div>
        {/* Never shorter than what it holds, a line of the list at least: past that the screen scrolls. */}
        <div
          data-ground="stage"
          data-column="list"
          data-table={table || undefined}
          // What a row has room for goes by the list's width, which open details take from.
          className={cn(
            "@container/list flex flex-1 flex-col",
            shows.any ? "min-h-24" : "min-h-fit",
          )}
        >
          <DownloadsBar
            picked={picked}
            onPick={(to) => {
              if (to.text !== picked.text) setFind(to.text);
              pick(to);
            }}
            find={find}
            onFind={setFind}
            counts={shows.counts}
            toCome={shows.toCome}
            sort={sort}
            onSort={onSort}
            sorts={finishedRows(picked) !== undefined}
            view={view}
            onView={room >= TABLE_ROOM ? onView : undefined}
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
            actions={ofAll}
            found={shows.found}
            run={list.run}
            onClear={clear && (() => list.run(clear, undefined, { what: clearing }))}
            queue={s.queue}
          />
          <PickedLine
            picked={picked}
            onPick={pick}
            hidden={shows.hidden}
            wide={table}
            unread={list.bulk && shows.more && list.rows.every((r) => isPicked(list.sel, r))}
            refused={shows.refused !== undefined && shows.any}
          />
          {view === "cards" && !hinted && room >= WIDE_ROOM && shows.any ? (
            <TableHint onTry={() => onView("table")} onClose={onHinted} />
          ) : null}
          {shows.any ? (
            <TaskGrid
              list={list}
              // Another pick starts at the top as another order does.
              order={`${sort} ${JSON.stringify(picked)}`}
              label={x.t("queue.label")}
              footer={footer}
              table={
                table
                  ? {
                      columns,
                      heads: <ColumnHeads columns={columns} sort={sort} onSort={onSort} />,
                    }
                  : undefined
              }
            />
          ) : shows.answered ? (
            <NoDownloads
              picked={picked}
              refused={shows.refused !== undefined}
              pasted={paste.length}
              quiet={buttonsComing}
              needed={told.some((n) => n.needsPerson)}
              waves
            />
          ) : null}
        </div>
      </div>
      {list.dialog}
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
 * links on the paste bar.  `quiet`: no words, while the one pasted link is
 * read and its buttons are still to come.  `needed`: a line of Arroxy's own above
 * needs the person, such as a broken tool, so nothing here cheers or says that
 * nothing does.  `waves`: the mascot greets with a wave where the whole list is
 * empty; not in first start's demonstration of it.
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
  pasted: number;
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
            : x.t(pasted ? "queue.empty.pasted" : "queue.empty.all");
  return (
    <div className="flex flex-col items-center gap-3 py-20 text-center text-sm text-muted-foreground">
      {found || refused || needed ? null : (
        <Mascot
          pose={picked.chip === "needsYou" ? "finished" : "hi"}
          waves={waves && !narrows(picked) ? "downloads" : undefined}
          className="h-24"
        />
      )}
      {text === undefined ? null : <p>{text}</p>}
      {narrows(picked) ? (
        <Button variant="outline" size="sm" onClick={showAll}>
          {x.t("queue.showAll")}
        </Button>
      ) : null}
    </div>
  );
}
