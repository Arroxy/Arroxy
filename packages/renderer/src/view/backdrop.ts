// What lies behind a window made of glass: the Aurora theme's sky, or any
// other theme's still light; and whether it can, else why the window is
// flat.  One layer of the page, under everything, kept while the look stays
// so a repaint never restarts the sky.
import { useSyncExternalStore } from "react";
import type { Backdrop } from "@arroxy/client/glass";
import { graphics, type NoGlass, onGraphics } from "./graphics";
import { panes } from "./panes";
import { drawSky } from "./sky/sky";

interface Layer {
  readonly of: string;
  readonly el: HTMLElement;
  readonly end: () => void;
  shows: boolean;
}
let layer: Layer | undefined;
// Why this window's sky gave up.  A still light costs the card nothing, so it stays.
let noSky: NoGlass | undefined;
const TRY_AGAIN_MS = 10 * 60_000;
const told = new Set<() => void>();
const tellAll = () => {
  for (const f of told) f();
};

/**
 * Keeps the sky away for `why`, until the window is shown anew, as from the
 * tray, though not at every glance: a try holds a slow card up for a moment.
 */
const withoutSky = (why: NoGlass) => {
  noSky = why;
  const since = performance.now();
  const shown = () => {
    if (document.hidden || performance.now() - since < TRY_AGAIN_MS) return;
    document.removeEventListener("visibilitychange", shown);
    noSky = undefined;
    tellAll();
  };
  document.addEventListener("visibilitychange", shown);
  tellAll();
};

const add = (el: HTMLElement) => {
  el.dataset["backdrop"] = "";
  el.setAttribute("aria-hidden", "true");
  document.body.prepend(el);
};

const drawn = (b: Backdrop, of: string): Layer => {
  if (b._tag === "still") {
    const el = document.createElement("div");
    el.style.background = b.light;
    add(el);
    return { of, el, end: () => {}, shows: true };
  }
  const el = document.createElement("canvas");
  add(el);
  let end = () => {};
  const made: Layer = { of, el, end: () => end(), shows: false };
  // Told a turn later, since a sky that can't be drawn says so before `drawSky` returns.
  const tell = (f: () => void) => queueMicrotask(() => layer === made && f());
  end = drawSky(
    el,
    b.mode,
    {
      drawn: (pace, renderer) =>
        tell(() => {
          console.info(
            `Sky: a picture each ${pace.seconds} s at ${pace.scale.toFixed(2)}, ${renderer}`,
          );
          if (made.shows) return;
          made.shows = true;
          tellAll();
        }),
      gaveUp: (why, detail) =>
        tell(() => {
          console.info(`No sky: ${why}, ${detail}`);
          withoutSky({ why, detail });
        }),
    },
    panes,
  );
  return made;
};

/** Why `b` can't lie behind this window; undefined where it can, or while that isn't known. */
const noGlass = (b: Backdrop | undefined): NoGlass | undefined => {
  if (b === undefined) return undefined;
  const can = graphics();
  return typeof can === "object" ? can : b._tag === "sky" ? noSky : undefined;
};

/**
 * Puts `b` behind the window, or nothing, as where it can't be drawn;
 * whether it shows, as a sky does only from its first picture.
 */
export const putBehind = (b: Backdrop | undefined): boolean => {
  const put = b === undefined || graphics() !== "yes" || noGlass(b) !== undefined ? undefined : b;
  const of = put === undefined ? undefined : JSON.stringify(put);
  if (layer?.of !== of) {
    layer?.end();
    layer?.el.remove();
    layer = undefined;
    if (put !== undefined && of !== undefined) layer = drawn(put, of);
  }
  return layer?.shows === true;
};

/** Hears each change of what `putBehind` would answer; returns the way out. */
export const onBehind = (f: () => void): (() => void) => {
  told.add(f);
  const off = onGraphics(f);
  return () => {
    told.delete(f);
    off();
  };
};

/** Why a window with `b` behind its glass is flat; undefined where it can be drawn, or while that isn't known. */
export const useNoGlass = (b: Backdrop | undefined): NoGlass | undefined =>
  useSyncExternalStore(onBehind, () => noGlass(b));
