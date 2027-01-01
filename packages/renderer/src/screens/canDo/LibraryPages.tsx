// The Library and Transcripts as their loops show them.  The screens
// themselves go by what the whole window shares, such as what is picked and
// what plays, which a loop must not touch, so each is put together here from
// the same parts, in the same order.
import type { ReactNode } from "react";
import {
  ArrowLeft,
  CircleCheck,
  Clapperboard,
  Folder,
  FolderPlus,
  LayoutGrid,
  Maximize,
  Pause,
  RotateCcw,
  RotateCw,
  Search,
} from "lucide-react";
import { type FilterLines, FilterColumn, filterLine } from "@/components/filter-column";
import { Pane } from "@/components/pane";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { made } from "@/screens/demo/made";
import { SITE } from "@/screens/demo/Demo";
import { Picture } from "@/screens/library/bits";
import { FolderRow } from "@/screens/library/FoldersPane";
import { PlayedBar, PlayLine } from "@/screens/playing/PlayOn";
import { NoteSign } from "@/screens/playing/Notes";
import { TextCard } from "@/screens/transcripts/list/TextCard";
import { Control, onPicture } from "@/screens/transcripts/room/Controls";
import type { LibraryItem, OwnFolder, Result } from "@/store";
import { useFolderActs } from "@/view/ownFolders";
import { pictureOf } from "./pictures";
import { lineAt, type Thing } from "./scenes";

const none = () => undefined;

/** A folder of the person's own, as the loop has it now. */
export type FolderNow = {
  readonly name: string;
  readonly files: number;
  readonly reads: boolean;
  readonly course: boolean;
};
/** What stands in the page beside the sidebar. */
export type LibraryPage =
  | {
      readonly shows: "library";
      readonly things: ReadonlyArray<Thing>;
      /** A course among them, by its name. */
      readonly course?: string | undefined;
      readonly folder?: FolderNow | undefined;
      /** The computer's own window, where a folder is picked. */
      readonly picks?: string | undefined;
      readonly folders: boolean;
    }
  | {
      readonly shows: "course";
      readonly name: string;
      readonly lessons: ReadonlyArray<Thing>;
      /** Which of them plays, and how far it is, 0 to 1. */
      readonly plays?: { readonly at: number; readonly far: number; readonly paused?: boolean };
      /** What is typed of a note, and whether it is saved. */
      readonly note?:
        | { readonly text: string; readonly saved: boolean; readonly at: number }
        | undefined;
    }
  | {
      readonly shows: "transcripts";
      readonly typed: string;
      readonly found: ReadonlyArray<{
        readonly of: Thing;
        readonly lines: ReadonlyArray<{ readonly at: number; readonly text: string }>;
      }>;
      /** The one opened, and the line it is at. */
      readonly open?: {
        readonly of: Thing;
        readonly lines: ReadonlyArray<string>;
        readonly at: number;
      };
    };

const itemOf = (of: Thing) =>
  made<LibraryItem>({
    _tag: "item",
    ref: { _tag: "item", site: SITE, id: of.id },
    revision: "can-do",
    message: of.title,
    catalog: of.by ? { uploader: of.by } : {},
    actions: [],
    results: [],
    library: { chip: "videos", shown: "entry", ...(of.length ? { length: of.length } : {}) },
  });

const folderOf = ({ name, files, reads, course }: FolderNow) =>
  made<OwnFolder>({
    _tag: "own_folder",
    ref: { _tag: "own_folder", id: "can-do" },
    message: name,
    path: `~/${name}`,
    driveAway: false,
    state: reads ? "looking" : "idle",
    synced: new Date().toISOString(),
    lastSync: { seen: files, new: files, changed: 0, gone: 0 },
    files,
    toRead: 0,
    subtitlesToRead: 0,
    notFound: 0,
    unreadable: 0,
    ...(course ? { courses: [{ path: "", item: { site: "folder", id: "can-do" } }] } : {}),
    actions:
      reads || course
        ? []
        : [
            {
              code: "make_course" as const,
              message: "make_course",
              call: { _tag: "edit" as const, batch: [] },
            },
          ],
  });

