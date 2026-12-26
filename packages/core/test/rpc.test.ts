// The daemon's half of `effect/rpc`'s packing, over the lines the contract
// version pins (packages/contract/test/rpc-lines.ts).

import { duplexPair } from "node:stream";
import { Effect, Fiber, Stream } from "effect";
import { expect, it, vi } from "vitest";
import { interrupt, replies, requests } from "../../contract/test/rpc-lines.ts";
import { makeWatches, type RpcFront, serveRpc } from "../src/daemon.ts";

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

// A window that no longer needs the plan of thousands of links cancels it.
it("a call its client cancels stops being worked on, leaving the session's others answered", async () => {
  const [conn, client] = duplexPair();
  let began = () => {};
  const working = new Promise<void>((done) => (began = done));
  let ended = () => {};
  const stopped = new Promise<void>((done) => (ended = done));
  const front: RpcFront = {
    call: (method) =>
      method === "get"
        ? Effect.succeed({ ok: 1 })
        : Effect.andThen(Effect.sync(began), Effect.never).pipe(
            Effect.onInterrupt(() => Effect.sync(ended)),
          ),
    watch: () => Stream.empty,
  };
  const fiber = Effect.runFork(
    serveRpc(conn, front, { device: "d", client: "window" }, makeWatches()) as Effect.Effect<never>,
  );
  const answers: Array<Record<string, any>> = [];
  let heard = () => {};
  client.on("data", (d: Buffer) => {
    for (const l of d.toString("utf8").split("\n").filter(Boolean)) answers.push(JSON.parse(l));
    heard();
  });
  client.write(`${requests[1]}\n`);
  await working;
  client.write(`${interrupt.replace('"requestId":2', '"requestId":1')}\n`);
  await stopped;
  client.write(`${requests[0]}\n`);
  while (!answers.some((a) => a["requestId"] === 0)) await new Promise<void>((r) => (heard = r));
  await Effect.runPromise(Fiber.interrupt(fiber));
  expect(answers.find((a) => a["requestId"] === 0)).toEqual(JSON.parse(replies[0]!));
});

// A window started over from a cursor may be sent hundreds of records at once.
it("sends a watch's events over as many messages as they need, none too large for a client to read", async () => {
  const [conn, client] = duplexPair();
  const text = "x".repeat(1024 * 1024);
  const front: RpcFront = {
    call: () => Effect.succeed({ ok: 1 }),
    watch: () => Stream.fromIterable(Array.from({ length: 40 }, (_, n) => ({ n, text }))) as never,
  };
  const fiber = Effect.runFork(
    serveRpc(conn, front, { device: "d", client: "cli" }, makeWatches()) as Effect.Effect<never>,
  );
  const lengths: Array<number> = [];
  const got: Array<number> = [];
  const all = new Promise<void>((resolve) => {
    let buf = "";
    client.on("data", (d: Buffer) => {
      buf += d.toString("latin1");
      for (let i = buf.indexOf("\n"); i >= 0; i = buf.indexOf("\n")) {
        const line = JSON.parse(buf.slice(0, i)) as Record<string, any>;
        lengths.push(i);
        buf = buf.slice(i + 1);
        if (line["_tag"] !== "Chunk") continue;
        got.push(...(line["values"] as ReadonlyArray<{ n: number }>).map((v) => v.n));
        client.write(`${requests[3]}\n`);
        if (got.length === 40) resolve();
      }
    });
  });
  client.write(`${requests[2]}\n`);
  await all;
  await Effect.runPromise(Fiber.interrupt(fiber));
  expect(got).toEqual(Array.from({ length: 40 }, (_, n) => n));
  // The longest line a client reads, in characters.
  expect(Math.max(...lengths)).toBeLessThan(16 * 1024 * 1024);
});
