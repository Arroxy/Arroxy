// Generated keys: a prefix naming the record type and 16 random characters
// of Crockford's base32.  Opaque to clients, who only compare them.

import { createHash, randomBytes } from "node:crypto";

const alphabet = "0123456789abcdefghjkmnpqrstvwxyz";

const idOf = (prefix: string, bytes: Uint8Array): string => {
  let out = `${prefix}_`;
  for (const b of bytes) out += alphabet[b & 31];
  return out;
};
export const randomId = (prefix: string): string => idOf(prefix, randomBytes(16));

/** The same key for the same `from`, so work done twice from one source makes its record once. */
export const idFrom = (prefix: string, from: string): string =>
  idOf(prefix, createHash("sha256").update(from).digest().subarray(0, 16));

/** The fewest characters a search is taken to mean part of a link or an id by. */
const MEANT = 4;
/**
 * Whether a search for `text`, in lower case, means a record by what no title
 * says: `held`, its links and its site's id for it, whole or by any part, or
 * its own `key`, from its start. Both hold random letters, so a part shorter
 * than that, typed for a title, never finds one by them.
 */
export const meant = (
  text: string,
  held: ReadonlyArray<string | null | undefined>,
  key?: string,
): boolean =>
  held.some((h) => h?.toLowerCase() === text) ||
  (text.length >= MEANT &&
    (key?.toLowerCase().startsWith(text) === true ||
      held.some((h) => h?.toLowerCase().includes(text) === true)));
/**
 * Whether the file name `name` holds `text`, in lower case. A name often has
 * its item's `id` in it, whose letters a search too short to be `meant` by
 * them skips.
 */
export const nameHolds = (text: string, name: string, id: string): boolean =>
  (text.length < MEANT ? name.replaceAll(id, " ") : name).toLowerCase().includes(text);
