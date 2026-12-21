// The Download a Watch screen offers for its look-up, which Explore's
// toolbar presses in place of its own add of the same video, so one press
// anywhere makes one download, and the screen says what the core answered.
import { useSyncExternalStore } from "react";
import type { Action } from "@/store";

/** The Watch screen's Download: its action, and the screen's own press of it. */
export type WatchDownload = { readonly action: Action; readonly press: () => Promise<void> };

let offered: (WatchDownload & { readonly address: string }) | undefined;
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
const tell = () => {
  for (const l of listeners) l();
};

/** The Watch screen at `address` offers its Download; answers its withdrawal. */
export const offerWatchDownload = (address: string, download: WatchDownload) => {
  const mine = { address, ...download };
  offered = mine;
  tell();
  return () => {
    if (offered !== mine) return;
    offered = undefined;
    tell();
  };
};

/** The Download the Watch screen at `address` offers now; none for no address or none offered. */
export const useWatchDownload = (address: string | undefined): WatchDownload | undefined => {
  const o = useSyncExternalStore(subscribe, () => offered);
  return address !== undefined && o?.address === address ? o : undefined;
};
