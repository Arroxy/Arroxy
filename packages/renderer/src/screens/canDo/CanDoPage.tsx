// What Arroxy can do: every feature in four groups, the picked one with its
// demonstration (Stage.tsx), what it does in a line or two, and a button to its
// place in Arroxy; and under "And more" the smaller ones, each a button to its
// place alone.  Beside the list where there is room; in less, a feature
// unfolds under its own row.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  AudioLines,
  BedDouble,
  Bot,
  Check,
  ChevronDown,
  ClipboardList,
  Compass,
  Files,
  FolderOpen,
  GraduationCap,
  Keyboard,
  ListVideo,
  type LucideIcon,
  Moon,
  Music,
  NotebookPen,
  Puzzle,
  Scissors,
  ScrollText,
  TextSearch,
} from "lucide-react";
import type { Feature } from "@arroxy/contract/features";
import { CrashGuard } from "@/components/crash-guard";
import { Page } from "@/components/page";
import { Button } from "@/components/ui/button";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { type Task, usePaged, useStore } from "@/store";
import { useExtensionSetting } from "@/view/extension";
import { type At, FOLDERS, type Screen, useGo, useItemPane } from "@/view/nav";
import { Stage } from "./Stage";

/** Every feature in its group, in the order the page lists them. */
const groups = ["ways", "just", "library", "meanwhile", "after"] as const;
const features: Record<
  Feature,
  { readonly in: (typeof groups)[number]; readonly icon: LucideIcon }
> = {
  file: { in: "ways", icon: Files },
  playlist: { in: "ways", icon: ListVideo },
  several_links: { in: "ways", icon: ClipboardList },
  explore: { in: "ways", icon: Compass },
  extension: { in: "ways", icon: Puzzle },
  shortcut: { in: "ways", icon: Keyboard },
  agent: { in: "ways", icon: Bot },
  sound: { in: "just", icon: Music },
  part: { in: "just", icon: Scissors },
  start_time: { in: "meanwhile", icon: Moon },
  sleep: { in: "meanwhile", icon: BedDouble },
  transcript: { in: "after", icon: ScrollText },
  change: { in: "after", icon: AudioLines },
  own_folder: { in: "library", icon: FolderOpen },
  course: { in: "library", icon: GraduationCap },
  note: { in: "library", icon: NotebookPen },
  said: { in: "library", icon: TextSearch },
};
const inGroup = (group: (typeof groups)[number]) =>
  (Object.keys(features) as ReadonlyArray<Feature>).filter((f) => features[f].in === group);

type Way = {
  readonly label: string;
  readonly to: readonly [Screen, At?];
  /** With the person's own folders beside it. */
  readonly folders?: true;
};
const paste: Way = { label: "paste", to: ["queue", { downloads: "box" }] };
const finishedNewest = { _tag: "task", where: { state: ["done"], listTask: false } };
/** The features used on a video already downloaded. */
const onVideo: ReadonlySet<Feature> = new Set(["transcript", "change"]);
/** The video that finished last and is still here, of the newest downloads, which `onVideo`'s open; read only while `wanted`. */
const useLastVideo = (wanted: boolean) => {
  const read = usePaged<Task>(wanted ? finishedNewest : undefined, "ended", 20);
  const when = (t: Task) => (t.state._tag === "done" ? t.state.ended : "");
  let last: Task | undefined;
  for (const t of read?.records ?? []) {
    const { result, summary } = t;
    const video =
      result?.state === "present" &&
      // Only a picture has a height; a file that couldn't be read is judged by what its site said.
      (result.media ? result.media.height !== undefined : summary?.duration !== undefined);
    if (video && (last === undefined || when(last) < when(t))) last = t;
  }
  return last?.ref.id;
};

