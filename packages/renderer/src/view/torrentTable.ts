// Torrents as a table and as cards: the columns they have, what each is ordered
// by, and how the page looks, kept for this device.
import type { Torrent } from "@/store";
import type { ColumnId, TableOf } from "./tableColumns";
import { columnSizes } from "./tableColumns";
import { placesOf } from "@arroxy/client/torrentLine";
import { leftOf, ruleOf, SHARE_BACK, type Sharing, wholeOf } from "./torrents";

const ids = [
  "name",
  "status",
  "progress",
  "size",
  "have",
  "rest",
  "down",
  "up",
  "left",
  "line",
  "downLimit",
  "upLimit",
  "seeds",
  "peers",
  "copies",
  "ratio",
  "sent",
  "stops",
  "sharedFor",
  "activeFor",
  "files",
  "pieces",
  "folder",
  "private",
  "tracker",
  "added",
  "ended",
  "comment",
  "category",
  "tags",
] as const satisfies ReadonlyArray<ColumnId>;
export type TorrentColumn = (typeof ids)[number];
/** By a column, its values going up the list's length or down. */
export type TorrentSort = `${TorrentColumn}_${"up" | "down"}`;

// The states as they matter to the person: what needs them first, what is over last.
const standing: ReadonlyArray<Torrent["state"]> = [
  "needs_you",
  "choosing",
  "retrying",
  "downloading",
  "finding",
  "checking",
  "moving",
  "waiting",
  "paused",
  "sharing",
  "ended",
  "removing",
];

/** What of each column a torrent is ordered by; none goes last either way. */
export const valueOf = (
  t: Torrent,
  id: Exclude<TorrentColumn, "line">,
  usual: Sharing = SHARE_BACK,
): number | string | undefined => {
  const whole = wholeOf(t);
  switch (id) {
    case "name":
      return t.message;
    case "status":
      return standing.indexOf(t.state);
    case "progress":
      return whole === undefined ? undefined : whole === 0 ? 1 : t.done / whole;
    case "size":
      return whole;
    case "have":
      return t.done;
    case "rest":
      return whole === undefined ? undefined : Math.max(0, whole - t.done);
    case "down":
      return t.now?.down ?? 0;
    case "up":
      return t.now?.up ?? 0;
    case "left":
      return leftOf(t);
    case "downLimit":
      return t.spec.down;
    case "upLimit":
      return t.spec.up;
    case "seeds":
      return t.now?.seeds;
    case "peers":
      return t.now?.peers;
    case "copies":
      return t.finished === undefined ? t.now?.copies : undefined;
    case "ratio":
      return ratioOf(t);
    case "sent":
      return t.sent;
    case "stops": {
      const rule = ruleOf(t, usual);
      return rule._tag === "share_none"
        ? 0
        : rule._tag === "share_ever"
          ? Infinity
          : // By time alone, after all that end by their ratio: the two don't compare.
            (rule.ratio ?? (rule.hours === undefined ? Infinity : 1e9 + rule.hours));
    }
    case "sharedFor":
      return t.sharedFor;
    case "activeFor":
      return t.activeFor;
    case "files":
      return t.fileCount;
    case "pieces":
      return t.pieces?.count;
    case "folder":
      return t.folder;
    case "private":
      return t.private ? 1 : 0;
    case "tracker":
      return t.tracker;
    case "added":
      return Date.parse(t.added);
    case "ended": {
      const at = t.ended?.at ?? t.finished;
      return at === undefined ? undefined : Date.parse(at);
    }
    case "comment":
      return t.comment;
    case "category":
      return t.category?.name;
    case "tags":
      return t.tags?.join(", ");
  }
};
/** How many times what was downloaded was sent; none while there is nothing to go by. */
export const ratioOf = (t: Torrent): number | undefined => {
  const of = Math.max(t.received, t.done);
  return of === 0 ? undefined : t.sent / of;
};

/** Those whose values move as the person looks: ordered as the heading was pressed, or rows would change places under the pointer. */
const moving: ReadonlySet<TorrentColumn> = new Set([
  "status",
  "progress",
  "have",
  "rest",
  "down",
  "up",
  "left",
  "seeds",
  "peers",
  "copies",
  "ratio",
  "sent",
  "sharedFor",
  "activeFor",
]);
const columnOf = (sort: TorrentSort) => sort.slice(0, sort.lastIndexOf("_")) as TorrentColumn;
export const moves = (sort: TorrentSort) => moving.has(columnOf(sort));

