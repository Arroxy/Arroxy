// The end of a list read a page at a time: scrolling it into view, by
// wheel or by keyboard, reads the next page.
import { useEffect, useRef } from "react";

/** Calls `onSight` each time it comes into view, and once at once if it is in view. */
export function OnSight({ onSight }: { onSight: () => void }) {
  const at = useRef<HTMLDivElement>(null);
  const call = useRef(onSight);
  call.current = onSight;
  useEffect(() => {
    const el = at.current;
    if (!el) return;
    const seen = new IntersectionObserver((es) => {
      if (es.some((e) => e.isIntersecting)) call.current();
    });
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  return <div ref={at} aria-hidden className="h-px" />;
}