/** Where a feature's button goes, and its words' key; undefined where only the desktop app has it. */
const wayTo = (feature: Feature, shell: boolean, task: string | undefined): Way | undefined => {
  switch (feature) {
    case "several_links":
      return { label: "several", to: ["queue", { downloads: "several" }] };
    case "explore":
      return shell ? { label: "explore", to: ["explore"] } : undefined;
    case "extension":
      return shell
        ? { label: "extension", to: ["settings", { settings: "extension" }] }
        : undefined;
    case "shortcut":
      return shell ? { label: "shortcut", to: ["settings", { settings: "hotkey" }] } : undefined;
    case "agent":
      return { label: "agents", to: ["agents"] };
    case "sound":
      return { label: "profile", to: ["profiles", { profile: "builtin.audio" }] };
    case "own_folder":
    case "course":
      return { label: "folders", to: ["library"], folders: true };
    case "note":
      return { label: "library", to: ["library"] };
    case "said":
      return { label: "transcripts", to: ["transcripts"] };
    case "sleep":
      return { label: "more", to: ["queue", { downloads: "more" }] };
    case "transcript":
    case "change": {
      if (task === undefined) return paste;
      const at: At = feature === "transcript" ? { task, tab: "transcript" } : { task };
      return { label: "lastVideo", to: ["queue", at] };
    }
    default:
      return paste;
  }
};

/** The smaller features under "And more", each with its place. */
const smaller: ReadonlyArray<{ readonly id: string; readonly to: readonly [Screen, At?] }> = [
  { id: "quality", to: ["settings", { settings: "choice.quality.height" }] },
  { id: "subtitles", to: ["settings", { settings: "choice.subtitles.languages" }] },
  { id: "sponsors", to: ["settings", { settings: "choice.sponsorBlock.mode" }] },
  { id: "signIn", to: ["signIns", { search: true }] },
  { id: "speed", to: ["settings", { settings: "speed" }] },
  { id: "media", to: ["settings", { settings: "choice.libraryType" }] },
  { id: "themes", to: ["settings", { settings: "appearance" }] },
  { id: "command", to: ["settings", { settings: "command" }] },
];

/** `under`: it unfolds under the feature's own row, which says its name. */
function Shown({ feature, under = false }: { feature: Feature; under?: boolean }) {
  const x = useText();
  const s = useStore();
  const go = useGo();
  const pane = useItemPane();
  const lastVideo = useLastVideo(onVideo.has(feature));
  const way = wayTo(feature, s.shell !== undefined, lastVideo);
  // Unfolded low in the window, it moves up as far as it needs to be seen whole.
  const all = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (under) all.current?.scrollIntoView({ block: "nearest" });
  }, [under]);
  return (
    <div ref={all} className="flex min-w-0 scroll-mt-14 scroll-mb-4 flex-col gap-3">
      {/* A loop that fails leaves the words and the button. */}
      <CrashGuard part="canDo.loop" at={feature} row>
        <Stage key={feature} feature={feature} />
      </CrashGuard>
      <div className="flex flex-col gap-1">
        {under ? null : <h2 className="text-base font-semibold">{x.t(`canDo.${feature}.name`)}</h2>}
        <p className="text-sm text-pretty text-muted-foreground">{x.t(`canDo.${feature}.what`)}</p>
      </div>
      {s.queue.usedFeatures?.includes(feature) ? (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Check className="size-4 text-success" aria-hidden /> {x.t("canDo.used")}
        </p>
      ) : null}
      {way ? (
        <Button
          size="sm"
          className="self-start"
          onClick={() => {
            go(...way.to);
            if (way.folders) pane.show(FOLDERS);
          }}
        >
          {x.t(`canDo.go.${way.label}`)}
        </Button>
      ) : (
        <p className="text-xs text-muted-foreground">{x.t("canDo.go.inApp")}</p>
      )}
    </div>
  );
}

function More() {
  const x = useText();
  const s = useStore();
  const go = useGo();
  return (
    <section aria-labelledby="can-do-more" className="flex flex-col gap-2 border-t pt-4">
      <h2 id="can-do-more" className="text-xs font-medium text-muted-foreground">
        {x.t("canDo.more")}
      </h2>
      <div className="flex flex-wrap gap-1.5">
        {smaller
          // The command is put in place by the desktop app alone.
          .filter(({ id }) => id !== "command" || s.shell !== undefined)
          .map(({ id, to }) => (
            <Button key={id} size="xs" variant="outline" onClick={() => go(...to)}>
              {x.t(`canDo.smaller.${id}`)}
            </Button>
          ))}
      </div>
    </section>
  );
}

