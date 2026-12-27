// What the Library shows: the chip, the sites, the time and the words picked,
// and the sets of the core each part of the screen reads for them, so the
// pictures, the chips' counts and the empty states never disagree on what a
// pick means; and what an entry's tile says of it, from its record.
//
// The first view is Media: everything but plain files, which stand under
// Files, apart.  A search looks through all the Library knows, inside lists
// and among what was taken out too, and a hit says when it was taken out.
import { compareNames } from "@arroxy/contract/order";
import { type Action, type Entry, type LibraryItem, type PageOrder, useOff } from "@/store";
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

export type Picked = {
  readonly chip: Chip;
  /** Site keys; none picked is every site. */
  readonly sites: ReadonlyArray<string>;
  readonly span: Span;
  /** The span's start, fixed when it was picked, so the set read stays one set. */
  readonly after?: string | undefined;
  /** What the person took out, in place of the rest. */
  readonly takenOut: boolean;
  /** Only what lies in this folder of the person's own. */
  readonly folder?: { readonly id: string; readonly name: string } | undefined;
  readonly text: string;
};
/** Nothing narrowed: what the Library opens on, and what Show all goes back to. */
export const everything: Picked = {
  chip: "media",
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
  p.sites.length > 0 || p.span !== "any" || p.takenOut || p.folder !== undefined;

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
  place.top = 0;
  place.opened = undefined;
  look.set({ ...look.get(), ...to });
  keepLibraryLook(look.get());
};
/** The order shown: the pictures' is always the newest first. */
export const sortBy = (l: LibraryLook): LibrarySort => (l.table ? l.sort : "newest");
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
/** What the picks leave, whatever the chip: the set the chips count by. */
export const underChips = (p: Picked) =>
  items({
    shown: p.takenOut
      ? ["taken_out"]
      : p.text === ""
        ? ["entry"]
        : ["entry", "inside", "taken_out", "inside_taken_out"],
    ...(p.sites.length === 0 ? {} : { site: [...p.sites] }),
    ...(p.folder === undefined ? {} : { inFolder: [p.folder.id] }),
    ...(p.after === undefined ? {} : { newest: { after: p.after } }),
    ...(p.text === "" ? {} : { text: p.text }),
  });
/** The chips whose things Media shows: all but plain files, which a search finds there too. */
const underMedia = (p: Picked) => (p.text === "" ? kinds : ([...kinds, "files"] as const));
/** What shows now. */
export const shownBy = (p: Picked) => {
  const { where } = underChips(p);
  return items({ ...where, chip: p.chip === "media" ? [...underMedia(p)] : [p.chip] });
};

/** How many each chip shows under `p`, from the core's counts by chip. */
export const chipCounts = (
  p: Picked,
  groups: ReadonlyArray<{ readonly key: Readonly<Record<string, string>>; readonly count: number }>,
): Readonly<Partial<Record<Chip, number>>> => {
  const out: Partial<Record<string, number>> = { media: 0, files: 0 };
  const media: ReadonlyArray<string> = underMedia(p);
  for (const g of groups) {
    const chip = g.key["chip"] ?? "";
    out[chip] = g.count;
    if (media.includes(chip)) out["media"]! += g.count;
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
export const isList = (i: LibraryItem) => i.list !== undefined;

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
/** What an entry is, by the word its line says: a list by its library type, else by what it holds. */
export const sortOf = (i: LibraryItem): string => {
  if (!isList(i)) return i.library?.chip ?? "videos";
  switch (i.list?.libraryType) {
    case "courses":
      return "course";
    case "music":
      return "album";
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

/** Who made it, as its line names them. */
export const makerOf = (i: LibraryItem): string | undefined =>
  i.library?.chip === "music"
    ? (i.catalog.artist ?? i.catalog.albumArtist ?? i.catalog.uploader)
    : (i.catalog.uploader ?? i.catalog.artist);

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

/** The result its Open and Show in folder act on: its newest that is there, else its newest, else one of a part of it, as a clip. */
export const resultOf = (i: LibraryItem): string | undefined =>
  (i.results.find((r) => r.state === "present") ?? i.results[0])?.results[0]?.id ??
  (i.parts?.find((p) => p.state === "present") ?? i.parts?.[0])?.result.id;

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
