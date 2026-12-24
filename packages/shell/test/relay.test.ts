// The Windows `arroxy` command as an agent host runs it, `arroxy mcp`: the
// launcher relays the host's stdio to the MCP adapter it runs, and starts
// the adapter again when the host's next message comes after one died.
// The adapter is a stand-in that answers as it is told and records each
// run, so each relay rule shows on its own; what it records is what the
// relay handed it and every line it was sent.

import { type ChildProcess, spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { createInterface } from "node:readline";
import { afterAll, afterEach, beforeAll, expect, it } from "vitest";
import { buildLauncher } from "../launcher/build.ts";

const windows = process.platform === "win32";
// Undone last first: a process ends before its folder goes, which
// Windows keeps while a program in it runs.
const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});
const ended = (p: ChildProcess) =>
  new Promise<void>((done) => {
    if (p.exitCode !== null || p.signalCode !== null) return done();
    p.once("exit", () => done());
    p.kill();
  });
// Windows refuses for a moment to delete a program that has just run, which
// `fs.promises.rm` tries again and `rmSync` doesn't.
const remove = (dir: string) =>
  fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10 });
const built = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy relay "));
const launcher = path.join(built, "arroxy.exe");
beforeAll(() => (windows ? buildLauncher(launcher) : undefined));
afterAll(() => remove(built));

// The adapter's stand-in.  `initialize` and `echo` are answered and a
// listen acknowledged; `ask` sends the host a question, numbered from 0 in
// each run as the SDK numbers them; `die` writes half a line and exits;
// `flood` writes an answer and a notice, each longer than a pipe's buffer,
// says so on stderr with its pid, and waits; `handback` exits
// with the code an outdated adapter hands back with, leaving every line
// after it unread.
const standIn = `
const fs = require("node:fs");
const log = (o) => fs.appendFileSync(process.env.STAND_IN_LOG, JSON.stringify({ pid: process.pid, ...o }) + "\\n");
log({ start: { handover: process.env.ARROXY_MCP_HANDOVER ?? null, relay: process.env.ARROXY_MCP_RELAY ?? null } });
const say = (m) => fs.writeSync(1, JSON.stringify({ jsonrpc: "2.0", ...m }) + "\\n");
let buffer = "";
let asks = 0;
process.stdin.on("data", (chunk) => {
  buffer += chunk.toString("utf8");
  for (let i; (i = buffer.indexOf("\\n")) >= 0; ) {
    const m = JSON.parse(buffer.slice(0, i));
    buffer = buffer.slice(i + 1);
    log({ got: m.method ?? "answer " + JSON.stringify(m.id) + " " + (m.result?.action ?? "") });
    if (m.method === "initialize") say({ id: m.id, result: { protocolVersion: "2025-11-25", capabilities: {}, serverInfo: { name: "stand-in", version: "1" } } });
    if (m.method === "echo") say({ id: m.id, result: { pid: process.pid } });
    if (m.method === "subscriptions/listen") say({ method: "notifications/subscriptions/acknowledged", params: { _meta: { "io.modelcontextprotocol/subscriptionId": m.id } } });
    if (m.method === "ask") say({ id: asks++, method: "elicitation/create", params: {} });
    if (m.method === "flood") {
      fs.writeSync(1, ['{"jsonrpc":"2.0","id":' + m.id + ',"result":{"text":"' + "ü".repeat(1 << 20) + '"}}', '{"jsonrpc":"2.0","method":"notifications/message","params":{"data":"' + "é".repeat(1 << 18) + '"}}', ""].join("\\n"));
      process.stderr.write("flooded " + process.pid + "\\n");
    }
    if (m.method === "die") { fs.writeSync(1, '{"jsonrpc":"2.0","id":"cut'); process.exit(1); }
    if (m.method === "handback") process.exit(75);
  }
});
`;

type Line = { readonly [k: string]: unknown };

