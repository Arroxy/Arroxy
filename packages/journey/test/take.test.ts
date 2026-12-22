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

  // The app quits `quits` ms after Install took, and a core holds the data
  // folder again `reopens` ms after that.
  it.each([
    [
      "passes an app that takes 9 minutes to quit and 9 to run again",
      9,
      9,
      [
        ["passed", 9],
        ["passed", 9],
      ],
    ],
    [
      "fails one that hasn't quit in 10 minutes",
      11,
      0,
      [
        ["failed", 10],
        ["skipped", 0],
      ],
    ],
    [
      "fails one that doesn't run again in 10 minutes",
      1,
      11,
      [
        ["passed", 1],
        ["failed", 10],
      ],
    ],
  ] as const)("%s, with the time each took", async (_, quits, reopens, took) => {
    const f = await fakeApp(["Error: not yet", "handed"]);
    open = f.server;
    const minute = 60_000;
    const launched = new EventEmitter();
    const time = virtual();
    let handed: number | undefined;
    let quit: number | undefined;
    // The fake app says it ended as it hands the update over, when Install took.
    f.app.once("exit", () => (handed = time.now()));
    const report = await takeUpdate({
      app: "app",
      data: "data",
      port: f.port,
      clock: {
        now: time.now,
        sleep: async (ms) => {
          await time.sleep(ms);
          if (handed === undefined || quit !== undefined) return;
          if (time.now() - handed < quits * minute) return;
          quit = time.now();
          launched.emit("exit", 0, null);
        },
      },
      poll: 1000,
      launch: () => ({ process: launched as never }),
      held: () => quit !== undefined && time.now() - quit >= reopens * minute,
    });
    expect(report.steps.slice(2).map((s) => [s.verdict, s.ms / minute])).toEqual(took);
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
