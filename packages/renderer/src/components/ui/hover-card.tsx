import { PreviewCard } from "@base-ui/react/preview-card";
import { usePopupRoom, usePortalContainer } from "@/components/portal-container";
import { OverPage } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

/**
 * A popup of more words about its trigger, under the pointer and with the
 * keyboard's focus. The pointer may go into it, but the keyboard, a finger
 * and a screen reader never reach what it holds, so all of it is somewhere
 * the trigger leads to as well. No level of its own, as a tooltip is none:
 * Escape shuts it and still reaches the pane or page behind it.
 */
function HoverCard({ onOpenChange, ...props }: PreviewCard.Root.Props) {
  return (
    <PreviewCard.Root
      data-slot="hover-card"
      onOpenChange={(next, details) => {
        if (!next && details.reason === "escape-key") {
          details.cancel();
          details.allowPropagation();
        }
        onOpenChange?.(next, details);
      }}
      {...props}
    />
  );
}

function HoverCardTrigger({ ...props }: PreviewCard.Trigger.Props) {
  return <PreviewCard.Trigger data-slot="hover-card-trigger" {...props} />;
}

function HoverCardContent({
  className,
  side = "bottom",
  sideOffset = 4,
  align = "center",
  children,
  ...props
}: PreviewCard.Popup.Props & Pick<PreviewCard.Positioner.Props, "align" | "side" | "sideOffset">) {
  const container = usePortalContainer();
  const room = usePopupRoom();
  return (
    <PreviewCard.Portal container={container}>
      <PreviewCard.Positioner
        {...room}
        align={align}
        side={side}
        sideOffset={sideOffset}
        className="isolate z-50"
      >
        <PreviewCard.Popup
          data-slot="hover-card-content"
          className={cn(
            "z-50 flex max-h-(--available-height) w-96 max-w-(--available-width) origin-(--transform-origin) flex-col rounded-lg bg-popover text-sm text-popover-foreground shadow-lg ring-1 ring-foreground/5 outline-hidden duration-100 dark:ring-foreground/20 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
            className,
          )}
          {...props}
        >
          <OverPage.Provider value={false}>{children}</OverPage.Provider>
        </PreviewCard.Popup>
      </PreviewCard.Positioner>
    </PreviewCard.Portal>
  );
}

export { HoverCard, HoverCardContent, HoverCardTrigger };
