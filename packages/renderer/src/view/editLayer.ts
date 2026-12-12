// How a screen opens the edit pane, which the window shows in its side pane
// (`useEditHost`).
import { createContext, useContext } from "react";

/** What the edit pane edits: a profile, by its key, or your defaults. */
export type EditTarget = { readonly profile: string } | "defaults";

/**
 * Opens the pane on a profile or on your defaults, at `choice` when one
 * is given; open already, it edits that instead. Outside the window's
 * provider nothing opens, which a dev build says at once rather than leave a dead button.
 */
export const EditLayerCtx = createContext<(target: EditTarget, choice?: string) => void>(() => {
  if (import.meta.env.DEV) throw new Error("useEditLayer outside the window: nothing opens");
});
export const useEditLayer = () => useContext(EditLayerCtx);

/** The choice the pane opened at, whose group starts open and whose row comes into view. */
export const EditAtCtx = createContext<string | undefined>(undefined);
