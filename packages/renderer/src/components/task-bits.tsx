// The pieces every view of a task shares: its thumbnail, status line and bar.
import { useEffect, useState } from "react";
import {
  CheckCircle2,
  CircleAlert,
  CircleX,
  Clock,
  Disc3,
  Download,
  File,
  FileArchive,
  FileText,
  Hand,
  Image as ImageIcon,
  ListVideo,
  type LucideIcon,
  Music,
  Package,
  Pause,
  Search,
  SearchCheck,
} from "lucide-react";
import { type Task, useStoreNow } from "@/store";
import { type Coded, type CodeKind, useText, useWords } from "@/i18n";
import { formatLength, formatNumber } from "@/lib/format";
import { pathsIn } from "@arroxy/client/text";
import { cn } from "@/lib/utils";
import { type Status, statusText, type Tone } from "@/view/task";

export const toneIcon: Record<Tone, typeof Download> = {
  running: Download,
  lookingUp: Search,
  person: Hand,
  waiting: Clock,
  lookedUp: SearchCheck,
  done: CheckCircle2,
  failed: CircleAlert,
  paused: Pause,
  cancelled: CircleX,
};
const toneColor: Record<Tone, string> = {
  running: "text-primary",
  lookingUp: "text-primary",
  person: "text-warning",
  waiting: "text-muted-foreground",
  lookedUp: "text-muted-foreground",
  done: "text-muted-foreground",
  failed: "text-destructive",
  paused: "text-muted-foreground",
  cancelled: "text-muted-foreground",
};

export function ToneIcon({ tone, className }: { tone: Tone; className?: string }) {
  const Icon = toneIcon[tone];
  return <Icon className={cn("size-4 shrink-0", toneColor[tone], className)} aria-hidden />;
}

/** The status's sentence in the window's language (`statusText`); `whole` with each path in full, for a hint. */
export function useStatusText() {
  const x = useText();
  type Ended = "relative" | "timeOfDay" | "dateTime";
  const paths = (kind: CodeKind, c: Coded) =>
    Object.fromEntries(Object.entries(pathsIn(kind, c)).map(([p, at]) => [p, x.name.ownPath(at)]));
  const whole = { ...x, code: (kind: CodeKind, c: Coded) => x.code(kind, c, paths(kind, c)) };
  return Object.assign((s: Status, ended: Ended = "relative") => statusText(x, s, ended), {
    whole: (s: Status, ended: Ended = "relative") => statusText(whole, s, ended),
  });
}

/**
 * The item's picture the core serves (see docs/adr/0011-every-request-on-the-users-route.md), once it has one. While it has
 * none, such as before the probe or while its site is held, the task's next
 * change asks again; a picture once shown is kept for the window's life.
 */
export function useThumbnail(t: Task): string | undefined {
  const wait = (t.state as { wait?: { _tag?: string } }).wait?._tag;
  return usePicture(takenBy(t)?.item ?? t.item, `${t.state._tag} ${wait} ${t.steps.length}`);
}

/**
 * The picture the core serves for `item`, or the one saved with the person's `note` at that
 * moment of it, once it has one; while it has none, it is asked again whenever `changes` does.
 */
