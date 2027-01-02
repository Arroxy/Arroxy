// The menu a right click opens on an entry of the sidebar: one place up or
// down, hide or show it, and the way to Settings' page Sidebar, which does all
// of it by keyboard too.
import { useRef, useState } from "react";
import { ChevronDown, ChevronUp, Eye, EyeOff, SlidersVertical } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { useText } from "@/i18n";
import { useGo } from "@/view/nav";
import { canHide, type Entry, entryName, isScreen, useSidebarEntries } from "@/view/sidebarEntries";
import { movedBy, type ScreenEntry } from "@/view/sidebarOrder";

/** `onContextMenu` goes on the sidebar, whose entries each say which they are (`data-entry`), and `menu` beside them. */
export function useEntryMenu() {
  const [at, setAt] = useState<{
    readonly x: number;
    readonly y: number;
    readonly id: Entry;
    /** Which of the entries it is, from the top. */
    readonly place: number;
    readonly open: boolean;
  }>();
  const sidebar = useRef<HTMLElement>(undefined);
  return {
    onContextMenu: (e: React.MouseEvent<HTMLElement>) => {
      const target = e.target as Element;
      // One on the open menu bubbles here from outside the sidebar.
      if (!e.currentTarget.contains(target)) return;
      const entry = target.closest<HTMLElement>("[data-entry]");
      const id = entry?.dataset["entry"] as Entry | undefined;
      if (
        entry === null ||
        id === undefined ||
        (e.nativeEvent as PointerEvent).pointerType === "touch"
      )
        return;
      e.preventDefault();
      sidebar.current = e.currentTarget;
      const place = entriesIn(e.currentTarget).indexOf(entry);
      setAt({ x: e.clientX, y: e.clientY, id, place, open: true });
    },
    menu:
      at === undefined ? null : (
        <DropdownMenu
          open={at.open}
          onOpenChange={(open) => !open && setAt((m) => m && { ...m, open })}
        >
          <DropdownMenuContent
            anchor={{ getBoundingClientRect: () => new DOMRect(at.x, at.y, 0, 0) }}
            sideOffset={0}
            className="w-max min-w-44"
            finalFocus={() => backTo(sidebar.current, at)}
          >
            <Items id={at.id} />
          </DropdownMenuContent>
        </DropdownMenu>
      ),
  };
}

const entriesIn = (sidebar: HTMLElement | undefined) => [
  ...(sidebar?.querySelectorAll<HTMLElement>("[data-entry]") ?? []),
];

/** What takes the focus as the menu closes: its entry, or, where that is hidden now, the one in its place. */
const backTo = (
  sidebar: HTMLElement | undefined,
  { id, place }: { readonly id: Entry; readonly place: number },
) => {
  const all = entriesIn(sidebar);
  const to = all.find((e) => e.dataset["entry"] === id) ?? all[place] ?? all.at(-1);
  return to?.querySelector<HTMLElement>("button, a") ?? true;
};

const steps = [
  { by: -1, icon: ChevronUp, name: "nav.entry.up" },
  { by: 1, icon: ChevronDown, name: "nav.entry.down" },
] as const;
/** The items that move a page by one place among `seen`; `move` does it. */
export function MoveItems({
  id,
  seen,
  move,
}: {
  id: ScreenEntry;
  seen: ReadonlyArray<ScreenEntry>;
  move: (by: 1 | -1) => void;
}) {
  const x = useText();
  return steps.map(({ by, icon: Icon, name }) => (
    <DropdownMenuItem
      key={name}
      disabled={seen[seen.indexOf(id) + by] === undefined}
      onClick={() => move(by)}
    >
      <Icon aria-hidden />
      {x.t(name)}
    </DropdownMenuItem>
  ));
}

function Items({ id }: { id: Entry }) {
  const x = useText();
  const go = useGo();
  const { order, screens, hides, keep, toggle } = useSidebarEntries();
  const seen = screens.filter((s) => s === id || !hides(s));
  return (
    <>
      <DropdownMenuGroup>
        <DropdownMenuLabel>{x.t(entryName(id))}</DropdownMenuLabel>
        {isScreen(id) ? (
          <MoveItems id={id} seen={seen} move={(by) => keep(movedBy(order, seen, id, by))} />
        ) : null}
        {canHide(id) ? (
          <DropdownMenuItem onClick={() => toggle(id)}>
            {hides(id) ? <Eye aria-hidden /> : <EyeOff aria-hidden />}
            {x.t(hides(id) ? "nav.entry.keep" : "nav.entry.hide")}
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuGroup>
      <DropdownMenuSeparator />
      <DropdownMenuItem onClick={() => go("settings", { settings: "sidebar" })}>
        <SlidersVertical aria-hidden />
        {x.t("nav.entry.change")}
      </DropdownMenuItem>
    </>
  );
}
