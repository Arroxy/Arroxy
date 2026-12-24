// The queue: the paste bar on top, then what is going on and what needs
// the user, by section, newest first, the tasks a list added kept together under the list's row. Every
// button is an action the core sent, on a task or on a set of them; one
// marked `confirm` asks first.
import { CrashGuard } from "@/components/crash-guard";
import { CameOverNotice } from "@/screens/upgrade/CameOver";
import type { Imported } from "@/screens/upgrade/oldData";
import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from "react";
import { CircleCheck, Pause, Play } from "lucide-react";
import { Hinted } from "@/components/hint";
import { Button } from "@/components/ui/button";
import { FindBox } from "@/components/find-box";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Mascot } from "@/components/mascot";
import { column, ScreenBar } from "@/components/page";
import { cn } from "@/lib/utils";
import { refKey } from "@arroxy/client/live";
import {
  type Action,
  type Task,
  useNamedTasks,
  usePaged,
  usePaste,
  useRefSets,
  useStore,
} from "@/store";
import { useGo } from "@/view/nav";
import { pasteIsOne } from "@/view/paste";
import { usePasteTasks } from "@/view/pasteTasks";
import { useText } from "@/i18n";
import { useActionText } from "@/view/action";
import {
  BulkBar,
  TaskGrid,
  type Trouble,
  unreached,
  useTaskList,
  type WholeList,
} from "@/components/task-list";
import { questionOf, sections, troubleFixes, troubleStatus } from "@/view/task";
import { useStatusText } from "@/components/task-bits";
import { NoticeLine } from "@/components/notice";
import { isAsk, useAskPlace } from "@/view/asks";
import { isUpdateNotice } from "@/view/update";
import { PasteBar } from "./PasteBar";

// Whether a task is in the trouble a count of the queue's `troubles` keys:
// its own section and trouble, as the core puts it in that count.
const inTrouble = (t: Task, key: { readonly [k: string]: unknown }) =>
  t.section === key["section"] &&
  t.trouble !== undefined &&
  refKey(t.trouble) === refKey(key["trouble"]);

/**
 * The lists `tasks` hold, each with what its one row stands for: its
 * downloads and its own task that haven't ended and don't need the user,
 * those of a list in it too, the outermost being the link that was added.
 * `known`: where a list's own record is, which says the row's section.
 * `reading`: whether a list's record is still on its way: its row stands
 * already, in the first section that holds one of its downloads until the
 * record says the core's, so a pick, the focus and an open list stay on it.
 */
const wholeListsOf = (
  tasks: ReadonlyArray<Task>,
  known: ReadonlyArray<Task>,
  reading: (list: string) => boolean,
): ReadonlyArray<WholeList> => {
  const by = new Map<string, Array<Task>>();
  const heads = new Map<string, Task>(known.map((t) => [t.ref.id, t]));
  for (const t of tasks) {
    const id = t.origin[0]?.task ?? (t.downloads === undefined ? undefined : t.ref.id);
    if (id === undefined || t.section === "needsYou") continue;
    if (heads.has(id) ? heads.get(id)!.downloads?.section === undefined : !reading(id)) continue;
    by.set(id, [...(by.get(id) ?? []), t]);
  }
  return [...by].map(([id, of]) => ({
    id,
    section:
      heads.get(id)?.downloads?.section ??
      sections.find((g) => of.some((t) => t.section === g)) ??
      of[0]!.section!,
    tasks: of,
  }));
};
/** The tasks of `shown` whose row stands in a section: a list's all in its row's. */
const placedIn = (shown: ReadonlyArray<Task>, wholes: ReadonlyArray<WholeList>) => {
  const at = new Map(wholes.flatMap((l) => l.tasks.map((t) => [t.ref.id, l.section] as const)));
  return (g: string) => shown.filter((t) => (at.get(t.ref.id) ?? t.section) === g);
};
/** How many rows and folded downloads a section holds, a list counted once. */
const countOf = (here: ReadonlyArray<Task>, wholes: ReadonlyArray<WholeList>) => {
  const inList = new Map(wholes.flatMap((l) => l.tasks.map((t) => [t.ref.id, l.id] as const)));
  return new Set(here.map((t) => inList.get(t.ref.id) ?? t.ref.id)).size;
};

