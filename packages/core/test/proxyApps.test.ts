import * as net from "node:net";
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { proxyApps } from "../src/proxyApps.ts";
import { readProxyAddress } from "../src/proxyAddress.ts";

// A program on a free port of this computer, until the test ends; `serve`
// has each connection to it.
const program = (serve: (socket: net.Socket) => void) =>
  Effect.acquireRelease(
    Effect.callback<{ readonly port: number; readonly close: () => void }>((resume) => {
      const open = new Set<net.Socket>();
      const server = net.createServer((socket) => {
        open.add(socket);
        socket.on("error", () => undefined);
        serve(socket);
      });
      server.listen(0, "127.0.0.1", () =>
        resume(
          Effect.succeed({
            port: (server.address() as net.AddressInfo).port,
            close: () => {
              for (const s of open) s.destroy();
              server.close();
            },
          }),
        ),
      );
    }),
    (p) => Effect.sync(p.close),
  );
// A SOCKS5 server's answer (RFC 1928, section 3): its version, then the way to
// sign in it takes, 0 for none, 2 for a password, 255 for none of those asked.
const socks = (way: number, heard?: (bytes: Buffer) => void) =>
  program((s) =>
    s.once("data", (bytes) => {
      heard?.(bytes);
      s.write(Uint8Array.of(5, way));
    }),
  );

it.live(
  "a proxy app is found by its own answer alone: not a web server, a proxy that wants a password, a program that says nothing or a port nobody listens on, and it is told of no site",
  () =>
    Effect.gen(function* () {
      const heard: Array<Buffer> = [];
      const app = yield* socks(0, (bytes) => heard.push(bytes));
      const slow = yield* program((s) =>
        s.once("data", () => {
          s.write(Uint8Array.of(5));
          setImmediate(() => s.write(Uint8Array.of(0)));
        }),
      );
      const others = yield* Effect.all([
        socks(2),
        socks(255),
        program((s) => s.once("data", () => s.end("HTTP/1.1 400 Bad Request\r\n\r\n"))),
        program(() => undefined),
        program((s) => s.destroy()),
      ]);
      const nobody = yield* Effect.scoped(Effect.map(socks(0), (p) => p.port));
      const found = yield* proxyApps([...others.map((p) => p.port), nobody, app.port, slow.port]);
      expect(found).toEqual([app, slow].map((p) => `socks5://127.0.0.1:${p.port}`));
      expect(readProxyAddress(found[0]!)).toMatchObject({ _tag: "usable", port: app.port });
      expect(Buffer.concat(heard)).toEqual(Buffer.of(5, 1, 0));
    }),
);
