import { createContext, useContext, useLayoutEffect, useRef } from "react";

/**
 * Whether a page covers the part of the screen a control is in (`useCover`'s
 * main area): while it does, the element the page gives focus to; nothing
 * otherwise. A popup whose trigger is covered closes as the page covers it,
 * and its focus goes to the page, never back to its trigger, which is out of
 * reach.
 */
export const Covered = createContext<(() => HTMLElement | null) | undefined>(undefined);

/**
 * What a popup wrapper gives Base UI so a page covering its trigger closes
 * it (`Covered`): its root's `actionsRef`, whose `close` runs as the page
 * covers it, and its popup's `finalFocus`, the page while covered, unless
 * focus is in it already, as in a field it opened on; each the caller's own
 * otherwise. A root and its popup each call it, passing what
 * they take. Popovers and menus call it. A dialog doesn't: it is modal, and
 * a page that opens on its own, as the paste's does, opens over the main
 * area, never over a dialog's popup. Nor does a select: none sits in an area
 * a page covers on its own, and its root is Base UI's own, generic over its
 * value, which a wrapper would have to keep.
 */
export function useCoverable<A extends { close: () => void }, F>(
  actionsRef: React.RefObject<A | null> | undefined,
  finalFocus: F,
): {
  readonly actionsRef: React.RefObject<A | null>;
  readonly finalFocus: F | (() => HTMLElement | boolean);
} {
  const page = useContext(Covered);
  const mine = useRef<A | null>(null);
  const actions = actionsRef ?? mine;
  useLayoutEffect(() => {
    if (page) actions.current?.close();
  }, [page, actions]);
  const toPage = () => {
    const to = page?.();
    const at = document.activeElement;
    return to && (at === to || !to.contains(at)) ? to : false;
  };
  return { actionsRef: actions, finalFocus: page ? toPage : finalFocus };
}
