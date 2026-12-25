import { useSyncExternalStore } from "react";

/** A value every screen of this window shares, kept while the window lives. */
export const shared = <T>(first: T) => {
  let now = first;
  const heard = new Set<() => void>();
  const hear = (h: () => void) => {
    heard.add(h);
    return () => void heard.delete(h);
  };
  return {
    get: () => now,
    set: (to: T) => {
      now = to;
      for (const h of heard) h();
    },
    use: () => useSyncExternalStore(hear, () => now),
  };
};
