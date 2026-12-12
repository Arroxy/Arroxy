// The daemon's half of `effect/rpc`'s packing, over the lines the contract
// version pins (packages/contract/test/rpc-lines.ts).

import { duplexPair } from "node:stream";
import { Deferred, Effect, Fiber, Stream } from "effect";
import { expect, it, vi } from "vitest";
import { interrupt, replies, requests } from "../../contract/test/rpc-lines.ts";
import { makeWatches, type RpcFront, serveRpc } from "../src/daemon.ts";

it("answers calls, a refusal and a watch in the bytes this contract version pins", async () => {
  const [conn, client] = duplexPair();
  const front: RpcFront = {
    call: (method) =>
      method === "get" ? Effect.succeed({ ok: 1 }) : Effect.fail({ _tag: "invalid", problems: [] }),
    watch: () => Stream.make({ n: 1 }, { n: 2 }),
  };
  const fiber = Effect.runFork(
    serveRpc(conn, front, { device: "d", client: "cli" }, makeWatches()) as Effect.Effect<never>,
  );
  const written: Array<string> = [];
  const all = new Promise<void>((resolve) => {
    let buf = "";
    client.on("data", (d: Buffer) => {
      buf += d.toString("utf8");
      for (let i = buf.indexOf("\n"); i >= 0; i = buf.indexOf("\n")) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        written.push(line);
        // A watch's next chunk waits for the client's Ack of this one.
        if (line.startsWith('{"_tag":"Chunk"')) client.write(`${requests[3]}\n`);
        if (written.length === replies.length) resolve();
      }
    });
  });
  for (const r of requests.slice(0, 3)) client.write(`${r}\n`);
  await all;
  await Effect.runPromise(Fiber.interrupt(fiber));
  expect(written).toEqual(replies);
});

// A stop waits for the open watches, so a watch its client ends early
// must close at the client's Interrupt while the session stays open.
it("ends a watch at its client's Interrupt, so a stop has no open watch to wait on", async () => {
  const [conn, client] = duplexPair();
  const started = Effect.runSync(Deferred.make<void>());
  const stopped = Effect.runSync(Deferred.make<void>());
  const front: RpcFront = {
    call: () => Effect.fail({ _tag: "invalid", problems: [] }),
    // A watch with nothing more to send, as a quiet queue's.
    watch: () =>
      Stream.fromEffect(Deferred.succeed(started, undefined)).pipe(
        Stream.drain,
        Stream.concat(Stream.never),
        Stream.ensuring(Deferred.succeed(stopped, undefined)),
      ),
  };
  const watches = makeWatches();
  const fiber = Effect.runFork(
    serveRpc(conn, front, { device: "d", client: "cli" }, watches) as Effect.Effect<never>,
  );
  client.write(`${requests[2]}\n`);
  await Effect.runPromise(Deferred.await(started));
  const ended = Effect.runFork(watches.ended);
  await Effect.runPromise(Effect.yieldNow);
  const openBefore = ended.pollUnsafe() === undefined;
  client.write(`${interrupt}\n`);
  // A watch that stays open past its Interrupt times this out.
  await Effect.runPromise(Effect.all([Fiber.join(ended), Deferred.await(stopped)]));
  await Effect.runPromise(Fiber.interrupt(fiber));
  expect(openBefore).toBe(true);
});

// A message waits for the client's ack of the last one, so events sent one
// per message cost a round trip each through a busy client: Show more on a
// list of hundreds filled its picker one entry at a time.  A daemon that
// stops pulling the watch while a message waits never makes the rest, so
// this client never acks and the test times out.
it("sends in one message all a watch made while its last message waited for the client's ack", async () => {
  const [conn, client] = duplexPair();
  const firstSent = Effect.runSync(Deferred.make<void>());
  const madeRest = Effect.runSync(Deferred.make<void>());
  const front: RpcFront = {
    call: () => Effect.fail({ _tag: "invalid", problems: [] }),
    // One event per chunk, as the front's own streams make them.
    watch: () =>
      Stream.make({ n: 1 }, { n: 2 }, { n: 3 }).pipe(
        Stream.mapEffect((e: { readonly n: number }) =>
          e.n === 2 ? Effect.as(Deferred.await(firstSent), e) : Effect.succeed(e),
        ),
        Stream.concat(Stream.drain(Stream.fromEffect(Deferred.succeed(madeRest, undefined)))),
      ),
  };
  const fiber = Effect.runFork(
    serveRpc(conn, front, { device: "d", client: "cli" }, makeWatches()) as Effect.Effect<never>,
  );
  const lines: Array<Record<string, unknown>> = [];
  const ended = new Promise<void>((resolve) => {
    let buf = "";
    client.on("data", (d: Buffer) => {
      buf += d.toString("utf8");
      for (let i = buf.indexOf("\n"); i >= 0; i = buf.indexOf("\n")) {
        const line = JSON.parse(buf.slice(0, i)) as Record<string, unknown>;
        buf = buf.slice(i + 1);
        lines.push(line);
        if (line["_tag"] === "Exit") resolve();
        // The first message's ack waits until the watch made the rest.
        else if (lines.length === 1)
          Effect.runPromise(
            Effect.andThen(Deferred.succeed(firstSent, undefined), Deferred.await(madeRest)),
          ).then(() => client.write(`${requests[3]}\n`));
        else client.write(`${requests[3]}\n`);
      }
    });
  });
  client.write(`${requests[2]}\n`);
  await ended;
  await Effect.runPromise(Fiber.interrupt(fiber));
  expect(lines).toEqual([
    { _tag: "Chunk", requestId: 2, values: [{ n: 1 }] },
    { _tag: "Chunk", requestId: 2, values: [{ n: 2 }, { n: 3 }] },
    { _tag: "Exit", requestId: 2, exit: { _tag: "Success", value: null } },
  ]);
});

