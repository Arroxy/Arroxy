// What the Library shows: the kind and the part of it, the folder, the sites,
// the time, the transcript and the words picked, and the sets of the core each
// part of the screen reads for them, so the pictures, the column's counts and the empty states never disagree on what a
// pick means; and what an entry's tile says of it, from its record.
//
// The first view is Everything, the chip `media`: all but plain files, which stand under
// Files, apart.  A search looks through all the Library knows, inside lists
// and among what was taken out too, and a hit says when it was taken out.
import { compareNames } from "@arroxy/contract/order";
import {
  type Action,
  type Entry,
  type LibraryItem,
  type PageOrder,
  type Result,
  useOff,
} from "@/store";
import { shared } from "@/lib/shared";
import { type Span, startOf } from "./span.ts";
import {
  type LibraryLook,
  type LibrarySort,
  keepLibraryLook,
  readLibraryLook,
} from "./tableColumns";

/** Whether this core has the Library: a release may turn it off until it is ready. */
export const useLibraryOn = (): boolean => useOff()?.has("library") === false;

/** The chips under Media, in the order the core gives a tie. */
export const kinds = [
  "videos",
  "music",
  "podcasts",
  "shows",
  "films",
  "courses",
  "books",
  "pictures",
  "documents",
] as const;
export type Chip = "media" | (typeof kinds)[number] | "files";

/** The kinds of list, as the core tells them apart. */
export const listGroups = ["playlist", "album", "channel"] as const;
/** A part of a kind: things by themselves, lists, or one kind of list. */
export type Part = "single" | "lists" | (typeof listGroups)[number];
export type Said = "kept" | "none";

/** Who made a thing, by the catalog field that says so at its site. */
export type Maker = {
  readonly field: "artist" | "albumArtist" | "uploader";
  readonly name: string;
  readonly site: string;
};

export type Picked = {
  readonly chip: Chip;
  /** Of the chip, this part alone; none is all of it. */
  readonly part?: Part | undefined;
  /** With a transcript, or without one, a list by what it holds. */
  readonly said?: Said | undefined;
  /** Site keys; none picked is every site. */
  readonly sites: ReadonlyArray<string>;
  readonly span: Span;
  /** The span's start, fixed when it was picked, so the set read stays one set. */
  readonly after?: string | undefined;
  /** What the person took out, in place of the rest. */
  readonly takenOut: boolean;
  /** Only what this one made, as the site names them. */
  readonly by?: Maker | undefined;
  /** Only what lies in this folder of the person's own. */
  readonly folder?: { readonly id: string; readonly name: string } | undefined;
  readonly text: string;
};
/** Nothing narrowed: what the Library opens on, and what Show all goes back to, so it names every field. */
export const everything: { readonly [K in keyof Required<Picked>]: Picked[K] } = {
  chip: "media",
  part: undefined,
  said: undefined,
  after: undefined,
  by: undefined,
  folder: undefined,
  sites: [],
  span: "any",
  takenOut: false,
  text: "",
};
export const withSpan = (p: Picked, span: Span, now: Date): Picked => ({
  ...p,
  span,
  after: startOf(span, now),
});
/** Whether a filter, not a chip or the search, narrows it. */
export const filtered = (p: Picked) =>
  p.sites.length > 0 ||
  p.span !== "any" ||
  p.takenOut ||
  p.by !== undefined ||
  p.folder !== undefined ||
  p.said !== undefined;
/** How many of the column's groups narrow it, what is picked in the tree as one, and who made it. */
export const narrowedBy = (p: Picked) =>
  [
    p.chip !== "media" || p.part !== undefined,
    p.sites.length > 0,
    p.span !== "any",
    p.takenOut,
    p.folder !== undefined,
    p.by !== undefined,
    p.said !== undefined,
  ].filter(Boolean).length;

// What is picked, how far the pictures were scrolled and the list whose page
// was opened last, kept for the window's life: that page or another screen,
// then back, finds all as it was, with focus on that list again.
const narrowed = shared(everything);
export const place: { top: number; opened?: string | undefined } = { top: 0 };
/** Narrows by these too, the rest as it is now. */
export const pick = (to: Partial<Picked>) => {
  place.top = 0;
  place.opened = undefined;
  narrowed.set({ ...narrowed.get(), ...to });
};
export const usePicked = narrowed.use;

