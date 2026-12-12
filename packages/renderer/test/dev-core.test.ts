// The dev and preview servers' core path (`dev/core.ts`), which every screen
// journey reaches its daemon through. A browser may reset its connection at
// any point, a refused one's included, and the server must take it, or the
// test process fails on an unhandled `read ECONNRESET`.
import { mkdtempSync, rmSync } from "node:fs";
import * as http from "node:http";
import * as net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { once } from "node:events";
import { expect, onTestFinished, test } from "vitest";
import { CORE_SOCKET, corePath } from "../dev/core.ts";

test("a browser that resets its socket after the core path refused it, since no core runs, raises no error the server leaves unhandled", async () => {
  const folder = mkdtempSync(path.join(tmpdir(), "arroxy-dev-core-"));
  const server = http.createServer();
  const hook = corePath(folder).configurePreviewServer as (s: unknown) => void;
  hook({ middlewares: { use: () => undefined }, httpServer: server });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => {
    server.close();
    rmSync(folder, { recursive: true, force: true });
  });
  const uncaught: Array<unknown> = [];
  const record = (e: unknown) => void uncaught.push(e);
  process.on("uncaughtException", record);
  onTestFinished(() => void process.off("uncaughtException", record));
  const { port } = server.address() as net.AddressInfo;
  const host = `127.0.0.1:${port}`;
  const accepted = once(server, "connection") as Promise<[net.Socket]>;

  const browser = net.connect(port, "127.0.0.1");
  browser.write(
    [
      `GET ${CORE_SOCKET} HTTP/1.1`,
      `Host: ${host}`,
      `Origin: http://${host}`,
      "Upgrade: websocket",
      "Connection: Upgrade",
      "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==",
      "Sec-WebSocket-Version: 13",
      "",
      "",
    ].join("\r\n"),
  );
  const [refusal] = (await once(browser, "data")) as [Buffer];
  expect(refusal.toString()).toMatch(/^HTTP\/1\.1 503 /);
  const [side] = await accepted;
  // Not `once`, which would handle the socket's error itself.
  const closed = new Promise((done) => side.on("close", done));
  browser.resetAndDestroy();
  await closed;
  expect(uncaught).toEqual([]);
});
