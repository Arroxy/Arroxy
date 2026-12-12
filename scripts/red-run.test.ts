// How `pnpm red` runs a command: an interrupted or overlong run leaves no
// process of it behind.

import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, expect, it } from "vitest";
import { run } from "./red.ts";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-red-run-"));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

// Bug: on Windows an interrupted `pnpm red` stopped only cmd.exe,
// which runs its command, and vitest with its workers kept running.
it("an aborted run stops the command and every process it started", async () => {
  const server = net.createServer();
  await new Promise<void>((listening) => server.listen(0, "127.0.0.1", listening));
  const { port } = server.address() as net.AddressInfo;
  const connected = new Promise<net.Socket>((r) => server.once("connection", r));
  // The command starts a process of its own, as npx starts vitest and vitest
  // its workers; that one holds the command's output open, connects once it
  // runs, and exits once the connection closes, so a failed run of this test
  // leaves it behind no longer than the test's own process.
  const grandchild = `require('node:net').connect(${port}, '127.0.0.1').on('close', () => process.exit()); setInterval(() => {}, 1e9)`;
  const command = `require('node:child_process').spawn(process.execPath, ['-e', process.argv[1]], { stdio: 'inherit' }); setInterval(() => {}, 1e9)`;
  const abort = new AbortController();
  const done = run(
    process.execPath,
    ["-e", command, grandchild],
    dir,
    path.join(dir, "aborted.log"),
    abort.signal,
  );
  const socket = await connected;
  socket.on("error", () => {});
  const gone = new Promise((r) => socket.once("close", r));
  abort.abort();
  // Its output closes only once every process holding it has exited.
  expect((await done).code).not.toBe(0);
  await gone;
  server.close();
});
