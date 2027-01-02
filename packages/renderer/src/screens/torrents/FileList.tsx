// The files of a torrent to pick among: a box for each kind, each folder and
// each file.  Drawn only near the view, as a torrent may hold thousands.
import { type ComponentProps, type ReactNode, useMemo, useState } from "react";
import { ChevronDown, MoreHorizontal } from "lucide-react";
import { RowsInSight } from "@/components/rows-in-sight";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import {
  byFolder,
  fileKinds,
  isOn,
  kindOf,
  type Picks,
  placeOf,
  priorityOf,
  sizeOf,
  standing,
  type TorrentFile,
  turned,
} from "@/view/torrentFiles";
import { OneOf } from "./parts";

/** A folder's line, or a file's. */
type Line = { readonly folder: string } & (
  | { readonly its: ReadonlyArray<TorrentFile> }
  | { readonly file: TorrentFile }
);
const priorities = ["top", "high", "normal", "off"] as const;
// Where the kinds alone no longer lead to one file.
const MANY = 12;

export function FileList({
  files,
  picks,
  live = false,
  menu,
  onPicks,
}: {
  files: ReadonlyArray<TorrentFile>;
  picks: Picks;
  /** They are being downloaded: each says how far it is and how soon it comes, and one that is there stays. */
  live?: boolean;
  /** What the ⋯ of a file that is on the drive offers. */
  menu?: (f: TorrentFile) => ReactNode;
  onPicks: (to: Picks) => void;
}) {
  const x = useText();
  const [shut, setShut] = useState<ReadonlySet<string>>(new Set());
  const [find, setFind] = useState("");
  const words = find.trim().toLocaleLowerCase(x.lang);
  // There may be thousands, and the window draws this again with each second of its clock.
  const kinds = useMemo(() => {
    const by = Map.groupBy(files, (f) => kindOf(f.name));
    return fileKinds.flatMap((kind) => (by.has(kind) ? [{ kind, its: by.get(kind)! }] : []));
  }, [files]);
  const folders = useMemo(
    () => byFolder(files.filter((f) => f.name.toLocaleLowerCase(x.lang).includes(words))),
    [files, words, x.lang],
  );
  /** How far one is, in words; nothing for one nobody wants or that hasn't begun. */
  const comes = (f: TorrentFile) =>
    f.whole
      ? [x.t("torrents.pane.whole")]
      : isOn(f, picks) && f.done !== undefined && f.done > 0 && f.size > 0
        ? [x.percent(f.done / f.size)]
        : [];
  const box = (its: ReadonlyArray<TorrentFile>): ComponentProps<typeof Checkbox> => {
    const is = standing(its, picks);
    const open = live ? its.filter((f) => !f.whole) : its;
    return {
      checked: is === "all",
      indeterminate: is === "some",
      disabled: open.length === 0,
      onCheckedChange: () => onPicks(turned(open, picks)),
    };
  };
  const rows = useMemo(
    () =>
      new Map<string, Line>(
        folders.flatMap(({ folder, its }): ReadonlyArray<readonly [string, Line]> => [
          ...(folder === "" ? [] : [[`d:${folder}`, { folder, its }] as const]),
          // A match in a closed folder would be missed.
          ...(shut.has(folder) && words === ""
            ? []
            : its.map((f) => [`f:${f.n}`, { folder, file: f }] as const)),
        ]),
      ),
    [folders, shut, words],
  );
  return (
    <div className="@container/files flex flex-col gap-1 text-sm">
      {kinds.length > 1 || files.length > MANY ? (
        <div className="flex flex-wrap items-center gap-1.5 pb-2">
          {kinds.length > 1
            ? kinds.map(({ kind, its }) => (
                <Label
                  row
                  key={kind}
                  className={cn(
                    "h-7 cursor-default rounded-md border px-2.5",
                    standing(its, picks) !== "none" && "border-primary/40 bg-primary/10",
                  )}
                >
                  <Checkbox {...box(its)} />
                  {x.t(`torrents.kind.${kind}`)}
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {x.number(its.length)}
                  </span>
                </Label>
              ))
            : null}
          {files.length > MANY ? (
            <Input
              value={find}
              onChange={(e) => setFind(e.target.value)}
              placeholder={x.t("torrents.findFile")}
              aria-label={x.t("torrents.findFile")}
              className="ms-auto h-7 w-40 text-xs"
            />
          ) : null}
        </div>
      ) : null}
      {rows.size === 0 ? (
        <p className="py-6 text-center text-muted-foreground">{x.t("torrents.empty.filtered")}</p>
      ) : (
        <RowsInSight
          label={x.t("torrents.files")}
          keys={[...rows.keys()]}
          row={(key) => {
            const r = rows.get(key)!;
            return "file" in r ? (
              <div
                className={cn("flex min-h-8 items-center gap-2 px-2", r.folder !== "" && "ps-8")}
              >
                <Label row className="min-w-0 flex-1 cursor-default">
                  <Checkbox {...box([r.file])} />
                  <span
                    title={r.file.name}
                    className={cn(
                      "min-w-0 flex-1 truncate",
                      !isOn(r.file, picks) && "text-muted-foreground",
                    )}
                  >
                    <bdi>{placeOf(r.file.name)[1]}</bdi>
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                    {x.joined([...(live ? comes(r.file) : []), x.bytes(r.file.size)])}
                  </span>
                </Label>
                {live ? (
                  <span className="w-24 shrink-0 @max-xs/files:hidden">
                    {r.file.whole ? null : (
                      <OneOf
                        small
                        label={x.t("torrents.priority.label", { file: placeOf(r.file.name)[1] })}
                        value={priorityOf(r.file, picks)}
                        options={priorities.map((key) => ({
                          key,
                          label: x.t(`torrents.priority.${key}`),
                        }))}
                        onPick={(to) => onPicks(new Map([...picks, [r.file.n, to]]))}
                      />
                    )}
                  </span>
                ) : null}
                {menu ? (
                  <span className="w-6 shrink-0">
                    {r.file.there ? (
                      <DropdownMenu>
                        <DropdownMenuTrigger
                          render={
                            <Button
                              size="icon-xs"
                              variant="ghost"
                              aria-label={x.t("queue.moreFor", { title: placeOf(r.file.name)[1] })}
                            />
                          }
                        >
                          <MoreHorizontal aria-hidden />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">{menu(r.file)}</DropdownMenuContent>
                      </DropdownMenu>
                    ) : null}
                  </span>
                ) : null}
              </div>
            ) : (
              <div className="flex min-h-8 items-center gap-2 px-2">
                <Checkbox
                  aria-label={x.t("torrents.allOf", { folder: r.folder })}
                  {...box(r.its)}
                />
                <Button
                  variant="ghost"
                  size="block"
                  aria-expanded={!shut.has(r.folder) || words !== ""}
                  className="min-w-0 flex-1 gap-1 rounded-sm font-medium hover:bg-transparent aria-expanded:bg-transparent dark:hover:bg-transparent"
                  onClick={() =>
                    setShut((s) => {
                      const next = new Set(s);
                      if (!next.delete(r.folder)) next.add(r.folder);
                      return next;
                    })
                  }
                >
                  <span className="truncate" title={r.folder}>
                    <bdi>{r.folder}</bdi>
                  </span>
                  <ChevronDown
                    aria-hidden
                    className={cn(
                      "size-3.5 shrink-0 text-muted-foreground",
                      shut.has(r.folder) && words === "" && "-rotate-90 rtl:rotate-90",
                    )}
                  />
                </Button>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {x.bytes(sizeOf(r.its.filter((f) => isOn(f, picks))))}
                </span>
              </div>
            );
          }}
        />
      )}
    </div>
  );
}
