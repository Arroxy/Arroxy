// An adapter older than its core, as a host runs it: started by the
// `arroxy` command, it hands the host's connection to the adapter the
// command starts now, in the same process: a shell script it replaces
// itself with, or on Windows the launcher, which relays the host's stdio
// (packages/shell/launcher/launcher.cs).  The core is a
// stand-in that refuses this adapter's contract as older, as a newer
// core's handshake does; the replacement lists its tools with no core.

import { type ChildProcess, spawn } from "node:child_process";
import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, expect, it } from "vitest";
import {
  CLIENT_CAPABILITIES_META_KEY,
  CLIENT_INFO_META_KEY,
  PROTOCOL_VERSION_META_KEY,
  SUBSCRIPTION_ID_META_KEY,
} from "@modelcontextprotocol/server";
import { CONTRACT_VERSION } from "@arroxy/contract/calls";
import { encodeFrame, proofMac, randomToken } from "@arroxy/contract/proof";

import { buildLauncher } from "../../shell/launcher/build.ts";

const main = fileURLToPath(new URL("../src/main.ts", import.meta.url));
const windows = process.platform === "win32";
// Windows refuses for a moment to delete a program that has just run, which
// `fs.promises.rm` tries again and `rmSync` doesn't.
const remove = (dir: string) =>
  fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10 });
const built = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-mcp-launcher-"));
const launcher = path.join(built, "arroxy.exe");
beforeAll(() => (windows ? buildLauncher(launcher) : undefined));
afterAll(() => remove(built));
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

type Frame = { readonly _tag: string; readonly [k: string]: unknown };

// A core in `dir` that proves itself and then refuses every client's
// contract as older than its own.
const newerCore = async (dir: string) => {
  const endpoint = windows ? `\\\\.\\pipe\\${path.basename(dir)}` : path.join(dir, "d.sock");
  const token = randomToken();
  const server = net.createServer((socket) => {
    socket.on("error", () => {});
    let buffer = "";
    const frames: Array<Frame> = [];
    const waiting: Array<() => void> = [];
    socket.on("data", (b) => {
      buffer += b.toString("utf8");
      for (let i: number; (i = buffer.indexOf("\n")) >= 0; buffer = buffer.slice(i + 1)) {
        frames.push(JSON.parse(buffer.slice(0, i)) as Frame);
        waiting.shift()?.();
      }
    });
    const next = async () => {
      if (frames.length === 0) await new Promise<void>((r) => waiting.push(r));
      return frames.shift()!;
    };
    void (async () => {
      const challenge = await next();
      const nonce = randomToken();
      const mac = await proofMac(token, "daemon", String(challenge["nonce"]), nonce);
      socket.write(encodeFrame({ _tag: "proof", kind: "token_hmac", nonce, mac }));
      socket.write(
        encodeFrame({
          _tag: "hello",
          versions: { app: "999.0.0", contract: CONTRACT_VERSION + 1 },
          capabilities: [],
          daemon: { startId: "s", pid: process.pid, startedAt: "2026-01-01T00:00:00Z" },
          state: { code: "ready", message: "Ready" },
        }),
      );
      await next();
      await next();
      socket.end(
        encodeFrame({
          _tag: "refused",
          code: "contract_mismatch",
          message: `Contract ${CONTRACT_VERSION + 1} here, ${CONTRACT_VERSION} in the client`,
          params: { daemon: CONTRACT_VERSION + 1, client: CONTRACT_VERSION },
          older: "client",
        }),
      );
    })();
  });
  await new Promise<void>((r) => server.listen(endpoint, r));
  fs.writeFileSync(
    path.join(dir, "discovery.json"),
    JSON.stringify({
      format: 1,
      endpoint,
      pid: process.pid,
      pidStartedAt: String(Math.floor(performance.timeOrigin)),
      startId: "s",
      token,
    }),
  );
  cleanups.push(() => server.close());
};

// Each era's host: a 2025 one opens with `initialize`; a 2026 one sends
// its version with every request and hears of changes through a listen.
const eras = {
  "2025-11-25": { meta: {}, listens: false },
  "2026-07-28": {
    meta: {
      _meta: {
        [PROTOCOL_VERSION_META_KEY]: "2026-07-28",
        [CLIENT_INFO_META_KEY]: { name: "host", version: "1" },
        [CLIENT_CAPABILITIES_META_KEY]: {},
      },
    },
    listens: true,
  },
};

