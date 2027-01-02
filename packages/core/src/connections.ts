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

import * as diagnostics from "node:diagnostics_channel";
import type { ClientHttp2Session, ClientHttp2Stream } from "node:http2";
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

// The pings are this module's own: undici's end a connection as soon as one is
// unanswered when the next is due, though on a slow line its answer waits
// behind data that still comes.  Undici tells nobody of its session, so that is
// met at its first request, by the socket under it, marked with how often.
const PINGED: unique symbol = Symbol("pinged");
type Marked = { [PINGED]?: number };
const pinging = new WeakSet<ClientHttp2Session>();
diagnostics.subscribe("http2.client.stream.created", (message) => {
  const session = (message as { readonly stream: ClientHttp2Stream }).stream.session as
    | ClientHttp2Session
    | undefined;
  const every = (session?.socket as Marked | undefined)?.[PINGED];
  if (session === undefined || every === undefined || pinging.has(session)) return;
  pinging.add(session);
  const ping = setInterval(() => {
    if (!session.closed && !session.destroyed) session.ping(() => {});
  }, every);
  ping.unref();
  session.once("close", () => clearInterval(ping));
});

const closeOnceDead = (socket: net.Socket, looks: Looks) => {
  // None through a proxy's tunnel that doesn't tell it, or one the OS lists
  // otherwise: such a connection is told by its silence alone.
  const address = socket.localAddress;
  const placed = address !== undefined && looks.addresses()?.has(address) === true;
  const pinged = socket instanceof tls.TLSSocket && socket.alpnProtocol === "h2";
  if (pinged) (socket as Marked)[PINGED] = looks.ping;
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

// The time above is soon past a broken address, but on a line that takes longer
// to connect it drops the one that works, and an IPv6 address that can't be
// reached is all that is left.  So where a name's addresses failed and time ran
// out on one, they are tried once more with this much each.
const SLOW_LINE = 5_000;
// One failed connection's error, or that of several addresses, which has the code
// of the first alone.
type Failed = { readonly code?: unknown; readonly errors?: ReadonlyArray<Failed> };
const ranOut = ({ cause }: Error): boolean => {
  const failed = cause as Failed | undefined;
  return [failed, ...(failed?.errors ?? [])].some((e) => e?.code === "ETIMEDOUT");
};
const connector = (
  options: Undici.buildConnector.BuildOptions,
): Undici.buildConnector.connector => {
  const quick = Undici.buildConnector(options);
  const patient = Undici.buildConnector({
    ...options,
    autoSelectFamilyAttemptTimeout: SLOW_LINE,
  });
  return (to, done) =>
    quick(to, (...got) => {
      if (got[0] !== null && ranOut(got[0])) patient(to, done);
      else done(...got);
    });
};

/**
 * The options that have an undici agent, a proxy's included, close its dead
 * connections, and connect on a slow line too.
 */
export const closingDead = (looks: Looks = LOOKS) => ({
  factory: (origin: string | URL, given: object): Undici.Dispatcher => {
    const o = given as Undici.Pool.Options;
    const connect =
      typeof o.connect === "function"
        ? o.connect
        : connector({
            ...o.connect,
            ...(o.allowH2 === undefined ? {} : { allowH2: o.allowH2 }),
          });
    return new Undici.Pool(origin, {
      ...o,
      h2Options: { pingInterval: 0 },
      connect: (to: Undici.buildConnector.Options, done: Undici.buildConnector.Callback) =>
        connect(to, (...got) => {
          // A failed connect gives its error alone, whatever the types say.
          if (got[0] === null) closeOnceDead(got[1], looks);
          done(...got);
        }),
    });
  },
});
