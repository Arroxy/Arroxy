// A control's hint: on hover and on keyboard focus, what it does and, when
// it has one, its shortcut (DESIGN.md: shortcuts are named in tooltips).
import { useContext, type ComponentProps, type ReactElement, type ReactNode } from "react";
import {
  OverPage,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  useNativeHint,
} from "@/components/ui/tooltip";
import { Shortcut, keysText } from "@/components/shortcut";
import type { Keys } from "@/commands/keys";
import { cn } from "@/lib/utils";
import { boundedHint, hintBox } from "@/lib/hint-text";

/** `render`: the control itself, such as a Button; `children`: what it shows. */
export function Hinted({
  hint,
  keys,
  side,
  render,
  open,
  onOpen,
  children,
}: {
  hint: string;
  /** Several where each of them does a part of it, such as the volume's two arrows. */
  keys?: Keys | ReadonlyArray<Keys>;
  side?: ComponentProps<typeof TooltipContent>["side"];
  render: ReactElement;
  /** Whether it shows, when its caller decides, such as a cut title's hint; else on hover and focus. */
  open?: boolean | undefined;
  /** Told as hover or focus would show it, and as either ends, for a caller that decides. */
  onOpen?: (to: boolean) => void;
  children: ReactNode;
}) {
  const oneLine = useContext(OverPage);
  const each = typeof keys === "string" ? [keys] : (keys ?? []);
  const pressed = each.map(keysText).join(" ");
  const native = useNativeHint(boundedHint(hint) + (pressed && ` (${pressed})`));
  return (
    <Tooltip open={open} {...(onOpen ? { onOpenChange: (to: boolean) => onOpen(to) } : {})}>
      <TooltipTrigger render={render} title={native}>
        {children}
      </TooltipTrigger>
      <TooltipContent
        side={side}
        className="flex items-center gap-2"
        style={{
          maxWidth: oneLine
            ? "var(--available-width)"
            : `calc(${hintBox.width}px * var(--text-scale))`,
          paddingInline: hintBox.padding / 2,
          fontSize: `max(10px, calc(${hintBox.fontSize}px * var(--text-scale)))`,
        }}
      >
        {/* A long path or link breaks anywhere rather than overflowing. */}
        <span className={cn("min-w-0", oneLine ? "truncate" : "[overflow-wrap:anywhere]")}>
          {boundedHint(hint)}
        </span>
        {each.map((k) => (
          <Shortcut key={k} keys={k} />
        ))}
      </TooltipContent>
    </Tooltip>
  );
}

const clips = (el: HTMLElement) => {
  const text = document.createRange();
  text.selectNodeContents(el);
  return text.getBoundingClientRect().width > el.getBoundingClientRect().width;
};

/**
 * Whether one line of text in `el` is cut, at its end or in a part that
 * clips its own, as a path's folders give way in a status line: by the
 * text's laid-out width, as `scrollWidth` rounds away a cut under a pixel
 * that still shows "…".
 */
export const isCut = (el: HTMLElement | null) =>
  el !== null &&
  (clips(el) ||
    [...el.querySelectorAll<HTMLElement>("*")].some(
      (part) => getComputedStyle(part).overflowX !== "visible" && clips(part),
    ));

/**
 * A compact state marker: an icon whose accessible name is `hint`, a tab
 * stop of its own, so its hint opens on keyboard focus as on hover
 * (DESIGN.md).  Never inside a control, where it would nest a tab stop.
 */
export function Mark({
  hint,
  side,
  className,
  children,
}: {
  hint: string;
  side?: ComponentProps<typeof TooltipContent>["side"];
  className?: string;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            role="img"
            tabIndex={0}
            aria-label={hint}
            className={cn(
              "flex rounded-sm focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:outline-hidden",
              className,
            )}
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent side={side} className="max-w-72">
        {hint}
      </TooltipContent>
    </Tooltip>
  );
}
