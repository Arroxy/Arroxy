// A song's words in its file's tags.  FLAC, Ogg and Opus take them as the
// comment `LYRICS`, and MP4 and M4A as `©lyr`, both of which FFmpeg writes.
// An MP3 holds them in a USLT frame, which FFmpeg reads and never writes: it
// carries them into a copy as a TXXX frame, which no player shows as lyrics.
//
// So for an MP3 FFmpeg writes the words as a TXXX frame described by
// `LYRICS_LANGUAGE`, and `asLyricsFrame` makes that frame a USLT one in place:
// the tag keeps its size, so nothing after it moves, however long the song.

import { Effect } from "effect";
import type { Container } from "@arroxy/engine/processor";
import type { Patch } from "./artists-tag.ts";

/** A USLT frame's language where none is known (ID3v2.4 §4.8), and so the words' key in an MP3. */
export const LYRICS_LANGUAGE = "XXX";

/** FFmpeg's key for a song's words in `c`; undefined where a file holds none. */
export const lyricsKey = (c: Container): string | undefined =>
  c === "flac" || c === "ogg" || c === "opus"
    ? "LYRICS"
    : c === "m4a" || c === "mp4"
      ? "lyrics"
      : c === "mp3"
        ? LYRICS_LANGUAGE
        : undefined;

/**
 * Whether `key`, as ffprobe prints a tag's, holds a song's words: FFmpeg names
 * an MP3's `lyrics-`, its description and its language.
 */
export const isLyricsKey = (key: string): boolean =>
  /^(?:lyrics|unsyncedlyrics|lyrics-.*)$/i.test(key);

const latin1 = new TextDecoder("latin1");
const UTF16_BOM = [0xff, 0xfe];

// Where the text starts in the body of a TXXX frame described by
// `LYRICS_LANGUAGE`; undefined for any other TXXX frame.
const textIn = (body: Uint8Array): number | undefined => {
  const wide = body[0] === 1;
  const name = wide
    ? [...UTF16_BOM, ...[...LYRICS_LANGUAGE].flatMap((c) => [c.charCodeAt(0), 0]), 0, 0]
    : [...[...LYRICS_LANGUAGE].map((c) => c.charCodeAt(0)), 0];
  return name.every((b, i) => body[1 + i] === b) ? 1 + name.length : undefined;
};
// The body of a USLT frame with the text of a TXXX one: the encoding, the
// language, no description, the text.
const lyricsBody = (body: Uint8Array, from: number): Uint8Array => {
  const text = body.subarray(from);
  const wide = body[0] === 1;
  const marked = text[0] === UTF16_BOM[0] && text[1] === UTF16_BOM[1];
  return Uint8Array.from([
    body[0]!,
    ...[...LYRICS_LANGUAGE].map((c) => c.charCodeAt(0)),
    ...(wide ? [...UTF16_BOM, 0, 0] : [0]),
    // FFmpeg marks the byte order once a frame, and a USLT text needs its own.
    ...(wide && !marked ? UTF16_BOM : []),
    ...text,
  ]);
};

// ID3v2.4 holds 7 bits a byte in a frame's size, ID3v2.3 all 8; the whole
// tag's size holds 7 in both.
const sizeAt = (b: Uint8Array, at: number, bits: 7 | 8) =>
  b[at]! * 2 ** (3 * bits) + b[at + 1]! * 2 ** (2 * bits) + b[at + 2]! * 2 ** bits + b[at + 3]!;
const sizeBytes = (n: number, bits: 7 | 8) =>
  [3, 2, 1, 0].map((i) => Math.floor(n / 2 ** (i * bits)) % 2 ** bits);

/**
 * What to write over an MP3, whose bytes `read` gives, so the words FFmpeg
 * wrote under `LYRICS_LANGUAGE` are its lyrics; undefined where it holds none
 * such.  `read` answers fewer bytes than asked only at the file's end.
 */
export const asLyricsFrame = <E>(
  read: (at: number, length: number) => Effect.Effect<Uint8Array, E>,
): Effect.Effect<Patch | undefined, E> =>
  Effect.gen(function* () {
    const h = yield* read(0, 10);
    if (h.length < 10 || latin1.decode(h.subarray(0, 3)) !== "ID3") return undefined;
    if (h[3] !== 3 && h[3] !== 4) return undefined;
    const bits = h[3] === 4 ? 7 : 8;
    const end = 10 + sizeAt(h, 6, 7);
    for (let at = 10; at + 10 <= end;) {
      const f = yield* read(at, 10);
      if (f.length < 10 || f[0] === 0) return undefined;
      const size = sizeAt(f, 4, bits);
      const next = at + 10 + size;
      if (next > end) return undefined;
      if (latin1.decode(f.subarray(0, 4)) === "TXXX") {
        const body = yield* read(at + 10, size);
        const from = body.length === size ? textIn(body) : undefined;
        if (from !== undefined) {
          const made = lyricsBody(body, from);
          // As long as the frame it takes the place of, or a few bytes
          // shorter: then the frames after it move up, and the tag's
          // padding, zeros, takes what they leave.
          const spare = size - made.length;
          const rest = spare === 0 ? new Uint8Array(0) : yield* read(next, end - next);
          if (spare < 0 || rest.length < (spare === 0 ? 0 : end - next)) return undefined;
          const bytes = new Uint8Array(10 + made.length + rest.length + spare);
          bytes.set(new TextEncoder().encode("USLT"), 0);
          bytes.set(sizeBytes(made.length, bits), 4);
          bytes.set(f.subarray(8, 10), 8);
          bytes.set(made, 10);
          bytes.set(rest, 10 + made.length);
          return { at, bytes };
        }
      }
      at = next;
    }
    return undefined;
  });
