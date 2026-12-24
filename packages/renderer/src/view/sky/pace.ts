// How often and how finely the sky is painted, so that it takes a small
// share of the graphics card whatever card it is.  The sky moves slowly, so
// it is painted whole only a few times a second, a strip at each beat, and
// the window sees one picture fade into the next (sky.ts).  A slower card
// paints fewer pictures first, which hardly shows, and coarser ones second;
// past the coarsest there is no sky.

/** How many times a second the sky on the screen changes: no step between two shows. */
export const BEATS = 20;

export interface Pace {
  /** From one picture to the next. */
  readonly seconds: number;
  /** Of the window's full resolution, along each side. */
  readonly scale: number;
}

export interface Limits {
  /** The share of the card's time that painting may take; showing the pictures comes on top, and costs little. */
  readonly share: number;
  /** The longest one beat may take, in ms: the window's own drawing waits behind it. */
  readonly beat: number;
}

export const LIMITS: Limits = { share: 0.08, beat: 8 };
// A fade over the first can't be told from the sky itself; over the last,
// one channel in a thousand is off by 9 of 255.
const SECONDS = [0.25, 0.5, 1] as const;
/** From one picture to the next on a card that has time for it. */
export const FINEST = SECONDS[0];
/** Coarser than this it is no longer worth painting. */
export const COARSEST = 0.3;
/** The costliest strip of a picture, of its strips' mean: clouds and waves cost more than clear sky. */
const UNEVEN = 1.5;

/**
 * The finest pace within `limits` for a sky that costs `msPerPixel`, on a
 * window of `pixels` at scale 1, up to `full`, the scale it is made for;
 * undefined when even the slowest and coarsest costs too much.
 */
export const paceFor = (
  msPerPixel: number,
  pixels: number,
  full: number,
  limits: Limits = LIMITS,
): Pace | undefined => {
  const allowed = (seconds: number) =>
    Math.min(limits.share * 1000 * seconds, (limits.beat * BEATS * seconds) / UNEVEN);
  const whole = msPerPixel * pixels;
  const seconds = SECONDS.find((s) => whole * full ** 2 <= allowed(s));
  if (seconds !== undefined) return { seconds, scale: full };
  const slowest = SECONDS[SECONDS.length - 1]!;
  const scale = Math.sqrt(allowed(slowest) / whole);
  return scale < COARSEST ? undefined : { seconds: slowest, scale };
};
