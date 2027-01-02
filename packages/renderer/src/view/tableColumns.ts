// The columns of a table, Downloads' or the Library's: which it has, which
// show, in what order and how wide, kept for this device, with whether
// Downloads shows cards or the table.  A column the person never touched
// follows the window's room: the usual few, and in a wide window more.
import { filledIn, placedAt as takingPlace } from "../lib/order";
import type { DoneSort } from "./doneSort";

export const columnIds = [
  "name",
  "type",
  "length",
  "status",
  "progress",
  "size",
  "speed",
  "left",
  "channel",
  "by",
  "site",
  "quality",
  "added",
  "ended",
  "folder",
  // Torrents' alone.
  "have",
  "rest",
  "down",
  "up",
  "downLimit",
  "upLimit",
  "line",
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
  "private",
  "tracker",
  "comment",
  "category",
  "tags",
] as const;
const torrentsOwn: ReadonlySet<string> = new Set(columnIds.slice(columnIds.indexOf("have")));
export type ColumnId = (typeof columnIds)[number];
/** Every column but the name, which always shows, first, in the room the others leave. */
export type CellId = Exclude<ColumnId, "name">;

/** How wide each starts, in px at the usual text size, and the least it may be. */
export const columnSizes: Readonly<
  Record<ColumnId, { readonly size: number; readonly min: number }>
> = {
  name: { size: 220, min: 160 },
  type: { size: 96, min: 64 },
  length: { size: 92, min: 64 },
  status: { size: 180, min: 120 },
  progress: { size: 88, min: 64 },
  size: { size: 84, min: 64 },
  speed: { size: 92, min: 72 },
  left: { size: 92, min: 72 },
  channel: { size: 120, min: 80 },
  by: { size: 140, min: 80 },
  site: { size: 120, min: 72 },
  quality: { size: 104, min: 56 },
  added: { size: 140, min: 80 },
  ended: { size: 136, min: 80 },
  folder: { size: 240, min: 100 },
  have: { size: 100, min: 64 },
  rest: { size: 92, min: 64 },
  down: { size: 92, min: 64 },
  up: { size: 92, min: 64 },
  downLimit: { size: 104, min: 64 },
  upLimit: { size: 92, min: 64 },
  line: { size: 104, min: 56 },
  seeds: { size: 84, min: 56 },
  peers: { size: 84, min: 56 },
  copies: { size: 108, min: 56 },
  ratio: { size: 72, min: 56 },
  sent: { size: 100, min: 64 },
  stops: { size: 140, min: 80 },
  sharedFor: { size: 108, min: 64 },
  activeFor: { size: 108, min: 64 },
  files: { size: 72, min: 48 },
  pieces: { size: 160, min: 80 },
  private: { size: 84, min: 56 },
  tracker: { size: 160, min: 80 },
  comment: { size: 200, min: 80 },
  category: { size: 116, min: 64 },
  tags: { size: 120, min: 64 },
};

/** From how much room, in rem at the usual text size, the table starts with all its columns: what they start with, on glass too, whose pane has a margin. */
export const WIDE_ROOM = 102;
/** From how much, in rem, it starts with the channel: under it the names, which the person looks for, would lose more than the channel says. */
const CHANNEL_ROOM = 54;
/** The room the name takes before the other columns grow, in px at the usual text size. */
const nameRoom = 360;
/** What the row's edges, its button and its ⋯ take beside the columns, in px. */
const EDGES = 100;
/** The status's start where it says a running download's speed and time left too, in px at the usual text size. */
const STATUS_WITH_BOTH = 232;
/** How wide a column of the table `of` starts, whatever shows beside it. */
export const sizeIn = (of: TableOf<string>, id: ColumnId) => of.sizes?.[id] ?? columnSizes[id].size;
/**
 * How wide a column starts in `width` rem of room, in px at the usual text
 * size: the status wider while neither the speed nor the time left has a
 * column of its own, but not in a window without room for the channel, nor
 * where the columns that show, at their starting widths, would leave the
 * names less than their own start, since the names need it more.
 */
export const startOf = (
  of: TableOf<string>,
  id: ColumnId,
  visible: Readonly<Record<ColumnId, boolean>>,
  width: number,
): number => {
  const size = sizeIn(of, id);
  if (id !== "status" || !of.ids.includes("speed") || width < CHANNEL_ROOM) return size;
  if (visible.speed || visible.left) return size;
  const names = columnIds.reduce(
    (left, c) => (c === "name" || c === "status" || !visible[c] ? left : left - sizeIn(of, c)),
    width * 16 - EDGES - STATUS_WITH_BOTH,
  );
  return names < columnSizes.name.size ? size : STATUS_WITH_BOTH;
};
/** How many times their starting widths the columns get in `width` rem, never less nor much more. */
export const shareOf = (
  of: TableOf<string>,
  visible: Readonly<Record<ColumnId, boolean>>,
  width: number,
) => {
  const others = columnIds.filter((id) => id !== "name" && visible[id]);
  const start = others.reduce((n, id) => n + startOf(of, id, visible, width), nameRoom);
  return Math.min(1.6, Math.max(1, (width * 16 - EDGES) / start));
};