const Bar = ({ children }: { children: ReactNode }) => (
  <div className="flex min-h-12 shrink-0 items-center gap-2 border-b px-3">{children}</div>
);
const Side = ({ children }: { children: ReactNode }) => (
  <div data-aim="pane" data-ground="panel" className="flex w-100 shrink-0 flex-col border-s">
    {children}
  </div>
);

function Tiles({ things, course }: { things: ReadonlyArray<Thing>; course: string | undefined }) {
  const x = useText();
  return (
    <div className="grid grid-cols-2 gap-3 p-3">
      {things.map((v) => (
        <span key={v.id} className="flex min-w-0 flex-col gap-1">
          <Picture
            item={{ site: SITE, id: v.id }}
            chip="videos"
            corner={v.title === course ? undefined : x.length(v.length ?? 0)}
            className="aspect-video w-full"
          />
          <span className="truncate text-sm font-medium">
            <bdi>{v.title}</bdi>
          </span>
          {v.title === course ? (
            <span className="text-xs text-muted-foreground">{x.t("library.sort.course")}</span>
          ) : null}
        </span>
      ))}
    </div>
  );
}

/** The computer's own window that asks for a folder. */
const PickFolder = ({ name }: { name: string }) => {
  const x = useText();
  return (
    <div className="absolute inset-0 z-10 grid place-items-center bg-black/40">
      <div className="w-96 overflow-hidden rounded-xl border bg-popover shadow-lg">
        <p className="border-b bg-muted/60 px-4 py-2 text-center text-sm font-medium">
          {x.t("library.folders.pick")}
        </p>
        <div className="p-3">
          <span
            data-aim="web"
            className="flex items-center gap-2 rounded-md px-3 py-2 text-sm data-hover:bg-primary/15"
          >
            <Folder className="size-5 text-primary" />
            <bdi>{name}</bdi>
          </span>
        </div>
      </div>
    </div>
  );
};

function LibraryHome({
  things,
  course,
  folder,
  picks,
  folders,
}: Extract<LibraryPage, { shows: "library" }>) {
  const x = useText();
  const acts = useFolderActs();
  const line = (key: string, label: string, icon: ReactNode, count: number) => ({
    key,
    label,
    icon,
    count,
  });
  const groups: ReadonlyArray<FilterLines> = [
    {
      key: "what",
      label: x.t("library.column.what"),
      lines: [
        line("media", x.t("library.chip.media"), <LayoutGrid aria-hidden />, things.length),
        line("videos", x.t("library.chip.videos"), <Clapperboard aria-hidden />, things.length),
      ],
      picked: "media",
      onPick: none,
    },
    {
      key: "folders",
      label: x.t("library.folders.yours"),
      lines: folder ? [line("own", folder.name, <Folder aria-hidden />, folder.files)] : [],
      picked: undefined,
      onPick: none,
      under: (
        <Button variant="ghost" className={cn(filterLine, "font-normal text-muted-foreground")}>
          <FolderPlus aria-hidden />
          {x.t("library.folders.add")}
        </Button>
      ),
    },
  ];
  return (
    <>
      <Bar>
        <span className="font-semibold">{x.t("nav.library")}</span>
      </Bar>
      <div className="relative flex min-h-0 flex-1">
        {folders ? null : <FilterColumn groups={groups} className="w-52 shrink-0 border-e" />}
        <div className="min-w-0 flex-1 overflow-hidden">
          <Tiles things={things} course={course} />
        </div>
        {folders && folder ? (
          <Side>
            <Pane
              title={x.t("library.folders.title")}
              context={x.t("library.folders.promise")}
              closeLabel={x.t("library.folders.close")}
              onClose={none}
            >
              <ul className="p-2">
                <FolderRow
                  folder={folderOf(folder)}
                  acts={acts}
                  onTakeOut={none}
                  onForget={none}
                  onClose={none}
                />
              </ul>
            </Pane>
          </Side>
        ) : null}
        {picks === undefined ? null : <PickFolder name={picks} />}
      </div>
    </>
  );
}