// As pictures or as the table, and what the table goes by, for every window's next life too.
const look = shared(readLibraryLook());
export const useLook = look.use;
export const setLook = (to: Partial<LibraryLook>) => {
  // The filters beside the entries leave them as they are; any other look starts at their top.
  if (to.filters === undefined) {
    place.top = 0;
    place.opened = undefined;
  }
  look.set({ ...look.get(), ...to });
  keepLibraryLook(look.get());
};
/** How `find` gives each order. */
export const itemOrder: Readonly<Record<LibrarySort, PageOrder>> = {
  newest: "newest",
  oldest: { sort: "newest", reverse: true },
  largest: "largest",
  smallest: { sort: "largest", reverse: true },
  name: "name",
  name_back: { sort: "name", reverse: true },
};

const items = (where: object) => ({ _tag: "item" as const, where });
/** What the picks leave, whatever the chip and its part: the set the tree counts by. */
export const underChips = (p: Picked) =>
  items({
    shown: p.takenOut
      ? ["taken_out"]
      : p.text === ""
        ? ["entry"]
        : ["entry", "inside", "taken_out", "inside_taken_out"],
    ...(p.by === undefined
      ? p.sites.length === 0
        ? {}
        : { site: [...p.sites] }
      : { site: [p.by.site], catalog: { [p.by.field]: p.by.name } }),
    ...(p.folder === undefined ? {} : { inFolder: [p.folder.id] }),
    ...(p.after === undefined ? {} : { newest: { after: p.after } }),
    ...(p.said === undefined ? {} : { transcriptWithin: [p.said] }),
    ...(p.text === "" ? {} : { text: p.text }),
  });
/** The chips whose things Media shows: all but plain files, which a search finds there too. */
const underMedia = (p: Picked) => (p.text === "" ? kinds : ([...kinds, "files"] as const));
/** What shows now. */
export const shownBy = (p: Picked) => {
  const { where } = underChips(p);
  return items({
    ...where,
    chip: p.chip === "media" ? [...underMedia(p)] : [p.chip],
    ...(p.part === undefined
      ? {}
      : p.part === "single" || p.part === "lists"
        ? { isList: p.part === "lists" }
        : { listGroup: [p.part] }),
  });
};

type Group = { readonly key: Readonly<Record<string, string>>; readonly count: number };
/** How many each chip, and each part of it, shows. */
export type TreeCounts = Readonly<
  Partial<Record<Chip, { readonly all: number; readonly parts: Readonly<Record<Part, number>> }>>
>;
/** That under `p`, from the core's counts by chip, and of the lists by chip and kind. */
export const treeCounts = (
  p: Picked,
  byChip: ReadonlyArray<Group>,
  byList: ReadonlyArray<Group>,
): TreeCounts => {
  const none = () => ({
    all: 0,
    parts: { single: 0, lists: 0, playlist: 0, album: 0, channel: 0 },
  });
  const out: Partial<Record<Chip, ReturnType<typeof none>>> = { media: none(), files: none() };
  const media: ReadonlyArray<string> = underMedia(p);
  const into = (chip: string) => [
    (out[chip as Chip] ??= none()),
    ...(media.includes(chip) ? [out.media!] : []),
  ];
  for (const { key, count } of byChip)
    for (const c of into(key["chip"] ?? "")) {
      c.all += count;
      c.parts.single += count;
    }
  for (const { key, count } of byList)
    for (const c of into(key["chip"] ?? "")) {
      c.parts.single -= count;
      c.parts.lists += count;
      c.parts[key["listGroup"] as (typeof listGroups)[number]] += count;
    }
  return out;
};

// Two entries in the order the core pages them in, those alike the newest first; one without files last by size.
const compareItems = (sort: LibrarySort) => (a: LibraryItem, b: LibraryItem) => {
  const at = (i: LibraryItem) => Date.parse(i.library?.newest ?? "") || 0;
  const newest = at(b) - at(a);
  const size = (back: 1 | -1) => {
    const [x, y] = [a.library?.size || undefined, b.library?.size || undefined];
    return x === undefined || y === undefined
      ? Number(x === undefined) - Number(y === undefined)
      : (y - x) * back;
  };
  switch (sort) {
    case "newest":
      return newest;
    case "oldest":
      return -newest;
    case "largest":
      return size(1) || newest;
    case "smallest":
      return size(-1) || newest;
    case "name":
      return compareNames(a.message, b.message) || newest;
    case "name_back":
      return compareNames(b.message, a.message) || newest;
  }
};
/**
 * The entries read so far, in `sort`'s order.  One that joined since the
 * pages were read, and would stand after the last of them, waits for its
 * page: others not read yet belong before it.
 */
