// The page of one first-start step, over the whole window: the mascot in the
// window's top row, the step's title and the line under it, what it asks, which
// scrolls, and a footer that stays (DESIGN.md, "First start").
import type { ReactNode } from "react";
import { useMainFoot } from "@/components/main-foot";
import { Mascot } from "@/components/mascot";
import { cn } from "@/lib/utils";
import { TopStrip } from "@/view/topRow";

export function StepFrame({
  testId,
  mascot = "choosing",
  wide = false,
  title,
  lead,
  titleId,
  line,
  foot,
  children,
}: {
  testId: string;
  /** Big where he greets. */
  mascot?: "hi" | "choosing" | "finished";
  /** A column as wide as Done's demonstration needs for the add bar's buttons to carry their words. */
  wide?: boolean;
  title: string;
  lead: string;
  titleId: string;
  /** Between the heading and what the step asks. */
  line?: ReactNode;
  foot: ReactNode;
  children: ReactNode;
}) {
  // The footer, at the window's foot, which toasts rise above.
  const footRef = useMainFoot<HTMLDivElement>();
  return (
    <div data-ground="panel" className="flex h-full flex-col bg-background" data-testid={testId}>
      <TopStrip>
        <StepMascot pose={mascot} />
      </TopStrip>
      {/* The scrollbar's room at both sides, so the step's middle stays under the mascot. */}
      <div className="flex min-h-0 flex-1 flex-col items-center overflow-auto px-6 pt-2 pb-4 [scrollbar-gutter:stable_both-edges]">
        <div className={cn("flex w-full flex-col gap-5", wide ? "max-w-[37rem]" : "max-w-lg")}>
          <div className="flex flex-col items-center gap-2 text-center">
            <h1 id={titleId} tabIndex={-1} className="text-lg font-semibold outline-none">
              {title}
            </h1>
            {lead === "" ? null : (
              <p className={cn("text-sm text-muted-foreground", !wide && "max-w-md")}>{lead}</p>
            )}
          </div>
          {line}
          {children}
        </div>
      </div>
      <div ref={footRef} className="flex flex-wrap items-center gap-2 border-t px-6 py-3">
        {foot}
      </div>
    </div>
  );
}

/**
 * The mascot over a step, in the window's top row, which would else stand
 * empty: the middle is clear of the window's buttons on every system.  He
 * stands as far down on every step, further in a taller window, and stays as
 * the step scrolls; a low window has him no taller than the row, and zooming
 * in never gives him more than a share of the window's height.
 */
function StepMascot({ pose }: { pose: "hi" | "choosing" | "finished" }) {
  return (
    <Mascot
      pose={pose}
      waves="first start"
      className={cn(
        "mt-[clamp(0.75rem,15vh_-_6.4rem,4rem)] [@media(max-height:700px)]:mt-1 [@media(max-height:700px)]:h-10",
        pose === "hi" ? "h-[min(6rem,13vh)]" : "h-[min(3.5rem,13vh)]",
      )}
    />
  );
}
