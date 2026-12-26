// Keeps a site open in Explore from this computer and the devices beside it.
// **A page gets something from a local address only when it came from one
// itself:** what a site's page asks of one is refused, without a question.  A
// page the person opens at a local address works, and gets its files.
//
// The address that answers decides, since a name's look-up here isn't shared
// with the request:
// - before a request goes (`refusesRequest`): an address written as a number,
//   `localhost`, a name only a home or a company network answers for, and a
//   name that leads to a local address where the request could do something
//   before its answer is seen: over plain http, over a socket, and over https
//   when it does more than read.  A name server slower than `waitMs` lets the
//   https one through;
// - at its answer (`refusesAnswer`): a local address, whatever its name.
//   **An origin keeps the side, local or public, that first answered for it
//   until the app ends;** an answer from the other is refused, the window's
//   own page included.  A page that asks for something while no answer told
//   its side, as one from the cache, a service worker or a proxy, is a site's.
//
// It covers the requests Electron's hooks show.  Behind a proxy the names are
// the proxy's to look up.
//
// Refused though harmless: a device's page in a frame with no origin of its
// own (sandboxed); and by name, until the app starts again, a device's page
// that came from the cache, a service worker or a proxy first, a server that
// is public in one place and local in another, and an http site a Wi-Fi's
// sign-in page answered for first; and what a company's page with a public name
// asks of a name only its network answers for.
//
// Plain Node: no Electron import.

import { BlockList, isIP } from "node:net";

/** What the guard asks of the session, whose look-ups and route the pages share. */
export interface Network {
  /** The addresses a name leads to; it may fail or take long. */
  readonly addresses: (host: string) => Promise<ReadonlyArray<string>>;
  /** Whether a request for this address goes out with no proxy between. */
  readonly direct: (url: string) => Promise<boolean>;
  /** The addresses this computer has now; it may fail. */
  readonly own: () => ReadonlyArray<string>;
}

/** What Electron tells of a request, as the guard needs it. */
export interface GuardedRequest {
  readonly url: string;
  readonly method: string;
  readonly resourceType: string;
  /** The origin of the page or worker that asks: `null` for one with no origin of its own, none for Arroxy's own requests. */
  readonly initiatorOrigin?: string | undefined;
}

/** The checks: each says whether the request is to be cancelled, and never fails. */
export interface LocalGuard {
  readonly refusesRequest: (r: GuardedRequest) => Promise<boolean>;
  /** `ip` is the address that answered.  Electron gives it, though its types don't say so; none for a socket. */
  readonly refusesAnswer: (r: GuardedRequest & { readonly ip?: string }) => Promise<boolean>;
}

/**
 * Whether these are the headers of a page a site has loaded ahead, unseen
 * (speculation rules).  Explore loads none, as a Chromium with preloading
 * switched off: only its headers tell one from a page the person opens.
 */
export const loadedAhead = (r: {
  readonly resourceType: string;
  readonly requestHeaders: Readonly<Record<string, string>>;
}): boolean =>
  r.resourceType === "mainFrame" &&
  Object.entries(r.requestHeaders).some(
    ([name, value]) => name.toLowerCase() === "sec-purpose" && value.startsWith("prefetch"),
  );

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

// Where VPN apps make up an address for every name, so a name that leads there
// is public: the half of `fc00::/7` no device is given an address from (RFC
// 4193), as sing-box does, and the range mihomo's documentation sets.
const madeUp = new BlockList();
madeUp.addSubnet("fc00::", 8, "ipv6");
madeUp.addSubnet("fdfe:dcba:9876::", 48, "ipv6");

// The public IPv6 addresses (`2000::/3`).
const global6 = new BlockList();
global6.addSubnet("2000::", 3, "ipv6");

type Side = "local" | "public";

// The names no site on the internet can have: those kept for a home or a
// company network (RFC 6762 with its appendix G, RFC 8375, ICANN's
// `.internal`), and one with no dot, as a router's or a player's.
const homeOnly = (host: string): boolean =>
  /^[^.:]+\.?$|\.(local|lan|home\.arpa|internal|localdomain|home|corp|intranet|private)\.?$/.test(
    host,
  );

// `ask`, whose calls for a key share the one still under way for it; one that
// ended is asked again.
const sharing = <T>(ask: (key: string) => Promise<T>) => {
  const underway = new Map<string, Promise<T>>();
  return (key: string): Promise<T> => {
    const mine =
      underway.get(key) ??
      (async () => ask(key))().finally(() => {
        underway.delete(key);
      });
    underway.set(key, mine);
    return mine;
  };
};

const within = (list: BlockList, ip: string): boolean =>
  list.check(ip, isIP(ip) === 6 ? "ipv6" : "ipv4");

// How long a reading of this computer's addresses is used, since a page asks
// for many files at once.
const ownFreshMs = 2_000;

/**
 * The side of addresses, by the ranges above and by where this computer is.
 * Its own addresses are local, and so are those that share the first 64 bits
 * with one of its public IPv6 addresses, a home network's size: there each
 * device has a public address too, beside its private ones.
 */
const sidesAround = (own: Network["own"]) => {
  let here = new BlockList();
  let beside = new BlockList();
  let readAt = -Infinity;
  const read = () => {
    if (performance.now() - readAt < ownFreshMs) return;
    readAt = performance.now();
    let addresses: ReadonlyArray<string> = [];
    try {
      addresses = own();
    } catch (e) {
      console.error("This computer's addresses:", e);
    }
    here = new BlockList();
    beside = new BlockList();
    for (const ip of addresses) {
      const v6 = isIP(ip) === 6;
      here.addAddress(ip, v6 ? "ipv6" : "ipv4");
      // Only the public ones: the network of `::1` holds every IPv4 address,
      // which a `BlockList` checks as `::ffff:0:0/96`.
      if (v6 && within(global6, ip)) beside.addSubnet(ip, 64, "ipv6");
    }
  };

  // The side of an address a name leads to.
  const sideOf = (ip: string): Side => {
    const bare = ip.replace(/%.*$/, "");
    read();
    if (within(here, bare)) return "local";
    if (within(madeUp, bare)) return "public";
    return within(local, bare) || (isIP(bare) === 6 && within(beside, bare)) ? "local" : "public";
  };

  // The side an address says itself, none for a name.  `URL` writes every
  // spelling of a number (`0x7f.1`, `2130706433`) the one way.
  const written = (host: string): Side | undefined => {
    if (/(^|\.)localhost\.?$/.test(host)) return "local";
    const bare = host.replace(/^\[|\]$/g, "");
    if (isIP(bare) === 0) return undefined;
    return within(local, bare) ? "local" : sideOf(bare);
  };

  return { sideOf, written };
};

/**
 * A guard for one session.  A request waits at most `waitMs` for a name's
 * look-up, since a name that doesn't resolve can take the system 14 seconds.
 * With none in time it goes on, as its answer is still checked, but a socket,
 * whose isn't, and an http request that does more than read are refused.
 */
export const localGuard = (network: Network, waitMs: number): LocalGuard => {
  // The side of each origin with a name, from its first answer in this run.
  const sides = new Map<string, Side>();
  const { sideOf, written } = sidesAround(network.own);

  // A page asks for many files at once, each of which needs its route.  A
  // proxy script is told only the origin of an https address, but the whole of
  // an http one.
  const route = sharing(network.direct);
  const direct = ({ protocol, origin, href }: URL) =>
    route(/^(https|wss):$/.test(protocol) ? `${origin}/` : href).catch(() => true);
  const addresses = sharing(network.addresses);

  const targetIsLocal = async (r: GuardedRequest): Promise<boolean> => {
    const url = new URL(r.url);
    const says = written(url.hostname);
    if (says !== undefined) return says === "local";
    const known = sides.get(url.origin);
    // Over https only a server with the name's certificate answers, so the
    // side it had stands, and a request that only reads is checked at its
    // answer: a look-up here would be a second one for nearly every request of
    // every site.
    const reads = r.method === "GET" || r.method === "HEAD";
    if (url.protocol === "https:" && (known === "public" || (known === undefined && reads)))
      return false;
    // Behind a proxy a look-up would tell the name to this computer's name server.
    if (!(await direct(url))) return false;
    if (known === "local") return true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<undefined>((done) => (timer = setTimeout(done, waitMs, undefined)));
    const found = await Promise.race([addresses(url.hostname).catch(() => undefined), late]);
    clearTimeout(timer);
    return found === undefined
      ? url.protocol.startsWith("ws") || (url.protocol === "http:" && !reads)
      : found.some((address) => sideOf(address) === "local");
  };

  const askerIsLocal = (origin: string): boolean => {
    if (origin === "null") return false;
    const says = written(new URL(origin).hostname);
    if (says !== undefined) return says === "local";
    // A page is up that no answer told the side of (above): a site's.
    if (!sides.has(origin)) sides.set(origin, "public");
    return sides.get(origin) === "local";
  };

  // Whether a site's page asks for something of its own, not for the window's
  // next page.
  const siteAsks = (r: GuardedRequest): boolean =>
    r.initiatorOrigin !== undefined &&
    !askerIsLocal(r.initiatorOrigin) &&
    r.resourceType !== "mainFrame";

  // Whether a page asks by a name only a home network answers for, with a name
  // of another kind itself.  A company's page asks its neighbours so, through a
  // proxy too: those go by the other checks.
  const asksHome = (r: GuardedRequest): boolean =>
    homeOnly(new URL(r.url).hostname) &&
    (r.initiatorOrigin === "null" || !homeOnly(new URL(r.initiatorOrigin ?? r.url).hostname));

  return {
    refusesRequest: async (r) =>
      /^(http|ws)s?:/.test(r.url) && siteAsks(r) && (asksHome(r) || (await targetIsLocal(r))),
    refusesAnswer: async (r) => {
      if (r.ip === undefined || r.ip === "") return false;
      const url = new URL(r.url);
      const { hostname, origin } = url;
      // What says its own side was checked before the request went.
      if (written(hostname) !== undefined) return false;
      const side = sideOf(r.ip);
      if (side === "public" && sides.get(origin) !== "local") {
        sides.set(origin, side);
        return false;
      }
      // Behind a proxy the address is the proxy's, often this computer's own.
      if (!(await direct(url))) return false;
      if ((sides.get(origin) ?? side) !== side || siteAsks(r)) return true;
      sides.set(origin, side);
      return false;
    },
  };
};
