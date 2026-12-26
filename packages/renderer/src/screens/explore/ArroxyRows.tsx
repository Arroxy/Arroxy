// The rows of the Arroxy view's lists: a thumbnail, what the site shows of
// a link, and a menu of what to do with it.
import { useEffect, useRef, useState } from "react";
import { ListVideo, MoreHorizontal, Radio, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { ToneIcon } from "@/components/task-bits";
import { type PageRow, useStore } from "@/store";
import { useText } from "@/i18n";
import { downloadCodes, opensHere } from "@/view/arroxy";
import { addBeside } from "@/view/downloadsPanel";

/** What a row's menu and title do with its link. */
export type RowDoes = {
  /** Shows a channel or a playlist in the Arroxy view. */
  readonly open: (link: string) => void;
  /** Shows a video in the Arroxy view's Watch screen where the core has one, else in the Original. */
  readonly watch: (link: string) => void;
  /** Shows a link in the Original. */
  readonly original: (link: string) => void;
};

/** Whether `el` has come into view, once: a row asks for its picture only then. */
function useSeen<T extends Element>() {
  const at = useRef<T>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = at.current;
    if (!el || seen) return;
    const o = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && setSeen(true));
    o.observe(el);
    return () => o.disconnect();
  }, [seen]);
  return [at, seen] as const;
}

