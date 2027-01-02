// Plays one feature's loop: what its script (scenes.tsx) says stands on the
// stage, drawn by the app's own parts, and the pointer that goes to what the
// script names.  It plays only while it is in view; with the system's reduced
// motion its telling moment stands still.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, Moon, MousePointer2 } from "lucide-react";
import type { Feature } from "@arroxy/contract/features";
import { ofHotkey, usableHotkey } from "@/commands/keys";
import { TopPanel } from "@/components/page";
import { TopBarPlace, TopBarSlot } from "@/components/top-bar";
import { SleepCountdown } from "@/components/sleep-bar";
import { TaskGrid, useTaskList } from "@/components/task-list";
import { Drawn, DRAWN_HOVER, DRAWN_OPEN, mayPress } from "@/components/drawn-popups";
import { useText } from "@/i18n";
import { useReducedMotion } from "@/lib/reducedMotion";
import { useSeen } from "@/lib/seen";
import { cn } from "@/lib/utils";
import { type Play, PlayedStore } from "@/live/store";
import {
  DemoAddBar,
  DemoWindow,
  demoTask,
  downloading,
  extracting,
  finished,
  type Item,
  listed,
  Scaled,
  SITE,
  useDemoWidth,
  useLoop,
} from "@/screens/demo/Demo";
import { QueueFigure } from "@/screens/nav/QueueFigure";
import { DownloadsBar } from "@/screens/queue/DownloadsBar";
import { NoDownloads } from "@/screens/queue/DownloadsList";
import {
  type Action,
  type Passage,
  type Plan,
  type Profile,
  type Queue,
  type Store,
  type Task,
  useStore,
} from "@/store";
import type { Draft } from "@/view/choices";
import { everything } from "@/view/downloads";
import { sidebarWidth } from "@/view/text";
import { ExplorePage } from "./ExplorePage";
import { LibraryPages } from "./LibraryPages";
import { plannedOf, resultOf, Side } from "./panes";
import { made } from "@/screens/demo/made";
import { pictureOf } from "./pictures";
import { type Aim, type Frame, nextTwo, type Row, scenes, type Thing } from "./scenes";

const none = () => undefined;
/** How tall Arroxy's window is, in its own pixels: alone, and under another app's. */
const TALL = 620;
const SHORT = 460;
/** What the main area takes beside a side pane, and the pane, as the app's own (components/split.tsx). */
const BESIDE = 400;

/** A built-in profile as Arroxy ships it, in the pickers under its own name; the user's own as they are. */
const asShipped = (p: Profile): Profile => {
  if (p.builtIn === undefined) return p;
  const { name: _, ...spec } = p.spec;
  return { ...p, spec, state: "active" };
};
/** One of the queue's actions as the core offers it. */
const offer = (code: "pause_downloads" | "sleep_when_done" | "dont_sleep") =>
  made<Action>({ code, message: code });

/** A made-up video's words, a paragraph each few seconds, as the core serves a transcript. */
const passagesOf = (lines: ReadonlyArray<string>): ReadonlyArray<Passage> =>
  lines.map((text, i) =>
    made<Passage>({ _tag: "passage", at: 4_000 + i * 19_000, end: 20_000 + i * 19_000, text }),
  );
const matching = (all: ReadonlyArray<Passage>, word: string) =>
  all.flatMap((p) => {
    const from = p.text.toLowerCase().indexOf(word.toLowerCase());
    return from < 0 ? [] : [{ ...p, matches: [{ from, to: from + word.length }] }];
  });

const taskOf = ({ id, link, title, by, size, length, art, sort, videos }: Thing) => ({
  id: `can-do-${id}`,
  item: made<Item>({
    name: title,
    ...(art ? { site: SITE, item: { site: SITE, id: art } } : {}),
    summary: {
      link,
      title,
      ...(by ? { by } : {}),
      ...(length === undefined || videos !== undefined ? {} : { duration: length }),
      ...(sort ? { sort, size } : {}),
      ...(videos === undefined
        ? {}
        : { list: { total: videos, kind: "playlist", entryWord: "videos" } }),
    },
  }),
});
const lookedUp = (of: Thing) => {
  const { id, item } = taskOf(of);
  return demoTask(id, item, {
    state: {
      _tag: "active",
      wait: { _tag: "looked_up" },
      question: { opened: "can-do", prompts: [], actions: [] },
    },
  });
};
/** The part a draft answer holds, of the call whose plan is asked. */
const partOf = (of: unknown) =>
  (
    of as {
      readonly batch?: ReadonlyArray<{ readonly patch?: { readonly choices?: Draft } }>;
    }
  ).batch?.[0]?.patch?.choices?.["section.range"] as Parameters<typeof plannedOf>[1];

