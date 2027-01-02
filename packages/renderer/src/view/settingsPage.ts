// Which page of Settings shows now, none while another screen does: for the
// sidebar, where a page with an entry of its own is lit instead of Settings.
import { useSyncExternalStore } from "react";
import type { Page } from "@/screens/settings/pages";

let page: Page | undefined;
const heard = new Set<() => void>();
const subscribe = (f: () => void) => {
  heard.add(f);
  return () => void heard.delete(f);
};
/** Settings says so as it shows a page; gives what ends that. */
export const showsPage = (p: Page): (() => void) => {
  const set = (to: Page | undefined) => {
    page = to;
    for (const h of heard) h();
  };
  set(p);
  return () => set(undefined);
};
export const useSettingsPage = (): Page | undefined => useSyncExternalStore(subscribe, () => page);
