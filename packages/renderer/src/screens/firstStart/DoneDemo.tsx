// What first start's last screen shows of the everyday job: a link selected
// in the address bar of a browser on the video's page (its tab: the site's
// mark and the video's title) and copied, then Arroxy's window as the user
// will see it, scaled down: pasted into the add bar, read, its row arriving
// under Downloading, filling, and on finishing standing under Today.  The
// window is drawn by its own parts, as every demonstration's is
// (demo/Demo.tsx).  The link is a real one, to a film anyone may copy (CC BY),
// so the title and the maker are that video's own and no text to translate; its
// picture is drawn here, and the browser and the sizes are the demo's own.
//
// One 10 s loop, stepped by a timer, only while this screen shows (DESIGN.md,
// Motion); with the system's reduced motion the finished frame alone shows.
import { KeysPill } from "./Rows";
import { YouTubeMark } from "@/components/brand-icons";
import { TopPanel } from "@/components/page";
import { TaskGrid, useTaskList } from "@/components/task-list";
import { useText } from "@/i18n";
import { type Play, PlayedStore } from "@/live/store";
import { pictureOf } from "@/screens/canDo/pictures";
import { made } from "@/screens/demo/made";
import { DownloadsBar } from "@/screens/queue/DownloadsBar";
import {
  DemoAddBar,
  DemoWindow,
  demoTask,
  downloading,
  finished,
  type Item,
  Scaled,
  SITE,
  useDemoWidth,
  useLoop,
} from "@/screens/demo/Demo";
import type { Action } from "@/store";
import { everything } from "@/view/downloads";

const LINK = "https://www.youtube.com/watch?v=aqz-KE-bpKQ";
const TITLE = "Big Buck Bunny 60fps 4K - Official Blender Foundation Short Film";
const BY = "Blender";
const LOOP = 10_000;
/** The frame reduced motion shows: the download finished. */
const FINISHED = 9_500;
const none = () => undefined;

const SIZE = 12_000_000;
const ID = "demo-107";

const VIDEO = made<Item>({
  name: TITLE,
  site: SITE,
  item: { site: SITE, id: "bunny" },
  summary: { link: LINK, title: TITLE, by: BY },
});
/** The window's store with the picture the row asks for. */
const withPicture: Play = {
  store: (s) => ({ ...s, thumbnail: async (item) => pictureOf(item.id) }),
};

/** What the queue offers of every download while it goes. */
const PAUSE = { code: "pause_downloads" } as unknown as Action;

type View = "idle" | "reading" | "pasted" | "list" | "finished";

export function DoneDemo() {
  const x = useText();
  const t = useLoop(LOOP, FINISHED);
  const width = useDemoWidth();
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
  const lookedUp = demoTask(ID, VIDEO, {
    state: { _tag: "active", wait: { _tag: "looked_up" } },
  });
  const over = shown === "finished";
  const rows =
    shown === "list"
      ? [downloading(ID, VIDEO, ratio, SIZE, 2_400_000)]
      : over
        ? [finished(ID, VIDEO, SIZE)]
        : [];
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
    <PlayedStore play={withPicture}>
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
                {TITLE}
              </span>
            </span>
          </div>
          <div className="relative flex items-center bg-background px-3 py-1.5">
            <span className="flex-1 truncate rounded-md bg-muted px-2.5 py-1 text-xs text-muted-foreground">
              <span
                className={
                  selected ? "rounded-sm bg-primary text-primary-foreground" : "rounded-sm"
                }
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
        <Scaled width={width} className="rounded-xl border bg-background shadow-sm">
          <DemoWindow screen="queue">
            <TopPanel title={x.t("nav.queue")}>
              <DemoAddBar
                link={shown === "reading" || shown === "pasted" ? LINK : undefined}
                task={shown === "pasted" ? lookedUp : undefined}
                pasting={pasting}
              />
            </TopPanel>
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
          </DemoWindow>
        </Scaled>
      </div>
    </PlayedStore>
  );
}
