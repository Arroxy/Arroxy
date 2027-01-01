// The folders of videos and music the person added to the Library, in the
// side pane: how each stands, Sync for all of them, and Add a folder…, which
// adds the picked one at once.  A folder's own row shows only what lies in it;
// what is needed less often is in its menu.  Nothing here touches a file.
import { type ReactNode, useContext, useEffect, useRef, useState } from "react";
import {
  Ellipsis,
  FolderOpen,
  FolderSync,
  HardDriveDownload,
  ListFilter,
  RotateCcw,
  X,
} from "lucide-react";
import { folderStanding } from "@arroxy/client/ownFolder";
import { ActionIcon } from "@/components/action-icon";
import { Pane, PaneForm } from "@/components/pane";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { type OwnFolder, useCounts, useOwnFolders } from "@/store";
import { useReveal } from "@/view/action";
import {
  type Forgets,
  ForgetsLine,
  forgetsAny,
  nothingForgotten,
  useAsksForgets,
} from "@/view/forgets";
import { pick, usePicked } from "@/view/libraryEntries";
import { folderTitle, offers, syncable, useFolderActs } from "@/view/ownFolders";
import { useGo } from "@/view/nav";
import { MakeCourse, SaidLine } from "./bits";

export function FoldersPane({ onClose }: { onClose: () => void }) {
  const x = useText();
  const folders = useOwnFolders();
  const acts = useFolderActs();
  const asksForgets = useAsksForgets();
  // The folder a question stands for, and what a yes does: Take out, or forgetting the files not
  // found, which asks only where texts go with them.
  const [asking, setAsking] = useState<Asking>();
  const latest = useRef(asking);
  latest.current = asking;
  const forgetsOf = async (f: OwnFolder, code: Asking["code"]) => {
    const a = offers(f, code);
    return a === undefined ? nothingForgotten : asksForgets(a);
  };
  const takeOut = async (f: OwnFolder) => {
    const mine: Asking = { id: f.ref.id, code: "remove_folder" };
    setAsking(mine);
    const forgets = await forgetsOf(f, mine.code);
    if (latest.current !== mine) return;
    if (forgets === undefined) answered(mine.id);
    else setAsking({ ...mine, forgets });
  };
  const forget = async (f: OwnFolder) => {
    const forgets = await forgetsOf(f, "forget_not_found");
    if (forgets === undefined) return;
    if (!forgetsAny(forgets)) return acts.press(f, "forget_not_found");
    // Another question opened meanwhile stays: this one is a press away.
    if (latest.current === undefined)
      setAsking({ id: f.ref.id, code: "forget_not_found", forgets });
  };
  const list = useRef<HTMLUListElement>(null);
  // Where the focus goes once the question that held it is gone: the row it
  // asked about, else the one that takes its place.
  const [back, setBack] = useState<{ readonly id: string; readonly at: number }>();
  useEffect(() => {
    if (back === undefined || folders === undefined) return;
    // Wherever else the person took it, it stays.
    const lost = document.activeElement === null || document.activeElement === document.body;
    const next = folders[Math.min(back.at, folders.length - 1)];
    const row = folders.find((f) => f.ref.id === back.id) ?? next;
    const at = row && list.current?.querySelector(`[data-folder="${row.ref.id}"] button`);
    if (lost) (at instanceof HTMLElement ? at : list.current)?.focus();
    // A row still there may be on its way out, and is followed until it is.
    const later = setTimeout(() => setBack(undefined), 2000);
    return () => clearTimeout(later);
  }, [back, folders]);
  const answered = (id: string) => {
    setBack({ id, at: folders?.findIndex((f) => f.ref.id === id) ?? 0 });
    setAsking(undefined);
  };
  const add = (
    <Button size="sm" onClick={() => void acts.add()}>
      {x.t("library.folders.add")}
    </Button>
  );
  const some = folders !== undefined && folders.length > 0;
  return (
    <Pane
      title={x.t("library.folders.title")}
      context={x.t("library.folders.promise")}
      closeLabel={x.t("library.folders.close")}
      onClose={onClose}
      onEscape={() => (asking === undefined ? onClose() : answered(asking.id))}
      actions={
        some ? (
          <>
            <Button
              size="sm"
              variant="outline"
              disabled={syncable(folders).length === 0}
              onClick={() => void acts.sync(folders)}
            >
              {x.t("library.folders.sync")}
            </Button>
            {add}
          </>
        ) : undefined
      }
    >
      <ul ref={list} tabIndex={-1} className="flex flex-col p-2 outline-none">
        <Downloads />
        {folders?.map((f) =>
          asking?.id === f.ref.id ? (
            <Asks
              key={f.ref.id}
              folder={f}
              asking={asking}
              onYes={() => {
                answered(f.ref.id);
                void acts.press(f, asking.code);
              }}
              onNo={() => answered(f.ref.id)}
            />
          ) : (
            <FolderRow
              key={f.ref.id}
              folder={f}
              acts={acts}
              onTakeOut={() => void takeOut(f)}
              onForget={() => void forget(f)}
              onClose={onClose}
            />
          ),
        )}
      </ul>
      {folders?.length === 0 ? (
        <div className="flex flex-col items-start gap-3 border-t p-4 text-sm">
          <p className="text-muted-foreground">{x.t("library.folders.empty")}</p>
          {add}
        </div>
      ) : null}
    </Pane>
  );
}

