// The window's buttons on Windows and Linux (DESIGN.md, One bar): the
// window has no title bar, and the system lays its own buttons over
// Arroxy's top row, so snapping, their names for a screen reader and the
// desktop's own order and shapes stay the system's.  They are drawn
// here in the row's height and colours, which the page can't reach.  How far
// they come in is the page's to read (the renderer's view/topRow.tsx).

import {
  type BrowserWindow,
  type BrowserWindowConstructorOptions,
  nativeTheme,
  systemPreferences,
} from "electron";

// The row's height at 100%, its line at the foot left out.
const ROW = 48;
const LINE = 1;

/** The page's `background` and `foreground` (DESIGN.md), for what is drawn before the page or beside it. */
export const PAGE = {
  light: { background: "#ffffff", foreground: "#0a0a0a" },
  dark: { background: "#0a0a0a", foreground: "#fafafa" },
} as const;

/**
 * The buttons over Arroxy's one window: `options` opens it with them, `over`
 * then keeps them in the app's look as it changes, and `zoom` gives them the
 * height of a row at that percent.  On macOS, whose window keeps its title
 * bar, only the window's ground follows the look.
 */
export const windowButtons = (platform: NodeJS.Platform) => {
  const laidOver = platform !== "darwin";
  let window: BrowserWindow | undefined;
  let zoom = 100;
  const page = () => PAGE[nativeTheme.shouldUseDarkColors ? "dark" : "light"];
  const look = () => ({
    height: Math.round((ROW * zoom) / 100) - LINE,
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
    if (laidOver) window.setTitleBarOverlay(look());
  };
  return {
    options: (): BrowserWindowConstructorOptions => ({
      backgroundColor: page().background,
      ...(laidOver ? { titleBarStyle: "hidden", titleBarOverlay: look() } : {}),
    }),
    over: (w: BrowserWindow) => {
      window = w;
      nativeTheme.on("updated", paint);
      w.once("closed", () => nativeTheme.off("updated", paint));
    },
    zoom: (percent: number) => {
      zoom = percent;
      paint();
    },
  };
};
