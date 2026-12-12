// Hand-made WebP containers for tests of the screenshot check: chunk headers
// the way the RIFF layout writes them (sizes little-endian, odd chunks padded),
// with picture headers that carry a size and no pixels, since the core never
// decodes.  Modeled on the WebP container specification's lossy (`VP8 `) and
// lossless (`VP8L`) headers.

const u32 = (n: number) => [...new Uint8Array(new Uint32Array([n]).buffer)];

/** A chunk: four-letter tag and its data. */
export type Chunk = [string, ReadonlyArray<number>];

/** A RIFF WebP of these chunks. */
export const riff = (...chunks: Array<Chunk>) => {
  const body = chunks.flatMap(([tag, data]) => [
    ...Buffer.from(tag),
    ...u32(data.length),
    ...data,
    ...(data.length % 2 === 1 ? [0] : []),
  ]);
  return new Uint8Array([
    ...Buffer.from("RIFF"),
    ...u32(body.length + 4),
    ...Buffer.from("WEBP"),
    ...body,
  ]);
};

const pad = (head: Array<number>, length: number) => [
  ...head,
  ...Array.from({ length: Math.max(0, length - head.length) }, () => 0),
];

/** A `VP8L` chunk whose header says `w` x `h`, `length` bytes of data in all. */
export const vp8l = (w: number, h: number, length = 12): Chunk => {
  const bits = ((w - 1) & 0x3fff) | (((h - 1) & 0x3fff) << 14);
  return ["VP8L", pad([0x2f, ...u32(bits >>> 0).slice(0, 4)], length)];
};

/** A `VP8 ` chunk whose frame header says `w` x `h`, `length` bytes of data in all. */
export const vp8 = (w: number, h: number, length = 12): Chunk => [
  "VP8 ",
  pad([0, 0, 0, 0x9d, 0x01, 0x2a, w & 0xff, (w >> 8) & 0x3f, h & 0xff, (h >> 8) & 0x3f], length),
];

/** A `VP8X` chunk with these flags and a canvas of `w` x `h`. */
export const vp8x = (flags: number, w = 64, h = 64): Chunk => [
  "VP8X",
  [flags, 0, 0, 0, ...u32(w - 1).slice(0, 3), ...u32(h - 1).slice(0, 3)],
];

/** A still lossless WebP of exactly `total` bytes (even), its header saying `w` x `h`. */
export const stillOf = (total: number, w = 64, h = 64) => riff(vp8l(w, h, total - 20));
