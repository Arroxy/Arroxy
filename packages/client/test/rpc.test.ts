// The client's half of `effect/rpc`'s packing, over the lines the contract
// version pins (packages/contract/test/rpc-lines.ts).  A request's trace and
// span ids are random, so only their form is pinned.

import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { duplexPair, type Duplex } from "node:stream";
import { Cause, Clock, Effect, Exit, Fiber, Scope, Stream } from "effect";
import { TestClock } from "effect/testing";
import { expect, it, onTestFinished } from "vitest";
import { NodeSocket } from "@effect/platform-node";
import { socketChannel } from "../src/node/connect.ts";
import { rpcOver } from "../src/session.ts";

// The bytes the handshake hands over on one end of a pipe, as a channel
// that the test closes only by ending its scope.
const over = (end: Duplex) => ({
  rpc: NodeSocket.fromDuplex(Effect.succeed(end)),
  close: Effect.void,
  closed: Effect.never,
});

// On Windows, a core killed while a client watched it broke the pipe
// under the client's Ack of the core's last chunk before the client read the
// close, and the CLI exited 1 as if refused.  Here the write fails while the
// read side is still open, which is that race's losing order.  The chunk is
// hand-written, modeled on the captured one in rpc-lines.ts.
const brokenUnderWrite = <A>(
  use: (rpc: Effect.Success<ReturnType<typeof rpcOver>>) => Effect.Effect<A, unknown>,
  // Whether the core answers the first request with a chunk before the pipe breaks.
  chunk: boolean,
) => {
  const [mine, core] = duplexPair();
  const breaks = () => {
    mine.write = () => {
      setImmediate(() => core.destroy());
      throw Object.assign(new Error("write EPIPE"), { code: "EPIPE" });
    };
  };
  if (chunk)
    core.once("data", (d: Buffer) => {
      const { id } = JSON.parse(d.toString("utf8").split("\n")[0]!) as { id: number };
      breaks();
      core.write(`{"_tag":"Chunk","requestId":${id},"values":[{"n":1}]}\n`);
    });
  else breaks();
  return Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const rpc = yield* rpcOver(over(mine));
        return yield* Effect.flip(use(rpc)).pipe(
          // A defect is what the CLI died of; shown, so the check names it.
          Effect.catchDefect((d) => Effect.succeed({ defect: String(d) })),
        );
      }),
    ),
  );
};

it("a connection that breaks under the client's write, a watch's Ack or a call's request, is the core gone, never a refusal", async () => {
  const watch = await brokenUnderWrite(
    (rpc) => Stream.runCollect(rpc.watch({ of: { _tag: "queue" } })),
    true,
  );
  const call = await brokenUnderWrite((rpc) => rpc.call("get", { ref: { _tag: "queue" } }), false);
  expect({ watch, call }).toMatchObject({
    watch: { _tag: "ConnectError", code: "closed" },
    call: { _tag: "ConnectError", code: "closed" },
  });
});

