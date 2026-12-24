// Paints a sky's pictures and shows one fading into the next.  A picture is
// painted a strip at a time, so none holds the window's own drawing up, and
// its blurred copies are made once, when it is finished: showing two of them
// costs next to nothing, however many panes of glass lie over the sky.
import { THROUGH_PANE } from "@arroxy/client/glass";
import type { Pane } from "../panes";
import type { Card, Picture, Program } from "./card";
import { FAR_CURTAINS, NORTHERN_LIGHTS, SUNNY_SEA } from "./shaders";

export type Size = readonly [w: number, h: number];

/** What paints each sky, its soft part first, at half the scale; and the scale past which no more is seen. */
const SKIES = {
  dark: { soft: FAR_CURTAINS, shader: NORTHERN_LIGHTS, scale: 0.7 },
  light: { soft: undefined, shader: SUNNY_SEA, scale: 0.5 },
} as const;
/** The scale each sky is made for, along each side of the window. */
export const fullScale = (mode: keyof typeof SKIES) => SKIES[mode].scale;

// One picture fading into the next, inside a pane's rounded box and with
// stronger colours there, or over the whole canvas.  The distance to the box
// is Inigo Quilez's (MIT: the notice is in shaders.ts).
const FADE = `
precision highp float;
uniform sampler2D uFrom, uTo;
uniform vec2 uRes, uMiddle, uHalf;
uniform float uPart, uRadius, uStrong;
void main() {
  vec2 at = gl_FragCoord.xy / uRes;
  vec3 c = mix(texture2D(uFrom, at).rgb, texture2D(uTo, at).rgb, uPart);
  c = mix(vec3(dot(c, vec3(0.213, 0.715, 0.072))), c, uStrong);
  vec2 past = abs(gl_FragCoord.xy - uMiddle) - uHalf + uRadius;
  float outside = length(max(past, 0.0)) + min(max(past.x, past.y), 0.0) - uRadius;
  gl_FragColor = vec4(clamp(c, 0.0, 1.0), clamp(0.5 - outside, 0.0, 1.0));
}
`;
// Another picture blurred along one side, `uWide` steps of `uStep` wide.
const BLUR = `
precision highp float;
uniform sampler2D uOf;
uniform vec2 uRes, uStep;
uniform float uWide;
void main() {
  vec4 sum = vec4(0.0);
  float all = 0.0;
  for (int i = -10; i <= 10; i++) {
    float share = exp(-0.5 * float(i * i) / (uWide * uWide));
    sum += texture2D(uOf, gl_FragCoord.xy / uRes + float(i) * uStep) * share;
    all += share;
  }
  gl_FragColor = sum / all;
}
`;
/** A blurred copy's pixel, in CSS pixels: blurred this much, no more is seen. */
const COARSE = 4;
/** How wide each blur is, in CSS pixels, as CSS's `blur` counts it. */
const WIDE = { little: 5, much: 14 } as const;

/** The random greys the northern lights read, the same on every start. */
const GREYS = 256;
const greys = () => {
  const tile = new Uint8Array(GREYS * GREYS);
  let r = 20261223;
  for (let i = 0; i < tile.length; i++) {
    r = (r * 16807) % 2147483647;
    tile[i] = (r / 2147483647) * 256;
  }
  return tile;
};

const rowsOf = (p: Picture, from: number, to: number) =>
  [0, Math.floor(p.h * from), p.w, Math.floor(p.h * to) - Math.floor(p.h * from)] as const;

/**
 * A painter of `mode`'s sky; undefined where the context is lost.  Its
 * shaders compile while the window goes on: nothing but `settled` may be
 * called until that says so, nor after `refused` says why they can't.
 */
