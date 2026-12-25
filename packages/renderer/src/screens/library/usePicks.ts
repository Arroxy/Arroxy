// Picking the Library's entries, by DESIGN.md's list rules: a plain click
// picks one and shows its details; Cmd/Ctrl, Shift, a checkbox or a
// long-press on a touch screen pick several, which the bar over the entries
// then acts on.
import { useEffect, useRef, useState } from "react";
import { useSame } from "@/lib/same";
import { itemOfKey } from "@/view/libraryEntries";
import { useItemPane } from "@/view/nav";
import {
  all,
  choose,
  type How,
  isPicked,
  none,
  prune,
  type Row,
  type Selection,
} from "@/view/selection";

/**
 * The entries picked among `rows`, keyed as `keyOf` keys an item. `more`
 * reads the next of a list not read whole: selecting all goes on with each
 * page as it comes, until another pick or the end.
 */
export function usePicks(
  rows: ReadonlyArray<Row>,
  read: { readonly complete: boolean; readonly more: (() => void) | undefined },
) {
  const pane = useItemPane();
  const [own, setSel] = useState<Selection>(none);
  // Picked by its checkbox, Space, a modifier or a long-press, so also one alone is a
  // selection, with its bar, and not what the details show.
  const [ticked, setTicked] = useState(false);
  const [whole, setWhole] = useState(false);
  const has = new Set(rows.map((r) => r.key));
  // One picked that left, such as one taken out, is picked no more; not one a page
  // still to come may hold.
  const sel = read.complete ? prune(own, (k) => has.has(k)) : own;
  const bulk = sel.picked.size > 1 || (ticked && sel.picked.size > 0);
  useEffect(() => {
    if (!whole) return;
    setSel((s) => all(s, rows));
    if (read.more === undefined) setWhole(false);
    else read.more();
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `rows` is a new list with each page
  }, [whole, rows.length, read.more]);
  // Closing the details drops the pick that was only what they showed.
  const shown = useRef(pane.shown);
  useEffect(() => {
    const was = shown.current;
    shown.current = pane.shown;
    if (was !== undefined && pane.shown === undefined && !ticked)
      setSel((s) => (s.picked.size === 1 && s.picked.has(was) ? none : s));
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- as the details close
  }, [pane.shown]);
  const clear = () => {
    setWhole(false);
    setTicked(false);
    setSel(none);
  };
  const pick = (key: string, how: How, from?: string) => {
    setWhole(false);
    setTicked(how !== "plain");
    setSel(choose(sel, rows, key, how, from));
    if (how === "plain") pane.show(key);
    // A click that picks several opens nothing, and the details of the one before make room.
    else pane.show(undefined);
  };
  /** A long-press: it starts a selection of the row alone, or adds or removes it. */
  const press = (key: string) => {
    setTicked(true);
    setSel(bulk ? choose(sel, rows, key, "toggle") : choose(none, rows, key, "plain"));
    pane.show(undefined);
  };
  return {
    sel,
    bulk,
    /** The items picked, by name. */
    items: [...sel.picked].map(itemOfKey),
    picked: (key: string) => isPicked(sel, { key, ids: [key] }),
    // The same functions at every render, for the rows that hold them.
    ...useSame({ pick, press }),
    /** Picks the row alone, opening nothing, as a right click does before its menu. */
    only: (key: string) => {
      clear();
      setSel(choose(none, rows, key, "plain"));
    },
    selectAll: () => {
      setTicked(true);
      setWhole(true);
      setSel(all(sel, rows));
      pane.show(undefined);
    },
    /** Escape steps back once: several picked first, then the details. */
    clear:
      sel.picked.size > 0 || pane.shown !== undefined
        ? () => (clear(), pane.show(undefined))
        : undefined,
    /** Lets go of the pick, as once what was picked is on its way out. */
    drop: clear,
  };
}
export type Picks = ReturnType<typeof usePicks>;
