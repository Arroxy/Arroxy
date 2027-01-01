// The Library's filters, as the lines of a column: one tree of kinds, each
// with the parts it has, then the person's own folders, whether a transcript
// is there, the site and the time, which narrow what the tree has picked; and
// what was taken out, at the foot.  A group with nothing to choose between is
// left out.  Each line counts what it would leave, the rest as it is picked.
import {
  BookOpen,
  Captions,
  Clapperboard,
  Disc3,
  Diamond,
  EyeOff,
  FileText,
  Folder,
  FolderCog,
  FolderPlus,
  FolderSync,
  GraduationCap,
  Heart,
  Image,
  Import,
  Layers,
  ListMusic,
  ListVideo,
  MicVocal,
  type LucideIcon,
  Music,
  Music2,
  Package,
  Play,
  Podcast,
  ScrollText,
  Shapes,
  SquarePlay,
  Tv,
  Users,
} from "lucide-react";
import { useState } from "react";
import {
  type ComingLine,
  type FilterLine,
  type FilterLines,
  filterLine,
  LockedLine,
} from "@/components/filter-column";
import { Hinted } from "@/components/hint";
import { Button } from "@/components/ui/button";
import { SiteMark } from "@/components/wait-picture/SiteMark";
import { useText } from "@/i18n";
import { type OwnFolder, useCounts, useOwnFolders } from "@/store";
import {
  type Chip,
  everything,
  kinds,
  listGroups,
  type Part,
  pick,
  type Picked,
  type Said,
  shownBy,
  type TreeCounts,
  underChips,
  withSpan,
} from "@/view/libraryEntries";
import { FOLDERS, useItemPane } from "@/view/nav";
import { folderTitle, syncable, useFolderActs, useOwnFoldersOn } from "@/view/ownFolders";
import { type Span, spans } from "@/view/span";

const chipIcon: Readonly<Record<Chip, LucideIcon>> = {
  media: Shapes,
  videos: SquarePlay,
  music: Music,
  podcasts: Podcast,
  shows: Tv,
  films: Clapperboard,
  courses: GraduationCap,
  books: BookOpen,
  pictures: Image,
  documents: FileText,
  files: Package,
};
const partIcon: Readonly<Record<Part, LucideIcon>> = {
  single: Diamond,
  lists: Layers,
  playlist: ListVideo,
  album: Disc3,
  channel: Users,
};
/** The parts a kind is told apart by; one not here has none. */
const partsOf: Partial<Record<Chip, ReadonlyArray<Part>>> = {
  media: ["single", "lists"],
  videos: ["single", ...listGroups],
  music: ["single", "album", "playlist", "channel"],
};
const iconOf = (chip: Chip, part: Part | undefined): LucideIcon =>
  part === undefined
    ? chipIcon[chip]
    : chip === "videos" && part === "single"
      ? Play
      : chip === "music" && part === "single"
        ? Music2
        : chip === "music" && part === "playlist"
          ? ListMusic
          : partIcon[part];

/** What a part of a kind is called. */
const usePartName = () => {
  const x = useText();
  return (chip: Chip, part: Part) =>
    x.t(
      part !== "single"
        ? `library.column.${part}`
        : chip === "videos"
          ? "library.column.videos"
          : chip === "music"
            ? "library.column.songs"
            : "library.column.single",
    );
};
/** What is picked, in a few words: the kind or its part, then what narrows it. */
export const usePickedName = (nameOf: (site: string) => string) => {
  const x = useText();
  const partName = usePartName();
  return (p: Picked): string =>
    [
      p.takenOut ? x.t("library.takenOut") : undefined,
      p.takenOut && p.chip === "media" ? undefined : x.t(`library.chip.${p.chip}`),
      p.part && partName(p.chip, p.part),
      p.folder?.name,
      p.by?.name,
      ...p.sites.map(nameOf),
      p.said && x.t(p.said === "kept" ? "library.column.kept" : "library.column.noneLong"),
      p.span === "any" ? undefined : x.t(`done.span.${p.span}`),
    ]
      .filter((s) => s !== undefined)
      .join(" · ");
};

/** How many sites show before the rest are asked for. */
const SITES = 8;

/**
 * The column's groups under `picked`, `counts` being the tree's; none while nothing is there to narrow.
 * `settled`: the picks whose first rows are there, by which the slower groups count, so that
 * they never hold the rows up.
 */
