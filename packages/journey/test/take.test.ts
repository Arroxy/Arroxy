// Taking the update through a window's debugging port, against a fake one: an
// HTTP server that lists the app's pages and speaks the little of the websocket
// protocol and of Chrome's DevTools protocol that `Runtime.evaluate` needs.
// Hand-written; modeled on what an Electron app's `--remote-debugging-port`
// answers (`/json` and a page's `webSocketDebuggerUrl`, checked on the Linux
// test VM with the AppImage of 2026-12-03).

import { EventEmitter } from "node:events";
import * as fs from "node:fs";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import type { Duplex } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import { takeUpdate } from "../src/take.ts";
import type { Clock } from "../src/window.ts";
import { accept, frame, unframe } from "./devtools.fake.ts";

/**
 * A clock the test sets: a wait moves it on at once, so no limit takes real
 * time, and an answer is late only when the test says so (`expire`), never
 * because the computer was slow to give it.
 */
const virtual = (): Clock & { readonly expire: () => void } => {
  let at = 0;
  const waiting = new Set<() => void>();
  return {
    now: () => at,
    sleep: (ms) => {
      at += ms;
      return Promise.resolve();
    },
    timer: (_, late) => {
      waiting.add(late);
      return () => void waiting.delete(late);
    },
    expire: () => {
      for (const late of waiting) late();
    },
  };
};

/**
 * An app whose window answers each Install with the next of `answers`: a
 * message to throw, or `handed`.  `pages` lists its pages in `/json`'s
 * order, each naming the bridge its preload gives it, the new app's or old
 * Arroxy's, or none; a page asked whether it offers Install says so only for
 * an expression that names its own bridge, and one without a bridge throws
 * on Install as a real one does, counting it in `elsewhere`.  An answer
 * `hang` is never given: `hung` is called instead.
 */
const fakeApp = async (
  answers: ReadonlyArray<string | "handed" | "reset" | "hang">,
  pages: ReadonlyArray<"new" | "old" | undefined> = ["new"],
  hung: () => void = () => {},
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
    accept(req, socket);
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
      if (answer === "hang") return hung();
      // The app quits as it hands the update over, as a real one does.
      if (answer === "handed" || answer === "reset") app.emit("exit", 0, null);
      // An app that is killed as it installs drops the connection with no close.
      if (answer === "reset") return void socket.destroy();
      reply(
        answer === "handed"
          ? { result: { type: "string", value: "handed" } }
          : { exceptionDetails: { text: "Uncaught", exception: { description: answer } } },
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
        ...time,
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
    const clock = virtual();
    const f = await fakeApp(answers, ["new"], clock.expire);
    open = f.server;
    const report = await takeUpdate({
      app: "app",
      data: "data",
      port: f.port,
      clock,
      limit: 100,
      poll: 40,
      launch: () => ({ process: f.app as never }),
      held: () => true,
    });
    expect(report.steps[1]).toMatchObject({ name: "install", verdict: "failed" });
    expect(report.steps[1]!.detail["message"]).toBe(said);
  });
});
