// What a thing shows of being played: the play button on its picture or its
// line, how much of it is left, and that all of it was played.
import { Check, Circle, CircleCheck, Layers, Play } from "lucide-react";
import { Hinted } from "@/components/hint";
import { Button } from "@/components/ui/button";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { useReadingOn } from "@/screens/transcripts/make/words";
import { type LibraryItem, useStoreNow } from "@/store";
import { isHeard, isList, playable } from "@/view/libraryEntries";
import { notePlayed, usePlayedTo } from "@/view/played";
import { readMoved } from "@/view/readLast";

/** How much of it was played, from 0 to 1, a list by how many of its things; undefined where it wasn't left midway, and for a list nothing of which was played. */
const usePart = (item: LibraryItem) => {
  const { played, progress } = usePlayedTo(item);
  if (progress !== undefined) return progress.of === 0 ? undefined : progress.played / progress.of;
  const [at, length] = [played?.leftAt, item.library?.length];
  return at === undefined || !length ? undefined : Math.min(1, at / length);
};
/** Whether it was played to its end, a list all of it. */
export const isPlayed = ({ played, progress }: Pick<LibraryItem, "played" | "progress">) =>
  progress === undefined
    ? played?.done === true
    : progress.of > 0 && progress.played === progress.of;

/**
 * In its picture's corner, over its count, as the pointer is over it: a press
 * anywhere else shows its details. A finger has the menu's Play.
 */
export function PlayOn({ item, onPlay }: { item: LibraryItem; onPlay: () => void }) {
  const x = useText();
  const plays = useReadingOn();
  return plays && playable(item) ? (
    <Button
      size="icon"
      variant="ghost"
      // The arrows move between the pictures; Play is in the menu and on a key too.
      tabIndex={-1}
      aria-label={x.t("playing.playIt", { title: item.message })}
      className="absolute end-1.5 bottom-1.5 size-9 @max-[9rem]/picture:size-7 rounded-full bg-primary text-primary-foreground opacity-0 shadow-md group-hover:opacity-100 group-focus-visible:opacity-100 hover:scale-105 hover:bg-primary hover:text-primary-foreground pointer-coarse:hidden [&_svg]:size-4.5"
      onClick={onPlay}
    >
      <Play aria-hidden className="ms-0.5 fill-current" />
    </Button>
  ) : null;
}

/** Beside Play on a list's picture: its page, with all it holds. */
export function OpenOn({ item, onOpen }: { item: LibraryItem; onOpen: () => void }) {
  const x = useText();
  return isList(item) ? (
    <Hinted
      hint={x.t("library.openList")}
      render={
        <Button
          size="icon"
          variant="ghost"
          tabIndex={-1}
          aria-label={x.t("library.openList")}
          className="absolute end-12.5 bottom-1.5 size-9 @max-[9rem]/picture:end-10 @max-[9rem]/picture:size-7 rounded-full bg-background text-foreground opacity-0 shadow-md group-hover:opacity-100 group-focus-visible:opacity-100 hover:scale-105 hover:bg-background hover:text-primary pointer-coarse:hidden [&_svg]:size-4.5"
          onClick={onOpen}
        />
      }
    >
      <Layers aria-hidden />
    </Hinted>
  ) : null;
}

/** On a line of a list: always there, as a line has room for it. */
export function PlayLine({
  item,
  onPlay,
  className,
}: {
  item: LibraryItem;
  onPlay: () => void;
  className?: string;
}) {
  const x = useText();
  const plays = useReadingOn();
  return plays && playable(item) ? (
    <Button
      size="icon-sm"
      variant="ghost"
      aria-label={x.t("playing.playIt", { title: item.message })}
      className={cn("ms-1.5 shrink-0 self-center text-foreground", className)}
      onClick={onPlay}
    >
      <Play aria-hidden className="fill-current" />
    </Button>
  ) : null;
}

