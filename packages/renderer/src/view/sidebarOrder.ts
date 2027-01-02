// The order of the sidebar's screens: as a person arranged it, as a core may be
// told it, and with one of them moved.
import { type SidebarScreen, sidebarScreens } from "@arroxy/contract/writes";
import { filledIn, placedAt } from "../lib/order.ts";

export type ScreenEntry = typeof SidebarScreen.strict.Type;

/**
 * The screens in the person's order: of what is kept, each this version knows,
 * once, and one it doesn't name beside the one it comes after as Arroxy ships them.
 */
export const screensIn = (kept: ReadonlyArray<string>): ReadonlyArray<ScreenEntry> =>
  filledIn(
    [...new Set(kept)].filter((id): id is ScreenEntry =>
      (sidebarScreens as ReadonlyArray<string>).includes(id),
    ),
    sidebarScreens,
  );

/** `order` as a core may be told it: one that turns torrents off takes no word of them, and keeps the place they had. */
export const toldTo = (off: ReadonlySet<string> | undefined, order: ReadonlyArray<ScreenEntry>) =>
  order.filter((id) => id !== "torrents" || off?.has("torrents") === false);

/** `order` with `id` one place up or down among `seen`, the entries the person sees; the same where it can't. */
export const movedBy = (
  order: ReadonlyArray<ScreenEntry>,
  seen: ReadonlyArray<ScreenEntry>,
  id: ScreenEntry,
  by: 1 | -1,
) => {
  const to = seen[seen.indexOf(id) + by];
  return to === undefined ? order : placedAt(order, id, to);
};
