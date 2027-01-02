// The core's own connections, closed once they are dead: a VPN switched,
// another Wi-Fi or a router that dropped them leaves a connection open that
// nothing will ever answer on, and the OS keeps it for many minutes.  Over
// HTTP/2 all requests to a host share one, so until it closes each new one
// waits on it too.
//
// What tells a dead connection from a slow host is the connection, never how
// long a request takes: a host that is slow to answer still answers a ping.
// - Its own address has left the computer, as after another Wi-Fi or a VPN
//   turned off: it closes within seconds.  Node has no event for that.
// - Over HTTP/2, pings go out and no byte comes for `silent`: it closes then,
//   about as soon as a playing video runs out of what it holds.  Bytes count
//   once decrypted, up to 16 KB at a time, so a line slower than some 1.6 KB
//   a second may be taken for a dead one.  Over HTTP/1.1 nothing can be asked
//   beside the request, which has the connection to itself.
//   A connection that died with requests still filling its send buffer sends
//   no pings, so it is left to the limit on each request (`SITE_SILENCE`).
//
// Requests under way on a connection closed so fail with a `DeadConnection`
// among their causes (`diedUnder`); those not sent yet go out on a new one.

import * as net from "node:net";
import * as os from "node:os";
import * as tls from "node:tls";
import Undici from "@effect/platform-node/Undici";

// How long each address of a host with several may take to connect before the
// next one is tried, for every connection the core opens.  Node gives each 250
// ms and only the last one longer: where that is an IPv6 address this computer
// can't reach, a far host, a lost packet or a core busy just as it connects
// loses a host that answers.  2 s leave room for a first packet lost and sent
// again after one, and for a route's check of 5 s (routes.ts).  The price: a
// first address nothing answers on holds each new connection that long.
net.setDefaultAutoSelectFamilyAttemptTimeout(2000);

/** How connections are looked at, in ms, which tests shorten. */
export interface Looks {
  readonly every: number;
  readonly ping: number;
  /** Several pings long: on a poor line a few in a row are lost. */
  readonly silent: number;
  /** The computer's addresses now; none when the OS doesn't say. */
  readonly addresses: () => ReadonlySet<string> | undefined;
}
// The looks in a row an address must be missing in: a cable or Wi-Fi that
// drops out for a moment hides one that comes back, its connections alive.
const GONE = 3;
const LOOKS: Looks = {
  every: 1000,
  ping: 3000,
  silent: 10_000,
  addresses: () => {
    try {
      return new Set(
        Object.values(os.networkInterfaces()).flatMap((i) => (i ?? []).map((a) => a.address)),
      );
    } catch {
      return undefined; // as in a sandbox that blocks the call
    }
  },
};

export class DeadConnection extends Error {
  override readonly name = "DeadConnection";
}

/** Whether an error comes of a connection this module closed. */
export const diedUnder = (e: unknown): boolean => {
  for (let at = e, depth = 0; at instanceof Error && depth < 8; at = at.cause, depth++)
    if (at instanceof DeadConnection) return true;
  return false;
};

const closeOnceDead = (socket: net.Socket, looks: Looks) => {
  // None through a proxy's tunnel that doesn't tell it, or one the OS lists
  // otherwise: such a connection is told by its silence alone.
  const address = socket.localAddress;
  const placed = address !== undefined && looks.addresses()?.has(address) === true;
  const pinged = socket instanceof tls.TLSSocket && socket.alpnProtocol === "h2";
  let missing = 0;
  let read = socket.bytesRead;
  let written = socket.bytesWritten;
  let asked = 0; // since a ping last went out
  let silent = 0; // since a byte came, while pings go out
  // Both are counted in looks, so a computer's sleep is no silence.
  const look = setInterval(() => {
    missing = placed && looks.addresses()?.has(address) === false ? missing + 1 : 0;
    if (missing === GONE) return void socket.destroy(new DeadConnection("its network is gone"));
    if (!pinged) return;
    // A host that says it takes no more requests is pinged no more, and still
    // finishes those it has.
    asked = socket.bytesWritten === written ? asked + looks.every : 0;
    written = socket.bytesWritten;
    silent = socket.bytesRead === read && asked <= 2 * looks.ping ? silent + looks.every : 0;
    read = socket.bytesRead;
    if (silent >= looks.silent)
      socket.destroy(new DeadConnection(`no byte for ${looks.silent / 1000} s`));
  }, looks.every);
  look.unref();
  socket.once("close", () => clearInterval(look));
};

/**
 * The options that have an undici agent, a proxy's included, close its dead
 * connections.
 */
export const closingDead = (looks: Looks = LOOKS) => ({
  factory: (origin: string | URL, given: object): Undici.Dispatcher => {
    const o = given as Undici.Pool.Options;
    const connect =
      typeof o.connect === "function"
        ? o.connect
        : Undici.buildConnector({
            ...o.connect,
            ...(o.allowH2 === undefined ? {} : { allowH2: o.allowH2 }),
          });
    return new Undici.Pool(origin, {
      ...o,
      h2Options: { pingInterval: looks.ping },
      connect: (to: Undici.buildConnector.Options, done: Undici.buildConnector.Callback) =>
        connect(to, (...got) => {
          // A failed connect gives its error alone, whatever the types say.
          if (got[0] === null) closeOnceDead(got[1], looks);
          done(...got);
        }),
    });
  },
});

// Where only this computer or the one at the other end of a cable answers.
const near = /^(?:127\.|169\.254\.|::1$|fe[89ab])/i;
// Those the system makes for virtual computers and containers, which reach only
// them.  `bridge0` joins a Mac's own sockets, so it isn't one.
const inside =
  /^(?:bridge\d{3}|vmenet\d+|docker\d+|br-[\da-f]{12}|veth[\da-f]+|virbr\d+|vnet\d+|vEthernet \((?:WSL.*|Default Switch)\))$/;
/**
 * The network connections the computer has now, by the system's names for them,
 * such as `en0`, `utun4` or `Ethernet 2`: those that lead anywhere.
 */
export const connectionNames = (all = os.networkInterfaces): ReadonlyArray<string> => {
  try {
    return Object.entries(all())
      .filter(
        ([name, its]) =>
          !inside.test(name) && its?.some((a) => !a.internal && !near.test(a.address)),
      )
      .map(([name]) => name);
  } catch {
    return []; // as in a sandbox that blocks the call
  }
};