const line = "flex min-w-0 items-center gap-2";
/** A row's name and how many files are there, over its path and how it stands. */
function Names({ name, count, children }: { name: string; count?: number; children: ReactNode }) {
  const x = useText();
  return (
    <span className="flex min-w-0 flex-1 flex-col gap-0.5 text-start">
      <span className={line}>
        <bdi className="truncate text-sm font-medium">{name}</bdi>
        {count === undefined ? null : (
          <span className="text-xs text-muted-foreground tabular-nums">
            <span aria-hidden>{x.number(count)}</span>
            <span className="sr-only">{x.t("library.folders.files", { count })}</span>
          </span>
        )}
      </span>
      <span className="flex min-w-0 flex-col text-xs text-muted-foreground">{children}</span>
    </span>
  );
}

const there = { _tag: "result", where: { state: ["present", "offline"] } };
/** What Arroxy downloaded, which is always in the Library. */
function Downloads() {
  const x = useText();
  const count = useCounts(there, "state")?.reduce((n, g) => n + g.count, 0);
  return (
    <li className="flex items-start gap-3 rounded-md px-2 py-2.5">
      <HardDriveDownload aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <Names name={x.t("library.folders.downloads")} {...(count === undefined ? {} : { count })}>
        {x.t("library.folders.always")}
      </Names>
    </li>
  );
}

