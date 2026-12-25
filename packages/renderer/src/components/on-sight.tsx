// The end of a list read a page at a time: nearing it, by wheel or by
// keyboard, reads the next page.
import { useEffect, useRef } from "react";

// How far below the view the end still counts as near, in heights of the list: far enough that the
// next page is there before the end shows, also in a fast scroll. A scroll that meets the end stops
// there, and a wheel that keeps turning may not take it on once the page is in.
const NEAR = "0px 0px 300% 0px";

/**
 * Calls `onSight` each time the end of the list it is in comes near the
 * view, and at once if it is near already, as it is again for each new
 * `onSight`: a paged set's `more` is a new one until the end is far.
 */
export function OnSight({ onSight }: { onSight: () => void }) {
  const at = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = at.current;
    if (!el) return;
    const seen = new IntersectionObserver(
      (es) => {
        if (es.some((e) => e.isIntersecting)) onSight();
      },
      // The list scrolls it, so only a margin of the list's own reaches past the view.
      { root: el.closest("[role=grid]"), rootMargin: NEAR },
    );
    seen.observe(el);
    return () => seen.disconnect();
  }, [onSight]);
  // The browser keeps in place what is in view as rows come above it: kept so, the end would take
  // the view along with each page, and be near again.
  return <div ref={at} aria-hidden className="h-px [overflow-anchor:none]" />;
}