/** When what was there before the loop finished. */
const before = () => new Date(Date.now() - 25 * 60_000).toISOString();
const doneOf = (of: Thing) => rowOf({ of, at: "done" });
const rowsOf = (row: Row): ReadonlyArray<Task> => {
  if (row.videos === undefined) return [rowOf(row)];
  const { id, item } = taskOf(row.of);
  return listed(id, item, row.videos.map(rowOf));
};
const rowOf = ({ of, at, runs, ended = runs ? undefined : before() }: Row): Task => {
  const { id, item } = taskOf(of);
  if (at === "done")
    return finished(id, item, of.size, ended ? { state: { _tag: "done", ended } } : {});
  if (at !== "waits" && of.made) return extracting(id, item, at);
  if (at !== "waits") return downloading(id, item, at, of.size, of.size / 5);
  return demoTask(id, item, {
    section: "inLine",
    state: {
      _tag: "queued",
      wait: { _tag: "held", hold: { code: "starts_at", message: "", params: { at: nextTwo() } } },
    },
  });
};

function Rows({
  rows,
  sleepsAfter,
  wide,
  selected,
  pasted,
}: {
  rows: ReadonlyArray<Row>;
  sleepsAfter: boolean;
  /** There is room for the table, so the bar offers it. */
  wide: boolean;
  /** The one whose details are open. */
  selected: string | undefined;
  /** How many links are on the paste bar, as `NoDownloads` has it. */
  pasted: number | undefined;
}) {
  const x = useText();
  // The loop's computer can sleep, whatever this one can.
  const { whenDoneUnavailable: _, ...queue } = useStore().queue;
  const of = (is: (at: Row["at"]) => boolean) =>
    rows.filter((r) => is(r.at)).flatMap((r) => rowsOf(r));
  const going = of((at) => typeof at === "number");
  const waits = of((at) => at === "waits");
  const done = of((at) => at === "done");
  // A list still going is one row, which its own task heads and its videos fill.
  const lists = going
    .filter((t) => t.downloads !== undefined)
    .map((head) => ({
      id: head.ref.id,
      section: "downloading" as const,
      tasks: going.filter((t) => t.origin[0]?.task === head.ref.id),
    }));
  const running = going.filter((t) => t.downloads === undefined);
  const count = running.filter((t) => t.origin.length === 0).length + lists.length;
  const groups = [
    {
      key: "downloading",
      label: x.t("queue.group.downloading"),
      tasks: running,
      lists,
      count,
    },
    { key: "inLine", label: x.t("queue.group.inLine"), tasks: waits, count: waits.length },
    { key: "today", label: x.t("done.today"), tasks: done, finished: true, byDay: true },
  ].filter((g) => g.tasks.length > 0);
  const list = useTaskList({
    groups,
    all: [...going, ...waits, ...done],
    selected,
    onSelect: none,
    drawn: true,
  });
  return (
    <>
      <div data-aim="filters">
        <DownloadsBar
          picked={everything}
          onPick={none}
          find=""
          onFind={none}
          counts={{
            all: count + waits.length + done.length,
            needsYou: 0,
            inProgress: count + waits.length,
            finished: done.length,
            cancelled: 0,
          }}
          toCome={{ tasks: [], lists: [] }}
          sort="ended"
          onSort={none}
          sorts
          onView={wide ? none : undefined}
          onClear={none}
          actions={count > 0 ? [offer("pause_downloads")] : []}
          queue={{
            ...queue,
            actions: [offer(sleepsAfter ? "dont_sleep" : "sleep_when_done")],
          }}
          run={none}
        />
      </div>
      <div data-aim="list" className="@container/list flex min-h-0 flex-1 flex-col overflow-hidden">
        {rows.length > 0 ? (
          <TaskGrid list={list} label={x.t("queue.label")} />
        ) : (
          <NoDownloads picked={everything} refused={false} pasted={pasted} quiet={false} />
        )}
      </div>
    </>
  );
}

