// The bar under the top row on every screen, which says one thing of the
// whole app and what to do about it: the offered update, or that the
// computer is about to sleep.
import { type ReactNode, useLayoutEffect, useRef } from "react";

/**
 * It lies over the main area under its top row, whichever screen, page or
 * pane that row is of: it says how tall it is on the element around it
 * (`--under-top`), and each top row leaves that much under itself
 * (index.css).  So only one shows at a time.  `next`: where the focus in it
 * goes once it is gone, as a selector.
 */
export function TopBar({
  label,
  slot,
  next,
  children,
}: {
  label: string;
  slot: string;
  next?: string;
  children: ReactNode;
}) {
  const bar = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const el = bar.current;
    const around = el?.parentElement;
    if (!el || !around) return;
    const tell = () => around.style.setProperty("--under-top", `${el.offsetHeight}px`);
    tell();
    const seen = new ResizeObserver(tell);
    seen.observe(el);
    return () => {
      seen.disconnect();
      around.style.removeProperty("--under-top");
      if (next !== undefined && el.contains(document.activeElement))
        document.querySelector<HTMLElement>(next)?.focus();
    };
  }, [next]);
  return (
    <section
      ref={bar}
      aria-label={label}
      data-slot={slot}
      className="absolute inset-x-0 top-(--top-row-height,3rem) z-20 flex min-h-10 flex-wrap items-center gap-x-3 gap-y-1 border-b bg-update py-1.5 ps-4 pe-2 text-sm text-foreground"
    >
      {children}
    </section>
  );
}
