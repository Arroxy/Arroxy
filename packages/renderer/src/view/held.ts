// An action the core lists unavailable, such as a remake task's Retry while
// another remake of its result hasn't ended: every button that runs an
// action shows it disabled, with the reason beside it, so none only refuses.
import { skips } from "@arroxy/contract/codes";
import type { Action } from "../store.ts";

export const isHeld = (a: Action): boolean =>
  a.unavailable !== undefined || a.refused !== undefined;

/** The id of the line that says why (the details pane's), which a held button names as its description. */
export const heldWhyId = "held-why";
export const describedByHeld = (a: Action): string | undefined =>
  isHeld(a) ? heldWhyId : undefined;

/** Why it is held: the skip the core refuses the same call with, which the window words. */
export const heldWhy = { code: "remake_underway", message: skips.remake_underway.message };
