// Which sections of choices, such as Picture or Library, the person opened or
// closed, in every editor at once (Settings' own, which start open, are kept
// apart: `Section` in ChoiceEditor.tsx): a convenience of this window, kept across
// starts and never sent to the core, as which profile groups show closed is
// (profiles/closedGroups.ts).
import { useEffect, useSyncExternalStore } from "react";

const key = "arroxy.choices.sections";

const read = (): { readonly [section: string]: unknown } => {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(key) ?? "{}");
    return typeof kept === "object" && kept !== null ? { ...kept } : {};
  } catch {
    return {};
  }
};

let left = read();
const readers = new Set<() => void>();
const subscribe = (reader: () => void) => {
  readers.add(reader);
  return () => void readers.delete(reader);
};

/** How the person last left the section, undefined where they never touched it, and a way to leave it open or closed. */
export function useSectionLeft(
  section: string,
): readonly [boolean | undefined, (open: boolean) => void] {
  const open = useSyncExternalStore(subscribe, () => left[section]);
  const leave = (to: boolean) => {
    left = { ...left, [section]: to };
    for (const reader of readers) reader();
    try {
      localStorage.setItem(key, JSON.stringify(left));
    } catch {
      // Not kept: next time it is as if never touched.
    }
  };
  return [typeof open === "boolean" ? open : undefined, leave];
}

const ways = new Set<(choice: string) => void>();

/**
 * Shows `choice`'s row in every editor on screen, for what leads the person
 * to it: a closed section has no rows. Nothing is kept, so the section is
 * closed again where the person left it closed.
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
