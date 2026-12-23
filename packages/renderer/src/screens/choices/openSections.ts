// Which sections of choices, such as Picture or Library, a person opened or
// closed in the editors of profiles and of your defaults: a convenience of
// this window, kept across starts, never sent to the core, as which profile
// groups show closed is (profiles/closedGroups.ts).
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

/**
 * How the person last left the section, undefined where they never touched
 * it, and a way to leave it open or closed: for every profile and your
 * defaults at once, an editor open beside this one included.
 */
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
      // Not kept: next time the section opens by what its layer sets.
    }
  };
  return [typeof open === "boolean" ? open : undefined, leave];
}

const ways = new Set<(choice: string) => void>();

/**
 * Opens the section that holds `choice` in every folded editor on screen, for
 * what leads the person to its row: a closed section has no rows. Nothing is
 * kept, so it is closed again where the person left it closed.
 */
export const showChoice = (choice: string) => {
  for (const way of ways) way(choice);
};

/** Hears each choice `showChoice` leads to, while the section shows. */
export const useShowChoice = (hear: (choice: string) => void) =>
  useEffect(() => {
    ways.add(hear);
    return () => void ways.delete(hear);
  }, [hear]);
