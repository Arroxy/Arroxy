// Light or dark on the root, as the device's preference says. The core's
// last answer for the theme, the language and the zoom is kept in this
// window's storage, so what the window shows before the core answers (its
// first paint, the startup screens) is already in them: controls that
// animate their colours would otherwise fade from light into dark on every
// start, the whole window would jump from 100% to the user's size, and a
// failed start would speak the system's language, not the user's.
import type { Prefs } from "@/store";

const key = "arroxy.shown";
type Theme = Prefs["theme"];
type Shown = Pick<Prefs, "theme" | "language" | "zoom">;

/** The theme, language and zoom the core last gave this window; as the system and 100% when none was kept. */
export const lastShown = (): Shown => {
  try {
    // Before the language was kept too, the theme alone was, under its own key.
    const v = JSON.parse(
      localStorage.getItem(key) ?? JSON.stringify({ theme: localStorage.getItem("arroxy.theme") }),
    ) as Partial<Shown>;
    return {
      theme: v.theme === "light" || v.theme === "dark" ? v.theme : "system",
      language: typeof v.language === "string" ? v.language : "",
      zoom: typeof v.zoom === "number" && v.zoom > 0 ? v.zoom : 100,
    };
  } catch {
    return { theme: "system", language: "", zoom: 100 };
  }
};

/** Keeps the core's answer for the next start. */
export const rememberShown = (shown: Shown) => {
  try {
    localStorage.setItem(
      key,
      JSON.stringify({ theme: shown.theme, language: shown.language, zoom: shown.zoom }),
    );
  } catch {
    // Not kept: the next start shows the system's until the core answers.
  }
};

/** Sets the root's `dark` class for `theme`, following the system while "system"; returns the unfollow. */
export const paintTheme = (theme: Theme): (() => void) => {
  const root = document.documentElement;
  const media = matchMedia("(prefers-color-scheme: dark)");
  const apply = () =>
    root.classList.toggle("dark", theme === "dark" || (theme === "system" && media.matches));
  apply();
  media.addEventListener("change", apply);
  return () => media.removeEventListener("change", apply);
};