const relay = (dir: string) => {
  const script = path.join(dir, "adapter.cjs");
  const need = path.join(dir, "app");
  fs.writeFileSync(script, standIn);
  fs.writeFileSync(need, "");
  const log = path.join(dir, "log");
  const command = path.join(dir, "arroxy.exe");
  fs.copyFileSync(launcher, command);
  fs.writeFileSync(
    path.join(dir, "arroxy.shim"),
    [
      `run ${process.execPath}`,
      `arg ${script}`,
      `env STAND_IN_LOG=${log}`,
      `need ${need}`,
      `gone Arroxy is no longer at ${need}.`,
      "",
    ].join("\r\n"),
  );
  const host = spawn(command, ["mcp"], { stdio: ["pipe", "pipe", "pipe"] });
  const errors = createInterface({ input: host.stderr });
  cleanups.push(() => ended(host));
  const read: Array<Line> = [];
  const raw: Array<string> = [];
  const waiting: Array<() => void> = [];
  createInterface({ input: host.stdout }).on("line", (l) => {
    raw.push(l);
    read.push(JSON.parse(l) as Line);
    waiting.shift()?.();
  });
  return {
    need,
    raw,
    host,
    // The pid the stand-in names on stderr once it flooded its output.
    flooded: () =>
      new Promise<number>((done) =>
        errors.on("line", (l) => l.startsWith("flooded ") && done(Number(l.slice(8)))),
      ),
    send: (...ms: Array<object>) =>
      host.stdin.write(ms.map((m) => `${JSON.stringify({ jsonrpc: "2.0", ...m })}\n`).join("")),
    // The host's next line that matches.
    until: async (match: (m: Line) => boolean) => {
      for (;;) {
        const at = read.findIndex(match);
        if (at >= 0) return read.splice(at, 1)[0]!;
        await new Promise<void>((r) => waiting.push(r));
      }
    },
    // Each run of the adapter: its pid, what the relay handed it, and the
    // methods it was sent, or the id of an answer.
    runs: () => {
      type Start = { handover: string | null; relay: string | null };
      const runs = new Map<
        number,
        { start: { handover: unknown; relay: string | null }; got: Array<string> }
      >();
      for (const l of fs.readFileSync(log, "utf8").trim().split("\n")) {
        const e = JSON.parse(l) as { pid: number; start?: Start; got?: string };
        if (e.start !== undefined)
          runs.set(e.pid, {
            start: {
              handover: e.start.handover === null ? null : JSON.parse(e.start.handover),
              relay: e.start.relay,
            },
            got: [],
          });
        else runs.get(e.pid)!.got.push(e.got!);
      }
      return [...runs.values()];
    },
  };
};

const tempDir = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy relay it's "));
  cleanups.push(() => remove(dir));
  return dir;
};

const initialize = {
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: "2025-11-25",
    capabilities: {},
    clientInfo: { name: "h", version: "1" },
  },
};
const listen = { id: "L", method: "subscriptions/listen", params: {} };
const error = (m: Line) => (m["error"] as { message: string } | undefined)?.message;
const stopped = /^Arroxy's MCP server stopped, as it does when Arroxy updates: call again\./;

it.runIf(windows)(
  "an adapter that dies leaves the host's process up: the requests it held fail once as call again, its question is cancelled, its cut-off line reaches no one, and the host's next message starts one handed the host's initialize and listen; the host closing its input ends both",
  async () => {
    const r = relay(tempDir());
    r.send(initialize);
    await r.until((m) => m["id"] === 1);
    r.send({ method: "notifications/initialized" }, listen, { id: 2, method: "ask" });
    const first = await r.until((m) => m["method"] === "elicitation/create");
    r.send({ id: 3, method: "die" });
    const failed = [await r.until((m) => m["id"] === 2), await r.until((m) => m["id"] === 3)];
    const cancelled = await r.until((m) => m["method"] === "notifications/cancelled");
    r.send({ id: 4, method: "echo" });
    const echoed = await r.until((m) => m["id"] === 4);
    const runs = r.runs();
    const ended = new Promise<number | null>((done) => r.host.once("exit", done));
    r.host.stdin.end();
    expect({
      failed: failed.map(error),
      // Each failed once: no other line answers them.
      answers: r.raw.filter((l) => /"id":[23],/.test(l)).length,
      cancelled: (cancelled["params"] as { requestId: unknown }).requestId,
      echoed: echoed["error"] ?? "answered",
      cut: r.raw.some((l) => l.includes("cut")),
      runs,
      exit: await ended,
    }).toEqual({
      failed: [expect.stringMatching(stopped), expect.stringMatching(stopped)],
      answers: 2,
      cancelled: first["id"],
      echoed: "answered",
      cut: false,
      runs: [
        {
          start: { handover: null, relay: "1" },
          got: ["initialize", "notifications/initialized", "subscriptions/listen", "ask", "die"],
        },
        {
          start: {
            // Each line as the host sent it.
            handover: {
              initialize: JSON.stringify({ jsonrpc: "2.0", ...initialize }),
              listens: [JSON.stringify({ jsonrpc: "2.0", ...listen })],
            },
            relay: "1",
          },
          got: ["echo"],
        },
      ],
      exit: 0,
    });
  },
);

