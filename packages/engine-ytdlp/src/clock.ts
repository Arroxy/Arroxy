// Where the segments of an MPEG-TS HLS playlist really start in the item.
//
// A playlist says each segment's length, and the part's first segment is found
// by adding them up.  A packager that rounds its lengths (2 s for segments
// that play 2.08 s) makes that sum drift from the stream, by more the further
// in the part starts, and a stream's own clock starts wherever its encoder put
// it (1.4 s and 10 s are common), so neither the sum nor the file's first
// timestamp is the item's time.  The segments' own first timestamps are: the
// item's time at a segment is how far its first PES timestamp is past the
// stream's first.  `locate` finds the segments that cover a part from those,
// reading only a few segments' first bytes.
//
// MPEG-TS segments carry it in their first PES timestamp, fragmented MP4
// segments in their `tfdt` box, in the timescale of the init segment (a
// picture's first sample's decode time, not its presentation time, which a
// picture's B-frames put a frame or two later).  A DASH fragment's length is
// the manifest's own count in the media's timescale, so its sum stands.  A
// playlist with a discontinuity restarts the clock where it says so, and one
// with an AES-128 key has no bytes to read: both go by the playlist's own
// lengths, as does any whose first bytes carry no timestamp or can't be read.
// The item's zero is the earliest first timestamp among the playlists fetched
// together, so a sound fetched alone starts at its own first timestamp.
// Pure: no request; the engine reads the bytes `firstTimestamp`,
// `timescalesOf`, `firstDecodeTime` and `locate` ask for.

import { Effect } from "effect";

const TS_PACKET = 188;
// A timestamp is 33 bits of a 90 kHz clock, and wraps every 26.5 hours.
const TICKS = 2 ** 33;
const WRAP = TICKS / 90_000;

/**
 * Seconds from timestamp `a` to `b`, the nearer way round the clock's wrap:
 * for telling which of two timestamps taken close together is earlier, as a
 * stream that starts just before a wrap and one just after it are a little
 * apart, not a day.
 */
export const elapsed = (a: number, b: number): number => {
  const d = (((b - a + WRAP / 2) % WRAP) + WRAP) % WRAP;
  return d - WRAP / 2;
};

/**
 * Seconds from the stream's start `zero` to a timestamp `t` taken later, going
 * forward round the wrap (a part 15 hours in is 15 hours, not minus 11), a
 * little before it counting as a little negative.
 */
export const since = (zero: number, t: number, wraps = true): number => {
  if (!wraps) return t - zero;
  const d = (((t - zero) % WRAP) + WRAP) % WRAP;
  return d > WRAP - 60 ? d - WRAP : d;
};

// ---- fragmented MP4.

interface Box {
  readonly type: string;
  readonly start: number; // of its payload
  readonly end: number;
}

// The boxes in `bytes` from `from` to `to`, as far as they are whole.
const boxesIn = (bytes: Uint8Array, from: number, to: number): Array<Box> => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out: Array<Box> = [];
  for (let at = from; at + 8 <= to;) {
    let size = view.getUint32(at);
    let header = 8;
    if (size === 1 && at + 16 <= to) {
      size = Number(view.getBigUint64(at + 8));
      header = 16;
    } else if (size === 0) size = to - at;
    if (size < header || at + size > to) break;
    const type = String.fromCharCode(
      bytes[at + 4]!,
      bytes[at + 5]!,
      bytes[at + 6]!,
      bytes[at + 7]!,
    );
    out.push({ type, start: at + header, end: at + size });
    at += size;
  }
  return out;
};
const childOf = (bytes: Uint8Array, box: Box, type: string): Array<Box> =>
  boxesIn(bytes, box.start, box.end).filter((b) => b.type === type);

/**
 * Each track's timescale (ticks a second) in an fMP4 init segment, by track
 * id.  `undefined` when `bytes` hold no whole `moov` with one.
 */
