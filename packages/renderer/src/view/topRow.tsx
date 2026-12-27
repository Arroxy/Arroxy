// The row along the window's top (DESIGN.md, One bar).  The app has no title
// bar: the system lays the window's buttons over this row, at one end or, on
// some Linux desktops, at both, and the row moves the window.  Each area
// knows which of the window's top corners its own row reaches; how far the
// buttons come in is the browser's to say (`titlebar-area-*`, in index.css),
// nothing where none lie there: in a browser, and in full screen on macOS.
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useMemo,
  useSyncExternalStore,
} from "react";
import { cn } from "@/lib/utils";

/** The window's top corners, by the reading direction, an area's first row reaches; undefined, it isn't at the window's top. */
export type Corners = { readonly start: boolean; readonly end: boolean } | undefined;

const Top = createContext<Corners>(undefined);
/** The corners this area's first row reaches, for `TopPlace` to give to what is drawn here from elsewhere. */
export const useTopCorners = () => useContext(Top);
/** Gives `children`, drawn through a portal from another area, the corners of the place they show in. */
export const TopPlace = Top.Provider;

/**
 * The area `children` fill, with its first row at the window's top.  Inside
 * another, it reaches a corner only where the outer one does: `start` and
 * `end` false say something stands between it and that side, and `below`
 * that something stands above it.
 */
export function TopArea({
  start = true,
  end = true,
  below = false,
  whole = false,
  children,
}: {
  start?: boolean;
  end?: boolean;
  below?: boolean;
  /** The window's own area, inside no other. */
  whole?: boolean;
  children: ReactNode;
}) {
  const outer = useContext(Top);
  const from = whole ? { start: true, end: true } : outer;
  const s = from?.start === true && start;
  const e = from?.end === true && end;
  const none = below || from === undefined;
  const value = useMemo(() => (none ? undefined : { start: s, end: e }), [none, s, e]);
  return <Top.Provider value={value}>{children}</Top.Provider>;
}

/** The class of an area's first row, whose side padding is `--row-pad`: at the window's top it moves the window and leaves the buttons their room. */
export const useTopRow = () => {
  const at = useContext(Top);
  return at && cn("top-row", at.start && "top-row-start", at.end && "top-row-end");
};

/** The class of an area's panel at its top, in place of a row (`TopPanel`, components/page.tsx): index.css then places it beside the window's buttons. None where nothing is at the window's top, as in a drawing. */
export const useTopPanel = () => {
  const at = useContext(Top);
  return at && cn("top-panel", at.start && "top-panel-start", at.end && "top-panel-end");
};

/** The class of the sidebar's own first row, which has nothing between it and the window's start; none in a drawing of the sidebar. */
export const useTopOfSidebar = () => useContext(Top) && "top-row top-row-sidebar";

/** A first row given as an element to an area that places it, such as a list page's head. */
export const TopRow = ({ className, children }: { className: string; children: ReactNode }) => (
  <header className={cn(className, useTopRow())}>{children}</header>
);

interface Overlay extends EventTarget {
  readonly visible: boolean;
  getTitlebarAreaRect(): DOMRect;
}
const overlay = () =>
  (navigator as { readonly windowControlsOverlay?: Overlay }).windowControlsOverlay;

// `geometrychange` may come before the window's own new width, which says at
// which end the buttons are, as when the window is maximised.
const subscribe = (f: () => void) => {
  const o = overlay();
  o?.addEventListener("geometrychange", f);
  window.addEventListener("resize", f);
  return () => {
    o?.removeEventListener("geometrychange", f);
    window.removeEventListener("resize", f);
  };
};
const atEnd = () => {
  const o = overlay();
  if (!o?.visible) return false;
  const r = o.getTitlebarAreaRect();
  return document.documentElement.dir === "rtl" ? r.x > 0 : r.right < window.innerWidth;
};

/** Whether the window's buttons sit at the end of this area's row: a × of the area's own then goes to its start, away from the window's. */
export const useButtonsAtEnd = () => {
  const at = useContext(Top);
  const there = useSyncExternalStore(subscribe, atEnd);
  return there && at?.end === true;
};

/** Marks the page while the system lays the window's buttons over it, with the sides they are on, which the top row's rules in index.css act on. */
export const markOverlay = () => {
  const mark = () => {
    const o = overlay();
    if (!o?.visible) return document.documentElement.removeAttribute("data-one-bar");
    const r = o.getTitlebarAreaRect();
    document.documentElement.dataset["oneBar"] = [
      ...(r.x > 0 ? ["left"] : []),
      ...(r.right < window.innerWidth ? ["right"] : []),
    ].join(" ");
  };
  mark();
  subscribe(mark);
};

/**
 * Room for the window's buttons over what has no row of its own at the top,
 * such as the startup screen: it moves the window, and is nothing in a
 * browser.  `children` stand in its middle, between the buttons at either end,
 * so they must be narrow; it is as tall as they are where that is more.
 */
export const TopStrip = ({ children }: { children?: ReactNode }) => (
  <div
    className={cn(
      "top-row top-strip flex shrink-0 justify-center [--top-row-height:var(--buttons-height)]",
      useContext(Top)?.start && "top-row-start",
    )}
  >
    {children}
  </div>
);

/** Gives a row that can wrap taller than the rest a ref: while it does, every row at the main area's top is as tall, and what lies under them starts there. */
export const useTallRow = () =>
  useCallback((el: HTMLElement | null) => {
    const around = el?.closest<HTMLElement>("[data-slot=sidebar-inset]");
    if (!el || !around) return;
    const seen = new ResizeObserver(() =>
      around.style.setProperty("--top-row-height", `${el.offsetHeight}px`),
    );
    seen.observe(el);
    return () => {
      seen.disconnect();
      around.style.removeProperty("--top-row-height");
    };
  }, []);