// A core on a local socket that takes every line and answers none, as a stuck
// process's does, and `pinged(n)`, which waits until it has had `n` pings.
const silentCore = async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-rpc-"));
  const endpoint =
    process.platform === "win32" ? `\\\\.\\pipe\\${path.basename(dir)}` : path.join(dir, "s");
  let pings = 0;
  const waiting: Array<{ readonly n: number; readonly heard: () => void }> = [];
  const server = net.createServer({ allowHalfOpen: true }, (core) =>
    core.on("data", (d: Buffer) => {
      pings += d
        .toString("utf8")
        .split("\n")
        .filter((l) => l === '{"_tag":"Ping"}').length;
      for (const w of waiting.filter((w) => pings >= w.n)) {
        waiting.splice(waiting.indexOf(w), 1);
        w.heard();
      }
    }),
  );
  await new Promise<void>((listening) => server.listen(endpoint, listening));
  onTestFinished(() => {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const pinged = (n: number) =>
    Effect.promise(
      () => new Promise<void>((heard) => (pings >= n ? heard() : waiting.push({ n, heard }))),
    );
  return { endpoint, pinged, pings: () => pings };
};

// The session's effect/rpc pings the core every 5 s, and a core that has sent
// nothing for the handshake's time (10 s) is hung, so the session's
// connection closes and every call and watch stops waiting, saying the core
// doesn't answer, which the CLI words with Force stop.  The core here, on a
// local socket, takes every line and answers none, as a stuck process's
// does: it never ends its half of the connection.  The test's clock moves only once the core
// has the ping the last move sent.
it("a core silent past the handshake's time has its connection closed on the next ping's turn, 15 s in, and a call and a watch waiting on it, and a call and a watch made after, fail as the core not answering", async () => {
  const { endpoint, pinged, pings } = await silentCore();
  const failed = await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const channel = yield* socketChannel(endpoint);
        const closedAt = yield* Effect.forkChild(
          Effect.andThen(channel.closed, Clock.currentTimeMillis),
          { startImmediately: true },
        );
        const rpc = yield* rpcOver(channel);
        const call = yield* Effect.forkChild(
          Effect.flip(rpc.call("get", { ref: { _tag: "queue" } })),
          { startImmediately: true },
        );
        const watch = yield* Effect.forkChild(
          Effect.flip(Stream.runDrain(rpc.watch({ of: { _tag: "queue" } }))),
          { startImmediately: true },
        );
        // 10 s of silence is still within the handshake's time: the core gets its next ping.
        yield* TestClock.adjust("5 seconds");
        yield* pinged(1);
        yield* TestClock.adjust("5 seconds");
        yield* pinged(2);
        yield* TestClock.adjust("5 seconds");
        const ended = {
          closedAt: yield* Fiber.join(closedAt),
          call: yield* Fiber.join(call),
          watch: yield* Fiber.join(watch),
        };
        // effect/rpc reads the socket again half a second after a ping
        // timeout; a call or a watch made after that is still refused at once.
        yield* TestClock.adjust("1 second");
        return {
          ...ended,
          after: yield* Effect.flip(rpc.call("get", { ref: { _tag: "queue" } })),
          watchAfter: yield* Effect.flip(Stream.runDrain(rpc.watch({ of: { _tag: "queue" } }))),
          pings: pings(),
        };
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
  const notAnswering = expect.objectContaining({ _tag: "ConnectError", code: "not_answering" });
  expect(failed).toEqual({
    closedAt: 15_000,
    call: notAnswering,
    watch: notAnswering,
    after: notAnswering,
    watchAfter: notAnswering,
    pings: 2,
  });
});

// A core that writes a frame this contract can't read, an empty `Chunk`
// (`values` is never empty, packages/contract/test/rpc-lines.ts), is no core
// to retry against: the watch or call that met it, and the session, end as
// one that sent a frame the client can't read, each on a connection of its own.
const unreadableAnswer = (
  use: (rpc: Effect.Success<ReturnType<typeof rpcOver>>) => Effect.Effect<unknown, unknown>,
  // What the core writes to a request: by default a frame that decodes to nothing.
  reply: (line: { id?: number; tag?: string }) => string = (line) =>
    line.tag === "watch"
      ? `{"_tag":"Chunk","requestId":${line.id},"values":[]}\n`
      : `{"_tag":"Exit","requestId":${line.id},"exit":{"_tag":"Success"}}\n`,
) => {
  const [mine, core] = duplexPair();
  core.on("data", (d: Buffer) => {
    for (const l of d.toString("utf8").split("\n")) {
      if (l === "") continue;
      const line = JSON.parse(l) as { _tag: string; id?: number; tag?: string };
      if (line._tag === "Request") core.write(reply(line));
    }
  });
  let closed = false;
  return Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const rpc = yield* rpcOver({
          rpc: NodeSocket.fromDuplex(Effect.succeed(mine)),
          close: Effect.sync(() => {
            closed = true;
            mine.destroy();
          }),
          closed: Effect.never,
        });
        const first = yield* Effect.flip(use(rpc)).pipe(
          Effect.catchDefect((d) => Effect.succeed({ defect: String(d) })),
        );
        // Every call after it, and the session, say why it ended.
        const later = yield* Effect.flip(rpc.call("get", { ref: { _tag: "queue" } }));
        return { first, later, closed, broken: rpc.broken?.() };
      }),
    ),
  );
};

const unreadable = { _tag: "ConnectError", code: "unreadable_frame" };
const ended = { first: unreadable, later: unreadable, closed: true, broken: unreadable };