/** One folder, with what is in it and what can be done with it. */
export function FolderRow({
  folder: f,
  acts,
  onTakeOut,
  onForget,
  onClose,
}: {
  folder: OwnFolder;
  acts: ReturnType<typeof useFolderActs>;
  onTakeOut: () => void;
  onForget: () => void;
  onClose: () => void;
}) {
  const x = useText();
  const reveal = useReveal();
  const name = folderTitle(f);
  const only = usePicked().folder?.id === f.ref.id;
  const { page } = useContext(PaneForm);
  const show = () => {
    pick({ folder: only ? undefined : { id: f.ref.id, name } });
    // A page covers what the pick shows.
    if (page && !only) onClose();
  };
  const goes = f.state === "looking" || f.state === "reading";
  const item = (
    code: string,
    icon: ReactNode,
    label: string,
    press: () => void = () => void acts.press(f, code),
  ) =>
    offers(f, code) ? (
      <DropdownMenuItem onClick={press}>
        {icon}
        {label}
      </DropdownMenuItem>
    ) : null;
  return (
    <li
      data-folder={f.ref.id}
      className={cn(
        "flex flex-wrap items-start gap-1 rounded-md pe-1 hover:bg-muted/50",
        only && "bg-accent hover:bg-accent",
      )}
    >
      <Button
        variant="ghost"
        aria-pressed={only}
        onClick={show}
        // The row has the ground, under its menu too.
        className="h-auto min-w-0 flex-1 items-start justify-start gap-3 rounded-md px-2 py-2.5 font-normal whitespace-normal hover:bg-transparent aria-pressed:bg-transparent"
      >
        <span className="mt-0.5 shrink-0 text-muted-foreground">
          {goes ? <Spinner aria-hidden /> : <FolderOpen aria-hidden className="size-4" />}
        </span>
        <Names name={name} count={f.files - f.notFound}>
          <bdi className="truncate font-mono" dir="ltr" title={x.name.ownPath(f.path)}>
            {x.name.homeShort(f.path)}
          </bdi>
          <span>
            <SaidLine parts={folderStanding(x.t, f, x.time)} />
          </span>
        </Names>
      </Button>
      {goes ? (
        <Button
          size="sm"
          variant="ghost"
          className="mt-1.5"
          aria-label={x.t("library.folders.stopFor", { name })}
          onClick={() => void acts.press(f, "stop_sync")}
        >
          {x.t("library.folders.stop")}
        </Button>
      ) : null}
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              size="icon-sm"
              variant="ghost"
              className="mt-1.5"
              aria-label={x.t("library.folders.more", { name })}
            />
          }
        >
          <Ellipsis aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-auto max-w-72 min-w-48">
          {only ? null : (
            <DropdownMenuItem onClick={show}>
              <ListFilter aria-hidden />
              {x.t("library.folders.only")}
            </DropdownMenuItem>
          )}
          {f.driveAway
            ? null
            : item("sync_folder", <FolderSync aria-hidden />, x.t("library.folders.syncOne"))}
          {/* The reading of subtitles behind a sync, which its row has no Stop for. */}
          {goes ? null : item("stop_sync", <X aria-hidden />, x.t("library.folders.stop"))}
          {f.driveAway
            ? null
            : item(
                "read_again",
                <RotateCcw aria-hidden />,
                x.t("library.folders.readAgain", { count: f.unreadable }),
              )}
          {f.driveAway ? null : (
            <DropdownMenuItem onClick={() => void reveal(f.path)}>
              <ActionIcon code="show_folder" />
              {x.t("action.reveal")}
            </DropdownMenuItem>
          )}
          {item(
            "forget_not_found",
            <X aria-hidden />,
            x.t("library.folders.forget", { count: f.notFound }),
            onForget,
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={onTakeOut}>
            <ActionIcon code="remove" />
            {x.t("library.folders.takeOut")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Courses folder={f} onSay={(path, is) => void acts.course(f, path, is)} onClose={onClose} />
    </li>
  );
}

const FEW = 8;
/** The folders in it that Arroxy took for courses, each ticked, and those the person said are none: a tick is how they say so. */
function Courses({
  folder: f,
  onSay,
  onClose,
}: {
  folder: OwnFolder;
  onSay: (path: string, is: boolean) => void;
  onClose: () => void;
}) {
  const x = useText();
  const go = useGo();
  const [all, setAll] = useState(false);
  const courses = f.courses ?? [];
  if (courses.length === 0)
    return (
      <div className="w-full ps-9 pb-2.5 empty:hidden">
        <MakeCourse folder={f} size="xs" />
      </div>
    );
  const shown = all || courses.length <= FEW + 1 ? courses : courses.slice(0, FEW);
  return (
    <fieldset className="flex w-full min-w-0 flex-col gap-0.5 ps-9 pe-2 pb-2.5">
      <legend className="pb-1 text-xs text-muted-foreground">
        {x.t("library.folders.courses")}
      </legend>
      {shown.map((c) => (
        <Label row key={c.path} className="flex min-w-0 items-center gap-2 py-1 text-sm">
          <Checkbox
            checked={c.item !== undefined}
            onCheckedChange={(is) => onSay(c.path, is === true)}
          />
          <bdi className="truncate" title={c.path}>
            {c.path === "" ? folderTitle(f) : c.path}
          </bdi>
          {c.item === undefined ? null : (
            <Button
              size="xs"
              variant="outline"
              className="ms-auto shrink-0"
              aria-label={x.t("library.folders.openCourseName", {
                name: c.path === "" ? folderTitle(f) : c.path,
              })}
              onClick={(e) => {
                e.preventDefault();
                go("library", { list: c.item! });
                onClose();
              }}
            >
              {x.t("library.folders.openCourse")}
            </Button>
          )}
        </Label>
      ))}
      {shown.length < courses.length ? (
        <Button size="sm" variant="ghost" className="self-start" onClick={() => setAll(true)}>
          {x.t("library.folders.moreCourses", { count: courses.length - shown.length })}
        </Button>
      ) : null}
    </fieldset>
  );
}

type Asking = {
  readonly id: string;
  readonly code: "remove_folder" | "forget_not_found";
  /** What goes for good; none until the core said. */
  readonly forgets?: Forgets;
};

/** The question before a folder is taken out, or its files not found are forgotten, in its row's place. */
function Asks({
  folder,
  asking: { code, forgets },
  onYes,
  onNo,
}: {
  folder: OwnFolder;
  asking: Asking;
  onYes: () => void;
  onNo: () => void;
}) {
  const x = useText();
  const no = useRef<HTMLButtonElement>(null);
  // The menu that asked closes first, and gives the focus back to a row that is gone.
  useEffect(() => {
    const later = requestAnimationFrame(() => no.current?.focus());
    return () => cancelAnimationFrame(later);
  }, []);
  const out = code === "remove_folder";
  const label = out
    ? x.t("library.folders.takeOutAsk", { name: folderTitle(folder) })
    : x.t("library.folders.forgetAsk", { count: folder.notFound });
  return (
    <li>
      <div role="group" aria-label={label} className="my-1 rounded-md border p-3 text-sm">
        <p className="font-medium [overflow-wrap:anywhere]">{label}</p>
        <p className="mt-0.5 text-muted-foreground">
          {out ? x.t("library.folders.takeOutSays") : null}
          {forgets === undefined ? null : <ForgetsLine of={forgets} />}
        </p>
        <div className="mt-3 flex justify-end gap-2">
          <Button ref={no} size="sm" variant="outline" onClick={onNo}>
            {x.t("common.cancel")}
          </Button>
          <Button size="sm" disabled={forgets === undefined} onClick={onYes}>
            {x.t(out ? "library.folders.takeOutYes" : "library.folders.forgetYes")}
          </Button>
        </div>
      </div>
    </li>
  );
}
