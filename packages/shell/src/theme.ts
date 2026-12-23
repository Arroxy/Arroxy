// Light or dark, for what the system draws of the app: a title bar, menus and
// dialogs, and the look Explore tells a site.  Left alone they follow the
// computer, so Arroxy set to dark on a light computer had a white title bar.

import { kept } from "./kept.ts";

/** Light or dark, as the device's record holds it (`theme`). */
export type Theme = "system" | "light" | "dark";

/**
 * Has `native` (Electron's `nativeTheme`) follow it, kept in `file`.  A look
 * set meanwhile, as the dev menu does, stays while the preference does.
 */
export const systemTheme = (file: string, native: { themeSource: Theme }) =>
  kept<Theme>(
    file,
    (t) => (t === "light" || t === "dark" ? t : "system"),
    (theme) => {
      native.themeSource = theme;
    },
  );
