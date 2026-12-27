// A song's words in its file's tags.  FLAC, Ogg and Opus take them as the
// comment `LYRICS`, and MP4 and M4A as `©lyr`, both of which FFmpeg writes.
// An MP3 holds them in a USLT frame, which FFmpeg reads and never writes: it
// carries them into a copy as a TXXX frame, which no player shows as lyrics.
//
// So for an MP3 FFmpeg writes the words as a TXXX frame described by
// `LYRICS_LANGUAGE`, and `asLyricsFrame` makes that frame a USLT one in place.

import type { Effect } from "effect";
import type { Container } from "@arroxy/engine/processor";
import type { Patch } from "./artists-tag.ts";
import { type Read, reframe, UTF16_BOM } from "./id3-frame.ts";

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

/**
 * What to write over an MP3, whose bytes `read` gives, so the words FFmpeg
 * wrote under `LYRICS_LANGUAGE` are its lyrics; undefined where it holds none
 * such.
 */
export const asLyricsFrame = <E>(read: Read<E>): Effect.Effect<Patch | undefined, E> =>
  reframe(read, "USLT", (body) => {
    const from = textIn(body);
    return from === undefined ? undefined : lyricsBody(body, from);
  });
