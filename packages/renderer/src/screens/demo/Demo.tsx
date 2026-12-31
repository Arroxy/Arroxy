// What the demonstrations share: first start's (firstStart/DoneDemo.tsx) and
// those of the page "What Arroxy can do" (canDo/).  Each is a loop, stepped by
// a timer, that draws Arroxy's window by its own parts (the sidebar, the add
// bar, the rows), fed a scripted, read-only state, so it changes when they
// do.  No key reaches it and nothing is copied or added; a demonstration whose
// parts ask the core or answer for the person's own downloads stands inside
// `PlayedStore`, which keeps them apart.
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ClipboardList, SlidersHorizontal, X } from "lucide-react";
import { NoCommands } from "@/commands/dispatch";
import { MainFeet } from "@/components/main-foot";
import { Button } from "@/components/ui/button";
import {
  Sidebar,
  SidebarFooter,
  SidebarMenu,
  SidebarProvider,
  SidebarSeparator,
} from "@/components/ui/sidebar";
import { useText } from "@/i18n";
import { useReducedMotion } from "@/lib/reducedMotion";
import { cn } from "@/lib/utils";
import { KeysPill } from "@/screens/firstStart/Rows";
import { AddCard } from "@/screens/queue/AddCard";
import { DownloadTile, PausedItem, RowTile } from "@/screens/queue/AddTiles";
import {
  AddFoot,
  AddFrame,
  boxHint,
  LinkField,
  PasteButton,
  TilesRow,
} from "@/screens/queue/PasteBar";
import { DownloadWith, useWithText } from "@/screens/queue/DownloadWith";
import { PasteSummary } from "@/screens/queue/PasteOfSeveral";
import { JustThisOnce, ProfilePicker } from "@/screens/queue/QuickSettings";
import { ProfileWhy } from "@/screens/queue/SiteProfile";
import { CanDoEntry, ScreensNav, SettingsEntry } from "@/screens/nav/ScreensNav";
import { type Action, type Task, useSearches, useStore } from "@/store";
import { activeProfileOf, downloadHint } from "@/view/profile";
import type { ProfileLine } from "@/view/siteProfile";
import { sidebarWidth } from "@/view/text";
import type { Screen } from "@/view/nav";
import { TopPlace } from "@/view/topRow";
import { made, type Partly } from "./made";

const none = () => undefined;
/** The site of the demonstrations' links. */
export const SITE = "video.example";

/**
 * Where a loop of `length` ms is, in ms, while `going`, and where it stopped
 * while not; `still`, its frame while the system asks for less motion.
 */
export function useLoop(length: number, still: number, going = true) {
  const less = useReducedMotion();
  const [t, setT] = useState(less ? still : 0);
  const at = useRef(0);
  useEffect(() => {
    if (less) return void setT(still);
    if (!going) return;
    const from = performance.now() - at.current;
    const step = setInterval(() => {
      at.current = (performance.now() - from) % length;
      setT(at.current);
    }, 100);
    return () => clearInterval(step);
  }, [less, going, length, still]);
  return t;
}

/** What the core sends of a demonstration's item: the name it gives the download and its summary. */
export type Item = Pick<Task, "name" | "summary"> & Partial<Pick<Task, "item" | "site">>;

/** A task's own fields: its state, steps and result with only what the rows read. */
type Own = Partly<Task>;

/** A task as the core would send it, with only what the rows read. */
export const demoTask = (id: string, item: Item, own: Own): Task =>
  made<Task>({
    ref: { _tag: "task", id },
    origin: [],
    add: "demo",
    input: { _tag: "link", url: item.summary?.link },
    spec: {},
    notices: [],
    actions: [],
    resolved: {},
    steps: [],
    ...item,
    ...own,
  });

/** The core's actions `codes` on the download `id`, as its row and its menu list them. */
const actionsOn = (id: string, codes: ReadonlyArray<NonNullable<Partly<Action>["code"]>>) =>
  codes.map((code) => ({
    code,
    message: String(code),
    ...(code === "remove" ? { deletes: true as const } : {}),
    call: { _tag: "edit" as const, batch: [{ ref: { _tag: "task" as const, id } }] },
  }));

/** `demoTask`, downloading: `share` of `size` bytes here. */
export const downloading = (id: string, item: Item, share: number, size: number, rate: number) =>
  demoTask(id, item, {
    section: "downloading",
    state: { _tag: "active" },
    actions: actionsOn(id, ["pause", "cancel"]),
    steps: [
      {
        kind: "fetch",
        state: "running",
        progress: { done: Math.round(share * size), total: size, rate },
      },
    ],
  });
/**
 * A list as Downloads shows it, one row for all it holds: its own task, with
 * how many of `kids` are done, first; then those still to come.
 */
