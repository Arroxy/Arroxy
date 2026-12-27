// The folders of videos and music the person added to the Library, in the
// side pane: how each stands, Sync for all of them, and Add a folder…, which
// adds the picked one at once.  A folder's own row shows only what lies in it;
// what is needed less often is in its menu.  Nothing here touches a file.
import { type ReactNode, useEffect, useRef, useState } from "react";
import {
  Ellipsis,
  FolderOpen,
  FolderSync,
  HardDriveDownload,
  ListFilter,
  RotateCcw,
  X,
} from "lucide-react";
import { ActionIcon } from "@/components/action-icon";
import { Pane } from "@/components/pane";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Spinner } from "@/components/ui/spinner";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { type OwnFolder, useCounts, useOwnFolders } from "@/store";
import { useReveal } from "@/view/action";
import { pick, usePicked } from "@/view/libraryEntries";
import { folderTitle, offers, syncable, useFolderActs } from "@/view/ownFolders";
import type { Said } from "./bits";
import { SaidLine } from "./bits";

export function FoldersPane({ onClose }: { onClose: () => void }) {
  const x = useText();
  const folders = useOwnFolders();
  const acts = useFolderActs();
  // Whose Take out is being asked about.
  const [asking, setAsking] = useState<string>();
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
      onEscape={() => (asking === undefined ? onClose() : setAsking(undefined))}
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
      <ul className="flex flex-col p-2">
        <Downloads />
        {folders?.map((f) =>
          asking === f.ref.id ? (
            <TakeOut
              key={f.ref.id}
              folder={f}
              onYes={() => {
                setAsking(undefined);
                void acts.press(f, "remove_folder");
              }}
              onNo={() => setAsking(undefined)}
            />
          ) : (
            <Row key={f.ref.id} folder={f} acts={acts} onTakeOut={() => setAsking(f.ref.id)} />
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

const there = { _tag: "result", where: { state: ["present", "offline", "not_found"] } };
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

/** What a folder's line says of it: what goes on, else what keeps it from being whole, else what its last sync found. */
function useStanding() {
  const x = useText();
  return (f: OwnFolder): ReadonlyArray<Said> => {
    const t = (key: string, values?: object) => x.t(`library.folders.${key}`, { ...values });
    const left = f.subtitlesToRead;
    if (f.driveAway) return [{ text: t("away"), strong: true }];
    if (f.state === "looking") return [{ text: t(f.synced === undefined ? "first" : "looking") }];
    if (f.state === "reading") return [{ text: t("reading", { count: f.toRead }) }];
    if (f.state === "stopped")
      return [
        { text: t("stopped") },
        ...(left > 0 ? [{ text: t("subtitlesLeft", { count: left }) }] : []),
      ];
    const { trouble } = f;
    if (trouble?.code === "not_there") return [{ text: t("gone"), strong: true }];
    if (trouble?.code === "failed") return [{ text: t("failed"), strong: true }];
    return [
      ...(f.synced === undefined ? [] : [{ text: t("synced", { when: x.time(f.synced) }) }]),
      { text: f.lastSync.new > 0 ? t("new", { count: f.lastSync.new }) : t("nothingNew") },
      ...(f.notFound > 0 ? [{ text: t("notFound", { count: f.notFound }) }] : []),
      ...(f.unreadable > 0 ? [{ text: t("unreadable", { count: f.unreadable }) }] : []),
      ...(trouble?.unread?.length ? [{ text: t("unseen", { count: trouble.unread.length }) }] : []),
      ...(trouble?.drives?.length ? [{ text: t("drives", { count: trouble.drives.length }) }] : []),
      ...(left > 0 ? [{ text: t("subtitles", { count: left }) }] : []),
    ];
  };
}

function Row({
  folder: f,
  acts,
  onTakeOut,
}: {
  folder: OwnFolder;
  acts: ReturnType<typeof useFolderActs>;
  onTakeOut: () => void;
}) {
  const x = useText();
  const standing = useStanding();
  const reveal = useReveal();
  const name = folderTitle(f);
  const only = usePicked().folder?.id === f.ref.id;
  const show = () => pick({ folder: only ? undefined : { id: f.ref.id, name } });
  const goes = f.state === "looking" || f.state === "reading";
  const item = (code: string, icon: ReactNode, label: string) =>
    offers(f, code) ? (
      <DropdownMenuItem onClick={() => void acts.press(f, code)}>
        {icon}
        {label}
      </DropdownMenuItem>
    ) : null;
  return (
    <li
      data-folder={f.ref.id}
      className={cn(
        "flex items-start gap-1 rounded-md pe-1 hover:bg-muted/50",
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
            <SaidLine parts={standing(f)} />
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
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={onTakeOut}>
            <ActionIcon code="remove" />
            {x.t("library.folders.takeOut")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  );
}

/** The question before a folder is taken out, in its row's place. */
function TakeOut({
  folder,
  onYes,
  onNo,
}: {
  folder: OwnFolder;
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
  const label = x.t("library.folders.takeOutAsk", { name: folderTitle(folder) });
  return (
    <li>
      <div role="group" aria-label={label} className="my-1 rounded-md border p-3 text-sm">
        <p className="font-medium [overflow-wrap:anywhere]">{label}</p>
        <p className="mt-0.5 text-muted-foreground">{x.t("library.folders.takeOutSays")}</p>
        <div className="mt-3 flex justify-end gap-2">
          <Button ref={no} size="sm" variant="outline" onClick={onNo}>
            {x.t("common.cancel")}
          </Button>
          <Button size="sm" onClick={onYes}>
            {x.t("library.folders.takeOutYes")}
          </Button>
        </div>
      </div>
    </li>
  );
}
