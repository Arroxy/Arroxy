// The parts before and after the one that plays, in its list's own order as
// its page shows it: the nearest each way that this window can play, whatever
// was played of them, where Go on and what starts by itself pass over what was.
import { useEffect, useMemo, useState } from "react";
import { type Playing, playingNow } from "@/screens/transcripts/room/playing";
import { useCommand } from "@/commands/dispatch";
import { type Entry, type LibraryItem, useItems, usePaged } from "@/store";
import { keyOf } from "@/view/itemKey";
import { isList, playable } from "@/view/libraryEntries";
import { entriesOf, sectioned } from "@/view/listSections";
import { itemPaneShows } from "@/view/nav";
import { playNext } from "./ask";

/** How many on each side are asked about first, then four times as many while none of them plays. */
const NEAR = 4;
/** No more than one read names at once; past them, the ones after. */
const MOST = 200;

const plays = (i: LibraryItem) =>
  playable(i) && !isList(i) && (i.library?.shown === "entry" || i.library?.shown === "inside");

/** The nearest that plays among those on one side, the nearest first; `short`: none of those read does. */
function useNearest(side: ReadonlyArray<Entry>) {
  const [{ from, reach }, setLooks] = useState({ from: 0, reach: NEAR });
  const some = side.slice(from, from + reach);
  const { items, read } = useItems(some.map((e) => e.leadsTo));
  const of = new Map(items.map((i) => [keyOf(i.ref), i]));
  const found = some.find((e) => {
    const i = of.get(keyOf(e.leadsTo));
    return i !== undefined && plays(i);
  });
  const none = read && found === undefined;
  const further = none && from + reach < side.length;
  useEffect(() => {
    if (further)
      setLooks((l) =>
        l.reach < MOST
          ? { from: l.from, reach: Math.min(MOST, l.reach * 4) }
          : { from: l.from + MOST, reach: MOST },
      );
  }, [further, from, reach]);
  return { found: found?.leadsTo, short: none && !further };
}

export function Beside({
  playing,
  list,
}: {
  playing: Playing;
  list: NonNullable<Playing["list"]>;
}) {
  // The set the list's page reads too.
  const page = usePaged<Entry>(entriesOf(list), "number");
  const more = page?.refused ? undefined : page?.more;
  const { entries } = useMemo(() => sectioned(page?.records ?? [], list), [page, list]);
  const key = keyOf(playing.file.item);
  const at = useMemo(() => entries.findIndex((e) => keyOf(e.leadsTo) === key), [entries, key]);
  const before = useMemo(() => (at < 0 ? [] : entries.slice(0, at).toReversed()), [entries, at]);
  const after = useMemo(() => (at < 0 ? [] : entries.slice(at + 1)), [entries, at]);
  const was = useNearest(before);
  const next = useNearest(after);
  // Read on until it stands there, and what follows it does.
  const reads = at < 0 || next.short;
  useEffect(() => {
    if (reads) more?.();
  }, [reads, more]);
  const [b, n] = [was.found && keyOf(was.found), next.found && keyOf(next.found)];
  useEffect(() => {
    const to = (item: LibraryItem["ref"] | Entry["leadsTo"] | undefined) =>
      item && ((focuses: boolean) => playNext(list, item, itemPaneShows(key), focuses));
    playing.besides.set({ before: to(was.found), next: to(next.found) });
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- by which they are
  }, [playing, b, n]);
  const can = (way: "before" | "next") => () =>
    playingNow() === playing && playing.besides.get()[way] !== undefined && !types();
  useCommand("play.before", () => playing.besides.get().before?.(true), { enabled: can("before") });
  useCommand("play.next", () => playing.besides.get().next?.(true), { enabled: can("next") });
  return null;
}
/** In a field these keys move through its words. */
const types = () =>
  !!document.activeElement?.closest("input:not([type=range]), textarea, [contenteditable]");