export const makePainter = (card: Card, mode: keyof typeof SKIES) => {
  const { shader, soft } = SKIES[mode];
  const made = [shader, FADE, BLUR, ...(soft === undefined ? [] : [soft])].map(card.program);
  if (made.some((p) => p === undefined)) return undefined;
  const programs = made as ReadonlyArray<Program>;
  const [sky, fade, blur, far] = programs as [Program, Program, Program, Program?];

  const tile = card.greys(GREYS, greys());
  /** A picture and what it is painted from: its soft part, at half its size. */
  const canvasFor = () => ({ sharp: card.picture(), under: card.picture() });
  const under = card.picture();
  const [small, half] = [card.picture(), card.picture()];
  const blank = () => ({
    sharp: card.picture(),
    little: card.picture(),
    much: card.picture(),
  });
  let [from, to, next] = [blank(), blank(), blank()];

  /** Paints `on` at `time`, from one share of its height to another. */
  const strip = (on: Picture, soften: Picture, time: number, a: number, b: number) => {
    if (far !== undefined) {
      const [, low, w, rows] = rowsOf(soften, a, b);
      // Two rows past the strip, since the sky above it blends them in.
      card.paint({
        on: soften,
        by: far,
        reads: { uNoise: tile },
        values: { uTime: time },
        within: [0, low, w, rows + 2],
      });
    }
    card.paint({
      on,
      by: sky,
      reads: far === undefined ? {} : { uFar: soften },
      values: { uTime: time },
      within: rowsOf(on, a, b),
    });
  };
  const sizeBoth = (on: Picture, soften: Picture, [w, h]: Size) => {
    card.size(on, w, h);
    if (far !== undefined) card.size(soften, Math.ceil(w / 2), Math.ceil(h / 2));
  };
  const blurred = (on: Picture, of: Picture, step: Size, wide: number) =>
    card.paint({ on, by: blur, reads: { uOf: of }, values: { uStep: step, uWide: wide } });

  return {
    settled: () => programs.every((p) => p.settled()),
    /** What the driver said against a shader; undefined where it took them all. */
    refused: () => programs.map(card.refused).find((said) => said !== undefined),

    /** Paints strip `n` of `all` of the next picture, the sky as it is at `time`; the first gives it its size. */
    paint: (n: number, all: number, size: Size, time: number) => {
      if (n === 0) sizeBoth(next.sharp, under, size);
      strip(next.sharp, under, time, n / all, (n + 1) / all);
    },

    /** The next picture is whole: it is the one faded into from now on.  `css`: the window's size, in CSS pixels. */
    turn: (css: Size) => {
      const [w, h] = css.map((n) => Math.max(1, Math.ceil(n / COARSE))) as [number, number];
      for (const p of [small, half, next.little, next.much]) card.size(p, w, h);
      // Made small one side at a time, each new pixel from all it covers.
      blurred(half, next.sharp, [1 / (6 * w), 0], 3);
      blurred(small, half, [0, 1 / (6 * h)], 3);
      for (const kind of ["little", "much"] as const) {
        blurred(half, small, [1 / w, 0], WIDE[kind] / COARSE);
        blurred(next[kind], half, [0, 1 / h], WIDE[kind] / COARSE);
      }
      [from, to, next] = [to, next, from];
    },

    /** Shows the sky on the canvas, `part` of the way from the picture before the last to the last, blurred behind each pane. */
    show: (canvas: Picture, part: number, panes: ReadonlyArray<Pane>, css: Size) => {
      const { w, h } = canvas;
      card.paint({
        on: canvas,
        by: fade,
        reads: { uFrom: from.sharp, uTo: to.sharp },
        // A pixel past the canvas on each side, so its edge isn't softened as a pane's is.
        values: {
          uPart: part,
          uMiddle: [w / 2, h / 2],
          uHalf: [w / 2 + 1, h / 2 + 1],
          uRadius: 0,
          uStrong: 1,
        },
      });
      const [kx, ky] = [w / css[0], h / css[1]];
      for (const pane of panes) {
        // The canvas counts from its bottom, the page from its top.
        const [x, y, pw, ph] = [pane.x * kx, h - (pane.y + pane.h) * ky, pane.w * kx, pane.h * ky];
        card.paint({
          on: canvas,
          by: fade,
          reads: { uFrom: from[pane.blur], uTo: to[pane.blur] },
          values: {
            uPart: part,
            uMiddle: [x + pw / 2, y + ph / 2],
            uHalf: [pw / 2, ph / 2],
            uRadius: Math.min(pane.radius * kx, pw / 2, ph / 2),
            uStrong: THROUGH_PANE,
          },
          within: [Math.floor(x) - 1, Math.floor(y) - 1, Math.ceil(pw) + 3, Math.ceil(ph) + 3],
          over: true,
        });
      }
    },

    /** Whether both pictures that show were painted at `size`. */
    fits: ([w, h]: Size) => [from, to].every(({ sharp }) => sharp.w === w && sharp.h === h),

    /**
     * What a pixel of a picture costs, in ms: the best of up to `times`
     * small ones painted beside the others, each waited for, less the wait
     * itself.  It stops after `limit` ms however few were taken, since a
     * slow card shows itself at once.
     */
    cost: (size: Size, time: number, times: number, limit: number): number => {
      const { sharp, under } = canvasFor();
      sizeBoth(sharp, under, size);
      const best = (share: number) => {
        const until = performance.now() + limit;
        let least = Infinity;
        for (let i = 0; i < times && performance.now() < until; i++) {
          const began = performance.now();
          strip(sharp, under, time, 0, share);
          card.finish(sharp);
          least = Math.min(least, performance.now() - began);
        }
        return least;
      };
      // The first, of a few rows, also has the driver finish its work.
      const wait = best(4 / size[1]);
      const ms = Math.max(0, best(1) - wait);
      card.drop(sharp);
      card.drop(under);
      return ms / (size[0] * size[1]);
    },
  };
};
