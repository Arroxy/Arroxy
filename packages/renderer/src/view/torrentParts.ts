// What a torrent's details show of its parts: which pieces are there, whom it
// found its peers by, and its trackers as a person edits them.
import type { Torrent } from "@/store";

export type Peer = NonNullable<Torrent["connected"]>[number];
export type Tracker = NonNullable<Torrent["trackers"]>[number];

/**
 * How much of each of `columns` equal stretches of the torrent is there, 0 to
 * 1: `have` holds a bit a piece, the first one highest, in base64.
 */
export const sharesOf = (have: string, count: number, columns: number): ReadonlyArray<number> => {
  const bytes = Uint8Array.from(atob(have), (c) => c.charCodeAt(0));
  const is = (i: number) => ((bytes[i >> 3] ?? 0) >> (7 - (i & 7))) & 1;
  return Array.from({ length: Math.min(columns, count) }, (_, c, n = Math.min(columns, count)) => {
    const from = Math.floor((c * count) / n);
    const to = Math.max(from + 1, Math.floor(((c + 1) * count) / n));
    let there = 0;
    for (let i = from; i < to; i++) there += is(i);
    return there / (to - from);
  });
};

/** The trackers as text: one a line, an empty line before each next tier. */
export const textOfTrackers = (ts: ReadonlyArray<Pick<Tracker, "url" | "tier">>): string =>
  [...Map.groupBy(ts, (t) => t.tier)]
    .sort(([a], [b]) => a - b)
    .map(([, its]) => its.map((t) => t.url).join("\n"))
    .join("\n\n");
/** What such a text says, each address once, where it stands first. */
export const trackersOfText = (text: string) => {
  const seen = new Set<string>();
  return text
    .split(/\n\s*\n/)
    .map((tier) => tier.split("\n").map((l) => l.trim()))
    .map((tier) => tier.filter((url) => url !== "" && !seen.has(url) && seen.add(url)))
    .filter((tier) => tier.length > 0)
    .flatMap((tier, n) => tier.map((url) => ({ url, tier: n })));
};
type Listed = Pick<Tracker, "url" | "tier">;
/**
 * The trackers once a person has made `to` of `from`, where the torrent has `now`:
 * what somebody else added meanwhile stays, and what they took away stays away.
 */
export const trackersNow = (
  from: ReadonlyArray<Listed>,
  to: ReadonlyArray<Listed>,
  now: ReadonlyArray<Listed>,
): ReadonlyArray<Listed> => {
  const urls = (ts: ReadonlyArray<Listed>) => new Set(ts.map((t) => t.url));
  const [had, said, has] = [urls(from), urls(to), urls(now)];
  const last = to.reduce((most, t) => Math.max(most, t.tier), -1);
  return [
    ...to.filter((t) => !had.has(t.url) || has.has(t.url)),
    ...now
      .filter((t) => !had.has(t.url) && !said.has(t.url))
      .map(({ url }) => ({ url, tier: last + 1 })),
  ];
};

// At home or on this computer, where no tracker a torrent names may lead: by number, and by name.
const homeNumber = /^(?:0|10|127|169\.254|192\.168|172\.(?:1[6-9]|2\d|3[01]))\./;
const homeName = /^[^.]*$|\.(?:localhost|local|lan|home|internal|intranet|corp|home\.arpa)$/;
/** Whether the core may take a line as a tracker's address; it alone says for sure (engine, `trackerOf`). */
export const isTrackerLine = (line: string): boolean => {
  const scheme = /^(?:https?|udp):/i.exec(line)?.[0];
  if (scheme === undefined || /[\s,\\]/.test(line)) return false;
  // `URL` reads no host under a scheme it doesn't know.
  const udp = scheme.toLowerCase() === "udp:";
  const url = URL.parse(udp ? `ftp:${line.slice(scheme.length)}` : line);
  if (url === null || (udp && url.port === "")) return false;
  const host = url.hostname.toLowerCase();
  if (host.startsWith("[")) return true;
  return /^[\d.]+$/.test(host) ? !homeNumber.test(host) : !homeName.test(host);
};
/** Whether a line is `address:port`, one of version 6 in brackets. */
export const isPeerLine = (line: string): boolean => {
  const [, address = "", port = ""] =
    /^(\[[\da-f:.]+\]|(?:\d{1,3}\.){3}\d{1,3}):(\d{1,5})$/i.exec(line) ?? [];
  return URL.canParse(`http://${address}`) && address !== "" && +port > 0 && +port < 65536;
};
// More of a wrong line than this says no more about it.
const SHOWN = 80;
/** The first line of a text that `is` refuses, with its number; one that was there before (`had`) is the core's. */
export const wrongLine = (text: string, is: (line: string) => boolean, had = "") => {
  const before = new Set(linesOf(had));
  const lines = text.split("\n").map((l) => l.trim());
  const at = lines.findIndex((l) => l !== "" && !before.has(l) && !is(l));
  if (at < 0) return undefined;
  const line = lines[at]!;
  return { line: at + 1, text: line.length > SHOWN ? `${line.slice(0, SHOWN)}…` : line };
};
/** The lines of a text that say something. */
export const linesOf = (text: string) =>
  text
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l !== "");

/** The letters on a peer that have words here; each app that shows them uses the same. */
export const letters = [
  "D",
  "d",
  "U",
  "u",
  "K",
  "?",
  "O",
  "S",
  "I",
  "E",
  "e",
  "P",
  "X",
  "H",
  "L",
] as const;
/** The words' key of a letter: a key tells no case apart where a file system doesn't. */
export const letterKey = (l: (typeof letters)[number]) =>
  (
    {
      D: "sends",
      d: "waits",
      U: "gets",
      u: "asks",
      K: "offers",
      "?": "needsNone",
      O: "tried",
      S: "silent",
      I: "came",
      E: "encrypted",
      e: "helloEncrypted",
      P: "utp",
      X: "exchange",
      H: "dht",
      L: "home",
    } as const
  )[l];

// Whether a tracker's address may hold a key of the person's own: anything but the plain
// path trackers have, a name to sign in with, or a server named by chance.
const holdsKey = (url: string): boolean => {
  if (!URL.canParse(url)) return true;
  const { username, password, search, hash, hostname, pathname } = new URL(url);
  return (
    username + password + search + hash !== "" ||
    !/^\/?(?:announce(?:\.php)?\/?)?$/i.test(pathname) ||
    (!hostname.startsWith("[") &&
      hostname.split(".").some((word) => /^(?!xn--)[a-z0-9]{16,}$/i.test(word) && /\d/.test(word)))
  );
};

/**
 * The magnet link of `t`, read whole: what somebody needs to find those who have it.  None for
 * a private one, whose trackers know the person by a key in their address.
 */
export const magnetOf = (t: Torrent): string | undefined => {
  if (t.private) return undefined;
  const { v1, v2 } = t.hashes;
  const parts = [
    ...(v1 === undefined ? [] : [`xt=urn:btih:${v1}`]),
    ...(v2 === undefined ? [] : [`xt=urn:btmh:1220${v2}`]),
    // Its own name: what the person calls it is theirs.
    `dn=${encodeURIComponent(t.ownName ?? t.message)}`,
    // Whether it is private is known once its files are; until then any of them may be its own.
    ...(t.size === undefined ? [] : (t.trackers ?? []))
      .filter((of) => !holdsKey(of.url))
      .map((of) => `tr=${encodeURIComponent(of.url)}`),
  ];
  return `magnet:?${parts.join("&")}`;
};
