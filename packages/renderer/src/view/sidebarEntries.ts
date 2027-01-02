// The sidebar as this device's person arranged it: the order its screens stand
// in, and which entries it hides.  Settings' page Sidebar and an entry's own
// menu change it; the sidebar draws it.
import { useContext, useMemo } from "react";
import { type SidebarHideable, type SidebarScreen, sidebarScreens } from "@arroxy/contract/writes";
import { filledIn, placedAt } from "@arroxy/client/order";
import { shared } from "@/lib/shared";
import { useOff, useStore } from "@/store";
import { FeedbackCtx, type Screen } from "@/view/nav";
import { useLibraryOn } from "./libraryEntries";

export type ScreenEntry = typeof SidebarScreen.strict.Type;
type Hideable = typeof SidebarHideable.strict.Type;
export type Entry = ScreenEntry | Hideable;

/** The screen each entry of the order opens. */
export const screenOf = {
  downloads: "queue",
  library: "library",
  transcripts: "transcripts",
  profiles: "profiles",
  sites: "signIns",
  explore: "explore",
  agents: "agents",
  // Its page there.
  telegram: "settings",
} as const satisfies { readonly [E in ScreenEntry]: Screen };

/** The entries under the screens, which keep their places. */
export const belowScreens = ["coming", "can_do", "feedback", "community"] as const;

/** The name of an entry, a key of the catalog. */
export const entryName = (id: Entry) =>
  id === "coming"
    ? "nav.coming"
    : id === "can_do"
      ? "nav.canDo"
      : id === "feedback"
        ? "nav.feedback"
        : id === "community"
          ? "settings.sidebar.community"
          : id === "telegram"
            ? "nav.telegram"
            : (`nav.${screenOf[id]}` as const);

export const isScreen = (id: Entry): id is ScreenEntry => Object.hasOwn(screenOf, id);
/** Downloads, which counts what waits for the person, always shows. */
export const canHide = (id: Entry): id is Hideable => id !== "downloads";

/**
 * The screens in the person's order: of what is kept, each this version knows,
 * once, and one it doesn't name beside the one it comes after as Arroxy ships them.
 */
export const screensIn = (kept: ReadonlyArray<string>): ReadonlyArray<ScreenEntry> =>
  filledIn(
    [...new Set(kept)].filter((id): id is ScreenEntry =>
      (sidebarScreens as ReadonlyArray<string>).includes(id),
    ),
    sidebarScreens,
  );

/** `order` with `id` one place up or down among `seen`, the entries the person sees; the same where it can't. */
export const movedBy = (
  order: ReadonlyArray<ScreenEntry>,
  seen: ReadonlyArray<ScreenEntry>,
  id: ScreenEntry,
  by: 1 | -1,
) => {
  const to = seen[seen.indexOf(id) + by];
  return to === undefined ? order : placedAt(order, id, to);
};

// The order while an entry is dragged, which the sidebar shows too.
const dragged = shared<ReadonlyArray<ScreenEntry> | undefined>(undefined);
export const showDragged = dragged.set;

/** What the sidebar holds on this device, and what changes it. */
export function useSidebarEntries() {
  const s = useStore();
  const { sidebarOrder, sidebarHidden: hidden } = s.prefs;
  const off = useOff();
  const library = useLibraryOn();
  const feedback = useContext(FeedbackCtx).offered;
  const arranged = useMemo(() => screensIn(sidebarOrder), [sidebarOrder]);
  const shown = dragged.use() ?? arranged;
  // What this core has none of is no entry, shown or hidden.
  const there = (id: Entry) =>
    id === "library"
      ? library
      : id === "transcripts"
        ? off !== undefined && !off.has("transcripts")
        : id === "telegram"
          ? off?.has("telegram") === false
          : id !== "feedback" || feedback;
  const hides = (id: Entry) => hidden.includes(id);
  return {
    order: shown,
    screens: shown.filter(there),
    below: belowScreens.filter(there),
    hides,
    /** Whether the sidebar draws an entry: a hidden one only while it is `needed`, its page open or asking something. */
    shows: (id: Entry, needed: boolean) => needed || !hides(id),
    keep: (next: ReadonlyArray<ScreenEntry>, refused?: () => void) => {
      if (next.every((id, i) => id === arranged[i])) return;
      s.setPrefs({ sidebarOrder: next }, { refused: () => (refused?.(), false) });
    },
    toggle: (id: Entry) => {
      if (!canHide(id)) return;
      s.setPrefs({ sidebarHidden: hides(id) ? hidden.filter((h) => h !== id) : [...hidden, id] });
    },
  };
}
