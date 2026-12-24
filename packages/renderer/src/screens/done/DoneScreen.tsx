// Done: the downloads done with, the core's done section (finished or
// cancelled; a failed one stays in Downloads' Needs you), the last
// to end first unless another order is picked, grouped by the day they
// ended where the order runs by it, and read from the core a page at a
// time. Its filters, search and time span are the core's
// `where`, so every page read is already the set shown, and Clear removes
// that whole set, read or not. Each filter shows its count under the
// same search and span. "Browse by site" turns the list into the sites
// that hold downloads, and a site into the list of its own.
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDownUp, CalendarDays, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FindBox } from "@/components/find-box";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Mascot } from "@/components/mascot";
import { column, columnEnd, ScreenBar } from "@/components/page";
import { cn } from "@/lib/utils";
import { escapeIsFree } from "@/components/pane";
import { BulkBar, TaskGrid, useTaskList } from "@/components/task-list";
import { type Paged, type Task, usePaged, useCounts, useTally } from "@/store";
import { useText } from "@/i18n";
import { Hinted } from "@/components/hint";
import { useCommand } from "@/commands/dispatch";
import { useGo } from "@/view/nav";
import { finishedOf, inDone } from "@/view/done";
import { type DoneSort, doneSorts, inOrder, keepSort, readSort, runsByDay } from "@/view/doneSort";
import { type Span, spans, startOf } from "@/view/span";
import { keepRecent, matching, opened, readRecent, sitesOf } from "@/view/sites";
import { BrowsePath } from "./BrowsePath";
import { SitesList } from "./SitesList";

const views = ["all", "done", "cancelled"] as const;
type View = (typeof views)[number];
const endedOf = (t: Task) =>
  t.state._tag === "done" || t.state._tag === "cancelled" ? new Date(t.state.ended) : undefined;
/** A day on this computer's calendar, as a key. */
const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
/** Where Done browses: the list of sites, or one site's downloads; none for all of them. */
type Browse = { readonly at: "sites" } | { readonly at: "site"; readonly site: string };
/**
 * The sets of tasks a filter lists, as the core counts them: a list's own
 * task finished with its videos is no download, so Finished and All leave it out.
 */
const setsOf = (view: View, where: object) => [
  ...(view === "cancelled" ? [] : [{ _tag: "task", where: finishedOf(where) }]),
  ...(view === "done" ? [] : [{ _tag: "task", where: { ...where, state: ["cancelled"] } }]),
];
/** Whether a task is a download, as the day's count counts them. */
const isDownload = (t: Task) => !(t.state._tag === "done" && t.summary?.list);

