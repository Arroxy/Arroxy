// Settings' Sidebar: the order this device's sidebar lists its screens in, and
// which of its entries it hides.
import { type DragEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { GripVertical } from "lucide-react";
import { useFound } from "@/components/find";
import { Group } from "@/components/page";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent } from "@/components/ui/dropdown-menu";
import { Switch } from "@/components/ui/switch";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { placedAt } from "@/lib/order";
import { MoveItems } from "@/screens/nav/EntryMenu";
import { entryIcons } from "@/screens/nav/ScreensNav";
import {
  canHide,
  type Entry,
  entryName,
  showDragged,
  useSidebarEntries,
} from "@/view/sidebarEntries";
import { movedBy, type ScreenEntry } from "@/view/sidebarOrder";
import { usePrefReset } from "./device";

export function SidebarPage() {
  const x = useText();
  const { order, screens, below, keep } = useSidebarEntries();
  const reset = usePrefReset("sidebarOrder", "sidebarHidden");
  const drag = useDrag();
  // Where the last move by key put an entry, for a screen reader.
  const [said, say] = useState("");
  const move = (id: ScreenEntry, by: 1 | -1) => {
    const next = movedBy(order, screens, id, by);
    if (next === order) return;
    // Refused, the toast says so in its place.
    keep(next, () => say(""));
    say(
      x.t("settings.sidebar.moved", {
        name: x.t(entryName(id)),
        at: x.number(screens.indexOf(id) + by + 1),
        count: x.number(screens.length),
      }),
    );
  };
  return (
    <>
      <Group
        title={x.t("settings.sidebar.pages")}
        hint={x.t("settings.sidebar.pagesHint")}
        reset={reset}
      >
        {screens.map((id) => (
          <Line key={id} id={id} held={drag.held === id} drag={drag.of(id)}>
            <Handle id={id} seen={screens} move={(by) => move(id, by)} />
          </Line>
        ))}
      </Group>
      <Group title={x.t("settings.sidebar.below")} hint={x.t("settings.sidebar.belowHint")}>
        {below.map((id) => (
          <Line key={id} id={id} />
        ))}
      </Group>
      <span role="status" className="sr-only">
        {said}
      </span>
    </>
  );
}

/** What moves a page: dragged with its line, by the arrow keys, or, pressed or tapped, by its menu. */
function Handle({
  id,
  seen,
  move,
}: {
  id: ScreenEntry;
  seen: ReadonlyArray<ScreenEntry>;
  move: (by: 1 | -1) => void;
}) {
  const x = useText();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <>
      <Button
        ref={button}
        size="icon-xs"
        variant="ghost"
        aria-label={x.t("settings.sidebar.move", { name: x.t(entryName(id)) })}
        aria-description={x.t("settings.sidebar.moveKeys")}
        aria-haspopup="menu"
        aria-expanded={open}
        className="-ms-1 cursor-grab text-muted-foreground"
        // A click, which a drag never ends in; a menu's own trigger would open as the drag begins.
        onClick={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
          e.preventDefault();
          move(e.key === "ArrowUp" ? -1 : 1);
        }}
      >
        <GripVertical aria-hidden />
      </Button>
      <DropdownMenu open={open} onOpenChange={setOpen}>
        <DropdownMenuContent anchor={button} finalFocus={button} className="w-max">
          <MoveItems id={id} seen={seen} move={move} />
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

/** An entry: what moves it, for a screen, its icon and name, and whether the sidebar shows it. */
function Line({
  id,
  held = false,
  drag,
  children,
}: {
  id: Entry;
  held?: boolean;
  drag?: ReturnType<ReturnType<typeof useDrag>["of"]>;
  children?: ReactNode;
}) {
  const x = useText();
  const { hides, toggle } = useSidebarEntries();
  const name = x.t(entryName(id));
  // Found by the switch's name, which tells it from the page of Settings with the entry's name.
  const shows = x.t("settings.sidebar.shows", { name });
  const found = useFound(shows, { also: x.t("settings.also.sidebar") });
  const Icon = entryIcons[id];
  const hidden = hides(id);
  return (
    <div
      data-found={shows}
      {...found}
      {...drag}
      className={cn(
        "flex min-h-11 items-center gap-3 px-4 py-1.5 text-sm transition-colors",
        drag && "cursor-grab",
        held && "bg-muted opacity-60",
      )}
    >
      {children}
      <Icon aria-hidden className={cn("size-4 shrink-0", hidden && "text-muted-foreground")} />
      <span className={cn("min-w-0 flex-1", hidden && "text-muted-foreground")}>{name}</span>
      {canHide(id) ? (
        <div data-control className="contents">
          <Switch aria-label={shows} checked={!hidden} onCheckedChange={() => toggle(id)} />
        </div>
      ) : (
        <span className="text-xs text-muted-foreground">{x.t("settings.sidebar.always")}</span>
      )}
    </div>
  );
}

/**
 * Drags a line over the others, which make room as it passes, in the sidebar
 * too; let go anywhere but on the list, or with Escape, all are back where
 * they were.
 */
function useDrag() {
  const { order, keep } = useSidebarEntries();
  const [held, setHeld] = useState<ScreenEntry>();
  // The page may go while a line is held, as when a notice leads elsewhere.
  useEffect(() => () => showDragged(undefined), []);
  return {
    held,
    of: (id: ScreenEntry) => ({
      draggable: true,
      onDragStart: (e: DragEvent) => {
        e.dataTransfer.effectAllowed = "move";
        // Of a kind no text field takes.
        e.dataTransfer.setData("application/x-arroxy-entry", id);
        setHeld(id);
      },
      onDragOver: (e: DragEvent) => {
        if (held === undefined) return;
        e.preventDefault();
        // It takes the line's place once past its middle, or the two would swap back and forth.
        const box = e.currentTarget.getBoundingClientRect();
        const middle = box.top + box.height / 2;
        const down = order.indexOf(held) < order.indexOf(id);
        if (held !== id && (down ? e.clientY > middle : e.clientY < middle))
          showDragged(placedAt(order, held, id));
      },
      onDrop: (e: DragEvent) => {
        if (held === undefined) return;
        e.preventDefault();
        keep(order);
      },
      onDragEnd: () => {
        setHeld(undefined);
        showDragged(undefined);
      },
    }),
  };
}
