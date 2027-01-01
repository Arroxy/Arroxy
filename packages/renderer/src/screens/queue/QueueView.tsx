// Downloads' In line view: the queue by site.  Each site holds its own
// downloads behind its door and its limits, says what holds its next one, and
// unfolds to the rest of its line; beside them are the download slots every
// site shares.
//
// It holds thousands, so nothing here reads the whole store or the window's
// clock: a file's progress draws its bar again, a second its countdown, and
// what comes, goes or changes its place the site it is at.
import { ChevronRight, Clock, Hand, ListVideo, SlidersHorizontal, SquareStack } from "lucide-react";
import {
  type KeyboardEvent,
  memo,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Countdown } from "@/components/countdown";
import { Covered } from "@/components/cover";
import { Bar, Thumb, useStatusText } from "@/components/task-bits";
import { Button } from "@/components/ui/button";
import { useWords } from "@/i18n";
import { formatNumber } from "@/lib/format";
import { shared } from "@/lib/shared";
import { cn } from "@/lib/utils";
import {
  useGates,
  useMatches,
  useNamedTasks,
  useQueued,
  useSlots,
  useTaskNow,
  useTaskStill,
} from "@/store";
import { everything, liveMatches, narrows, type Picked } from "@/view/downloads";
import { useEdit } from "@/view/edit";
import { UncoverCtx, useGo } from "@/view/nav";
import {
  accountDoors,
  doorOf,
  doorTone,
  heldBy,
  HERE,
  placesIn,
  type Queued,
  queueSites,
  type QueueSite,
  sameSite,
} from "@/view/queueSites";
import { statusOf } from "@/view/task";
import {
  doorIcon,
  doorText,
  type Holds,
  limitIcon,
  SiteLimits,
  Stepper,
  useDoorSays,
} from "./SiteLimits";

/** The download whose place in the line its details led to, until the view shows it. */
export const ledTo = shared<{ readonly site: string; readonly id: string } | undefined>(undefined);
/** The sites unfolded, and how many more of each one's line a person asked to see, while the window lives. */
const unfolded = shared<ReadonlyMap<string, number>>(new Map());
const AFTER = 6;
const MORE = 24;
const unfold = (site: string, more = 0) => unfolded.set(new Map(unfolded.get()).set(site, more));
const fold = (site: string) => {
  const to = new Map(unfolded.get());
  to.delete(site);
  unfolded.set(to);
};

const quiet = "text-xs font-medium text-muted-foreground";

/** A download's own status, in the words its row says it in. */
function StatusWords({ id }: { id: string }) {
  const t = useTaskNow(id);
  const say = useStatusText();
  return t === undefined ? null : (
    <span className="min-w-0 wrap-break-word">{say(statusOf(t))}</span>
  );
}

/** A running download's bar, the one part of its row that its progress draws again. */
function RunningBar({ id }: { id: string }) {
  const t = useTaskNow(id);
  const p = t?.steps.find((s) => s.state === "running")?.progress;
  return t === undefined ? null : (
    <Bar
      ratio={p?.total ? Math.min(1, (p.done ?? 0) / p.total) : 0}
      tone="running"
      label={t.name}
    />
  );
}

/** One download: its picture, its name and the list it came from. */
const Row = memo(function Row({
  id,
  place,
  from,
  on,
  open,
  slot = false,
  children,
}: {
  id: string;
  /** Its place in its site's line, where the core said it. */
  place?: number | undefined;
  from?: string | undefined;
  on: boolean;
  open: (id: string) => void;
  /** It stands in a download slot: in little room its picture goes over its name. */
  slot?: boolean;
  children?: ReactNode;
}) {
  const t = useTaskStill(id);
  const { t: say, lang } = useWords();
  if (t === undefined) return null;
  const looking = t.steps.some((s) => s.kind === "probe" && s.state === "running");
  return (
    <Button
      variant="ghost"
      size="block"
      data-line-row={id}
      aria-pressed={on}
      title={t.name}
      onClick={() => open(id)}
      className={cn(
        "flex min-h-12 w-full min-w-0 items-center gap-2.5 rounded-lg px-2 py-1 text-start text-sm",
        on && "bg-primary/15 hover:bg-primary/20",
        slot && "@max-lg/list:flex-col @max-lg/list:items-stretch @max-lg/list:gap-1",
      )}
    >
      {place === undefined ? null : (
        <span className="min-w-4 shrink-0 text-center text-xs text-muted-foreground tabular-nums">
          <span aria-hidden>{formatNumber(lang, place)}</span>
          <span className="sr-only">{say("queue.line.place", { place })}</span>
        </span>
      )}
      <Thumb t={t} small className={cn("h-9 w-14", slot && "@max-lg/list:w-full")} />
      <span className="min-w-0 flex-1">
        <bdi className="block truncate">{t.name}</bdi>
        {from === undefined && !looking ? null : (
          <span className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
            {looking ? (
              <span className="shrink-0 text-primary">{say("queue.line.lookingUp")}</span>
            ) : null}
            {from === undefined ? null : (
              <>
                <ListVideo className="size-3 shrink-0" aria-hidden />
                <bdi className="truncate">{from}</bdi>
              </>
            )}
          </span>
        )}
        {children}
      </span>
    </Button>
  );
});

