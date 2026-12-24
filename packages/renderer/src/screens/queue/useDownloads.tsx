// The downloads Downloads shows for what is picked: the live tasks the window
// holds, by section, and below them the finished part, read from the core a
// page at a time and grouped by the day each ended.  The cards and the table
// both draw what this gives, and every count, the line on what is hidden and
// Clear come from the same picks, so none of them disagree.
import { useEffect, useId, useMemo, useRef } from "react";
import { Hinted } from "@/components/hint";
import { Button } from "@/components/ui/button";
import { useStatusText } from "@/components/task-bits";
import { unreached, useTaskList } from "@/components/task-list";
import { useText } from "@/i18n";
import { refKey } from "@arroxy/client/live";
import {
  type Paged,
  type Task,
  useNamedTasks,
  usePaged,
  useRefSets,
  useStore,
  useWhole,
} from "@/store";
import { useActionText } from "@/view/action";
import { isAsk, useAskPlace } from "@/view/asks";
import { compareTasks, type DoneSort, inOrder, pageOrder, runsByDay } from "@/view/doneSort";
import {
  countOf,
  dayKey,
  daysOf,
  isOver,
  placedIn,
  standsForList,
  type Trouble,
  wholeListsOf,
} from "@/view/downloadRows";
import {
  type Chip,
  countedIn,
  finishedOfGoing,
  finishedRows,
  liveMatches,
  liveOf,
  liveSections,
  narrows,
  type Picked,
  within,
} from "@/view/downloads";
import { sections, troubleFixes, troubleStatus } from "@/view/task";
import { isUpdateNotice } from "@/view/update";

// Whether a task is in the trouble a count of the queue's `troubles` keys:
// its own section and trouble, as the core puts it in that count.
const inTrouble = (t: Task, key: { readonly [k: string]: unknown }) =>
  t.section === key["section"] &&
  t.trouble !== undefined &&
  refKey(t.trouble) === refKey(key["trouble"]);

// The lists the core had no record of when last asked, such as one whose task
// was removed. Downloads reads every list's record again as another list comes
// or goes and each time it is shown: kept for the window's life, so these
// aren't waited for again.
const gone = new Set<string>();

const noTasks: ReadonlyArray<Task> = [];

/**
 * How many finished rows a chip counts. The picked chip's are counted by the
 * set its rows are read from (`read`), so that set is asked for once. While
 * another pick is read, the last count stays, so the bar it stands in keeps
 * its place; one the core refuses has none.
 */
const useEndedCount = (
  chip: Parameters<typeof countedIn>[0],
  picked: Picked,
  read: Paged<Task> | undefined,
): number | undefined => {
  const own = picked.chip === chip;
  const counted = usePaged<Task>(own ? undefined : countedIn(chip, picked), "ended", 1);
  const set = own ? read : counted;
  const last = useRef<number | undefined>(undefined);
  if (set !== undefined) last.current = set.refused ? undefined : (set.total ?? last.current);
  return last.current;
};

