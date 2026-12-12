// Taking the update through a window's debugging port, against a fake one: an
// HTTP server that lists the app's pages and speaks the little of the websocket
// protocol and of Chrome's DevTools protocol that `Runtime.evaluate` needs.
// Hand-written; modeled on what an Electron app's `--remote-debugging-port`
// answers (`/json` and a page's `webSocketDebuggerUrl`, checked on the Linux
// test VM with the AppImage of 2026-12-03).

import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import * as fs from "node:fs";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import type { Duplex } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import { type Clock, takeUpdate } from "../src/take.ts";

const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

// One text frame, unmasked, as a server sends it.
const frame = (text: string) => {
  const body = Buffer.from(text);
  const head =
    body.length < 126
      ? Buffer.from([0x81, body.length])
      : Buffer.from([0x81, 126, body.length >> 8, body.length & 255]);
  return Buffer.concat([head, body]);
};

// The text of one masked client frame.
const unframe = (data: Buffer) => {
  let length = data[1]! & 127;
  let at = 2;
  if (length === 126) {
    length = data.readUInt16BE(2);
    at = 4;
  }
  const mask = data.subarray(at, at + 4);
  const body = data.subarray(at + 4, at + 4 + length);
  return Buffer.from(body.map((b, i) => b ^ mask[i % 4]!)).toString();
};

/** A clock the test sets: a wait moves it on at once, so no limit takes real time. */
const virtual = (): Clock => {
  let at = 0;
  return {
    now: () => at,
    sleep: (ms) => {
      at += ms;
      return Promise.resolve();
    },
  };
};

/**
 * An app whose window answers each Install with the next of `answers`: a
 * message to throw, or `handed`.  `pages` lists its pages in `/json`'s
 * order, each naming the bridge its preload gives it, the new app's or old
 * Arroxy's, or none; a page asked whether it offers Install says so only for
 * an expression that names its own bridge, and one without a bridge throws
 * on Install as a real one does, counting it in `elsewhere`.  `slow`: real
 * ms each Install's answer takes, as a loaded computer's window may; an
 * answer `hang` is never given.
 */
