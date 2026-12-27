// An edit of a file FFmpeg just made, worked out from its first bytes and
// written over them in place, for the tags FFmpeg can't write itself.

import type { Effect } from "effect";

/** Bytes to write over the file's own, at `at`. */
export interface Patch {
  readonly at: number;
  readonly bytes: Uint8Array;
}

/** Reads up to `length` bytes from `at`; fewer only at the file's end. */
export type Read<E> = (at: number, length: number) => Effect.Effect<Uint8Array, E>;

/** A byte a character, so a tag's names can be compared as text. */
export const latin1 = new TextDecoder("latin1");
