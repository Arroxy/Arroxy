// The colours of Glass: what a theme's grounds, edges and light are once the
// window is made of glass (DESIGN.md, Glass).  Panes let through what lies
// behind the window: the Aurora theme's moving sky, blurred, or for a flat
// theme a still picture of four soft lights in three hues around its accent,
// or in a warm page's own tone.

import { type Colour, cssOf, over, luminance, type Rgb, rgb, shown } from "./colour.ts";

type Mode = "light" | "dark";
/** What lies behind the window's glass: Aurora's sky, or a still light, a CSS background. */
export type Backdrop =
  | { readonly _tag: "sky"; readonly mode: Mode }
  | { readonly _tag: "still"; readonly light: string };

/** The hues of a flat theme's light, start to end. */
type Lights = readonly [start: number, middle: number, end: number];

/** Three hues around an accent's, none in the reds and ambers that mean failed and Needs you. */
const lightsAround = (hue: number): Lights => {
  const taken = (h: number) => {
    const at = (h + 360) % 360;
    return at > 8 && at < 118;
  };
  const tries = [
    [-32, 0, 34],
    [-60, -28, 0],
    [0, 26, 52],
  ] as const;
  const [a, b, c] = tries.find((t) => !t.some((d) => taken(hue + d))) ?? [0, 0, 0];
  return [hue + a, hue + b, hue + c];
};

/** Whether a page is warm, as Sand's: its light keeps the page's own tone, too pale to be Needs you's amber. */
const warm = ([, chroma, hue]: Colour) => chroma > 0.01 && hue > 40 && hue < 110;

/** The colours of the still light, start to end. */
const inks = (mode: Mode, page: Colour, [start, middle, end]: Lights): ReadonlyArray<Colour> => {
  const ink = (h: number) => shown(mode === "light" ? [0.8, 0.11, h] : [0.44, 0.13, h]);
  if (!warm(page)) return [ink(start), ink(middle), ink(end)];
  const own = shown(mode === "light" ? [0.88, 0.055, page[2]] : [0.4, 0.05, page[2]]);
  return [own, own, own];
};
/** A panel's own tint, light at its start and deep at its end. */
const tint = (mode: Mode, hue: number, at: "start" | "end"): Colour => {
  const [l, c] = {
    light: { start: [0.82, 0.12], end: [0.7, 0.17] },
    dark: { start: [0.84, 0.11], end: [0.62, 0.2] },
  }[mode][at] as [number, number];
  return shown([l, c, hue]);
};

/** The colours a pane is painted with, each at the strength `STRENGTHS` gives it. */
interface Paints {
  /** Over all of it, away from its words. */
  readonly veil: Colour;
  /** The wash of colour at its start and its end, and the haze that lies under the first. */
  readonly start: Colour;
  readonly end: Colour;
  readonly haze: Colour;
  readonly shine: Colour;
  readonly shade: Colour;
  /** The lit edge, start to end. */
  readonly edges: readonly [Colour, Colour, Colour];
  /** The main button's gradient, start to end. */
  readonly fills: readonly [Colour, Colour, Colour, Colour];
  /** The field links are typed in. */
  readonly field: Colour;
}
/** How strong each paint is at the most glass: in dark a deeper veil and a softer start than old Arroxy's, so coloured words needn't turn near white on the bright corner. */
const STRENGTHS = {
  light: {
    veil: 0.18,
    start: 0.26,
    end: 0.18,
    haze: 0.18,
    shine: 0.9,
    bloom: 0.24,
    glow: 0.34,
    drop: 0.28,
    edges: [0.68, 0.26, 0.54],
    field: 0.7,
  },
  dark: {
    veil: 0.32,
    start: 0.13,
    end: 0.15,
    haze: 0.13,
    shine: 0.2,
    bloom: 0.26,
    glow: 0.36,
    drop: 0.96,
    edges: [0.76, 0.34, 0.62],
    field: 0.7,
  },
} as const;

