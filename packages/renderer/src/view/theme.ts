// The window's colours: light or dark, and a theme for each, as the device's
// preferences say.  The colours are the themes' own (`themeColours`), set as
// the variables the styles read, so no stylesheet holds one. The core's
// last answer for them, the text (view/text.ts), the language and the zoom is kept in this
// window's storage, so what the window shows before the core answers (its
// first paint, the startup screens) is already in them: controls that
// animate their colours would otherwise fade from light into dark on every
// start, the whole window would jump from 100% to the user's size, and a
// failed start would speak the system's language, not the user's.
import {
  glassOf,
  knownAccent,
  knownContrast,
  knownGlass,
  knownTheme,
  pageColours,
  themeColours,
  themeGlass,
} from "@arroxy/client/themes";
import { useSyncExternalStore } from "react";
import { platform } from "../commands/keys";
import type { Prefs } from "@/store";
import { onBehind, putBehind } from "./backdrop";
import type { Text } from "./text";

const key = "arroxy.shown";
/** The preferences that say which colours the window takes. */
export type Colours = Pick<
  Prefs,
  "theme" | "lightTheme" | "darkTheme" | "contrast" | "accent" | "glass"
>;
type Shown = Colours & Text & Pick<Prefs, "language" | "zoom" | "sidebarOrder" | "sidebarHidden">;

const idsOf = (v: unknown): ReadonlyArray<string> =>
  Array.isArray(v) ? v.filter((id) => typeof id === "string") : [];

/** The look, language, zoom and sidebar the core last gave this window; Arroxy's own as the system and 100% when none was kept. */
export const lastShown = (): Shown => {
  try {
    // Before the language was kept too, the theme alone was, under its own key.
    const v = JSON.parse(
      localStorage.getItem(key) ?? JSON.stringify({ theme: localStorage.getItem("arroxy.theme") }),
    ) as Partial<Shown>;
    return {
      theme: v.theme === "light" || v.theme === "dark" ? v.theme : "system",
      lightTheme: knownTheme(v.lightTheme),
      darkTheme: knownTheme(v.darkTheme),
      contrast: knownContrast(v.contrast),
      accent: knownAccent(typeof v.accent === "number" ? v.accent : undefined),
      glass: knownGlass(v.glass),
      font: typeof v.font === "string" ? v.font : undefined,
      textSize: typeof v.textSize === "number" ? v.textSize : 14,
      language: typeof v.language === "string" ? v.language : "",
      zoom: typeof v.zoom === "number" && v.zoom > 0 ? v.zoom : 100,
      sidebarOrder: idsOf(v.sidebarOrder),
      sidebarHidden: idsOf(v.sidebarHidden),
    };
  } catch {
    return {
      theme: "system",
      lightTheme: "arroxy",
      darkTheme: "arroxy",
      contrast: "standard",
      accent: undefined,
      glass: undefined,
      font: undefined,
      textSize: 14,
      language: "",
      zoom: 100,
      sidebarOrder: [],
      sidebarHidden: [],
    };
  }
};

/** Keeps the core's answer for the next start. */
export const rememberShown = (shown: Shown) => {
  try {
    localStorage.setItem(key, JSON.stringify(shown));
  } catch {
    // Not kept: the next start shows the system's until the core answers.
  }
};

// A scrollbar takes the theme's colours; macOS's floats over the page and stays its own.
// On glass, one that lies on the light or the sky itself has a pane's ground for its track.
const scrollbars =
  platform === "mac"
    ? ""
    : ":root,:root[data-glass] [data-ground]{scrollbar-color:var(--field) transparent}" +
      ':root[data-glass] [data-ground="window"]{scrollbar-color:var(--field) var(--glass-panel)}';

const declared = (all: Readonly<Record<string, string>>) =>
  Object.entries(all)
    .map(([name, value]) => `--${name}:${value};`)
    .join("");

let sheet: CSSStyleSheet | undefined;
// Asked at first use: the store reads this module, and may run with no window.
let asked: MediaQueryList | undefined;
const systemDark = () => (asked ??= matchMedia("(prefers-color-scheme: dark)"));

/**
 * Puts what `colours` have behind the window there, and answers the glass to
 * draw over it; undefined, a flat window, until it shows or where it can't.
 * `bare`: a page that lies over another, which has glass's colours and
 * nothing of its own behind them.
 */
const putGlass = (
  colours: Colours,
  id: Prefs["lightTheme"],
  mode: "light" | "dark",
  bare: boolean,
) => {
  const glass = themeGlass(id, mode, colours);
  return bare || putBehind(glass?.backdrop) ? glass : undefined;
};

const paint = (colours: Colours, bare: boolean) => {
  const root = document.documentElement;
  if (sheet === undefined) {
    sheet = new CSSStyleSheet();
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  }
  const { theme, lightTheme, darkTheme } = colours;
  const dark = theme === "dark" || (theme === "system" && systemDark().matches);
  const [id, mode] = dark ? ([darkTheme, "dark"] as const) : ([lightTheme, "light"] as const);
  const glass = putGlass(colours, id, mode, bare);
  const seen = themeColours(id, mode, glass === undefined ? { ...colours, glass: "off" } : colours);
  sheet.replaceSync(`:root{${declared({ ...seen, ...glass?.variables })}}${scrollbars}`);
  root.classList.toggle("dark", dark);
  root.toggleAttribute("data-glass", glass !== undefined);
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", pageColours(id, mode).background);
};

// What painted the window and hasn't been taken back: what is kept, then the
// previews over it.  Only the last shows.
const worn: Array<{ readonly wear: () => void; readonly over: boolean }> = [];

/**
 * Paints the window in `colours`: the theme's variables, the root's `dark`
 * class, following the system while "system", what stands behind its glass,
 * and the colour a phone's browser gives its own bars.  It paints again as
 * the system's side or what the graphics can draw changes.  A
 * preview is painted `over` what is kept, and hides it until it is taken
 * back, whatever is kept meanwhile.  Returns the way back.
 */
export const paintColours = (
  colours: Colours,
  { bare = false, over = false }: { readonly bare?: boolean; readonly over?: boolean } = {},
): (() => void) => {
  const mine = { wear: () => paint(colours, bare), over };
  const again = () => {
    if (worn.at(-1) === mine) mine.wear();
  };
  const first = worn.findIndex((w) => w.over);
  worn.splice(over || first < 0 ? worn.length : first, 0, mine);
  again();
  systemDark().addEventListener("change", again);
  const off = bare ? undefined : onBehind(again);
  return () => {
    systemDark().removeEventListener("change", again);
    off?.();
    worn.splice(worn.indexOf(mine), 1);
    // A turn later, since what takes its place is often painted at once, and a sky stopped between the two would start anew.
    queueMicrotask(() => worn.at(-1)?.wear());
  };
};

/** The glass the window has now, for what is drawn beside it: the user's pick or the theme's own, or none where it can't be drawn. */
export const useGlass = (colours: Colours) => {
  const dark = useDark();
  const drawn = useSyncExternalStore(watchLook, () =>
    document.documentElement.hasAttribute("data-glass"),
  );
  return drawn ? glassOf(dark ? colours.darkTheme : colours.lightTheme, colours.glass) : "off";
};

const watchLook = (changed: () => void) => {
  const seen = new MutationObserver(changed);
  seen.observe(document.documentElement, { attributeFilter: ["class", "data-glass"] });
  return () => seen.disconnect();
};

/** Whether the window is dark now, by its preference or the system's. */
export const useDark = () =>
  useSyncExternalStore(watchLook, () => document.documentElement.classList.contains("dark"));