export function useDownloads({
  picked,
  sort,
  table,
  selected,
  onSelect,
}: {
  picked: Picked;
  sort: DoneSort;
  /** Whether they show as a table, whose headings sort what is still to come too, each section by itself. */
  table: boolean;
  selected: string | undefined;
  onSelect: (id: string | undefined, through?: ReadonlyArray<string>) => void;
}) {
  const s = useStore();
  const x = useText();
  const label = useActionText();
  const statusText = useStatusText();
  const retryWhy = useId();
  // ---- The finished part's rows, as far as they are read.
  const read = usePaged<Task>(finishedRows(picked), pageOrder[sort]);
  // The last set read stays while another pick's first page comes, but not
  // under a chip that shows none of it.
  const last = useRef<Paged<Task> | undefined>(undefined);
  if (read) last.current = read;
  const paged = finishedRows(picked) === undefined ? undefined : (read ?? last.current);
  const finished = useMemo(
    () => (paged === undefined ? noTasks : inOrder(paged, sort).filter(isOver)),
    [paged, sort],
  );
  // ---- What is still to come, which the window's own watch holds whole.
  const tasks = useMemo(() => s.tasks.filter((t) => t.section !== "done"), [s.tasks]);
  // A list's row heads with its list's task, which may have ended before its
  // entries: read by id, so the row can head with it.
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
  // The core gives a section to each task Downloads shows a row for: none to a
  // pasted link's task, which shows with its paste until a Download covers it,
  // nor to a list's task its entries stand for, which heads its row.
  // A list whose row is in the finished part already stands there alone, though its last
  // download's own end comes a moment later.
  const over = new Set(finished.flatMap((t) => (standsForList(t) ? [t.ref.id] : [])));
  const visible = tasks.filter(
    (t) =>
      t.section !== undefined &&
      (t.section === "needsYou" || !over.has(t.origin[0]?.task ?? t.ref.id)),
  );
  // Sites and Find ask the core (`find`'s `site` and `text`), so every client
  // finds the same downloads.  Until it has answered whole, the last answer
  // still picks the rows.
  const matches = useWhole<Task>(liveMatches(picked), "added");
  // The first pick has no last answer: the rows stay until its own.
  const lastMatches = useRef<ReadonlySet<string> | undefined>(undefined);
  const asked = liveMatches(picked) !== undefined;
  if (!asked) lastMatches.current = undefined;
  else if (matches !== undefined && matches.more === undefined)
    lastMatches.current = new Set(matches.records.map((t) => t.ref.id));
  const matching = lastMatches.current;
  // What the core offers of the live downloads left under the chip, which under All are the matches.
  const ofLive = usePaged<Task>(
    asked && picked.chip !== "all" ? liveOf(picked) : undefined,
    "added",
    1,
  );
  const found = asked ? ((picked.chip === "all" ? matches : ofLive)?.actions ?? []) : undefined;
  const matched = matching ? visible.filter((t) => matching.has(t.ref.id)) : visible;
  const wholes = wholeListsOf(visible, known, (id) => !complete && !gone.has(id));
  // A list still going whose finished downloads alone match what is picked: found by them, it
  // shows where it stands, as they have no row until all of it is done.
  const ofGoing = useWhole<Task>(
    finishedOfGoing(
      picked,
      wholes.map((l) => l.id),
    ),
    "added",
  )?.records;
  const isMatched = new Set(matched.map((t) => t.ref.id));
  const ofFound = new Set<string | undefined>(ofGoing?.map((t) => t.origin[0]?.task));
  const going = [
    ...matched,
    ...wholes.flatMap((l) =>
      ofFound.has(l.id) && !l.tasks.some((t) => isMatched.has(t.ref.id)) ? l.tasks : [],
    ),
  ];
  const live = liveSections[picked.chip];
  const placedAll = placedIn(going, wholes);
  const shown = live.flatMap(placedAll);
  const placed = placedIn(shown, wholes);
  const bySection = sections.flatMap((g) => {
    const list = placed(g).sort((a, b) =>
      g === "needsYou" ? Number(b.state._tag === "failed") - Number(a.state._tag === "failed") : 0,
    );
    return list.length ? [{ g, list }] : [];
  });

  // ---- The finished part, by day.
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
  const more = read?.more ? { more: read.more } : {};
  // A row names its site only while those shown come from more than one.
  const omitSite =
    picked.sites.length === 1 ||
    new Set(finished.flatMap((t) => (t.item ? [t.item.site] : []))).size <= 1;
  const days = runsByDay(sort) ? daysOf(finished) : [];
  const finishedGroups = !runsByDay(sort)
    ? finished.length === 0
      ? []
      : [
          {
            key: "finished",
            label: x.t("queue.finishedPart"),
            tasks: finished,
            finished: true,
            dated: true,
            bySize: sort === "largest" || sort === "smallest",
            omitSite,
            count: null,
            ...more,
          },
        ]
    : days.map((d, i) => ({
        key: `day:${d.key}`,
        label: dayName(d.at),
        tasks: d.tasks,
        finished: true,
        byDay: true,
        omitSite,
        // The last day read so far isn't whole while pages remain, nor is any
        // count the new set's while the rows are the last one's.
        count: read === undefined || (i === days.length - 1 && read.more) ? null : d.tasks.length,
        ...(i === days.length - 1 ? more : {}),
      }));

  // ---- The core's own notices, such as a tool that can't be set up: those
  // that need a person show with Needs you, all of them with everything. The
  // asks for feedback and a star show here only where the sidebar's card
  // doesn't (collapsed), and never while the feedback form is open. The
  // update's are the bar's over every screen.
  const asks = useAskPlace();
  const notices = s.queue.notices.filter(
    (n) => !isUpdateNotice(n) && (!isAsk(n) || asks === "line"),
  );
  const told = notices.filter(
    (n) => isAsk(n) || picked.chip === "all" || (picked.chip === "needsYou" && n.needsPerson),
  );

  // The troubles the core counts 2 or more of in the sections the filter
  // shows, each folding the tasks whose own record carries its key into one
  // row.  Each one's set is followed while it shows, only for the row's
  // actions, which come once it answers: folding never waits on it.
  const folding = (s.queue.troubles ?? []).filter(
    (c) => c.count >= 2 && liveSections[picked.chip].includes(String(c.key["section"])),
  );
  // Its row's set is never more than the row says: a list's row stands for its
  // own downloads, so where a trouble holds some of them it is the rest, and
  // where a site or a kind is picked, those it leaves.
  const inWhole = new Set(wholes.flatMap((l) => l.tasks.map((t) => t.ref.id)));
  const setOf = (c: (typeof folding)[number]) => {
    const of = matched.filter((t) => t.section === c.key["section"] && inTrouble(t, c.key));
    return asked || of.some((t) => inWhole.has(t.ref.id))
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
  const every = sections.map((g) => {
    const here = placedIn(visible, wholes)(g);
    return { key: g, tasks: here, troubles: troublesOf(g, here), lists: wholes };
  });
  const list = useTaskList({
    groups: [
      ...bySection.map(({ g, list: here }) => ({
        key: g,
        label: x.t(`queue.group.${g}`),
        tasks: here,
        warn: g === "needsYou",
        // A list is one of them, however many downloads it holds.
        count: countOf(here, wholes),
        lists: wholes,
        order: table && !runsByDay(sort) ? compareTasks(sort) : undefined,
        // A Find wants rows, so troubles unfold to the rows it matches.
        troubles: picked.text ? undefined : troublesOf(g, here),
        extra:
          // It reaches every failed download, so not while a pick hides some, whose
          // Retry of those it leaves is the bar's.
          g === "needsYou" && retry && !asked ? (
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
      ...finishedGroups,
    ],
    // Every row, shown or not: a pick hiding a row picked whole keeps it
    // picked, which only a row that's gone drops.
    every: [...every, ...finishedGroups],
    all: useMemo(() => {
      const here = new Set(known.map((t) => t.ref.id));
      return [...known, ...finished.filter((t) => !here.has(t.ref.id))];
    }, [known, finished]),
    within: useMemo(() => within(picked), [picked]),
    selected,
    onSelect,
  });

  // ---- The counts, Clear and what is hidden.
  // Each counts the rows its chip shows, a list as one, as the headings do.
  const ended = useEndedCount("all", picked, read);
  const done = useEndedCount("finished", picked, read);
  const cancelled = useEndedCount("cancelled", picked, read);
  const rowsIn = (chip: Chip) =>
    liveSections[chip].reduce((n, g) => n + countOf(placedAll(g), wholes), 0);
  const counts = {
    all: ended === undefined ? undefined : rowsIn("all") + ended,
    needsYou: rowsIn("needsYou"),
    inProgress: rowsIn("inProgress"),
    finished: done,
    cancelled,
  };
  // What a pick hides of what needs the person, Arroxy's own notices too.
  const isShown = new Set(shown.map((t) => t.ref.id));
  const hidden = narrows(picked)
    ? visible.filter((t) => t.section === "needsYou" && !isShown.has(t.ref.id)).length +
      notices.filter((n) => n.needsPerson && !told.includes(n)).length
    : 0;
  return {
    list,
    told,
    counts,
    toCome: { tasks: visible, lists: wholes },
    hidden,
    /** The actions on the live downloads that Find, a site or a kind leaves under the chip; none where nothing narrows them. */
    found,
    /** Every row's task, for whether there is any. */
    any: shown.length > 0 || finished.length > 0,
    /** Whether the core has answered for what is picked. */
    answered:
      (!asked || (matches !== undefined && matches.more === undefined)) &&
      (finishedRows(picked) === undefined || !!read),
    refused: matches?.refused ?? read?.refused,
    /** Remove over the finished part shown, read or not; none where it shows none. */
    clear: read?.actions.find((a) => a.code === "remove"),
    /** Whether pages of the finished part remain. */
    more: read?.more !== undefined,
  };
}