// Both adapters number their first question 0, as the SDK does: the host's
// late answer to the dead one's must not answer the new one's.
it.runIf(windows)(
  "the host's answer to a dead adapter's question reaches no one, while its answer to the new adapter's question reaches it under the id it asked with",
  async () => {
    const r = relay(tempDir());
    r.send({ id: 1, method: "ask" });
    const old = await r.until((m) => m["method"] === "elicitation/create");
    r.send({ id: 2, method: "die" });
    await r.until((m) => m["id"] === 2);
    r.send({ id: 3, method: "ask" });
    const asked = await r.until((m) => m["method"] === "elicitation/create");
    r.send({ id: old["id"], result: { action: "decline" } });
    r.send({ id: asked["id"], result: { action: "accept" } }, { id: 4, method: "echo" });
    await r.until((m) => m["id"] === 4);
    expect({ distinct: asked["id"] !== old["id"], got: r.runs().map((run) => run.got) }).toEqual({
      distinct: true,
      got: [
        ["ask", "die"],
        ["ask", "answer 0 accept", "echo"],
      ],
    });
  },
);

// The host stops reading, so the relay is still passing the answer on
// when the adapter dies, the notice after it read in part: what is left
// of the notice is read from the pipe at the end, as the rest of it.
it.runIf(windows)(
  "a dying adapter's whole lines reach the host whole, even one the relay had read only in part",
  async () => {
    const r = relay(tempDir());
    r.host.stdout.pause();
    const flooded = r.flooded();
    r.send({ id: 1, method: "flood" });
    process.kill(await flooded);
    r.host.stdout.resume();
    const answer = await r.until((m) => m["id"] === 1);
    const notice = await r.until((m) => m["method"] === "notifications/message");
    expect({
      answer: (answer["result"] as { text: string }).text === "ü".repeat(1 << 20),
      notice: (notice["params"] as { data: string }).data === "é".repeat(1 << 18),
    }).toEqual({ answer: true, notice: true });
  },
);

it.runIf(windows)(
  "an adapter that hands the connection back is followed at once by one that gets each request it never read",
  async () => {
    const r = relay(tempDir());
    r.send(initialize);
    await r.until((m) => m["id"] === 1);
    r.send({ method: "handback" }, { id: 5, method: "echo" });
    const echoed = await r.until((m) => m["id"] === 5);
    const runs = r.runs();
    expect({
      echoed: echoed["error"] ?? "answered",
      got: runs.map((run) => run.got),
      second: runs[1]?.start,
    }).toEqual({
      echoed: "answered",
      got: [["initialize", "handback"], ["echo"]],
      second: {
        handover: { initialize: JSON.stringify({ jsonrpc: "2.0", ...initialize }) },
        relay: "1",
      },
    });
  },
);

it.runIf(windows)(
  "a request that comes while the app is gone is answered with why, and the next one, once it is back, is answered by a new adapter",
  async () => {
    const r = relay(tempDir());
    r.send({ id: 1, method: "die" });
    await r.until((m) => m["id"] === 1);
    fs.rmSync(r.need);
    r.send({ id: 2, method: "echo" });
    const gone = await r.until((m) => m["id"] === 2);
    fs.writeFileSync(r.need, "");
    r.send({ id: 3, method: "echo" });
    const back = await r.until((m) => m["id"] === 3);
    expect({ gone: error(gone), back: back["error"] ?? "answered", runs: r.runs().length }).toEqual(
      { gone: `Arroxy is no longer at ${r.need}.`, back: "answered", runs: 2 },
    );
  },
);
