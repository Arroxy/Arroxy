import { cn } from "@/lib/utils";
import * as ResizablePrimitive from "react-resizable-panels";

function ResizablePanelGroup({ className, ...props }: ResizablePrimitive.GroupProps) {
  return (
    <ResizablePrimitive.Group
      data-slot="resizable-panel-group"
      className={cn("flex h-full w-full aria-[orientation=vertical]:flex-col", className)}
      {...props}
    />
  );
}

function ResizablePanel({ ...props }: ResizablePrimitive.PanelProps) {
  return <ResizablePrimitive.Panel data-slot="resizable-panel" {...props} />;
}

function ResizableHandle({
  withHandle,
  className,
  ...props
}: ResizablePrimitive.SeparatorProps & {
  withHandle?: boolean;
}) {
  return (
    <ResizablePrimitive.Separator
      data-slot="resizable-handle"
      className={cn(
        "relative z-10 flex w-px items-center justify-center bg-border after:absolute after:inset-y-0 after:start-1/2 after:w-2 after:-translate-x-1/2 rtl:after:translate-x-1/2 aria-[orientation=horizontal]:h-px aria-[orientation=horizontal]:w-full aria-[orientation=horizontal]:after:start-0 aria-[orientation=horizontal]:after:h-1 aria-[orientation=horizontal]:after:w-full aria-[orientation=horizontal]:after:translate-x-0 rtl:aria-[orientation=horizontal]:after:-translate-x-0 aria-[orientation=horizontal]:after:-translate-y-1/2 [&[aria-orientation=horizontal]>div]:rotate-90",
        // The line widens into a 3 px blue bar under the pointer, while dragged and on keyboard
        // focus (DESIGN.md, Layout). The library tracks hover with a margin of its own; `hover:` adds
        // the line itself, only where the pointer can hover, so a tap leaves no bar behind.
        "focus-visible:outline-hidden hover:bg-primary hover:ring-1 hover:ring-primary [&:is([data-separator=hover],[data-separator=active],:focus-visible)]:bg-primary [&:is([data-separator=hover],[data-separator=active],:focus-visible)]:ring-1 [&:is([data-separator=hover],[data-separator=active],:focus-visible)]:ring-primary",
        "forced-colors:forced-color-adjust-none forced-colors:bg-[CanvasText] forced-colors:hover:bg-[Highlight] forced-colors:hover:ring-[Highlight] forced-colors:[&:is([data-separator=hover],[data-separator=active],:focus-visible)]:bg-[Highlight] forced-colors:[&:is([data-separator=hover],[data-separator=active],:focus-visible)]:ring-[Highlight]",
        className,
      )}
      {...props}
    >
      {withHandle && <div className="z-10 flex h-6 w-1 shrink-0 rounded-lg bg-border" />}
    </ResizablePrimitive.Separator>
  );
}

export { ResizableHandle, ResizablePanel, ResizablePanelGroup };
