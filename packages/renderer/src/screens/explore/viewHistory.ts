// Where the Arroxy view is, kept for the window's life so leaving Explore
// and coming back finds the view where it was. The view moves over its own
// places (`view/arroxy.ts`): none of it asks the shell's page to go
// anywhere, so browsing in it makes no request the person didn't ask for.
import { useSyncExternalStore } from "react";
import {
  back,
  forward,
  type History,
  noHistory,
  park,
  type Place,
  placeOf,
  visit,
} from "@/view/arroxy";

type Kept = {
  readonly history: History;
  /** How many times the toolbar's Reload reloaded the view: each reads its page again. */
  readonly reloads: number;
  /** The address the shell's page was sent to from the view, such as a video's: Back there returns to the view. */
  readonly opened: string | undefined;
};

let kept: Kept = { history: noHistory, reloads: 0, opened: undefined };
const listeners = new Set<() => void>();
const set = (next: Kept) => {
  kept = next;
  for (const l of listeners) l();
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

// Counts what the person has asked for last: an address typed is asked of the core
// whether it has a view, and when the answer comes it opens only if nothing the
// person did since, any change of the view's place included, came after.
let latest = 0;

/** What changes the view's places, each also the newest thing asked for; each is a no-op where it has nothing to do. */
export const arroxyView = {
  /** Starts an ask, such as an address typed; answers its number. */
  ask: () => ++latest,
  /** Whether `ask` is still the newest thing the person asked for. */
  current: (ask: number) => ask === latest,
  /** The newest thing asked for is another: used where the person changes the view without moving its places. */
  supersede: () => void latest++,
  visit: (p: Place) => (latest++, set({ ...kept, history: visit(kept.history, p) })),
  back: () => (latest++, set({ ...kept, history: back(kept.history) })),
  forward: () => (latest++, set({ ...kept, history: forward(kept.history) })),
  park: () => kept.history.active && (latest++, set({ ...kept, history: park(kept.history) })),
  reload: () => (latest++, set({ ...kept, reloads: kept.reloads + 1 })),
  /** The shell's page is sent to `url` from the view, which stays where it is, parked. */
  leaveFor: (url: string) => (latest++, set({ ...kept, history: park(kept.history), opened: url })),
  /** The person came back from what the view opened: it shows its place again. */
  resume: () => {
    latest++;
    const p = placeOf(kept.history);
    set({
      ...kept,
      history: p === undefined ? kept.history : visit(kept.history, p),
      opened: undefined,
    });
  },
  /** Clear Explore's data: the view has been nowhere. */
  reset: () => (latest++, set({ ...kept, history: noHistory, opened: undefined })),
  /** The person went elsewhere: Back no longer returns to the view. */
  forget: () => kept.opened !== undefined && set({ ...kept, opened: undefined }),
};

/** The view's places, re-rendering the caller on each change. */
export const useArroxyView = () => useSyncExternalStore(subscribe, () => kept);