/** What holds the first of a site's line, by its gate; none where the gate doesn't, and the download's own status says it. */
const holdsNext = (s: QueueSite, next: Queued): Holds | undefined => {
  if (s.site === HERE || next.looking || next.halted || next.is !== "waiting") return undefined;
  const held = heldBy(s.gate, next.looked);
  if (held !== undefined) return { by: held.by, until: held.until && String(held.until) };
  return next.hold === "slot" ? { by: "slot" } : undefined;
};
const holdIcon = {
  closed: doorIcon.closed,
  trying: doorIcon.trying,
  pause: limitIcon.pause,
  hour: limitIcon.hour,
  full: limitIcon.atOnce,
  slot: SquareStack,
} as const;

const Site = memo(
  function Site({
    s,
    coming,
    more,
    found,
    marked,
    selected,
    open,
    names,
    onPaused,
  }: {
    s: QueueSite;
    /** More of its line may still come, so it isn't counted yet. */
    coming: boolean;
    /** How many more of its line show; undefined while it is folded. */
    more: number | undefined;
    /** What Find left of its line, each with its place; none while nothing is looked for. */
    found: ReadonlyArray<number> | undefined;
    /** The download its details led to here, for a moment. */
    marked: string | undefined;
    selected: string | undefined;
    open: (id: string) => void;
    names: ReadonlyMap<string, string>;
    onPaused: (site: string) => void;
  }) {
    const { t, lang, name } = useWords();
    const says = useDoorSays();
    const here = s.site === HERE;
    const title = here ? t("queue.line.here") : name.site(s.site);
    const door = doorOf(s.gate);
    const out = door.is === "open" ? accountDoors(s.gate)[0] : undefined;
    const shown = out ?? door;
    const DoorIcon = doorIcon[shown.is];
    const isOpen = more !== undefined;
    const [next] = s.waiting;
    const holds = next && holdsNext(s, next);
    // The gate has it open: that it doesn't answer is known by the download it failed.
    const silent = shown.is === "open" && next?.hold === "no_answer";
    const by = holds?.by as keyof typeof holdIcon | undefined;
    const HoldIcon = by && holdIcon[by];
    const at = placesIn(s.gate);
    const isNext = next !== undefined && at.get(next.id) === 0;
    // Under Find the first stands under Next only where it matches, and only there.
    const headed = next !== undefined && (found === undefined || found.includes(0));
    const rest = (found ?? s.waiting.map((_, i) => i)).filter((i) => i > 0);
    const count = AFTER + (more ?? 0);
    const row = (i: number) => {
      const q = s.waiting[i]!;
      const place = at.get(q.id);
      return (
        <Row
          id={q.id}
          // The next one stands under Next, which says its place.
          place={place === undefined || place === 0 ? undefined : place + 1}
          from={q.list && names.get(q.list)}
          on={q.id === selected || q.id === marked}
          open={open}
        />
      );
    };
    // Whether there is more of it than its box shows.
    const unfolds = s.gate !== undefined || s.waiting.length > 1;
    const head = (
      <span className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-2 @xl/list:block">
        <bdi className="block max-w-full truncate font-medium">{title}</bdi>
        {here ? null : (
          <span
            className={cn(
              "flex min-w-0 items-start gap-1 text-xs",
              doorText[doorTone(shown)],
              shown.is !== "open" && "font-medium",
            )}
          >
            <DoorIcon className="mt-px size-3.5 shrink-0" aria-hidden />
            <span className="min-w-0 wrap-break-word">
              {silent
                ? t("queue.line.door.noAnswer")
                : out?.is === "open" || out === undefined
                  ? says(shown)
                  : t("queue.line.door.of", {
                      who: t(
                        out.account === "anonymous"
                          ? "queue.line.limits.signedOut"
                          : "queue.line.limits.account",
                      ),
                      says: says(out),
                    })}
            </span>
          </span>
        )}
      </span>
    );
    return (
      <li
        data-line-site={s.site}
        className={cn(
          "flex scroll-mt-2 flex-col rounded-lg border",
          door.is === "closed" &&
            (doorTone(door) === "refused" ? "border-destructive" : "border-warning"),
          marked !== undefined && "border-primary bg-primary/5",
        )}
      >
        <div className="grid items-start gap-x-3 gap-y-1 p-2 @xl/list:grid-cols-[12rem_minmax(0,1fr)]">
          {unfolds ? (
            <Button
              variant="ghost"
              size="block"
              aria-expanded={isOpen}
              onClick={() => (isOpen ? fold(s.site) : unfold(s.site))}
              className="flex min-h-11 min-w-0 items-center gap-2 rounded-md pe-2 text-start"
            >
              <ChevronRight
                className={cn(
                  "ms-1 size-4 shrink-0 text-muted-foreground transition-transform",
                  isOpen ? "rotate-90" : "rtl:rotate-180",
                )}
                aria-hidden
              />
              {head}
            </Button>
          ) : (
            <span className="flex min-h-11 min-w-0 items-center ps-7 pe-2 text-sm">{head}</span>
          )}
          {next === undefined && s.paused.length === 0 ? null : (
            <div className="flex min-w-0 flex-col">
              <span
                className={cn(
                  quiet,
                  "flex min-w-0 flex-wrap items-baseline gap-x-1.5 gap-y-1 px-2",
                )}
              >
                {next === undefined ? null : (
                  <>
                    <span className="shrink-0">
                      {t(isNext ? "queue.line.next" : "queue.line.waiting")}
                    </span>
                    <span className="flex min-w-0 flex-[1_1_8rem] items-start gap-1 text-foreground">
                      <span className="text-muted-foreground" aria-hidden>
                        ·
                      </span>
                      {by === undefined || HoldIcon === undefined ? (
                        <StatusWords id={next.id} />
                      ) : (
                        <>
                          <HoldIcon
                            className="mt-px size-3.5 shrink-0 text-muted-foreground"
                            aria-hidden
                          />
                          <span className="min-w-0 wrap-break-word">
                            {t(`queue.line.holds.${by}`)}
                            {holds?.until === undefined ? null : (
                              <>
                                {" "}
                                <Countdown until={holds.until} className="text-primary" />
                              </>
                            )}
                          </span>
                        </>
                      )}
                    </span>
                  </>
                )}
                <span className="ms-auto flex shrink-0 gap-3 tabular-nums">
                  {s.paused.length > 0 ? (
                    here ? (
                      // No filter narrows the cards to these.
                      <span className="py-1">
                        {t("queue.line.paused", { count: s.paused.length })}
                      </span>
                    ) : (
                      <Button size="xs" variant="outline" onClick={() => onPaused(s.site)}>
                        {t("queue.line.paused", { count: s.paused.length })}
                      </Button>
                    )
                  ) : null}
                  {s.waiting.length > 1 && !coming && found === undefined && !isOpen ? (
                    <Button
                      size="xs"
                      variant="outline"
                      aria-label={t("queue.line.more", { count: s.waiting.length - 1 })}
                      onClick={() => unfold(s.site)}
                    >
                      <span className="@max-lg/list:hidden">
                        {t("queue.line.more", { count: s.waiting.length - 1 })}
                      </span>
                      <span className="@lg/list:hidden">
                        +{formatNumber(lang, s.waiting.length - 1)}
                      </span>
                    </Button>
                  ) : null}
                </span>
              </span>
              {headed ? row(0) : null}
            </div>
          )}
        </div>
        {isOpen || found !== undefined ? (
          <div className="flex flex-col gap-2 px-2 pb-2">
            {rest.length === 0 ? null : (
              <div className="flex flex-col gap-1">
                <span className={cn(quiet, "px-2")}>
                  {found === undefined
                    ? t(isNext ? "queue.line.after" : "queue.line.others")
                    : t("queue.line.found", { count: found.length })}
                </span>
                <ol className="grid grid-cols-[repeat(auto-fill,minmax(min(16rem,100%),1fr))] gap-1">
                  {rest.slice(0, count).map((i) => (
                    <li key={s.waiting[i]!.id} data-key={s.waiting[i]!.id} className="min-w-0">
                      {row(i)}
                    </li>
                  ))}
                </ol>
                {rest.length > count ? (
                  <Button
                    size="sm"
                    variant="outline"
                    className="self-start pointer-coarse:h-11"
                    onClick={() => unfold(s.site, (more ?? 0) + MORE)}
                  >
                    {t("queue.line.showMore")}
                    <span className="text-muted-foreground tabular-nums">
                      {formatNumber(lang, rest.length - count)}
                    </span>
                  </Button>
                ) : null}
              </div>
            )}
            {isOpen && s.gate !== undefined ? (
              <SiteLimits gate={s.gate} holds={holds} first={next?.id} silent={silent} />
            ) : null}
          </div>
        ) : null}
      </li>
    );
  },
  (a, b) =>
    sameSite(a.s, b.s) &&
    (Object.keys(a) as ReadonlyArray<keyof typeof a>).every((k) => k === "s" || a[k] === b[k]),
);

