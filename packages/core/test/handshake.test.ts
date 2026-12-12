// The daemon's side of the handshake, driven frame by frame as a client
// drives it, against a daemon in each state.

import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, expect, it } from "@effect/vitest";
import { randomToken } from "@arroxy/contract/proof";
import { type DaemonState, type DaemonView, handshake } from "../src/handshake.ts";
import { greet } from "./greet.ts";

const token = randomToken();
const servers: Array<net.Server> = [];
const folders: Array<string> = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.close();
  for (const d of folders.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

// A daemon whose state the test sets, and a client through its proof and
// hello.
const greeted = async (
  state: DaemonState,
  update: Pick<DaemonView, "update" | "updateAnswer"> = {
    update: () => undefined,
    updateAnswer: () => ({ code: "steps", params: { link: "https://d" } }),
  },
) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-handshake-"));
  folders.push(dir);
  const endpoint =
    process.platform === "win32" ? `\\\\.\\pipe\\${path.basename(dir)}` : path.join(dir, "d.sock");
  const server = net.createServer((conn) => {
    void handshake(conn, {
      versions: { app: "0.0.0", contract: 1 },
      daemon: { startId: "s", pid: 1, startedAt: "2026-11-07T00:00:00Z" },
      token,
      state: () => state,
      ...update,
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(endpoint, resolve));
  return greet(endpoint, token);
};

it("greets a client while draining, saying so, and opens it no session", async () => {
  const c = await greeted({ code: "stopping" });
  expect(c.hello).toMatchObject({ _tag: "hello", state: { code: "stopping" } });
  c.send({ _tag: "session" });
  expect(await c.next()).toMatchObject({
    _tag: "refused",
    code: "not_ready",
    params: { state: "stopping" },
  });
  c.socket.destroy();
});

it("answers a stop while draining", async () => {
  const c = await greeted({ code: "stopping" });
  c.send({ _tag: "stop" });
  expect(await c.next()).toMatchObject({ _tag: "stopping" });
  c.socket.destroy();
});

// A local process that never ends its line can't make the daemon hold an
// unbounded buffer.
it("closes a connection whose frame grows past 64 KiB without ending", async () => {
  const c = await greeted({ code: "ready" });
  c.socket.write("x".repeat(64 * 1024 + 1));
  expect(await c.next()).toBeUndefined();
});

// A client that can't open a session, such as one on another contract
// version or facing a failed boot, still learns of the update and how this
// install takes it.
it("offers the update in its hello and answers `update` with how this install takes it", async () => {
  const fromApp = await greeted(
    {
      code: "failed",
      params: {
        reason: {
          code: "database_newer",
          params: { schema: 9 },
          message: "The database is from a newer Arroxy (database version 9)",
        },
      },
    },
    {
      update: () => ({ version: "1.2.0", how: { code: "from_app" } }),
      updateAnswer: () => ({ code: "from_app" }),
    },
  );
  expect(fromApp.hello?.["update"]).toEqual({
    version: "1.2.0",
    how: { code: "from_app", message: "Update from the app" },
  });
  fromApp.send({ _tag: "update" });
  expect(await fromApp.next()).toMatchObject({ _tag: "update", code: "from_app", done: true });
  fromApp.socket.destroy();

  const byLink = await greeted({ code: "ready" });
  expect(byLink.hello?.["update"]).toBeUndefined();
  byLink.send({ _tag: "update" });
  expect(await byLink.next()).toEqual({
    _tag: "update",
    code: "steps",
    params: { link: "https://d" },
    message: "Update by hand",
    done: true,
  });
  byLink.socket.destroy();
});
