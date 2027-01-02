// What the Torrents page narrows its list by, beside the chips and Find: what
// moves, the category, the tags, the first tracker and the folder.  Each line
// says how many it leaves of what the others do.
import { wordKey } from "@arroxy/contract/torrents";
import type { Torrent, TorrentCategory } from "@/store";

export const narrowings = ["moves", "category", "tag", "tracker", "folder"] as const;
export type Narrowing = (typeof narrowings)[number];
/** A torrent without a tracker, in a word no server can be called by. */
export const NO_TRACKER = "?";
/** One whose trackers all fail, in another such word. */
export const TRACKERS_FAIL = "!";
/** One without a category, or without a tag: no id, and no tag, is empty. */
export const NONE = "";
/** What is picked of each. */
export type Narrowed = { readonly [K in Narrowing]?: string | undefined };

/** The lines it stands under: of its tags, each. */
const keysOf = (t: Torrent, by: Narrowing): ReadonlyArray<string> => {
  switch (by) {
    case "moves":
      return (t.now?.down ?? 0) > 0 || (t.now?.up ?? 0) > 0
        ? ["yes"]
        : // One that waits for others has come to no stop: it has nobody to get it from.
          t.state === "downloading"
          ? ["no"]
          : [];
    case "category":
      return [t.category?.id ?? NONE];
    case "tag":
      return t.tags?.length ? t.tags.map(wordKey) : [NONE];
    case "tracker":
      return [t.tracker ?? NO_TRACKER, ...(t.now?.trackersFail ? [TRACKERS_FAIL] : [])];
    case "folder":
      return [t.folder];
  }
};
export const fits = (t: Torrent, to: Narrowed): boolean =>
  narrowings.every((by) => to[by] === undefined || keysOf(t, by).includes(to[by]));

const sorted = (words: Iterable<string>, lang: string) =>
  [...words].sort(new Intl.Collator(lang, { numeric: true }).compare);
/** Every tag the torrents have by its `wordKey`, in one spelling where they have several. */
export const tagNames = (all: ReadonlyArray<Torrent>): ReadonlyMap<string, string> =>
  new Map(
    all
      .flatMap((t) => t.tags ?? [])
      .sort()
      .map((tag) => [wordKey(tag), tag]),
  );
/** Each in that spelling, in the order of the words. */
export const tagsOf = (all: ReadonlyArray<Torrent>, lang: string): ReadonlyArray<string> =>
  sorted(tagNames(all).values(), lang);
/** The tag `t` has that is `tag`, as it is spelled there. */
export const itsTag = (t: Torrent | undefined, tag: string): string | undefined =>
  t?.tags?.find((of) => wordKey(of) === wordKey(tag));
/** The categories in the order of their names. */
export const inOrder = (all: ReadonlyArray<TorrentCategory>, lang: string) => {
  const words = new Intl.Collator(lang, { numeric: true });
  return [...all].sort((a, b) => words.compare(a.message, b.message));
};

/**
 * The lines of one narrowing: every value among `all`, every one of `categories`, and the one that is
 * picked though nothing has it now, with how many of `shown`, those the chips
 * and Find leave, it leaves with the other narrowings.
 */
export const linesOf = (
  by: Narrowing,
  all: ReadonlyArray<Torrent>,
  shown: ReadonlyArray<Torrent>,
  to: Narrowed,
  categories: ReadonlyArray<TorrentCategory>,
  lang: string,
): ReadonlyArray<{ readonly key: string; readonly count: number }> => {
  const rest = shown.filter((t) => fits(t, { ...to, [by]: undefined }));
  const counts = new Map<string, number>();
  for (const k of rest.flatMap((t) => keysOf(t, by))) counts.set(k, (counts.get(k) ?? 0) + 1);
  const has = all.flatMap((t) => keysOf(t, by));
  const keys =
    by === "moves"
      ? ["yes", "no"]
      : by === "category"
        ? // With none made there is nothing to narrow by.
          categories.length === 0
          ? []
          : [...inOrder(categories, lang).map((c) => c.ref.id), NONE]
        : by === "tag" && has.every((k) => k === NONE) && (to.tag ?? NONE) === NONE
          ? []
          : sorted(new Set([...has, ...(to[by] === undefined ? [] : [to[by]])]), lang);
  const isNone = (k: string) => k === (by === "tracker" ? NO_TRACKER : NONE);
  // What may need the person comes first, and what has none goes last.
  const rank = (k: string) => (by === "tracker" && k === TRACKERS_FAIL ? 0 : isNone(k) ? 2 : 1);
  return [...keys]
    .sort((a, b) => rank(a) - rank(b))
    .map((key) => ({
      key,
      count: counts.get(key) ?? 0,
    }));
};

/** Each folder by as much of its end as tells it from the others. */
export const folderNames = (folders: ReadonlyArray<string>): ReadonlyMap<string, string> => {
  const parts = new Map(folders.map((f) => [f, f.split(/[\\/]/).filter((p) => p !== "")]));
  const tail = (f: string, n: number) => parts.get(f)!.slice(-n).join(" › ");
  return new Map(
    folders.map((f) => {
      const most = parts.get(f)!.length;
      for (let n = 1; n < most; n++)
        if (folders.every((g) => g === f || tail(g, n) !== tail(f, n))) return [f, tail(f, n)];
      return [f, f];
    }),
  );
};
