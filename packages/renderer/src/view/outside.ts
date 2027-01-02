// The torrents that wait to be asked about in the window that adds one, which
// shows them one at a time, in order: what the system had Arroxy open, several
// files dropped together, and what the core didn't take unasked.
import { useEffect, useRef, useSyncExternalStore } from "react";
import type { FromOutside } from "@arroxy/client/bridge";
import { bridge } from "@/live/bridge";
import { useOff, useStoreNow } from "@/store";
import type { Screen } from "./nav";

export type Waiting = {
  readonly n: number;
  readonly given: FromOutside | string | File;
  /** The app's id of what the system had it open. */
  readonly id?: string;
};
let waiting: ReadonlyArray<Waiting> = [];
// Whether they wait for the person's own press, as they came while the person was at something else.
let held = false;
let n = 0;
const told = new Set<() => void>();
const now = (to: ReadonlyArray<Waiting>) => {
  waiting = to;
  for (const f of told) f();
};
const follow = (f: () => void) => {
  told.add(f);
  return () => void told.delete(f);
};

/** The first that waits, if it may show now. */
export const useWaiting = (): Waiting | undefined =>
  useSyncExternalStore(follow, () => (held ? undefined : waiting[0]));
/** Whether they wait for a press. */
export const useHeld = (): boolean => useSyncExternalStore(follow, () => held);
/** The person asks for them. */
export const showWaiting = () => {
  held = false;
  now(waiting);
};
/** How many wait. */
export const useWaitingCount = (): number => useSyncExternalStore(follow, () => waiting.length);
const over = (ones: ReadonlyArray<Waiting>) => {
  for (const { id } of ones) if (id !== undefined) void bridge()?.outside.done(id);
  const gone = new Set(ones.map((o) => o.n));
  now(waiting.filter((o) => !gone.has(o.n)));
  if (waiting.length === 0) held = false;
};
/** `one` was shown, and the next may be. */
export const askedAbout = (one: Waiting) => over([one]);
/** The person wants none of those that wait. */
export const askAboutNone = () => over(waiting);

/** Whether the person is at something a new window or page would take them from: a dialog, or words they type. */
export const isBusy = (): boolean => {
  const on = document.activeElement;
  return (
    ((on instanceof HTMLInputElement || on instanceof HTMLTextAreaElement) && on.value !== "") ||
    document.querySelector("[role=dialog]") !== null
  );
};

/**
 * Has `given` wait to be asked about: until a press where the person is at something else, unless
 * they have just given it themselves (`theirs`).
 */
export const askAbout = (
  given: Waiting["given"],
  o: { readonly id?: string; readonly theirs?: boolean } = {},
) => {
  if (o.theirs) held = false;
  else if (waiting.length === 0) held = isBusy();
  now([...waiting, { n: ++n, given, ...(o.id === undefined ? {} : { id: o.id }) }]);
};

/** Takes what the system hands the app, and goes to the page where it is asked about; `at`: the page that shows. */
export function useFromOutside(go: (to: Screen) => void, at: Screen) {
  const off = useOff();
  const store = useStoreNow();
  const on = off !== undefined && !off.has("torrents");
  const shows = useRef(at);
  shows.current = at;
  useEffect(
    () =>
      on
        ? bridge()?.outside.on(({ id, given }) => {
            if (given._tag === "too_many")
              return store().toast({
                key: "torrents.add.tooMany",
                values: { count: waiting.length },
              });
            // Handed over again, as to a page that listens anew.
            if (waiting.some((w) => w.id === id)) return;
            askAbout(given, { id });
            // The page says itself that one waits.
            if (shows.current === "torrents") return;
            if (held) store().toast({ key: "torrents.add.opened", show: () => go("torrents") });
            else go("torrents");
          })
        : undefined,
    [on, go, store],
  );
}
