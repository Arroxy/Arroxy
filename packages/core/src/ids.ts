// Generated keys: a prefix naming the record type and 16 random characters
// of Crockford's base32.  Opaque to clients, who only compare them.

import { randomBytes } from "node:crypto";

const alphabet = "0123456789abcdefghjkmnpqrstvwxyz";

export const randomId = (prefix: string): string => {
  const bytes = randomBytes(16);
  let out = `${prefix}_`;
  for (const b of bytes) out += alphabet[b & 31];
  return out;
};