// A failure the core did not map to a refusal, such as a database read that
// fails, is the core's bug: the client is told its reason on that call alone
// (not an error the rpc layer cannot encode, nor a defect that ends the
// session's other calls), and the daemon's log has it.
it("answers a call whose failure is no refusal with its reason, on that call alone, and logs it", async () => {
  const [conn, client] = duplexPair();
  const front: RpcFront = {
    call: (method) =>
      method === "get"
        ? (Effect.fail(new Error("no such column: starts")) as never)
        : Effect.succeed({ ok: 1 }),
    watch: () => Stream.empty,
  };
  const logged = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
  try {
    const fiber = Effect.runFork(
      serveRpc(conn, front, { device: "d", client: "cli" }, makeWatches()) as Effect.Effect<never>,
    );
    const lines: Array<Record<string, any>> = [];
    const both = new Promise<void>((resolve) => {
      let buf = "";
      client.on("data", (d: Buffer) => {
        buf += d.toString("utf8");
        for (let i = buf.indexOf("\n"); i >= 0; i = buf.indexOf("\n")) {
          lines.push(JSON.parse(buf.slice(0, i)) as Record<string, any>);
          buf = buf.slice(i + 1);
          if (lines.length === 2) resolve();
        }
      });
    });
    for (const r of requests.slice(0, 2)) client.write(`${r}\n`);
    await both;
    await Effect.runPromise(Fiber.interrupt(fiber));
    const byId = (id: number) => lines.find((l) => l["requestId"] === id);
    // The reason in one line, with no stack of the daemon's.
    expect(byId(0)?.["_tag"]).toBe("Exit");
    expect(JSON.stringify(byId(0))).toContain('"message":"Error: no such column: starts"');
    expect(JSON.stringify(byId(0))).not.toContain("daemon.ts");
    expect(byId(1)).toEqual(JSON.parse(replies[0]!.replace('"requestId":0', '"requestId":1')));
    expect(logged.mock.calls.map((c) => String(c[0])).join("")).toContain("no such column: starts");
  } finally {
    logged.mockRestore();
  }
});

it("ends a watch whose failure is no refusal with its reason, leaving the session's calls answered", async () => {
  const [conn, client] = duplexPair();
  const front: RpcFront = {
    call: () => Effect.succeed({ ok: 1 }),
    watch: () => Stream.fail(new Error("disk image is malformed")) as never,
  };
  const logged = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
  try {
    const fiber = Effect.runFork(
      serveRpc(conn, front, { device: "d", client: "cli" }, makeWatches()) as Effect.Effect<never>,
    );
    const lines: Array<Record<string, any>> = [];
    const both = new Promise<void>((resolve) => {
      let buf = "";
      client.on("data", (d: Buffer) => {
        buf += d.toString("utf8");
        for (let i = buf.indexOf("\n"); i >= 0; i = buf.indexOf("\n")) {
          lines.push(JSON.parse(buf.slice(0, i)) as Record<string, any>);
          buf = buf.slice(i + 1);
          if (lines.length === 2) resolve();
        }
      });
    });
    client.write(`${requests[2]}\n`);
    client.write(`${requests[0]}\n`);
    await both;
    await Effect.runPromise(Fiber.interrupt(fiber));
    expect(JSON.stringify(lines.find((l) => l["requestId"] === 2))).toContain(
      '"message":"Error: disk image is malformed"',
    );
    expect(lines.find((l) => l["requestId"] === 0)).toEqual(JSON.parse(replies[0]!));
  } finally {
    logged.mockRestore();
  }
});