/** Along the foot of its picture: how far it was played. */
export function PlayedTo({ item, className }: { item: LibraryItem; className?: string }) {
  const part = usePart(item);
  return part === undefined ? null : (
    <span
      aria-hidden
      className={cn(
        "absolute inset-x-0 bottom-0 h-1 overflow-hidden rounded-b-lg bg-black/50",
        className,
      )}
    >
      <span className="block h-full bg-primary" style={{ width: `${part * 100}%` }} />
    </span>
  );
}

/** How much of a list was played, by itself beside the words that say it. */
export function PlayedBar({ of, className }: { of: LibraryItem["progress"]; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn("block h-1 overflow-hidden rounded-full bg-foreground/15", className)}
    >
      <span
        className="block h-full rounded-full bg-primary"
        style={{ width: `${of === undefined || of.of === 0 ? 0 : (of.played / of.of) * 100}%` }}
      />
    </span>
  );
}

/** “2 of 12 watched · 1 hr 48 min left”: of a list, once something of it was played. */
export const useHowFar = () => {
  const x = useText();
  return (
    item: LibraryItem,
    progress: NonNullable<LibraryItem["progress"]>,
  ): { readonly count: string; readonly left: string | undefined } => {
    const left = x.hours(progress.left);
    return {
      count: x.t("playing.progress", {
        count: progress.played,
        total: progress.of,
        how: isHeard(item) ? "played" : "watched",
      }),
      left: left === undefined ? undefined : x.t("playing.left", { time: left }),
    };
  };
};

/** Its length, or how much of it is left, and a tick once all of it was played; `bare`: where the tick is a button beside it (`Mark`). */
export function HowFar({ item, bare = false }: { item: LibraryItem; bare?: boolean }) {
  const x = useText();
  const { played } = usePlayedTo(item);
  const [at, length] = [played?.leftAt, item.library?.length];
  if (length === undefined) return null;
  if (!bare && played?.done)
    return (
      <span className="inline-flex items-center gap-1">
        <Hinted
          hint={x.t("playing.seen")}
          render={<span role="img" aria-label={x.t("playing.seen")} />}
        >
          <Check aria-hidden className="size-3.5" />
        </Hinted>
        {x.length(length)}
      </span>
    );
  return at === undefined
    ? x.length(length)
    : x.t("playing.left", { time: x.length(Math.max(0, length - at)) });
}

/** Marks things, and all that the lists among them hold, as played to their end, or as never played. */
export function useMarkPlayed() {
  const now = useStoreNow();
  return (items: ReadonlyArray<Pick<LibraryItem, "ref" | "list">>, is: boolean) =>
    void now()
      .markPlayed(
        items.map(({ ref }) => ({ site: ref.site, id: ref.id })),
        is,
      )
      .then(
        () => {
          notePlayed(
            now,
            items.map((i) => i.ref),
            items.some(isList),
          );
          readMoved();
        },
        () => {},
      );
}

/** The tick on a line of a list, and on the heading of a section of it for all of that, which the person sets and takes off. */
export function Mark({ item }: { item: LibraryItem }) {
  const x = useText();
  const plays = useReadingOn();
  const mark = useMarkPlayed();
  const is = isPlayed(usePlayedTo(item));
  if (!plays || !playable(item)) return null;
  const name = isList(item)
    ? x.t(is ? "playing.unmarkAll" : "playing.markAll", { title: item.message })
    : x.t(is ? "playing.unmark" : "playing.mark");
  return (
    <Hinted
      hint={name}
      render={
        <Button
          size="icon-xs"
          variant="ghost"
          aria-pressed={is}
          aria-label={name}
          className={cn(
            "aria-pressed:bg-transparent",
            is
              ? "text-primary"
              : "text-muted-foreground opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100",
          )}
          onClick={() => mark([item], !is)}
        />
      }
    >
      {is ? <CircleCheck aria-hidden /> : <Circle aria-hidden />}
    </Hinted>
  );
}