// The command as the app writes it, which on Windows names its program
// in a side file; each run of the POSIX one records the process it runs in.
const command = (dir: string) => {
  if (windows) {
    const file = path.join(dir, "arroxy.exe");
    fs.copyFileSync(launcher, file);
    fs.writeFileSync(
      path.join(dir, "arroxy.shim"),
      [`run ${process.execPath}`, `arg ${main}`, `env ARROXY_COMMAND=${file}`, ""].join("\r\n"),
    );
    return file;
  }
  const shim = path.join(dir, "arroxy");
  fs.writeFileSync(
    shim,
    `#!/bin/sh\necho $$ >> '${dir}/runs'\nARROXY_COMMAND='${shim}' exec '${process.execPath}' '${main}' "$@"\n`,
    { mode: 0o755 },
  );
  return shim;
};

it.each(Object.keys(eras))(
  "an adapter older than its core fails the call in flight once as call again, and the host's same process then answers from the adapter its command starts, which says the tools changed, to a %s host",
  async (era) => {
    const { meta, listens } = eras[era as keyof typeof eras];
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-mcp-replace-"));
    cleanups.push(() => remove(dir));
    await newerCore(dir);
    const adapter = spawn(command(dir), ["mcp"], {
      env: { ...process.env, ARROXY_DATA: dir },
      stdio: ["pipe", "pipe", "inherit"],
    });
    cleanups.push(() => ended(adapter));
    const lines = createInterface({ input: adapter.stdout });
    const read: Array<{ readonly [k: string]: unknown }> = [];
    const waiting: Array<() => void> = [];
    lines.on("line", (l) => {
      read.push(JSON.parse(l));
      waiting.shift()?.();
    });
    // The host's next message that matches.
    const until = async (match: (m: { readonly [k: string]: unknown }) => boolean) => {
      for (;;) {
        const at = read.findIndex(match);
        if (at >= 0) return read.splice(at, 1)[0]!;
        await new Promise<void>((r) => waiting.push(r));
      }
    };
    const send = (m: object) =>
      adapter.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...m })}\n`);
    const acked = (m: { readonly [k: string]: unknown }) =>
      m["method"] === "notifications/subscriptions/acknowledged";
    if (listens) {
      send({
        id: "L",
        method: "subscriptions/listen",
        params: { notifications: { toolsListChanged: true }, ...meta },
      });
      await until(acked);
    } else {
      send({
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-11-25",
          capabilities: {},
          clientInfo: { name: "host", version: "1" },
        },
      });
      await until((m) => m["id"] === 1);
      send({ method: "notifications/initialized" });
    }
    send({
      id: 2,
      method: "tools/call",
      params: { name: "find", arguments: { of: { _tag: "task", where: {} } }, ...meta },
    });
    const failed = (await until((m) => m["id"] === 2))["result"] as {
      readonly isError: boolean;
      readonly structuredContent: unknown;
    };
    const changed = await until((m) => m["method"] === "notifications/tools/list_changed");
    send({ id: 3, method: "tools/list", params: { ...meta } });
    const listed = (await until((m) => m["id"] === 3))["result"] as {
      readonly tools: ReadonlyArray<{ readonly name: string }>;
    };
    expect({
      failed: { isError: failed.isError, said: failed.structuredContent },
      // To the listen the host opened, which still stands.
      changed: (changed["params"] as { _meta?: object } | undefined)?._meta,
      tools: listed.tools.length,
      // Answered once: the replacement took the listen over silently.
      acknowledged: read.filter(acked).length,
      // Both runs of the command in the one process the host started; on
      // Windows, that process still runs.
      runs: windows
        ? adapter.exitCode
        : fs.readFileSync(path.join(dir, "runs"), "utf8").trim().split("\n").map(Number),
    }).toEqual({
      failed: {
        isError: true,
        said: { code: "updated", message: "Arroxy was updated: call again." },
      },
      changed: listens ? { [SUBSCRIPTION_ID_META_KEY]: "L" } : undefined,
      tools: 8,
      acknowledged: 0,
      runs: windows ? null : [adapter.pid, adapter.pid],
    });
  },
);
