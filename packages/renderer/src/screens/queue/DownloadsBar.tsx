// The line over Downloads' list: its chips, each with how many rows it
// shows, Find, the filter menu with sites, kinds and time, the finished part's order,
// what the queue offers of every download, a moon while Sleep when done is on, and
// Clear and Sleep when done under More.  Under it, a
// chip for each site and kind and the time picked, which its ✕ takes off, and what the
// picks hide of what needs the person.
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import {
  ArrowDownUp,
  Moon,
  MoreHorizontal,
  Pause,
  Play,
  Rows3,
  Table2,
  ListX,
  X,
} from "lucide-react";
import {
  Chips,
  type FilterGroup,
  FilterMenu,
  Mark,
  PickedChip,
  useShort,
} from "@/components/filter-bar";
import { FindBox } from "@/components/find-box";
import { actionIcons } from "@/components/action-icon";
import { Hinted } from "@/components/hint";
import { column } from "@/components/page";
import { toneIcon } from "@/components/task-bits";
import { Button } from "@/components/ui/button";
import { WorkingButton } from "@/components/working-button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { sleepWaitsText } from "@arroxy/client/status";
import { useLanding } from "@/view/nav";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { type Action, type Queue, type Task, useCountsOnce, useMatches } from "@/store";
import { asksValue, useAct, useActionText } from "@/view/action";
import { type DoneSort, menuSorts } from "@/view/doneSort";
import { rowsBy, type WholeList } from "@/view/downloadRows";
import {
  type Chip,
  chips,
  doneOfGoing,
  finishedRows,
  liveMatches,
  liveSections,
  type Picked,
  withSpan,
} from "@/view/downloads";
import { showEverything } from "@/view/picked";
import { takesAway } from "@/view/remake";
import { type Span, spans } from "@/view/span";
import type { View } from "@/view/tableColumns";
import { bareWords, valueText } from "@/view/value";

// The icon a chip's rows have, which stands for its name in little room.
const chipIcons = {
  needsYou: toneIcon.person,
  inProgress: toneIcon.running,
  finished: toneIcon.done,
  cancelled: toneIcon.cancelled,
};