/** Each slot keeps its place: a download that comes takes the one that came free. */
const usePlaces = (running: ReadonlyArray<string>, most: number) => {
  const last = useRef<ReadonlyArray<string | undefined>>([]);
  return useMemo(() => {
    const kept = last.current.map((id) =>
      id !== undefined && running.includes(id) ? id : undefined,
    );
    for (const id of running) {
      if (kept.includes(id)) continue;
      const free = kept.indexOf(undefined);
      if (free < 0) kept.push(id);
      else kept[free] = id;
    }
    while (kept.length < most) kept.push(undefined);
    while (kept.length > most && kept.includes(undefined))
      kept.splice(kept.lastIndexOf(undefined), 1);
    last.current = kept;
    return kept;
  }, [running, most]);
};

const Slots = memo(function Slots({
  running,
  found,
  selected,
  open,
}: {
  running: ReadonlyArray<Queued>;
  /** What Find left, which alone shows then, without the free slots; none while nothing is looked for. */
  found: ReadonlySet<string> | undefined;
  selected: string | undefined;
  open: (id: string) => void;
}) {
  const { t, lang, name } = useWords();
  const edit = useEdit();
  const { most, own } = useSlots();
  const all = usePlaces(
    useMemo(() => running.map((q) => q.id), [running]),
    most ?? 0,
  );
  const places = found === undefined ? all : all.filter((id) => id !== undefined && found.has(id));
  const siteOf = new Map(running.map((q) => [q.id, q.site]));
  const set = (to: number) =>
    void edit([
      {
        ref: { _tag: "setting", key: "slots.network" },
        // At Arroxy's own count it is Automatic again.
        patch: { value: to === own ? null : to },
      },
    ]);
  const title = t("queue.line.allSites");
  return (
    <section
      aria-label={t("queue.group.downloading")}
      className="flex min-w-0 flex-col gap-2 @4xl/list:sticky @4xl/list:top-2 @4xl/list:self-start"
    >
      <div className="flex min-h-9 items-center gap-2 px-1 text-sm">
        <SquareStack className="size-4 text-muted-foreground" aria-hidden />
        <h3 className="font-medium">{title}</h3>
        {most === undefined ? null : (
          <>
            <span className="tabular-nums">
              {t("queue.line.limits.of", {
                used: formatNumber(lang, running.length),
                most: formatNumber(lang, most),
              })}
            </span>
            <span className="ms-auto">
              <Stepper
                what={title}
                less={most > 1 ? () => set(most - 1) : undefined}
                more={() => set(most + 1)}
              />
            </span>
          </>
        )}
      </div>
      {/* In little room a strip of one height, so the sites under it stay in sight and in place. */}
      <ul className="grid auto-cols-[minmax(6rem,1fr)] grid-flow-col gap-2 overflow-x-auto @lg/list:grid-flow-row @lg/list:grid-cols-2 @lg/list:overflow-visible @4xl/list:grid-cols-1">
        {places.map((id, i) =>
          id === undefined ? (
            <li
              key={`free ${i}`}
              className="grid min-h-16 place-items-center rounded-lg border border-dashed text-xs text-muted-foreground"
            >
              {t("queue.line.freeSlot")}
            </li>
          ) : (
            <li key={id} className="min-w-0 rounded-lg border">
              <Running
                id={id}
                title={name.site(siteOf.get(id)!)}
                on={id === selected}
                open={open}
              />
            </li>
          ),
        )}
      </ul>
    </section>
  );
});

