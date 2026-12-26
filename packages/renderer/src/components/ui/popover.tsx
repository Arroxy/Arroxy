import * as React from "react";
import { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import { usePopupRoom } from "@/components/portal-container";
import { cn } from "@/lib/utils";
import { useCoverable } from "@/components/cover";
import { OverPage } from "@/components/ui/tooltip";

function Popover({ actionsRef, ...props }: PopoverPrimitive.Root.Props) {
  const cover = useCoverable(actionsRef, undefined);
  return <PopoverPrimitive.Root data-slot="popover" actionsRef={cover.actionsRef} {...props} />;
}

function PopoverTrigger({ ...props }: PopoverPrimitive.Trigger.Props) {
  return <PopoverPrimitive.Trigger data-slot="popover-trigger" {...props} />;
}

function PopoverClose({ ...props }: PopoverPrimitive.Close.Props) {
  return <PopoverPrimitive.Close data-slot="popover-close" {...props} />;
}

function PopoverContent({
  className,
  align = "center",
  alignOffset = 0,
  side = "bottom",
  sideOffset = 4,
  capped = false,
  anchor,
  finalFocus,
  children,
  ...props
}: PopoverPrimitive.Popup.Props &
  Pick<
    PopoverPrimitive.Positioner.Props,
    "align" | "alignOffset" | "side" | "sideOffset" | "anchor"
  > & {
    /**
     * Caps the popup's height to the room on its side of the trigger and
     * keeps it on its side's axis, above or below for the default side, as
     * Base UI's own selects and menus do. Without it, a popup taller than
     * the room on both sides opens beside its trigger, over what it belongs
     * to. A caller's own `max-h-*` replaces the cap, so it includes the
     * room: `max-h-[min(70svh,var(--available-height))]`.
     */
    capped?: boolean;
  }) {
  const focus = useCoverable(undefined, finalFocus).finalFocus;
  const room = usePopupRoom();
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Positioner
        {...room}
        anchor={anchor}
        align={align}
        alignOffset={alignOffset}
        side={side}
        sideOffset={sideOffset}
        collisionAvoidance={capped ? { fallbackAxisSide: "none" } : undefined}
        className="isolate z-50"
      >
        <PopoverPrimitive.Popup
          data-slot="popover-content"
          finalFocus={focus}
          className={cn(
            capped && "max-h-(--available-height)",
            // Kept in a room, it narrows to it too: a boundary alone only moves it.
            "collisionBoundary" in room && "max-w-(--available-width)",
            "z-50 flex w-72 origin-(--transform-origin) flex-col gap-4 rounded-lg bg-popover p-4 text-sm text-popover-foreground shadow-lg ring-1 ring-foreground/5 outline-hidden duration-100 data-[side=bottom]:slide-in-from-top-2 data-[side=inline-end]:slide-in-from-start-2 data-[side=inline-start]:slide-in-from-end-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 dark:ring-foreground/20 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
            className,
          )}
          {...props}
        >
          <OverPage.Provider value={false}>{children}</OverPage.Provider>
        </PopoverPrimitive.Popup>
      </PopoverPrimitive.Positioner>
    </PopoverPrimitive.Portal>
  );
}

function PopoverHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="popover-header"
      className={cn("flex flex-col gap-1 text-sm", className)}
      {...props}
    />
  );
}

function PopoverTitle({ className, ...props }: PopoverPrimitive.Title.Props) {
  return (
    <PopoverPrimitive.Title
      data-slot="popover-title"
      className={cn("text-base font-medium", className)}
      {...props}
    />
  );
}

function PopoverDescription({ className, ...props }: PopoverPrimitive.Description.Props) {
  return (
    <PopoverPrimitive.Description
      data-slot="popover-description"
      className={cn("text-muted-foreground", className)}
      {...props}
    />
  );
}

export {
  Popover,
  PopoverClose,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
};
