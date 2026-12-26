// What stays as it is while a button is pressed. The browser gives a click to
// what is under the pointer both as it is pressed and as it is let go, so a
// button that something arriving meanwhile moves, replaces or turns off
// misses it, with nothing said.
import { type PointerEvent, useEffect, useRef, useState } from "react";
import { typedIn } from "@/lib/direction";

/** What takes a press for itself. */
const BUTTON = "button, a, label, [role=checkbox], [role^=menuitem], [role=option]";

// A mouse's click comes with its release, a finger's a little after; a press dragged off, none.
const CLICK_WITHIN_MS = 500;

/**
 * Whether a button in the element given the props is being pressed: from the pointer going down
 * on it until its click has been handled. A menu the element opens counts as in it, a side pane
 * (`Pane`) doesn't. The last value is whether what the element shows can move from under the press:
 * not under one in a menu or popover it opened, unless the press leaves a field typed in, whose
 * value is written as it does and can move the popover with its button.
 */
export function usePressing() {
  const [pressing, setPressing] = useState<false | "moves" | "stays">(false);
  const press = useRef<AbortController>(undefined);
  useEffect(() => () => press.current?.abort(), []);
  const onPointerDownCapture = (e: PointerEvent) => {
    const at = e.target as Element;
    if (e.button !== 0 || at.closest(BUTTON) === null || at.closest("[data-pane]") !== null) return;
    press.current?.abort();
    const mine = (press.current = new AbortController());
    const end = () => {
      if (mine.signal.aborted) return;
      mine.abort();
      setPressing(false);
    };
    let up = false;
    const until = { capture: true, signal: mine.signal };
    // After the click's own handlers, which run in this turn.
    window.addEventListener("click", () => setTimeout(end), until);
    window.addEventListener(
      "pointerup",
      (u) => {
        if (u.pointerId !== e.pointerId) return;
        up = true;
        setTimeout(end, CLICK_WITHIN_MS);
      },
      until,
    );
    // Or its release never comes, as when the press opened the system's menu.
    window.addEventListener("pointercancel", end, until);
    window.addEventListener("contextmenu", end, until);
    window.addEventListener("blur", (b) => void (b.target === window && end()), until);
    window.addEventListener(
      "pointermove",
      (m) => void (!up && m.pointerId === e.pointerId && m.buttons === 0 && end()),
      until,
    );
    const moves = e.currentTarget.contains(at) || document.activeElement?.matches(typedIn);
    setPressing(moves ? "moves" : "stays");
  };
  return [pressing !== false, { onPointerDownCapture }, pressing === "moves"] as const;
}

/** `now`, or while `pressing` what it was as the press began. */
export function useHeld<T>(now: T, pressing: boolean): T {
  const held = useRef(now);
  if (!pressing) held.current = now;
  return held.current;
}
