// Menus and popovers as a demonstration draws them (screens/demo): the app's
// own, with what the app puts in them, drawn into the demonstration's window
// rather than the page's top layer.  Only the button that opens one listens,
// for the script's press, so they take no focus and no key and lock no
// scrolling of the window around them.  The
// wrappers in components/ui draw these where `Drawn` stands over them, so a
// demonstration shows a menu as it is today with no copy of it to keep.
import {
  type ComponentProps,
  createContext,
  type HTMLAttributes,
  type ReactElement,
  type ReactNode,
  type RefObject,
  use,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { mergeProps } from "@base-ui/react/merge-props";
import { useRender } from "@base-ui/react/use-render";
import { cn } from "@/lib/utils";

/** The layer a demonstration's popups stand in, over its window, and how much it is scaled by; none outside one. */
export const Drawn = createContext<{
  readonly layer: HTMLElement | null;
  readonly scale: number;
} | null>(null);
/** Whether this stands in a demonstration. */
export const useDrawn = () => useContext(Drawn) !== null;

/** Marks the button of a popup that stands open, for the script that presses it. */
export const DRAWN_OPEN = "data-drawn-open";
/** Marks what the script's pointer is on. */
export const DRAWN_HOVER = "data-hover";

/** The window's own popups that a press elsewhere closes, while one is open. */
const REAL_POPUP = ["dropdown-menu", "popover", "select", "combobox", "dialog", "sheet"]
  .map((kind) => `[data-slot=${kind}-content][data-open]`)
  .join();
/**
 * Whether a script may press a button now: its press reaches the document as
 * a person's does, so it would close a menu or a popover they have open.
 */
export const mayPress = () => document.querySelector(REAL_POPUP) === null;

type Popup = {
  readonly open: boolean;
  readonly toggle: () => void;
  readonly at: RefObject<HTMLElement | null>;
};
const PopupCtx = createContext<Popup | null>(null);
const usePopup = () => {
  const popup = use(PopupCtx);
  if (popup === null) throw new Error("A popup's part outside its root");
  return popup;
};

/** The root of either, open as its caller says, else as its button is pressed. */
export function DrawnRoot({
  open,
  onOpenChange,
  children,
}: {
  open?: boolean | undefined;
  // Each kind's own details, which nothing here has.
  onOpenChange?: ((open: boolean, details: never) => void) | undefined;
  children?: unknown;
}) {
  const [own, setOwn] = useState(false);
  const at = useRef<HTMLElement>(null);
  const now = open ?? own;
  const toggle = () => {
    setOwn(!now);
    onOpenChange?.(!now, undefined as never);
  };
  return <PopupCtx value={{ open: now, toggle, at }}>{children as ReactNode}</PopupCtx>;
}

/** Its button, drawn as `render` where that is given. */
export function DrawnTrigger({
  render,
  ...props
}: Omit<ComponentProps<"button">, "render"> & { render?: unknown }) {
  const { open, toggle, at } = usePopup();
  return useRender({
    defaultTagName: "button",
    render: render as ReactElement | undefined,
    ref: at,
    props: mergeProps<"button">(
      { onClick: toggle, "aria-expanded": open, ...(open ? { [DRAWN_OPEN]: "" } : {}) },
      props,
    ),
  });
}

/** A button in what it opens, which shuts it. */
export function DrawnClose({
  render,
  ...props
}: Omit<ComponentProps<"button">, "render"> & { render?: unknown }) {
  const { toggle } = usePopup();
  return useRender({
    defaultTagName: "button",
    render: render as ReactElement | undefined,
    props: mergeProps<"button">({ onClick: toggle }, props),
  });
}

/** What it opens, under its button at the side `align` says, moved to stay on the layer. */
export function DrawnContent({
  align,
  className,
  children,
}: {
  align: string;
  className: string;
  children?: ReactNode;
}) {
  const { open, at } = usePopup();
  const drawn = useContext(Drawn);
  const box = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left: number; top: number; wide: number; high: number }>();
  const layer = drawn?.layer ?? null;
  const scale = drawn?.scale || 1;
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- any draw may move what it measures, and a place less than a pixel off is kept
  useLayoutEffect(() => {
    const [el, button] = [box.current, at.current];
    if (!open || !layer || !el || !button) return;
    const [on, by] = [layer.getBoundingClientRect(), button.getBoundingClientRect()];
    const [wide, high] = [on.width / scale, on.height / scale];
    const rtl = getComputedStyle(button).direction === "rtl";
    const start =
      (align === "end") === rtl
        ? (by.left - on.left) / scale
        : (by.right - on.left) / scale - el.offsetWidth;
    const next = {
      left: Math.max(8, Math.min(start, wide - 8 - el.offsetWidth)),
      top: Math.max(8, Math.min((by.bottom - on.top) / scale + 4, high - 8 - el.offsetHeight)),
      wide: by.width / scale,
      high: high - 16,
    };
    setPlace((was) =>
      was && Object.entries(next).every(([k, v]) => Math.abs(was[k as keyof typeof was] - v) < 1)
        ? was
        : next,
    );
  });
  if (!open || !layer) return null;
  return createPortal(
    <div
      ref={box}
      className={cn(className, "absolute")}
      style={
        {
          left: place?.left ?? 0,
          top: place?.top ?? 0,
          visibility: place ? undefined : "hidden",
          "--anchor-width": `${place?.wide ?? 0}px`,
          "--available-height": `${place?.high ?? 0}px`,
        } as React.CSSProperties
      }
    >
      {children}
    </div>,
    layer,
  );
}

/** A menu's item, marked as the app's own is while the pointer is on it. */
export function DrawnItem({
  className,
  disabled,
  children,
  slot,
  variant,
}: {
  className?: unknown;
  disabled?: boolean | undefined;
  children?: ReactNode;
  slot: string;
  variant?: string;
}) {
  return (
    <div
      data-slot={slot}
      data-variant={variant}
      {...(disabled ? { "data-disabled": "" } : {})}
      className={cn(
        className as string,
        "data-hover:bg-accent data-hover:text-accent-foreground data-hover:data-[variant=destructive]:bg-destructive/10 data-hover:data-[variant=destructive]:text-destructive",
      )}
    >
      {children}
    </div>
  );
}

/** The value picked in a menu's group of choices, which its items are ticked by. */
export const DrawnPicked = createContext<unknown>(undefined);

/** Any other part of one: its own element, with none of what only a popup's own root gives. */
export function DrawnPart({
  slot,
  className,
  children,
}: Pick<HTMLAttributes<HTMLElement>, "children"> & { slot: string; className?: unknown }) {
  return (
    <div data-slot={slot} className={className as string}>
      {children}
    </div>
  );
}
