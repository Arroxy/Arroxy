// What the person can go on with, as the core says it (contract, `ItemWhere.goOn`):
// one button for a list, and a row at the top of the Library for all of it.
import { useId } from "react";
import { Play, X } from "lucide-react";
import { Hinted } from "@/components/hint";
import { Button } from "@/components/ui/button";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { useReadingOn } from "@/screens/transcripts/make/words";
import { Picture } from "@/screens/library/bits";
import { type LibraryItem, useItems, useOwnFolders, useRead, useStoreNow } from "@/store";
import { keyOf } from "@/view/itemKey";
import { foundOf, playable, resultOf, wordOf } from "@/view/libraryEntries";
import { usePlayedTo } from "@/view/played";
import { readMoved, useReadMoves } from "@/view/readLast";
import { playItem, playList } from "./ask";
import { HowFar, PlayedTo, useHowFar } from "./PlayOn";

/** How many stand in the row: what was played before those is found in the Library itself. */
const MOST = 12;

/** Tells the core that the person went on with something here, never what, for usage reports. */
function useWentOn() {
  const now = useStoreNow();
  return () => {
    const s = now();
    // Lost, it is one mark less: nothing of the person's waits on it.
    if (s.device) s.edit([{ ref: s.device.ref, patch: { opened: "go_on" } }]).catch(() => {});
  };
}

/** “Go on with lesson 3”; Play, where nothing of the list was played. `inBar`: in a page's bar, its sign alone where that has little room. */
export function GoOn({ list, inBar = false }: { list: LibraryItem; inBar?: boolean }) {
  const x = useText();
  const plays = useReadingOn() && playable(list);
  const moves = useReadMoves();
  const wentOn = useWentOn();
  const { site, id } = list.ref;
  const { records } = useRead<LibraryItem>(
    plays ? { _tag: "item", where: { goOn: true, list: [{ site, id }] } } : undefined,
    `${list.revision} ${moves}`,
    1,
  );
  // Until it is known what it would say, it holds its place.
  if (!plays || records === undefined) return null;
  const on = records?.[0]?.goOn?.first ? undefined : records?.[0];
  // One in a section has that section's number, where the list's page counts on through them.
  const number =
    on?.goOn?.whole === undefined && isOf(on?.goOn?.list, list) ? on?.number : undefined;
  return (
    <Button
      size="sm"
      className={cn("shrink-0", inBar ? "h-8 @max-3xl/bar:size-8 @max-3xl/bar:px-0" : "self-start")}
      onClick={() => {
        if (on !== undefined) wentOn();
        playList(list.ref);
      }}
    >
      <Play aria-hidden className="fill-current" />
      <span className={cn(inBar && "@max-3xl/bar:sr-only")}>
        {on === undefined
          ? x.t("playing.play")
          : number === undefined
            ? x.t("library.details.goOn")
            : x.t("library.details.goOnWith", { number, word: wordOf(list) })}
      </span>
    </Button>
  );
}

/** The latest first; nothing where there is nothing to go on with. */
export function GoOnRow() {
  const x = useText();
  const name = useId();
  const plays = useReadingOn();
  const moves = useReadMoves();
  // What lay in a folder taken out is gone with it.
  const folders = useOwnFolders()?.length;
  const { records } = useRead<LibraryItem>(
    plays ? { _tag: "item", where: { goOn: true } } : undefined,
    `${moves} ${folders}`,
    MOST,
  );
  const on = records ?? [];
  const { items: lists } = useItems(
    on.flatMap(({ goOn }) =>
      [goOn?.list, goOn?.whole].filter((l): l is NonNullable<typeof l> => l !== undefined),
    ),
  );
  const named = (key: { readonly site: string; readonly id: string } | undefined) =>
    lists.find((l) => isOf(key, l));
  return on.length === 0 ? null : (
    <section aria-labelledby={name} className="flex shrink-0 flex-col gap-1 px-4 pb-3">
      <h2 id={name} className="text-xs text-muted-foreground">
        {x.t("playing.goOn")}
      </h2>
      <ul className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
        {on.map((i) => (
          <Card
            key={keyOf(i.ref)}
            item={i}
            list={named(i.goOn?.whole ?? i.goOn?.list)}
            section={i.goOn?.whole && named(i.goOn.list)}
          />
        ))}
      </ul>
    </section>
  );
}

const isOf = (
  key: { readonly site: string; readonly id: string } | undefined,
  list: LibraryItem,
): boolean => key !== undefined && keyOf(key) === keyOf(list.ref);

/** `list`: what it goes on in, whose page it opens; `section`: the part of that it lies in. */
function Card({
  item,
  list,
  section,
}: {
  item: LibraryItem;
  list: LibraryItem | undefined;
  section: LibraryItem | undefined;
}) {
  const x = useText();
  const now = useStoreNow();
  const wentOn = useWentOn();
  const title = list?.message ?? item.message;
  const far = useHowFar();
  const progress = usePlayedTo(list ?? item).progress;
  const takeOff = () => {
    const result = resultOf(item);
    const own = foundOf(item)?.ref.id;
    const of =
      result !== undefined
        ? ({ _tag: "result", id: result } as const)
        : own !== undefined
          ? ({ _tag: "found_file", id: own } as const)
          : undefined;
    if (of)
      void now()
        .leaveOff(of)
        .then(readMoved, () => {});
  };
  return (
    <li className="group/card relative flex w-72 max-w-[80%] shrink-0 rounded-lg border bg-card hover:bg-muted/60">
      <Button
        variant="ghost"
        size="block"
        aria-label={x.t("playing.playIt", { title })}
        className="min-w-0 flex-1 items-center gap-2.5 rounded-lg p-1.5 hover:bg-transparent"
        onClick={() => {
          wentOn();
          playItem(item.ref, item.goOn?.whole ?? item.goOn?.list);
        }}
      >
        <span className="relative shrink-0">
          <Picture item={item.ref} chip={item.library?.chip} className="h-13 w-23" />
          <span className="absolute inset-0 m-auto grid size-7 place-items-center rounded-full bg-black/70 text-white group-hover/card:bg-primary group-hover/card:text-primary-foreground">
            <Play aria-hidden className="ms-0.5 size-3.5 fill-current" />
          </span>
          <PlayedTo item={progress === undefined ? item : list!} />
        </span>
        <span className="min-w-0 flex-1 pe-5 text-start">
          <span className="block truncate text-sm font-medium">
            <bdi>{title}</bdi>
          </span>
          {list === undefined ? null : (
            <span className="block truncate text-xs text-muted-foreground">
              {section ? (
                <bdi>{x.joined([section.message, item.message])}</bdi>
              ) : item.number === undefined ? (
                <bdi>{item.message}</bdi>
              ) : (
                x.t("playing.part", {
                  word: wordOf(list),
                  number: item.number,
                  title: item.message,
                })
              )}
            </span>
          )}
          <span className="block truncate text-xs text-muted-foreground tabular-nums">
            <HowFar item={item} />
            {progress === undefined ? null : ` · ${far(list!, progress).count}`}
          </span>
        </span>
      </Button>
      <Hinted
        hint={x.t("playing.takeOff", { title })}
        render={
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={x.t("playing.takeOff", { title })}
            className="absolute end-1 top-1 opacity-0 group-hover/card:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
            onClick={takeOff}
          />
        }
      >
        <X aria-hidden />
      </Hinted>
    </li>
  );
}