/** What the sidebar says of `rows`, those this loop downloaded, while any still does. */
function Figure({ rows }: { rows: ReadonlyArray<Row> }) {
  const { queue } = useStore();
  const ran = rows.filter((r) => r.runs && !r.of.made);
  if (!ran.some((r) => typeof r.at === "number")) return null;
  const sum = (of: (r: Row) => number) => Math.round(ran.reduce((all, r) => all + of(r), 0));
  const progress = {
    done: sum((r) => r.of.size * (typeof r.at === "number" ? r.at : 1)),
    total: sum((r) => r.of.size),
    unit: "bytes" as const,
  };
  return (
    <QueueFigure
      queue={{
        ...queue,
        ...made<Queue>({ want: "go", waiting: undefined, unsized: undefined, progress }),
      }}
    />
  );
}

/** Where an element stands on the stage, in the stage's pixels. */
type Place = {
  readonly start: number;
  readonly end: number;
  readonly y: number;
  readonly h: number;
};
/** What `aim` names on the stage, as it stands now. */
const found = (stage: HTMLElement | null, aim: Aim | undefined): Element | undefined => {
  if (aim === undefined) return undefined;
  if (typeof aim === "string") return stage?.querySelector(aim) ?? undefined;
  const says = (el: Element) => [el.getAttribute("aria-label"), el.textContent?.trim()];
  return [
    ...(stage?.querySelectorAll(
      `${aim.in} :is(button, [data-slot=dropdown-menu-item], [data-slot=dropdown-menu-checkbox-item])`,
    ) ?? []),
  ].find((el) => says(el).includes(aim.says));
};
/** Where what `aim` names stands, looked for again on each frame, as what it names may have just come. */
function usePlace(stage: React.RefObject<HTMLElement | null>, aim: Aim | undefined, now: unknown) {
  const [place, setPlace] = useState<Place>();
  useLayoutEffect(() => {
    const el = stage.current;
    const at = found(el, aim)?.getBoundingClientRect();
    if (!el || !at || at.width === 0) return;
    const on = el.getBoundingClientRect();
    const next = {
      start: at.left - on.left,
      end: at.right - on.left,
      y: at.top - on.top,
      h: at.height,
    };
    setPlace((was) =>
      was && Object.entries(next).every(([k, v]) => was[k as keyof Place] === v) ? was : next,
    );
  }, [stage, aim, now]);
  return aim === undefined ? undefined : place;
}

/** Another app's menu, open under `at`. */
function OthersMenu({
  menu,
  at,
  scale,
}: {
  menu: NonNullable<Frame["menu"]>;
  at: Place;
  scale: number;
}) {
  return (
    <div
      data-aim="menu"
      className="absolute z-20 w-56 rounded-lg bg-popover p-1 text-sm text-popover-foreground shadow-lg ring-1 ring-foreground/5 dark:ring-foreground/20"
      style={{ left: at.start / scale, top: (at.y + at.h) / scale + 4 }}
    >
      {menu.items.map(({ icon: Icon, name, opens, apart }, i) => (
        <span
          key={name}
          {...(i === menu.on ? { "data-on": "" } : {})}
          className={cn(
            "relative flex min-h-7 items-center gap-2 rounded-md px-2 py-1.5",
            apart &&
              "mt-2 before:absolute before:inset-x-0 before:-top-1 before:border-t before:border-border",
            i === menu.on && "bg-accent text-accent-foreground",
          )}
        >
          {Icon ? <Icon className="size-4 shrink-0" /> : <span className="size-4 shrink-0" />}
          <span className="flex-1">{name}</span>
          {opens ? <ChevronRight className="size-4 shrink-0 rtl:rotate-180" /> : null}
        </span>
      ))}
    </div>
  );
}

/** How many frames running may miss what the script names, as it may come a moment after. */
const LOST_AFTER = 4;
/**
 * Does on the stage what the script says a person does there: presses open
 * the button of `open` and shut any other, and marks what the pointer is on.
 * While the person has a menu or a popover open, it waits.  For the test that
 * plays every loop (test/screens/canDo.test.ts), the stage says in `data-lost`
 * the first it can't find, which the app has moved or renamed, and in
 * `data-played` that `t` has come round.
 */
