// What the keys do to the entry that has the focus, on the Library's pictures
// and on a list's page alike (DESIGN.md, Keys).
import { type RefObject, useEffect, useRef } from "react";
import { useArea, useCommand } from "@/commands/dispatch";
import { rowKeyOf } from "@/components/list-grid";
import type { LibraryItem } from "@/store";
import { keyOf } from "@/view/itemKey";
import { isList, resultOf } from "@/view/libraryEntries";
import type { ItemActs } from "./useItemActs";
import type { Picks } from "./usePicks";

/** Enter: a list's page, or a thing's details, as a click shows them. */
export const enter = (i: LibraryItem, acts: ItemActs, picks: Picks) =>
  isList(i) ? acts.open(i) : picks.pick(keyOf(i.ref), "plain");

/** Focuses what `to` answers once it is drawn, and only from nowhere: never from where the person went. */
export const focusFromNowhere = (to: () => HTMLElement | null | undefined) =>
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      const on = document.activeElement;
      if (on === null || on === document.body) to()?.focus({ preventScroll: true });
    }),
  );

/** Once several picked are let go, whose bar had the focus, it goes to the row that holds the Tab stop. */
export function useFocusBack(grid: RefObject<HTMLElement | null>, bulk: boolean) {
  const was = useRef(bulk);
  useEffect(() => {
    if (was.current && !bulk)
      focusFromNowhere(() => grid.current?.querySelector<HTMLElement>('[data-key][tabindex="0"]'));
    was.current = bulk;
  }, [grid, bulk]);
}

/** Opens the focused thing's file, or shows it, or a list's folder, in its folder, from the keys Downloads uses. */
export function useFileKeys(
  grid: RefObject<HTMLElement | null>,
  itemOf: (key: string) => LibraryItem | undefined,
  acts: ItemActs,
) {
  const area = useArea("list", grid);
  const focused = () => {
    const on = document.activeElement;
    const key = on && grid.current?.contains(on) ? rowKeyOf(on) : undefined;
    return key === undefined ? undefined : itemOf(key);
  };
  const hasFile = () => {
    const i = focused();
    return i !== undefined && resultOf(i) !== undefined;
  };
  useCommand("row.open", () => acts.open(focused()!), { area, enabled: hasFile });
  useCommand("row.reveal", () => acts.reveal(focused()!), {
    area,
    enabled: () => hasFile() || focused()?.list?.folders[0] !== undefined,
  });
}