export const inOrder = (
  read: ReadonlyArray<LibraryItem>,
  ahead: { readonly last: LibraryItem; readonly joined: ReadonlySet<LibraryItem> } | undefined,
  sort: LibrarySort,
): ReadonlyArray<LibraryItem> => {
  const by = compareItems(sort);
  return read.filter((i) => !(ahead?.joined.has(i) && by(i, ahead.last) > 0)).toSorted(by);
};

/** Whether it holds things of its own page, as a playlist, an album or a course does. */
export const isList = (i: Pick<LibraryItem, "list">) => i.list !== undefined;

/** What a list calls the things in it, for a count's words. */
export type Word = "lessons" | "tracks" | "episodes" | "videos" | "items";
export const wordOf = (i: LibraryItem): Word => {
  switch (i.list?.libraryType) {
    case "courses":
      return "lessons";
    case "music":
      return "tracks";
    case "podcasts":
    case "shows":
      return "episodes";
  }
  switch (i.library?.chip) {
    case "music":
      return "tracks";
    case "videos":
      return "videos";
    default:
      return "items";
  }
};
/** Whether a list is listened to, as an album or a podcast is, where others are watched. */
export const isHeard = (i: LibraryItem): boolean =>
  i.list?.libraryType === "podcasts" || wordOf(i) === "tracks" || i.library?.chip === "podcasts";
/** What an entry is, by the word its line says: a list by its library type, else by what it holds. */
export const sortOf = (i: LibraryItem): string => {
  if (!isList(i)) return i.library?.chip ?? "videos";
  switch (i.list?.libraryType) {
    case "courses":
      return "course";
    // A playlist of songs is none; a core older than the kinds says none of them.
    case "music":
      return i.list.group === undefined ? "album" : i.list.group;
    case "podcasts":
      return "podcast";
    case "shows":
      return "show";
    case "channels":
      return "channel";
    default:
      return "playlist";
  }
};

/** Who made it, and where that is said. */
export const madeBy = (i: LibraryItem): Maker | undefined => {
  const fields =
    i.library?.chip === "music"
      ? (["artist", "albumArtist", "uploader"] as const)
      : (["uploader", "artist"] as const);
  const field = fields.find((f) => i.catalog[f] !== undefined);
  return field && { field, name: i.catalog[field]!, site: i.ref.site };
};
/** Who made it, as its line names them. */
export const makerOf = (i: LibraryItem): string | undefined => madeBy(i)?.name;

/** Of a list, how many things arrived and how many it has: those taken out aside, and those gone at their site before they could be got. */
export const arrivedOf = (i: LibraryItem) => {
  const have = i.library?.things ?? 0;
  return { have, all: have + (i.library?.missing ?? 0) + (i.library?.coming ?? 0) };
};

/** Whether all its files are away: none of them opens now. */
export const isAway = (i: LibraryItem) => {
  const l = i.library;
  const things = isList(i) ? (l?.things ?? 0) : 1;
  return things > 0 && (l?.notFound ?? 0) + (l?.offline ?? 0) >= things;
};

/** Whether it has a video or a sound, there or away, whose words can be written down; a list's things are its page's. */
export const speaks = (i: Pick<LibraryItem, "results" | "found">) =>
  [...i.results, ...(i.found ?? [])].some(
    (f) => f.state !== "deleted" && (f.kind === "video" || f.kind === "audio"),
  );
/** How many files of the person's own it has, there or on a drive that is away. */
export const ownFiles = (i: Pick<LibraryItem, "found">) =>
  (i.found ?? []).filter((f) => f.state === "present" || f.state === "offline").length;
/** Whether a video of it was downloaded and is there, whose sound can be taken out and whose picture converted. */
export const hasVideo = (i: Pick<LibraryItem, "results">) =>
  i.results.some((r) => r.state === "present" && r.kind === "video");
/**
 * What a downloaded file is made into, each a copy beside it, as the details and the menus list them: a
 * part of it, its sound alone, and another format.
 */
export const makeCodes = ["trim", "extract_audio", "convert"] as const;
export type MakeCode = (typeof makeCodes)[number];
/** Of a thing's downloads, the one that stands for it: there, whole, as it came, a video before its sound, the newest. */
export const firstFile = (results: ReadonlyArray<Result>): Result | undefined => {
  const rank = (r: Result) => [
    Number(r.state !== "present"),
    Number(r.from !== undefined || r.partCopy),
    Number(r.kind !== "video"),
    -Date.parse(r.made),
  ];
  return results.toSorted((a, b) => {
    const [x, y] = [rank(a), rank(b)];
    const n = x.findIndex((v, i) => v !== y[i]);
    return n < 0 ? 0 : x[n]! - y[n]!;
  })[0];
};