function useHand(stage: React.RefObject<HTMLElement | null>, { open, aim }: Frame, t: number) {
  const missed = useRef(0);
  const last = useRef(t);
  useLayoutEffect(() => {
    const el = stage.current;
    if (!el) return;
    if (t < last.current) el.dataset["played"] = "";
    last.current = t;
    if (!mayPress()) return;
    const button = found(el, open);
    for (const other of el.querySelectorAll<HTMLElement>(`[${DRAWN_OPEN}]`))
      if (other !== button) other.click();
    if (button instanceof HTMLElement && !button.hasAttribute(DRAWN_OPEN)) button.click();
    const at = found(el, aim);
    for (const was of el.querySelectorAll(`[${DRAWN_HOVER}]`))
      if (was !== at) was.removeAttribute(DRAWN_HOVER);
    at?.setAttribute(DRAWN_HOVER, "");
    const lost = [open && !button ? open : undefined, aim && !at ? aim : undefined].filter(
      (it) => it !== undefined,
    );
    missed.current = lost.length > 0 ? missed.current + 1 : 0;
    if (missed.current >= LOST_AFTER) el.dataset["lost"] ??= JSON.stringify(lost);
  });
}

/** The loop of `feature`. */
export function Stage({ feature }: { feature: Feature }) {
  const x = useText();
  const stage = useRef<HTMLDivElement>(null);
  const { length, still, beside = false, play } = scenes[feature];
  const t = useLoop(length, still, useSeen(stage));
  const { prefs, profiles } = useStore();
  const { hotkey } = prefs;
  const f = play(
    t,
    x,
    hotkey !== undefined && usableHotkey(hotkey) ? ofHotkey(hotkey) : "Mod+Shift+D",
  );
  // With a side pane, the least the app needs to show it beside Downloads.
  const width = Math.max(
    useDemoWidth(),
    beside ? parseFloat(sidebarWidth(prefs.textSize)) * 16 + 2 * BESIDE : 0,
  );
  const [scale, setScale] = useState(0);
  const [looks, look] = useState(0);
  const under = usePlace(stage, f.menu?.under, t + scale);
  // Its item is there only once the menu is, which stands where `under` was found.
  const pointer = usePlace(stage, f.aim, `${t} ${looks} ${scale} ${under?.start} ${under?.y}`);
  useHand(stage, f, t);
  const [popups, setPopups] = useState<HTMLElement | null>(null);
  const drawn = useMemo(() => ({ layer: popups, scale }), [popups, scale]);
  // The still frame has no next one in which to find what has just opened.
  const less = useReducedMotion();
  useEffect(() => {
    const el = stage.current;
    if (!less || !el) return;
    const watch = new MutationObserver(() => look((n) => n + 1));
    watch.observe(el, { childList: true, subtree: true });
    return () => watch.disconnect();
  }, [less]);
  // The words of the loops' transcript, which its find reads.
  const lines = [1, 2, 3, 4, 5].map((n) => x.t(`canDo.play.line${n}`)).join("\n");
  // What the open question is about, whose answers the core would plan.
  const asked = useRef<Thing>(undefined);
  asked.current = f.pane?.shows === "choose" ? f.pane.of : undefined;
  const keyOf = (code: string) => profiles.find((p) => p.builtIn === code)?.ref.key;
  const usual = keyOf("1080p");
  const quick = keyOf("audio");
  const played = useMemo<Play>(() => {
    const words = passagesOf(lines.split("\n"));
    return {
      store: (s: Store): Store => ({
        ...s,
        tasks: [],
        // The built-ins, and which stand on the add bar, as Arroxy ships them: the scripts name them so, whatever the person made of theirs.
        profiles: s.profiles.map(asShipped),
        prefs: {
          ...s.prefs,
          ...(usual === undefined ? {} : { activeProfile: usual }),
          quickProfiles: quick === undefined ? [] : [quick],
        },
        thumbnail: async (item) => pictureOf(item.id),
        getResult: async (id) => resultOf(id, x.lang),
        plan: async (p) =>
          made<Plan>({
            planned: [
              asked.current
                ? plannedOf(asked.current, partOf(p.of))
                : { outcome: "copy", choices: {}, offer: "task" },
            ],
            inputs: ("inputs" in p.of ? p.of.inputs : []).map((input) => ({
              input,
              site: "url" in input ? new URL(input.url).hostname : SITE,
              names: "item",
            })),
          }),
      }),
      call: (method, payload) => {
        if (method !== "find") return undefined;
        const { where } = (payload as { of: { where: { text?: string } } }).of;
        return { records: where.text === undefined ? words : matching(words, where.text) };
      },
    };
  }, [lines, x.lang, usual, quick]);
  const rows = f.rows ?? [];
  const picked = f.profile && keyOf(f.profile);
  const box = f.box;
  const queue = (
    <TopBarPlace>
      <TopPanel title={x.t("nav.queue")}>
        <DemoAddBar
          link={box?.link}
          task={box && lookedUp(box)}
          several={f.several?.map(lookedUp)}
          open={f.pane?.shows === "pasted"}
          narrow={f.pane !== undefined}
          starts={f.starts}
          profile={usual}
          picked={picked}
        />
      </TopPanel>
      <TopBarSlot />
      {f.sleeps ? <SleepCountdown seconds={f.sleeps} cancel={{}} /> : null}
      <Rows
        rows={rows}
        sleepsAfter={f.sleepsAfter ?? false}
        wide={f.pane === undefined}
        pasted={box ? 1 : (f.several?.length ?? 0)}
        selected={f.pane && "opens" in f.pane ? `can-do-${f.pane.of.id}` : undefined}
      />
    </TopBarPlace>
  );
  return (
    <div
      ref={stage}
      aria-hidden
      inert
      className="relative w-full overflow-hidden rounded-xl border bg-muted/40"
    >
      <PlayedStore play={played}>
        <Scaled width={width + 24} onScale={setScale}>
          <div className="relative">
            <Drawn.Provider value={drawn}>
              <div className="flex flex-col gap-3 p-3">
                {f.above ? (
                  <div className="overflow-hidden rounded-xl border bg-background">
                    <div className="flex items-center gap-2 border-b bg-muted/60 px-3 py-2">
                      {[0, 1, 2].map((i) => (
                        <span key={i} className="size-2.5 rounded-full bg-muted-foreground/25" />
                      ))}
                      <span className="ms-2 flex-1 truncate rounded-md bg-background px-2.5 py-1 text-xs text-muted-foreground">
                        {f.above.name}
                      </span>
                    </div>
                    {f.above.body}
                  </div>
                ) : null}
                <div className="relative overflow-hidden rounded-xl border bg-background">
                  <DemoWindow
                    screen={
                      f.page
                        ? "explore"
                        : f.library === undefined
                          ? "queue"
                          : f.library.shows === "transcripts"
                            ? "transcripts"
                            : "library"
                    }
                    height={f.above ? SHORT : TALL}
                    figure={<Figure rows={rows} />}
                  >
                    {f.library ? (
                      <div data-aim="main" className="flex min-h-0 flex-1 flex-col">
                        <LibraryPages page={f.library} />
                      </div>
                    ) : f.page ? (
                      <ExplorePage
                        {...f.page}
                        downloads={
                          <Rows
                            rows={rows}
                            sleepsAfter={false}
                            wide={false}
                            selected={undefined}
                            pasted={undefined}
                          />
                        }
                      />
                    ) : (
                      <div className="flex min-h-0 flex-1">
                        <div className="flex min-w-0 flex-1 flex-col">{queue}</div>
                        {f.pane ? (
                          <div
                            data-aim="pane"
                            data-ground="panel"
                            className="flex shrink-0 flex-col border-s bg-background"
                            style={{ width: BESIDE }}
                          >
                            <Side pane={f.pane} lookedUp={lookedUp} done={doneOf} />
                          </div>
                        ) : null}
                      </div>
                    )}
                  </DemoWindow>
                  {f.night === undefined ? null : (
                    <div className="absolute inset-0 z-20 bg-black/45">
                      <span className="absolute end-6 bottom-6 flex items-center gap-2 rounded-full border bg-popover px-3 py-1.5 text-base font-medium text-popover-foreground tabular-nums shadow">
                        <Moon className="size-4" />
                        {f.night}
                      </span>
                    </div>
                  )}
                  {f.sleeps === 0 ? (
                    <div className="absolute inset-0 z-20 grid place-items-center bg-black">
                      <Moon className="size-10 text-white/60" />
                    </div>
                  ) : null}
                </div>
              </div>
              {f.menu && under ? <OthersMenu menu={f.menu} at={under} scale={scale} /> : null}
              <div
                ref={setPopups}
                data-aim="popups"
                className="pointer-events-none absolute inset-0 z-20"
              />
            </Drawn.Provider>
          </div>
        </Scaled>
      </PlayedStore>
      {pointer ? (
        <MousePointer2
          className={cn(
            "pointer-events-none absolute z-30 size-5 fill-foreground stroke-background transition-[left,top,scale] ease-out",
            // Pressed, it holds what it drags; else it is on its way.
            f.press ? "duration-100" : "duration-500",
          )}
          style={{
            left: (pointer.start + pointer.end) / 2,
            top: pointer.y + Math.min(pointer.h * 0.45, 30),
            scale: f.press ? "0.75" : "1",
          }}
        />
      ) : null}
    </div>
  );
}
