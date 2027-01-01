// A list's entries as its page and its player go through them: its own first,
// then those of each list it holds, a section, such as a part of a course.
// The core answers them list by list, each by its entries' numbers; here the
// sections stand in the order the lists above them give, one within another,
// and each thing once.
import type { Entry } from "@/store";
import { keyOf } from "./itemKey";

type Key = { readonly site: string; readonly id: string };
export interface Section {
  /** The key of the list it is, and the entry that leads to that. */
  readonly key: string;
  readonly entry: Entry;
  /** The sections it lies in, by key, the outermost first. */
  readonly within: ReadonlyArray<string>;
  readonly entries: ReadonlyArray<Entry>;
}
export interface Sectioned {
  /** All the rows, in order. */
  readonly entries: ReadonlyArray<Entry>;
  /** The list's own, before any section. */
  readonly own: ReadonlyArray<Entry>;
  /** Those with rows, in themselves or in a section of theirs; none for a list that holds no list. */
  readonly sections: ReadonlyArray<Section>;
}

/** The site of what lies in a folder of the person's own. */
const OWN_SITE = "folder";

/** What every set of a list's page and player reads: what was kept of it, its sections' included, or all of a course in a folder of the person's own, of which nothing was decided. */
export const entriesOf = (list: Key, narrowed: object = {}) => ({
  _tag: "entry",
  where: {
    list: [{ site: list.site, id: list.id }],
    ...(list.site === OWN_SITE ? {} : { decision: ["kept"] }),
    ...narrowed,
  },
});

/** `read`, in order; `whole`: what was read of the list with nothing narrowing it, which names the sections that `read` has only things of. */
export const sectioned = (
  read: ReadonlyArray<Entry>,
  list: Key,
  whole: ReadonlyArray<Entry> = read,
): Sectioned => {
  const top = keyOf(list);
  const keys = new Map<Entry, { readonly list: string; readonly leads: string }>();
  const keysOf = (e: Entry) => {
    const was = keys.get(e);
    if (was !== undefined) return was;
    const now = { list: keyOf(e.list), leads: keyOf(e.leadsTo) };
    keys.set(e, now);
    return now;
  };
  // Each list's place: a section, or one whose things stand with those of the list that leads to it.
  const held = new Map<string, Array<string>>();
  const led = new Map<string, { readonly by: string; readonly entry: Entry }>();
  for (const e of whole === read ? read : [...whole, ...read]) {
    const k = keysOf(e);
    if (k.leads === k.list || k.leads === top || led.has(k.leads)) continue;
    led.set(k.leads, { by: k.list, entry: e });
    if (!e.isList) continue;
    const beside = held.get(k.list);
    if (beside === undefined) held.set(k.list, [k.leads]);
    else beside.push(k.leads);
  }
  const standsIn = (key: string): string => {
    let at = key;
    for (const seen = new Set<string>(); at !== top && !seen.has(at);) {
      seen.add(at);
      const l = led.get(at);
      if (l === undefined) return top;
      if (l.entry.isList) return at;
      at = l.by;
    }
    return top;
  };
  const places = new Map<string, string>();
  const rows = new Map<string, Map<string, Array<Entry>>>();
  for (const e of read) {
    const k = keysOf(e);
    // Its own entry leads to the list itself, and a section's is its heading.
    if (e.isList || k.leads === k.list) continue;
    let at = places.get(k.list);
    if (at === undefined) places.set(k.list, (at = standsIn(k.list)));
    // Its own things first, whichever was read first.
    const lists = rows.get(at) ?? new Map<string, Array<Entry>>([[at, []]]);
    rows.set(at, lists);
    const its = lists.get(k.list);
    if (its === undefined) lists.set(k.list, [e]);
    else its.push(e);
  }
  const seen = new Set<string>();
  // A thing listed twice, as in two of a channel's playlists, stands where it comes first.
  const inIts = (key: string): ReadonlyArray<Entry> =>
    [...(rows.get(key)?.values() ?? [])]
      .flatMap((es) => es.sort((a, b) => (a.numbers.place ?? 0) - (b.numbers.place ?? 0)))
      .filter((e) => !seen.has(keysOf(e).leads) && seen.add(keysOf(e).leads));
  const own = inIts(top);
  const sections: Array<Section> = [];
  const walked = new Set([top]);
  const walk = (key: string, within: ReadonlyArray<string>) => {
    for (const k of held.get(key) ?? []) {
      if (walked.has(k)) continue;
      walked.add(k);
      const at = sections.length;
      const { entry } = led.get(k)!;
      const entries = inIts(k);
      sections.push({ key: k, entry, within, entries });
      walk(k, [...within, k]);
      if (entries.length === 0 && sections.length === at + 1) sections.pop();
    }
  };
  walk(top, []);
  return { entries: [...own, ...sections.flatMap((s) => s.entries)], own, sections };
};

/** What number each thing has on the page, by its key: its own in the list, or counted on through a list in sections, as each of those starts at 1, and through a folder's, whose files have none. */
export const numbered = ({ entries, sections }: Sectioned): ReadonlyMap<string, number> =>
  new Map(
    entries.flatMap((e, i) => {
      const counts =
        e.list.site === OWN_SITE || (sections.length > 0 && e.numbers.place !== undefined);
      const n = counts ? i + 1 : e.numbers.place;
      return n === undefined ? [] : [[keyOf(e.leadsTo), n] as const];
    }),
  );