// The picture the core serves for the row's item, over a tint from its link
// while there is none, with the length in its corner.
function Thumb({ row }: { row: PageRow }) {
  const s = useStore();
  const x = useText();
  const [at, seen] = useSeen<HTMLDivElement>();
  const [url, setUrl] = useState<string>();
  const item = row.item;
  const key = item ? `${item.site} ${item.id}` : "";
  useEffect(() => {
    if (!item || !seen) return;
    let live = true;
    void s.thumbnail(item).then((u) => live && u && setUrl(u));
    return () => {
      live = false;
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `key` stands for `item`
  }, [key, seen, s.thumbnail]);
  const hue = [...row.link].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
  const Icon = row.kind === "channel" ? Users : row.kind === "playlist" ? ListVideo : null;
  return (
    <div
      ref={at}
      className="relative grid aspect-video w-24 shrink-0 place-items-center overflow-hidden rounded-md @max-lg/arroxy:w-20"
      style={{
        background: `linear-gradient(135deg, oklch(0.62 0.11 ${hue}), oklch(0.4 0.08 ${hue + 40}))`,
      }}
      aria-hidden
    >
      {Icon ? <Icon className="size-5 text-white/85" /> : null}
      {url ? <img src={url} alt="" className="absolute inset-0 size-full object-cover" /> : null}
      {row.kind === "live" ? (
        <span className="absolute end-0.5 bottom-0.5 flex items-center gap-0.5 rounded-sm bg-black/70 px-1 text-2xs text-white">
          <Radio className="size-3" />
          {x.t("explore.view.live")}
        </span>
      ) : row.length !== undefined ? (
        <span className="absolute end-0.5 bottom-0.5 rounded-sm bg-black/70 px-1 text-2xs text-white tabular-nums">
          {x.length(row.length * 1000)}
        </span>
      ) : null}
    </div>
  );
}

/**
 * Downloads a row's link as the paste does: the add the core plans for it;
 * `added` gets the tasks the core made of it.
 */
function useDownload(added: (tasks: ReadonlyArray<string>) => void) {
  const s = useStore();
  return async (link: string) => {
    try {
      // A sign-in just made on a page reaches the core first, as Explore's own Download does.
      await s.explore?.do({ _tag: "push" }).catch(() => {});
      const plan = await s.plan({ of: { _tag: "add", inputs: [{ _tag: "link", url: link }] } });
      const offered = plan.planned[0]?.input?.actions ?? [];
      const a = downloadCodes.flatMap((c) => offered.filter((o) => o.code === c))[0];
      if (a === undefined) return void s.toast({ key: "explore.view.notDownloadable" });
      const sent = await addBeside((told) => s.send(a, [], told));
      added(sent?.added ?? []);
    } catch {
      s.toast({ key: "toast.addUnknown" });
    }
  };
}

function RowMenu({
  row,
  does,
  added,
}: {
  row: PageRow;
  does: RowDoes;
  added: (tasks: ReadonlyArray<string>) => void;
}) {
  const s = useStore();
  const x = useText();
  const download = useDownload(added);
  const copy = () =>
    void (navigator.clipboard?.writeText(row.link) ?? Promise.reject(new Error("No clipboard")))
      .then(
        () => true,
        () => false,
      )
      .then((copied) => s.toast({ key: copied ? "task.linkCopied" : "task.linkNotCopied" }));
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={x.t("explore.view.rowMenu", { title: row.title })}
            className="shrink-0"
          />
        }
      >
        <MoreHorizontal aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuItem onClick={() => void download(row.link)}>
          {x.t("explore.view.download")}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={copy}>{x.t("explore.view.copyLink")}</DropdownMenuItem>
        <DropdownMenuItem onClick={() => does.original(row.link)}>
          {x.t("explore.view.openOriginal")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// What Arroxy has of a row's item, as its task's state shows in the queue
// (DESIGN.md, Download states); a row with none, or with what a newer core
// says that this window has no mark for, has no mark.
const haveMarks = {
  downloaded: { tone: "done", word: "explore.view.haveIt" },
  downloading: { tone: "running", word: "code.status.downloading" },
  queued: { tone: "waiting", word: "code.status.inLine" },
  paused: { tone: "paused", word: "code.status.paused" },
} as const;

/**
 * A row's second line: what Arroxy has of its item, then who, how many
 * watched it and when, as the site gives them.
 */
function Facts({ row, does }: { row: PageRow; does: RowDoes }) {
  const x = useText();
  const parts: Array<React.ReactNode> = [];
  const have =
    row.have !== undefined && Object.hasOwn(haveMarks, row.have)
      ? haveMarks[row.have as keyof typeof haveMarks]
      : undefined;
  if (have)
    parts.push(
      <span key="h" className="inline-flex items-center gap-1">
        <ToneIcon tone={have.tone} className="size-3.5" />
        {x.t(have.word)}
      </span>,
    );
  if (row.kind === "channel") {
    if (row.count !== undefined)
      parts.push(<span key="c">{x.t("explore.view.subscribers", { count: row.count })}</span>);
  } else if (row.kind === "playlist") {
    if (row.count !== undefined)
      parts.push(<span key="c">{x.t("explore.view.videos", { count: row.count })}</span>);
  }
  if (row.channel !== undefined) {
    const { name, link } = row.channel;
    parts.push(
      link ? (
        <Button
          key="n"
          data-names
          variant="link"
          size="block"
          className="min-h-6 w-auto max-w-full px-0 py-0 text-xs text-muted-foreground hover:text-foreground"
          onClick={() => does.open(link)}
        >
          <bdi className="[overflow-wrap:anywhere]">{name}</bdi>
        </Button>
      ) : (
        <bdi key="n">{name}</bdi>
      ),
    );
  }
  if (row.views !== undefined)
    parts.push(
      <span key="v" className="tabular-nums">
        {x.t("explore.view.views", { count: row.views })}
      </span>,
    );
  if (row.published !== undefined) parts.push(<bdi key="p">{row.published}</bdi>);
  return (
    <p className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
      {parts.flatMap((p, i) =>
        i === 0
          ? [p]
          : [
              <span key={`d${i}`} aria-hidden>
                ·
              </span>,
              p,
            ],
      )}
    </p>
  );
}

function Row({
  row,
  does,
  added,
}: {
  row: PageRow;
  does: RowDoes;
  added: (tasks: ReadonlyArray<string>) => void;
}) {
  const x = useText();
  return (
    <li className="flex items-start gap-3 px-4 py-2 hover:bg-muted/50">
      <Thumb row={row} />
      <div className="min-w-0 flex-1">
        <Button
          data-names
          variant="link"
          size="block"
          className="min-h-6 w-full px-0 py-0.5 font-medium text-foreground"
          onClick={() => (opensHere(row.kind) ? does.open(row.link) : does.watch(row.link))}
        >
          <span className="[overflow-wrap:anywhere]">
            {row.kind === "upcoming" ? (
              <span className="me-1.5 text-muted-foreground">{x.t("explore.view.upcoming")}</span>
            ) : null}
            <bdi>{row.title}</bdi>
          </span>
        </Button>
        <Facts row={row} does={does} />
        {row.description ? (
          <p className="mt-0.5 text-xs text-muted-foreground [overflow-wrap:anywhere]">
            <bdi>{row.description}</bdi>
          </p>
        ) : null}
      </div>
      <RowMenu row={row} does={does} added={added} />
    </li>
  );
}

/**
 * Calls `reread` as each task given to the answer is looked up: the core
 * matches a row to a task by its item, which a task has only from its
 * look-up, so a read before it would show the row as before. A task that
 * ends unlooked-up changes no row.
 */
function useRereadOnLookUp(reread: () => void) {
  const s = useStore();
  const [waiting, setWaiting] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    if (waiting.size === 0) return;
    const byId = new Map<string, (typeof s.tasks)[number]>(s.tasks.map((t) => [t.ref.id, t]));
    const looked: Array<string> = [];
    const settled: Array<string> = [];
    for (const id of waiting) {
      const t = byId.get(id);
      if (t?.item !== undefined) looked.push(id);
      else if (t && ["done", "failed", "cancelled"].includes(t.state._tag)) settled.push(id);
    }
    if (looked.length + settled.length === 0) return;
    setWaiting(
      (w) => new Set([...w].filter((id) => !looked.includes(id) && !settled.includes(id))),
    );
    if (looked.length) reread();
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `reread` reads the rows shown whichever render made it
  }, [s.tasks, waiting]);
  return (tasks: ReadonlyArray<string>) =>
    tasks.length && setWaiting((w) => new Set([...w, ...tasks]));
}

/**
 * A list of rows; `name` says what it lists. `reread` reads the rows again
 * once a row's Download has made its add and the core has looked it up,
 * so the row's mark says what the download is doing.
 */
export function Rows({
  rows,
  does,
  name,
  reread,
}: {
  rows: ReadonlyArray<PageRow>;
  does: RowDoes;
  name: string;
  reread: () => void;
}) {
  const added = useRereadOnLookUp(reread);
  return (
    <ul aria-label={name} className="divide-y">
      {rows.map((r, i) => (
        <Row key={`${r.link} ${i}`} row={r} does={does} added={added} />
      ))}
    </ul>
  );
}

/** Where rows will be, while they are read. */
export function RowsWaiting() {
  return (
    <div className="divide-y" aria-hidden>
      {[0, 1, 2, 3, 4].map((i) => (
        <div key={i} className="flex gap-3 px-4 py-2">
          <Skeleton className="aspect-video w-24 shrink-0 rounded-md" />
          <div className="flex-1 space-y-2 py-1">
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-3 w-1/2" />
          </div>
        </div>
      ))}
    </div>
  );
}