export function useColumnLines(
  picked: Picked,
  counts: TreeCounts | undefined,
  nameOf: (site: string) => string,
  settled: Picked | undefined,
): ReadonlyArray<FilterLines> {
  const x = useText();
  const partName = usePartName();
  const [allSites, setAllSites] = useState(false);
  const said = useCounts(settled && shownBy({ ...settled, said: undefined }), "transcriptWithin");
  const sites = useCounts(settled && shownBy({ ...settled, sites: [], folder: undefined }), "site");
  const folders = useFolderLines(picked, settled);
  const all = counts?.media?.all ?? 0;

  const line = (chip: Chip, part: Part | undefined, count: number): FilterLine => {
    const Icon = iconOf(chip, part);
    return {
      key: part === undefined ? chip : `${chip} ${part}`,
      label: part === undefined ? x.t(`library.chip.${chip}`) : partName(chip, part),
      count,
      icon: <Icon aria-hidden />,
      inner: part !== undefined,
    };
  };
  const tree = (["media", ...kinds, "files"] as const).flatMap(
    (chip): (FilterLine | ComingLine)[] => {
      const c = counts?.[chip];
      const on = picked.chip === chip;
      if (chip !== "media" && !c?.all && !on) return [];
      const has = (partsOf[chip] ?? []).filter(
        (part) => c?.parts[part] || (on && picked.part === part),
      );
      return [
        line(chip, undefined, c?.all ?? 0),
        // One part is the whole of it, which its own line says.
        ...(has.length > 1 || (on && picked.part !== undefined)
          ? has.map((part) => line(chip, part, c?.parts[part] ?? 0))
          : []),
        ...(chip === "music"
          ? [{ coming: "artists", icon: <MicVocal aria-hidden />, inner: true } as const]
          : []),
      ];
    },
  );

  const saidOf = (key: Said) => said?.find((g) => g.key["transcriptWithin"] === key)?.count ?? 0;
  // The person's own files are of their folders, which stand above.
  const from = (sites ?? [])
    .map((g) => ({ key: g.key["site"]!, count: g.count }))
    .filter((s) => s.key !== "folder");
  for (const key of picked.sites)
    if (!from.some((s) => s.key === key)) from.push({ key, count: 0 });
  const shownSites = allSites ? from : from.slice(0, SITES);
  const away = from.filter((s) => picked.sites.includes(s.key) && !shownSites.includes(s));

  return [
    ...(tree.length > 1 || picked.chip !== "media"
      ? [
          {
            key: "what",
            label: x.t("library.column.what"),
            lines: tree,
            picked: [picked.chip, picked.part].filter(Boolean).join(" "),
            // One is always picked: pressed again, a line goes back to everything.
            onPick: (to: string | undefined) => {
              const [chip = "media", part] = (to ?? "media").split(" ");
              pick({ chip: chip as Chip, part: part as Part | undefined });
            },
          },
        ]
      : []),
    ...(all > 0
      ? [
          {
            key: "collections",
            label: x.t("library.column.collections"),
            lines: [{ coming: "favourites", icon: <Heart aria-hidden /> } as const],
            picked: undefined,
            onPick: () => {},
          },
        ]
      : []),
    ...folders,
    ...(picked.said !== undefined || (saidOf("kept") > 0 && saidOf("none") > 0)
      ? [
          {
            key: "said",
            label: x.t("library.column.said"),
            lines: [
              {
                key: "kept",
                label: x.t("library.column.kept"),
                count: saidOf("kept"),
                icon: <ScrollText aria-hidden />,
              },
              {
                key: "none",
                label: x.t("library.column.none"),
                count: saidOf("none"),
                icon: <Captions aria-hidden />,
              },
            ],
            picked: picked.said,
            onPick: (to: string | undefined) => pick({ said: to as Said | undefined }),
          },
        ]
      : []),
    ...(from.length > 1 || picked.sites.length > 0
      ? [
          {
            key: "site",
            label: x.t("queue.filterSite"),
            lines: [...shownSites, ...away].map((s) => ({
              key: s.key,
              label: nameOf(s.key),
              count: s.count,
              icon: (
                <svg viewBox="-45 -45 90 90" aria-hidden className="dark:[&_text]:fill-foreground">
                  <SiteMark site={s.key} name={nameOf(s.key)} lang={x.lang} />
                </svg>
              ),
            })),
            picked: picked.sites[0],
            onPick: (to: string | undefined) =>
              pick({ sites: to === undefined ? [] : [to], folder: undefined }),
            under:
              from.length > SITES && !allSites ? (
                <Button variant="ghost" className={filterLine} onClick={() => setAllSites(true)}>
                  {x.t("library.column.allSites", { count: from.length })}
                </Button>
              ) : undefined,
          },
        ]
      : []),
    ...(all > 0 || picked.span !== "any"
      ? [
          {
            key: "when",
            label: x.t("library.when"),
            lines: spans.map((v) => ({ key: v, label: x.t(`done.span.${v}`) })),
            picked: picked.span,
            onPick: (to: string | undefined) =>
              pick(withSpan(picked, (to ?? "any") as Span, new Date())),
          },
        ]
      : []),
  ];
}

