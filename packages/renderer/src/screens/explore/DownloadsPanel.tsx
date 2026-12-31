// Downloads beside Explore's page: the list the Downloads screen has, without
// its paste bar and notices, in a panel under Explore's toolbar, so the person
// sees what they add without leaving the site.  What a row opens shows in the
// panel too, with Back in little room (Split).
//
// The page is a native view, drawn above all the window draws and taking every
// press over it.  So the page's view always ends where the panel starts.  Beside
// the site the page is laid out in what is left of the room; over it, it is
// laid out as wide as the room, and what doesn't fit isn't seen.  In a window too
// narrow for both the list covers the page, and the page hides (`usePage`'s
// `covered`).  What the panel opens stays inside it, since a popup over the page
// turns it into a picture.
import {
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useState,
} from "react";
import { PanelLeft, PanelRight } from "lucide-react";
import { usePanelRef } from "react-resizable-panels";
import { Hinted } from "@/components/hint";
import { Covered } from "@/components/cover";
import { UncoverCtx } from "@/view/nav";
import { useMainEdge } from "@/components/main-foot";
import { PopupRoom } from "@/components/portal-container";
import { paneMin, Split, useMoving, useWidth } from "@/components/split";
import { toneIcon } from "@/components/task-bits";
import { Button } from "@/components/ui/button";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { DownloadsList, useDownloadsList } from "@/screens/queue/DownloadsList";
import { useStore } from "@/store";
import { listShows, panelWaits, putPanel, useDownloadsPanel } from "@/view/downloadsPanel";
import { TopArea } from "@/view/topRow";

// Sizes in rem (DESIGN.md, One width for every pane): the panel's usual width,
// where its filters still show with their counts, the least the page keeps beside it, and the
// least that shows of a site it stands over.
const usual = 26;
export const pageMin = 25;
const siteMin = 10;
const rem = (n: number) => `${n}rem`;

/** What the window gives Explore of its Downloads. */
export type OpenDownload = {
  /** The download whose details are open here, and how to open one's or none; `through`: the tasks they step through. */
  readonly selected: string | undefined;
  readonly onSelect: (id: string | undefined, through?: ReadonlyArray<string>) => void;
  /** What a row opened, such as its details, and its accessible name; null while nothing is open. */
  readonly side: ReactNode;
  readonly label: string;
  /** Another pane stands beside the screen, such as feedback: where the panel would then cover the page, it waits until that pane goes. */
  readonly yields: boolean;
  /** Closes that other pane, as its own Close does: the panel was asked for. */
  readonly closeOther: () => void;
};

/** The toolbar's button, on the side the panel stands on: shows and hides it; hidden, it says how many download and how many need the person. */
export function PanelButton({ closeOther }: Pick<OpenDownload, "closeOther">) {
  const s = useStore();
  const x = useText();
  const panel = useDownloadsPanel();
  const open = panel.open === true && !panel.waits;
  // Rows, as the list counts them: a playlist is one; none said until every download is read.
  const running = s.downloadsComing
    ? 0
    : new Set(
        s.tasks
          .filter((t) => t.section === "downloading")
          .map((t) => t.origin[0]?.task ?? t.ref.id),
      ).size;
  // Not Arroxy's own notices, which the panel doesn't show.
  const needs = s.queue.needsPerson.count;
  const what = [
    ...(running > 0 ? [x.t("explore.downloads.running", { count: running })] : []),
    ...(needs > 0 ? [x.t("explore.downloads.needYou", { count: needs })] : []),
  ];
  const hint = open
    ? x.t("explore.downloads.hide")
    : what.length === 0
      ? x.t("explore.downloads.show")
      : x.t("explore.downloads.showWith", {
          what: x.lists({ type: "unit", style: "long" }).format(what),
        });
  const Side = s.prefs.downloadsSide === "right" ? PanelRight : PanelLeft;
  const [Running, Person] = [toneIcon.running, toneIcon.person];
  return (
    <Hinted
      hint={hint}
      render={
        <Button
          size="sm"
          variant={open ? "secondary" : "outline"}
          className={cn("shrink-0 gap-2 tabular-nums", (open || what.length === 0) && "w-8 px-0")}
          aria-label={hint}
          aria-expanded={open}
          onClick={() => {
            if (panel.waits) closeOther();
            putPanel({ open: !open });
          }}
        />
      }
    >
      <Side aria-hidden />
      {open || running === 0 ? null : (
        <span className="flex items-center gap-1" aria-hidden>
          <Running className="size-3.5 text-primary" />
          {x.number(running)}
        </span>
      )}
      {open || needs === 0 ? null : (
        <span className="flex items-center gap-1 text-warning" aria-hidden>
          <Person className="size-3.5" />
          {x.number(needs)}
        </span>
      )}
    </Hinted>
  );
}

/** Whether both fit in `width` rem; unmeasured, before the first layout, counts as fitting. */
const fits = (width: number, least: number) => width === 0 || width >= least + paneMin;

/**
 * The room under Explore's toolbar: the page, and beside it the panel, a line
 * between them that drags. `page` hears whether the panel covers it whole,
 * where both don't fit, and whether it stands over the site, which is then laid
 * out as wide as this room (`data-page-room`); it never remounts as the panel
 * comes, goes or moves.
 */
