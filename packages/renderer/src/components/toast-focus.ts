import { type RefObject, useEffect } from "react";

/**
 * Lets the keyboard walk past the toasts in `stack`, Sonner's own element.
 * Sonner gives focus back to where it came from whenever it leaves the
 * toasts, so Tab out of the last one would lead back to the control before
 * them, and round again. That suits a visit by its shortcut (Alt+T), which
 * comes from anywhere, so such a visit stays Sonner's. A visit by Tab or a
 * press is kept from Sonner: leaving goes where the person goes. In either,
 * what had focus going away, which would leave it on nothing, gives it to its
 * toast, or once that goes too, back to where it came from while that is
 * still there.
 */
export function useToastFocus(stack: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const el = stack.current;
    if (el === null) return;
    // What has focus in the toasts, the toast it is in, and where the visit came from.
    let at: HTMLElement | undefined;
    let toast: HTMLElement | null = null;
    let from: HTMLElement | undefined;
    // Whether the visit is by the shortcut, which alone focuses the list itself.
    let called = false;
    const inside = (e: FocusEvent) =>
      e.relatedTarget instanceof Node && el.contains(e.relatedTarget);
    const enter = (e: FocusEvent) => {
      const target = e.target as HTMLElement;
      if (at === undefined) {
        called = target.matches("[data-sonner-toaster]");
        // Without a control it comes from outside the page.
        from = undefined;
      }
      if (!inside(e) && e.relatedTarget instanceof HTMLElement) from = e.relatedTarget;
      at = target;
      toast = target.closest<HTMLElement>("[data-sonner-toast]");
      // Before React hears it, and so Sonner.
      if (!called) e.stopPropagation();
    };
    const leave = (e: FocusEvent) => {
      if (at === undefined) return;
      if (!called) e.stopPropagation();
      if (inside(e)) return;
      // A toast going away may say so too, before it is out of the page, and
      // the window losing the OS's focus does, with focus kept: neither ends the visit.
      queueMicrotask(() => {
        if (at?.isConnected && document.activeElement !== at) at = undefined;
      });
    };
    const gone = new MutationObserver(() => {
      if (at === undefined || at.isConnected) return;
      const nowhere = document.activeElement === document.body;
      at = nowhere && toast?.isConnected ? toast : undefined;
      if (nowhere) (at ?? from)?.focus({ preventScroll: true });
    });
    el.addEventListener("focusin", enter);
    el.addEventListener("focusout", leave);
    gone.observe(el, { childList: true, subtree: true });
    return () => {
      el.removeEventListener("focusin", enter);
      el.removeEventListener("focusout", leave);
      gone.disconnect();
    };
  }, [stack]);
}