const WHITE: Colour = [1, 0, 0];
/** Aurora's paints, in old Arroxy's own colours. */
const AURORA: Record<Mode, Paints> = {
  light: {
    veil: WHITE,
    start: [0.767, 0.144, 232.4],
    end: [0.605, 0.247, 304.2],
    haze: [0.618, 0.208, 257.7],
    shine: WHITE,
    shade: [0.325, 0.107, 266.5],
    edges: [
      [0.758, 0.148, 233.4],
      [0.574, 0.234, 262.1],
      [0.588, 0.233, 298.8],
    ],
    fills: [
      [0.727, 0.161, 238.1],
      [0.568, 0.154, 248.3],
      [0.429, 0.243, 263.9],
      [0.574, 0.28, 309.2],
    ],
    field: WHITE,
  },
  dark: {
    veil: [0.092, 0.028, 260.4],
    start: [0.838, 0.116, 220.8],
    end: [0.64, 0.253, 310],
    haze: [0.605, 0.216, 258.3],
    shine: [0.891, 0.06, 239.4],
    shade: [0.092, 0.028, 260.4],
    edges: [
      [0.903, 0.077, 215.1],
      [0.709, 0.154, 255.9],
      [0.725, 0.172, 304],
    ],
    fills: [
      [0.701, 0.154, 239.1],
      [0.562, 0.165, 251.2],
      [0.384, 0.204, 263.5],
      [0.529, 0.256, 307.5],
    ],
    field: [0.109, 0.028, 263.5],
  },
};
/** A flat theme's paints, from its page and its light. */
const paintsOf = (mode: Mode, page: Colour, [start, middle, end]: Lights): Paints => {
  const light = mode === "light";
  const [l, c, hue] = page;
  const field: Colour = light ? WHITE : [l * 0.6, c, hue];
  const fills = [
    [0.62, 0.15, start],
    [0.52, 0.15, start],
    [0.44, 0.17, middle],
    [0.5, 0.2, end],
  ] as const;
  // All of its light in the page's own tone: a cold edge on a warm page looks like two themes.
  if (warm(page)) {
    const tone = (light: Colour[0], strength: number): Colour => [light, strength, hue];
    return {
      veil: light ? WHITE : [l * 0.5, c, hue],
      start: tone(light ? 0.9 : 0.72, 0.06),
      end: tone(light ? 0.84 : 0.6, 0.07),
      haze: tone(light ? 0.8 : 0.58, 0.07),
      shine: light ? WHITE : tone(0.92, 0.04),
      shade: light ? tone(0.35, 0.05) : [l * 0.5, c, hue],
      edges: light
        ? [tone(0.76, 0.09), tone(0.7, 0.07), tone(0.68, 0.1)]
        : [tone(0.88, 0.07), tone(0.72, 0.07), tone(0.78, 0.09)],
      fills,
      field,
    };
  }
  return {
    veil: light ? WHITE : [l * 0.5, c, hue],
    start: tint(mode, start, "start"),
    end: tint(mode, end, "end"),
    haze: [light ? 0.66 : 0.6, 0.17, middle],
    shine: light ? WHITE : [0.92, 0.04, middle],
    shade: light ? [0.35, 0.08, middle] : [l * 0.5, c, hue],
    edges: light
      ? [
          [0.72, 0.14, start],
          [0.6, 0.17, middle],
          [0.62, 0.19, end],
        ]
      : [
          [0.88, 0.1, start],
          [0.72, 0.15, middle],
          [0.78, 0.14, end],
        ],
    fills,
    field,
  };
};

/** The colours of Aurora's sky hardest to read on, measured from its pictures; a pane shows them stronger. */
const HARDEST_SKY: Record<Mode, ReadonlyArray<Rgb>> = {
  light: [
    [0.16, 0.46, 0.64],
    [0.35, 0.62, 0.8],
  ],
  dark: [
    [0.12, 0.5, 0.54],
    [0.26, 0.42, 0.74],
    [0.55, 0.28, 0.7],
  ],
};

/** How many times stronger the sky's colours are seen through a pane, as CSS's `saturate` counts it. */
export const THROUGH_PANE = 1.65;
/** And a still light's, which is one light, behind the panes and between them: enough to colour a pane, not too loud beside it. */
const STILL = 1.3;
const stronger = (c: Rgb, strong: number): Rgb => {
  const grey = 0.213 * c[0] + 0.715 * c[1] + 0.072 * c[2];
  return c.map((v) => Math.min(1, Math.max(0, grey + (v - grey) * strong))) as unknown as Rgb;
};

/**
 * A flat theme's light, still and soft, over the page's own colour, as a CSS
 * background.  It is too soft for a blur to change, so its panes only let it
 * through: painted by each of them, it made scrolling cost a third more.
 */
const stillLight = (mode: Mode, page: Colour, lights: Lights, much: number): string => {
  const [start, middle, end] = inks(mode, page, lights) as [Colour, Colour, Colour];
  const shows = 0.25 + 0.75 * much;
  const css = (c: Colour, a: number) =>
    `rgb(${stronger(rgb(c), STILL)
      .map((v) => Number((v * 255).toFixed(1)))
      .join(" ")} / ${Number(a.toFixed(4))})`;
  const spot = (w: number, h: number, x: number, y: number, c: Colour, a: number) =>
    `radial-gradient(${w}% ${h}% at ${x}% ${y}% in oklab, ${css(c, a * shows)}, ${css(c, 0)})`;
  return [
    spot(55, 62, 4, 8, start, 0.95),
    spot(48, 55, 100, 4, end, 0.9),
    spot(60, 50, 62, 104, middle, 0.95),
    spot(38, 46, 0, 92, end, 0.75),
    cssOf(shown(page)),
  ].join(", ");
};