export function PageAndDownloads({
  page,
  site,
  downloads,
}: {
  page: (covered: boolean, over: boolean) => ReactNode;
  /** The page is a site's: Arroxy's own view of one is the window's, which the panel only stands beside. */
  site: boolean;
  downloads: OpenDownload;
}) {
  const x = useText();
  const s = useStore();
  const { open: wanted, width: kept } = useDownloadsPanel();
  const [ref, width] = useWidth();
  const pane = usePanelRef();
  const over = site && s.prefs.downloadsPosition === "over";
  const least = over ? siteMin : pageMin;
  const waits = downloads.yields && !fits(width, least);
  useLayoutEffect(() => panelWaits(waits), [waits]);
  useLayoutEffect(() => () => panelWaits(true), []);
  const open = wanted === true && !waits;
  const beside = open && fits(width, least);
  const covered = open && !beside;
  // The side is the screen's own, whatever way the language reads.
  const first = (s.prefs.downloadsSide === "left") === (x.dir === "ltr");
  // Drawn once, so a half-made answer in it stays as the window narrows or widens.
  const panel = useMoving();
  const parts = [
    <ResizablePanel
      key="page"
      id="page"
      minSize={beside ? rem(least) : 0}
      className="flex min-w-0"
      inert={covered}
    >
      {page(covered, beside && over)}
    </ResizablePanel>,
    ...(beside
      ? [
          <ResizableHandle
            key="line"
            aria-label={x.t("explore.downloads.resize")}
            title={x.t("split.resizeHint")}
            disableDoubleClick
            onDoubleClick={() => {
              putPanel({ width: undefined });
              pane.current?.resize(rem(usual));
            }}
          />,
          <ResizablePanel
            key="downloads"
            id="downloads"
            panelRef={pane}
            defaultSize={rem(kept ?? usual)}
            minSize={rem(paneMin)}
            groupResizeBehavior="preserve-pixel-size"
            className="flex min-w-0"
          >
            {panel.host}
          </ResizablePanel>,
        ]
      : []),
  ];
  return (
    <div ref={ref} data-page-room className="relative flex min-h-0 min-w-0 flex-1">
      {open ? panel.drawn(<Panel downloads={downloads} atStart={beside && first} />) : null}
      <ResizablePanelGroup
        orientation="horizontal"
        // The page takes the pointer over it, so the half of the line's target on the panel's side
        // has to be enough by itself.
        resizeTargetMinimumSize={{ coarse: 28, fine: 18 }}
        onLayoutChanged={(layout, meta) => {
          const pct = meta.requestedLayout?.["downloads"] ?? layout["downloads"];
          if (meta.isUserInteraction && pct !== undefined)
            putPanel({ width: Math.round(pct * width) / 100 });
        }}
      >
        {first ? parts.toReversed() : parts}
      </ResizablePanelGroup>
      {covered ? (
        <div className="absolute inset-0 z-10 flex bg-background">{panel.host}</div>
      ) : null}
    </div>
  );
}

function Panel({
  downloads: { selected, onSelect, side, label },
  atStart,
}: {
  downloads: OpenDownload;
  /** Stands beside the page at the main area's start. */
  atStart: boolean;
}) {
  const x = useText();
  const [room, setRoom] = useState<HTMLElement | null>(null);
  // Toasts show at the main area's start, where they would cover the list's foot.
  const edge = useMainEdge<HTMLElement>(atStart);
  const ref = useCallback(
    (el: HTMLElement | null) => {
      setRoom(el);
      return el === null ? undefined : edge(el);
    },
    [edge],
  );
  return (
    <aside
      ref={ref}
      data-downloads-panel
      aria-label={x.t("nav.queue")}
      className="flex min-h-0 min-w-0 flex-1 bg-background"
    >
      <TopArea below>
        <PopupRoom.Provider value={room}>
          <Split
            label={label}
            back={x.t("pane.backTo", { screen: x.t("nav.queue") })}
            main={<List selected={selected} onSelect={onSelect} />}
            side={side}
          />
        </PopupRoom.Provider>
      </TopArea>
    </aside>
  );
}

function List({ selected, onSelect }: Pick<OpenDownload, "selected" | "onSelect">) {
  const s = useStore();
  const shows = useDownloadsList({ selected, onSelect });
  // A download's details cover it in the panel's usual width.
  const covered = useContext(Covered) !== undefined;
  const uncover = useCallback(() => onSelect(undefined), [onSelect]);
  useEffect(() => {
    listShows(!covered);
    return () => listShows(false);
  }, [covered]);
  return (
    <UncoverCtx.Provider value={uncover}>
      <div ref={shows.ref} className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto">
        <DownloadsList
          of={shows}
          // Downloads says over its list that the queue is paused, with the way back; here that
          // stands with the rest of what the queue offers.
          actions={s.queue.actions.filter((a) =>
            ["resume_downloads", "resume_all", "pause_downloads"].includes(a.code),
          )}
        />
        {shows.list.dialog}
      </div>
    </UncoverCtx.Provider>
  );
}
