// The links a torrent comes with: a magnet link, and the trackers and web seeds
// that a link or a torrent file names.
//
// All of them are a stranger's, and the program asks each tracker and web seed as
// soon as it has one.  So those that lead to this computer or to its home network
// are left out: a link could otherwise have a router or a local app asked
// anything.  This goes by what the address says: a public name that leads home, or
// a tracker that sends the program on to there, is the program's to refuse
// (`swarm.ts`).
//
// Each comes out as one address in its plain form, so the program can't read
// another host out of it than was judged here.

import { BlockList, isIP } from "node:net";
import type { TorrentHashes, Tracker } from "./swarm.ts";

// Nobody's on the internet: this computer, home networks and what is set aside.
const HOME_4 = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 3],
] as const;
const home = new BlockList();
for (const [net, bits] of HOME_4) home.addSubnet(net, bits, "ipv4");
// On the internet only what begins with 2 or 3 is given out (RFC 4291).
const given = new BlockList();
given.addSubnet("2000::", 3, "ipv6");
// Of those, what holds an IPv4 address inside, which may be one at home.
const carries = new BlockList();
carries.addSubnet("2002::", 16, "ipv6");
carries.addSubnet("2001::", 32, "ipv6");
/** The same, as blocks of addresses. */
export const homeRanges: ReadonlyArray<string> = [
  ...HOME_4.map(([net, bits]) => `${net}/${bits}`),
  "::/3",
  "4000::/2",
  "8000::/1",
  "2002::/16",
  "2001::/32",
];

// As `URL` writes it: an IPv4 address in four parts, an IPv6 one in brackets.
const leadsHome = (host: string): boolean => {
  const address = host.replace(/^\[|\]$/g, "");
  switch (isIP(address)) {
    case 4:
      return home.check(address, "ipv4");
    case 6:
      return !given.check(address, "ipv6") || carries.check(address, "ipv6");
    default: {
      const name = address.replace(/\.$/, "").toLowerCase();
      return (
        !name.includes(".") ||
        /\.(?:localhost|local|lan|home|internal|intranet|corp|home\.arpa)$/.test(name)
      );
    }
  }
};

const LONGEST = 2048;
const plain = (text: string, schemes: RegExp): string | undefined => {
  const link = text.trim();
  const scheme = schemes.exec(link)?.[0].toLowerCase();
  // A comma or a break would make two of it in a list of them.
  if (scheme === undefined || link.length > LONGEST || /[\s,\\\p{Cc}]/u.test(link))
    return undefined;
  // `URL` reads hosts strictly only under a scheme it knows, and leaves out the
  // port that is that scheme's own, so one is put in that no tracker is at.
  const known = scheme === "udp:" ? "ftp:" : scheme;
  let url: URL;
  try {
    url = new URL(known + link.slice(scheme.length));
  } catch {
    return undefined;
  }
  if (url.hostname === "" || leadsHome(url.hostname)) return undefined;
  if (scheme === "udp:" && url.port === "") return undefined;
  url.hash = "";
  return scheme + url.href.slice(known.length);
};

/** A tracker's address, if it is one a stranger may name. */
export const trackerOf = (text: string): string | undefined => plain(text, /^(?:https?|udp):/i);
/** The same of a web seed. */
export const webSeedOf = (text: string): string | undefined => plain(text, /^https?:/i);

export interface Magnet {
  readonly hashes: TorrentHashes;
  readonly name?: string; // a stranger's text
  readonly trackers: ReadonlyArray<Tracker>;
  readonly webSeeds: ReadonlyArray<string>;
}

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const hexOf = (base32: string): string => {
  let bits = 0n;
  for (const c of base32.toUpperCase()) bits = (bits << 5n) | BigInt(BASE32.indexOf(c));
  return bits.toString(16).padStart(40, "0");
};
const MOST_TRACKERS = 200;
const MOST_SEEDS = 50;
// Of a whole link: room for as many trackers as are taken.
const LINK = 64 * 1024;

/**
 * What a magnet link says; undefined where it names no torrent, or two.
 * Addresses of people to start from are left out, as is which files it picks.
 */
export const readMagnet = (link: string): Magnet | undefined => {
  const text = link.trim();
  if (text.length > LINK || !/^magnet:\?/i.test(text)) return undefined;
  const asked = new URLSearchParams(text.slice(text.indexOf("?") + 1));
  const v1 = new Set<string>();
  const v2 = new Set<string>();
  const trackers = new Set<string>();
  const webSeeds = new Set<string>();
  let name: string | undefined;
  for (const [key, value] of asked) {
    // Some number those they have several of: `tr.1`.
    switch (key.toLowerCase().replace(/\.\d+$/, "")) {
      case "xt": {
        const one = /^urn:btih:(?:([0-9a-f]{40})|([a-z2-7]{32}))$/i.exec(value);
        if (one !== null) v1.add(one[1]?.toLowerCase() ?? hexOf(one[2]!));
        const two = /^urn:btmh:1220([0-9a-f]{64})$/i.exec(value);
        if (two !== null) v2.add(two[1]!.toLowerCase());
        break;
      }
      case "dn":
        name ??= value.slice(0, 1024);
        break;
      case "tr": {
        const url = trackerOf(value);
        if (url !== undefined && trackers.size < MOST_TRACKERS) trackers.add(url);
        break;
      }
      case "ws": {
        const url = webSeedOf(value);
        if (url !== undefined && webSeeds.size < MOST_SEEDS) webSeeds.add(url);
        break;
      }
    }
  }
  if (v1.size + v2.size === 0 || v1.size > 1 || v2.size > 1) return undefined;
  const [one] = v1;
  const [two] = v2;
  return {
    hashes: {
      ...(one === undefined ? {} : { v1: one }),
      ...(two === undefined ? {} : { v2: two }),
    },
    ...(name === undefined || name === "" ? {} : { name }),
    trackers: [...trackers].map((url, tier) => ({ url, tier })),
    webSeeds: [...webSeeds],
  };
};
