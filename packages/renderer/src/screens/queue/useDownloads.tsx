// The downloads Downloads shows for what is picked: the live tasks the window
// holds, by section, and below them the finished part, read from the core a
// page at a time and grouped by the day each ended.  The cards and the table
// both draw what this gives, and every count, the line on what is hidden and
// Clear come from the same picks, so none of them disagree.
import { siteInMessage } from "@arroxy/client/names";
import { useEffect, useId, useMemo, useRef } from "react";
import { Hinted } from "@/components/hint";
import { Button } from "@/components/ui/button";
import { useStatusText } from "@/components/task-bits";
import { unreached, useTaskList } from "@/components/task-list";
import { useText } from "@/i18n";
import { refKey } from "@arroxy/client/live";
import {
  type Action,
  type Paged,
  type Task,
  useNamedTasks,
  usePaged,
  type Ask,
  matchesAsk,
  pageAsk,
  useRefSets,
  useStore,
  useMatches,
  useWhole,
} from "@/store";
import { useActionText } from "@/view/action";
import { isAsk, useAskPlace } from "@/view/asks";
import {
  compareTasks,
  type DoneSort,
  inOrder,
  pageOrder,
  progressTaken,
  runsByDay,
} from "@/view/doneSort";
import {
  countOf,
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
import { placePath } from "@/view/value";
import { isTextEnded } from "./GettingText";
import { isUpdateNotice } from "@/view/update";

// Whether a task is in the trouble a count of the queue's `troubles` keys:
// its own section and trouble, as the core puts it in that count.
const inTrouble = (t: Task, key: { readonly [k: string]: unknown }) =>
  t.section === key["section"] &&
  t.trouble !== undefined &&
  troubleKey(t.trouble) === troubleKey(key["trouble"] as object);
// Kept with each record, as every redraw looks through thousands of them for each trouble.
const troubleKeys = new WeakMap<object, string>();
const troubleKey = (trouble: object) => {
  const had = troubleKeys.get(trouble);
  if (had !== undefined) return had;
  const key = refKey(trouble);
  troubleKeys.set(trouble, key);
  return key;
};

// The lists the core had no record of when last asked, such as one whose task
// was removed. Downloads reads every list's record again as another list comes
// or goes and each time it is shown: kept for the window's life, so these
// aren't waited for again.
const gone = new Set<string>();

const noTasks: ReadonlyArray<Task> = [];
// How many of what Find or a pick found are read before the rest of the list is in: more than a
// window shows.
const FOUND_FIRST = 100;

/** What folds tasks into one row: a trouble the core counts, or one told from the tasks themselves. */
type Folding = Pick<
  NonNullable<ReturnType<typeof useStore>["queue"]["troubles"]>[number],
  "key" | "count" | "of" | "until" | "why"
>;
/** The troubles of `tasks` as the queue's record counts them, for as long as it hasn't. */
const troublesIn = (tasks: ReadonlyArray<Task>): ReadonlyArray<Folding> => {
  const by = new Map<string, { key: Folding["key"]; count: number }>();
  for (const t of tasks) {
    if (t.trouble === undefined || t.section === undefined) continue;
    const key = { section: t.section, trouble: t.trouble } as Folding["key"];
    const id = refKey(key);
    const had = by.get(id);
    if (had) had.count++;
    else by.set(id, { key, count: 1 });
  }
  return [...by.values()].map(
    (g) =>
      ({
        ...g,
        of: { _tag: "task", where: { section: [g.key["section"]], trouble: [g.key["trouble"]] } },
      }) as Folding,
  );
};

/**
 * How many finished rows a chip counts. The picked chip's are counted by the
 * set its rows are read from (`read`), so that set is asked for once. While
 * another pick is read, the last count stays, so the bar it stands in keeps
 * its place; one the core refuses has none. `asks`: whether another chip's
 * may be asked for yet.
 */
const useEndedCount = (
  chip: Parameters<typeof countedIn>[0],
  picked: Picked,
  read: Paged<Task> | undefined,
  asks: boolean,
): number | undefined => {
  const own = picked.chip === chip;
  const counted = useMatches(own || !asks ? undefined : countedIn(chip, picked));
  const set = own ? read : counted;
  const last = useRef<number | undefined>(undefined);
  if (set !== undefined) last.current = set.refused ? undefined : (set.total ?? last.current);
  return last.current;
};

/** What `useDownloads` asks the core for first under `picked`, in its order. */
export const firstAsks = (picked: Picked, sort: DoneSort): ReadonlyArray<Ask> => {
  // Under a chip that shows only what is over, nobody waits for the live ones.
  const live = liveSections[picked.chip].length > 0 ? liveMatches(picked) : undefined;
  const over = finishedRows(picked);
  return [
    ...(live === undefined ? [] : [matchesAsk(live)]),
    ...(over === undefined ? [] : [pageAsk(over, pageOrder[sort])]),
  ];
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
  // As the core names a site and a place where it orders by them.
  const words = useMemo(
    () => ({
      site: (site: string) => siteInMessage(x.name, site),
      folder: (choice: string) => placePath(x.name, choice),
      // Nothing that is over has any.
      progress: () => undefined,
    }),
    [x.name],
  );
  // Sites and Find ask the core (`find`'s `site` and `text`), so every client
  // finds the same downloads.  Until it has answered, the last answer still
  // picks the rows.
  //
  // A letter in Find asks for several sets, and the core works on all it is
  // asked for at once, so each waits for all.  So they are asked for in the
  // order the person looks: which live downloads match, all and under the
  // chip, the finished part's first page, then what the other chips count.
  const matches = useMatches(liveMatches(picked));
  const asked = liveMatches(picked) !== undefined;
  const showsLive = liveSections[picked.chip].length > 0;
  const liveFirst = asked && matches === undefined && showsLive;
  // ---- The finished part's rows, as far as they are read.
  const read = usePaged<Task>(liveFirst ? undefined : finishedRows(picked), pageOrder[sort]);
  // The last set read stays while another pick's first page comes, but not
  // under a chip that shows none of it.
  const last = useRef<Paged<Task> | undefined>(undefined);
  // What picked the live rows beside it.
  const lastBeside = useRef<string | undefined>(undefined);
  const beside = JSON.stringify(liveMatches(picked));
  if (read) {
    last.current = read;
    lastBeside.current = beside;
  }
  const paged = finishedRows(picked) === undefined ? undefined : (read ?? last.current);
  const finished = useMemo(
    () => (paged === undefined ? noTasks : inOrder(paged, sort, words).filter(isOver)),
    [paged, sort, words],
  );
  // But once other words, sites or kinds have found live rows, those show alone until the finished
  // ones come: the ones before would be drawn for nothing.
  const awaits =
    showsLive && !!matches?.ids.size && read === undefined && lastBeside.current !== beside;
  // The first pick has no last answer: the rows stay until its own.
  const lastMatches = useRef<ReadonlySet<string> | undefined>(undefined);
  if (!asked) lastMatches.current = undefined;
  else if (matches !== undefined) lastMatches.current = matches.ids;
  const matching = lastMatches.current;
  // ---- What is still to come, which the window's own watch holds whole, once all of it has come.
  // Until then the first of what the core found that hasn't are read by id.
  const coming = s.downloadsComing !== undefined;
  const here = useMemo(() => new Set<string>(s.tasks.map((t) => t.ref.id)), [s.tasks]);
  const missing = coming && matching ? [...matching].filter((id) => !here.has(id)) : [];
  const { tasks: fetched } = useNamedTasks({ ids: missing.slice(0, FOUND_FIRST) });
  const tasks = useMemo(() => {
    const read = [...s.tasks, ...fetched.filter((t) => !here.has(t.ref.id))];
    if (read.length > s.tasks.length)
      read.sort((a, b) => String(b.added.at).localeCompare(String(a.added.at)));
    return read.filter((t) => t.section !== "done");
  }, [s.tasks, fetched, here]);
  // Whether rows of what is picked are still to come: nothing is counted then, and what finished,
  // which stands under the last of them, waits.
  const filling =
    coming &&
    showsLive &&
    (asked ? matches === undefined || missing.length > fetched.length : true);
  // In an order of its own a table would put later rows between those already there, so it waits.
  const held = filling && table && !runsByDay(sort);
  // A list's row heads with its list's task, which may have ended before its
  // entries: read by id, so the row can head with it.
  const heads = [...new Set(tasks.flatMap((t) => t.origin[0]?.task ?? []))];
  const { tasks: named, complete, reading } = useNamedTasks({ ids: heads });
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
  // What the core offers of the live downloads left under the chip, which under All are the
  // matches: for the words before while the new ones are asked for, so the bar keeps its buttons,
  // which nobody can press meanwhile.
  const underChip = asked && picked.chip !== "all" ? liveOf(picked) : undefined;
  const ofLive = useMatches(underChip);
  const offers = picked.chip === "all" ? matches : ofLive;
  const lastOffers = useRef<ReadonlyArray<Action>>([]);
  if (!asked || (picked.chip !== "all" && underChip === undefined)) lastOffers.current = [];
  else if (offers) lastOffers.current = offers.actions;
  const found = asked ? lastOffers.current : undefined;
  const matched = matching ? visible.filter((t) => matching.has(t.ref.id)) : visible;
  const wholes = wholeListsOf(visible, known, (id) => !complete && !gone.has(id));
  // A list still going whose finished downloads alone match what is picked: found by them, it
  // shows where it stands, as they have no row until all of it is done.  The last answer stays
  // until the new one, so its row does too.
  const overOfGoing = finishedOfGoing(
    picked,
    wholes.map((l) => l.id),
  );
  const readOfGoing = useWhole<Task>(liveFirst ? undefined : overOfGoing, "added");
  const lastOfGoing = useRef<ReadonlyArray<Task>>([]);
  if (overOfGoing === undefined) lastOfGoing.current = [];
  else if (readOfGoing) lastOfGoing.current = readOfGoing.records;
  const ofGoing = lastOfGoing.current;
  const isMatched = new Set(matched.map((t) => t.ref.id));
  const ofFound = new Set<string | undefined>(ofGoing.map((t) => t.origin[0]?.task));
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
  const bySection = (held ? [] : sections).flatMap((g) => {
    const list = placed(g).sort((a, b) =>
      g === "needsYou" ? Number(b.state._tag === "failed") - Number(a.state._tag === "failed") : 0,
    );
    return list.length ? [{ g, list }] : [];
  });

  // ---- The finished part, by day.
  const more = read?.more ? { more: read.more } : {};
  // A row names its site only while those shown come from more than one.
  const omitSite =
    picked.sites.length === 1 ||
    new Set(finished.flatMap((t) => (t.item ? [t.item.site] : []))).size <= 1;
  const days = runsByDay(sort) ? daysOf(finished) : [];
  const finishedGroups = filling
    ? []
    : !runsByDay(sort)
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
          label: x.dayHeading(d.at),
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
  // update's are the bar's over every screen.  Before them, that this
  // device's profile was removed, which its own record tells.  The day's tip
  // is no line of these.
  const asks = useAskPlace();
  const notices = [
    ...(s.device?.notices ?? []).filter((n) => n.code === "device_profile_removed"),
    ...s.queue.notices.filter(
      (n) =>
        !isUpdateNotice(n) && n.code !== "tip" && !isTextEnded(n) && (!isAsk(n) || asks === "line"),
    ),
  ];
  const told = notices.filter(
    (n) => isAsk(n) || picked.chip === "all" || (picked.chip === "needsYou" && n.needsPerson),
  );

  // The troubles the core counts 2 or more of in the sections the filter
  // shows, each folding the tasks whose own record carries its key into one
  // row.  Each one's set is followed while it shows, only for the row's
  // actions, which come once it answers: folding never waits on it.
  // Until the core has counted them, those whose tasks are here fold by their own records, so
  // hundreds held alike don't show one by one first; `counted`: its sections are always there then.
  const counted = s.queue.sections.length > 0;
  const folding: ReadonlyArray<Folding> = (
    counted ? (s.queue.troubles ?? []) : troublesIn(visible)
  ).filter((c) => c.count >= 2 && liveSections[picked.chip].includes(String(c.key["section"])));
  // Its row's set is never more than the row says: a list's row stands for its
  // own downloads, so where a trouble holds some of them it is the rest, and
  // where a site or a kind is picked, those it leaves.
  const inWhole = new Set(wholes.flatMap((l) => l.tasks.map((t) => t.ref.id)));
  const setOf = (c: (typeof folding)[number]) => {
    const of = matched.filter((t) => t.section === c.key["section"] && inTrouble(t, c.key));
    return matching !== undefined || of.some((t) => inWhole.has(t.ref.id))
      ? {
          _tag: "task" as const,
          where: { ids: of.flatMap((t) => (inWhole.has(t.ref.id) ? [] : [t.ref.id])) },
        }
      : c.of;
  };
  // A Find wants rows, so troubles unfold to the rows it matches, once those are known.
  const unfolds = picked.text !== "" && matching !== undefined;
  const followed = useRefSets(filling || !counted || unfolds ? [] : folding.map(setOf), "actions");
  const troublesOf = (g: string, here: ReadonlyArray<Task>): ReadonlyArray<Trouble> =>
    folding.flatMap((c, i) =>
      c.key["section"] !== g
        ? []
        : [
            {
              key: `trouble:${refKey(c.key)}`,
              count: c.count,
              ...(filling ? { coming: true } : {}),
              until: c.until,
              why: c.why,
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
  const progress = progressTaken(sort, reading || coming ? noTasks : known);
  const list = useTaskList({
    groups: [
      ...bySection.map(({ g, list: here }) => ({
        key: g,
        label: x.t(`queue.group.${g}`),
        tasks: here,
        warn: g === "needsYou",
        // A list is one of them, however many downloads it holds.
        count: filling ? null : countOf(here, wholes),
        lists: wholes,
        coming: filling,
        order: table && !runsByDay(sort) ? compareTasks(sort, { ...words, progress }) : undefined,
        troubles: unfolds ? undefined : troublesOf(g, here),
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
      ...(awaits ? [] : finishedGroups),
    ],
    // Every row, shown or not: a pick hiding a row picked whole keeps it
    // picked, which only a row that's gone drops.
    every: [...every, ...finishedGroups],
    all: useMemo(() => {
      const here = new Set(known.map((t) => t.ref.id));
      return [...known, ...finished.filter((t) => !here.has(t.ref.id))];
    }, [known, finished]),
    within: useMemo(() => within(picked), [picked]),
    coming: useMemo(() => ({ of: JSON.stringify(picked), more: filling }), [picked, filling]),
    selected,
    onSelect,
  });

  // ---- The counts, Clear and what is hidden.
  // Each counts the rows its chip shows, a list as one, as the headings do.
  const answered =
    (!asked || matches !== undefined) &&
    (finishedRows(picked) === undefined || !!read) &&
    (overOfGoing === undefined || !!readOfGoing);
  const ended = useEndedCount("all", picked, read, answered);
  const done = useEndedCount("finished", picked, read, answered);
  const cancelled = useEndedCount("cancelled", picked, read, answered);
  const rowsIn = (chip: Chip) =>
    liveSections[chip].reduce((n, g) => n + countOf(placedAll(g), wholes), 0);
  const counts = {
    all: ended === undefined || coming ? undefined : rowsIn("all") + ended,
    needsYou: coming ? undefined : rowsIn("needsYou"),
    inProgress: coming ? undefined : rowsIn("inProgress"),
    finished: done,
    cancelled,
  };
  // What a pick hides of what needs the person, Arroxy's own notices too.
  const isShown = new Set(shown.map((t) => t.ref.id));
  const hidden =
    narrows(picked) && !coming
      ? visible.filter((t) => t.section === "needsYou" && !isShown.has(t.ref.id)).length +
        notices.filter((n) => n.needsPerson && !told.includes(n)).length
      : 0;
  return {
    list,
    told,
    counts,
    /** What is still to come, whatever is picked; none until all of it is read. */
    toCome: coming ? undefined : { tasks: visible, lists: wholes },
    /** How far the read of what is still to come is, while rows of what is picked may be among the rest. */
    coming: filling ? s.downloadsComing : undefined,
    hidden,
    /** The actions on the live downloads that Find, a site or a kind leaves under the chip; none where nothing narrows them. */
    found,
    /** Whether `found` is still what the core offered for the words or picks before. */
    foundWaits: asked && offers === undefined,
    /** Every row's task, for whether there is any. */
    any: !held && (shown.length > 0 || (finished.length > 0 && !filling)),
    /** Whether the core has answered for what is picked. */
    answered: answered && !filling,
    /** Whether the first of its answers is in, which shows that Find, a site or a kind did something. */
    begun: showsLive ? !liveFirst : !!read,
    refused: matches?.refused ?? read?.refused,
    /** Remove over the finished part shown, read or not; none where it shows none. */
    clear: read?.actions.find((a) => a.code === "remove"),
    /** Whether pages of the finished part remain. */
    more: read?.more !== undefined,
  };
}