const Running = memo(function Running({
  id,
  title,
  on,
  open,
}: {
  id: string;
  title: string;
  on: boolean;
  open: (id: string) => void;
}) {
  const bar = useMemo(
    () => (
      <>
        <bdi className="mb-1.5 block truncate text-xs text-muted-foreground">{title}</bdi>
        <RunningBar id={id} />
      </>
    ),
    [id, title],
  );
  return (
    <Row id={id} on={on} open={open} slot>
      {bar}
    </Row>
  );
});

/** The up and down arrows go from one download to the next, whichever site it is at. */
const onArrows = (e: KeyboardEvent<HTMLElement>) => {
  const by = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
  if (by === 0 || !(e.target instanceof HTMLElement) || !e.target.matches("[data-line-row]"))
    return;
  const rows = [...e.currentTarget.querySelectorAll<HTMLElement>("[data-line-row]")];
  const to = rows[rows.indexOf(e.target) + by];
  if (to === undefined) return;
  e.preventDefault();
  to.focus();
};

/**
 * `needYou`: how many downloads need the person, which this view leaves to
 * Needs you.  `onPick` changes what Downloads is narrowed to, and `onList`
 * shows it as cards for now, the view picked kept.
 */
export function QueueView({
  picked,
  onPick,
  onList,
  selected,
  open,
  needYou,
  coming,
}: {
  picked: Picked;
  onPick: (to: Picked) => void;
  onList: () => void;
  selected: string | undefined;
  open: (id: string) => void;
  needYou: number;
  /** More downloads are still being read, so none are counted yet. */
  coming: boolean;
}) {
  const { t, lang, name } = useWords();
  const go = useGo();
  const all = useQueued();
  const gates = useGates();
  const matches = useMatches(liveMatches(picked));
  const sites = useMemo(
    () =>
      queueSites(all, gates)
        .filter((s) => picked.sites.length === 0 || picked.sites.includes(s.site))
        .toSorted(
          (a, b) =>
            Number(a.site === HERE) - Number(b.site === HERE) ||
            name.site(a.site).localeCompare(name.site(b.site), lang),
        ),
    [all, gates, picked.sites, name, lang],
  );
  const running = useMemo(() => all.filter((q) => q.is === "running" && q.site !== HERE), [all]);
  // Find and a kind leave some of each line; those keep their places in it.
  const narrowed = picked.text !== "" || picked.kinds.length > 0;
  const found = useMemo(
    () =>
      !narrowed || matches === undefined
        ? undefined
        : new Map(
            sites.map((s) => [
              s.site,
              s.waiting.flatMap((q, i) => (matches.ids.has(q.id) ? [i] : [])),
            ]),
          ),
    [narrowed, matches, sites],
  );
  const foundIds = narrowed ? matches?.ids : undefined;
  const { tasks: lists } = useNamedTasks({
    ids: useMemo(() => [...new Set(all.flatMap((q) => q.list ?? []))], [all]),
  });
  // The same names while only the lists' own counts move.
  const kept = useRef<ReadonlyMap<string, string>>(new Map());
  const names = useMemo(() => {
    const now = new Map(lists.map((l) => [String(l.ref.id), l.name]));
    const was = kept.current;
    if (now.size !== was.size || [...now].some(([k, v]) => was.get(k) !== v)) kept.current = now;
    return kept.current;
  }, [lists]);
  const openIds = unfolded.use();

  // What the callbacks read, so that they stay the same and no row is drawn again for them.
  const at = useRef({ open, onPick, onList });
  at.current = { open, onPick, onList };
  const openRow = useCallback((id: string) => at.current.open(id), []);
  const onPaused = useCallback((site: string) => {
    at.current.onPick({ ...everything, chip: "inProgress", sites: [site] });
    at.current.onList();
  }, []);

  // Led here from a download's details: its site unfolds as far as its place, comes into view and
  // is marked a moment.  Details that lie over the queue close first.
  const lead = ledTo.use();
  const covered = useContext(Covered) !== undefined;
  const uncover = useContext(UncoverCtx);
  const [marked, setMarked] = useState<{ readonly site: string; readonly id: string }>();
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (lead === undefined) return;
    if (covered) return uncover();
    const site = sites.find((s) => s.site === lead.site);
    // Whatever narrows the list is taken off first (`useDownloadsList`), which may bring its site.
    if (site === undefined && narrows(picked)) return;
    ledTo.set(undefined);
    if (site === undefined) return;
    const place = site.waiting.findIndex((q) => q.id === lead.id);
    unfold(site.site, Math.max(openIds.get(site.site) ?? 0, place - AFTER));
    setMarked(lead);
  }, [lead, covered, uncover, sites, openIds, picked]);
  useEffect(() => {
    if (marked === undefined) return;
    // A row where it shows: a paused download has none, and its site stands for it.
    const row = document.querySelector(`[data-line-row="${CSS.escape(marked.id)}"]`);
    if (row !== null) row.scrollIntoView({ block: "center" });
    else
      list.current
        ?.querySelector(`[data-line-site="${CSS.escape(marked.site)}"]`)
        ?.scrollIntoView({ block: "start" });
    const ends = setTimeout(() => setMarked(undefined), 2500);
    return () => clearTimeout(ends);
  }, [marked]);

  const waiting = sites.reduce((n, s) => n + s.waiting.length, 0);
  const shown = sites.filter(
    (s) =>
      foundIds === undefined ||
      [...s.waiting, ...s.running, ...s.paused].some((q) => foundIds.has(q.id)),
  );
  return (
    <div className="flex flex-col gap-2 px-4 pb-6" onKeyDown={onArrows}>
      <div className="flex min-h-9 flex-wrap items-center gap-x-4 gap-y-1 px-1 text-sm">
        <h2 className="flex items-center gap-2 text-muted-foreground">
          <Clock className="size-4" aria-hidden />
          {t("queue.group.inLine")}
          {coming ? null : <span className="tabular-nums">{formatNumber(lang, waiting)}</span>}
        </h2>
        {needYou > 0 ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() => onPick({ ...everything, chip: "needsYou" })}
          >
            <Hand className="text-warning" aria-hidden />
            {t("queue.line.needYou", { count: needYou })}
          </Button>
        ) : null}
        <Button
          size="sm"
          variant="outline"
          className="ms-auto"
          aria-label={t("queue.line.allLimits")}
          onClick={() => go("settings", { settings: "speed" })}
        >
          <SlidersHorizontal aria-hidden />
          <span className="@max-lg/list:hidden">{t("queue.line.allLimits")}</span>
        </Button>
      </div>
      <div className="flex flex-col-reverse gap-4 @4xl/list:grid @4xl/list:grid-cols-[minmax(0,1fr)_19rem]">
        <ul ref={list} aria-label={t("queue.group.inLine")} className="flex min-w-0 flex-col gap-2">
          {shown.length === 0 && narrowed ? (
            <li className="px-3 py-6 text-sm text-muted-foreground">
              {picked.text === ""
                ? t("queue.empty.find")
                : t("queue.line.noMatch", { text: picked.text })}
            </li>
          ) : null}
          {shown.map((s) => (
            <Site
              key={s.site}
              s={s}
              coming={coming}
              more={openIds.get(s.site)}
              found={found?.get(s.site)}
              marked={marked?.site === s.site ? marked.id : undefined}
              selected={selected}
              open={openRow}
              names={names}
              onPaused={onPaused}
            />
          ))}
        </ul>
        {coming && all.length === 0 ? null : (
          <Slots running={running} found={foundIds} selected={selected} open={openRow} />
        )}
      </div>
    </div>
  );
}
