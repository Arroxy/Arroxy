// A song's artists each by itself in an audio file's tags, beside the one
// line in its artist tag: `ARTISTS`, as MusicBrainz Picard names it and
// Navidrome, Jellyfin and Kodi read it, once per artist.  FFmpeg keeps one
// value per key, so it can't write that.  A player that reads `ARTISTS`
// never splits it, so names joined in one value would read as one artist.
//
// So FFmpeg writes one value that takes exactly the bytes the separate ones
// need (`packArtists`), and `splitArtists` turns it into them in place:
// nothing in the file moves, however large its cover.
//
// - FLAC, Ogg and Opus: Vorbis comments, one per artist.  An Ogg page's
//   checksum covers its bytes, so each page changed gets its own again.
// - MP3: an ID3v2.4 frame's values, a NUL between them.  ID3v2.3 has no way
//   to hold several, so it gets none.
// - MP4 and M4A take theirs as a freeform item (mp4-tags.ts), a video only
//   beside its loudness tags, since that writes the file again.  Matroska,
//   WebM and WAV get none: they hold the line alone.

import { Effect } from "effect";
import type { Container } from "@arroxy/engine/processor";

export const ARTISTS_TAG = "ARTISTS";

/** How a container holds several artists; undefined where it doesn't. `v23`: an MP3 whose tag is ID3v2.3. */
export const artistsWay = (c: Container, v23: boolean): "vorbis" | "id3" | "mp4" | undefined =>
  c === "flac" || c === "ogg" || c === "opus"
    ? "vorbis"
    : c === "mp3"
      ? v23
        ? undefined
        : "id3"
      : c === "mp4" || c === "m4a"
        ? "mp4"
        : undefined;

// A control character no name keeps (`namesOf`), so a value holding it is
// one `packArtists` made.
const MARK = "\u001f";
// Between two names, the bytes that become the next comment's length and key.
const NEXT_COMMENT = `${MARK.repeat(4)}${ARTISTS_TAG}=`;

/** The names a tag can hold: without control characters, none empty, each once. */
export const namesOf = (artists: ReadonlyArray<string>): ReadonlyArray<string> => [
  ...new Set(artists.map((a) => a.replace(/\p{Cc}+/gu, " ").trim()).filter((a) => a !== "")),
];

/** The one value FFmpeg writes for `names`, which `splitArtists` divides. */
export const packArtists = (names: ReadonlyArray<string>, way: "vorbis" | "id3"): string =>
  names.join(way === "vorbis" ? NEXT_COMMENT : MARK);

/** Bytes to write over the file's own, at `at`. */
export interface Patch {
  readonly at: number;
  readonly bytes: Uint8Array;
}
/** Reads up to `length` bytes from `at`; fewer only at the file's end. */
type Read<E> = (at: number, length: number) => Effect.Effect<Uint8Array, E>;

const latin1 = new TextDecoder("latin1");
const MARK_BYTE = MARK.charCodeAt(0);
const viewOf = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);

// Divides the packed comment of the Vorbis comments starting at `from` in
// `b`, in place: its length becomes the first name's, each run of marks the
// next comment's length, and the count grows.  False, `b` as it was, where
// there is none or a length doesn't fit.
const divideComments = (b: Uint8Array, from: number): boolean => {
  const view = viewOf(b);
  if (from + 4 > b.length) return false;
  const count = from + 4 + view.getUint32(from, true);
  if (count + 4 > b.length) return false;
  const n = view.getUint32(count, true);
  let at = count + 4;
  for (let i = 0; i < n; i++) {
    if (at + 4 > b.length) return false;
    const start = at + 4;
    const end = start + view.getUint32(at, true);
    if (end > b.length) return false;
    const key = start + ARTISTS_TAG.length + 1;
    if (key <= end && latin1.decode(b.subarray(start, key)).toUpperCase() === `${ARTISTS_TAG}=`) {
      const starts = [start];
      for (let x = key; x + 4 < end; x++)
        if (b[x] === MARK_BYTE) {
          starts.push(x + 4);
          x += 3;
        }
      if (starts.length === 1) return false;
      starts.forEach((s, j) => view.setUint32(s - 4, (starts[j + 1] ?? end + 4) - 4 - s, true));
      view.setUint32(count, n + starts.length - 1, true);
      return true;
    }
    at = end;
  }
  return false;
};