export const listed = (id: string, item: Item, kids: ReadonlyArray<Task>): ReadonlyArray<Task> => {
  const left = kids.filter((k) => k.state._tag !== "done");
  const downloads = { done: kids.length - left.length, total: kids.length };
  // Its own task ends once it has added its videos, which are what it waits for from then on.
  const head = (now: object) =>
    demoTask(id, item, {
      state: { _tag: "done", ended: new Date().toISOString() },
      downloads: { ...downloads, ...now },
    });
  return left.length === 0
    ? [head({ size: kids.reduce((sum, k) => sum + (k.result?.size ?? 0), 0) })]
    : [
        head({ section: "downloading" }),
        ...left.map((k): Task => ({
          ...k,
          ...made<Pick<Task, "origin">>({ origin: [{ task: id }] }),
        })),
      ];
};
/** `demoTask`, its sound being taken out of a file that is here: `share` of it done. */
export const extracting = (id: string, item: Item, share: number) =>
  demoTask(id, item, {
    section: "downloading",
    state: { _tag: "active" },
    steps: [{ kind: "pass", op: "extract", state: "running", progress: { done: share, total: 1 } }],
  });
/** `demoTask`, just finished. */
export const finished = (id: string, item: Item, size: number, own: Own = {}) =>
  demoTask(id, item, {
    section: "done",
    // Now, by the row's own clock.
    state: { _tag: "done", ended: new Date().toISOString() },
    result: { ref: { _tag: "result", id }, state: "present", size },
    actions: actionsOn(id, ["open_file", "show_folder", "download_again", "remove"]),
    ...own,
  });

/**
 * The width of the window a demonstration draws, in its own pixels, before
 * it is scaled to fit: a small window's, so its parts lay out as they do
 * there, and wider where larger words widen the sidebar, so what stands beside
 * it keeps to one line in every language.
 */
export const useDemoWidth = () => {
  const { prefs } = useStore();
  return Math.max(880, parseFloat(sidebarWidth(prefs.textSize)) * 16 + 660);
};

/** Scales `children`, drawn `width` pixels wide, to the width there is; `scale` says by how much. */
export function Scaled({
  width,
  className,
  onScale,
  children,
}: {
  width: number;
  className?: string;
  onScale?: (scale: number) => void;
  children: ReactNode;
}) {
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
  useLayoutEffect(() => onScale?.(scale), [onScale, scale]);
  return (
    <div ref={ref} className={cn("overflow-hidden", className)}>
      <div style={{ width, zoom: scale }}>{children}</div>
    </div>
  );
}

/**
 * Arroxy's window with its sidebar on `screen`, and `children` beside it.
 * It is as high as its sidebar's entries and the gaps between them, unless
 * `height` says: with none to stand empty, what else first start's last
 * screen says shows below it in the window the app opens with.  What `children` hold is out of the flow, so its height
 * never moves the window's foot.
 */
export function DemoWindow({
  screen,
  height,
  figure,
  children,
}: {
  screen: Screen;
  height?: number;
  /** What the sidebar says of the downloads under way, while there are any. */
  figure?: ReactNode;
  children: ReactNode;
}) {
  const x = useText();
  const { prefs } = useStore();
  return (
    // Its first row isn't the real window's top, nor its foot the toasts'.
    <TopPlace value={undefined}>
      <MainFeet>
        <NoCommands>
          <SidebarProvider
            noSheet
            open
            className="min-h-0"
            style={
              { "--sidebar-width": sidebarWidth(prefs.textSize), height } as React.CSSProperties
            }
          >
            <Sidebar
              side={x.dir === "rtl" ? "right" : "left"}
              collapsible="none"
              aria-label={x.t("app.name")}
              className="gap-3 border-e"
            >
              <ScreensNav screen={screen} at={{}} go={none} needs={0} />
              <SidebarFooter>
                <SidebarMenu>
                  <CanDoEntry active={false} onClick={none} />
                </SidebarMenu>
                <SidebarSeparator />
                {figure}
                <SidebarMenu>
                  <SettingsEntry active={false} onClick={none} />
                </SidebarMenu>
              </SidebarFooter>
            </Sidebar>
            {/* A div where the app's frame has its main: this one is drawn inside a screen's. */}
            <div
              data-slot="sidebar-inset"
              className="relative min-w-0 flex-1"
              // A bar over the real window takes no room in this one.
              style={{ "--under-top": "0px" } as React.CSSProperties}
            >
              <div className="absolute inset-0 flex flex-col overflow-hidden bg-background">
                {children}
              </div>
            </div>
          </SidebarProvider>
        </NoCommands>
      </MainFeet>
    </TopPlace>
  );
}