export function DoneScreen({
  selected,
  onSelect,
}: {
  selected: string | undefined;
  /** Opens a task's details, or none. */
  onSelect: (id: string | undefined) => void;
}) {
  const x = useText();
  const toScreen = useGo();
  const [view, setView] = useState<View>("all");
  const [find, setFind] = useState("");
  // The search the core is asked, a moment after typing stops.
  const [text, setText] = useState("");
  useEffect(() => {
    const later = setTimeout(() => setText(find.trim()), 250);
    return () => clearTimeout(later);
  }, [find]);
  // A span's start is fixed when it's picked, so the set read stays one set,
  // until this computer's next midnight moves it on: Today is then the new day.
  const [span, setSpan] = useState<{ readonly span: Span; readonly after?: string }>({
    span: "any",
  });
  const pickSpan = (to: Span) => {
    const after = startOf(to, new Date());
    setSpan(after ? { span: to, after } : { span: to });
  };
  useEffect(() => {
    if (span.span === "any") return;
    const now = new Date();
    const midnight = new Date(now);
    midnight.setHours(24, 0, 0, 0);
    const later = setTimeout(() => pickSpan(span.span), midnight.getTime() - now.getTime());
    return () => clearTimeout(later);
  }, [span]);
  const [sort, setSort] = useState(readSort);
  const pickSort = (to: DoneSort) => {
    setSort(to);
    keepSort(to);
  };
  const byDay = runsByDay(sort);
  // Where Done browses by site; the places last opened are this window's own.
  const [browse, setBrowse] = useState<Browse>();
  const [recent, setRecent] = useState(readRecent);
  const atSites = browse?.at === "sites";
  const site = browse?.at === "site" ? browse.site : undefined;
  const go = (to: Browse | undefined) => {
    setFind("");
    setText("");
    setBrowse(to);
  };
  const openSite = (s: string) => {
    const now = opened(recent, s);
    setRecent(now);
    keepRecent(now);
    go({ at: "site", site: s });
  };
  // Escape steps up one level, once a menu, a dialog or a pane has had its own, whichever
  // came first: a pane open before Done was shown would otherwise lose it.
  useCommand("pane.close", () => go(site === undefined ? undefined : { at: "sites" }), {
    enabled: () => browse !== undefined && escapeIsFree() && !document.querySelector("[data-pane]"),
  });
  // The set every filter narrows: what the search, the span and the site name. The list of
  // sites is searched by name instead, so the downloads' search leaves it.
  const where = {
    ...inDone,
    ended: span.after ? { after: span.after } : {},
    ...(text && !atSites ? { text } : {}),
    ...(site === undefined ? {} : { site: [site] }),
  };
  const of = { _tag: "task", where: { ...where, ...(view === "all" ? {} : { state: [view] }) } };
  const read = usePaged<Task>(atSites ? undefined : of, sort);
  // Each filter's count is read under the same search and span, refreshed
  // when the set they name changes: this watch's read of it moves with it.
  const whole = { _tag: "task", where };
  const changes = usePaged<Task>(whole, "ended", 1);
  const counts = useCounts(whole, "state", changes);
  // A list's own row finished with its videos is no download of its own: Finished and All name
  // the downloads it started, the row still shown.
  const downloads = useCounts({ _tag: "task", where: finishedOf(where) }, "state", changes);
  const finished = downloads?.["done"] ?? (downloads === undefined ? undefined : 0);
  const countOf = (v: View) =>
    counts === undefined || finished === undefined
      ? undefined
      : v === "all"
        ? Object.entries(counts).reduce((a, [state, n]) => a + (state === "done" ? finished : n), 0)
        : v === "done"
          ? finished
          : (counts[v] ?? 0);
  // The sites with downloads under the filter and span, as the core counts them, for the list
  // of sites; else the sites of the rows shown, a list's own row among them, for whether a row
  // names its own. One site's own downloads never name it.
  const tally = useTally(
    atSites ? setsOf(view, where) : site === undefined ? [of] : [],
    "site",
    site === undefined ? changes : undefined,
  );
  const sites = tally === undefined ? undefined : sitesOf(tally, x.name.site);
  const found = sites === undefined ? [] : matching(sites, find, x.name.site);
  // The last set read stays in view while another filter's first page comes, but not another
  // site's or the list of sites'.
  const level = site ?? (atSites ? "\0" : "");
  const last = useRef<{ level: string; paged: Paged<Task> } | undefined>(undefined);
  if (read) last.current = { level, paged: read };
  const paged = read ?? (last.current?.level === level ? last.current.paged : undefined);
  const records = useMemo(() => paged?.records ?? [], [paged]);
  // A task whose copy isn't done or cancelled has left Done, though its set has not been told.
  const ordered = useMemo(
    () => (paged === undefined ? [] : inOrder(paged, sort).filter((t) => endedOf(t) !== undefined)),
    [paged, sort],
  );
  const days = useMemo(() => {
    const out = new Map<string, { at: Date; tasks: Task[] }>();
    for (const t of byDay ? ordered : []) {
      const at = endedOf(t);
      if (at === undefined) continue;
      const k = dayKey(at);
      const day = out.get(k);
      if (day) day.tasks.push(t);
      else out.set(k, { at, tasks: [t] });
    }
    return [...out].map(([key, d]) => ({ key, ...d }));
  }, [ordered, byDay]);
  const dayName = (at: Date) => {
    const now = new Date();
    if (dayKey(at) === dayKey(now)) return x.t("done.today");
    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    if (dayKey(at) === dayKey(yesterday)) return x.t("done.yesterday");
    return new Intl.DateTimeFormat(x.lang, {
      weekday: "short",
      day: "numeric",
      month: "short",
      ...(at.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
    }).format(at);
  };
  // The last day's downloads read so far aren't all of it while pages remain: the core counts
  // it. A day before it is whole, since the pages come in order of ending.
  const lastDay = days.at(-1);
  const dayStart =
    lastDay && new Date(lastDay.at.getFullYear(), lastDay.at.getMonth(), lastDay.at.getDate());
  const dayEnd =
    dayStart && new Date(dayStart.getFullYear(), dayStart.getMonth(), dayStart.getDate() + 1);
  const spanAfter = span.after !== undefined ? Date.parse(span.after) : undefined;
  const lastCount = useTally(
    dayStart && dayEnd && read?.more
      ? setsOf(view, {
          ...where,
          ended: {
            after: new Date(Math.max(dayStart.getTime(), spanAfter ?? 0)).toISOString(),
            before: dayEnd.toISOString(),
          },
        })
      : [],
    "state",
    read?.more ? changes : undefined,
  );
  const inLast = lastCount && Object.values(lastCount).reduce((n, c) => n + c.count, 0);
  // A row names its site only where the set shown holds more than one, as the core counts
  // them; while another set's count is on its way, the last answer stands, so the rows' lines
  // don't change at every filter.
  const severalSites = useRef(false);
  if (tally !== undefined) severalSites.current = Object.keys(tally).length > 1;
  const omitSite = site !== undefined || !severalSites.current;
  // No day headings in an order that doesn't run by day, nor where a site's few downloads sit
  // on nearly as many days: each row says its own day then.
  const dated =
    !byDay ||
    (site !== undefined && read !== undefined && !read.more && days.length > records.length / 2);
  const list = useTaskList({
    groups: dated
      ? [
          {
            key: "dated",
            label: x.t("done.label"),
            tasks: ordered,
            dated: true,
            bySize: sort === "largest",
            omitSite,
            count: null,
            ...(read?.more ? { more: read.more } : {}),
          },
        ]
      : days.map((d, i) => ({
          key: d.key,
          label: dayName(d.at),
          tasks: d.tasks,
          byDay: true,
          omitSite,
          // While the rows shown are the last set's, no count is the new set's.
          count:
            read === undefined
              ? null
              : i === days.length - 1 && read.more
                ? (inLast ?? null)
                : d.tasks.filter(isDownload).length,
          // The last day shown reads the next page once its end is in view.
          ...(i === days.length - 1 && read?.more ? { more: read.more } : {}),
        })),
    all: records,
    selected,
    onSelect,
  });
  // Remove over the whole set shown, as the core offers it.
  const clear = atSites ? undefined : read?.actions.find((a) => a.code === "remove");
  const filtered = view !== "all" || text !== "" || span.span !== "any" || site !== undefined;
  // What Clear's dialog says it removes: the filter, span and search shown.
  const clearing = filtered
    ? x.t("done.clearWhat", {
        what: x
          .lists({ type: "unit", style: "long" })
          .format([
            ...(view === "all" ? [] : [x.t(`done.scope.${view}`)]),
            ...(span.span === "any" ? [] : [x.t(`done.scope.${span.span}`)]),
            ...(text ? [x.t("done.scope.text", { text })] : []),
            ...(site === undefined ? [] : [x.t("done.scope.site", { site: x.name.site(site) })]),
          ]),
      })
    : x.t("done.clearAll");
  // What the downloads shown are narrowed by besides the tabs: the search and the span.
  const shown = x
    .lists({ type: "unit", style: "long" })
    .format([
      ...(text ? [x.t("done.scope.text", { text })] : []),
      ...(span.span === "any" ? [] : [x.t(`done.scope.${span.span}`)]),
    ]);
  const total = countOf(view);
  const footer =
    total === undefined || read === undefined
      ? undefined
      : x.t(read?.more ? "done.footer" : "done.footerAll", { count: total });
  // When a site's latest download ended: the day and time, or the date and time of an older one.
  const latestText = (iso: string) => {
    const at = new Date(iso);
    const now = new Date();
    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    return [now, yesterday].some((d) => dayKey(d) === dayKey(at))
      ? x.t("done.latestOn", { day: dayName(at), time: x.timeOfDay(iso) })
      : x.dateTime(iso);
  };
  const name = site === undefined ? "" : x.name.site(site);

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <ScreenBar title={x.t("nav.done")} className={columnEnd}>
        <div className="ms-auto flex flex-1 items-center justify-end gap-2">
          <FindBox
            value={find}
            onChange={setFind}
            placeholder={
              atSites
                ? x.t("done.findSites")
                : site === undefined
                  ? x.t("done.find")
                  : x.t("done.findIn", { site: name })
            }
            label={
              atSites
                ? x.t("done.findSitesLabel")
                : site === undefined
                  ? x.t("done.findLabel")
                  : x.t("done.findInLabel", { site: name })
            }
            className="max-w-96 min-w-56 flex-1"
            cover="@max-lg/bar:inset-y-0 @max-lg/bar:start-[calc(0.5rem+var(--clear-start,0px))] @max-lg/bar:end-[calc(0.5rem+var(--clear-end,0px))]"
          />
          <Select
            value={span.span}
            onValueChange={(v) => pickSpan((v ?? "any") as Span)}
            items={spans.map((v) => ({ value: v, label: x.t(`done.span.${v}`) }))}
          >
            {/* In little room, the icon alone, so the screen's title keeps its
                words: the value in its hint, a dot when it narrows the list. */}
            <Hinted
              hint={x.t(`done.span.${span.span}`)}
              render={
                <SelectTrigger
                  size="sm"
                  className="relative w-fit @max-lg/bar:size-8! @max-lg/bar:justify-center @max-lg/bar:px-0 @max-lg/bar:[&>svg:last-child]:hidden"
                  aria-label={x.t("done.spanLabel")}
                />
              }
            >
              <CalendarDays aria-hidden className="hidden @max-lg/bar:block" />
              <SelectValue className="@max-lg/bar:sr-only" />
              {span.span === "any" ? null : (
                <span
                  className="pointer-events-none absolute end-0.5 top-0.5 hidden size-1.5 rounded-full bg-primary @max-lg/bar:block"
                  aria-hidden
                />
              )}
            </Hinted>
            <SelectContent
              alignItemWithTrigger={false}
              align="end"
              aria-label={x.t("done.spanLabel")}
            >
              {spans.map((v) => (
                <SelectItem key={v} value={v}>
                  {x.t(`done.span.${v}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {/* In little room, the icon alone, its words in its hint. */}
          <Hinted
            hint={x.t("done.clearHint")}
            render={
              <Button
                variant="outline"
                size="sm"
                disabled={!clear}
                aria-label={x.t("done.clear")}
                onClick={() => clear && list.run(clear, undefined, { what: clearing })}
              />
            }
          >
            <Trash2 aria-hidden />
            <span className="hidden @2xl/bar:inline">{x.t("done.clear")}</span>
          </Hinted>
        </div>
      </ScreenBar>
      <div data-ground="stage" data-column="list" className="flex min-h-0 flex-1 flex-col">
        {/* A bulk selection's bar takes the filters' place on their line (DESIGN.md, Lists). */}
        {/* In a phone's room the filters tighten, then wrap within their group, and
          Browse by site goes under them. */}
        <div
          className={cn(
            "@container/bar flex min-h-9 flex-wrap items-center gap-2 pt-2 pb-3",
            column,
          )}
        >
          {list.bulk ? (
            <BulkBar
              list={list}
              filter={view === "all" ? undefined : x.t(`done.filter.${view}`)}
              copyLinks
            />
          ) : (
            <>
              <ToggleGroup
                value={[view]}
                onValueChange={(v) => v[0] && setView(v[0] as View)}
                size="sm"
                variant="outline"
                spacing={0}
                aria-label={x.t("queue.show")}
                className="min-w-0 @max-lg/bar:flex-wrap"
              >
                {views.map((v) => {
                  const n = countOf(v);
                  // The count and what it counts are part of the name, whose visible words stay first.
                  return (
                    <ToggleGroupItem key={v} value={v} className="@max-lg/bar:px-1.5!">
                      {x.t(`done.filter.${v}`)}
                      {n === undefined ? null : (
                        <>
                          <span className="text-xs text-muted-foreground tabular-nums">
                            {" "}
                            {x.number(n)}
                          </span>
                          <span className="sr-only"> {x.t("done.filterUnit", { count: n })}</span>
                        </>
                      )}
                    </ToggleGroupItem>
                  );
                })}
              </ToggleGroup>
              <BrowsePath
                browsing={browse !== undefined}
                site={site}
                onBrowse={() => go({ at: "sites" })}
                onSites={() => go({ at: "sites" })}
                onLeave={() => go(undefined)}
              />
              {atSites || shown === "" ? null : (
                <span className="min-w-0 truncate text-xs text-muted-foreground">{shown}</span>
              )}
              {atSites ? null : (
                <Select
                  value={sort}
                  onValueChange={(v) => pickSort(v ?? "ended")}
                  items={doneSorts.map((v) => ({ value: v, label: x.t(`done.sort.${v}`) }))}
                >
                  {/* In little room, the icon alone, the order in its hint, a dot when it isn't the usual one. */}
                  <Hinted
                    hint={x.t(`done.sort.${sort}`)}
                    render={
                      <SelectTrigger
                        size="sm"
                        className="relative ms-auto w-fit @max-lg/bar:size-8! @max-lg/bar:justify-center @max-lg/bar:px-0 @max-lg/bar:[&>svg:last-child]:hidden"
                        aria-label={x.t("done.sortLabel")}
                      />
                    }
                  >
                    <ArrowDownUp aria-hidden />
                    <SelectValue className="@max-lg/bar:sr-only" />
                    {sort === "ended" ? null : (
                      <span
                        className="pointer-events-none absolute end-0.5 top-0.5 hidden size-1.5 rounded-full bg-primary @max-lg/bar:block"
                        aria-hidden
                      />
                    )}
                  </Hinted>
                  <SelectContent
                    alignItemWithTrigger={false}
                    align="end"
                    aria-label={x.t("done.sortLabel")}
                  >
                    {doneSorts.map((v) => (
                      <SelectItem key={v} value={v}>
                        {x.t(`done.sort.${v}`)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </>
          )}
        </div>
        {atSites ? (
          sites === undefined ? null : (
            <SitesList
              rows={found}
              total={sites.length}
              find={find.trim()}
              recent={recent.filter((s) => sites.some((r) => r.site === s))}
              latestText={latestText}
              onOpen={openSite}
            />
          )
        ) : paged === undefined ? null : ordered.length === 0 ? (
          <div className="flex flex-col items-center gap-3 py-20 text-center text-sm text-muted-foreground">
            {filtered || paged.refused ? null : <Mascot pose="hi" className="h-24" />}
            <p>
              {paged.refused
                ? x.t("done.empty.refused")
                : filtered
                  ? x.t("done.empty.find")
                  : x.t("done.empty.none")}
            </p>
            {!filtered && !paged.refused ? (
              <Button variant="outline" size="sm" onClick={() => toScreen("queue")}>
                {x.t("done.goDownloads")}
              </Button>
            ) : null}
            {filtered && !paged.refused ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setFind("");
                  setText("");
                  setView("all");
                  setSpan({ span: "any" });
                  setBrowse(undefined);
                }}
              >
                {x.t("done.showAll")}
              </Button>
            ) : null}
          </div>
        ) : (
          <TaskGrid key={sort} list={list} label={x.t("done.label")} footer={footer} />
        )}
      </div>
      {list.dialog}
    </div>
  );
}