export function DownloadsBar({
  picked,
  onPick,
  find,
  onFind,
  counts,
  toCome,
  sort,
  onSort,
  sorts,
  view,
  onView,
  shows,
  bulk,
  actions,
  found,
  foundWaits,
  run,
  onClear,
  queue,
}: {
  picked: Picked;
  onPick: (to: Picked) => void;
  /** Find's words as typed; `picked.text` follows a moment later. */
  find: string;
  /** As `FindBox` tells it. */
  onFind: (text: string, composing: boolean) => void;
  /** How many rows each chip shows, once the core has said. */
  counts: Readonly<Record<Chip, number | undefined>>;
  /** What is still to come, whatever is picked, which the menu counts by site and kind; none until all of it is read. */
  toCome: ToCome | undefined;
  sort: DoneSort;
  onSort: (to: DoneSort) => void;
  /** Whether the finished part, which the order is for, shows. */
  sorts: boolean;
  /** Cards or the table, as picked. */
  view?: View;
  /** Picks one; none where there is room for cards alone, which hides the switch. */
  onView?: ((to: View) => void) | undefined;
  /** What the list shows now: the table takes the screen's width, and its headings are its order. */
  shows?: View;
  /** A bulk selection's bar, which takes the chips' place (DESIGN.md, Lists). */
  bulk?: ReactNode;
  /** What the queue offers of every download, in the core's order. */
  actions: ReadonlyArray<Action>;
  /** While Find, a site or a kind narrows the list, what the core offers of what is left, in place of `actions`. */
  found?: ReadonlyArray<Action> | undefined;
  /** `found` is still for the words or picks before, so none of it can be pressed. */
  foundWaits?: boolean;
  /** Runs one, settled once the window shows it done, or it failed. */
  run: (a: Action) => Promise<unknown> | undefined;
  /** Clears the finished part shown; none while there is nothing to clear. */
  onClear?: (() => void) | undefined;
  /** The queue, for Sleep when done; none leaves it out. */
  queue?: Queue;
}) {
  const x = useText();
  const label = useActionText();
  const act = useAct();
  const [more, setMore] = useState(false);
  useLanding("more", () => setMore(true));
  // Sleep when done as the core offers it: on, off or, with neither, why not.
  const sleepOn = queue?.actions.find((a) => a.code === "sleep_when_done");
  const sleepOff = queue?.actions.find((a) => a.code === "dont_sleep");
  const [ref, short] = useShort(
    `${x.lang} ${picked.chip} ${chips.map((c) => String(counts[c] ?? "").length).join(" ")} ${shows} ${(found ?? actions).map((a) => a.code).join(" ")} ${sleepOff !== undefined}`,
  );
  // In little room the bar takes two lines, and a selection's one. It stays as tall, while the
  // width does, or the list would move under a second click, which then picks another row.
  const width = useRef<number>(undefined);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (bulk === undefined) {
      width.current = el.offsetWidth;
      el.style.setProperty("--tall", `${el.offsetHeight}px`);
    } else if (el.offsetWidth !== width.current) el.style.removeProperty("--tall");
  });
  return (
    <div
      ref={ref}
      className={cn(
        bulk === undefined ? "min-h-9" : "min-h-(--tall)",
        "@container/bar relative flex shrink-0 flex-wrap content-end items-center gap-2 pt-2 pb-3 @max-lg/bar:has-data-open:[&>:not(:has([data-slot=find-box]))]:invisible",
        shows === "table" ? "px-4" : column,
      )}
    >
      {bulk ?? (
        <Chips
          label={x.t("queue.show")}
          options={chips.map((key) => ({
            key,
            label: x.t(`queue.filter.${key}`),
            count: counts[key],
            unit: x.t("done.filterUnit", { count: counts[key] ?? 0 }),
            warn: key === "needsYou",
            ...(key === "all" ? {} : { icon: chipIcons[key] }),
          }))}
          short={short}
          picked={picked.chip}
          onPick={(chip) => onPick({ ...picked, chip })}
        />
      )}
      {/* A bulk selection's bar takes the line whole. */}
      {bulk === undefined ? (
        <div
          className={cn(
            "ms-auto flex items-center justify-end gap-2 @max-lg/bar:has-data-open:[&>:not([data-slot=find-box])]:invisible",
            short ? "flex-[1_1_16rem]" : "flex-[1_1_22.5rem]",
          )}
        >
          <FindBox
            value={find}
            onChange={onFind}
            placeholder={x.t("queue.find")}
            label={x.t("queue.findLabel")}
            className={cn("max-w-48 flex-1", short ? "min-w-24" : "min-w-32")}
            short={short}
            cover="@max-lg/bar:inset-x-4 @max-lg/bar:bottom-3 @max-lg/bar:h-8"
          />
          {/* Its circle's room while it lies open over the bar, whose lines then stay as they are:
              a press on a row closes it, and a list that moved before the release would lose the click. */}
          <span aria-hidden className="hidden size-8 shrink-0 @max-lg/bar:[[data-open]+&]:block" />
          <FilterMenu
            on={picked.sites.length > 0 || picked.kinds.length > 0 || picked.span !== "any"}
            useGroups={() => useFilterGroups(picked, onPick, toCome)}
          />
          {sorts && shows !== "table" ? (
            <DropdownMenu>
              <Hinted
                hint={x.t(`done.sort.${sort}`)}
                render={
                  <DropdownMenuTrigger
                    render={
                      <Button
                        variant="outline"
                        size="icon"
                        className="relative size-8 shrink-0"
                        aria-label={x.t("queue.sortFinished")}
                      />
                    }
                  />
                }
              >
                <ArrowDownUp aria-hidden />
                {sort === "ended" ? null : <Mark />}
              </Hinted>
              <DropdownMenuContent align="end" className="w-auto max-w-72 min-w-48">
                <DropdownMenuRadioGroup value={sort} onValueChange={(v) => onSort(v as DoneSort)}>
                  <DropdownMenuLabel>{x.t("queue.sortFinished")}</DropdownMenuLabel>
                  {/* An order only a heading gives still shows as the one picked. */}
                  {[...menuSorts, ...(menuSorts.includes(sort) ? [] : [sort])].map((v) => (
                    <DropdownMenuRadioItem key={v} closeOnClick value={v}>
                      {x.t(`done.sort.${v}`)}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
          {onView ? (
            <ToggleGroup
              value={[view ?? "cards"]}
              onValueChange={(v) => v[0] && onView(v[0] as View)}
              size="sm"
              variant="outline"
              spacing={0}
              aria-label={x.t("queue.view")}
              className="shrink-0"
            >
              {(["cards", "table"] as const).map((v) => (
                <Hinted
                  key={v}
                  hint={x.t(`queue.viewAs.${v}`)}
                  render={<ToggleGroupItem value={v} aria-label={x.t(`queue.viewAs.${v}`)} />}
                >
                  {v === "cards" ? <Rows3 aria-hidden /> : <Table2 aria-hidden />}
                </Hinted>
              ))}
            </ToggleGroup>
          ) : null}
          {found?.map((a) => {
            // Those that take downloads away are a selection's.
            // One that asks for a value first is a menu's.
            if (takesAway(a) || (a.reach?.count ?? 0) === 0 || asksValue(a)) return null;
            const Icon = actionIcons[a.code];
            return (
              <Hinted
                key={a.code}
                hint={label(a)}
                render={
                  <WorkingButton
                    variant="outline"
                    size="sm"
                    className={cn(
                      "h-8 shrink-0",
                      Icon &&
                        "@max-3xl/bar:size-8 @max-3xl/bar:px-0 @3xl/bar:not-aria-busy:[&>svg]:hidden",
                    )}
                    aria-label={label(a)}
                    disabled={foundWaits}
                    press={() => run(a)}
                    icon={Icon ? <Icon aria-hidden /> : null}
                  />
                }
              >
                <span className={cn(Icon && "@max-3xl/bar:sr-only")}>{label(a)}</span>
              </Hinted>
            );
          })}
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
                  <WorkingButton
                    variant="outline"
                    size="sm"
                    className={cn(
                      "h-8 shrink-0",
                      // Resume keeps its words where there is room: they say that everything waits.
                      a.code === "resume_all"
                        ? "@max-3xl/bar:size-8 @max-3xl/bar:px-0"
                        : "size-8 px-0",
                    )}
                    aria-label={name}
                    press={() => run(a)}
                    icon={a.code === "resume_all" ? <Play aria-hidden /> : <Pause aria-hidden />}
                  />
                }
              >
                <span className={a.code === "resume_all" ? "@max-3xl/bar:sr-only" : "sr-only"}>
                  {label(a)}
                </span>
              </Hinted>
            );
          })}
          {sleepOff ? (
            <Hinted
              hint={(queue && sleepWaitsText(x.t, queue)) || label(sleepOff)}
              render={
                <Button
                  variant="outline"
                  size="icon"
                  className="size-8 shrink-0 text-primary"
                  aria-label={label(sleepOff)}
                  onClick={() => void act(sleepOff)}
                />
              }
            >
              <Moon aria-hidden />
            </Hinted>
          ) : null}
          <DropdownMenu open={more} onOpenChange={setMore}>
            <DropdownMenuTrigger
              render={
                <Button
                  variant="outline"
                  size="icon"
                  className="size-8 shrink-0"
                  aria-label={x.t("queue.more")}
                />
              }
            >
              <MoreHorizontal aria-hidden />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-auto max-w-72 min-w-48">
              <DropdownMenuItem disabled={onClear === undefined} onClick={onClear}>
                <ListX aria-hidden />
                {x.t("queue.clearFinished")}
              </DropdownMenuItem>
              {sleepOn || sleepOff || queue?.whenDoneUnavailable ? (
                <DropdownMenuCheckboxItem
                  closeOnClick
                  checked={sleepOff !== undefined}
                  disabled={!sleepOn && !sleepOff}
                  onCheckedChange={() => {
                    const a = sleepOff ?? sleepOn;
                    if (a) void act(a);
                  }}
                >
                  <Moon aria-hidden />
                  <span className="flex min-w-0 flex-col">
                    {x.code("action", { code: "sleep_when_done", message: "Sleep when done" })}
                    {queue?.whenDoneUnavailable ? (
                      <span className="text-xs whitespace-normal text-muted-foreground">
                        {x.code("skip", {
                          code: "sleep_unavailable",
                          params: { why: queue?.whenDoneUnavailable },
                          message: "",
                        })}
                      </span>
                    ) : null}
                  </span>
                </DropdownMenuCheckboxItem>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      ) : null}
    </div>
  );
}

/** Takes focus to the picked chip, as the control that had it goes, or to the selection's bar in the chips' place. */
const focusChip = () =>
  requestAnimationFrame(() => {
    const at = (s: string) => document.querySelector<HTMLElement>(`[data-column=list] ${s}`);
    (at("[data-chips] [data-pressed]") ?? at("[role=toolbar] button:not(:disabled)"))?.focus({
      preventScroll: true,
    });
  });
/** Takes every pick off. */
export const showAll = () => {
  showEverything();
  focusChip();
};

/** The live downloads Downloads shows rows for, and the lists among them. */
export type ToCome = {
  readonly tasks: ReadonlyArray<Task>;
  readonly lists: ReadonlyArray<WholeList>;
};

/**
 * How many rows each site or kind would leave beside every other pick, a list as
 * one, as the chips count them; undefined until the core has answered. Counted as
 * the menu opens: a number that followed what is to come alone would lose a download
 * as it finishes. While another pick is counted, the last numbers stay.
 */
function useRowCounts(
  by: "site" | "kind",
  picked: Picked,
  toCome: ToCome | undefined,
): ReadonlyMap<string, number> | undefined {
  const [atOpen] = useState(toCome);
  const { tasks, lists } = atOpen ?? toCome ?? { tasks: [], lists: [] };
  const last = useRef<ReadonlyMap<string, number> | undefined>(undefined);
  const others = { ...picked, ...(by === "site" ? { sites: [] } : { kinds: [] }) };
  const ended = useCountsOnce(finishedRows(others), by);
  const done = useCountsOnce(
    doneOfGoing(
      others,
      lists.map((l) => l.id),
    ),
    "origin",
    by,
  );
  const words = liveMatches({ ...picked, sites: [], kinds: [] });
  const found = useMatches(words);
  if ((atOpen ?? toCome) === undefined || !ended || !done || (words && !found)) return last.current;
  const among = (picks: ReadonlyArray<string>, value: string | undefined) =>
    picks.length === 0 || (value !== undefined && picks.includes(value));
  const counts = new Map(
    rowsBy(
      by,
      tasks.filter(
        (t) =>
          found?.ids.has(t.ref.id) !== false &&
          among(others.sites, t.site) &&
          among(others.kinds, t.kind),
      ),
      lists,
      liveSections[picked.chip],
      done.map((g) => ({ list: g.key["origin"]!, value: g.key[by]! })),
    ),
  );
  for (const g of ended) counts.set(g.key[by]!, (counts.get(g.key[by]!) ?? 0) + g.count);
  last.current = counts;
  return counts;
}

/**
 * Sites and kinds, each with how many rows picking it would show, the one with
 * most first, and the time, for those that ended.
 */
function useFilterGroups(
  picked: Picked,
  onPick: (to: Picked) => void,
  toCome: ToCome | undefined,
): ReadonlyArray<FilterGroup> {
  const x = useText();
  const bySite = useRowCounts("site", picked, toCome);
  const byKind = useRowCounts("kind", picked, toCome);
  const counted = (
    read: ReadonlyMap<string, number> | undefined,
    // One picked that leaves no row now still shows, so it can be taken off here too.
    taken: ReadonlyArray<string>,
    nameOf: (key: string) => string,
  ) =>
    [...new Set([...taken, ...(read?.keys() ?? [])])]
      .map((key) => ({ key, label: nameOf(key), count: read && (read.get(key) ?? 0) }))
      .sort((a, b) => (b.count ?? 0) - (a.count ?? 0) || a.label.localeCompare(b.label));
  return [
    {
      key: "site",
      label: x.t("queue.filterSite"),
      options: counted(bySite, picked.sites, x.name.site),
      many: true,
      picked: picked.sites,
      onPick: (sites) => onPick({ ...picked, sites }),
    },
    {
      key: "kind",
      label: x.t("queue.filterKind"),
      options: counted(byKind, picked.kinds, (k) => valueText(bareWords(x), "kind", k)),
      many: true,
      picked: picked.kinds,
      onPick: (kinds) => onPick({ ...picked, kinds }),
    },
    {
      key: "ended",
      label: x.t("queue.filterEnded"),
      options: spans.map((v) => ({ key: v, label: x.t(`done.span.${v}`) })),
      picked: picked.span,
      onPick: (v) => onPick(withSpan(picked, v as Span, new Date())),
    },
  ];
}

/**
 * The sites, kinds and time picked, each a chip its ✕ takes off, and, while the
 * picks hide something that needs the person, how much, with Show all, which
 * takes every pick off; and that a selection of every row leaves out those not
 * read yet. Nothing while none says anything.
 */
export function PickedLine({
  picked,
  onPick,
  hidden,
  unread,
  refused,
  wide,
}: {
  picked: Picked;
  onPick: (to: Picked) => void;
  hidden: number;
  /** Whether every row is selected while finished downloads not read yet aren't. */
  unread: boolean;
  /** Whether the core refused to read some of what is picked, while other rows show. */
  refused: boolean;
  /** Whether it takes the screen's width, as the table under it does. */
  wide: boolean;
}) {
  const x = useText();
  const taken: ReadonlyArray<{ key: string; name: string; without: Picked }> = [
    ...picked.sites.map((s) => ({
      key: `site:${s}`,
      name: x.name.site(s),
      without: { ...picked, sites: picked.sites.filter((o) => o !== s) },
    })),
    ...picked.kinds.map((k) => ({
      key: `kind:${k}`,
      name: valueText(bareWords(x), "kind", k),
      without: { ...picked, kinds: picked.kinds.filter((o) => o !== k) },
    })),
    ...(picked.span === "any"
      ? []
      : [
          {
            key: "span",
            name: x.t(`done.span.${picked.span}`),
            without: withSpan(picked, "any", new Date()),
          },
        ]),
  ];
  if (taken.length === 0 && hidden === 0 && !unread && !refused) return null;
  return (
    <div className={cn("flex flex-wrap items-center gap-2 pb-3 text-xs", wide ? "px-4" : column)}>
      {taken.map((c) => (
        <PickedChip
          key={c.key}
          name={c.name}
          onOff={() => {
            onPick(c.without);
            focusChip();
          }}
        />
      ))}
      {hidden === 0 ? null : (
        <span role="status" className="flex items-center gap-2 text-warning">
          {x.t("queue.hidden", { count: hidden })}
          <Button variant="outline" size="xs" className="text-foreground" onClick={showAll}>
            {x.t("queue.showAll")}
          </Button>
        </span>
      )}
      {unread ? (
        <span role="status" className="text-muted-foreground">
          {x.t("queue.unread")}
        </span>
      ) : null}
      {refused ? (
        <span role="status" className="text-muted-foreground">
          {x.t("done.empty.refused")}
        </span>
      ) : null}
    </div>
  );
}

/**
 * The line that offers the table where there is room for it, until the
 * person tries it or closes the line: more downloads fit there, and nothing
 * else on the screen says so.
 */
export function TableHint({ onTry, onClose }: { onTry: () => void; onClose: () => void }) {
  const x = useText();
  return (
    <div className={cn("pb-3", column)}>
      <div className="flex items-center gap-2 rounded-md bg-muted px-3 py-1.5 text-xs">
        <Table2 aria-hidden className="size-4 shrink-0 text-primary" />
        <span>
          <span className="font-medium">{x.t("queue.tableHint.lead")}</span>{" "}
          {x.t("queue.tableHint.text")}
        </span>
        <Button variant="outline" size="xs" className="ms-auto shrink-0" onClick={onTry}>
          {x.t("queue.tableHint.try")}
        </Button>
        <Button
          variant="ghost"
          size="icon-xs"
          className="shrink-0"
          aria-label={x.t("queue.tableHint.close")}
          onClick={onClose}
        >
          <X aria-hidden />
        </Button>
      </div>
    </div>
  );
}
