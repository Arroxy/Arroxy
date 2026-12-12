// The hashes that say which English a translation answers.  `hashOf` covers
// the text, note and limit: a change to any of the three makes a string
// pending again unless its translation passed a review, which only a change to
// the text or the limit (`meaningOf`) takes back: a note says where a string
// sits, and rewording a note never changes what a passed translation says.

import { createHash } from "node:crypto";
import type { Leaf } from "../../packages/client/src/catalogSource.ts";

const digest = (parts: ReadonlyArray<unknown>): string =>
  createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 16);

/** The first 16 hex digits of the sha256 of a string's English text, note and limit. */
export const hashOf = (leaf: Leaf): string => digest([leaf.text, leaf.note, leaf.limit ?? null]);

/** The same for the text and the limit alone. */
export const meaningOf = (leaf: Leaf): string => digest([leaf.text, leaf.limit ?? null]);

/** Whether a recorded string answers `leaf`'s English: its hash, or, once a review passed it, its text and limit. */
export const answers = (
  e: { hash: string; meaning?: string; review?: "ok" } | undefined,
  leaf: Leaf,
): boolean =>
  e !== undefined &&
  (e.hash === hashOf(leaf) || (e.review === "ok" && e.meaning === meaningOf(leaf)));
