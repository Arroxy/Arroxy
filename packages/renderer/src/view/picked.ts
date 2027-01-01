// What Downloads is narrowed to, kept for the window's life: it lasts when the
// person goes to another screen and back, and starts from everything with the
// app. An add made in this window shows everything again (`showEverything`),
// so the new download is never hidden from the person who added it.
import { useSyncExternalStore } from "react";
import { everything, type Picked } from "./downloads";

let now = everything;
const heard = new Set<() => void>();

export const pick = (to: Picked) => {
  if (to === now) return;
  now = to;
  for (const h of heard) h();
};
/**
 * Told as a change even where nothing was picked: words just typed in Find may
 * not be among the picks yet, and go with it (`useDownloadsList`).
 */
export const showEverything = () => pick({ ...everything });

export const usePicked = (): Picked =>
  useSyncExternalStore(
    (h) => {
      heard.add(h);
      return () => heard.delete(h);
    },
    () => now,
  );
