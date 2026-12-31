"use client";

import { createContext, useContext, useState } from "react";
import { Tooltip as TooltipPrimitive } from "@base-ui/react/tooltip";
import { cn } from "@/lib/utils";
import { usePopupRoom, usePortalContainer } from "@/components/portal-container";

function TooltipProvider({ delay = 0, ...props }: TooltipPrimitive.Provider.Props) {
  return <TooltipPrimitive.Provider data-slot="tooltip-provider" delay={delay} {...props} />;
}

/**
 * True around controls a native page lies under, as Explore's toolbar: the
 * window can't draw over the page without freezing it into a picture, so
 * under the pointer the computer's own hint shows instead (`useNativeHint`),
 * and from the keyboard a hint opens beside its control, on one line cut
 * where the row ends, so it lies over the row and never over the page.  A
 * popover, which covers the page itself, ends it for what it holds.
 */
export const OverPage = createContext(false);

/** The `title` a control takes for `hint`, its tooltip's words, under `OverPage`; none elsewhere. */
export const useNativeHint = (hint: string) => (useContext(OverPage) ? hint : undefined);

/**
 * A hint is no level of its own: Escape closes it and still reaches the
 * window's commands, so the pane or page behind it steps back on the same
 * press. Base UI's own Escape would take the key (prevented and stopped).
 */
function Tooltip({
  open,
  defaultOpen = false,
  onOpenChange,
  ...props
}: TooltipPrimitive.Root.Props) {
  const [own, setOwn] = useState(defaultOpen);
  const overPage = useContext(OverPage);
  return (
    <TooltipPrimitive.Root
      data-slot="tooltip"
      open={open ?? own}
      onOpenChange={(next, details) => {
        if (next && overPage && details.reason === "trigger-hover") return details.cancel();
        // The day's tip hangs on this control (view/tipControl.ts): the hint would lie over its words.
        if (next && details.trigger?.matches("[data-points]")) return details.cancel();
        if (!next && details.reason === "escape-key") {
          details.cancel();
          details.allowPropagation();
        }
        setOwn(next);
        onOpenChange?.(next, details);
      }}
      {...props}
    />
  );
}

function TooltipTrigger({ ...props }: TooltipPrimitive.Trigger.Props) {
  return <TooltipPrimitive.Trigger data-slot="tooltip-trigger" {...props} />;
}

function TooltipContent({
  className,
  side,
  sideOffset = 4,
  align = "center",
  alignOffset = 0,
  children,
  ...props
}: TooltipPrimitive.Popup.Props &
  Pick<TooltipPrimitive.Positioner.Props, "align" | "alignOffset" | "side" | "sideOffset">) {
  const container = usePortalContainer();
  const room = usePopupRoom();
  const overPage = useContext(OverPage);
  return (
    <TooltipPrimitive.Portal container={container}>
      <TooltipPrimitive.Positioner
        {...room}
        align={align}
        alignOffset={alignOffset}
        side={side ?? (overPage ? "inline-end" : "top")}
        sideOffset={sideOffset}
        {...(overPage ? { collisionAvoidance: { fallbackAxisSide: "none" as const } } : {})}
        // Over the next controls, whose clicks it leaves them.
        className={cn("isolate z-50", overPage && "pointer-events-none *:pointer-events-none")}
      >
        <TooltipPrimitive.Popup
          data-slot="tooltip-content"
          className={cn(
            "z-50 inline-flex w-fit max-w-xs origin-(--transform-origin) items-center gap-1.5 rounded-xl bg-foreground px-3 py-1.5 text-xs text-background dark:border dark:bg-popover dark:text-popover-foreground has-data-[slot=kbd]:pe-1.5 data-[side=bottom]:slide-in-from-top-2 data-[side=inline-end]:slide-in-from-start-2 data-[side=inline-start]:slide-in-from-end-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 **:data-[slot=kbd]:relative **:data-[slot=kbd]:isolate **:data-[slot=kbd]:z-50 **:data-[slot=kbd]:rounded-lg data-[state=delayed-open]:animate-in data-[state=delayed-open]:fade-in-0 data-[state=delayed-open]:zoom-in-95 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
            className,
          )}
          {...props}
        >
          {children}
          <TooltipPrimitive.Arrow className="z-50 size-2.5 translate-y-[calc(-50%-2px)] rotate-45 rounded-[2px] bg-foreground fill-foreground dark:bg-popover dark:fill-popover data-[side=bottom]:top-1 data-[side=inline-end]:top-1/2! data-[side=inline-end]:-start-1 data-[side=inline-end]:translate-x-[1.5px] rtl:data-[side=inline-end]:-translate-x-[1.5px] data-[side=inline-end]:-translate-y-1/2 data-[side=inline-start]:top-1/2! data-[side=inline-start]:-end-1 data-[side=inline-start]:translate-x-[-1.5px] rtl:data-[side=inline-start]:-translate-x-[-1.5px] data-[side=inline-start]:-translate-y-1/2 data-[side=left]:top-1/2! data-[side=left]:-right-1 data-[side=left]:translate-x-[-1.5px] rtl:data-[side=left]:-translate-x-[-1.5px] data-[side=left]:-translate-y-1/2 data-[side=right]:top-1/2! data-[side=right]:-left-1 data-[side=right]:translate-x-[1.5px] rtl:data-[side=right]:-translate-x-[1.5px] data-[side=right]:-translate-y-1/2 data-[side=top]:-bottom-2.5" />
        </TooltipPrimitive.Popup>
      </TooltipPrimitive.Positioner>
    </TooltipPrimitive.Portal>
  );
}

export { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider };
