// A core played on a socket of its own, for the CLI tests that run `arroxy`
// against one: in process (cli.test.ts) or as a child process (pipe.test.ts).

import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { NodeSocket } from "@effect/platform-node";
import { Effect, Fiber, Stream } from "effect";
import { NetAddress } from "effect/net";
import { RpcSerialization, RpcServer } from "effect/rpc";
import { SocketServer } from "effect/socket";
import { onTestFinished } from "vitest";
import { CONTRACT_VERSION, Contract } from "@arroxy/contract/calls";
import { APP_VERSION } from "@arroxy/contract/handshake";
import { encodeFrame, randomToken } from "@arroxy/contract/proof";
import { handshake } from "@arroxy/core/handshake";

// The daemon's own handshake (handshake.ts), and on a session, effect/rpc
// answering each call from `answer`.  `outcomes`: how each connection's
// handshake ended.
export const fakeCore = async (o: {
  readonly contract?: number;
  readonly answer?: (method: string, payload: unknown) => unknown;
  readonly state?: Parameters<typeof handshake>[1]["state"];
  readonly app?: string;
  readonly update?: ReturnType<Parameters<typeof handshake>[1]["update"]>;
  readonly events?: Iterable<unknown>;
}) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-cli-"));
  const endpoint =
    process.platform === "win32" ? `\\\\.\\pipe\\${path.basename(dir)}` : path.join(dir, "s");
  const token = randomToken();
  const outcomes: Array<string> = [];
  const sessions: Array<Fiber.Fiber<unknown, unknown>> = [];
  const conns: Array<net.Socket> = [];
  const server = net.createServer((conn) => {
    conns.push(conn);
    conn.on("error", () => conn.destroy());
    void handshake(conn, {
      versions: { app: o.app ?? APP_VERSION, contract: o.contract ?? CONTRACT_VERSION },
      daemon: { startId: "s", pid: 1, startedAt: "2026-01-01T00:00:00Z" },
      token,
      state: o.state ?? (() => ({ code: "ready" })),
      update: () => o.update,
      updateAnswer: () => o.update?.how ?? { code: "from_app" },
    }).then(
      (out) => {
        outcomes.push(out._tag);
        if (out._tag !== "session") return;
        conn.write(encodeFrame({ _tag: "session", device: "d" }));
        sessions.push(Effect.runFork(serveRpc(conn, o.answer ?? (() => ({})), o.events)));
      },
      () => conn.destroy(),
    );
  });
  await new Promise<void>((r) => server.listen(endpoint, r));
  // Hand-written, as the daemon writes it (`writeDiscovery`), naming a PID
  // that is never this test's process, so no force-stop could end it.
  const discovery = {
    format: 1,
    endpoint,
    pid: 1,
    pidStartedAt: "0",
    startId: "s",
    token,
  };
  fs.writeFileSync(path.join(dir, "discovery.json"), JSON.stringify(discovery));
  onTestFinished(async () => {
    for (const c of conns) c.destroy();
    for (const f of sessions) await Effect.runPromise(Fiber.interrupt(f));
    await new Promise((r) => server.close(r));
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { dir, outcomes };
};

// One session's rpc server on the connection the handshake handed over, as
// the daemon serves it (daemon.ts, serveRpc).
const serveRpc = (
  conn: net.Socket,
  answer: (method: string, payload: unknown) => unknown,
  events?: Iterable<unknown>,
) => {
  const socketServer = SocketServer.SocketServer.of({
    address: NetAddress.unixPathAddress("session"),
    run: (handler) =>
      Effect.gen(function* () {
        yield* handler(yield* NodeSocket.fromDuplex(Effect.succeed(conn)));
        return yield* Effect.never;
      }).pipe(Effect.scoped) as never,
  });
  return RpcServer.make(Contract).pipe(
    Effect.provide(
      Contract.toLayer({
        call: ({ method, payload }) => Effect.succeed(answer(method, payload) as never),
        // Given `events`, a core that sends them and then stays open.
        watch: () =>
          events === undefined
            ? Stream.empty
            : Stream.fromIterable(events as Iterable<never>).pipe(Stream.concat(Stream.never)),
      }),
    ),
    Effect.provide(RpcServer.layerProtocolSocketServer),
    Effect.provide(RpcSerialization.layerNdjson),
    Effect.provideService(SocketServer.SocketServer, socketServer),
  );
};
