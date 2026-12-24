// Whether a graphics card draws this window, and the system lets it have
// glass.  Glass and a sky are the card's work: where the processor would do
// it, the whole computer slows down, so the window stays flat there.  The app knows what
// Chromium found; the window then looks at the context it is given.  Asked
// once, when a look first wants glass, so a flat window never opens one.
import { isSoftwareRenderer } from "@arroxy/client/graphics";
import { rendererOf } from "./sky/card";
import type { NoSky } from "./sky/sky";

/** Why a window that should have glass is flat: the graphics, its sky, or `system`, whose settings ask for plain windows. */
export interface NoGlass {
  readonly why: NoSky | "system";
  /** What was found or measured, for a person who reports it. */
  readonly detail?: string;
}
type Answer = "asking" | "yes" | NoGlass;

// A window whose card drew glass last time starts with it, so it doesn't open flat and turn.
const key = "arroxy.glass.drawn";
const drewLast = () => {
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
};
const remember = (drew: boolean) => {
  try {
    if (drew) localStorage.setItem(key, "1");
    else localStorage.removeItem(key);
  } catch {
    // Not kept: the next start opens flat until the answer.
  }
};

let answer: Answer | undefined;
const told = new Set<() => void>();
const say = (next: Answer) => {
  answer = next;
  remember(next === "yes");
  for (const f of told) f();
};

/** What this window's own context says: no WebGL, or one a program draws. */
const looked = (): Answer => {
  const g = document.createElement("canvas").getContext("webgl");
  if (g === null) return { why: "no_graphics", detail: "no WebGL" };
  const renderer = rendererOf(g);
  g.getExtension("WEBGL_lose_context")?.loseContext();
  return isSoftwareRenderer(renderer) ? { why: "no_graphics", detail: renderer } : "yes";
};

type OfApp = () => Promise<string | undefined>;
let ofApp: OfApp | undefined;
/** Has the app say what draws its windows (`ShellBridge.noGraphics`); a browser has none to ask. Called before the first look is painted. */
export const graphicsFrom = (app: OfApp | undefined) => {
  ofApp = app;
};

const ask = () => {
  answer = drewLast() ? "yes" : "asking";
  // An app too old to say, or that failed to, leaves it to the window's own look.
  void (ofApp?.() ?? Promise.resolve(undefined))
    .catch(() => undefined)
    .then((none) => say(none === undefined ? looked() : { why: "no_graphics", detail: none }));
};

// Less transparency, more contrast, and a contrast theme, which replaces every
// ground.  Asked at first use: what reads this module may run with no window.
let asked: ReadonlyArray<MediaQueryList> | undefined;
const plain = () =>
  (asked ??= [
    "(prefers-reduced-transparency: reduce)",
    "(prefers-contrast: more)",
    "(forced-colors: active)",
  ].map((q) => matchMedia(q)));

const system: NoGlass = { why: "system" };

/** Whether glass may be drawn now, else why not; "asking" until it is known. */
export const graphics = (): Answer => {
  if (plain().some((m) => m.matches)) return system;
  if (answer === undefined) ask();
  return answer ?? "asking";
};

/** Hears each change of `graphics()`; returns the way out. */
export const onGraphics = (f: () => void): (() => void) => {
  told.add(f);
  for (const m of plain()) m.addEventListener("change", f);
  return () => {
    told.delete(f);
    for (const m of plain()) m.removeEventListener("change", f);
  };
};