// Ogg's CRC-32: polynomial 0x04c11db7, no reflection, no final xor (RFC 3533).
const crcTable = Uint32Array.from({ length: 256 }, (_, i) => {
  let r = i << 24;
  for (let k = 0; k < 8; k++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1;
  return r >>> 0;
});
const oggCrc = (b: Uint8Array): number => {
  let crc = 0;
  for (const x of b) crc = ((crc << 8) ^ crcTable[((crc >>> 24) ^ x) & 0xff]!) >>> 0;
  return crc;
};

// The most of a file read for its tags: a cover is the largest thing there.
const MOST = 64 * 1024 * 1024;

const flac = <E>(read: Read<E>) =>
  Effect.gen(function* () {
    let at = 4;
    for (;;) {
      const h = yield* read(at, 4);
      if (h.length < 4) return undefined;
      const size = (h[1]! << 16) | (h[2]! << 8) | h[3]!;
      if ((h[0]! & 0x7f) === 4) {
        const block = yield* read(at + 4, size);
        return block.length === size && divideComments(block, 0)
          ? [{ at: at + 4, bytes: block }]
          : undefined;
      }
      if ((h[0]! & 0x80) !== 0) return undefined;
      at += 4 + size;
    }
  });

// The comments are the stream's second packet, which may run over pages.
const ogg = <E>(read: Read<E>) =>
  Effect.gen(function* () {
    const pages: Array<{ readonly at: number; readonly bytes: Uint8Array }> = [];
    // The packet's stretches: which page, where in it, how long.
    const parts: Array<{ readonly page: number; readonly from: number; readonly size: number }> =
      [];
    let packet = 0;
    for (let at = 0; packet < 2 && at < MOST;) {
      const h = yield* read(at, 27);
      if (h.length < 27 || latin1.decode(h.subarray(0, 4)) !== "OggS") return undefined;
      const lacing = yield* read(at + 27, h[26]!);
      const body = lacing.reduce((a, x) => a + x, 0);
      const size = 27 + lacing.length + body;
      const bytes = yield* read(at, size);
      if (bytes.length < size) return undefined;
      let from = 27 + lacing.length;
      for (const x of lacing) {
        if (packet === 1 && x > 0) parts.push({ page: pages.length, from, size: x });
        from += x;
        if (x < 255) packet++;
        if (packet === 2) break;
      }
      pages.push({ at, bytes });
      at += size;
    }
    if (packet < 2) return undefined;
    const whole = new Uint8Array(parts.reduce((a, p) => a + p.size, 0));
    let to = 0;
    for (const p of parts) {
      whole.set(pages[p.page]!.bytes.subarray(p.from, p.from + p.size), to);
      to += p.size;
    }
    const head = latin1.decode(whole.subarray(0, 8));
    const from = head === "OpusTags" ? 8 : head.startsWith("\u0003vorbis") ? 7 : undefined;
    if (from === undefined || !divideComments(whole, from)) return undefined;
    const changed = new Set<number>();
    to = 0;
    for (const p of parts) {
      const now = whole.subarray(to, to + p.size);
      const page = pages[p.page]!.bytes;
      if (now.some((x, i) => page[p.from + i] !== x)) changed.add(p.page);
      page.set(now, p.from);
      to += p.size;
    }
    return [...changed].map((i) => {
      const { at, bytes } = pages[i]!;
      const view = viewOf(bytes);
      view.setUint32(22, 0, true);
      view.setUint32(22, oggCrc(bytes), true);
      return { at, bytes };
    });
  });

// ID3v2.4's sizes hold 7 bits a byte.
const syncsafe = (b: Uint8Array, at: number) =>
  (b[at]! << 21) | (b[at + 1]! << 14) | (b[at + 2]! << 7) | b[at + 3]!;
const id3 = <E>(read: Read<E>) =>
  Effect.gen(function* () {
    const h = yield* read(0, 10);
    if (h.length < 10 || latin1.decode(h.subarray(0, 3)) !== "ID3" || h[3] !== 4) return undefined;
    const end = 10 + syncsafe(h, 6);
    for (let at = 10; at + 10 <= end;) {
      const f = yield* read(at, 10);
      if (f.length < 10 || f[0] === 0) return undefined;
      const size = syncsafe(f, 4);
      if (latin1.decode(f.subarray(0, 4)) === "TXXX" && size < MOST) {
        const body = yield* read(at + 10, size);
        // The encoding (UTF-8), the name, a NUL, the value.
        const value = 1 + ARTISTS_TAG.length + 1;
        if (body[0] === 3 && latin1.decode(body.subarray(1, value)) === `${ARTISTS_TAG}\0`) {
          if (!body.subarray(value).includes(MARK_BYTE)) return undefined;
          return [
            { at: at + 10, bytes: body.map((x, i) => (i >= value && x === MARK_BYTE ? 0 : x)) },
          ];
        }
      }
      at += 10 + size;
    }
    return undefined;
  });

/**
 * What to write over a file of `container`, whose bytes `read` gives, so the
 * value `packArtists` made reads as one value per artist; undefined where
 * the file holds no such value, or isn't laid out as its container is.
 */
export const splitArtists = <E>(
  container: Container,
  read: Read<E>,
): Effect.Effect<ReadonlyArray<Patch> | undefined, E> =>
  container === "mp3" ? id3(read) : container === "flac" ? flac(read) : ogg(read);
