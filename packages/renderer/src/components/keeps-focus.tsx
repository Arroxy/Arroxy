// A place whose controls give way to others as they are pressed.
import { type ComponentProps, useEffect, useRef } from "react";
import { focusFromNowhere } from "@/lib/focus";
import { cn } from "@/lib/utils";

/**
 * Keeps the keyboard where it was: once the control that had the focus in it is
 * gone, as a button that began what now stands in its place, the focus goes to
 * the place itself and Tab goes on from there, never from the page's start.  It
 * takes no focus from where the person went, and gives it to no control, which a
 * second press of Enter would set off.  What a control of its opens over the
 * page counts as in it.
 */
export function KeepsFocus({ className, onFocus, ...props }: ComponentProps<"div">) {
  const place = useRef<HTMLDivElement>(null);
  const inside = useRef(false);
  const gone = useRef<MutationObserver>(undefined);
  useEffect(() => {
    const off = new AbortController();
    const watch = new MutationObserver(() => {
      if (document.activeElement === document.body)
        focusFromNowhere(() => (inside.current ? place.current : undefined));
    });
    gone.current = watch;
    const leaves = () => {
      inside.current = false;
      watch.disconnect();
    };
    // Before `onFocus` below, which then says whether it came back in.
    document.addEventListener("focusin", leaves, { capture: true, signal: off.signal });
    // A press beside every control leaves the focus nowhere, as the person meant.
    document.addEventListener(
      "pointerdown",
      (e) => (place.current?.contains(e.target as Node) ? undefined : leaves()),
      { capture: true, signal: off.signal },
    );
    return () => {
      leaves();
      off.abort();
    };
  }, []);
  return (
    <div
      {...props}
      ref={place}
      tabIndex={-1}
      className={cn(
        "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
        className,
      )}
      onFocus={(e) => {
        inside.current = true;
        gone.current?.observe(document.body, { childList: true, subtree: true });
        onFocus?.(e);
      }}
    />
  );
}