/** The person's own folders, with Sync and the way to add one; nothing where this core has none. */
function useFolderLines(picked: Picked, settled: Picked | undefined): ReadonlyArray<FilterLines> {
  const x = useText();
  const on = useOwnFoldersOn();
  const folders = useOwnFolders();
  const acts = useFolderActs();
  const pane = useItemPane();
  if (!on || folders === undefined) return [];
  return [
    {
      key: "folders",
      label: x.t("library.folders.yours"),
      lines: folders.map((f) => ({
        key: f.ref.id,
        label: folderTitle(f),
        icon: <Folder aria-hidden />,
        counts: (
          <Counted
            of={settled && shownBy({ ...settled, sites: [], folder: folderOf(folders, f.ref.id) })}
          />
        ),
      })),
      picked: picked.folder?.id,
      onPick: (id) => pick({ folder: folderOf(folders, id), sites: [] }),
      beside:
        folders.length === 0 ? undefined : (
          <>
            <Hinted
              hint={x.t("library.folders.sync")}
              render={
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={x.t("library.folders.sync")}
                  disabled={syncable(folders).length === 0}
                  onClick={() => void acts.sync(folders)}
                />
              }
            >
              <FolderSync aria-hidden />
            </Hinted>
            <Hinted
              hint={x.t("library.folders.manage")}
              render={
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={x.t("library.folders.manage")}
                  aria-pressed={pane.shown === FOLDERS}
                  onClick={() => pane.show(pane.shown === FOLDERS ? undefined : FOLDERS)}
                />
              }
            >
              <FolderCog aria-hidden />
            </Hinted>
          </>
        ),
      under: (
        <>
          <Button
            variant="ghost"
            className={`${filterLine} font-normal text-muted-foreground`}
            onClick={() => void acts.add()}
          >
            <FolderPlus aria-hidden />
            {x.t("library.folders.add")}
          </Button>
          <LockedLine line={{ coming: "fromOtherApps", icon: <Import aria-hidden /> }} />
        </>
      ),
    },
  ];
}
const folderOf = (folders: ReadonlyArray<OwnFolder>, id: string | undefined) => {
  const f = folders.find((k) => k.ref.id === id);
  return f && { id: f.ref.id, name: folderTitle(f) };
};

/** How many things `of` holds. */
export const useTotal = (of: object | undefined) =>
  useCounts(of, "isList")?.reduce((n, g) => n + g.count, 0);
function Counted({ of }: { of: object | undefined }) {
  const x = useText();
  const n = useTotal(of);
  return n === undefined ? null : x.number(n);
}

const out = underChips({ ...everything, takenOut: true });
/** The way to what was taken out, and back; nothing while nothing was. */
export function TakenOutLine({ picked }: { picked: Picked }) {
  const x = useText();
  const count = useTotal(out) ?? 0;
  if (count === 0 && !picked.takenOut) return null;
  return (
    <Button
      variant="ghost"
      aria-pressed={picked.takenOut}
      className={`${filterLine} shrink-0 font-normal text-muted-foreground aria-pressed:bg-primary/10 aria-pressed:font-medium aria-pressed:text-primary`}
      onClick={() => pick({ ...everything, takenOut: !picked.takenOut })}
    >
      <EyeOff aria-hidden />
      <span className="min-w-0 flex-1">{x.t("library.takenOut")}</span>
      <span className="text-xs text-muted-foreground tabular-nums">{x.number(count)}</span>
    </Button>
  );
}
