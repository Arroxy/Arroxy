// A list beside what it shows, such as Profiles' or Settings' sections
// (DESIGN.md, "In less room a pane is a page with Back"). Where the list and
// a page of `paneMin` both fit, they show side by side and the list's pick
// follows focus; in less room the list shows alone, and the row a user opens
// shows as a page over it, with Back, which Escape presses too. Which one is
// decided by the room this area has, not the window's width. The page never
// remounts as the room changes, so an edit in it stays; a page the user went
// into beside the list stays open when the room shrinks; and Back gives focus
// to the list's picked row. A `head`, such as the list's search, stays in
// sight over the list and over the page that covers it.
import { type ReactNode, useContext, useRef } from "react";
import { BackButton, escapeIsFree } from "@/components/pane";
import { selectedRowOf } from "@/components/list-grid";
import { useCover } from "@/components/split";
import { Covered } from "@/components/cover";
import { useCommand } from "@/commands/dispatch";
import { cn } from "@/lib/utils";
import { TopArea } from "@/view/topRow";

export function ListPage({
  list,
  listWidth,
  open,
  onOpen,
  onBack,
  back,
  label,
  head,
  floats = false,
  children,
}: {
  /**
   * What stays in sight above the list, such as its search: over the list
   * beside the page, and above the page while the page covers the list.
   */
  head?: ReactNode;
  /**
   * The list, told how its rows pick: beside the page, each move picks
   * (`follows`); alone, a move only moves focus, and a click, Enter or Space
   * opens (`one`).
   */
  list: (pick: "follows" | "one") => ReactNode;
  /** The list's width beside the page, in rem. */
  listWidth: number;
  /** Whether the page shows over the list when they don't fit side by side. */
  open: boolean;
  /** Focus went into the page beside the list: it stays open if the room shrinks. */
  onOpen: () => void;
  /** Back, or Escape, on the page over the list. */
  onBack: () => void;
  /** Back's accessible name, such as "Back to Profiles". */
  back: string;
  /** The page's accessible name while it covers the list. */
  label: string;
  /** The page holds a floating panel of its own (`data-ground="stage"`), so on glass it is see-through around it while beside the list. */
  floats?: boolean;
  /** The page; it scrolls itself. */
  children: ReactNode;
}) {
  const pageEl = useRef<HTMLElement>(null);
  // A page covering the list takes its focus, and Back gives it to the picked row.
  const { ref, beside, form, mainProps, cover } = useCover({
    mainMin: listWidth,
    open,
    page: () => pageEl.current,
    home: () => selectedRowOf(mainProps.ref.current)?.focus(),
  });
  // A page over the list, or one over the screen around it, as `Split`'s.
  const outer = useContext(Covered);
  const covered = form === "page";
  useCommand("pane.close", onBack, { enabled: () => covered && escapeIsFree() });
  // Both always, in the same places, so neither remounts as the room changes:
  // a grid whose first column holds the head over the list, with the page
  // beside them, or, in less room, over the list's cell, under the head.
  return (
    <div
      ref={ref}
      style={{
        gridTemplateColumns: beside ? `${listWidth}rem minmax(0, 1fr)` : "minmax(0, 1fr)",
      }}
      className="grid h-full min-h-0 min-w-0 grid-rows-[auto_minmax(0,1fr)]"
    >
      {head === undefined ? null : (
        <TopArea end={!beside}>
          <div className={cn("col-start-1 row-start-1 min-w-0", beside && "border-e")}>{head}</div>
        </TopArea>
      )}
      <div
        {...mainProps}
        data-ground="panel"
        className={cn(
          "col-start-1 row-start-2 flex min-h-0 min-w-0 flex-col",
          beside && "border-e",
          mainProps.className,
        )}
      >
        <Covered.Provider value={cover ?? outer}>
          <TopArea end={!beside} below={head !== undefined}>
            {list(beside ? "follows" : "one")}
          </TopArea>
        </Covered.Provider>
      </div>
      {/* Focus lands on the page itself, so its name is heard and Tab goes on to Back;
          it stays focusable beside, so focus on it survives the room growing. */}
      <section
        ref={pageEl}
        tabIndex={-1}
        data-page={covered ? "" : undefined}
        data-ground={floats && beside ? "window" : "panel"}
        aria-label={covered ? label : undefined}
        hidden={!beside && !open}
        onFocus={() => !open && onOpen()}
        className={cn(
          "flex min-h-0 min-w-0 flex-col outline-none",
          beside ? "col-start-2 row-span-2 row-start-1" : "col-start-1 row-start-2 bg-background",
        )}
      >
        {!beside ? (
          <div className="shrink-0 px-6 pt-3">
            <BackButton label={back} onClick={onBack} />
          </div>
        ) : null}
        <TopArea start={false} below={!beside}>
          {children}
        </TopArea>
      </section>
    </div>
  );
}
