// A frame channel over the daemon's loopback WebSocket (ARCHITECTURE.md,
// Security, "A browser runs the same handshake over a WebSocket on
// loopback"): how a browser reaches the daemon, the renderer in the app's
// window above all, with the shell's prover.  Browser-safe: it uses only
// the platform's `WebSocket`.
//
// The WebSocket carries the same bytes as the local socket: the
// handshake's frames as lines, then effect/rpc's.  Every message's bytes
// join one stream, however the daemon split them into messages.

import { Effect, type Scope } from "effect";
import { Socket } from "effect/socket";
import { LOOPBACK_HOST } from "@arroxy/contract/handshake";
import { frameLine, lineReader, MAX_FRAME_LINE } from "@arroxy/contract/proof";
import { ConnectError, type FrameChannel, lineTooLong } from "./session.ts";

/**
 * Where a window reaches its daemon now: the loopback WebSocket's URL;
 * `hung` when the daemon took the connection and never proved itself; or
 * undefined when none answers or it serves no loopback.
 */
export type Endpoint = string | { readonly _tag: "hung" } | undefined;

/** The daemon's loopback endpoint for the port its hello names. */
export const loopbackUrl = (port: number) => `ws://${LOOPBACK_HOST}:${port}`;

/**
 * A connection to the loopback WebSocket at `url`, for the scope.  `open`
 * makes the socket: the platform's by default; a Node client that isn't a
 * page, such as a test, passes one that sends the renderer's `Origin`.
 */
export const webSocketChannel = (
  url: string,
  open: (url: string) => WebSocket = (u) => new WebSocket(u),
): Effect.Effect<FrameChannel, ConnectError, Scope.Scope> =>
  Effect.gen(function* () {
    // Interruptible while it opens, so the handshake's time ends the wait
    // for an upgrade a hung daemon's socket took and never answers; the
    // interrupted open closes its own socket.
    const ws = yield* Effect.acquireRelease(
      Effect.callback<WebSocket, ConnectError>((resume) => {
        let s: WebSocket;
        try {
          s = open(url);
        } catch (e) {
          return resume(Effect.fail(new ConnectError({ code: "unreachable", message: String(e) })));
        }
        s.binaryType = "arraybuffer";
        const opened = () => {
          s.removeEventListener("error", failed);
          resume(Effect.succeed(s));
        };
        const failed = () => {
          s.removeEventListener("open", opened);
          resume(
            Effect.fail(new ConnectError({ code: "unreachable", message: `Couldn't open ${url}` })),
          );
        };
        s.addEventListener("open", opened, { once: true });
        s.addEventListener("error", failed, { once: true });
        return Effect.sync(() => s.close());
      }),
      (s) => Effect.sync(() => s.close()),
      { interruptible: true },
    );
    const reader = lineReader();
    const encoder = new TextEncoder();
    let cut = false;
    const onMessage = (e: MessageEvent) => {
      reader.push(
        typeof e.data === "string" ? encoder.encode(e.data) : new Uint8Array(e.data as ArrayBuffer),
      );
      // A daemon that never ends its line is no daemon of ours.
      if (reader.partial() > MAX_FRAME_LINE) {
        cut = true;
        ws.close();
      }
    };
    ws.addEventListener("message", onMessage);
    ws.addEventListener("close", reader.end);
    let ended!: () => void;
    const closed = new Promise<void>((resolve) => {
      ended = resolve;
      if (ws.readyState === WebSocket.CLOSED) resolve();
      else ws.addEventListener("close", () => resolve(), { once: true });
    });
    return {
      send: (text) => Effect.sync(() => ws.send(frameLine(text))),
      closed: Effect.promise(() => closed),
      // The platform's `close` event waits for the daemon's half of the
      // closing handshake, which a hung daemon never sends.
      close: Effect.sync(() => {
        ended();
        ws.close();
      }),
      next: Effect.flatMap(Effect.promise(reader.next), (text) =>
        text === undefined && cut ? Effect.fail(lineTooLong()) : Effect.succeed(text),
      ),
      // The daemon sends nothing after `session` until a call asks, so no
      // byte is left to hand over: effect/rpc takes the socket as it is.
      rpc: Effect.suspend(() => {
        ws.removeEventListener("message", onMessage);
        ws.removeEventListener("close", reader.end);
        return reader.rest().length > 0
          ? Effect.fail(
              new ConnectError({
                code: "unexpected_frame",
                message: "The daemon sent bytes after `session` before any call",
              }),
            )
          : Socket.fromWebSocket(Effect.succeed(ws));
      }),
    } satisfies FrameChannel;
  });
