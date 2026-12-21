// The browser's frame channel, over a loopback WebSocket this test serves.

import type { AddressInfo } from "node:net";
import * as NodeWS from "@effect/platform-node/NodeWS";
import { Effect, Exit, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { afterEach, expect, it } from "vitest";
import { proofMac, randomToken } from "@arroxy/contract/proof";
import { dial } from "../src/live.ts";
import { hello, tokenProver } from "../src/session.ts";
import { loopbackUrl, webSocketChannel } from "../src/websocket.ts";

const servers: Array<NodeWS.WebSocketServer> = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.close();
});

// As on the socket: an endpoint that never ends its first line is cut
// off, never buffered until the handshake's timeout.
it("cuts off an endpoint whose line grows past 64 KiB without ending, failing as an unexpected frame", async () => {
  const server = new NodeWS.WebSocketServer({ host: "127.0.0.1", port: 0 });
  servers.push(server);
  server.on("connection", (ws) => ws.send("x".repeat(64 * 1024 + 1)));
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const port = (server.address() as AddressInfo).port;
  const exit = await Effect.runPromiseExit(
    hello(webSocketChannel(loopbackUrl(port)), tokenProver("t"), "test"),
  );
  expect(exit).toEqual(Exit.fail(expect.objectContaining({ code: "unexpected_frame" })));
});

// A daemon that takes each connection and proves itself only once the test
// lets that connection's proof go, as one translating its code for the first
// time answers late.  `challenged(n)` settles when connection `n` (from 1) has
// sent its challenge; `release(n)` lets its proof, then its hello and session,
// through.
const slowDaemon = async (token: string) => {
  const server = new NodeWS.WebSocketServer({ host: "127.0.0.1", port: 0 });
  servers.push(server);
  const gates: Array<{
    readonly challenged: Promise<void>;
    readonly told: () => void;
    readonly released: Promise<void>;
    readonly release: () => void;
  }> = [];
  const gate = (n: number) => {
    while (gates.length < n) {
      let told!: () => void;
      let release!: () => void;
      const challenged = new Promise<void>((resolve) => (told = resolve));
      const released = new Promise<void>((resolve) => (release = resolve));
      gates.push({ challenged, told, released, release });
    }
    return gates[n - 1]!;
  };
  let connections = 0;
  server.on("connection", (ws) => {
    const mine = gate(++connections);
    ws.on("message", async (data) => {
      const f = JSON.parse(String(data)) as { _tag: string; nonce?: string };
      if (f._tag === "challenge") {
        mine.told();
        await mine.released;
        const nonce = randomToken();
        ws.send(
          JSON.stringify({
            _tag: "proof",
            kind: "token_hmac",
            nonce,
            mac: await proofMac(token, "daemon", String(f.nonce), nonce),
          }) + "\n",
        );
      }
      if (f._tag === "hello")
        ws.send(
          JSON.stringify({
            _tag: "hello",
            versions: { app: "0.0.0", contract: 1 },
            capabilities: [],
            daemon: { startId: "s", pid: 1, startedAt: "2026-01-01T00:00:00Z" },
            state: { code: "ready", message: "Ready" },
          }) + "\n",
        );
      if (f._tag === "session") ws.send(JSON.stringify({ _tag: "session", device: "d" }) + "\n");
    });
  });
  await new Promise<void>((resolve) => server.once("listening", resolve));
  return {
    port: (server.address() as AddressInfo).port,
    challenged: (n: number) => gate(n).challenged,
    release: (n: number) => gate(n).release(),
  };
};

const translatedReach = (token: string, port: number) => ({
  endpoint: async () => loopbackUrl(port),
  prover: tokenProver(token),
  client: "test",
  translated: async () => true,
});

// A window whose shell is translated waits for its daemon's proof as long as
// the shell does: a minute, for the hello's connection and for the session's.
it("a window whose shell is translated takes a daemon that proves itself 59 s late, for its hello and again for its session", async () => {
  const token = randomToken();
  const daemon = await slowDaemon(token);
  const dialed = await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const dialing = yield* Effect.forkChild(dial(translatedReach(token, daemon.port)));
        yield* Effect.promise(() => daemon.challenged(1));
        yield* TestClock.adjust("59 seconds");
        daemon.release(1);
        // A dial that gave up on the first connection never makes a second.
        yield* Effect.raceFirst(
          Effect.promise(() => daemon.challenged(2)),
          Fiber.await(dialing),
        );
        yield* TestClock.adjust("59 seconds");
        daemon.release(2);
        return yield* Fiber.join(dialing);
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
  expect(dialed).toEqual(expect.objectContaining({ _tag: "session" }));
});

it("a window whose shell is translated reads a daemon that proves nothing for a minute as hung, not before", async () => {
  const token = randomToken();
  const daemon = await slowDaemon(token);
  const dialed = await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const dialing = yield* Effect.forkChild(dial(translatedReach(token, daemon.port)));
        yield* Effect.promise(() => daemon.challenged(1));
        yield* TestClock.adjust("60 seconds");
        return yield* Fiber.join(dialing);
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
  expect(dialed).toEqual({ _tag: "hung" });
});