/** Columns of figures, which line up at their end. */
export const figures: ReadonlySet<ColumnId> = new Set([
  "progress",
  "size",
  "speed",
  "left",
  "have",
  "rest",
  "down",
  "up",
  "downLimit",
  "upLimit",
  "line",
  "seeds",
  "peers",
  "copies",
  "ratio",
  "sent",
  "sharedFor",
  "activeFor",
  "files",
]);

/** One of the window's tables: `Sort`, the orders its headings give. */
export type TableOf<Sort extends string> = {
  /** Where this device keeps its layout. */
  readonly key: string;
  readonly ids: ReadonlyArray<ColumnId>;
  /** The columns that start at another width here than `columnSizes` says, in px at the usual text size. */
  readonly sizes?: Partial<Readonly<Record<ColumnId, number>>>;
  /** Whether a column the person never touched shows in `width` rem of room. */
  readonly starts: (id: ColumnId, width: number) => boolean;
  /** The orders a column's heading gives, on the first press and on the next; a column without any can't be sorted by. */
  readonly sorts: Partial<Readonly<Record<ColumnId, readonly [Sort, Sort]>>>;
  /** Of those orders, the ones whose values go up the list's length; absent, `ascending` says it. */
  readonly ascending?: ReadonlySet<Sort>;
};

const usual: ReadonlySet<ColumnId> = new Set(["name", "status", "size", "channel", "ended"]);
/** Shown only once picked: a list of videos alone would say the same word in every row, and a running row's status says its percent. */
const onRequest: ReadonlySet<ColumnId> = new Set(["type", "progress"]);
/**
 * Downloads'.  Speed and time left don't sort: they would move rows under the
 * pointer, as progress doesn't, whose order stays as the press took it
 * (`progressTaken`).  The core has no order for the others.
 */
export const downloadsTable: TableOf<DoneSort> = {
  key: "arroxy.downloads.columns",
  ids: columnIds.filter((id) => id !== "length" && id !== "by" && !torrentsOwn.has(id)),
  starts: (id, width) =>
    id === "channel"
      ? width >= CHANNEL_ROOM
      : usual.has(id) || (width >= WIDE_ROOM && !onRequest.has(id)),
  sorts: {
    name: ["name", "name_back"],
    size: ["largest", "smallest"],
    added: ["added", "added_oldest"],
    ended: ["ended", "ended_oldest"],
    site: ["site", "site_back"],
    channel: ["channel", "channel_back"],
    quality: ["best", "worst"],
    status: ["status", "status_back"],
    folder: ["folder", "folder_back"],
    progress: ["furthest", "least"],
  },
};

/** The orders of the Library's table: the core has no other for its things. */
export const librarySorts = [
  "newest",
  "oldest",
  "largest",
  "smallest",
  "name",
  "name_back",
] as const;
export type LibrarySort = (typeof librarySorts)[number];
/** From how much room, in rem, the Library's table starts with who made each thing. */
const BY_ROOM = 66;
/** The Library's. */
export const libraryTable: TableOf<LibrarySort> = {
  key: "arroxy.library.columns",
  ids: ["name", "type", "length", "status", "by", "size", "site", "added"],
  // Its status is mostly empty and its dates have no time; the names need the room.
  sizes: { type: 80, length: 84, status: 132, added: 108 },
  starts: (id, width) =>
    id === "by" ? width >= BY_ROOM : id === "site" ? width >= WIDE_ROOM : true,
  sorts: {
    name: ["name", "name_back"],
    size: ["largest", "smallest"],
    added: ["newest", "oldest"],
  },
};

/** The orders whose values go up the list's length, as `aria-sort` says it. */
export const ascending: ReadonlySet<DoneSort | LibrarySort> = new Set([
  "name",
  "smallest",
  "added_oldest",
  "ended_oldest",
  "oldest",
  "site",
  "channel",
  "worst",
  "status",
  "folder",
  "least",
]);

/** What the person changed of the columns; what is absent is as it comes. */
export type Layout = {
  readonly shown: Readonly<Partial<Record<ColumnId, boolean>>>;
  readonly order: ReadonlyArray<ColumnId>;
  readonly sizes: Readonly<Partial<Record<ColumnId, number>>>;
};
export const untouched: Layout = { shown: {}, order: [], sizes: {} };

/** Whether each column shows in `width` rem of room, at the usual text size. */
export const visibleIn = (
  of: TableOf<string>,
  l: Layout,
  width: number,
): Record<ColumnId, boolean> =>
  Object.fromEntries(
    columnIds.map((id) => [
      id,
      of.ids.includes(id) && (id === "name" || (l.shown[id] ?? of.starts(id, width))),
    ]),
  ) as Record<ColumnId, boolean>;