/** One of a thing's files, by what the core knows it by. */
export type Which = { readonly result: string } | { readonly own: string };
/** The one played first: a download's, unless the person's own alone is there. */
export const firstFileOf = (
  item: LibraryItem,
  results: ReadonlyArray<Result>,
): Which | undefined => {
  const best = firstFile(results);
  const own = foundOf(item);
  if (own && (best === undefined || (best.state !== "present" && own.state === "present")))
    return { own: own.ref.id };
  const id = best?.ref.id ?? resultOf(item);
  return id === undefined ? undefined : { result: id };
};
/** Whether Play is offered on it: a video or a sound that is there, or a list of them. */
export const playable = (i: LibraryItem): boolean =>
  !isAway(i) &&
  i.library !== undefined &&
  i.library.chip !== "documents" &&
  i.library.chip !== "files" &&
  (isList(i) || i.library.length !== undefined);

/** The result its Open and Show in folder act on: its newest that is there, else its newest not removed, else one of a part of it, as a clip. */
export const resultOf = (i: LibraryItem): string | undefined =>
  (
    i.results.find((r) => r.state === "present") ??
    i.results.find((r) => r.state !== "deleted" && r.results.length > 0)
  )?.results[0]?.id ?? (i.parts?.find((p) => p.state === "present") ?? i.parts?.[0])?.result.id;

/**
 * Its file in a folder of the person's own that Open and Show in folder act
 * on where no download of it is there: one that is there first; none for a
 * thing with none.
 */
export const foundOf = (i: LibraryItem) =>
  i.found?.find((f) => f.state === "present") ?? i.found?.[0];
/** The actions of a thing's own file in the person's folders, where no download's file does as well. */
export const foundActions = (i: LibraryItem): ReadonlyArray<Action> | undefined => {
  const down = i.results.some((r) => r.state === "present");
  const f = down ? undefined : foundOf(i);
  // A download that is away still says so itself, unless the person's own file is there.
  return f === undefined || (f.state !== "present" && resultOf(i) !== undefined)
    ? undefined
    : (f.actions as ReadonlyArray<Action>);
};

/** What an entry is called: as its list names it, or, where that gives it no name, as its thing is, once that is read. */
export const nameOfEntry = (
  e: Pick<Entry, "message" | "leadsTo">,
  item: Pick<LibraryItem, "message"> | undefined,
): string => (e.message === e.leadsTo.id ? (item?.message ?? "") : e.message);

/** How an entry of a list stands on the list's page. */
export type Standing =
  | { readonly _tag: "here" }
  | { readonly _tag: "taken_out" }
  | { readonly _tag: "coming" }
  | { readonly _tag: "gone" }
  | { readonly _tag: "trashed" }
  | { readonly _tag: "missing"; readonly task: string | undefined };
/** Whether files stand behind a result's state, wherever they are now. */
const stands = (state: string) => ["present", "offline", "not_found"].includes(state);
/**
 * From its own record and, once it is read, its item's.  It is here as the
 * list keeps it: a song whose video alone the Library has didn't arrive.
 */
export const standingOf = (e: Entry, item: LibraryItem | undefined): Standing => {
  const kept = e.decisions.flatMap(({ decision: d }) => (d._tag === "kept" ? [d] : []));
  if (item?.library?.shown === "taken_out") return { _tag: "taken_out" };
  // Of a folder of the person's own, which holds what it holds: nothing of it was to arrive.
  if (e.decisions.length === 0) return { _tag: "here" };
  const files = [
    ...(item?.results.filter((r) => stands(r.state)) ?? []),
    ...(item?.found?.filter((f) => stands(f.state)) ?? []),
  ].map((f) => f.kind);
  if (kept.some((d) => stands(d.result) || files.includes(d.made ?? d.kind)))
    return { _tag: "here" };
  if (kept.some((d) => d.taskState?._tag === "queued" || d.taskState?._tag === "active"))
    return { _tag: "coming" };
  if (kept.some((d) => d.result === "deleted")) return { _tag: "trashed" };
  if (e.gone) return { _tag: "gone" };
  const task = kept.at(-1)?.task;
  return { _tag: "missing", task: task?._tag === "task" ? task.id : undefined };
};