/** The narrowest page, in rem of its own words, that holds a feature beside the list. */
const BESIDE = 45;

/** `at`: the feature it opens on; the first, beside the list, when none is given. */
export default function CanDoPage({ at }: { at?: Feature | undefined }) {
  const x = useText();
  const page = useRef<HTMLDivElement>(null);
  const [beside, setBeside] = useState<boolean>();
  useLayoutEffect(() => {
    const el = page.current;
    if (!el) return;
    const fit = () =>
      setBeside(el.clientWidth >= BESIDE * parseFloat(getComputedStyle(el).fontSize));
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const [picked, setPicked] = useState<Feature | undefined>(at);
  const shown = picked ?? (beside ? "file" : undefined);
  // The feature it opens on is in sight, whichever way the page is laid out.
  const row = useRef<HTMLButtonElement>(null);
  const placed = beside !== undefined;
  useEffect(() => {
    if (placed && at !== undefined) row.current?.scrollIntoView({ block: "start" });
  }, [placed, at]);
  // What the page showed needs no tip any more.
  const { edit, queue } = useStore();
  // While no store has it, nobody can get it.
  const extension = useExtensionSetting()?.extension !== undefined;
  const told = useRef(new Set<Feature>());
  const tips = queue.usedFeatures !== undefined;
  useEffect(() => {
    if (!tips || shown === undefined || told.current.has(shown)) return;
    told.current.add(shown);
    edit([
      {
        ref: { _tag: "queue" },
        patch: { dismiss: [`tip:${shown}` as (typeof queue.notices)[number]["id"]] },
      },
    ]).catch(() => {});
  }, [edit, shown, tips]);
  return (
    <Page title={x.t("nav.canDo")}>
      <div
        ref={page}
        className={cn(
          "mx-auto flex w-full max-w-5xl px-4 py-5 text-base",
          beside ? "gap-6" : "flex-col gap-5",
        )}
      >
        <nav
          aria-label={x.t("nav.canDo")}
          className={cn("flex flex-col gap-4", beside && "w-60 shrink-0")}
        >
          {groups.map((group) => (
            <section
              key={group}
              aria-labelledby={`can-do-${group}`}
              className="flex flex-col gap-0.5"
            >
              <h2
                id={`can-do-${group}`}
                className="px-2 pb-1 text-xs font-medium text-muted-foreground"
              >
                {x.t(`canDo.group.${group}`)}
              </h2>
              {inGroup(group)
                .filter((f) => f !== "extension" || extension)
                .map((feature) => {
                  const Icon = features[feature].icon;
                  const on = shown === feature;
                  return (
                    <div key={feature} className="flex flex-col">
                      <Button
                        ref={feature === at ? row : undefined}
                        variant="ghost"
                        size="block"
                        aria-current={beside && on ? "true" : undefined}
                        aria-expanded={beside ? undefined : on}
                        onClick={() => setPicked(!beside && on ? undefined : feature)}
                        className={cn(
                          "min-h-9 w-full scroll-mt-2 gap-2.5 rounded-md px-2 py-1.5 text-sm font-normal",
                          on &&
                            "bg-primary/10 font-medium text-primary hover:bg-primary/10 hover:text-primary",
                        )}
                      >
                        <Icon aria-hidden />
                        <span className="min-w-0 flex-1 text-start">
                          {x.t(`canDo.${feature}.name`)}
                        </span>
                        {queue.usedFeatures?.includes(feature) ? (
                          <Check
                            role="img"
                            aria-label={x.t("canDo.used")}
                            className="text-success"
                          />
                        ) : null}
                        {beside ? null : (
                          <ChevronDown
                            aria-hidden
                            className={cn("text-muted-foreground", on && "rotate-180")}
                          />
                        )}
                      </Button>
                      {on && beside === false ? (
                        <div className="px-2 pt-2 pb-4">
                          <Shown feature={feature} under />
                        </div>
                      ) : null}
                    </div>
                  );
                })}
            </section>
          ))}
        </nav>
        <div className="flex min-w-0 flex-1 flex-col gap-6">
          {beside && shown ? <Shown feature={shown} /> : null}
          <More />
        </div>
      </div>
    </Page>
  );
}