export const timescalesOf = (bytes: Uint8Array): ReadonlyMap<number, number> | undefined => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const scales = new Map<number, number>();
  for (const moov of boxesIn(bytes, 0, bytes.length).filter((b) => b.type === "moov"))
    for (const trak of childOf(bytes, moov, "trak")) {
      const tkhd = childOf(bytes, trak, "tkhd")[0];
      const mdia = childOf(bytes, trak, "mdia")[0];
      const mdhd = mdia === undefined ? undefined : childOf(bytes, mdia, "mdhd")[0];
      if (tkhd === undefined || mdhd === undefined) continue;
      const id = view.getUint32(tkhd.start + (bytes[tkhd.start] === 1 ? 20 : 12));
      const scale = view.getUint32(mdhd.start + (bytes[mdhd.start] === 1 ? 20 : 12));
      if (scale > 0) scales.set(id, scale);
    }
  return scales.size === 0 ? undefined : scales;
};

/**
 * The earliest decode time, in seconds, of the first sample of each track in
 * the fragment that starts `bytes`, given the init's timescales.  `undefined`
 * when `bytes` are not a fragment of a track with a timescale.
 */
export const firstDecodeTime = (
  bytes: Uint8Array,
  scales: ReadonlyMap<number, number>,
): number | undefined => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let first: number | undefined;
  for (const moof of boxesIn(bytes, 0, bytes.length).filter((b) => b.type === "moof"))
    for (const traf of childOf(bytes, moof, "traf")) {
      const tfhd = childOf(bytes, traf, "tfhd")[0];
      const tfdt = childOf(bytes, traf, "tfdt")[0];
      if (tfhd === undefined || tfdt === undefined) continue;
      const scale = scales.get(view.getUint32(tfhd.start + 4));
      if (scale === undefined) continue;
      const ticks =
        bytes[tfdt.start] === 1
          ? Number(view.getBigUint64(tfdt.start + 4))
          : view.getUint32(tfdt.start + 4);
      const t = ticks / scale;
      first = first === undefined || t < first ? t : first;
    }
  return first;
};

/**
 * The earliest timestamp, in seconds on the stream's clock (0 to a little over
 * 26 hours), of the pictures and sounds that start in `bytes`, the start of an
 * MPEG-TS segment: the earliest, since a picture's frames come in the order
 * they are decoded.  Sound in private data (AC-3) is not read.  `undefined`
 * when they aren't TS packets (an fMP4 segment, encrypted bytes) or hold no
 * timestamp.
 */
export const firstTimestamp = (bytes: Uint8Array): number | undefined => {
  // Where the packets are aligned: a sync byte every 188, three times over.
  let at = -1;
  for (let o = 0; o < TS_PACKET && at < 0; o++) {
    let ok = bytes.length > o + 2 * TS_PACKET;
    for (let k = 0; k < 3 && ok; k++) ok = bytes[o + k * TS_PACKET] === 0x47;
    if (ok) at = o;
  }
  if (at < 0) return undefined;
  let first: number | undefined;
  for (let p = at; p + TS_PACKET <= bytes.length && bytes[p] === 0x47; p += TS_PACKET) {
    // A packet that starts a PES: its payload begins `00 00 01 <stream id>`.
    if ((bytes[p + 1]! & 0x40) === 0) continue;
    const adaptation = (bytes[p + 3]! >> 4) & 3;
    if (adaptation === 0 || adaptation === 2) continue;
    const q = p + (adaptation === 3 ? 5 + bytes[p + 4]! : 4);
    if (q + 14 > p + TS_PACKET) continue;
    // Sound is 0xC0 to 0xDF and picture 0xE0 to 0xEF; the rest is not media.
    if (bytes[q] !== 0 || bytes[q + 1] !== 0 || bytes[q + 2] !== 1) continue;
    if (bytes[q + 3]! < 0xc0 || bytes[q + 3]! > 0xef) continue;
    if ((bytes[q + 7]! & 0x80) === 0) continue;
    const ticks =
      ((bytes[q + 9]! >> 1) & 7) * 2 ** 30 +
      bytes[q + 10]! * 2 ** 22 +
      (bytes[q + 11]! >> 1) * 2 ** 15 +
      bytes[q + 12]! * 2 ** 7 +
      (bytes[q + 13]! >> 1);
    const t = ticks / 90_000;
    first = first === undefined || elapsed(first, t) < 0 ? t : first;
  }
  return first;
};

/** Where a part's segments are: the indices of its first and last, and where the first starts. */
export interface Located {
  readonly first: number;
  readonly last: number;
  readonly startsAt: number;
}