/** A video with the player's controls over its foot. */
function Player({ of, far, paused = false }: { of: Thing; far: number; paused?: boolean }) {
  const x = useText();
  const at = (of.length ?? 0) * far;
  return (
    <div className="relative shrink-0 overflow-hidden rounded-lg bg-black">
      <img src={pictureOf(of.id)} alt="" className="aspect-video w-full object-cover" />
      <div className="absolute inset-x-0 bottom-0 flex flex-col bg-linear-to-t from-black/90 to-black/0 px-2 pt-6 pb-1.5 text-white">
        <span className="flex items-center gap-2 px-1 text-xs tabular-nums">
          {x.length(at)}
          <span className="h-1 flex-1 overflow-hidden rounded-full bg-white/30">
            <span className="block h-full bg-primary" style={{ width: `${far * 100}%` }} />
          </span>
          {x.length(of.length ?? 0)}
        </span>
        <div className="flex items-center gap-0.5">
          <Control
            label={x.t(paused ? "playing.play" : "explore.watch.pause")}
            className={onPicture}
            onClick={none}
          >
            {paused ? <PlaySign /> : <Pause aria-hidden className="fill-current" />}
          </Control>
          <RotateCcw aria-hidden className="mx-2 size-4" />
          <RotateCw aria-hidden className="mx-2 size-4" />
          <span className="flex-1" />
          <Control label={x.t("playing.note")} className={onPicture} onClick={none}>
            <NoteSign aria-hidden />
          </Control>
          <Maximize aria-hidden className="mx-2 size-4" />
        </div>
      </div>
    </div>
  );
}
const PlaySign = () => (
  <svg viewBox="0 0 24 24" aria-hidden className="fill-current">
    <path d="M7 4l13 8-13 8z" />
  </svg>
);

function Note({ of, at, text, saved }: { of: Thing; at: number; text: string; saved: boolean }) {
  const x = useText();
  const time = <span className="text-xs text-primary tabular-nums">{x.moment(at)}</span>;
  if (saved)
    return (
      <div className="flex flex-col gap-1">
        <h3 className="text-xs text-muted-foreground">{x.t("playing.notes")}</h3>
        <div className="flex items-start gap-3 rounded-lg border px-3 py-2 text-sm">
          {time}
          <bdi className="min-w-0 flex-1">{text}</bdi>
          <img src={pictureOf(of.id)} alt="" className="aspect-video w-16 rounded object-cover" />
        </div>
      </div>
    );
  return (
    <div className="flex gap-3 rounded-lg border p-3">
      {time}
      <div className="flex min-w-0 flex-1 flex-col gap-2 text-sm">
        <span className="min-h-5">
          {text === "" ? (
            <span className="text-muted-foreground">{x.t("playing.notePlaceholder")}</span>
          ) : (
            <bdi>{text}</bdi>
          )}
        </span>
        <div className="flex items-center justify-end gap-2">
          <Label row className="me-auto text-xs">
            <Checkbox checked />
            {x.t("playing.noteWithPicture")}
          </Label>
          <Button size="sm">{x.t("playing.noteSave")}</Button>
        </div>
      </div>
    </div>
  );
}

