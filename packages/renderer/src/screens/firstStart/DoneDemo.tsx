// What first start's last screen shows of the everyday job: a link selected
// in the address bar of a browser on the video's page (its tab: the site's
// mark and the video's title) and copied, then Arroxy's window as the user
// will see it, scaled down: pasted into the add bar, read, its row arriving
// under Downloading, filling, and on finishing standing under Today.  The
// window is drawn by its own parts (the sidebar, the add bar, the chips, the
// rows), fed a scripted, read-only state, so it changes when they do: nothing
// is sent to the core but what the sidebar reads, no key reaches it, and
// nothing is copied or added.  The browser, the link, the title and the sizes
// are the demo's own.
//
// One 10 s loop, stepped by a timer, only while this screen shows (DESIGN.md,
// Motion); with the system's reduced motion the finished frame alone shows.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { KeysPill } from "./Rows";
import { NoCommands } from "@/commands/dispatch";
import { YouTubeMark } from "@/components/brand-icons";
import { ScreenBar } from "@/components/page";
import { TaskGrid, useTaskList } from "@/components/task-list";
import {
  Sidebar,
  SidebarFooter,
  SidebarMenu,
  SidebarProvider,
  SidebarSeparator,
} from "@/components/ui/sidebar";
import { useReducedMotion } from "@/lib/reducedMotion";
import { activeProfileOf, downloadHint } from "@/view/profile";
import { useText } from "@/i18n";
import { ClipboardList, SlidersHorizontal } from "lucide-react";
import { AddFoot, AddFrame, LinkField, PasteButton, TilesRow } from "@/screens/queue/PasteBar";
import { AddCard } from "@/screens/queue/AddCard";
import { DownloadTile, RowTile } from "@/screens/queue/AddTiles";
import { QuickSettings } from "@/screens/queue/QuickSettings";
import { DownloadsBar } from "@/screens/queue/DownloadsBar";
import { ScreensNav, SettingsEntry } from "@/screens/nav/ScreensNav";
import { type Action, type Task, useStore } from "@/store";
import { everything } from "@/view/downloads";
import { profileLine } from "@/view/siteProfile";
import { sidebarWidth } from "@/view/text";

const LINK = "https://www.youtube.com/watch?v=0e3GPea1Tyg";
const LOOP = 10_000;
/** The frame reduced motion shows: the download finished. */
const FINISHED = 9_500;
const none = () => undefined;

/** Where the loop is, in ms; the last frame while the system asks for less motion. */
function useScript() {
  const still = useReducedMotion();
  const [t, setT] = useState(still ? FINISHED : 0);
  useEffect(() => {
    if (still) return void setT(FINISHED);
    const from = performance.now();
    const step = setInterval(() => setT((performance.now() - from) % LOOP), 100);
    return () => clearInterval(step);
  }, [still]);
  return t;
}

/** What the core sends of the demo's video: the name it gives the download and its summary. */
type Video = Pick<Task, "name" | "summary">;

/**
 * A task's own fields: only a task's keys, and a section the core sends.
 * Its state, steps and result keep only what the rows read.
 */
type Own = { readonly [K in keyof Task]?: unknown } & Pick<Partial<Task>, "section">;

/** A task as the core would send it, with only what the rows read. */
const task = (video: Video, own: Own): Task =>
  ({
    ref: { _tag: "task", id: "demo-107", key: "demo-107" },
    origin: [],
    add: "demo",
    input: { _tag: "link", url: LINK },
    notices: [],
    actions: [],
    resolved: {},
    steps: [],
    ...video,
    ...own,
  }) as unknown as Task;

const SIZE = 12_000_000;

/**
 * The width of the window the demonstration draws, in its own pixels, before
 * it is scaled to fit: a small window's, so its parts lay out as they do
 * there, and wider where larger words widen the sidebar, so the chips beside
 * it keep to one line in every language.  It is as high as its sidebar's
 * entries and the gaps between them, which leaves room for the one download
 * beside them and none to stand empty: what else Done says has to show below
 * it in the window the app opens with.
 */
