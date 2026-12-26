// The update the core offers, as every place that shows it reads it: the bar
// and the sidebar's item (components/update-bar.tsx) and Settings, Updates
// and tools.
import { useEffect, useState } from "react";
import { type NotesRead, useStore } from "@/store";

/** The update's notices, which its bar and Settings show in place of a line of Downloads. */
export const isUpdateNotice = (n: { readonly code: string }) =>
  n.code === "update_available" || n.code === "update_not_downloaded";

/** The offered update and where it stands; undefined while there is none. */
export function useUpdate() {
  const { queue, shell } = useStore();
  const u = queue.update;
  if (u === undefined) return undefined;
  const failure = queue.notices.find((n) => n.code === "update_not_downloaded");
  const state =
    u.state === "downloading" || u.state === "ready"
      ? u.state
      : failure !== undefined
        ? ("failed" as const)
        : // A state a newer core sends too: that a newer version is out.
          ("offered" as const);
  const action = (code: string) => queue.actions.find((a) => a.code === code);
  return {
    ...u,
    state,
    /** Whether it is there to take, neither downloading nor failed, so a button of it may tell what it brings. */
    toTake: state === "offered" || state === "ready",
    /** Why its last download ended without a copy. */
    failure,
    /** The core's notice of it, a failure's in place of the offer's, until its Dismiss in any client ends it for this version. */
    notice: queue.notices.find(
      (n) => isUpdateNotice(n) && n.actions.some((a) => a.code === "dismiss"),
    ),
    /** The person updates by steps the core gives, such as a command: there is no `next`. */
    byHand: u.how.code === "steps",
    /** What comes next, as the core offers it; a browser window can't restart the app. */
    next:
      state === "ready"
        ? shell && action("restart_to_update")
        : state === "downloading"
          ? action("cancel_update")
          : action("update"),
  };
}
export type Update = NonNullable<ReturnType<typeof useUpdate>>;

/** What the offered update brings, as the core's notes carry it. */
export type Offered = NonNullable<NotesRead["offered"]>;

/**
 * The offered update's own notes, undefined while there is no update or its page wasn't read, and
 * the way to read them again as they are shown: the page may be edited after its release, which
 * changes nothing the window hears of.
 */
export function useOffered(): readonly [Offered | undefined, () => void] {
  const s = useStore();
  const version = s.queue.update?.version;
  const [got, setGot] = useState<Offered>();
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (version === undefined) return;
    let live = true;
    // They are English whatever the language asked.
    s.notes("en").then(
      (r) => live && setGot(r.offered),
      () => {},
    );
    return () => {
      live = false;
    };
    // The store's identity changes with every record it holds.
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- read for each version offered and each time they are shown
  }, [version, round]);
  return [got?.version === version ? got : undefined, () => setRound((n) => n + 1)];
}
