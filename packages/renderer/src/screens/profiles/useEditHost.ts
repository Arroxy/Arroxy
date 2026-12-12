// What opens the edit pane, which the window shows in its side pane
// beside whatever screen is open: the profile switcher, Explore and a choice's
// source line all open it through `useEditLayer`, and a source line inside it
// switches what it edits instead of opening a second pane.
import { useCallback, useRef, useState } from "react";
import { codeKey } from "@arroxy/client/text";
import { useText } from "@/i18n";
import type { EditTarget } from "@/view/editLayer";

/** What the pane edits now, and the choice it opened at. */
export type EditShown = { readonly target: EditTarget; readonly at: string | undefined };

// Where the screen beside the pane edits your defaults itself, as
// Settings' Downloads does (its `data-defaults` section): the control of
// `label`'s row there, else the section's first.
const defaultsInPlace = (label: string | undefined): HTMLElement | undefined => {
  const section = document.querySelector<HTMLElement>("[data-defaults]");
  if (section === null) return undefined;
  const controls = "button:not(:disabled), input:not(:disabled), [role=combobox]";
  const row =
    label === undefined ? undefined : section.querySelector(`[data-found="${CSS.escape(label)}"]`);
  return (
    row?.querySelector<HTMLElement>(controls) ??
    section.querySelector<HTMLElement>(controls) ??
    undefined
  );
};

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
  const x = useText();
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
      const inPlace =
        next === "defaults"
          ? defaultsInPlace(
              choice === undefined
                ? undefined
                : x.t(codeKey("value", `ChoiceKey.${choice}`), { defaultValue: choice }),
            )
          : undefined;
      if (inPlace !== undefined) {
        const was = isOpen.current;
        if (was) close();
        // After the pane's close hands focus back to where it was.
        requestAnimationFrame(() => inPlace.focus());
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
    [x, close],
  );
  return { shown, open, close, dismiss };
}
