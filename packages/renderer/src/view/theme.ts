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
  knownAccent,
  knownContrast,
  knownTheme,
  type Mode,
  pageColours,
  themeColours,
  type Tuning,
} from "@arroxy/client/themes";
import { useSyncExternalStore } from "react";
import type { Text } from "./text";
import { platform } from "../commands/keys";
import type { Prefs } from "@/store";

const key = "arroxy.shown";
/** The preferences that say which colours the window takes. */
export type Colours = Pick<Prefs, "theme" | "lightTheme" | "darkTheme" | "contrast" | "accent">;
type Shown = Colours & Text & Pick<Prefs, "language" | "zoom">;

/** The look, language and zoom the core last gave this window; Arroxy's own as the system and 100% when none was kept. */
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
      font: typeof v.font === "string" ? v.font : undefined,
      textSize: typeof v.textSize === "number" ? v.textSize : 14,
      language: typeof v.language === "string" ? v.language : "",
      zoom: typeof v.zoom === "number" && v.zoom > 0 ? v.zoom : 100,
    };
  } catch {
    return {
      theme: "system",
      lightTheme: "arroxy",
      darkTheme: "arroxy",
      contrast: "standard",
      accent: undefined,
      font: undefined,
      textSize: 14,
      language: "",
      zoom: 100,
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
const scrollbars = platform === "mac" ? "" : ":root{scrollbar-color:var(--field) transparent}";

const variables = (id: Prefs["lightTheme"], mode: Mode, tuning: Tuning) =>
  Object.entries(themeColours(id, mode, tuning))
    .map(([name, colour]) => `--${name}:${colour};`)
    .join("");

let sheet: CSSStyleSheet | undefined;

/**
 * Paints the window in `colours`: each theme's variables, the root's `dark`
 * class, following the system while "system", and the colour a phone's
 * browser gives its own bars. Returns the unfollow.
 */
export const paintColours = (colours: Colours): (() => void) => {
  const { theme, lightTheme, darkTheme } = colours;
  const root = document.documentElement;
  if (sheet === undefined) {
    sheet = new CSSStyleSheet();
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  }
  sheet.replaceSync(
    `:root{${variables(lightTheme, "light", colours)}}.dark{${variables(darkTheme, "dark", colours)}}${scrollbars}`,
  );
  const media = matchMedia("(prefers-color-scheme: dark)");
  const apply = () => {
    const dark = theme === "dark" || (theme === "system" && media.matches);
    root.classList.toggle("dark", dark);
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute(
        "content",
        dark
          ? pageColours(darkTheme, "dark").background
          : pageColours(lightTheme, "light").background,
      );
  };
  apply();
  media.addEventListener("change", apply);
  return () => media.removeEventListener("change", apply);
};

const watchDark = (changed: () => void) => {
  const seen = new MutationObserver(changed);
  seen.observe(document.documentElement, { attributeFilter: ["class"] });
  return () => seen.disconnect();
};

/** Whether the window is dark now, by its preference or the system's. */
export const useDark = () =>
  useSyncExternalStore(watchDark, () => document.documentElement.classList.contains("dark"));
