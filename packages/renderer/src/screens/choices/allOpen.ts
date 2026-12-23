// Whether All choices shows its list, in every editor at once: a convenience
// of this window, kept across starts and never sent to the core, as which
// profile groups show closed is (profiles/closedGroups.ts).
import { useEffect, useSyncExternalStore } from "react";

const key = "arroxy.choices.all";

const read = (): boolean => {
  try {
    return localStorage.getItem(key) === "open";
  } catch {
    return false;
  }
};

let open = read();
const readers = new Set<() => void>();
const subscribe = (reader: () => void) => {
  readers.add(reader);
  return () => void readers.delete(reader);
};

/** Whether All choices is open, as the person last left it in any editor, and a way to leave it so. */
export function useAllOpen(): readonly [boolean, (open: boolean) => void] {
  const leave = (to: boolean) => {
    open = to;
    for (const reader of readers) reader();
    try {
      localStorage.setItem(key, to ? "open" : "closed");
    } catch {
      // Not kept: next time it opens closed.
    }
  };
  return [useSyncExternalStore(subscribe, () => open), leave];
}

const ways = new Set<(choice: string) => void>();

/**
 * Shows `choice`'s row in every editor on screen, for what leads the person
 * to it: a closed list has no rows. Nothing is kept, so the list is closed
 * again where the person left it closed.
 */
export const reveal = (choice: string) => {
  for (const way of ways) way(choice);
};

/** Hears each choice `reveal` leads to, while the editor shows. */
export const useReveal = (hear: (choice: string) => void) =>
  useEffect(() => {
    ways.add(hear);
    return () => void ways.delete(hear);
  }, [hear]);
