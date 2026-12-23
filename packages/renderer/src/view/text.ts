// The window's font and text size, as the device's preferences say: two
// variables index.css builds its type on, so every size keeps its share of
// body text's.  The zoom (zoom.ts) is another matter: it sizes everything.
import type { Prefs } from "@/store";

/** The preferences that say how the window's words look. */
export type Text = Pick<Prefs, "font" | "textSize">;

/** The CSS name of a font preference: a letter it lacks is drawn in the language's own stack, which index.css puts after it. */
export const fontFamily = (font: string | undefined): string =>
  font === undefined ? '"Inter Variable"' : font === "system" ? "system-ui" : JSON.stringify(font);

/** Draws the window's words in `text`. */
export const paintText = ({ font, textSize }: Text) => {
  const { style } = document.documentElement;
  style.setProperty("--font-pick", fontFamily(font));
  // 14 px is what index.css's sizes are written for.
  style.setProperty("--text-scale", String(textSize / 14));
};

/** How wide the open sidebar is: larger words widen it by what its longest names need. */
export const sidebarWidth = (textSize: number): string =>
  `${12.5 * Math.max(1, 0.35 + 0.65 * (textSize / 14))}rem`;

// Chromium's list of the computer's fonts.  The app answers it without
// asking; a browser asks first, or has none.
type LocalFonts = {
  readonly queryLocalFonts?: () => Promise<ReadonlyArray<{ readonly family: string }>>;
};

const canvas = () => {
  const c = document.createElement("canvas");
  c.width = c.height = 32;
  return c.getContext("2d", { willReadFrequently: true });
};

/**
 * Whether `font` draws `text` itself: then what stands behind it changes no
 * width.  Chinese, Japanese and Korean letters are as wide in every font, so
 * for them it answers yes of any; a font without them is drawn as
 * `fontFamily` says.
 */
const draws = (g: CanvasRenderingContext2D, font: string, text: string) => {
  const width = (behind: string) => {
    g.font = `16px ${JSON.stringify(font)}, ${behind}`;
    return g.measureText(text).width;
  };
  return width("monospace") === width("serif");
};

/**
 * Whether `font` draws pictures for letters, as Webdings does.  Such a font
 * gives each letter's picture to a private code too, F000 on, which no font
 * of real letters does.  Bodoni Ornaments doesn't and claims real letters,
 * so only its name tells.
 */
const pictures = (g: CanvasRenderingContext2D, font: string) => {
  if (/\bOrnaments\b/.test(font)) return true;
  const drawn = (code: number) => {
    g.clearRect(0, 0, 32, 32);
    g.font = `20px ${JSON.stringify(font)}`;
    g.fillText(String.fromCharCode(code), 4, 24);
    return g.getImageData(0, 0, 32, 32).data.join();
  };
  return [..."Ag"].every((l) => drawn(l.charCodeAt(0)) === drawn(0xf000 + l.charCodeAt(0)));
};

const listFonts = async (sample: string): Promise<ReadonlyArray<string>> => {
  const list = (globalThis as LocalFonts).queryLocalFonts;
  const g = canvas();
  if (list === undefined || g === null) return [];
  const names: Array<string> = [];
  let since = performance.now();
  for (const n of new Set((await list()).map((f) => f.family))) {
    if (draws(g, n, `${sample}Aa0`) && !pictures(g, n)) names.push(n);
    // A computer may hold hundreds: the window draws and answers between them.
    if (performance.now() - since > 8) {
      await new Promise((r) => setTimeout(r));
      since = performance.now();
    }
  }
  return names.sort((a, b) => a.localeCompare(b));
};

const listed = new Map<string, Promise<ReadonlyArray<string>>>();
/**
 * The names of the computer's fonts that can draw `sample`, words of the
 * window's language, and Latin letters and digits, in order; none where the
 * browser doesn't list them.  Looked up once while the window is open, so a
 * font installed meanwhile shows in the next one.
 */
export const installedFonts = (sample: string): Promise<ReadonlyArray<string>> => {
  const known = listed.get(sample);
  if (known !== undefined) return known;
  const asked = listFonts(sample);
  listed.set(sample, asked);
  asked.catch(() => listed.delete(sample));
  return asked;
};
