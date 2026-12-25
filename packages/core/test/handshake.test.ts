// The daemon's side of the handshake, driven frame by frame as a client
// drives it, against a daemon in each state.

import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, expect, it } from "@effect/vitest";
import { randomToken } from "@arroxy/contract/proof";
import { type DaemonState, type DaemonView, handshake } from "../src/handshake.ts";
import { connect, greet } from "./greet.ts";

const token = randomToken();
const servers: Array<net.Server> = [];
const folders: Array<string> = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.close();
  for (const d of folders.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

// Where a daemon whose state the test sets listens.
const daemonIn = async (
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
    conn.on("error", () => conn.destroy());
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
  return endpoint;
};
// A client of such a daemon, through its proof and hello.
const greeted = async (...daemon: Parameters<typeof daemonIn>) =>
  greet(await daemonIn(...daemon), token);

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

// A newer client may open with a frame this daemon doesn't know.  Any program
// on the computer can connect, so one that proved nothing is never read on
// and on, which would hold up every download and the window.
it("before the proof answers a few unknown frames, then closes, and closes unread on more than 64 KB, while a proved client's unknown frames are all answered", async () => {
  const endpoint = await daemonIn({ code: "ready" });
  const few = connect(endpoint);
  few.send({ _tag: "newer" });
  expect(await few.next()).toEqual({ _tag: "unsupported", frame: "newer" });
  few.send({ _tag: "challenge", nonce: randomToken(), kinds: ["token_hmac"] });
  expect(await few.next()).toMatchObject({ _tag: "proof" });
  few.socket.destroy();

  const many = connect(endpoint);
  many.socket.on("error", () => {});
  for (let i = 0; i < 100; i++) many.send({ _tag: "newer" });
  const answers: Array<string> = [];
  for (let f = await many.next(); f !== undefined && answers.length < 20; f = await many.next())
    answers.push(f._tag);
  many.socket.destroy();
  expect(answers.length).toBeLessThan(20);
  expect(answers.at(-1)).toBe("refused");

  // Few frames, and none too long by itself.
  const long = connect(endpoint);
  long.socket.on("error", () => {});
  for (let i = 0; i < 2; i++) long.send({ _tag: "newer", more: "x".repeat(40 * 1024) });
  long.send({ _tag: "challenge", nonce: randomToken(), kinds: ["token_hmac"] });
  let last = await long.next();
  while (last?._tag === "unsupported") last = await long.next();
  long.socket.destroy();
  expect(last?._tag).not.toBe("proof");

  const proved = await greet(endpoint, token);
  for (let i = 0; i < 100; i++) proved.send({ _tag: "newer" });
  for (let i = 0; i < 100; i++) expect(await proved.next()).toMatchObject({ _tag: "unsupported" });
  proved.socket.destroy();
});
