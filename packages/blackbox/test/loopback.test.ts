// The app's window reaches the daemon over its loopback WebSocket
// (ARCHITECTURE.md, Security): the shell learns the port from its hello,
// and the page opens a session there from the renderer's origin, proved
// by the shell, as any client does over the socket.

import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { RENDERER_ORIGIN } from "@arroxy/contract/handshake";
import { hello } from "@arroxy/client/node/connect";
import { open, tokenProver } from "@arroxy/client/session";
import { loopbackUrl, webSocketChannel } from "@arroxy/client/websocket";
import { readDiscovery } from "@arroxy/os/discovery";
import { startDaemon, tempFolder } from "./daemon.ts";

// Node's WebSocket sends no `Origin` of its own; a page in the window sends
// the renderer's.
const fromRenderer = (url: string) =>
  new WebSocket(url, { headers: { origin: RENDERER_ORIGIN } } as never);

it("opens a session over the loopback WebSocket at the port the hello gives", async () => {
  const daemon = startDaemon(tempFolder("data"));
  try {
    await daemon.next("ready");
    const greeted = await Effect.runPromise(hello(daemon.dataFolder, "shell"));
    const port = greeted.loopback?.port;
    const token = readDiscovery(daemon.dataFolder)!.token;
    const queue = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const s = yield* open(
            webSocketChannel(loopbackUrl(port!), fromRenderer),
            tokenProver(token),
            "renderer",
          );
          return yield* s.call("get", { ref: { _tag: "queue" } });
        }),
      ),
    );
    expect(queue).toMatchObject({ _tag: "queue", daemon: { state: "ready" } });
  } finally {
    daemon.process.kill("SIGTERM");
    await daemon.exited;
  }
});
