// What opens the edit pane, which the window shows in its side pane
// beside whatever screen is open: the profile switcher, Explore and a choice's
// row all open it through `useEditLayer`, and a row inside it
// switches what it edits instead of opening a second pane.
import { useCallback, useRef, useState } from "react";
import { reveal } from "@/screens/choices/openSections";
import type { EditTarget } from "@/view/editLayer";

/** What the pane edits now, and the choice it opened at. */
export type EditShown = { readonly target: EditTarget; readonly at: string | undefined };

// Whether the screen beside the pane edits your defaults itself, as Settings
// does on its pages: it leads to a choice's row on `reveal`.
const defaultsInPlace = () => document.querySelector("[data-edits-defaults]") !== null;

const same = (a: EditTarget, b: EditTarget) =>
  a === b || (a !== "defaults" && b !== "defaults" && a.profile === b.profile);

/**
 * The edit pane's state. `onOpen` runs as the pane opens, to note what the
 * side pane showed, which stays mounted under it; `close` ends it with Done
 * or Escape and `dismiss` when something else has taken the side pane, or
 * the user goes on to another page. Focus returns to what opened it when it
 * would otherwise be lost.
 */
export function useEditHost(onOpen: () => void) {
  const [shown, setShown] = useState<EditShown>();
  const isOpen = useRef(false);
  const opener = useRef<HTMLElement | null>(null);
  const onOpenNow = useRef(onOpen);
  onOpenNow.current = onOpen;
  const dismiss = useCallback(() => {
    isOpen.current = false;
    setShown(undefined);
  }, []);
  const close = useCallback(() => {
    const back = opener.current;
    dismiss();
    // The pane's Done unmounts with focus on it; what was under it takes none of its own.
    requestAnimationFrame(() => {
      if (document.activeElement !== document.body && document.activeElement) return;
      // What opened it may be gone, such as a switcher's popover: the pane it covered takes the focus.
      (back?.isConnected
        ? back
        : document.querySelector<HTMLElement>("[data-pane] :is(button, input, textarea)")
      )?.focus();
    });
  }, [dismiss]);
  const open = useCallback(
    (next: EditTarget, choice?: string) => {
      // Your defaults on a screen that edits them already: no pane, and
      // that screen's row takes the focus, rather than a second editor.
      if (next === "defaults" && defaultsInPlace()) {
        if (isOpen.current) close();
        // After the pane's close hands focus back to where it was.
        requestAnimationFrame(() => reveal(choice ?? "kind"));
        return;
      }
      if (!isOpen.current) {
        isOpen.current = true;
        opener.current =
          document.activeElement instanceof HTMLElement ? document.activeElement : null;
        onOpenNow.current();
      }
      // A new object per call would be a new pane: the same layer keeps the one it has.
      setShown((now) => ({
        target: now !== undefined && same(now.target, next) ? now.target : next,
        at: choice,
      }));
    },
    [close],
  );
  return { shown, open, close, dismiss };
}
