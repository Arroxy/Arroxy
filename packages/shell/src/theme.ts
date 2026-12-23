// The theme of what the system draws of the app: a title bar, menus and
// dialogs, and the look Explore tells a site.  Left alone they follow the
// computer, so Arroxy set to dark on a light computer had a white title bar.

import * as fs from "node:fs";

/** Arroxy's Theme, as the device's record holds it. */
export type Theme = "system" | "light" | "dark";

const read = (file: string): Theme => {
  try {
    const kept = fs.readFileSync(file, "utf8");
    return kept === "light" || kept === "dark" ? kept : "system";
  } catch {
    return "system";
  }
};

/**
 * Gives `native` (Electron's `nativeTheme`) the theme `file` kept from the
 * last run, so a window opens in it before the core answers, and returns
 * what follows it from then on, called with the theme each time the device's
 * record comes.  Only a change is passed on, so a look set meanwhile, as the
 * dev menu does, stays while the theme does.  Where the file can't be
 * written, the next run starts in the system's.
 */
export const systemTheme = (file: string, native: { themeSource: Theme }) => {
  let now = read(file);
  native.themeSource = now;
  return (theme: Theme) => {
    if (theme === now) return;
    now = theme;
    native.themeSource = theme;
    try {
      fs.writeFileSync(file, theme);
    } catch {
      // Not kept.
    }
  };
};
