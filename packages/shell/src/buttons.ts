// The window's buttons (DESIGN.md, One bar): the window has no title bar,
// and the system lays its own buttons over Arroxy's top row, so snapping,
// their names for a screen reader and the desktop's own order and shapes
// stay the system's.  Here they get the row's height, and on Windows and
// Linux its colours, which the page can't reach.  How far they come in is
// the page's to read (the renderer's view/topRow.tsx).

import {
  type BrowserWindow,
  type BrowserWindowConstructorOptions,
  nativeTheme,
  systemPreferences,
} from "electron";
import { type Mode, pageColours } from "@arroxy/client/themes";
import type { ThemeId } from "@arroxy/contract/values";

// The row's height at 100%, its line at the foot left out.
const ROW = 48;
const LINE = 1;
// macOS's buttons: how tall they are, from macOS 26 and before it, and how
// far in the first one starts.
const MAC_BUTTON = { now: 14, before26: 16 };
const MAC_IN = 14;

/**
 * The buttons over Arroxy's one window: `options` opens it with them, `over`
 * then keeps them in the app's look as it changes, `theme` gives them and
 * the ground behind the page the colours of the theme picked for a mode, and
 * `zoom` the height of a row at that percent.  macOS colours its buttons itself.
 * `version` is the system's, as Electron's `getSystemVersion` gives it.
 */
export const windowButtons = (platform: NodeJS.Platform, version: string) => {
  const mac = platform === "darwin";
  const button = Number.parseInt(version, 10) < 26 ? MAC_BUTTON.before26 : MAC_BUTTON.now;
  let window: BrowserWindow | undefined;
  let zoom = 100;
  const themes: Record<Mode, ThemeId> = { light: "arroxy", dark: "arroxy" };
  const page = () => {
    const mode = nativeTheme.shouldUseDarkColors ? "dark" : "light";
    return pageColours(themes[mode], mode);
  };
  const height = () => Math.round((ROW * zoom) / 100) - LINE;
  // In the row's middle; the room macOS says they take is as tall as the row then.
  const place = () => ({ x: MAC_IN, y: Math.round((height() - button) / 2) });
  const look = () => ({
    height: height(),
    // The row shows through: Linux shades a button under the pointer from
    // this colour, whatever its opacity.
    color: `${page().background}00`,
    // A contrast theme recolours the page, and this doesn't follow by itself.
    symbolColor:
      platform === "win32" && nativeTheme.inForcedColorsMode
        ? systemPreferences.getColor("window-text")
        : page().foreground,
  });
  const paint = () => {
    if (window === undefined || window.isDestroyed()) return;
    window.setBackgroundColor(page().background);
    if (!mac) window.setTitleBarOverlay(look());
    // In full screen macOS places them itself, in the bar it slides down.
    else if (!window.isFullScreen()) window.setWindowButtonPosition(place());
  };
  return {
    options: (): BrowserWindowConstructorOptions => ({
      backgroundColor: page().background,
      titleBarStyle: "hidden",
      ...(mac
        ? { titleBarOverlay: true, trafficLightPosition: place() }
        : { titleBarOverlay: look() }),
    }),
    over: (w: BrowserWindow) => {
      window = w;
      nativeTheme.on("updated", paint);
      if (mac) w.on("leave-full-screen", paint);
      w.once("closed", () => nativeTheme.off("updated", paint));
    },
    theme: (mode: Mode, id: ThemeId) => {
      themes[mode] = id;
      paint();
    },
    zoom: (percent: number) => {
      zoom = percent;
      paint();
    },
  };
};
