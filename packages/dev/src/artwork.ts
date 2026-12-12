// Thumbnails drawn for the README's items (catalog.ts) and the share card's
// channel page (packages/renderer/dev/readme.ts): a small landscape, a sky in
// three colours, a soft sun and two dark hills, as PNG, the same picture for
// the same seed.  Drawn here, pixel by pixel, because the core takes a
// thumbnail only as a raster picture and no image library is a dependency.

import { crc32, deflateSync } from "node:zlib";

/** A sky's three colours, top left to bottom right, as `#rrggbb`. */
export type Palette = readonly [from: string, mid: string, to: string];

/** Skies that fit what a title says: dawn, storm, dusk, night and the rest. */
export const palettes = {
  dawn: ["#134e5e", "#71b280", "#f5f7a8"],
  spring: ["#0f3443", "#34e89e", "#d9f8c4"],
  storm: ["#0b486b", "#f56217", "#ffd194"],
  dusk: ["#1d2b64", "#c06c84", "#f8cdda"],
  sunset: ["#3a1c71", "#d76d77", "#ffaf7b"],
  night: ["#000428", "#004e92", "#5ee7df"],
  morning: ["#0f2027", "#2c5364", "#7ad7f0"],
  rain: ["#141e30", "#243b55", "#9aa3c4"],
  neon: ["#1a1a40", "#7a0bc0", "#fa58b6"],
} as const satisfies Record<string, Palette>;

const hash = (text: string) => {
  let value = 7;
  for (const c of text) value = (Math.imul(value, 31) + c.charCodeAt(0)) >>> 0;
  return value;
};
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const mix = (a: ReadonlyArray<number>, b: ReadonlyArray<number>, t: number) =>
  a.map((v, i) => v + (b[i]! - v) * t);

// The top of a hill at each column: a quadratic curve through `p0`, bent
// towards `c`, to `p2`, then on to `end` bent as smoothly, as SVG's Q and T.
const hill = (
  w: number,
  p0: readonly [number, number],
  c: readonly [number, number],
  p2: readonly [number, number],
  end: readonly [number, number],
) => {
  const top = new Float64Array(w).fill(Infinity);
  const c2: readonly [number, number] = [2 * p2[0] - c[0], 2 * p2[1] - c[1]];
  for (const [a, k, b] of [
    [p0, c, p2],
    [p2, c2, end],
  ] as const)
    for (let i = 0; i <= 4 * w; i++) {
      const t = i / (4 * w);
      const x = (1 - t) ** 2 * a[0] + 2 * (1 - t) * t * k[0] + t ** 2 * b[0];
      const y = (1 - t) ** 2 * a[1] + 2 * (1 - t) * t * k[1] + t ** 2 * b[1];
      const col = Math.min(w - 1, Math.max(0, Math.round(x)));
      top[col] = Math.min(top[col]!, y);
    }
  return top;
};

/**
 * The landscape for `seed` in the sky `palette`, `width` pixels wide and
 * 16:9, as the thumbnails sites serve, as PNG bytes.
 */
export const artwork = (seed: string, palette: Palette, width = 320): Uint8Array => {
  const height = Math.round((width * 9) / 16);
  const value = hash(seed);
  // Drawn on a 480 × 270 plan, scaled to the size asked.
  const s = width / 480;
  const horizon = (150 + (value % 60)) * s;
  const sun = { x: (260 + (value % 180)) * s, y: 78 * s, r: 30 * s };
  const back = hill(
    width,
    [0, horizon + 40 * s],
    [120 * s, horizon],
    [240 * s, horizon + 30 * s],
    [width, horizon + 10 * s],
  );
  const front = hill(
    width,
    [0, horizon + 70 * s],
    [150 * s, horizon + 35 * s],
    [290 * s, horizon + 62 * s],
    [width, horizon + 55 * s],
  );
  const [from, mid, to] = palette.map(rgb) as [number[], number[], number[]];
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (width * 3 + 1);
    for (let x = 0; x < width; x++) {
      // The sky runs corner to corner, its middle stop at 60%.
      const t = (x / width + y / height) / 2;
      let c = t < 0.6 ? mix(from, mid, t / 0.6) : mix(mid, to, (t - 0.6) / 0.4);
      const inSun = Math.min(1, Math.max(0, sun.r - Math.hypot(x - sun.x, y - sun.y) + 0.5));
      c = mix(c, to, 0.6 * inSun);
      for (const [top, dark] of [
        [back, 0.28],
        [front, 0.32],
      ] as const) {
        const under = Math.min(1, Math.max(0, y + 0.5 - top[x]!));
        c = mix(c, [0, 0, 0], dark * under);
      }
      rows.set(
        c.map((v) => Math.round(v)),
        row + 1 + x * 3,
      );
    }
  }
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, "latin1");
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])) >>> 0, 0);
    return Buffer.concat([head, data, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8); // 8 bits, RGB, no interlace
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
};
