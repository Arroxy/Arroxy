// The colours of Arroxy's themes (DESIGN.md, Themes).  A theme is two
// colours for light and two for dark, a page and an accent; every other
// colour follows from them by one rule, here, so a new theme is four colours
// and can't draw a word too faint to read:
//
// - Greys are fixed steps of lightness from the page, in its hue.
// - Red, amber and green mean the same in every theme, so they keep their hue.
// - A layer whose hue the accent takes (`LAYERS`) gets another: the blue the
//   accent left, or where that is taken too, the next of `FREED_HUES`.
// - A coloured word moves in lightness until it reads on each ground the
//   screens draw it on.
// - The user's contrast moves words, borders and what "reads" asks for,
//   never a hue; even at its softest every word stays readable.
// - An accent of the user's own takes the place of the theme's in both modes.
//
// Colours are OKLCH, whose lightness steps look even.  The window paints
// them all; the shell takes the page's two for what the system draws.

import type { Contrast, ThemeId } from "@arroxy/contract/values";

/** A colour as OKLCH: lightness 0 to 1, chroma, and hue in degrees. */
type Colour = readonly [lightness: number, chroma: number, hue: number];
export type Mode = "light" | "dark";
interface Side {
  readonly page: Colour;
  readonly accent: Colour;
}

/** What the user changes of a theme: the contrast, and the accent's hue in degrees (`AccentHue`, values.ts). */
export interface Tuning {
  readonly contrast?: Contrast | undefined;
  readonly accent?: number | undefined;
}

/** Every theme, in the order a picker lists them; the first is Arroxy's own. */
const themes: { readonly [K in ThemeId]: Readonly<Record<Mode, Side>> } = {
  arroxy: {
    light: { page: [1, 0, 0], accent: [0.52, 0.17, 262] },
    dark: { page: [0.145, 0, 0], accent: [0.68, 0.15, 262] },
  },
  graphite: {
    light: { page: [0.955, 0.004, 262], accent: [0.5, 0.15, 262] },
    dark: { page: [0.245, 0.008, 262], accent: [0.74, 0.13, 259] },
  },
  ocean: {
    light: { page: [0.982, 0.012, 215], accent: [0.5, 0.1, 215] },
    dark: { page: [0.2, 0.032, 235], accent: [0.76, 0.12, 210] },
  },
  forest: {
    light: { page: [0.98, 0.014, 130], accent: [0.42, 0.11, 128] },
    dark: { page: [0.195, 0.022, 150], accent: [0.82, 0.11, 133] },
  },
  lavender: {
    light: { page: [0.98, 0.013, 300], accent: [0.5, 0.2, 293] },
    dark: { page: [0.195, 0.032, 292], accent: [0.76, 0.14, 296] },
  },
  rose: {
    light: { page: [0.982, 0.011, 355], accent: [0.52, 0.18, 338] },
    dark: { page: [0.19, 0.024, 350], accent: [0.79, 0.13, 336] },
  },
  sand: {
    light: { page: [0.968, 0.015, 85], accent: [0.48, 0.13, 254] },
    dark: { page: [0.205, 0.014, 70], accent: [0.76, 0.1, 250] },
  },
};
export const themeIds = Object.keys(themes) as ReadonlyArray<ThemeId>;

// ---- What a colour looks like: Björn Ottosson's OKLab, and WCAG's contrast.

type Rgb = readonly [red: number, green: number, blue: number];

const linear = ([l, c, h]: Colour): Rgb => {
  const a = c * Math.cos((h * Math.PI) / 180);
  const b = c * Math.sin((h * Math.PI) / 180);
  const L = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const M = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const S = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S,
    -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S,
    -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S,
  ];
};

/** `c` with the most chroma, up to its own, that sRGB holds at its lightness and hue. */
const shown = ([l, c, h]: Colour): Colour => {
  const fits = (chroma: number) => linear([l, chroma, h]).every((v) => v >= -0.0005 && v <= 1.0005);
  if (fits(c)) return [l, c, h];
  let [low, high] = [0, c];
  for (let i = 0; i < 24; i++) {
    const middle = (low + high) / 2;
    if (fits(middle)) low = middle;
    else high = middle;
  }
  return [l, low, h];
};