export function usePicture(
  item: { readonly site: string; readonly id: string; readonly note?: number } | undefined,
  changes = "",
): string | undefined {
  const { thumbnail } = useStoreNow()();
  const [url, setUrl] = useState<{ of: string; url: string }>();
  const key = item ? `${item.site} ${item.id} ${item.note ?? ""}` : "";
  const shown = url?.of === key ? url.url : undefined;
  const cue = shown ? "" : changes;
  useEffect(() => {
    if (!item || shown) return;
    let live = true;
    void thumbnail(item).then((u) => {
      if (live && u) setUrl({ of: key, url: u });
    });
    return () => {
      live = false;
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `key` stands for `item`, and `cue` asks again
  }, [key, cue, thumbnail]);
  return shown;
}

// A tint of an item's own, the same wherever it shows.
const tintOf = (id: string) => {
  const hue = [...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
  return `linear-gradient(135deg, oklch(0.62 0.11 ${hue}), oklch(0.4 0.08 ${hue + 40}))`;
};

/** The icon of each sort of file; a sort a newer core sends reads as any file. */
const sortIcons: Readonly<Record<string, LucideIcon>> = {
  document: FileText,
  disk_image: Disc3,
  app: Package,
  archive: FileArchive,
};

// The item's picture, over a tint from its id with the kind's icon while
// the core has none, and in its bottom end corner a list's count of
// entries or how long the item runs, picture or not. The end corner, as a
// row's checkbox covers the start. `length={false}` leaves the length out
// where the words beside it say it, and a `small` tile has no room for it.
// A file has no picture to wait for: its tile is quiet, with the icon of its
// sort.  So is a transcript's own tile, or its row would read as the video's.
export function Thumb({
  t,
  small = false,
  className,
  length = !small,
}: {
  t: Task;
  /** Too small for a list's icon and its number: the number alone, over all of it. */
  small?: boolean;
  className?: string;
  length?: boolean;
}) {
  const { lang } = useWords();
  const picture = useThumbnail(t);
  const taken = takenBy(t);
  const list = t.summary?.list !== undefined && taken === undefined;
  const sort = t.summary?.sort;
  if (sort !== undefined) {
    const Sort = sortIcons[sort] ?? File;
    return (
      <div
        // Small, the icon stands at its end, beside the row's checkbox.
        className={cn(
          "grid shrink-0 items-center rounded-md bg-muted",
          small ? "justify-end pe-0.5" : "justify-center",
          className,
        )}
        aria-hidden
      >
        <Sort className="size-5 max-h-3/5 text-muted-foreground" />
      </div>
    );
  }
  const total = list ? t.summary?.list?.total : undefined;
  const runs = taken === undefined ? t.summary?.duration : taken.duration;
  const { kind } = t;
  const Icon =
    small && total
      ? null
      : list
        ? ListVideo
        : kind === "audio"
          ? Music
          : kind === "images"
            ? ImageIcon
            : null;
  return (
    <div
      className={cn(
        "relative grid shrink-0 place-items-center overflow-hidden rounded-md",
        className,
      )}
      data-picture
      style={{ background: tintOf(taken?.item.id ?? t.item?.id ?? t.ref.id) }}
      aria-hidden
    >
      {Icon ? <Icon className="size-4 text-white/85" /> : null}
      {picture ? (
        <img
          src={picture}
          alt=""
          draggable={false}
          className="absolute inset-0 size-full object-cover"
        />
      ) : null}
      {total ? (
        <span
          className={cn(
            "absolute text-2xs text-white tabular-nums",
            small
              ? "inset-0 grid place-items-center bg-black/50"
              : "end-0.5 bottom-0.5 rounded-sm bg-black/70 px-1",
          )}
        >
          {formatNumber(lang, total)}
        </span>
      ) : length && !list && runs ? (
        // Narrower than the count's, so an hour's length clears a row's checkbox.
        <span className="absolute end-0.5 bottom-0.5 rounded-sm bg-black/70 px-0.5 text-2xs text-white tabular-nums">
          {formatLength(lang, runs)}
        </span>
      ) : null}
    </div>
  );
}

/**
 * The one result a search's download took, which it then shows as: its name is that result's too
 * (the core's). None while it is still looked up, where it stands for all its results.
 */
export const takenBy = (t: Task) => (t.quietLookUp ? undefined : t.summary?.taking);

/** An item's picture alone, over a tint from its id until the core has one. */
export function Picture({
  item,
  className,
}: {
  item: { readonly site: string; readonly id: string };
  className?: string;
}) {
  const picture = usePicture(item);
  return (
    <div
      className={cn("relative shrink-0 overflow-hidden rounded-md", className)}
      data-picture
      style={{ background: tintOf(item.id) }}
      aria-hidden
    >
      {picture ? (
        <img
          src={picture}
          alt=""
          draggable={false}
          className="absolute inset-0 size-full object-cover"
        />
      ) : null}
    </div>
  );
}

/**
 * A list's line: `n` of its downloads, by what its site calls its entries
 * once its record says, out of `of` where that is known and more, then what
 * `status` says ("14 of 60 videos · Downloading").
 */
export function useCountLine() {
  const x = useText();
  return (head: Task | undefined, n: number, of: number | undefined, status: string): string => {
    const taken = head && takenBy(head);
    if (taken !== undefined && n <= 1)
      return x.joined([...(taken.by === undefined ? [] : [taken.by]), status]);
    const part = of !== undefined && of > n;
    const values = { count: n, status, ...(part ? { total: of } : {}) };
    return head?.summary?.list
      ? x.t(part ? "queue.listRowPartOf" : "queue.listRowOf", {
          ...values,
          entryWord: head.summary.list.entryWord,
        })
      : x.t(part ? "queue.listRowPart" : "queue.listRow", values);
  };
}

/** How far the whole list `head` is, and what it does now (`listStatusOf`): the one line its row and its details say. */
export function useListLine() {
  const line = useCountLine();
  const status = useStatusText();
  return (head: Task | undefined, doing: Status): string => {
    const { done = 0, total } = head?.downloads ?? {};
    return done === 0 && total === undefined
      ? status(doing)
      : line(head, done, total, status(doing));
  };
}

/**
 * How far a task's status says it has come, as every view of the task draws
 * it under its status: nothing when the status says nothing of it.
 */
export function StatusBar({ s, className }: { s: Status; className?: string }) {
  const x = useText();
  return s.ratio === undefined ? null : (
    <span className={cn("block", className)}>
      <Bar ratio={s.ratio} tone={s.tone} label={x.t("task.progress")} />
    </span>
  );
}

export function Bar({ ratio, tone, label }: { ratio: number; tone: Tone; label: string }) {
  return (
    <div
      className="h-1 w-full overflow-hidden rounded-full bg-muted"
      role="progressbar"
      aria-label={label}
      aria-valuenow={Math.round(ratio * 100)}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <div
        className={cn(
          "h-full rounded-full",
          tone === "running" ? "bg-primary" : "bg-muted-foreground/50",
        )}
        style={{ inlineSize: `${Math.max(2, ratio * 100)}%` }}
      />
    </div>
  );
}
