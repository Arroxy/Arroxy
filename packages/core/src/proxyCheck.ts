// Whether a proxy lets Arroxy through its door, asked of the proxy alone: no
// site is named to it, and whatever the sites behind it do says nothing here.

import * as net from "node:net";
import * as tls from "node:tls";
import { Effect } from "effect";
import { readProxyAddress } from "./proxyAddress.ts";

/**
 * What a proxy answered:
 * - `down`: it takes no connection, or its address is none Arroxy can go out on.
 * - `refused`: it said itself that it wants an account, or another than its
 *   address has: an HTTP proxy's 407, SOCKS5's "no method accepted" or its
 *   sign-in's failure.
 * - `up`: it takes connections, and said neither.  So is one that closes the
 *   connection, stays silent or answers anything else, since that proves nothing
 *   about the account.
 */
export type ProxyState = "down" | "refused" | "up";

// Given up after this long: `down` before the connection is made, `up` after.
const WAIT = 5000;
// What an HTTP proxy is asked to connect to.  Some look at the account only of a
// real request, and refuse this computer's own names or an odd port before it, so
// it is HTTPS's port at a name that no one can own and no name server knows
// (`.invalid`, RFC 6761).
const NOWHERE = "proxy-check.invalid:443";
// The most read of an answer's first line.
const LINE = 1024;

/** Asks the proxy at `url` for one connection, signed in as its address says, and closes it. */
export const proxyState = (url: string): Effect.Effect<ProxyState> =>
  Effect.callback<ProxyState>((resume) => {
    const read = readProxyAddress(url);
    if (read._tag === "unusable") return resume(Effect.succeed("down"));
    const { host, port, account } = read;
    let connected = false;
    let got = Buffer.alloc(0);
    // At its own TLS a proxy's certificate is checked, so its account goes to no other.
    const socket =
      read.scheme === "https"
        ? tls.connect({
            host,
            port,
            ALPNProtocols: ["http/1.1"],
            ...(net.isIP(host) === 0 ? { servername: host } : {}),
          })
        : net.connect({ host, port });
    const done = (state: ProxyState) => {
      clearTimeout(late);
      socket.destroy();
      resume(Effect.succeed(state));
    };
    const ended = () => done(connected ? "up" : "down");
    const late = setTimeout(ended, WAIT);
    socket.once("connect", () => (connected = true));
    // One left to fail after `done` has no one to tell.
    socket.on("error", ended);
    socket.once("close", ended);

    const http = () => {
      const basic =
        account && Buffer.from(`${account.username}:${account.password}`).toString("base64");
      socket.write(
        `CONNECT ${NOWHERE} HTTP/1.1\r\nHost: ${NOWHERE}\r\n` +
          (basic === undefined ? "" : `Proxy-Authorization: Basic ${basic}\r\n`) +
          "\r\n",
      );
      socket.on("data", (bytes: Buffer) => {
        got = Buffer.concat([got, bytes]);
        const line = got.subarray(0, LINE).toString("latin1");
        if (line.includes("\n") || got.length >= LINE)
          done(/^HTTP\/1\.\d 407\b/.test(line) ? "refused" : "up");
      });
    };
    // SOCKS5's greeting offers what the address has, then its sign-in (RFC 1928, 1929).
    const socks = () => {
      const user = Buffer.from(account?.username ?? "");
      const pass = Buffer.from(account?.password ?? "");
      // Longer than its sign-in can hold: no request gets as far as being refused.
      if (user.length > 255 || pass.length > 255) return done("up");
      socket.write(Buffer.from(account ? [5, 2, 2, 0] : [5, 1, 0]));
      let signing = false;
      socket.on("data", (bytes: Buffer) => {
        got = Buffer.concat([got, bytes]);
        if (got.length < 2) return;
        const [version, said] = got;
        if (signing) return done(version === 1 && said !== 0 ? "refused" : "up");
        if (version !== 5 || said !== 2 || !account)
          return done(version === 5 && said === 0xff ? "refused" : "up");
        signing = true;
        got = Buffer.alloc(0);
        socket.write(
          Buffer.concat([Buffer.from([1, user.length]), user, Buffer.from([pass.length]), pass]),
        );
      });
    };
    socket.once(
      read.scheme === "https" ? "secureConnect" : "connect",
      read.scheme === "socks5" ? socks : http,
    );
    return Effect.sync(() => {
      clearTimeout(late);
      socket.destroy();
    });
  });