const fakeApp = async (
  answers: ReadonlyArray<string | "handed" | "reset" | "hang">,
  pages: ReadonlyArray<"new" | "old" | undefined> = ["new"],
  slow = 0,
) => {
  let asked = 0;
  let elsewhere = 0;
  const expressions: Array<string> = [];
  const app = new EventEmitter() as EventEmitter & { kill: () => void };
  const server = http.createServer((req, res) => {
    if (req.url !== "/json") return void res.writeHead(404).end();
    const { port } = server.address() as AddressInfo;
    res.end(
      JSON.stringify(
        pages.map((_, i) => ({
          type: "page",
          webSocketDebuggerUrl: `ws://127.0.0.1:${String(port)}/devtools/page/${String(i)}`,
        })),
      ),
    );
  });
  server.on("upgrade", (req, socket: Duplex) => {
    const bridge = pages[Number(String(req.url).split("/").at(-1))];
    const accept = createHash("sha1")
      .update(`${String(req.headers["sec-websocket-key"])}${GUID}`)
      .digest("base64");
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
    // A client that closes at once may reset the connection.
    socket.on("error", () => {});
    socket.on("data", (data: Buffer) => {
      // Only text frames carry calls; the client's close is another opcode.
      if ((data[0]! & 15) !== 1) return void socket.end();
      const call = JSON.parse(unframe(data)) as { id: number; params: { expression: string } };
      const reply = (result: unknown) =>
        socket.write(frame(JSON.stringify({ id: call.id, result })));
      // The pass asking whether this page's bridge offers Install: the shells' preloads
      // give `arroxyShell.update.install` and old Arroxy's `appApi.updater.install`.
      const { expression } = call.params;
      if (expression.startsWith("typeof ")) {
        const named = expression.replaceAll("?.", ".");
        const offers =
          (bridge === "new" && named.includes("window.arroxyShell.update.install")) ||
          (bridge === "old" && named.includes("window.appApi.updater.install"));
        return void reply({ result: { type: "boolean", value: offers } });
      }
      if (bridge === undefined) {
        elsewhere++;
        const description = "TypeError: Cannot read properties of undefined (reading 'updater')";
        return void reply({ exceptionDetails: { text: "Uncaught", exception: { description } } });
      }
      expressions.push(expression);
      const answer = answers[asked++] ?? "handed";
      if (answer === "hang") return;
      // The app quits as it hands the update over, as a real one does.
      if (answer === "handed" || answer === "reset") app.emit("exit", 0, null);
      // An app that is killed as it installs drops the connection with no close.
      if (answer === "reset") return void socket.destroy();
      setTimeout(
        () =>
          reply(
            answer === "handed"
              ? { result: { type: "string", value: "handed" } }
              : { exceptionDetails: { text: "Uncaught", exception: { description: answer } } },
          ),
        slow,
      );
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return {
    app,
    server,
    port: (server.address() as AddressInfo).port,
    asked: () => asked,
    elsewhere: () => elsewhere,
    expressions: () => expressions,
  };
};

let open: http.Server | undefined;
afterEach(() => void open?.close());

describe("taking the update through the window", () => {
  it("asks Install again until the offer has reached the core, then passes once the app has quit and a core holds the folder again", async () => {
    const f = await fakeApp(["Error: There is no update to install", "handed"]);
    open = f.server;
    let looks = 0;
    const report = await takeUpdate({
      app: "app",
      data: "data",
      port: f.port,
      clock: virtual(),
      launch: (args) => {
        expect(args).toEqual([`--remote-debugging-port=${String(f.port)}`]);
        return { process: f.app as never };
      },
      // The old core's lock is gone until the relaunched app's core takes it.
      held: () => ++looks > 2,
    });
    expect(report.steps.map((s) => [s.name, s.verdict])).toEqual([
      ["window", "passed"],
      ["install", "passed"],
      ["exit", "passed"],
      ["relaunch", "passed"],
    ]);
    expect(f.asked()).toBe(2);
    expect(report.passed).toBe(true);
  });

  it("counts an app that resets the connection while Install runs as one that quit to install, not as a window that refused", async () => {
    const f = await fakeApp(["reset"]);
    open = f.server;
    const report = await takeUpdate({
      app: "app",
      data: "data",
      port: f.port,
      clock: virtual(),
      launch: () => ({ process: f.app as never }),
      held: () => true,
    });
    expect(report.steps.map((s) => [s.name, s.verdict])).toEqual([
      ["window", "passed"],
      ["install", "passed"],
      ["exit", "passed"],
      ["relaunch", "passed"],
    ]);
    // Asked once: a reset after the connection was made isn't a refusal to ask again.
    expect(f.asked()).toBe(1);
    expect(report.steps[1]!.detail).toEqual({ by: "window closed" });
  });

  it("takes old Arroxy's update through its own bridge, started with a loopback feed in its environment that is gone once the pass ends, asking again while its check hasn't found the release", async () => {
    const f = await fakeApp(["Error: Please check update first", "handed"], ["old"]);
    open = f.server;
    const feed = fs.mkdtempSync(path.join(os.tmpdir(), "take-old-feed-"));
    fs.writeFileSync(path.join(feed, "latest.yml"), "version: 1.0.0\n");
    let url: string | undefined;
    const report = await takeUpdate({
      app: "app",
      data: "data",
      of: "old",
      feed,
      port: f.port,
      clock: virtual(),
      launch: () => {
        url = process.env["ARROXY_UPDATE_FEED_URL"];
        return { process: f.app as never };
      },
      held: () => true,
    });
    expect(report.passed).toBe(true);
    expect(f.asked()).toBe(2);
    expect(f.expressions()[0]).toContain("window.appApi.updater.install()");
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/feed\/$/);
    expect(process.env["ARROXY_UPDATE_FEED_URL"]).toBeUndefined();
  });

  it("calls Install in the window whose bridge offers it, not in a page the app lists before it, as old Arroxy's hidden token window", async () => {
    const f = await fakeApp(["handed"], [undefined, "old", undefined]);
    open = f.server;
    const feed = fs.mkdtempSync(path.join(os.tmpdir(), "take-old-feed-"));
    fs.writeFileSync(path.join(feed, "latest.yml"), "version: 1.0.0\n");
    const report = await takeUpdate({
      app: "app",
      data: "data",
      of: "old",
      feed,
      port: f.port,
      clock: virtual(),
      limit: 200,
      poll: 10,
      launch: () => ({ process: f.app as never }),
      held: () => true,
    });
    expect(report.passed).toBe(true);
    expect(f.asked()).toBe(1);
    expect(f.elsewhere()).toBe(0);
  });

  it("fails old Arroxy's window step and skips the rest, opening nothing, when it is given no folder to serve as its feed", async () => {
    const report = await takeUpdate({
      app: "app",
      data: "data",
      of: "old",
      launch: () => {
        throw new Error("the app was opened");
      },
    });
    expect(report.passed).toBe(false);
    expect(report.steps.map((s) => [s.name, s.verdict])).toEqual([
      ["window", "failed"],
      ["install", "skipped"],
      ["exit", "skipped"],
      ["relaunch", "skipped"],
    ]);
  });

  it("fails Install with the window's last answer, skipping the steps after it, when the app never takes the update", async () => {
    const f = await fakeApp(Array.from({ length: 50 }, () => "Error: The download failed"));
    open = f.server;
    const report = await takeUpdate({
      app: "app",
      data: "data",
      port: f.port,
      clock: virtual(),
      limit: 200,
      poll: 10,
      launch: () => ({ process: f.app as never }),
      held: () => true,
    });
    expect(report.passed).toBe(false);
    expect(report.steps.map((s) => [s.name, s.verdict])).toEqual([
      ["window", "passed"],
      ["install", "failed"],
      ["exit", "skipped"],
      ["relaunch", "skipped"],
    ]);
    expect(String(report.steps[1]!.detail["message"])).toContain("The download failed");
  });

  // Bug: each look waited only the time left on the step's clock, so a
  // look begun near the limit timed out before the window answered, and
  // the step said the window never answered.
  it("takes the update on a look begun just before the step's limit, the window answering after it", async () => {
    const f = await fakeApp(["Error: There is no update to install", "handed"], ["new"], 200);
    open = f.server;
    const report = await takeUpdate({
      app: "app",
      data: "data",
      port: f.port,
      clock: virtual(),
      limit: 1000,
      poll: 950,
      launch: () => ({ process: f.app as never }),
      held: () => true,
    });
    expect(report.steps[1]).toMatchObject({ name: "install", verdict: "passed" });
  });

  it.each([
    [
      "answers once, then never",
      ["Error: The download failed", "hang", "hang"],
      "Install never took: Error: The download failed",
    ],
    [
      "never answers",
      ["hang", "hang", "hang"],
      "Install never took: the window didn't answer in time",
    ],
  ] as const)("fails Install saying so when the window %s", async (_, answers, said) => {
    const f = await fakeApp(answers);
    open = f.server;
    const report = await takeUpdate({
      app: "app",
      data: "data",
      port: f.port,
      clock: virtual(),
      limit: 100,
      poll: 40,
      launch: () => ({ process: f.app as never }),
      held: () => true,
    });
    expect(report.steps[1]).toMatchObject({ name: "install", verdict: "failed" });
    expect(report.steps[1]!.detail["message"]).toBe(said);
  });
});