/** `ts` in the order `sort`, the newest first among equals. */
export const ordered = (
  ts: ReadonlyArray<Torrent>,
  sort: TorrentSort,
  lang: string,
  usual?: Sharing,
): ReadonlyArray<Torrent> => {
  const id = columnOf(sort);
  const by = sort.endsWith("_up") ? 1 : -1;
  const words = new Intl.Collator(lang, { numeric: true });
  const newest = (a: Torrent, b: Torrent) => Date.parse(b.added) - Date.parse(a.added);
  const places = id === "line" ? placesOf(ts) : undefined;
  return ts
    .map((t) => ({
      t,
      v: id === "line" ? places?.get(t.ref.id) : valueOf(t, id, usual),
    }))
    .sort((a, b) => {
      if (a.v === undefined || b.v === undefined)
        return a.v === b.v ? newest(a.t, b.t) : a.v === undefined ? 1 : -1;
      const n =
        typeof a.v === "string" || typeof b.v === "string"
          ? words.compare(String(a.v), String(b.v))
          : a.v === b.v
            ? 0
            : a.v - b.v;
      return n === 0 ? newest(a.t, b.t) : by * n;
    })
    .map(({ t }) => t);
};

// Those it starts with, the first first: as many as the room holds.
const usualOnes: ReadonlyArray<TorrentColumn> = [
  "status",
  "size",
  "down",
  "up",
  "left",
  "seeds",
  "peers",
  "ratio",
  "category",
  "added",
  "sent",
  "folder",
];
// Its words are sentences, such as why one can't go on.
const sizes = { status: 268 } as const;
const startOf = (id: TorrentColumn) => (id === "status" ? sizes.status : columnSizes[id].size);
// What the row's edges, its buttons and its ⋯ take beside the columns, in px.
const EDGES = 100;
const startsIn = (width: number): ReadonlySet<ColumnId> => {
  let room = width * 16 - EDGES - columnSizes.name.size;
  return new Set(
    usualOnes.filter((id) => {
      const fits = startOf(id) <= room;
      // None after the first that doesn't fit: a less needed one in its place would puzzle.
      room = fits ? room - startOf(id) : 0;
      return fits;
    }),
  );
};
const words: ReadonlySet<TorrentColumn> = new Set([
  "name",
  "status",
  "folder",
  "tracker",
  "comment",
  "category",
  "tags",
]);
export const torrentTable: TableOf<TorrentSort> = {
  key: "arroxy.torrents.columns",
  ids,
  sizes,
  starts: (id, width) => id === "name" || startsIn(width).has(id),
  sorts: Object.fromEntries(
    ids.map((id) => [id, words.has(id) ? [`${id}_up`, `${id}_down`] : [`${id}_down`, `${id}_up`]]),
  ) as TableOf<TorrentSort>["sorts"],
  ascending: new Set(ids.map((id): TorrentSort => `${id}_up`)),
};
/** The room the table needs, and the details under the list, in rem at the usual text size. */
export const TABLE_ROOM = 45;
/** What the filters beside the list need in all, in rem: to stand there, and to do so before the person says. */
export const FILTER_ROOM = { least: 30.5, usual: 72 } as const;

/** The orders the menu offers for cards, which have no headings to press. */
export const cardSorts = [
  "added_down",
  "name_up",
  "size_down",
  "down_down",
  "ratio_down",
] as const satisfies ReadonlyArray<TorrentSort>;

export const groupings = ["state", "category", "none"] as const;
/** How the page looks and asks on this device. */
export type TorrentLook = {
  readonly table: boolean;
  readonly sort: TorrentSort;
  /** By what they do, by category, or all in one. */
  readonly groups: (typeof groupings)[number];
  /** Whether the details open under the list where there is room, else beside it. */
  readonly under: boolean;
  /** How much of the height the details under it take, in percent. */
  readonly height: number;
  /** Whether what is pasted or dropped is asked about first, or starts at once. */
  readonly asks: boolean;
  /** Whether Downloads has its one line about torrents. */
  readonly line: boolean;
  /** Whether the filters stand beside the list; until the person says, where there is much room. */
  readonly filters?: boolean | undefined;
  /** Whether the person answered the offer to open magnet links in Arroxy. */
  readonly offered: boolean;
};
const key = "arroxy.torrents.view";
// A table first, unlike Downloads: who comes from a torrent app looks for one.
const asItComes: TorrentLook = {
  table: true,
  sort: "added_down",
  groups: "state",
  under: true,
  height: 45,
  asks: true,
  line: true,
  offered: false,
};
export const readTorrentLook = (): TorrentLook => {
  let kept: Partial<Record<keyof TorrentLook, unknown>> = {};
  try {
    kept = (JSON.parse(localStorage.getItem(key) ?? "null") ?? {}) as typeof kept;
  } catch {
    // As it comes.
  }
  const { table, sort, groups, under, height, asks, line, filters, offered } = kept;
  const sorts = Object.values(torrentTable.sorts).flat() as ReadonlyArray<TorrentSort>;
  return {
    table: table !== false,
    sort: sorts.find((s) => s === sort) ?? asItComes.sort,
    groups: groupings.find((g) => g === groups) ?? asItComes.groups,
    under: under !== false,
    height: typeof height === "number" && height >= 15 && height <= 85 ? height : asItComes.height,
    asks: asks !== false,
    line: line !== false,
    filters: typeof filters === "boolean" ? filters : undefined,
    offered: offered === true,
  };
};
export const keepTorrentLook = (l: TorrentLook) => {
  try {
    localStorage.setItem(key, JSON.stringify(l));
  } catch {
    // Not kept: the next window starts as it comes.
  }
};
