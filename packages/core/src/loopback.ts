// The daemon's loopback WebSocket: how a browser, the app's window above
// all, reaches the daemon (ARCHITECTURE.md, Security, "A browser runs the
// same handshake over a WebSocket on loopback").  It hands each connection
// it opens on as a byte stream.

import * as http from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { Duplex } from "node:stream";
import * as NodeWS from "@effect/platform-node/NodeWS";
import { Effect } from "effect";
import { LOOPBACK_HOST, RENDERER_ORIGIN } from "@arroxy/contract/handshake";

// The largest message a connection takes, a contract call's included; a
// larger one closes it.  `ws` holds a whole message before the handshake
// reads it, so with the daemon's cap on connections still proving
// themselves, this bounds what a stranger can make it hold.
export const MAX_MESSAGE = 8 * 1024 * 1024;

// Only the renderer's page, reaching this start's port by a loopback name:
// no other page, no client that sends no origin, and no DNS rebinding of
// another name to 127.0.0.1.
const fromRenderer = (origin: string | undefined, host: string | undefined, port: number) =>
  origin === RENDERER_ORIGIN && isLoopbackHost(host, port);

/** Whether a `Host` header names this start's loopback server by a loopback name. */
export const isLoopbackHost = (host: string | undefined, port: number) =>
  [`${LOOPBACK_HOST}:${port}`, `localhost:${port}`].includes(host?.toLowerCase() ?? "");

export interface Loopback {
  readonly port: number;
  // Stops listening and cuts every connection, proved or not.
  readonly close: () => void;
}

/**
 * Listens on loopback, handing each accepted connection to `serve`; an
 * error once it listens goes to `onError`, never ends the daemon.
 */
export const listenLoopback = (
  serve: (conn: Duplex) => void,
  onError: (e: Error) => void,
  // Answers a plain HTTP request, as the playback's media; false: it is not
  // this handler's, and the server answers it as it answers any page.
  request: (req: IncomingMessage, res: ServerResponse) => boolean = () => false,
): Effect.Effect<Loopback, unknown> =>
  Effect.callback<Loopback, unknown>((resume) => {
    let port = 0;
    const server = http.createServer((req, res) => {
      if (request(req, res)) return;
      res.writeHead(426, { "Content-Type": "text/plain" }).end("Upgrade Required");
    });
    const wss = new NodeWS.WebSocketServer({
      server,
      maxPayload: MAX_MESSAGE,
      verifyClient: ({ origin, req }: { origin: string; req: IncomingMessage }) =>
        port !== 0 && fromRenderer(origin, req.headers.host, port),
    });
    const close = () => {
      wss.close();
      for (const ws of wss.clients) ws.terminate();
      server.close();
      server.closeAllConnections();
    };
    const failed = (e: Error) => {
      close();
      resume(Effect.fail(e));
    };
    // A server's error reaches its WebSocketServer's listeners.
    wss.once("error", failed);
    server.once("listening", () => {
      wss.off("error", failed);
      wss.on("error", onError);
      port = (server.address() as AddressInfo).port;
      resume(Effect.succeed({ port, close }));
    });
    server.listen(0, LOOPBACK_HOST);
    wss.on("connection", (ws) => serve(NodeWS.createWebSocketStream(ws)));
  });
