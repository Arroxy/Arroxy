// The page a file came from, in the field players and tag editors show as its
// URL, beside its comment, which holds it in every container.
//
// - FLAC, Ogg and Opus: the comment `URL`, which FFmpeg writes and reads.
// - MP3: a WXXX frame with no description, which TagLib's players name `URL`
//   and Mp3tag `WWW`.  FFmpeg neither writes nor reads one: it writes the
//   link as a TXXX frame described `URL`, which `asLinkFrame` makes a WXXX
//   one, and loses the one a file has, which `linkIn` reads.
// - The rest have no such field: they hold the comment alone.

import { Effect } from "effect";
import type { Container } from "@arroxy/engine/processor";
import type { Patch } from "./artists-tag.ts";
import { findFrame, latin1, type Read, reframe } from "./id3-frame.ts";

/** FFmpeg's key for the link in a container `holdsLink` says yes to. */
export const LINK_TAG = "URL";
export const holdsLink = (c: Container): boolean =>
  c === "flac" || c === "ogg" || c === "opus" || c === "mp3";

/** `v` where it is a link and nothing else. */
export const asLink = (v: string | undefined): string | undefined =>
  v !== undefined && /^https?:\/\/\S+$/i.test(v) ? v : undefined;

/** `link` in ASCII alone, all a URL frame can hold. */
export const plainLink = (link: string): string =>
  link.toWellFormed().replace(/[^\x21-\x7e]+/gu, (x) => encodeURIComponent(x));

// A described frame's description and, still in bytes, what follows it.  In
// UTF-16 (encodings 1 and 2) a description ends with two zeros.
const described = (body: Uint8Array) => {
  const wide = body[0] === 1 || body[0] === 2;
  const step = wide ? 2 : 1;
  let to = 1;
  while (to < body.length && (body[to] !== 0 || (wide && body[to + 1] !== 0))) to += step;
  const bytes = body.subarray(1, to);
  return {
    // Only ever compared with ASCII, so UTF-16's marks and zeros go.
    description: latin1.decode(wide ? bytes.filter((x) => x > 0 && x < 0xfe) : bytes),
    rest: body.subarray(to + step),
  };
};
// The link in a frame with no description, or described as one, as TagLib
// reads it.  An end mark may follow the link.
const linkOf = (body: Uint8Array): string | undefined => {
  const { description, rest } = described(body);
  return /^(?:url)?$/i.test(description)
    ? asLink(latin1.decode(rest).replace(/\0.*$/s, ""))
    : undefined;
};

/**
 * What to write over an MP3 FFmpeg made, whose bytes `read` gives, so the link
 * it wrote under `LINK_TAG` is the file's URL; undefined where it holds none.
 */
export const asLinkFrame = <E>(read: Read<E>): Effect.Effect<Patch | undefined, E> =>
  reframe(read, "WXXX", (body) => {
    // UTF-8 or Latin-1 here, a link in ASCII being the same in both.
    if (body[0] !== 0 && body[0] !== 3) return undefined;
    if (described(body).description === "") return undefined;
    const link = linkOf(body);
    return link === undefined || link !== plainLink(link)
      ? undefined
      : Uint8Array.from([0, 0, ...new TextEncoder().encode(link)]);
  });

/** The link in an MP3's URL frame, `read` giving its bytes; undefined where it has none. */
export const linkIn = <E>(read: Read<E>): Effect.Effect<string | undefined, E> =>
  Effect.map(findFrame(read, "WXXX", linkOf), (f) => f?.picked);