/** `c` as an sRGB screen draws it: each channel held to what it can show. */
const rgb = (c: Colour): Rgb =>
  linear(c).map((v) => {
    const u = Math.min(1, Math.max(0, v));
    return u <= 0.0031308 ? 12.92 * u : 1.055 * u ** (1 / 2.4) - 0.055;
  }) as unknown as Rgb;

const luminance = (c: Rgb) => {
  const [r, g, b] = c.map((v) =>
    v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4,
  ) as unknown as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

const ratio = (a: Rgb, b: Rgb) => {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};

/** `top` at `alpha` over `under`, as the browser paints it. */
const over = (top: Rgb, alpha: number, under: Rgb): Rgb =>
  top.map((v, i) => v * alpha + under[i]! * (1 - alpha)) as unknown as Rgb;

/** `c` as OKLab, after an sRGB screen holds each channel to what it can show. */
const lab = (c: Colour) => {
  const [r, g, b] = linear(c).map((v) => Math.min(1, Math.max(0, v))) as unknown as Rgb;
  const L = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const M = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const S = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * L + 0.793617785 * M - 0.0040720468 * S,
    1.9779984951 * L - 2.428592205 * M + 0.4505937099 * S,
    0.0259040371 * L + 0.7827717662 * M - 0.808675766 * S,
  ] as const;
};

/** How far apart two colours look. */
const apart = (a: Colour, b: Colour) => {
  const [p, q] = [lab(a), lab(b)];
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
};

// ---- The rule.

const MEANINGS = {
  light: {
    destructive: [0.52, 0.215, 27.325],
    warning: [0.55, 0.14, 60],
    success: [0.55, 0.14, 155],
    "layer-defaults": [0.5, 0.09, 210],
    "layer-profile": [0.5, 0.22, 293],
    "layer-builtin": [0.5, 0.22, 325],
  },
  dark: {
    destructive: [0.704, 0.191, 22.216],
    warning: [0.78, 0.14, 75],
    success: [0.72, 0.15, 155],
    "layer-defaults": [0.78, 0.13, 200],
    "layer-profile": [0.74, 0.15, 293],
    "layer-builtin": [0.76, 0.19, 325],
  },
} as const satisfies Record<Mode, Record<string, Colour>>;
type Meaning = keyof (typeof MEANINGS)["light"];
const LAYERS = ["layer-defaults", "layer-profile", "layer-builtin"] as const;
/** The layers that give their hue up to the accent, each with the hue it takes instead. */
type Freed = { readonly [K in Meaning]?: number };
/** The hues a layer may take instead of its own, the first that is told apart from the rest: the blue Arroxy's own accent leaves comes first. */
const FREED_HUES = [262, 240, 225, 285, 305, 190, 345];

/** How near two meanings may look: a little nearer than the closest two of Arroxy's own theme. */
const NEAREST = 0.08;

