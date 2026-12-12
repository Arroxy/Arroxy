// The adapter's stdio over streams of the test's own, standing for the
// host's pipes: what one adapter hands the next, and when it may.

import { PassThrough } from "node:stream";
import { type JSONRPCMessage, SUBSCRIPTION_ID_META_KEY } from "@modelcontextprotocol/server";
import { describe, expect, it } from "vitest";
import { readHandover, Stdio } from "../src/stdio.ts";

const line = (m: object) => `${JSON.stringify({ jsonrpc: "2.0", ...m })}\n`;
const opening = line({
  id: 0,
  method: "initialize",
  params: {
    protocolVersion: "2025-11-25",
    capabilities: {},
    clientInfo: { name: "h", version: "1" },
  },
});

const pipes = (handover?: Parameters<typeof readHandover>[0]) => {
  const input = new PassThrough();
  const output = new PassThrough();
  const stdio = new Stdio(input, output, readHandover(handover));
  const got: Array<JSONRPCMessage> = [];
  stdio.onmessage = (m) => void got.push(m);
  let written = "";
  output.on("data", (b: Buffer) => (written += b.toString()));
  return { input, stdio, got, written: () => written };
};

// Lets the stream deliver what was written to it.
const delivered = () => new Promise((r) => setImmediate(r));

describe("Stdio", () => {
  it("hands over the host's 2025 opening as sent and the bytes read past the last message, and reads nothing more", async () => {
    const { input, stdio, got } = pipes();
    await stdio.start();
    input.write(`${opening}${line({ id: 1, method: "ping" }).slice(0, 12)}`);
    await delivered();
    const given = stdio.handOver();
    input.write(line({ id: 2, method: "ping" }));
    await delivered();
    expect({
      given,
      got: got.map((m) => (m as { method?: string }).method),
    }).toEqual({
      given: {
        initialize: opening.trimEnd(),
        unread: Buffer.from(line({ id: 1, method: "ping" }).slice(0, 12)).toString("base64"),
      },
      got: ["initialize"],
    });
  });

  it("a replacement takes the handed opening as its own without answering it again, and reads the handed bytes first", async () => {
    const half = line({ id: 1, method: "tools/list" });
    const { input, stdio, got, written } = pipes(
      JSON.stringify({
        initialize: opening.trimEnd(),
        unread: Buffer.from(half.slice(0, 20)).toString("base64"),
      }),
    );
    await stdio.start();
    input.write(half.slice(20));
    await delivered();
    await stdio.send({ jsonrpc: "2.0", id: 0, result: {} } as JSONRPCMessage);
    await stdio.send({ jsonrpc: "2.0", id: 1, result: { tools: [] } } as JSONRPCMessage);
    expect({
      got: got.map((m) => (m as { method?: string }).method),
      written: written()
        .trimEnd()
        .split("\n")
        .map((l) => JSON.parse(l)),
    }).toEqual({
      got: ["initialize", "notifications/initialized", "tools/list"],
      written: [{ jsonrpc: "2.0", id: 1, result: { tools: [] } }],
    });
  });

  it("is idle only once every request the host sent is answered or cancelled and each of its own is answered or given up", async () => {
    const { input, stdio } = pipes();
    await stdio.start();
    let idle = false;
    input.write(line({ id: 1, method: "tools/call" }) + line({ id: 2, method: "tools/call" }));
    await delivered();
    void stdio.idle().then(() => (idle = true));
    // An elicitation of its own, while the first call waits on it, and one
    // it gave up on, which the host won't answer.
    await stdio.send({ jsonrpc: "2.0", id: 0, method: "elicitation/create" } as JSONRPCMessage);
    await stdio.send({ jsonrpc: "2.0", id: 5, method: "elicitation/create" } as JSONRPCMessage);
    await stdio.send({
      jsonrpc: "2.0",
      method: "notifications/cancelled",
      params: { requestId: 5 },
    } as JSONRPCMessage);
    await stdio.send({ jsonrpc: "2.0", id: 1, result: {} } as JSONRPCMessage);
    input.write(line({ method: "notifications/cancelled", params: { requestId: 2 } }));
    await delivered();
    const waiting = idle;
    input.write(line({ id: 0, result: { action: "decline" } }));
    await delivered();
    expect({ waiting, idle }).toEqual({ waiting: false, idle: true });
  });

  it("once idle, handles nothing more: a request read with the last answer goes to the next adapter", async () => {
    const { input, stdio, got } = pipes();
    await stdio.start();
    input.write(line({ id: 1, method: "tools/call" }));
    await delivered();
    const idle = stdio.idle();
    const next = line({ id: 2, method: "tools/call" });
    input.write(line({ method: "notifications/cancelled", params: { requestId: 1 } }) + next);
    await idle;
    expect({
      got: got.map((m) => (m as { method?: string }).method),
      given: stdio.handOver(),
    }).toEqual({
      got: ["tools/call", "notifications/cancelled"],
      given: { unread: Buffer.from(next).toString("base64") },
    });
  });

  it("hands over a 2026 host's open listens, which a replacement takes as its own without acknowledging them again", async () => {
    const listen = line({ id: "L", method: "subscriptions/listen", params: { notifications: {} } });
    const before = pipes();
    await before.stdio.start();
    before.input.write(listen);
    await delivered();
    const given = before.stdio.handOver();
    const after = pipes(JSON.stringify(given));
    await after.stdio.start();
    const ack = (id: string) =>
      ({
        jsonrpc: "2.0",
        method: "notifications/subscriptions/acknowledged",
        params: { notifications: {}, _meta: { [SUBSCRIPTION_ID_META_KEY]: id } },
      }) as JSONRPCMessage;
    await after.stdio.send(ack("L"));
    // Another listen's, opened after the replacement, goes out.
    await after.stdio.send(ack("M"));
    expect({
      given,
      got: after.got.map((m) => (m as { method?: string }).method),
      written: after
        .written()
        .trimEnd()
        .split("\n")
        .map((l) => JSON.parse(l)),
    }).toEqual({
      given: { listens: [listen.trimEnd()] },
      got: ["subscriptions/listen"],
      written: [ack("M")],
    });
  });

  it("reads no handover from a missing or unreadable variable", () => {
    expect([readHandover(undefined), readHandover(""), readHandover("{")]).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
  });
});
