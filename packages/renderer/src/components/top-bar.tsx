// The bar under the top row on every screen, which says one thing of the
// whole app and what to do about it: the offered update, or that the
// computer is about to sleep.
import {
  createContext,
  type ReactNode,
  type RefObject,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { Covered } from "@/components/cover";
import { cn } from "@/lib/utils";

const Place = createContext<{
  readonly slot: HTMLElement | null;
  readonly setSlot: (el: HTMLElement | null) => void;
}>({ slot: null, setSlot: () => {} });

/** The window a `TopBar` is of, or a drawing of it, which may hold a `TopBarSlot`. */
export function TopBarPlace({ children }: { children: ReactNode }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const value = useMemo(() => ({ slot, setSlot }), [slot]);
  return <Place.Provider value={value}>{children}</Place.Provider>;
}

/**
 * Where the bar stands on a screen whose top is no row but a panel of its
 * own height (`TopPanel`): under that, in the screen alone. A page over the
 * screen has a top row again, so the bar then lies under that one.
 */
export function TopBarSlot() {
  const { setSlot } = useContext(Place);
  return useContext(Covered) === undefined ? (
    <div ref={setSlot} className="relative shrink-0" />
  ) : null;
}

const giveBack = (from: RefObject<HTMLElement | null> | undefined, next: string | undefined) => {
  if (from?.current?.isConnected) from.current.focus({ preventScroll: true });
  else if (next !== undefined) document.querySelector<HTMLElement>(next)?.focus();
};

/**
 * It lies over the main area under its top row, whichever screen, page or
 * pane that row is of: it says how tall it is on the element around it
 * (`--under-top`), and each top row leaves that much under itself
 * (index.css).  So only one shows at a time.  A `TopBarSlot` takes it in
 * instead, where one shows, and so draws it anew.  Once it is gone, the focus
 * in it goes back to `from`, what it was taken from, while that is in the page,
 * else to `next`, a selector.
 */
export function TopBar({
  label,
  slot,
  next,
  from,
  children,
}: {
  label: string;
  slot: string;
  next?: string;
  from?: RefObject<HTMLElement | null> | undefined;
  children: ReactNode;
}) {
  const bar = useRef<HTMLElement>(null);
  const { slot: into } = useContext(Place);
  useLayoutEffect(() => {
    const el = bar.current;
    const around = el?.parentElement;
    if (!el || !around) return;
    // In its slot it takes its own room.
    const tell = () =>
      into ? undefined : around.style.setProperty("--under-top", `${el.offsetHeight}px`);
    tell();
    const seen = new ResizeObserver(tell);
    seen.observe(el);
    return () => {
      seen.disconnect();
      around.style.removeProperty("--under-top");
      if (el.contains(document.activeElement)) giveBack(from, next);
    };
  }, [next, from, into]);
  const drawn = (
    <section
      ref={bar}
      aria-label={label}
      data-slot={slot}
      className={cn(
        "flex min-h-10 flex-wrap items-center gap-x-3 gap-y-1 border-b bg-update py-1.5 ps-4 pe-2 text-sm text-foreground",
        into ? null : "absolute inset-x-0 top-(--top-row-height,3rem) z-20",
      )}
    >
      {children}
    </section>
  );
  return into ? createPortal(drawn, into) : drawn;
}