const widthOf = (sidebar: string) => Math.max(880, parseFloat(sidebar) * 16 + 660);

/** What the queue offers of every download while it goes. */
const PAUSE = { code: "pause_downloads" } as unknown as Action;

/** The scale that fits `width` to the width of the element `ref` holds. */
function useFit(width: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => setScale(el.clientWidth / width);
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(el);
    return () => watch.disconnect();
  }, [width]);
  return [ref, scale] as const;
}

type View = "idle" | "reading" | "pasted" | "list" | "finished";

export function DoneDemo() {
  const x = useText();
  const s = useStore();
  const t = useScript();
  const sidebar = sidebarWidth(s.prefs.textSize);
  const width = widthOf(sidebar);
  const [fit, scale] = useFit(width);
  const title = x.t("firstStart.demo.title");
  const video: Video = {
    name: title,
    summary: { link: LINK, title, by: x.t("firstStart.demo.by") },
  };
  // The link in the address bar is selected, then copied.
  const selected = t >= 700 && t < 1_900;
  const copying = t >= 1_000 && t < 1_900;
  const pasting = t >= 2_200 && t < 3_000;
  const shown: View =
    t < 2_500
      ? "idle"
      : t < 3_500
        ? "reading"
        : t < 5_000
          ? "pasted"
          : t < 8_600
            ? "list"
            : "finished";
  const ratio = Math.min(1, Math.max(0.02, (t - 5_100) / 3_500));
  const lookedUp = task(video, {
    state: { _tag: "active", wait: { _tag: "looked_up" } },
  });
  const downloading = task(video, {
    section: "downloading",
    state: { _tag: "active" },
    steps: [
      {
        kind: "fetch",
        state: "running",
        progress: { done: Math.round(ratio * SIZE), total: SIZE, rate: 2_400_000 },
      },
    ],
  });
  const over = shown === "finished";
  const finished = task(video, {
    section: "done",
    // Now, by the row's own clock.
    state: { _tag: "done", ended: new Date().toISOString() },
    result: { ref: { _tag: "result", id: "demo-107" }, state: "present", size: SIZE },
  });
  const rows = shown === "list" ? [downloading] : over ? [finished] : [];
  const list = useTaskList({
    groups: rows.length
      ? [
          over
            ? { key: "today", label: x.t("done.today"), tasks: rows, finished: true, byDay: true }
            : { key: "downloading", label: x.t("queue.group.downloading"), tasks: rows, count: 1 },
        ]
      : [],
    all: rows,
    selected: undefined,
    onSelect: none,
  });
  return (
    <div className="flex w-full flex-col gap-5" aria-hidden inert>
      {/* The browser the link is copied from: its tab on the video's page and its address bar, left to right in every language, as an address reads. */}
      <div className="flex flex-col overflow-hidden rounded-xl border bg-muted/50" dir="ltr">
        <div className="flex items-end gap-2 px-3 pt-2">
          <span className="mb-2.5 size-2.5 rounded-full bg-muted-foreground/25" />
          <span className="mb-2.5 size-2.5 rounded-full bg-muted-foreground/25" />
          <span className="mb-2.5 size-2.5 rounded-full bg-muted-foreground/25" />
          <span className="ms-2 flex max-w-72 min-w-0 items-center gap-2 rounded-t-lg border border-b-0 bg-background px-3 py-1.5 text-xs">
            <YouTubeMark className="size-4 shrink-0 text-muted-foreground" />
            <span className="truncate" dir="auto">
              {title}
            </span>
          </span>
        </div>
        <div className="relative flex items-center bg-background px-3 py-1.5">
          <span className="flex-1 truncate rounded-md bg-muted px-2.5 py-1 text-xs text-muted-foreground">
            <span
              className={selected ? "rounded-sm bg-primary text-primary-foreground" : "rounded-sm"}
            >
              {LINK}
            </span>
          </span>
          {copying ? (
            <span className="absolute end-4 top-1/2 -translate-y-1/2">
              <KeysPill keys="Mod+C" />
            </span>
          ) : null}
        </div>
      </div>
      {/* Arroxy's window, scaled to the column's width. */}
      <div ref={fit} className="overflow-hidden rounded-xl border bg-background shadow-sm">
        <div style={{ width, zoom: scale }}>
          <NoCommands>
            <SidebarProvider
              noSheet
              open
              className="min-h-0"
              style={{ "--sidebar-width": sidebar } as React.CSSProperties}
            >
              <Sidebar
                side={x.dir === "rtl" ? "right" : "left"}
                collapsible="none"
                aria-label={x.t("app.name")}
                className="gap-3 border-e"
              >
                <ScreensNav screen="queue" at={{}} go={none} needs={0} />
                <SidebarFooter>
                  <SidebarSeparator />
                  <SidebarMenu>
                    <SettingsEntry active={false} onClick={none} />
                  </SidebarMenu>
                </SidebarFooter>
              </Sidebar>
              {/* A div where the app's frame has its main: this one is drawn inside first start's.
                  Out of the flow, so the steps, each of its own height, never move the window's foot. */}
              <div data-slot="sidebar-inset" className="relative min-w-0 flex-1">
                <div className="absolute inset-0 flex flex-col overflow-hidden bg-background">
                  <ScreenBar title={x.t("nav.queue")} />
                  <AddFrame
                    field={
                      <LinkField
                        readOnly
                        tabIndex={-1}
                        rows={1}
                        value={shown === "reading" || shown === "pasted" ? LINK : ""}
                        placeholder={x.t("add.placeholder")}
                        onChange={none}
                      />
                    }
                    trailing={
                      <>
                        {pasting ? <KeysPill keys="Mod+V" /> : null}
                        <PasteButton onClick={none} />
                      </>
                    }
                  >
                    {shown === "reading" || shown === "pasted" ? (
                      <AddCard
                        t={shown === "pasted" ? lookedUp : undefined}
                        link={LINK}
                        kind={undefined}
                        verdict={undefined}
                        show={() => {}}
                      />
                    ) : null}
                    <TilesRow
                      tiles={
                        <DownloadTile
                          title={x.t("add.bar.download")}
                          hint={downloadHint(
                            x.t,
                            activeProfileOf(s.profiles, s.prefs.activeProfile),
                          )}
                          main
                          disabled={shown !== "reading" && shown !== "pasted"}
                          onClick={none}
                          more={x.t("add.bar.more", { tile: x.t("add.bar.download") })}
                          menu={() => null}
                        />
                      }
                      profile={
                        <QuickSettings
                          card
                          saving={false}
                          values={{}}
                          onChange={none}
                          resolved={undefined}
                          folders={1}
                          saves={[]}
                          downloads={1}
                          profile={{
                            line: profileLine([]),
                            onPick: none,
                            onBack: none,
                            onKeep: none,
                            onSite: none,
                          }}
                          onAllChoices={none}
                          onPicker={none}
                        />
                      }
                    />
                    <AddFoot>
                      <RowTile
                        icon={SlidersHorizontal}
                        title={x.t("add.bar.chooseFirst")}
                        hint={x.t("add.bar.chooseFirstHint")}
                        disabled={shown !== "reading" && shown !== "pasted"}
                      />
                      <RowTile
                        icon={ClipboardList}
                        title={x.t("several.button")}
                        hint={x.t("several.buttonHint")}
                      />
                    </AddFoot>
                  </AddFrame>
                  <DownloadsBar
                    picked={everything}
                    onPick={none}
                    find=""
                    onFind={none}
                    counts={{
                      all: rows.length,
                      needsYou: 0,
                      inProgress: over ? 0 : rows.length,
                      finished: over ? 1 : 0,
                      cancelled: 0,
                    }}
                    toCome={{ tasks: [], lists: [] }}
                    sort="ended"
                    onSort={none}
                    sorts
                    actions={[PAUSE]}
                    run={none}
                  />
                  {rows.length > 0 ? <TaskGrid list={list} label={x.t("queue.label")} /> : null}
                </div>
              </div>
            </SidebarProvider>
          </NoCommands>
        </div>
      </div>
    </div>
  );
}
