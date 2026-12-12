// A SOCKS5 proxy for tests (RFC 1928, no sign-in, CONNECT only) that
// takes the target's name and resolves it itself, as a `socks5h` proxy
// does; with `via`, it reaches every target through that HTTP proxy's
// CONNECT, so a name only the fixture's deny proxy knows still works.

import { once } from "node:events";
import * as net from "node:net";
import type { AddressInfo } from "node:net";
import { Effect } from "effect";

// Reads exactly `n` bytes from `socket`, keeping what comes after for the
// next read.
const reader = (socket: net.Socket) => {
  let buffered = Buffer.alloc(0);
  let wake: (() => void) | undefined;
  socket.on("data", (c: Buffer) => {
    buffered = Buffer.concat([buffered, c]);
    wake?.();
  });
  const read = async (n: number): Promise<Buffer> => {
    while (buffered.length < n) await new Promise<void>((r) => (wake = r));
    const out = buffered.subarray(0, n);
    buffered = buffered.subarray(n);
    return out;
  };
  // What arrived past the last read, once the connection is handed on.
  const rest = () => {
    socket.removeAllListeners("data");
    return buffered;
  };
  return { read, rest };
};

const connectVia = async (via: string, host: string, port: number) => {
  const p = new URL(via);
  const up = net.connect({ host: p.hostname, port: Number(p.port) });
  await once(up, "connect");
  up.write(`CONNECT ${host}:${port} HTTP/1.1\r\nHost: ${host}:${port}\r\n\r\n`);
  const r = reader(up);
  let head = "";
  while (!head.endsWith("\r\n\r\n")) head += (await r.read(1)).toString("latin1");
  if (!/^HTTP\/1\.[01] 200/.test(head)) throw new Error(head.split("\r\n")[0]);
  const extra = r.rest();
  if (extra.length > 0) up.unshift(extra);
  return up;
};

const serve = (via: string | undefined, targets: Array<string>) => async (client: net.Socket) => {
  const r = reader(client);
  const [, methods] = await r.read(2);
  await r.read(methods!);
  client.write(Buffer.from([5, 0]));
  const [, , , atyp] = await r.read(4);
  const host =
    atyp === 1
      ? [...(await r.read(4))].join(".")
      : atyp === 3
        ? (await r.read((await r.read(1))[0]!)).toString()
        : (await r.read(16)).toString("hex").replace(/(.{4})(?!$)/g, "$1:");
  const port = (await r.read(2)).readUInt16BE(0);
  targets.push(`${host}:${port}`);
  const up =
    via === undefined
      ? await (async () => {
          const s = net.connect({ host, port });
          await once(s, "connect");
          return s;
        })()
      : await connectVia(via, host, port);
  up.on("error", () => client.destroy());
  client.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]));
  const extra = r.rest();
  if (extra.length > 0) up.write(extra);
  client.pipe(up).pipe(client);
};

/** A SOCKS5 proxy on loopback until the scope ends: its port, and the targets it connected to. */
export const socksProxy = (via?: string) => {
  const targets: Array<string> = [];
  return Effect.acquireRelease(
    Effect.callback<net.Server>((resume) => {
      const s = net.createServer((client) => {
        client.on("error", () => client.destroy());
        serve(via, targets)(client).catch(() => client.destroy());
      });
      s.listen(0, "127.0.0.1", () => resume(Effect.succeed(s)));
    }),
    (s) => Effect.sync(() => s.close()),
  ).pipe(Effect.map((s) => ({ port: (s.address() as AddressInfo).port, targets })));
};
