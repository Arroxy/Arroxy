// What a colour looks like: OKLCH, whose lightness steps look even (Björn
// Ottosson's OKLab), what an sRGB screen draws of it, and WCAG's contrast.

/** A colour as OKLCH: lightness 0 to 1, chroma, and hue in degrees. */
export type Colour = readonly [lightness: number, chroma: number, hue: number];

export type Rgb = readonly [red: number, green: number, blue: number];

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
export const shown = ([l, c, h]: Colour): Colour => {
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
export const rgb = (c: Colour): Rgb =>
  linear(c).map((v) => {
    const u = Math.min(1, Math.max(0, v));
    return u <= 0.0031308 ? 12.92 * u : 1.055 * u ** (1 / 2.4) - 0.055;
  }) as unknown as Rgb;

export const luminance = (c: Rgb) => {
  const [r, g, b] = c.map((v) =>
    v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4,
  ) as unknown as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

export const ratio = (a: Rgb, b: Rgb) => {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};

/** `top` at `alpha` over `under`, as the browser paints it. */
export const over = (top: Rgb, alpha: number, under: Rgb): Rgb =>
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
export const apart = (a: Colour, b: Colour) => {
  const [p, q] = [lab(a), lab(b)];
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
};

/** `c` as CSS writes it, at `alpha`, which may be a CSS expression. */
export const cssOf = ([l, c, h]: Colour, alpha?: number | string) => {
  const n = [l, c, h].map((v) => String(Number(v.toFixed(4)))).join(" ");
  const a = typeof alpha === "number" ? `${Number((alpha * 100).toFixed(2))}%` : alpha;
  return `oklch(${n}${a === undefined ? "" : ` / ${a}`})`;
};