/** The core's figures of `count` links looked up together, each one download. */
export const figuresOf = (count: number) => ({
  links: count,
  ticked: count,
  lookingUp: 0,
  signIn: 0,
  notAdded: 0,
  downloads: { count, skipped: 0, known: true },
  word: "downloads" as const,
  lists: [],
});

/**
 * The add bar with `link` in its box, being read until its `task`, looked up,
 * comes, or with `several`, looked up together, in the row the bar shows for
 * them, `open` while their pane is.  `narrow`: a side pane takes its room.  `starts`: when its download waits to
 * start.  `profile`: the key of the one links get, in place of the person's
 * own, which a line then says, and `picked` of the one picked for this alone.  What a script points at has a `data-aim`.
 */
export function DemoAddBar({
  link,
  task,
  pasting = false,
  several,
  open = false,
  narrow = false,
  starts,
  profile,
  picked,
}: {
  link?: string | undefined;
  task?: Task | undefined;
  pasting?: boolean;
  several?: ReadonlyArray<Task> | undefined;
  open?: boolean | undefined;
  narrow?: boolean;
  starts?: string | undefined;
  profile?: string | undefined;
  picked?: string | undefined;
}) {
  const x = useText();
  const searching = useSearches();
  const s = useStore();
  const empty = link === undefined;
  const held = !empty || several !== undefined;
  const withText = useWithText();
  const sends = starts === undefined ? {} : { startAt: starts };
  const count = several?.length ?? 0;
  const line: ProfileLine = {
    kind: "one",
    profile: picked ?? profile,
    from: picked === undefined ? "yours" : "download",
    // Where the profile comes from is said once a link gets it.
    sites:
      held && profile !== undefined
        ? [{ key: SITE, profile, from: "yours", links: Math.max(1, count) }]
        : [],
    gets: profile,
    keeps: [`site:${SITE}`, "yours"],
  };
  const title = several ? x.t("add.download", { count, changes: 0 }) : x.t("add.bar.download");
  const download = (
    <div data-aim="download" className="flex min-w-0 flex-1">
      <DownloadTile
        title={title}
        hint={downloadHint(
          x.t,
          activeProfileOf(s.profiles, picked ?? profile ?? s.prefs.activeProfile),
        )}
        main
        idle={!held}
        disabled={!held}
        note={withText(sends)}
        onClick={none}
        more={x.t("add.bar.more", { tile: title })}
        menu={() => (
          <>
            <PausedItem hint={x.t("add.pausedVideoHint")} onClick={none} />
            <DownloadWith value={sends} set={none} />
          </>
        )}
      />
    </div>
  );
  return (
    <AddFrame
      field={
        <LinkField
          readOnly
          tabIndex={-1}
          rows={1}
          value={link ?? ""}
          placeholder={boxHint(x, searching, narrow)}
          onChange={none}
        />
      }
      trailing={
        <>
          {pasting ? <KeysPill keys="Mod+V" /> : null}
          <span data-aim="paste" className="flex">
            {held ? (
              <Button size="icon" variant="ghost">
                <X aria-hidden />
              </Button>
            ) : (
              <PasteButton main onClick={none} />
            )}
          </span>
        </>
      }
    >
      {empty ? null : (
        <AddCard t={task} link={link} kind={undefined} verdict={undefined} show={none} />
      )}
      <TilesRow
        // As in the app: several links have the one Download in their row.
        tiles={several ? null : download}
        profile={
          <ProfilePicker
            tile
            profile={{ line, onPick: none, onSite: none }}
            downloads={1}
            onOpenChange={none}
          />
        }
      />
      <ProfileWhy line={line} onKeep={none} onBack={none} />
      <AddFoot
        once={
          <JustThisOnce
            look="tile"
            values={{}}
            onChange={none}
            resolved={undefined}
            saves={[]}
            downloads={1}
            onAllChoices={none}
          />
        }
      >
        <div data-aim="choose" className="min-w-0">
          <RowTile
            icon={SlidersHorizontal}
            title={x.t("add.bar.chooseFirst")}
            hint={x.t("add.bar.chooseFirstHint")}
            disabled={empty}
          />
        </div>
        <div data-aim="several" className="min-w-0">
          <RowTile
            icon={ClipboardList}
            title={x.t("several.button")}
            hint={x.t(searching ? "several.buttonHint" : "several.links.buttonHint")}
          />
        </div>
      </AddFoot>
      {several ? (
        <PasteSummary
          paste={[]}
          figures={figuresOf(count)}
          rows={several}
          had={new Set()}
          open={open}
          onChoose={none}
          download={download}
        />
      ) : null}
    </AddFrame>
  );
}