function Course({ name, lessons, plays, note }: Extract<LibraryPage, { shows: "course" }>) {
  const x = useText();
  const on = plays && lessons[plays.at];
  const played = plays?.at ?? 0;
  return (
    <>
      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
          <Bar>
            <ArrowLeft aria-hidden className="size-4 text-primary rtl:-scale-x-100" />
            <bdi className="min-w-0 flex-1 truncate font-semibold">{name}</bdi>
            <Button size="sm">
              <PlaySign />
              {x.t("playing.play")}
            </Button>
          </Bar>
          <div className="flex items-center gap-3 p-3">
            <Picture
              item={{ site: SITE, id: lessons[0]!.id }}
              chip="videos"
              className="h-14 w-25"
            />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">
                {x.t("library.things", { count: lessons.length, word: "lessons" })}
              </p>
              <PlayedBar of={{ played, of: lessons.length, left: 0 }} className="mt-1.5 max-w-80" />
            </div>
          </div>
          <div className="flex flex-col gap-1 px-2">
            {lessons.map((l, i) => (
              <div
                key={l.id}
                className={cn(
                  "flex items-center gap-3 rounded-md px-2 py-1.5 text-sm",
                  l === on && "bg-primary/15 ring-1 ring-primary/40 ring-inset",
                )}
              >
                <span className="w-4 text-end text-xs text-muted-foreground">
                  {x.number(i + 1)}
                </span>
                <Picture item={{ site: SITE, id: l.id }} chip="videos" className="h-9 w-16" />
                <bdi className="min-w-0 flex-1 truncate font-medium">{l.title}</bdi>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {x.length(l.length ?? 0)}
                </span>
                {i < played ? <CircleCheck aria-hidden className="size-4 text-primary" /> : null}
                <PlayLine item={itemOf(l)} onPlay={none} className="ms-0" />
              </div>
            ))}
          </div>
        </div>
        {plays && on ? (
          <Side>
            <Pane title={on.title} closeLabel={x.t("library.pane.close")} onClose={none}>
              <div className="flex flex-col gap-3 p-3">
                <Player of={on} far={plays.far} paused={plays.paused === true} />
                {note ? <Note of={on} {...note} at={(on.length ?? 0) * note.at} /> : null}
              </div>
            </Pane>
          </Side>
        ) : null}
      </div>
    </>
  );
}

function Transcripts({ typed, found, open }: Extract<LibraryPage, { shows: "transcripts" }>) {
  const x = useText();
  if (open)
    return (
      <>
        <Bar>
          <ArrowLeft aria-hidden className="size-4 text-primary rtl:-scale-x-100" />
          <bdi className="truncate font-semibold">{open.of.title}</bdi>
        </Bar>
        <div className="flex gap-4 p-4">
          <ol className="flex min-w-0 flex-1 flex-col gap-1 text-sm">
            {open.lines.map((l, i) => (
              <li
                key={l}
                className={cn(
                  "flex items-baseline gap-3 rounded-md px-2 py-1.5",
                  i === open.at && "bg-primary/15",
                )}
              >
                <span className="text-xs text-primary tabular-nums">{x.moment(lineAt(i))}</span>
                <bdi>{l}</bdi>
              </li>
            ))}
          </ol>
          <div className="w-80">
            <Player of={open.of} far={lineAt(open.at) / (open.of.length ?? 1)} />
          </div>
        </div>
      </>
    );
  return (
    <div className="flex flex-col gap-4 p-5">
      <p className="text-2xl font-semibold">{x.t("nav.transcripts")}</p>
      <div className="relative">
        <Search
          aria-hidden
          className="pointer-events-none absolute start-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          readOnly
          data-aim="search"
          value={typed}
          placeholder={x.t("transcripts.search")}
          className="h-11 ps-10 text-base"
        />
      </div>
      <div className="grid grid-cols-2 gap-3">
        {found.map(({ of, lines }) => {
          const ref = { _tag: "result" as const, id: of.id };
          return (
            <TextCard
              key={of.id}
              item={made<LibraryItem>({
                ...itemOf(of),
                said: [
                  {
                    result: ref,
                    hits: {
                      count: lines.length,
                      top: lines.map(({ at, text }) => {
                        const from = text.toLowerCase().indexOf(typed.toLowerCase());
                        return {
                          at,
                          text,
                          matches: from < 0 ? [] : [{ from, to: from + typed.length }],
                        };
                      }),
                    },
                  },
                ],
              })}
              results={[made<Result>({ ref, kind: "video", state: "present", actions: [] })]}
              words={typed}
              shown={false}
              open={none}
              takeOff={none}
              inList={false}
            />
          );
        })}
      </div>
    </div>
  );
}

export const LibraryPages = ({ page }: { page: LibraryPage }) =>
  page.shows === "library" ? (
    <LibraryHome {...page} />
  ) : page.shows === "course" ? (
    <Course {...page} />
  ) : (
    <Transcripts {...page} />
  );
