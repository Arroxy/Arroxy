// Which addresses and names belong to this computer or a network around it, by
// how they are written and by where this computer is: no name is looked up here.

import { BlockList, isIP } from "node:net";

// The ranges Chromium counts as local or loopback
// (services/network/public/cpp/ip_address_space_util.cc), without those kept
// for documentation.  A `BlockList` checks an IPv4 address written as IPv6
// (`::ffff:127.0.0.1`) by its IPv4 ranges.
const local = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.168.0.0", 16],
] as const) {
  local.addSubnet(net, bits, "ipv4");
  // The same, as a network that translates IPv6 to IPv4 writes them (RFC 6052).
  local.addSubnet(`64:ff9b::${net}`, 96 + bits, "ipv6");
}
for (const [net, bits] of [
  ["::", 127],
  ["fc00::", 7],
  ["fe80::", 10],
  ["fec0::", 10],
] as const)
  local.addSubnet(net, bits, "ipv6");

/** Whether `ip`, an address without brackets, is in a local or loopback range. */
export const isLocalIp = (ip: string): boolean =>
  isIP(ip) !== 0 && local.check(ip, isIP(ip) === 6 ? "ipv6" : "ipv4");

/**
 * Whether no site on the internet can have this name: those kept for a home
 * or a company network (RFC 6762 with its appendix G, RFC 8375, ICANN's
 * `.internal`), and one with no dot, as a router's or a player's.
 */
export const isHomeName = (host: string): boolean =>
  /^[^.:]+\.?$|\.(local|localhost|lan|home\.arpa|internal|localdomain|home|corp|intranet|private)\.?$/.test(
    host,
  );

/**
 * Whether `hostname`, as a parsed `URL` gives it, is by its own writing this
 * computer or a device around it.  A public name that leads to one passes.
 */
export const isLocalHost = (hostname: string): boolean =>
  isLocalIp(hostname.replace(/^\[|\]$/g, "")) || isHomeName(hostname);

// Where VPN apps make up an address for every name, so a name that leads there
// is public: the half of `fc00::/7` no device is given an address from (RFC
// 4193), as sing-box does, and the range mihomo's documentation sets.
const madeUp = new BlockList();
madeUp.addSubnet("fc00::", 8, "ipv6");
madeUp.addSubnet("fdfe:dcba:9876::", 48, "ipv6");

// The public IPv6 addresses (`2000::/3`).
const global6 = new BlockList();
global6.addSubnet("2000::", 3, "ipv6");

/** Whether a VPN app made this address up for a name. */
export const isMadeUp = (ip: string): boolean => isIP(ip) === 6 && madeUp.check(ip, "ipv6");

/** Whose an address is: this computer's or a network's around it, or anyone's. */
export type Side = "local" | "public";

const within = (list: BlockList, ip: string): boolean =>
  list.check(ip, isIP(ip) === 6 ? "ipv6" : "ipv4");

// How long a reading of this computer's addresses is used, since a page asks
// for many files at once.
const ownFreshMs = 2_000;

/**
 * The side of addresses, by the ranges above and by where this computer is: `own`
 * gives the addresses it has now, and may fail.
 * Its own addresses are local, and so are those that share the first 64 bits
 * with one of its public IPv6 addresses, a home network's size: there each
 * device has a public address too, beside its private ones.
 */
export const sidesAround = (own: () => ReadonlyArray<string>) => {
  let here = new BlockList();
  let beside = new BlockList();
  let readAt = -Infinity;
  let was: string | undefined;
  let place = 0;
  const read = () => {
    if (performance.now() - readAt < ownFreshMs) return;
    readAt = performance.now();
    here = new BlockList();
    beside = new BlockList();
    try {
      const addresses = own();
      for (const ip of addresses) {
        const v6 = isIP(ip) === 6;
        here.addAddress(ip, v6 ? "ipv6" : "ipv4");
        // Only the public ones: the network of `::1` holds every IPv4 address,
        // which a `BlockList` checks as `::ffff:0:0/96`.
        if (v6 && within(global6, ip)) beside.addSubnet(ip, 64, "ipv6");
      }
      const now = [...addresses].sort().join();
      if (was !== undefined && was !== now) place++;
      was = now;
    } catch (e) {
      console.error("This computer's addresses:", e);
    }
  };

  // Where this computer is: a number that grows when its addresses change.
  const placeNow = (): number => {
    read();
    return place;
  };

  // The side of an address a name leads to.
  const sideOf = (ip: string): Side => {
    const bare = ip.replace(/%.*$/, "");
    read();
    if (within(here, bare)) return "local";
    if (within(madeUp, bare)) return "public";
    return isLocalIp(bare) || (isIP(bare) === 6 && within(beside, bare)) ? "local" : "public";
  };

  // The side an address says itself, none for a name.  `URL` writes every
  // spelling of a number (`0x7f.1`, `2130706433`) the one way.
  const written = (host: string): Side | undefined => {
    if (/(^|\.)localhost\.?$/.test(host)) return "local";
    const bare = host.replace(/^\[|\]$/g, "");
    if (isIP(bare) === 0) return undefined;
    return isLocalIp(bare) ? "local" : sideOf(bare);
  };

  return { sideOf, written, placeNow };
};