// The lists the core had no record of when last asked, such as one whose task
// was removed. Downloads reads every list's record again as another list comes
// or goes and each time it is shown: kept for the window's life, so these
// aren't waited for again.
const gone = new Set<string>();

export type Filter = "all" | "needsYou" | "inProgress";
// A section a newer core added shows under none of them.
const inFilter: Record<Filter, ReadonlyArray<string>> = {
  all: sections,
  needsYou: ["needsYou"],
  inProgress: ["downloading", "inLine", "paused"],
};

export function QueueScreen({
  selected,
  onSelect,
  finished,
}: {
  selected: string | undefined;
  /** How many downloads finished since Done was last shown. */
  finished: number;
  /** Opens a task's details, or none; `through`: the tasks they step through. */
  onSelect: (id: string | undefined, through?: ReadonlyArray<string>) => void;
}) {
  const s = useStore();
  const x = useText();
  const label = useActionText();
  const statusText = useStatusText();
  const retryWhy = useId();
  const paste = usePaste();
  // A paste of one link holds its buttons on its row, which is not there while the link is read.
  const pasted = usePasteTasks(paste);
  const buttonsComing = pasteIsOne(paste) && pasted.reading;
  const go = useGo();
  const [filter, setFilter] = useState<Filter>("all");
  const [find, setFind] = useState("");
  // Find from anywhere in the window, as Done's and Settings' are.
  const tasks = useMemo(() => s.tasks.filter((t) => t.section !== "done"), [s.tasks]);
  // A list's row heads with its list's task, which may have ended and left
  // the queue before its entries: read by id, so the row can head with it.
  const heads = [...new Set(tasks.flatMap((t) => t.origin[0]?.task ?? []))];
  const { tasks: named, complete } = useNamedTasks({ ids: heads });
  const known = useMemo(() => {
    const here = new Set(tasks.map((t) => t.ref.id));
    return [...tasks, ...named.filter((t) => !here.has(t.ref.id))];
  }, [named, tasks]);
  useEffect(() => {
    if (!complete) return;
    const read = new Set(known.map((t) => t.ref.id));
    for (const id of heads) if (!read.has(id)) gone.add(id);
  });
  // The paused queue's way back, which the banner holds, and what the going
  // queue offers of every download, in the core's order, on the filters' line.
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
  // The core gives a section to each task Downloads shows a row for: none to a
  // pasted link's task, which shows with its paste until a Download covers it
  // nor to a list's task done with entries kept, which head its row.
  const visible = tasks.filter((t) => t.section !== undefined);
  // Find asks the core, as Done's search does (its `where.text`: title, who
  // made it, the list that added it, key or link), so every client finds
  // the same downloads, in the filter's sections: the set its actions act
  // on is the rows shown.  Until it answers, the last answer still picks
  // the rows, but offers no action: one would act on the last set.
  const found = usePaged<Task>(
    find ? { _tag: "task", where: { section: [...inFilter[filter]], text: find } } : undefined,
    "added",
    1000,
  );
  const lastFound = useRef<ReadonlySet<string>>(new Set());
  if (found !== undefined) lastFound.current = new Set(found.records.map((t) => t.ref.id));
  const answered = !find || found !== undefined;
  const match = (t: Task) => !find || lastFound.current.has(t.ref.id);
  const shown = visible.filter((t) => inFilter[filter].includes(t.section ?? "") && match(t));
  // The core's own notices, such as a tool that can't be set up: those that
  // need a person show with Needs you, all of them with everything. The asks
  // for feedback and a star show here only where the sidebar's card doesn't
  // (collapsed), and never while the feedback form is open. The update's
  // are the bar's over every screen.
  const asks = useAskPlace();
  const told = s.queue.notices.filter(
    (n) =>
      !isUpdateNotice(n) &&
      (isAsk(n)
        ? asks === "line"
        : filter === "all"
          ? true
          : filter === "needsYou" && n.needsPerson === true),
  );
  // Each section's tasks as shown, in order.
  const wholes = wholeListsOf(visible, known, (id) => !complete && !gone.has(id));
  const placed = placedIn(shown, wholes);
  const bySection = sections.flatMap((g) => {
    const list = placed(g).sort((a, b) =>
      g === "needsYou" ? Number(b.state._tag === "failed") - Number(a.state._tag === "failed") : 0,
    );
    return list.length ? [{ g, list }] : [];
  });
  // The troubles the core counts 2 or more of in the sections the filter
  // shows, each folding the tasks whose own record carries its key into one
  // row.  Each one's set is followed while it shows, only for the row's
  // actions, which come once it answers: folding never waits on it.
  const folding = (s.queue.troubles ?? []).filter(
    (c) => c.count >= 2 && inFilter[filter].includes(String(c.key["section"])),
  );
  // A list's row stands for its own downloads, so where a trouble holds some
  // of them its row's set is the rest, never more than it says.
  const inWhole = new Set(wholes.flatMap((l) => l.tasks.map((t) => t.ref.id)));
  const setOf = (c: (typeof folding)[number]) => {
    const of = visible.filter((t) => t.section === c.key["section"] && inTrouble(t, c.key));
    return of.some((t) => inWhole.has(t.ref.id))
      ? {
          _tag: "task" as const,
          where: { ids: of.flatMap((t) => (inWhole.has(t.ref.id) ? [] : [t.ref.id])) },
        }
      : c.of;
  };
  const followed = useRefSets(folding.map(setOf));
  const troublesOf = (g: string, here: ReadonlyArray<Task>): ReadonlyArray<Trouble> =>
    folding.flatMap((c, i) =>
      c.key["section"] !== g
        ? []
        : [
            {
              key: `trouble:${refKey(c.key)}`,
              count: c.count,
              until: c.until,
              tasks: here.filter((t) => inTrouble(t, c.key)),
              actions: followed[i]?.actions ?? [],
            },
          ],
    );
  // Retry all failed, while the queue offers it, beside the Needs you heading.
  const retry = s.queue.actions.find((a) => a.code === "retry");
  const retries = retry?.reach?.count ?? 0;
  // The failed downloads Needs you shows, as the core counts them by trouble:
  // where Retry reaches fewer, such as while some were removed at their
  // site, it says of how many.
  const failed = (s.queue.troubles ?? [])
    .filter(
      (c) =>
        c.key["section"] === "needsYou" &&
        (c.key["trouble"] as { readonly of?: unknown } | undefined)?.of === "failure",
    )
    .reduce((n, c) => n + c.count, 0);
  // Why Retry leaves some out, as the core offers it: each failed trouble
  // whose set offers no Retry, in its row's words with the fix its row
  // leads with and how many it holds; those of a trouble not read yet, as
  // one of a kind, by how many.
  const left = folding.flatMap((c, i) => {
    const actions = followed[i]?.actions;
    const one = visible.find((t) => inTrouble(t, c.key));
    if (
      c.key["section"] !== "needsYou" ||
      (c.key["trouble"] as { readonly of?: unknown } | undefined)?.of !== "failure" ||
      one === undefined ||
      actions === undefined ||
      actions.some((a) => a.code === "retry")
    )
      return [];
    const why = statusText(troubleStatus(one, c.until, c.count));
    const fix = troubleFixes(one, actions)[0];
    return [
      {
        count: c.count,
        text: fix
          ? x.t("queue.retryLeavesFix", { why, count: c.count, fix: label(unreached(fix)) })
          : x.t("queue.retryLeavesWhy", { why, count: c.count }),
      },
    ];
  });
  const rest = failed - retries - left.reduce((n, l) => n + l.count, 0);
  const leaves =
    retries < failed
      ? [
          x.t("queue.retryLeaves", { count: failed - retries }),
          ...left.map((l) => l.text),
          ...(rest > 0 ? [x.t("queue.retryLeavesRest", { count: rest })] : []),
        ].join(" ")
      : undefined;
  const list = useTaskList({
    groups: bySection.map(({ g, list: here }) => ({
      key: g,
      label: x.t(`queue.group.${g}`),
      tasks: here,
      warn: g === "needsYou",
      // A list is one of them, however many downloads it holds.
      count: countOf(here, wholes),
      lists: wholes,
      // A Find wants rows, so troubles unfold to the rows it matches.
      troubles: find ? undefined : troublesOf(g, here),
      extra:
        g === "needsYou" && retry ? (
          leaves ? (
            // The failed downloads it leaves out, and why, on hover and on
            // keyboard focus, and as its description.
            <Hinted
              hint={leaves}
              render={
                <Button
                  size="xs"
                  variant="outline"
                  className="ms-auto h-auto min-h-6 max-w-full whitespace-normal"
                  aria-describedby={retryWhy}
                  onClick={() => list.run(retry)}
                />
              }
            >
              {x.t("queue.retrySomeFailed", { count: retries, total: failed })}
              <span id={retryWhy} hidden>
                {leaves}
              </span>
            </Hinted>
          ) : (
            <Button
              size="xs"
              variant="outline"
              className="ms-auto h-auto min-h-6 max-w-full whitespace-normal"
              onClick={() => list.run(retry)}
            >
              {x.t("queue.retryFailed", { count: retries })}
            </Button>
          )
        ) : undefined,
    })),
    // Every row, shown or not: a filter or find hiding a row picked whole
    // keeps its pick, which only a row that's gone drops.
    every: sections.map((g) => {
      const here = placedIn(visible, wholes)(g);
      return { key: g, tasks: here, troubles: troublesOf(g, here), lists: wholes };
    }),
    all: known,
    selected,
    onSelect,
  });

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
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
              <Button
                size="xs"
                variant="outline"
                className="ms-auto shrink-0"
                onClick={() => list.run(resume)}
              >
                {label(resume)}
              </Button>
            </div>
          ) : null}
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
          className={cn("flex flex-1 flex-col", shown.length === 0 ? "min-h-fit" : "min-h-24")}
        >
          <FilterLine
            filter={filter}
            onFilter={setFilter}
            find={find}
            onFind={setFind}
            bulk={
              list.bulk ? (
                <BulkBar
                  list={list}
                  filter={filter === "all" ? undefined : x.t(`queue.filter.${filter}`)}
                />
              ) : undefined
            }
            actions={ofAll}
            found={find ? (found?.actions ?? []) : undefined}
            run={list.run}
          />
          {/* Notices aren't downloads, but one that needs the user is what Needs you shows. */}
          {shown.length === 0 &&
          answered &&
          (find || filter !== "needsYou" || told.length === 0) ? (
            <QueueEmpty
              find={find}
              filter={filter}
              pasted={paste.length}
              finished={finished}
              quiet={buttonsComing}
              onToDone={() => {
                go("done");
                // The button goes with the screen: focus stays where the
                // sidebar's own pick of Done leaves it, on Done.
                requestAnimationFrame(() =>
                  document
                    .querySelector<HTMLElement>("[data-sidebar=menu-button][data-active]")
                    ?.focus(),
                );
              }}
            />
          ) : shown.length === 0 ? null : (
            <TaskGrid list={list} label={x.t("queue.label")} />
          )}
        </div>
      </div>
      {list.dialog}
    </div>
  );
}

