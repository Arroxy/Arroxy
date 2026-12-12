// A feedback screenshot's container check: the only part of a WebP the
// core reads is its RIFF chunk headers, never its pixels, so a hostile file
// costs nothing to refuse.  It takes a still picture in the layouts the
// intake accepts (a lone `VP8 ` or `VP8L` chunk, or `VP8X` then `VP8L`, or
// `VP8X`, an optional `ALPH` and `VP8 `), drops the chunks that carry
// metadata (ICCP, EXIF and XMP), clears their flags and fixes the RIFF
// size.  Animation, any other chunk, a size that disagrees with the file
// and bytes after the last chunk all refuse it.  Why strip: the intake
// refuses those chunks, which macOS's Spotlight and ImageIO parse on their
// own, and Chromium's encoder always adds an ICCP chunk.

const METADATA = ["ICCP", "EXIF", "XMP "];
// VP8X flag bits: ICC profile, alpha, EXIF, XMP, animation.
const ICC = 0x20;
const ALPHA = 0x10;
const EXIF = 0x08;
const XMP = 0x04;
const ANIMATION = 0x02;

interface Chunk {
  readonly tag: string;
  readonly size: number;
  readonly raw: Uint8Array;
}

const ascii = (b: Uint8Array, at: number, n = 4) => String.fromCharCode(...b.subarray(at, at + n));

// A chunk's pixel size from its header, never from decoding: undefined when
// the header isn't a picture's.
const pictureSize = (c: Chunk): [number, number] | undefined => {
  const d = c.raw.subarray(8);
  if (c.tag === "VP8 ")
    return d[3] === 0x9d && d[4] === 0x01 && d[5] === 0x2a
      ? [((d[6] ?? 0) | ((d[7] ?? 0) << 8)) & 0x3fff, ((d[8] ?? 0) | ((d[9] ?? 0) << 8)) & 0x3fff]
      : undefined;
  if (d[0] !== 0x2f) return undefined;
  const bits = ((d[1] ?? 0) | ((d[2] ?? 0) << 8) | ((d[3] ?? 0) << 16) | ((d[4] ?? 0) << 24)) >>> 0;
  return [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1];
};
// The VP8X canvas: width and height, each stored less one in 24 bits.
const canvas = (raw: Uint8Array): [number, number] => [
  1 + ((raw[12] ?? 0) | ((raw[13] ?? 0) << 8) | ((raw[14] ?? 0) << 16)),
  1 + ((raw[15] ?? 0) | ((raw[16] ?? 0) << 8) | ((raw[17] ?? 0) << 16)),
];

/**
 * The same picture with its metadata chunks removed, in a layout the intake
 * takes; or `undefined` when the bytes are not a still WebP of one of those
 * layouts, or a side of it, as its headers say (the VP8X canvas and the
 * picture chunk's own), is more than `side` pixels: the core's limit, not
 * the renderer's (ARCHITECTURE.md, Daemon, "Feedback screenshots").
 */
export const stripWebp = (bytes: Uint8Array, side: number): Uint8Array | undefined => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 20 || ascii(bytes, 0) !== "RIFF" || ascii(bytes, 8) !== "WEBP")
    return undefined;
  if (view.getUint32(4, true) !== bytes.length - 8) return undefined;
  const chunks: Array<Chunk> = [];
  let at = 12;
  while (at < bytes.length) {
    if (at + 8 > bytes.length) return undefined;
    const size = view.getUint32(at + 4, true);
    const end = at + 8 + size + (size % 2);
    if (end > bytes.length) return undefined;
    chunks.push({ tag: ascii(bytes, at), size, raw: bytes.subarray(at, end) });
    at = end;
  }
  const kept = chunks.filter((c) => !METADATA.includes(c.tag));
  const [first, ...rest] = kept;
  if (first === undefined) return undefined;
  let head = first;
  let after = [first, ...rest];
  const picture = (c: Chunk | undefined) =>
    c !== undefined && ((c.tag === "VP8 " && c.size >= 10) || (c.tag === "VP8L" && c.size >= 5));
  if (first.tag === "VP8X") {
    if (first.size !== 10) return undefined;
    const x = Uint8Array.from(first.raw);
    const flags = x[8] ?? 0;
    if ((flags & ANIMATION) !== 0) return undefined;
    // The flags of the chunks dropped are cleared; any other must be alpha.
    const left = flags & ~(ICC | EXIF | XMP);
    if ((left !== 0 && left !== ALPHA) || x[9] !== 0 || x[10] !== 0 || x[11] !== 0)
      return undefined;
    x[8] = left;
    head = { ...first, raw: x };
    const [a, b, ...more] = rest;
    const ok =
      more.length === 0 &&
      (b === undefined ? picture(a) : a?.tag === "ALPH" && b.tag === "VP8 " && picture(b));
    if (!ok) return undefined;
    after = [head, ...rest];
  } else if (rest.length > 0 || !picture(first)) return undefined;
  const dims = [...(first.tag === "VP8X" ? [canvas(head.raw)] : []), pictureSize(after.at(-1)!)];
  if (dims.some((d) => d === undefined || d[0] < 1 || d[1] < 1 || d[0] > side || d[1] > side))
    return undefined;
  const body = after.reduce((n, c) => n + c.raw.length, 0);
  const out = new Uint8Array(12 + body);
  out.set(Buffer.from("RIFF"), 0);
  new DataView(out.buffer).setUint32(4, 4 + body, true);
  out.set(Buffer.from("WEBP"), 8);
  let o = 12;
  for (const c of after) {
    out.set(c.raw, o);
    o += c.raw.length;
  }
  return out;
};
