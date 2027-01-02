// The Torrents page's filters: a column beside the list, or behind a button where
// there is no room for one, and a chip for each that is picked.
import type { ReactNode } from "react";
import {
  CircleAlert,
  Folder,
  ListFilter,
  MoreHorizontal,
  Pause,
  Plus,
  Radio,
  Tag,
  Zap,
} from "lucide-react";
import { Mark, PickedChip } from "@/components/filter-bar";
import { FilterColumn } from "@/components/filter-column";
import { Hinted } from "@/components/hint";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useText } from "@/i18n";
import { focusFromNowhere } from "@/lib/focus";
import type { Torrent, TorrentCategory } from "@/store";
import {
  fits,
  folderNames,
  linesOf,
  type Narrowed,
  type Narrowing,
  narrowings,
  NO_TRACKER,
  NONE,
  tagNames,
  TRACKERS_FAIL,
} from "@/view/torrentFilters";
import type { TorrentActs } from "./acts";
import { GroupItems, toOf } from "./sorting";

/** What a drag of torrents from the list carries: their ids, one a line. */
export const DRAGGED = "application/x-arroxy-torrents";

export type Narrow = {
  readonly to: Narrowed;
  readonly set: (to: Narrowed) => void;
  readonly all: ReadonlyArray<Torrent>;
  /** Those the chips and Find leave. */
  readonly shown: ReadonlyArray<Torrent>;
  readonly categories: ReadonlyArray<TorrentCategory>;
  readonly acts: TorrentActs;
};
const countOf = (to: Narrowed) => narrowings.filter((by) => to[by] !== undefined).length;

/** What a value is called; `alone`: with no heading over it that says of what. */
function useNames({ all, to, categories }: Narrow, alone = false) {
  const x = useText();
  const tags = tagNames(all);
  const folders = folderNames([
    ...new Set([...all.map((t) => t.folder), ...(to.folder === undefined ? [] : [to.folder])]),
  ]);
  return (by: Narrowing, key: string): string => {
    switch (by) {
      case "moves":
        return x.t(key === "yes" ? "torrents.narrow.moving" : "torrents.narrow.still");
      case "category":
        return key === NONE
          ? x.t(alone ? "torrents.narrow.noCategory" : "torrents.narrow.none")
          : (categories.find((c) => c.ref.id === key)?.message ?? key);
      case "tag":
        return key === NONE
          ? x.t(alone ? "torrents.narrow.noTag" : "torrents.narrow.none")
          : (tags.get(key) ?? key);
      case "tracker":
        if (key === TRACKERS_FAIL)
          return x.t(alone ? "torrents.narrow.failingLong" : "torrents.narrow.failing");
        return key === NO_TRACKER
          ? x.t(alone ? "torrents.narrow.noTrackerLong" : "torrents.narrow.noTracker")
          : key;
      case "folder":
        return folders.get(key) ?? key;
    }
  };
}

