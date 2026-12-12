// `arroxy mcp`: the adapter, over stdio, for an agent host to start.  It
// starts nothing at its own start: hosts start a server more than once and
// pin one that dies within seconds, so no core is connected, no app opened
// and nothing exits until a tool is called (the first call opens the core,
// `core.ts`).  stdout carries MCP messages only; whatever else it says goes
// to stderr.  The host ends it by closing its stdin.
//
// **An adapter older than its core gives the host's connection to the
// current one, in this process** (ARCHITECTURE.md, Agents): the call that
// found it out fails as "call again", and once nothing waits for an answer
// either way, it stops reading and `execve`s the `arroxy` command that
// started it, which `ARROXY_COMMAND` names, keeping its PID and stdio and
// handing over what it read (`stdio.ts`).  On Windows, which has no
// `execve`, the `arroxy` command is a relay that keeps the host's stdio
// (packages/shell/launcher/launcher.cs): there it exits with `HANDED_BACK`,
// and the relay starts the current one.  Where neither is (no command, as
// in an AppImage, a Flatpak or the portable build), that call says to
// restart the server in the host, and it ends.

import * as fs from "node:fs";
import * as path from "node:path";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { appExecutable, openApp, type Start } from "@arroxy/client/node/connect";
import { checkout, defaultDataFolder } from "@arroxy/os/dataFolder";
import { makeCore } from "./core.ts";
import { makeServer } from "./server.ts";
import { HANDED_BACK, HANDOVER, readHandover, RELAY, Stdio } from "./stdio.ts";

// The command a replacement runs from: the shim that started this run.
const replacement = (env: NodeJS.ProcessEnv): string | undefined => {
  const shim = env["ARROXY_COMMAND"];
  if (process.platform === "win32" || typeof process.execve !== "function") return undefined;
  return shim !== undefined && path.isAbsolute(shim) && fs.existsSync(shim) ? shim : undefined;
};

/**
 * Serves the core of `folder` until the host closes stdin.  `start` is how a
 * call opens the app when no core runs, which a test sets: by default the
 * app's own, when this runs from one.
 */
export const serve = (
  folder: string = defaultDataFolder(checkout),
  start: Start | undefined = appExecutable === undefined ? undefined : openApp(appExecutable),
) => {
  // What the adapter this one replaces read, and nothing for a process this
  // one starts.
  const handover = readHandover(process.env[HANDOVER]);
  const relayed = process.env[RELAY] === "1";
  delete process.env[HANDOVER];
  delete process.env[RELAY];
  const shim = relayed ? undefined : replacement(process.env);
  const core = makeCore(folder, start, relayed || shim !== undefined);
  const stdio = new Stdio(process.stdin, process.stdout, handover);
  const end = () => void core.close().finally(() => process.exit(0));
  let outdated = false;
  const replace = async () => {
    await stdio.idle();
    if (relayed) {
      // Whatever the host sent past this point the relay sends the next one.
      stdio.handOver();
      // A core that doesn't let go holds no request back for long.
      await Promise.race([core.close().catch(() => {}), new Promise((r) => setTimeout(r, 5000))]);
      process.exit(HANDED_BACK);
    }
    if (shim === undefined) return void handle.close().finally(end);
    const given = JSON.stringify(stdio.handOver());
    await core.close().catch(() => {});
    // Node aborts the process when execve(2) itself fails, so what would
    // fail it is ruled out first: a command no longer there or runnable,
    // or a variable past Linux's 128 KiB for one.
    try {
      fs.accessSync(shim, fs.constants.X_OK);
      if (Buffer.byteLength(given) + HANDOVER.length + 1 >= 128 * 1024)
        throw new Error("what it read is too long to hand over");
      process.execve!(shim, [shim, "mcp"], { ...process.env, [HANDOVER]: given });
    } catch (e) {
      process.stderr.write(
        `arroxy mcp: can't start the updated adapter: ${e instanceof Error ? e.message : String(e)}; restart Arroxy's MCP server in the agent host\n`,
      );
      process.exit(1);
    }
  };
  const handle = serveStdio(
    () => {
      const server = makeServer(core, () => {
        if (outdated) return;
        outdated = true;
        void replace();
      });
      // The host lists the tools again: this adapter is a newer build's.
      // Sent once the replayed opening is in, through the server, which
      // routes it to a 2026 host's listens.
      if (stdio.replaced) setImmediate(() => server.sendToolListChanged());
      return server;
    },
    {
      legacy: "serve",
      transport: stdio,
      onerror: (e) => process.stderr.write(`arroxy mcp: ${e.message}\n`),
    },
  );
  process.stdin.once("end", end);
  return handle;
};

if (import.meta.main) serve();
