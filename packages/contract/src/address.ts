// Which words are the address of a page, typed without its scheme, and which
// are only words: the one rule the client that picks links out of a text and
// the core that offers to search for a text without one both go by.

import { topLevelDomains } from "./tlds.ts";

// A host and maybe its port, with no scheme, as an address bar shows it, in
// any script: "site.com", "site.test:8080", "новини.укр".  A label's letters
// may carry combining marks, as Devanagari's and Thai's vowel signs do.
export const host = String.raw`[\p{L}\p{N}][\p{L}\p{M}\p{N}-]*(?:\.[\p{L}\p{N}][\p{L}\p{M}\p{N}-]*)*\.\p{L}[\p{L}\p{M}]+(?::\d{1,5})?`;
const bare = new RegExp(String.raw`^(?:(?=www\.)${host}(?:\/\S*)?|${host}\/\S*)$`, "iu");

// The names a home or office network gives its own computers, and Tor's,
// which IANA's list leaves out.
const localDomains = new Set([
  "corp",
  "home",
  "internal",
  "intranet",
  "lan",
  "local",
  "localdomain",
  "localhost",
  "onion",
  "private",
  "test",
]);

/**
 * Whether a word with no scheme is an address: `www.` or a port says so,
 * else its host ends in a domain there is, since text has dots and slashes
 * too: "St.Louis/MO", "вул.Шевченка/5", "My.Videos/clip.mp4".  A port no
 * computer has makes it none, since no browser opens it.
 */
export const isAddress = (word: string) => {
  if (!bare.test(word)) return false;
  const [name = "", port] = word.split("/", 1)[0]!.split(":");
  if (port !== undefined) return Number(port) <= 65535;
  const top = name
    .slice(name.lastIndexOf(".") + 1)
    .normalize("NFC")
    .toLowerCase();
  return /^www\./i.test(name) || topLevelDomains.has(top) || localDomains.has(top);
};
