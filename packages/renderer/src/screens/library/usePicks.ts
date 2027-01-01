// Picking the Library's entries, by DESIGN.md's list rules: a plain click
// picks one and shows its details; Cmd/Ctrl, Shift, a checkbox or a
// long-press on a touch screen pick several, which the bar over the entries
// then acts on.
import { useEffect, useRef, useState } from "react";
import { useSame } from "@/lib/same";
import { itemOfKey } from "@/view/itemKey";
import { useItemPane } from "@/view/nav";
import {
  all,
  choose,
  hidden,
  type How,
  isPicked,
  none,
  prune,
  type Row,
  type Selection,
  settled,
  withComers,
} from "@/view/selection";

/** How far the list that is picked from is read. */
interface Read {
  /** Which list it is, as its filters make it: Select all takes what comes into that one alone. */
  readonly of: string;
  readonly complete: boolean;
  /** Reads the next page, of a list not read whole. */
  readonly more: (() => void) | undefined;
  /** How many of it can be picked, read or not. */
  readonly total: number | undefined;
}

/**
 * The entries picked among `rows`, keyed as `keyOf` keys an item. Selecting
 * all reads the list to its end and takes each page as it comes, but for what
 * the person unticks meanwhile.
 */
export function usePicks(rows: ReadonlyArray<Row>, read: Read) {
  const pane = useItemPane();
  const [own, setSel] = useState<Selection>(none);
  // Picked by its checkbox, Space, a modifier or a long-press, so also one alone is a
  // selection, with its bar, and not what the details show.
  const [ticked, setTicked] = useState(false);
  const has = new Set(rows.map((r) => r.key));
  // Of another list, as once a filter changes, Select all would act on the part that had come.
  const filled =
    own.comes === undefined || own.comes.of === read.of ? withComers(own, rows, read.of) : none;
  const taken = filled.comes !== undefined && read.complete ? settled(filled) : filled;
  useEffect(() => {
    if (taken !== own) setSel(taken);
  }, [taken, own]);
  // One picked that left, such as one taken out, is picked no more; not one a page
  // still to come may hold.
  const sel = read.complete ? prune(taken, (k) => has.has(k)) : taken;
  const bulk = sel.picked.size > 1 || (ticked && sel.picked.size > 0);
  const coming = sel.comes !== undefined;
  const { more } = read;
  useEffect(() => {
    if (coming) more?.();
  }, [coming, more]);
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
    setTicked(false);
    setSel(none);
  };
  const pick = (key: string, how: How, from?: string) => {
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
    /**
     * Whether Select all still reads the rest of the list: nothing can act on what is picked
     * yet, as an act would take only what was read.
     */
    coming,
    /** How many are picked, those still to come among them. */
    count: sel.picked.size + (coming ? Math.max(0, (read.total ?? 0) - rows.length) : 0),
    /** How many of them no row shows, such as after a search. */
    get hidden() {
      return coming ? 0 : hidden(sel, rows);
    },
    /** The items picked that a row shows, which alone are acted on; worked out when asked for, as thousands take a while. */
    get items() {
      return [...sel.picked].filter((k) => has.has(k)).map(itemOfKey);
    },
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
      setSel(all(sel, rows, read.complete ? undefined : read.of));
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