/** Every column in order, one a later version adds beside the column it comes after. */
export const orderIn = (of: TableOf<string>, l: Layout): ReadonlyArray<ColumnId> => {
  const others = (ids: ReadonlyArray<ColumnId>) => ids.filter((id) => id !== "name");
  return ["name", ...filledIn(others(l.order), others(of.ids))];
};

/** `order` with a column moved by one place among those that show; the same where it can't. */
export const moved = (
  order: ReadonlyArray<ColumnId>,
  visible: Readonly<Record<ColumnId, boolean>>,
  id: ColumnId,
  by: 1 | -1,
): ReadonlyArray<ColumnId> => {
  const shown = order.filter((c) => visible[c]);
  const to = shown[shown.indexOf(id) + by];
  return id === "name" || to === undefined || to === "name" ? order : placedAt(order, id, to);
};
/** `order` with a column dropped on another, taking its place. */
export const placedAt = (
  order: ReadonlyArray<ColumnId>,
  id: ColumnId,
  on: ColumnId,
): ReadonlyArray<ColumnId> => (id === "name" || on === "name" ? order : takingPlace(order, id, on));

const read = (key: string): unknown => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
};
const keep = (key: string, value: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Not kept: the next window starts as it comes.
  }
};

/** The columns as last left on this device, without what this version doesn't know. */
export const readLayout = (of: TableOf<string>): Layout => {
  const kept = read(of.key) as Partial<Record<keyof Layout, unknown>> | null;
  const known = (id: string): id is ColumnId => (of.ids as ReadonlyArray<string>).includes(id);
  const only = (of: unknown, type: "boolean" | "number") =>
    Object.fromEntries(
      Object.entries(typeof of === "object" && of !== null ? of : {}).filter(
        ([id, v]) => known(id) && typeof v === type,
      ),
    );
  return {
    shown: only(kept?.shown, "boolean"),
    sizes: only(kept?.sizes, "number"),
    order: Array.isArray(kept?.order)
      ? [...new Set(kept.order.filter((id): id is ColumnId => typeof id === "string" && known(id)))]
      : [],
  };
};
export const keepLayout = (of: TableOf<string>, l: Layout) => keep(of.key, l);

const libraryKey = "arroxy.library.view";
/** How the Library shows: as pictures until the table is picked on this device, and what the table goes by. */
/** `filters`: whether the column of filters stands beside the entries. */
export type LibraryLook = {
  readonly table: boolean;
  readonly sort: LibrarySort;
  readonly filters: boolean;
};
export const readLibraryLook = (): LibraryLook => {
  const kept = read(libraryKey) as Partial<Record<keyof LibraryLook, unknown>> | null;
  return {
    table: kept?.table === true,
    sort: librarySorts.find((s) => s === kept?.sort) ?? "newest",
    filters: kept?.filters !== false,
  };
};
export const keepLibraryLook = (l: LibraryLook) => keep(libraryKey, l);

export const views = ["line", "cards", "table"] as const;
/** The queue by site, or every download as cards or as a table. */
export type View = (typeof views)[number];
const viewKey = "arroxy.downloads.view";
/** Cards until another is picked on this device. */
export const readView = (): View => views.find((v) => v === read(viewKey)) ?? "cards";
export const keepView = (v: View) => keep(viewKey, v);

const weakKey = "arroxy.translate.agreed";
/** The languages a person agreed to have translated into though Arroxy's own translator is less exact in them. */
export const readAgreed = (): ReadonlyArray<string> => {
  const kept = read(weakKey);
  return Array.isArray(kept) ? kept.filter((l) => typeof l === "string") : [];
};
export const keepAgreed = (language: string) =>
  keep(weakKey, [...new Set([...readAgreed(), language])]);

const lineKey = "arroxy.downloads.lineSeen";
/** Whether the queue by site was ever opened on this device, so it needs no tip. */
export const readLineSeen = (): boolean => read(lineKey) === true || readView() === "line";
export const keepLineSeen = () => keep(lineKey, true);

const hintKey = "arroxy.downloads.tableHint";
/** Whether the table was tried on this device, or the line that offered it before its tip did was closed. */
export const readHinted = (): boolean => read(hintKey) === true;
export const keepHinted = () => keep(hintKey, true);

const awayKey = "arroxy.downloads.tipAway";
/** Whether the tip `id` was put away unanswered on this device on `day`, for the rest of which it stays away. */
export const readAway = (id: string, day: string): boolean => {
  const kept = read(awayKey) as { readonly id?: unknown; readonly day?: unknown } | null;
  return kept?.id === id && kept.day === day;
};
export const keepAway = (id: string, day: string) => keep(awayKey, { id, day });