/** `most` of the rest of a ground at the most glass, as the ground's own share. */
const keeps = (most: number, much: number) => 1 - most * much;

/**
 * The glass of a theme's side with `page` and an accent of `accentHue`, `much`
 * of it, over 0 to 1; over Aurora's sky, or a still light.
 */
export const makeGlass = (
  mode: Mode,
  page: Colour,
  accentHue: number,
  sky: boolean,
  much: number,
) => {
  const lights = lightsAround(accentHue);
  const paints = sky ? AURORA[mode] : paintsOf(mode, page, lights);
  const strength = STRENGTHS[mode];
  const stage = keeps(0.42, much);
  const shares = {
    nav: keeps(mode === "light" ? 0.38 : 0.52, much),
    stage,
    // A panel paints no veil of its own, so its ground counts it in.
    panel: 1 - (1 - stage) * (1 - strength.veil * much),
  };
  return {
    /** The hue of its light, for the edges and fields drawn over it. */
    hue: sky ? 260 : warm(page) ? page[2] : lights[1],
    /** What each ground keeps of its own colour: the sidebar, a panel, a stage or a bar over the light, and a card, which is `card`, on any. */
    tokens: (card: Colour) =>
      ({
        "glass-nav": [page, shares.nav],
        "glass-panel": [page, shares.panel],
        "glass-stage": [page, shares.stage],
        "glass-card": [card, keeps(0.2, much)],
      }) as const satisfies Record<string, readonly [Colour, number]>,
    /** The spot hardest to read on that a word may stand on, in the sidebar and in any other pane: what index.css paints (Glass), at its strongest. */
    hardest: () => {
      const own = rgb(page);
      const spots = (sky ? HARDEST_SKY[mode] : inks(mode, page, lights).map(rgb)).map((c) =>
        stronger(c, sky ? THROUGH_PANE : STILL),
      );
      const on = (name: "veil" | "start" | "end" | "haze", under: Rgb) =>
        over(rgb(shown(paints[name])), strength[name] * much, under);
      // The lit edge's colours run on under the pane's own ground.
      const ground = (edge: 0 | 1 | 2, s: Rgb) =>
        over(own, stage, over(rgb(shown(paints.edges[edge])), strength.edges[edge] * much, s));
      // The bloom rises from its lower edge, and is half as strong where the first words may stand.
      const lit = (under: Rgb) =>
        over(rgb(shown(paints.haze)), (strength.bloom / 2) * much, on("veil", under));
      const worst = (all: ReadonlyArray<Rgb>) =>
        all.reduce((a, b) => ((mode === "light") === luminance(b) < luminance(a) ? b : a));
      return {
        nav: worst(spots.map((s) => over(own, shares.nav, s))),
        pane: worst(
          spots.flatMap((s) => [
            lit(ground(1, s)),
            on("veil", on("start", on("haze", ground(0, s)))),
            lit(on("end", ground(2, s))),
          ]),
        ),
      };
    },
    /** What index.css reads besides the tokens (Glass), each as strong as `much` makes it, and what lies behind the window. */
    drawn: () => {
      const css = (c: Colour, a?: number) => cssOf(shown(c), a);
      const at = (c: Colour, most: number) => css(c, most * much);
      const backdrop: Backdrop = sky
        ? { _tag: "sky", mode }
        : { _tag: "still", light: stillLight(mode, page, lights, much) };
      const variables: Readonly<Record<string, string>> = {
        "glass-veil": at(paints.veil, strength.veil),
        "glass-wash-start": at(paints.start, strength.start),
        "glass-wash-end": at(paints.end, strength.end),
        "glass-haze": at(paints.haze, strength.haze),
        "glass-bloom": at(paints.haze, strength.bloom),
        "glass-glow": at(paints.haze, strength.glow),
        "glass-shine": at(paints.shine, strength.shine),
        "glass-drop": css(paints.shade, strength.drop),
        "glass-edge-1": at(paints.edges[0], strength.edges[0]),
        "glass-edge-2": at(paints.edges[1], strength.edges[1]),
        "glass-edge-3": at(paints.edges[2], strength.edges[2]),
        "glass-fill-1": css(paints.fills[0]),
        "glass-fill-2": css(paints.fills[1]),
        "glass-fill-3": css(paints.fills[2]),
        "glass-fill-4": css(paints.fills[3]),
        "glass-field": at(paints.field, strength.field),
      };
      return { backdrop, variables };
    },
  };
};