/**
 * The filters' line under the paste bar: the filters, then Find and
 * `actions`, what the queue offers of every download, in the core's order;
 * while Find has words, `found` in their place, what the core offers of the
 * downloads Find matches in the filter shown, each saying how many it
 * reaches, as "Resume 40", but those that delete, which stay on the rows
 * and a selection's bar; or
 * `bulk`, a bulk selection's bar, which takes the line whole (DESIGN.md,
 * Lists).
 */
export function FilterLine({
  filter,
  onFilter,
  find,
  onFind,
  bulk,
  actions,
  found,
  run,
}: {
  filter: Filter;
  onFilter: (f: Filter) => void;
  find: string;
  onFind: (text: string) => void;
  bulk?: ReactNode;
  actions: ReadonlyArray<Action>;
  found?: ReadonlyArray<Action> | undefined;
  run: (a: Action) => void;
}) {
  const x = useText();
  const label = useActionText();
  return (
    <div
      className={cn(
        "@container/bar relative flex min-h-9 flex-wrap items-center gap-2 pt-2 pb-3 @max-lg/bar:has-data-open:[&>:not(:has([data-slot=find-box]))]:hidden",
        column,
      )}
    >
      {bulk ?? (
        <ToggleGroup
          value={[filter]}
          onValueChange={(v) => v[0] && onFilter(v[0] as Filter)}
          size="sm"
          variant="outline"
          spacing={0}
          aria-label={x.t("queue.show")}
          // In a phone's room the filters tighten, then wrap within their group.
          className="min-w-0 @max-lg/bar:flex-wrap"
        >
          {(["all", "needsYou", "inProgress"] as const).map((f) => (
            <ToggleGroupItem key={f} value={f} className="@max-lg/bar:px-1.5!">
              {x.t(`queue.filter.${f}`)}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      )}
      {/* Find, Resume all and Pause downloads sit with the queue they act
          on, at the end of its filters' line: as it shortens, first each of
          the two is its icon, its name as the hint, then Find is a search
          circle (FindBox), and where even that doesn't fit, as on a phone,
          the three go under the filters, every filter still in reach; the
          circle open, the rest of the line steps aside until it closes.
          While Find has words, what it found offers takes the two's place,
          so one site's or one show's downloads are one action away.  A
          paused queue's Resume downloads is the banner's alone.  A bulk
          selection's bar takes the line whole. */}
      {bulk === undefined ? (
        <div className="ms-auto flex items-center justify-end gap-2 @max-lg/bar:has-data-open:[&>:not([data-slot=find-box])]:hidden">
          <FindBox
            value={find}
            onChange={onFind}
            placeholder={x.t("queue.find")}
            label={x.t("queue.findLabel")}
            className="w-48 min-w-32 shrink"
            cover="@max-lg/bar:inset-x-4 @max-lg/bar:inset-y-0"
          />
          {found?.flatMap((a) =>
            a.deletes || (a.reach?.count ?? 0) === 0
              ? []
              : [
                  <Button
                    key={a.code}
                    variant="outline"
                    size="sm"
                    className="h-8 shrink-0"
                    onClick={() => run(a)}
                  >
                    {label(a)}
                  </Button>,
                ],
          )}
          {(found ? [] : actions).map((a) => {
            // Resume all says how many downloads it lets go, as the core counts them.
            const name =
              a.code === "resume_all" && a.reach
                ? x.t("queue.resumeReaches", { label: label(a), count: a.reach.count })
                : label(a);
            return (
              <Hinted
                key={a.code}
                hint={name}
                render={
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-8 shrink-0 @max-3xl/bar:size-8 @max-3xl/bar:px-0"
                    aria-label={name}
                    onClick={() => run(a)}
                  />
                }
              >
                {a.code === "resume_all" ? <Play aria-hidden /> : <Pause aria-hidden />}
                <span className="@max-3xl/bar:sr-only">{label(a)}</span>
              </Hinted>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

/**
 * What Downloads shows with no row to show, with the filter and Find as
 * they are and `pasted` links on the paste bar: why, and in a queue emptied
 * by `finished` downloads, the way to Done.  `quiet`: no words, while the
 * one pasted link is read and its buttons are still to come.
 */
export function QueueEmpty({
  find,
  filter,
  pasted,
  finished,
  quiet,
  onToDone,
}: {
  find: string;
  filter: Filter;
  pasted: number;
  finished: number;
  quiet: boolean;
  onToDone: () => void;
}) {
  const x = useText();
  // Downloads emptied by downloads that finished and left: say where they went.
  const toDone = filter === "all" && !find && pasted === 0 && finished > 0;
  return (
    <div className="flex flex-col items-center gap-3 py-20 text-center text-sm text-muted-foreground">
      {!find ? (
        <Mascot pose={filter === "needsYou" || toDone ? "finished" : "hi"} className="h-24" />
      ) : null}
      {quiet && !find && filter !== "needsYou" ? null : (
        <p>
          {find
            ? x.t("queue.empty.find")
            : filter === "needsYou"
              ? x.t("queue.empty.needsYou")
              : pasted
                ? x.t("queue.empty.pasted")
                : toDone
                  ? x.t("queue.empty.finished", { count: finished })
                  : x.t("queue.empty.all")}
        </p>
      )}
      {toDone ? (
        <Button variant="outline" size="sm" className="text-foreground" onClick={onToDone}>
          <CircleCheck aria-hidden />
          {x.t("queue.toDone")}
        </Button>
      ) : null}
    </div>
  );
}