/** What a contrast step sets: lightnesses, a border's strength, and the least contrast asked of what must read. */
interface Step {
  /** Text's and quiet text's lightness. */
  readonly word: Record<Mode, number>;
  readonly quiet: Record<Mode, number>;
  /** A border: how far from a light page, and how much of white over a dark one; a dark field's fill likewise. */
  readonly border: Record<Mode, number>;
  readonly input: number;
  /** The least contrast of quiet words, of coloured words, and of a field's border. */
  readonly quietReads: number;
  readonly colourReads: number;
  readonly field: number;
}
// WCAG AA (4.5 for text, 3 for a control's border) at every step, each a
// little over, for rounding; the strongest takes quiet words to AAA's 7.
// Coloured words go less far: pushed on to 7, their hues close up on each other.
const STEPS: { readonly [K in Contrast]: Step } = {
  softest: {
    word: { light: 0.29, dark: 0.87 },
    quiet: { light: 0.54, dark: 0.66 },
    border: { light: 0.055, dark: 0.07 },
    input: 0.11,
    quietReads: 4.52,
    colourReads: 4.52,
    field: 3.02,
  },
  softer: {
    word: { light: 0.22, dark: 0.93 },
    quiet: { light: 0.52, dark: 0.68 },
    border: { light: 0.066, dark: 0.085 },
    input: 0.13,
    quietReads: 4.52,
    colourReads: 4.52,
    field: 3.02,
  },
  standard: {
    word: { light: 0.145, dark: 0.985 },
    quiet: { light: 0.5, dark: 0.708 },
    border: { light: 0.078, dark: 0.1 },
    input: 0.15,
    quietReads: 4.52,
    colourReads: 4.52,
    field: 3.02,
  },
  stronger: {
    word: { light: 0.1, dark: 0.995 },
    quiet: { light: 0.43, dark: 0.77 },
    border: { light: 0.16, dark: 0.18 },
    input: 0.25,
    quietReads: 5.52,
    colourReads: 4.77,
    field: 4.02,
  },
  strongest: {
    word: { light: 0, dark: 1 },
    quiet: { light: 0.36, dark: 0.84 },
    border: { light: 0.3, dark: 0.3 },
    input: 0.38,
    quietReads: 7.02,
    colourReads: 5.02,
    field: 5.02,
  },
};
/** The accents offered by name, each by its hue, a little apart from every meaning's. */
export const accents = {
  teal: 208,
  sky: 232,
  blue: 262,
  violet: 293,
  pink: 328,
  rose: 345,
} as const;
/** The first and last hue an accent of the user's own takes (`AccentHue`, values.ts). */
export const ownHues = [195, 345] as const;
/** The hue of the theme's accent, or the nearest one of the user's own could have. */
export const themeHue = (id: ThemeId, mode: Mode) =>
  Math.min(ownHues[1], Math.max(ownHues[0], themes[id][mode].accent[2]));
/** The contrast steps, softest first. */
export const contrasts = Object.keys(STEPS) as ReadonlyArray<Contrast>;

/** The grounds a word is drawn on: a colour by name, or a tint of one over it. */
type Ground = string | readonly [under: string, tint: string, alpha: number];
const GROUNDS = ((): Readonly<Record<string, ReadonlyArray<Ground>>> => {
  const selected = ["background", "primary", 0.1] as const;
  // Its own words on a colour's tint, as a layer's chip and a done paste draw them.
  const own = (name: string) => ["background", name, 0.1] as const;
  const everywhere = ["background", "card", "popover", "muted", "sidebar", selected];
  return {
    // First, as the selected ground of the words below is its tint.
    primary: everywhere,
    "muted-foreground": everywhere,
    destructive: [
      "background",
      "popover",
      "sidebar",
      selected,
      // A failed update's row in the sidebar, hovered.
      "sidebar-accent",
      // Its button and its menu item, hovered, on the page and in a dialog or a menu.
      ...["background", "popover"].map((under) => [under, "destructive", 0.15] as const),
    ],
    warning: ["background", "popover", selected],
    success: ["background", "popover", own("success")],
    ...Object.fromEntries(LAYERS.map((l) => [l, ["background", own(l)]])),
    field: ["background"],
  };
})();

type Token = readonly [colour: Colour, alpha?: number];
type Tokens = Readonly<Record<string, Token>>;

