// The one place that keeps a second press of the same button from making a
// second profile, group or copy (`onePress`, in the client package).  Every
// screen's `send` and `edit` pass here, so a new action needs nothing of its
// own: send it through the store.  What makes something without a contract
// call, such as opening a terminal, goes through `oncePressed` by name; a
// button that sends another call once its first is answered drops a double
// click's second itself, as Explore's Download does.
import { useCallback } from "react";
import { onePress, pressOf } from "@arroxy/client/onePress";
import { forward } from "@arroxy/contract/decode";
import type { Store } from "../store";
import { useLiveStore, useLiveStoreNow } from "./store";

// The browser counts a double click's clicks in `detail`, by time and distance.
// It may count one this window never saw, such as the click that brought the
// window forward; so a second click goes on from the last one seen only when
// that one is recent.  Read before any button acts on the click.
const RECENT_MS = 2_000; // longer than the usual limits for a double click
let latest = { id: 0, repeated: false };
let clickedAt = -Infinity;
const pressed = (repeated: boolean) => {
  latest = { id: repeated ? latest.id : latest.id + 1, repeated };
};
if (typeof window !== "undefined") {
  const onClick = (e: MouseEvent) => {
    pressed(e.detail > 1 && e.timeStamp - clickedAt < RECENT_MS);
    clickedAt = e.timeStamp;
  };
  window.addEventListener("click", onClick, true);
  window.addEventListener("keydown", () => pressed(false), true);
}

/** Whether the click being handled is a double click's second, or a later one of the same burst. */
export const repeatedClick = () => latest.repeated;

/** The window's one `onePress`. */
export const oncePressed = onePress(() => latest);

type Made = Awaited<ReturnType<Store["send"]>>;
const madeNew = (r: Made) =>
  (r?.added?.length ?? 0) > 0 || r?.results.some((q) => q.created !== undefined) === true;

// Runs a call; one that makes something new, once for each press.
const sentOnce = <T extends Made>(
  method: string,
  payload: object,
  run: () => Promise<T>,
): Promise<T> => {
  const press = pressOf(method, payload);
  return press === undefined ? run() : oncePressed(press, run, madeNew);
};

const made = new WeakMap<Store, Store>();
const once = (store: Store): Store => {
  const had = made.get(store);
  if (had !== undefined) return had;
  const one = onceFrom(store);
  made.set(store, one);
  return one;
};
const onceFrom = (store: Store): Store => ({
  ...store,
  // What a call says in a toast is part of its press, so it is said once too.
  send: (a, fills, o) => {
    const send = () => store.send(a, fills, o);
    if (a.call === undefined) return send();
    const { method, payload } = forward(a.call as never, (fills ?? []) as never);
    return sentOnce(method, { ...payload, dryRun: o?.dryRun }, send);
  },
  edit: (items, o) =>
    sentOnce("edit", { batch: items, dryRun: o?.dryRun }, () => store.edit(items, o)),
});

/** The store, as every screen reads it. */
export function useStore(): Store {
  return once(useLiveStore());
}

/** What reads the store as it is when asked, and never draws the caller again (`useLiveStoreNow`). */
export function useStoreNow(): () => Store {
  const now = useLiveStoreNow();
  return useCallback(() => once(now()), [now]);
}
