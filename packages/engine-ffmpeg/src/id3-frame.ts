// The frames of an MP3's ID3v2.3 or ID3v2.4 tag, for what FFmpeg can't write
// or read itself.  FFmpeg writes a value it has no frame for as a TXXX frame,
// a described text; `reframe` makes one of those the frame it should be, in
// place: the tag keeps its size, so nothing after it moves, however long the
// song.

import { Effect } from "effect";
import type { Patch } from "./artists-tag.ts";

/** Reads up to `length` bytes from `at`; fewer only at the file's end. */
export type Read<E> = (at: number, length: number) => Effect.Effect<Uint8Array, E>;

export const latin1 = new TextDecoder("latin1");
export const UTF16_BOM = [0xff, 0xfe];

// ID3v2.4 holds 7 bits a byte in a frame's size, ID3v2.3 all 8; the whole
// tag's size holds 7 in both.
const sizeAt = (b: Uint8Array, at: number, bits: 7 | 8) =>
  b[at]! * 2 ** (3 * bits) + b[at + 1]! * 2 ** (2 * bits) + b[at + 2]! * 2 ** bits + b[at + 3]!;
const sizeBytes = (n: number, bits: 7 | 8) =>
  [3, 2, 1, 0].map((i) => Math.floor(n / 2 ** (i * bits)) % 2 ** bits);

// More frames than any song's tag has, so one made of empty frames, millions
// of them, ends the search.
const MOST_FRAMES = 4096;
// More than any song's words take, so a size a file only claims costs no memory.
const MOST_BODY = 16 * 1024 * 1024;

/**
 * What `pick` makes of the body of the first `id` frame it answers for;
 * undefined where there is none, or where the tag or the frame is stored in a
 * way this doesn't read (unsynchronised, compressed, ID3v2.2).
 */
export const findFrame = <A, E>(
  read: Read<E>,
  id: string,
  pick: (body: Uint8Array) => A | undefined,
) =>
  Effect.gen(function* () {
    const h = yield* read(0, 10);
    if (h.length < 10 || latin1.decode(h.subarray(0, 3)) !== "ID3") return undefined;
    if ((h[3] !== 3 && h[3] !== 4) || h[5] !== 0) return undefined;
    const bits = h[3] === 4 ? 7 : 8;
    const end = 10 + sizeAt(h, 6, 7);
    let at = 10;
    for (let n = 0; n < MOST_FRAMES && at + 10 <= end; n++) {
      const head = yield* read(at, 10);
      if (head.length < 10 || head[0] === 0) return undefined;
      const size = sizeAt(head, 4, bits);
      const next = at + 10 + size;
      if (next > end) return undefined;
      if (latin1.decode(head.subarray(0, 4)) === id && head[9] === 0 && size <= MOST_BODY) {
        const body = yield* read(at + 10, size);
        const picked = body.length === size ? pick(body) : undefined;
        if (picked !== undefined) return { at, head, size, next, end, bits, picked } as const;
      }
      at = next;
    }
    return undefined;
  });

/**
 * What to write over an MP3, whose bytes `read` gives, so the first TXXX frame
 * `make` answers a body for is an `id` frame of that body; undefined where
 * there is none, or the body is longer than the frame's own.
 */
export const reframe = <E>(
  read: Read<E>,
  id: string,
  make: (body: Uint8Array) => Uint8Array | undefined,
): Effect.Effect<Patch | undefined, E> =>
  Effect.gen(function* () {
    const found = yield* findFrame(read, "TXXX", make);
    if (found === undefined) return undefined;
    const { at, head, size, next, end, bits, picked: made } = found;
    // As long as the frame it takes the place of, or a few bytes shorter:
    // then the frames after it move up, and the tag's padding, zeros, takes
    // what they leave.
    const spare = size - made.length;
    const rest = spare === 0 ? new Uint8Array(0) : yield* read(next, end - next);
    if (spare < 0 || rest.length < (spare === 0 ? 0 : end - next)) return undefined;
    const bytes = new Uint8Array(10 + made.length + rest.length + spare);
    bytes.set(new TextEncoder().encode(id), 0);
    bytes.set(sizeBytes(made.length, bits), 4);
    bytes.set(head.subarray(8, 10), 8);
    bytes.set(made, 10);
    bytes.set(rest, 10 + made.length);
    return { at, bytes };
  });