/** Every token of a side at a contrast; `freed`: the layers whose hue the accent takes. */
const build = (mode: Mode, { page, accent }: Side, freed: Freed, contrast: Contrast): Tokens => {
  const step = STEPS[contrast];
  const light = mode === "light";
  // Away from the page, towards what reads on it.
  const away = light ? -1 : 1;
  const [lightness, chroma, hue] = page;
  const grey = (step: number, strength: number): Colour =>
    shown([lightness + away * step, chroma * strength, hue]);
  const t: Record<string, Token> = {};
  const set = (names: ReadonlyArray<string>, c: Colour, alpha?: number) => {
    for (const n of names) t[n] = alpha === undefined ? [c] : [c, alpha];
  };

  const raised = light ? page : grey(0.06, 1.15);
  set(["background"], page);
  set(["card", "popover"], raised);
  set(["sidebar"], light ? grey(0.015, 1.3) : raised);
  set(
    ["muted", "secondary", "accent", "sidebar-accent"],
    light ? grey(0.03, 1.5) : grey(0.124, 1.25),
  );
  const veil: Colour = [1, Math.min(chroma, 0.02), hue];
  if (light) set(["border", "input", "sidebar-border"], grey(step.border.light, 2));
  else {
    set(["border", "sidebar-border"], veil, step.border.dark);
    set(["input"], veil, step.input);
  }

  const ink = Math.min(chroma * 1.2, light ? 0.03 : 0.012);
  const word: Colour = [step.word[mode], ink, hue];
  set(["foreground", "card-foreground", "popover-foreground", "sidebar-foreground"], word);
  set(
    ["secondary-foreground", "accent-foreground", "sidebar-accent-foreground"],
    light ? [word[0] === 0 ? 0 : word[0] + 0.06, ink, hue] : word,
  );
  set(
    ["muted-foreground"],
    light ? [step.quiet.light, 0, 0] : [step.quiet.dark, Math.min(chroma, 0.02), hue],
  );
  set(
    ["field"],
    light
      ? [0.65, Math.min(chroma * 2, 0.03), hue]
      : [Math.max(0.5, lightness + 0.355), Math.min(chroma * 1.4, 0.03), hue],
  );

  const [, strength, accentHue] = accent;
  const primary = ([l]: Colour) => {
    set(["primary", "ring", "sidebar-primary", "sidebar-ring"], [l, strength, accentHue]);
    // Away from the page, so the words on it stay readable (DESIGN.md, Primary blue).
    set(["primary-hover"], [l + away * 0.06, strength - (light ? 0 : 0.02), accentHue]);
  };
  primary(accent);
  set(
    ["primary-foreground", "sidebar-primary-foreground"],
    light ? [0.985, 0, 0] : [0.16, 0.02, accentHue],
  );
  set(["warning-foreground"], light ? [0.985, 0, 0] : [0.2, 0.03, 65]);
  set(
    ["update"],
    light
      ? [lightness - 0.077, 0.027 + chroma * 0.5, accentHue]
      : [lightness + 0.171, 0.048, accentHue],
  );
  for (const m of Object.keys(MEANINGS[mode]) as Array<Meaning>) {
    const hue = freed[m];
    const [l, c] = themes.arroxy[mode].accent;
    set([m], hue === undefined ? MEANINGS[mode][m] : [l, c, hue]);
  }

  const seen = (g: Ground): Rgb =>
    typeof g === "string" ? rgb(t[g]![0]) : over(rgb(t[g[1]]![0]), g[2], rgb(t[g[0]]![0]));
  for (const [name, on] of Object.entries(GROUNDS)) {
    const floor =
      name === "field"
        ? step.field
        : name === "muted-foreground"
          ? step.quietReads
          : step.colourReads;
    const faint = () => on.some((g) => ratio(rgb(t[name]![0]), seen(g)) < floor);
    while (faint()) {
      const [l, c, h] = t[name]![0];
      const next: Colour = [l + away * 0.005, c, h];
      if (next[0] <= 0 || next[0] >= 1) break;
      if (name === "primary") primary(next);
      else set([name], next);
    }
  }
  set(["site"], t["layer-profile"]![0]);
  return t;
};

/** How near a layer of `t` comes to looking like another meaning: only a layer's hue may move, so no other pair counts. */
const nearest = (t: Tokens) => {
  const all = ["primary", ...Object.keys(MEANINGS.light), "muted-foreground"];
  return Math.min(
    ...LAYERS.flatMap((a) => all.filter((b) => b !== a).map((b) => apart(t[a]![0], t[b]![0]))),
  );
};

/** The theme's side, or the one an accent of the user's own makes of it. */
const sideOf = (id: ThemeId, mode: Mode, hue: number | undefined): Side => {
  const side = themes[id][mode];
  return hue === undefined
    ? side
    : { page: side.page, accent: mode === "light" ? [0.52, 0.16, hue] : [0.74, 0.14, hue] };
};

