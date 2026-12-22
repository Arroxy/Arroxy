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
