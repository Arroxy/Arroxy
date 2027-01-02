// This device's preferences as Settings shows them: each one's row name,
// each row's way back to what Arroxy ships, and all of them at once.
import { type Pref, type PrefsPatch, useStore } from "@/store";
import { useText } from "@/i18n";

// The preferences Settings has a row for in the desktop app, each named by
// its row (`devicePrefName`); one with no row there, such as one only the
// CLI sets, isn't put back.
const rowed: ReadonlySet<Pref> = new Set<Pref>([
  "theme",
  "lightTheme",
  "darkTheme",
  "accent",
  "contrast",
  "glass",
  "font",
  "textSize",
  "zoom",
  "language",
  "searchEngine",
  "downloadsSide",
  "downloadsPosition",
  "sidebarOrder",
  "sidebarHidden",
  "chooseOrder",
  "closeToTray",
  "notifications",
  "clipboardWatch",
  "hotkeyOn",
  "hotkey",
]);

const unset = (keys: ReadonlyArray<Pref>) =>
  Object.fromEntries(keys.map((k) => [k, null])) as PrefsPatch;

/**
 * The preferences with a row that the user set, and the names of their
 * rows, once each, for Restore this device's settings to name and put back.
 */
export function useRestorable() {
  const s = useStore();
  const x = useText();
  const keys = [...s.prefs.userSet].filter((k) => rowed.has(k));
  return {
    names: [...new Set(keys.map((k) => x.pref(k)))],
    restore: () => s.setPrefs(unset(keys)),
  };
}

/**
 * A row's reset mark, while the user has set any of the preferences `keys`
 * that the row shows: it puts them all back. The first key names the row.
 */
export function usePrefReset(...keys: [Pref, ...Pref[]]) {
  const s = useStore();
  const x = useText();
  return keys.some((k) => s.prefs.userSet.has(k))
    ? {
        label: x.t("settings.reset", { name: x.pref(keys[0]) }),
        onReset: () => s.setPrefs(unset(keys)),
      }
    : undefined;
}