it("a frame the client can't decode ends the session as an unreadable frame, a watch's and a call's alike, never a defect to retry", async () => {
  expect(
    await unreadableAnswer((rpc) => Stream.runCollect(rpc.watch({ of: { _tag: "queue" } }))),
  ).toMatchObject(ended);
  expect(
    await unreadableAnswer((rpc) => rpc.call("get", { ref: { _tag: "queue" } })),
  ).toMatchObject(ended);
});

// Bug: a line that isn't JSON failed every request as `closed`, a lost
// connection, though the session stayed open: the window went on as ready
// and stopped updating, with calls still answered.
it("a line that isn't JSON, or isn't a frame, ends the session as an unreadable frame, for a watch and for a call", async () => {
  for (const line of ["this is not json\n", "null\n", "7\n", '{"_tag":"Chunk"\n', "{not json}\n"]) {
    expect(
      await unreadableAnswer(
        (rpc) => Stream.runCollect(rpc.watch({ of: { _tag: "queue" } })),
        () => line,
      ),
    ).toMatchObject(ended);
    expect(
      await unreadableAnswer(
        (rpc) => rpc.call("get", { ref: { _tag: "queue" } }),
        () => line,
      ),
    ).toMatchObject(ended);
  }
});

// What ends the core's work on it (packages/core/test/rpc.test.ts).
it("a call interrupted while it waits tells the core so", async () => {
  const [mine, core] = duplexPair();
  const lines: Array<{ readonly _tag: string; readonly id?: number }> = [];
  let heard = () => {};
  core.on("data", (d: Buffer) => {
    for (const l of d.toString("utf8").split("\n").filter(Boolean)) lines.push(JSON.parse(l));
    heard();
  });
  const comes = (tag: string) =>
    Effect.promise(async () => {
      while (!lines.some((l) => l._tag === tag)) await new Promise<void>((r) => (heard = r));
    });
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const rpc = yield* rpcOver(over(mine));
        const call = yield* Effect.forkChild(rpc.call("plan", {}));
        yield* comes("Request");
        yield* Effect.forkChild(Fiber.interrupt(call));
        yield* comes("Interrupt");
      }),
    ),
  );
  const asked = lines.find((l) => l._tag === "Request");
  expect(lines.at(-1)).toMatchObject({ _tag: "Interrupt", requestId: asked?.id });
});

// Bug: an MCP `wait` open when the user quit the app answered "All fibers
// interrupted without error": the adapter ends a session's scope once its
// core closes, and `effect/rpc` resumes each request still waiting with an
// interruption.  A session's scope ending is the session ending (`closed`),
// so what was in flight fails as the core gone, as a call made after does.
it("a call and a watch waiting when the session's scope ends, and a call made after, fail as the core gone, never as an interruption", async () => {
  const [mine, core] = duplexPair();
  let requests = 0;
  const sent: Array<() => void> = [];
  core.on("data", (d: Buffer) => {
    requests += d
      .toString("utf8")
      .split("\n")
      .filter((l) => l.includes('"_tag":"Request"')).length;
    for (const heard of sent.splice(0)) heard();
  });
  const bothSent = Effect.promise(
    () =>
      new Promise<void>(function heard(done) {
        if (requests >= 2) done();
        else sent.push(() => heard(done));
      }),
  );
  const seen = await Effect.runPromise(
    Effect.gen(function* () {
      const scope = yield* Scope.make();
      const rpc = yield* rpcOver(over(mine)).pipe(Scope.provide(scope));
      const call = yield* Effect.forkChild(
        Effect.flip(rpc.call("wait", { ref: { _tag: "queue" } })),
      );
      const watch = yield* Effect.forkChild(
        Effect.flip(Stream.runCollect(rpc.watch({ of: { _tag: "queue" } }))),
      );
      yield* bothSent;
      yield* Scope.close(scope, Exit.void);
      return {
        call: yield* Fiber.join(call),
        watch: yield* Fiber.join(watch),
        after: yield* Effect.flip(rpc.call("get", { ref: { _tag: "queue" } })),
      };
    }).pipe(Effect.catchCause((c) => Effect.succeed({ cause: Cause.pretty(c) }))),
  );
  const gone = { _tag: "ConnectError", code: "closed" };
  expect(seen).toMatchObject({ call: gone, watch: gone, after: gone });
});