const SLACK = 0.001;
// A segment that starts this much before the part's end is not fetched for it:
// a sound packet that straddles the end puts its start a few ms before the
// picture's keyframe, and the part's sound stops that much short.
const END_SLACK = 0.05;
// How many times `locate` may ask for starts, each a process of the engine's:
// a stream whose starts don't settle by then isn't one to place by them.
const ASKS = 10;

/**
 * The segments that cover `[from, to)` (`to` open when absent) of a playlist
 * whose segment `i` starts at `nominal[i]` by its own lengths (`nominal` has
 * one more entry, where the last ends), found from where they really start:
 * `starts` gives the item's time at each index it is asked for, or none when
 * it can't, or the asks run out, or a start is far from any the playlist
 * could mean (then `undefined`: the part goes by the playlist's lengths).
 * `"past"` when the part starts after the stream's last segment ends.
 *
 * The first is the last one that starts at or before `from`, so the keyframe
 * the cut looks for is in it; the last is the one before the first that
 * starts at or after `to` (less a few ms), so the part's end is in it.  Each is guessed from
 * the playlist's lengths and the drift measured where the guess lands, which
 * changes slowly, then checked against its neighbour: the guess is moved a
 * segment at a time until the check holds, so a wrong guess costs a few
 * small reads and never the wrong segment.
 */
export const locate = <E>(
  nominal: ReadonlyArray<number>,
  starts: (
    indices: ReadonlyArray<number>,
  ) => Effect.Effect<ReadonlyMap<number, number> | undefined, E>,
  from: number,
  to: number | undefined,
): Effect.Effect<Located | "past" | undefined, E> =>
  Effect.gen(function* () {
    const n = nominal.length - 1;
    const known = new Map<number, number>();
    let asked = 0;
    // Whether every index (the ones in range) is known.
    const need = (indices: ReadonlyArray<number>) =>
      Effect.gen(function* () {
        const missing = [...new Set(indices)].filter((i) => i >= 0 && i < n && !known.has(i));
        if (missing.length === 0) return true;
        if (++asked > ASKS) return false;
        const got = yield* starts(missing);
        if (got === undefined) return false;
        for (const [i, t] of got) {
          // A start can't be before the item or twice its length.
          if (!(t >= -1 && t <= nominal[n]! * 2 + 30)) return false;
          known.set(i, t);
        }
        return missing.every((i) => known.has(i));
      });
    // The segment that holds `time` by the playlist's lengths.
    const at = (time: number) => {
      let i = 0;
      while (i < n - 1 && nominal[i + 1]! <= time) i++;
      return i;
    };
    const drift = (i: number) => known.get(i)! - nominal[i]!;

    let g = at(from);
    let h = to === undefined ? n - 1 : at(to);
    if (!(yield* need(to === undefined ? [g, g + 1] : [g, g + 1, h, h + 1]))) return undefined;
    for (let round = 0; round < 4; round++) {
      const next = at(from - drift(g));
      if (next === g) break;
      g = next;
      if (!(yield* need([g, g + 1]))) return undefined;
    }
    while (g > 0 && known.get(g)! > from + SLACK) {
      g--;
      if (!(yield* need([g]))) return undefined;
    }
    while (g < n - 1) {
      if (!(yield* need([g + 1]))) return undefined;
      if (known.get(g + 1)! > from + SLACK) break;
      g++;
    }
    if (to !== undefined) {
      for (let round = 0; round < 4; round++) {
        const next = at(to - drift(h));
        if (next === h) break;
        h = next;
        if (!(yield* need([h, h + 1]))) return undefined;
      }
      h = Math.max(h, g);
      while (h > g && known.get(h)! >= to - END_SLACK) {
        h--;
        if (!(yield* need([h]))) return undefined;
      }
      while (h < n - 1) {
        if (!(yield* need([h + 1]))) return undefined;
        if (known.get(h + 1)! >= to - END_SLACK) break;
        h++;
      }
    }
    // Twice the last segment's length past its start: the length it plays may
    // run well over the playlist's, and the core knows an end it can judge.
    if (g === n - 1 && known.get(g)! + 2 * (nominal[n]! - nominal[n - 1]!) <= from) return "past";
    return { first: g, last: h, startsAt: known.get(g)! };
  });
