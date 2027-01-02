// The sidebar as this device's person arranged it: the order its screens stand
// in, and which entries it hides.  Settings' page Sidebar and an entry's own
// menu change it; the sidebar draws it.
import { useContext, useMemo } from "react";
import type { SidebarHideable } from "@arroxy/contract/writes";
import { shared } from "@/lib/shared";
import { useOff, useStore } from "@/store";
import { FeedbackCtx, type Screen } from "@/view/nav";
import { useLibraryOn } from "./libraryEntries";
import { type ScreenEntry, screensIn, toldTo } from "./sidebarOrder";

type Hideable = typeof SidebarHideable.strict.Type;
export type Entry = ScreenEntry | Hideable;

/** The screen each entry of the order opens. */
export const screenOf = {
  downloads: "queue",
  torrents: "torrents",
  library: "library",
  transcripts: "transcripts",
  profiles: "profiles",
  sites: "signIns",
  explore: "explore",
  agents: "agents",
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
          : (`nav.${screenOf[id]}` as const);

export const isScreen = (id: Entry): id is ScreenEntry => Object.hasOwn(screenOf, id);
/** Downloads, which counts what waits for the person, always shows. */
export const canHide = (id: Entry): id is Hideable => id !== "downloads";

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
      : id === "transcripts" || id === "torrents"
        ? off !== undefined && !off.has(id)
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
      s.setPrefs({ sidebarOrder: toldTo(off, next) }, { refused: () => (refused?.(), false) });
    },
    toggle: (id: Entry) => {
      if (!canHide(id)) return;
      s.setPrefs({ sidebarHidden: hides(id) ? hidden.filter((h) => h !== id) : [...hidden, id] });
    },
  };
}