function Column({ narrow, className }: { narrow: Narrow; className?: string }) {
  const x = useText();
  const { to, set, all, shown, categories, acts } = narrow;
  const nameOf = useNames(narrow);
  const icon = (by: Narrowing, key: string): ReactNode =>
    by === "folder" || by === "category" ? (
      <Folder aria-hidden />
    ) : by === "tag" ? (
      <Tag aria-hidden />
    ) : key === TRACKERS_FAIL ? (
      <CircleAlert aria-hidden />
    ) : by === "tracker" ? (
      <Radio aria-hidden />
    ) : key === "yes" ? (
      <Zap aria-hidden />
    ) : (
      <Pause aria-hidden />
    );
  const menu = (by: "category" | "tag", key: string, name: string) => (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={x.t("queue.moreFor", { title: name })}
          />
        }
      >
        <MoreHorizontal aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-auto max-w-72 min-w-48">
        {by === "category" ? (
          <GroupItems
            ts={all.filter((t) => t.category?.id === key)}
            acts={acts}
            category={categories.find((c) => c.ref.id === key)}
          />
        ) : (
          <GroupItems ts={all.filter((t) => fits(t, { tag: key }))} acts={acts} tag={name} />
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
  /** What was dragged here from the list gets the category or the tag. */
  const drop = (by: "category" | "tag", key: string) => (data: string) => {
    const ids = new Set(data.split("\n"));
    const ts = all.filter((t) => ids.has(t.ref.id));
    const c = categories.find((q) => q.ref.id === key);
    if (by === "tag") void acts.tag(ts, nameOf(by, key), true);
    else if (c || key === NONE) void acts.categorise(ts, c && toOf(c));
  };
  const own = (by: Narrowing, key: string, label: string) => {
    if (by !== "category" && by !== "tag") return {};
    const sorts = by === "category" || key !== NONE;
    return {
      ...(key === NONE ? {} : { beside: menu(by, key, label) }),
      ...(sorts ? { takes: { type: DRAGGED, drop: drop(by, key) } } : {}),
    };
  };
  const add = x.t("torrents.sort.newCategory");
  const groups = narrowings.map((by) => ({
    key: by,
    label: x.t(`torrents.narrow.${by}`),
    lines: linesOf(by, all, shown, to, categories, x.lang).map((l) => {
      const label = nameOf(by, l.key);
      return { ...l, label, icon: icon(by, l.key), ...own(by, l.key, label) };
    }),
    picked: to[by],
    onPick: (key: string | undefined) => set({ ...to, [by]: key }),
    ...(by === "category" && {
      beside: (
        <Hinted
          hint={add}
          render={
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={add}
              onClick={() => acts.newCategory([])}
            />
          }
        >
          <Plus aria-hidden />
        </Hinted>
      ),
    }),
  }));
  return (
    <FilterColumn
      className={className ?? ""}
      // A tag is made by putting it on a torrent, so with none there is nothing to show of them.
      groups={groups.filter((g) => g.key !== "tag" || g.lines.length > 0)}
    />
  );
}

/** The filters beside the list. */
export const NarrowColumn = ({ narrow }: { narrow: Narrow }) => (
  <Column narrow={narrow} className="w-54 shrink-0 border-e" />
);

/** Shows and hides them, or with no room for them, `onOpen` absent, opens them over the list. */
export function NarrowButton({
  narrow,
  open,
  onOpen,
}: {
  narrow: Narrow;
  open: boolean;
  onOpen?: ((to: boolean) => void) | undefined;
}) {
  const x = useText();
  const on = countOf(narrow.to);
  const shows = onOpen !== undefined && open;
  const name = x.t(
    onOpen === undefined ? "queue.filters" : shows ? "library.column.hide" : "library.column.show",
  );
  const button = (
    <Button
      variant="outline"
      size="icon"
      data-filters=""
      className="relative shrink-0"
      aria-label={on > 0 && !shows ? x.t("library.column.on", { count: on }) : name}
      {...(onOpen && { "aria-expanded": open, onClick: () => onOpen(!open) })}
    />
  );
  const mark = (
    <>
      <ListFilter aria-hidden />
      {on > 0 ? <Mark /> : null}
    </>
  );
  if (onOpen)
    return (
      <Hinted hint={name} render={button}>
        {mark}
      </Hinted>
    );
  return (
    <Popover>
      <PopoverTrigger render={button}>{mark}</PopoverTrigger>
      <PopoverContent
        align="end"
        capped
        aria-label={name}
        className="w-64 max-w-[calc(100vw-1rem)] gap-0 overflow-hidden p-0"
      >
        <Column narrow={narrow} className="max-h-full" />
      </PopoverContent>
    </Popover>
  );
}

/** What is picked, each with a press that takes it off. */
export function NarrowChips({ narrow, className }: { narrow: Narrow; className: string }) {
  const nameOf = useNames(narrow, true);
  const { to, set } = narrow;
  const picked = narrowings.flatMap((by) => (to[by] === undefined ? [] : [[by, to[by]] as const]));
  return picked.length === 0 ? null : (
    <div className={className}>
      {picked.map(([by, key]) => (
        <PickedChip
          key={by}
          name={nameOf(by, key)}
          onOff={() => {
            set({ ...to, [by]: undefined });
            // It goes with the press: on to the next one, or to where they are picked.
            focusFromNowhere(
              () =>
                document.querySelector<HTMLElement>("[data-picked-filter]") ??
                document.querySelector<HTMLElement>("[data-filters]"),
            );
          }}
        />
      ))}
    </div>
  );
}
