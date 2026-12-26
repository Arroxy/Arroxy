// The Downloads panel beside Explore's page, as this window keeps it: whether
// it is open and how wide, a convenience of the device as the sidebar's own
// (which side it stands on is a preference, `downloadsSide`).  Hidden until the
// first download is added there, which opens it once; after that it stays as
// the person left it.
import { createContext, useSyncExternalStore } from "react";
import { showEverything } from "@/view/picked";

type Panel = {
  /** Undefined until it first opened or the person pressed its button. */
  readonly open: boolean | undefined;
  /** In rem; undefined at its usual width. */
  readonly width: number | undefined;
  /**
   * It can't show now, open or not: another pane has the room it would take, or Explore isn't
   * shown.  Never kept.
   */
  readonly waits: boolean;
};
const key = "arroxy.explore.downloads";
const read = (): Panel => {
  try {
    const kept = JSON.parse(localStorage.getItem(key) ?? "{}") as Record<string, unknown>;
    const { open, width } = kept ?? {};
    return {
      open: typeof open === "boolean" ? open : undefined,
      width: typeof width === "number" && width > 0 ? width : undefined,
      waits: true,
    };
  } catch {
    return { open: undefined, width: undefined, waits: true };
  }
};

let now = read();
const readers = new Set<() => void>();
const subscribe = (reader: () => void) => {
  readers.add(reader);
  return () => void readers.delete(reader);
};
const set = (to: Partial<Panel>) => {
  now = { ...now, ...to };
  for (const reader of readers) reader();
};
/** The room under Explore's toolbar says whether the panel can show there. */
export const panelWaits = (waits: boolean) => {
  if (waits !== now.waits) set({ waits });
};
/** Changes what is given of it, for good. */
export const putPanel = (to: Partial<Omit<Panel, "waits">>) => {
  set(to);
  try {
    localStorage.setItem(key, JSON.stringify({ open: now.open, width: now.width }));
  } catch {
    // Not kept: the next start hides it, at its usual width.
  }
};
export const useDownloadsPanel = () => useSyncExternalStore(subscribe, () => now);

// Whether the panel's list is in sight: drawn, and under no download's details.
let listed = false;
/** The panel says whether its list is in sight. */
export const listShows = (shows: boolean) => {
  listed = shows;
};

/**
 * An add made in Explore's window: `send` sends it, told where it comes from
 * and whether the list shows what it makes, so no toast needs to say "Added"
 * (the panel's list is in sight, or this is the first add there, which opens
 * it).  Once it made a download, the list shows everything, and the first one
 * opens the panel.
 */
export const addBeside = async <
  R extends { readonly added?: ReadonlyArray<unknown> | undefined } | undefined,
>(
  send: (told: {
    readonly from: "explore" | "explore_downloads";
    readonly listed: boolean;
  }) => Promise<R>,
) => {
  const report = await send({
    from: now.open === true && !now.waits ? "explore_downloads" : "explore",
    listed: showsMade(),
  });
  if (report?.added?.length) madeBeside();
  return report;
};
/** Whether the list shows a download made now, for one the core started without an add. */
export const showsMade = () => listed || (now.open === undefined && !now.waits);
/** Told of a download made in Explore: `addBeside` tells it itself. */
export const madeBeside = () => {
  showEverything();
  if (now.open === undefined) putPanel({ open: true });
};

/** Opens a download's details in the panel, for what Explore's page says of it. */
export const ShowDownload = createContext<(id: string) => void>(() => {});