/** The least change to the layers' hues that tells each from every other meaning, whatever the contrast. */
const settled = (mode: Mode, side: Side): Freed => {
  const turn = (layer: Meaning) =>
    Math.abs(((MEANINGS[mode][layer][2] - side.accent[2] + 540) % 360) - 180);
  const [first, second] = [...LAYERS].sort((a, b) => turn(a) - turn(b)) as [Meaning, Meaning];
  const one = (layer: Meaning) => FREED_HUES.map((hue): Freed => ({ [layer]: hue }));
  const both = FREED_HUES.flatMap((a) =>
    FREED_HUES.map((b): Freed => ({ [first]: a, [second]: b })),
  );
  let best: readonly [Freed, number] = [{}, 0];
  for (const freed of [{}, ...one(first), ...one(second), ...both]) {
    let gap = Infinity;
    // The usual contrast first: most of what fails, fails there.
    for (const c of ["standard", ...contrasts] as const) {
      gap = Math.min(gap, nearest(build(mode, side, freed, c)));
      if (gap <= best[1]) break;
    }
    if (gap >= NEAREST) return freed;
    if (gap > best[1]) best = [freed, gap];
  }
  return best[0];
};

/** `make`'s answer for `key`, made once while `kept` holds it. */
const once = <V>(kept: Map<string, V>, key: string, make: () => V): V => {
  const known = kept.get(key);
  if (known !== undefined) return known;
  const made = make();
  // A drag of the accent asks for a hundred hues once each.
  if (kept.size > 500) kept.clear();
  kept.set(key, made);
  return made;
};
const keptFreed = new Map<string, Freed>();
const keptTokens = new Map<string, Tokens>();
/**
 * A theme's tokens.  Which layers give up their hue is settled for every
 * contrast at once, so moving the contrast never changes which colour marks
 * a layer.
 */
const tokens = (id: ThemeId, mode: Mode, { contrast = "standard", accent }: Tuning): Tokens => {
  const look = `${id} ${mode} ${accent ?? ""}`;
  return once(keptTokens, `${look} ${contrast}`, () => {
    const side = sideOf(id, mode, accent);
    const freed = once(keptFreed, look, () => settled(mode, side));
    return build(mode, side, freed, contrast);
  });
};

const css = ([[l, c, h], alpha]: Token) => {
  const n = [l, c, h].map((v) => String(Number(v.toFixed(4)))).join(" ");
  return `oklch(${n}${alpha === undefined ? "" : ` / ${alpha * 100}%`})`;
};

/** Every colour of a theme in `mode`, as DESIGN.md names it and CSS writes it. */
export const themeColours = (
  id: ThemeId,
  mode: Mode,
  tuning: Tuning = {},
): Readonly<Record<string, string>> =>
  Object.fromEntries(Object.entries(tokens(id, mode, tuning)).map(([name, t]) => [name, css(t)]));

/** The page's `background` and `foreground`, as #rrggbb, for what the system draws beside the page. */
export const pageColours = (id: ThemeId, mode: Mode) => {
  const hex = (name: string) =>
    `#${rgb(tokens(id, mode, {})[name]![0])
      .map((v) =>
        Math.round(v * 255)
          .toString(16)
          .padStart(2, "0"),
      )
      .join("")}`;
  return { background: hex("background"), foreground: hex("foreground") };
};

/** `step` as a contrast this build knows, else the standard one. */
export const knownContrast = (step: string | undefined): Contrast =>
  step !== undefined && Object.hasOwn(STEPS, step) ? (step as Contrast) : "standard";

/** `hue` as an accent this build can draw, else the theme's own: a newer core may take more hues. */
export const knownAccent = (hue: number | undefined): number | undefined =>
  hue !== undefined && hue >= ownHues[0] && hue <= ownHues[1] ? hue : undefined;

/** `id` as a theme this build knows, else Arroxy's own: a newer core may serve one more. */
export const knownTheme = (id: string | undefined): ThemeId =>
  id !== undefined && Object.hasOwn(themes, id) ? (id as ThemeId) : "arroxy";
