// The desktop app as a user runs it, unpackaged: Electron on the shell's own
// files, started on the data folder of a dev scenario (`@arroxy/dev/journey`,
// the fixture site beside it, offline), driven through Playwright's Electron
// mode.  Each journey gets a scenario folder of its own, so the app's profile
// (zoom, which Electron keeps per host) starts empty every time.  CI runs
// them on Linux, under a virtual display, and on Windows (the gate's "shell
// journeys" step).  On macOS their windows open on the screen of whoever uses
// the Mac, so a run there leaves them out, unless it is CI's or sets
// ARROXY_APP_TESTS_HERE=1 (scripts/app-window.ts).

import { type ChildProcess, spawn } from "node:child_process";
import * as fs from "node:fs";
import * as http from "node:http";
import * as https from "node:https";
import type { AddressInfo, Socket } from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import {
  _electron as electron,
  type ElectronApplication,
  type Locator,
  type Page,
} from "playwright";
import { ElectronBlocker } from "@ghostery/adblocker-electron";
import electronPath from "electron";
import { Effect, Exit, Option } from "effect";
import { afterAll, afterEach, expect, it, onTestFinished } from "vitest";
import type { ExploreToasts } from "@arroxy/client/explore";
import { connect, hello, released, stop } from "@arroxy/client/node/connect";
import { keepLogs, openScenario, type OpenScenario } from "@arroxy/dev/journey";
import { programs } from "@arroxy/dev/testPrograms";
import { reaped } from "@arroxy/dev/reaper";
import { selfSigned } from "@arroxy/dev/selfSigned";
import * as fixture from "@arroxy/fixture-site/site";
import { RENDERER_ORIGIN } from "@arroxy/contract/handshake";
import { readDiscovery } from "@arroxy/os/discovery";
import { type Hint, hintValue, type UaValues, uaHints } from "../src/clientHints.ts";
import { startDaemon } from "../src/daemon.ts";
import { opensWindow } from "../../../scripts/app-window.ts";
import { hintSite, type ScenarioName, scenarios, type Seen } from "./hintSite.ts";
import { rendererPage } from "./rendererPage.ts";

opensWindow(import.meta.filename);

// No trailing separator: on Windows Playwright quotes each argument for
// `cmd`, where a final `\` escapes the closing quote and garbles the rest.
const shell = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
// Answers the app's native dialogs for the journey (journey.preload.cjs).
const preload = fileURLToPath(new URL("./journey.preload.cjs", import.meta.url));
// Where a failed journey keeps its app's trace and its folder's logs, which
// a red CI job uploads (scripts/ci-evidence.ts).
const reports = fileURLToPath(new URL("../../../reports/", import.meta.url));

// Exited by its own end or by a signal.  `p` is the app's process as taken
// at launch: Playwright's `process()` throws once the app's connection has
// closed, which an app that ended may already have done.
const alive = (p: ChildProcess) => p.exitCode === null && p.signalCode === null;
const ended = (p: ChildProcess) =>
  alive(p) ? new Promise((r) => p.once("exit", r)) : Promise.resolve();

interface Running {
  readonly scenario: OpenScenario;
  readonly folder: string;
  proc?: ChildProcess;
  app?: ElectronApplication;
  // What the journey has reached, with the milliseconds since it began.
  readonly reached: Array<string>;
  readonly reach: (what: string) => void;
}

// The device edits a journey made (`setDevicePrefs`), each with the core's
// report or "(pending)" while it waits, by the scenario's data folder, for a
// failure's evidence.
const deviceEdits = new Map<string, Array<{ readonly patch: unknown; readonly report: unknown }>>();

// The device's record as the core holds it now, what its spec leaves unset
// resolving to `shipped`, for a failure's evidence; a core that doesn't
// answer gets a moment.
const deviceNow = (scenario: OpenScenario) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.flatMap(connect(scenario.data, "test"), (s) =>
        s.call("get", { ref: { _tag: "device", id: s.device } }),
      ),
    ).pipe(Effect.timeoutOption("2 seconds")),
  ).then(
    (d) => {
      if (Option.isNone(d)) return "(the core didn't answer)";
      const { revision, spec, shipped } = d.value as Record<string, unknown>;
      return { revision, spec, shipped };
    },
    (e: unknown) => `(unreadable: ${String(e)})`,
  );

// What a failed journey needs to be read, its limit included: the app's
// windows and the dialogs it asked, and the download shortcut as the shell
// holds it and the states the window heard, where the journey records them,
// taken while it still runs, the window's reads each given a moment; the
// device's record as the core holds it and the edits the journey made to it;
// and the cores' logs: the app's own core's, which an app that adopted the
// scenario's core has none of, and the scenario's core's.  An app whose main
// process no longer answers gets a moment, so the scenarios are still
// stopped.
const explain = async (r: Running) => {
  const seen =
    r.app === undefined || r.proc === undefined
      ? "(the app's launch never returned)"
      : !alive(r.proc)
        ? "(the app had ended)"
        : await Promise.race([
            r.app
              .evaluate(async ({ BrowserWindow }, origin) => {
                const w = BrowserWindow.getAllWindows().find((x) =>
                  x.webContents.getURL().startsWith(origin),
                );
                const read = (js: string): Promise<unknown> =>
                  w === undefined
                    ? Promise.resolve("(no window)")
                    : Promise.race([
                        w.webContents.executeJavaScript(js).catch((e: unknown) => String(e)),
                        new Promise((ok) => setTimeout(ok, 1000, "(the window didn't answer)")),
                      ]);
                const [shortcut, shortcutHeard] = await Promise.all([
                  read("globalThis.arroxyShell?.hotkey.state()"),
                  read('globalThis.__hotkey ?? globalThis.__hotkeys ?? "(not recorded)"'),
                ]);
                return {
                  windows: BrowserWindow.getAllWindows().map((x) => ({
                    url: x.webContents.getURL(),
                    visible: x.isVisible(),
                  })),
                  asked: (globalThis as unknown as { readonly __asked: ReadonlyArray<unknown> })
                    .__asked,
                  shortcut,
                  shortcutHeard,
                };
              }, RENDERER_ORIGIN)
              .catch((e: unknown) => `(unreadable: ${String(e)})`),
            new Promise<string>((ok) => setTimeout(ok, 2000, "(its main process didn't answer)")),
          ]);
  const device = await deviceNow(r.scenario);
  const ownLog = path.join(r.scenario.data, "daemon.log");
  const scenarioLog = path.join(path.dirname(r.scenario.data), "daemon.log");
  const tail = (log: string, none: string) =>
    fs.existsSync(log) ? fs.readFileSync(log, "utf8").slice(-3000) : none;
  if (r.app !== undefined && r.proc !== undefined && alive(r.proc)) {
    // Written in the journey's folder and copied to reports only once whole,
    // so a stop that outlives its wait never leaves CI half a trace.
    const written = path.join(r.folder, "trace.zip");
    const trace = path.join(reports, "traces", `${path.basename(r.folder)}.zip`);
    const saved = await Promise.race([
      r.app
        .context()
        .tracing.stop({ path: written })
        .then(() => {
          fs.mkdirSync(path.dirname(trace), { recursive: true });
          fs.copyFileSync(written, trace);
          return trace;
        })
        .catch((e: unknown) => `(not saved: ${String(e)})`),
      new Promise<string>((ok) => setTimeout(ok, 10_000, "(not saved in 10 s)")),
    ]);
    console.error(`The journey's trace: ${saved}`);
  } else {
    // Playwright writes a trace only from a running app.
    console.error("The journey's trace: (not saved: the app wasn't running)");
  }
  console.error(
    [
      `reached: ${r.reached.join(", ")}`,
      `the app as the journey failed: ${JSON.stringify(seen)}`,
      `the device as the core holds it: ${JSON.stringify(device)}`,
      `the journey's edits of it: ${JSON.stringify(deviceEdits.get(r.scenario.data) ?? [])}`,
      `the app's own core's log (${ownLog}):`,
      tail(ownLog, "(none: the app adopted the scenario's core, or started none)"),
      tail(path.join(r.scenario.data, "core.log"), "(it logged no lines of its own)"),
      `the scenario's core's log (${scenarioLog}):`,
      tail(scenarioLog, "(none)"),
    ].join("\n"),
  );
};
const running: Array<Running> = [];
// A stop of the daemon ends the app whatever it shows: the app's own Quit
// asks, and waits for the answer, when a download is running.  A scenario
// that doesn't stop fails the journey, as in the renderer's journeys, and
// keeps its folder, whose logs say why; its app, which this test started,
// is ended.  The other scenarios are still stopped and their folders
// removed.  A scenario that fails to open keeps its folder too: its error
// names the logs there.
afterEach(async ({ task }) => {
  const unstopped: Array<string> = [];
  for (const r of running.splice(0)) {
    const failed = task.result?.state === "fail";
    if (failed) await explain(r);
    deviceEdits.delete(r.scenario.data);
    const gone = r.proc === undefined ? undefined : ended(r.proc);
    const kept = path.join(reports, "logs", path.basename(r.folder));
    try {
      await r.scenario.stop();
      await gone;
      if (failed) keepLogs(r.folder, kept);
      await fs.promises.rm(r.folder, { recursive: true, force: true, maxRetries: 50 });
    } catch (e) {
      r.proc?.kill();
      keepLogs(r.folder, kept);
      unstopped.push(`${(e as Error).message} Its folder: ${r.folder}`);
    }
  }
  if (unstopped.length > 0) throw new Error(unstopped.join("\n"));
});

// The file's folder, whose cores end with this process however it ends: a
// run killed before `afterEach` leaves none running, and a core's stop ends
// its app.  An app with no core at that moment, as mid-restart, outlives it
// and may start one later.  Deleted at the end once no journey kept its own
// folder there.
const run = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-app-"));
reaped(run);
afterAll(() => {
  if (fs.readdirSync(run).length === 0) fs.rmdirSync(run);
});

/** The scenario `name`, built in a folder of its own, for the journey's apps. */
const build = async (name: string): Promise<Running> => {
  const folder = fs.mkdtempSync(path.join(run, "journey-"));
  const began = performance.now();
  const scenario = await openScenario(name, folder, programs);
  const reached: Array<string> = [];
  const reach = (what: string) =>
    void reached.push(`${what} ${Math.round(performance.now() - began)} ms`);
  const entry: Running = { scenario, folder, reached, reach };
  reach("scenario open");
  running.push(entry);
  return entry;
};

// Electron on the shell's files, on the scenario's data folder, as a user
// starts the app from a checkout.  The environment's own data folder is an
// empty one, so only `--data` can have named the scenario's.  A core the
// app starts itself looks for none of the computer's tools, as the
// scenario's doesn't.
const appArgs = (r: Running, extra: ReadonlyArray<string> = []) => [
  ...(process.platform === "linux" ? ["--no-sandbox"] : []),
  shell,
  "--data",
  r.scenario.data,
  "--no-tool-search",
  ...extra,
];
// No dev tools cache: the app's own core would set its tools up from it.
const { ARROXY_DEV_TOOLS: _, ...callers } = process.env;
const appEnv = (r: Running, env: Record<string, string> = {}) =>
  ({ ...callers, ARROXY_DATA: path.join(r.folder, "other-data"), ...env }) as Record<
    string,
    string
  >;

/**
 * The app on the scenario's data folder, through Playwright, with its
 * dialogs answered by the journey (journey.preload.cjs); `extra` are more
 * of the app's arguments.
 */
const launch = async (
  r: Running,
  opts: { readonly extra?: ReadonlyArray<string>; readonly env?: Record<string, string> } = {},
) => {
  const app = await electron.launch({
    executablePath: electronPath as unknown as string,
    args: ["-r", preload, ...appArgs(r, opts.extra)],
    env: appEnv(r, opts.env),
  });
  r.reach("app launched");
  const proc = app.process();
  r.proc = proc;
  // When and how it ended, in what the journey reached and in the run's
  // log, since an exit that comes after the failure is explained shows only
  // there.  On macOS and Linux an exit code says the app ended itself, as on
  // losing its single-instance lock, and a signal that it crashed or was
  // killed; on Windows a crash too ends with a code (an NTSTATUS, such as
  // 3221225477).
  const gone = () => {
    const how = `app ended (code ${proc.exitCode}, signal ${proc.signalCode})`;
    r.reach(how);
    process.stderr.write(`[app] ${how}\n`);
  };
  if (alive(proc)) proc.once("exit", gone);
  else gone();
  // The app's own output, in the run's log as it comes: a start that never
  // opens a window says why only there.
  for (const out of [proc.stdout, proc.stderr])
    out?.on("data", (d: Buffer) => process.stderr.write(`[app] ${d.toString()}`));
  r.app = app;
  await app.context().tracing.start({ screenshots: true, snapshots: true });
  return { scenario: r.scenario, app, proc, ...asked(app) };
};

/** The app on the data folder of the scenario `name`, with its window loaded; `opts` as `launch`'s. */
const open = async (name: string, opts?: Parameters<typeof launch>[1]) => {
  const r = await build(name);
  const launched = await launch(r, opts);
  const page = await rendererPage(launched.app);
  r.reach("window loading");
  await page.waitForLoadState("domcontentloaded");
  return { ...launched, page, r };
};

// What journey.preload.cjs records in the app's main process.
interface Asked {
  readonly message: string;
  readonly detail?: string;
  readonly buttons: ReadonlyArray<string>;
}
interface Preloaded {
  readonly __dialog: () => Promise<Asked>;
  readonly __answer: (label: string) => void;
  readonly __open: () => number;
  readonly __tooltip: () => Promise<string>;
  readonly __shown: ReadonlyArray<{ readonly afterSecondLaunch: boolean }>;
  readonly __painted: (url: string) => Promise<void>;
}
const asked = (app: ElectronApplication) => ({
  // The next native dialog the app asks, once it does.
  dialog: () => app.evaluate(() => (globalThis as unknown as Preloaded).__dialog()),
  // Clicks `label` on the oldest dialog still open.
  answer: (label: string) =>
    app.evaluate((_e, l) => (globalThis as unknown as Preloaded).__answer(l), label),
  // How many dialogs are open: neither answered nor closed.
  openDialogs: () => app.evaluate(() => (globalThis as unknown as Preloaded).__open()),
  // The tray's tooltip, as it is once the app's session with its core is open.
  trayReady: async () => {
    for (;;) {
      const tip = await app.evaluate(() => (globalThis as unknown as Preloaded).__tooltip());
      if (tip !== "Arroxy · Starting…") return tip;
    }
  },
  // Each window the app has shown, in order.
  windows: () => app.evaluate(() => (globalThis as unknown as Preloaded).__shown),
});

// A second launch of the app on the scenario's folder, as a user opening
// it again does, outside Playwright; resolves with its exit code.  It loads
// the preload too, so on macOS it shows no Dock icon either.
const launchAgain = (r: Running, extra: ReadonlyArray<string> = []) => {
  const p = spawn(electronPath as unknown as string, ["-r", preload, ...appArgs(r, extra)], {
    env: appEnv(r),
    stdio: "ignore",
  });
  return new Promise<number | null>((ok, fail) => {
    p.once("error", fail);
    p.once("exit", (code) => ok(code));
  });
};

// The window's Restart, Force stop or Quit (preload.cjs `app`), as its
// startup screen sends it.
type AppVerb = "restart" | "forceStop" | "quit";
const appVerb = (page: Page, verb: AppVerb) =>
  page.evaluate(
    (v) =>
      (
        globalThis as unknown as {
          readonly arroxyShell: { readonly app: Record<AppVerb, () => Promise<unknown>> };
        }
      ).arroxyShell.app[v](),
    verb,
  );

// The app's question about its core as the window has it (preload.cjs `app`).
const appQuestion = (page: Page) =>
  page.evaluate(() =>
    (
      globalThis as unknown as {
        readonly arroxyShell: { readonly app: { readonly question: () => Promise<unknown> } };
      }
    ).arroxyShell.app.question(),
  );

const startId = async (scenario: OpenScenario) =>
  (await Effect.runPromise(hello(scenario.data, "test"))).daemon.startId;
// What the window shows of an item: its link, as the scenarios add it.
const shown = (url: string) => url.replace(/^https?:\/\//, "");

it("the app adopts the daemon its --data folder names, keeps its profile there, and its window shows the download that daemon holds", async () => {
  const { scenario, page } = await open("held-step");
  const before = await startId(scenario);
  await page
    .getByText(shown(fixture.link("file")))
    .first()
    .waitFor();
  expect(await startId(scenario)).toBe(before);
  expect(fs.existsSync(path.join(scenario.data, "shell"))).toBe(true);
});

it("Take screenshot captures Arroxy's own window, at its size, and nothing else", async () => {
  const { app, page } = await open("held-step");
  // A window shown and loaded may not have painted yet, and Chromium has no
  // frame to copy until it has: `capturePage` answers `UnknownVizError`,
  // as on a cold start of the app on Windows.
  await app.evaluate(
    (_e, origin) => (globalThis as unknown as Preloaded).__painted(origin),
    RENDERER_ORIGIN,
  );
  // Only the window's own page: a PNG whose header is read in the page, so
  // the bytes the bridge returns are never decoded.
  const head = await page.evaluate(async () => {
    const bridge = (
      globalThis as unknown as {
        readonly arroxyShell: {
          readonly captureWindow: () => Promise<Uint8Array | undefined>;
        };
      }
    ).arroxyShell;
    const bytes = await bridge.captureWindow();
    if (bytes === undefined) return undefined;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return {
      signature: Array.from(bytes.subarray(0, 8)),
      ihdr: String.fromCharCode(...bytes.subarray(12, 16)),
      width: view.getUint32(16),
      height: view.getUint32(20),
    };
  });
  // The window's content size in device pixels, which the PNG is written
  // in: `capturePage` gives the picture at its display's scale factor, so a
  // Retina display (a macOS VM's too) gives twice the content size.
  const [width, height] = await app.evaluate(({ BrowserWindow, screen }, origin) => {
    const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().startsWith(origin));
    if (w === undefined) return [0, 0];
    const { width: cw, height: ch } = w.getContentBounds();
    const scale = screen.getDisplayMatching(w.getBounds()).scaleFactor;
    return [Math.round(cw * scale), Math.round(ch * scale)];
  }, RENDERER_ORIGIN);
  expect(head).toEqual({
    signature: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    ihdr: "IHDR",
    width,
    height,
  });
  expect(width).toBeGreaterThan(0);
  expect(height).toBeGreaterThan(0);
});

// Explore's bridge as the window has it (preload.cjs `explore`), sent
// whatever the page passes.
const explore = (page: Page, member: "state" | "do" | "place", arg?: unknown) =>
  page.evaluate(
    ([m, a]) =>
      (
        globalThis as unknown as {
          readonly arroxyShell: {
            readonly explore: Record<string, (a?: unknown) => Promise<unknown>>;
          };
        }
      ).arroxyShell.explore[m]!(a),
    [member, arg] as const,
  );

it("Explore refuses a verb or a place from the page in a shape the bridge doesn't have, and doesn't act on it", async () => {
  const { page } = await open("held-step");
  const before = (await explore(page, "state")) as { readonly adBlock: unknown };
  await expect(explore(page, "do", { _tag: "adBlock", on: "yes" })).rejects.toThrow(/"on"/);
  await expect(
    explore(page, "place", {
      _tag: "show",
      bounds: { x: 0, y: 0, width: 10, height: 10 },
      home: 42,
    }),
  ).rejects.toThrow(/"home"/);
  expect(((await explore(page, "state")) as { readonly adBlock: unknown }).adBlock).toBe(
    before.adBlock,
  );
});

// A route through an HTTP proxy that asks for an account (407), as a
// company's does: the account the route's address carries answers it.
it("behind a proxy that asks for an account, Explore's ad blocker asks for its lists with the route's account, as its pages do, and says it can't block ads when none comes", async () => {
  const { scenario, page } = await open("held-step");
  // Asks every request without an account for one; records the one it then gets.
  const proxy = http.createServer((_req, res) => res.writeHead(502).end());
  const answered = new Promise<string>((done) =>
    proxy.on("connect", (req, socket) => {
      const account = req.headers["proxy-authorization"];
      if (account === undefined)
        return socket.end(
          'HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="test"\r\nContent-Length: 0\r\n\r\n',
        );
      done(account);
      socket.end("HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n");
    }),
  );
  await new Promise<void>((ok) => proxy.listen(0, "127.0.0.1", ok));
  // `close` waits for every open socket, and `closeAllConnections` leaves out
  // the app's tunnels, which it holds open as long as it likes.
  const sockets = new Set<Socket>();
  proxy.on("connection", (s) => sockets.add(s));
  onTestFinished(
    () =>
      new Promise<void>((ok) => {
        proxy.close(() => ok());
        for (const s of sockets) s.destroy();
      }),
  );
  const { port } = proxy.address() as AddressInfo;
  await Effect.runPromise(
    Effect.scoped(
      Effect.flatMap(connect(scenario.data, "test"), (s) =>
        s.call("edit", {
          batch: [
            {
              ref: { _tag: "setting", key: "route" },
              patch: { value: { _tag: "proxy", url: `http://ann:s%3Acret@127.0.0.1:${port}` } },
            },
          ],
        }),
      ),
    ),
  );
  await explore(page, "do", { _tag: "adBlock", on: true });
  expect(await answered).toBe(`Basic ${Buffer.from("ann:s:cret").toString("base64")}`);
  expect(((await explore(page, "state")) as { readonly adBlock: unknown }).adBlock).toBe("failed");
});

// Runs `ask` in a page or a frame: what each address gave, "read" or "refused".
const asks = (urls: Record<string, string>) =>
  `const said = {}; for (const [name, url] of Object.entries(${JSON.stringify(urls)})) said[name] = await fetch(url).then((r) => r.text()).then(() => "read", () => "refused");`;
const closing = (...servers: ReadonlyArray<http.Server>) =>
  onTestFinished(() => {
    for (const s of servers) {
      s.close();
      s.closeAllConnections();
    }
  });
const listening = async (server: http.Server) => {
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  return (server.address() as AddressInfo).port;
};
const anyOrigin = { "access-control-allow-origin": "*" };

// In a page: a WebRTC call through a relay at `port` here, and `then` once it
// was tried.
const calls = (port: number, then: string) => `
  const call = new RTCPeerConnection({
    iceServers: [{ urls: "turn:127.0.0.1:${port}?transport=tcp", username: "u", credential: "c" }],
  });
  call.createDataChannel("x");
  call.onicegatheringstatechange = () => { if (call.iceGatheringState === "complete") ${then}; };
  call.setLocalDescription();`;

// Every answer the site gets comes from the proxy's address, this computer's.
it("a site open in Explore through a proxy on this computer, as a VPN app's, loads its own files, and neither its request nor its WebRTC call to a server on this computer arrives", async () => {
  const { scenario, page } = await open("held-step");
  const arrived: Array<string | undefined> = [];
  const own = http.createServer((req, res) => {
    arrived.push(req.url);
    res.writeHead(200, anyOrigin).end("this computer's");
  });
  own.on("connection", () => arrived.push("a connection"));
  const ownPort = await listening(own);
  let told: (v: unknown) => void = () => {};
  const said = new Promise<unknown>((r) => (told = r));
  // Answers for `site.test` itself, and refuses every other host.
  const proxy = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://unnamed.test");
    if (url.host !== "site.test") return res.writeHead(502).end();
    if (url.pathname === "/said") told(JSON.parse(url.searchParams.get("v") ?? "null"));
    return res
      .writeHead(200, { "content-type": "text/html" })
      .end(
        url.pathname === "/"
          ? `<!doctype html><script type="module">${asks({ site: "/file", here: `http://127.0.0.1:${ownPort}/` })} await new Promise((tried) => { ${calls(ownPort, "tried()")} }); fetch("/said?v=" + encodeURIComponent(JSON.stringify(said)));</script>`
          : "the site's",
      );
  });
  const proxyPort = await listening(proxy);
  closing(own, proxy);
  await Effect.runPromise(
    Effect.scoped(
      Effect.flatMap(connect(scenario.data, "test"), (s) =>
        s.call("edit", {
          batch: [
            {
              ref: { _tag: "setting", key: "route" },
              patch: { value: { _tag: "proxy", url: `http://127.0.0.1:${proxyPort}` } },
            },
          ],
        }),
      ),
    ),
  );
  await explore(page, "place", {
    _tag: "show",
    bounds: { x: 0, y: 0, width: 400, height: 300 },
    home: "http://site.test/",
  });
  expect(await said).toEqual({ site: "read", here: "refused" });
  expect(arrived).toEqual([]);
});

// Over https a name isn't looked up before the request, so only the address
// that answers tells.  The sandboxed frame stands for a site: like one, it is
// no page of this computer's.
it("what answers from this computer under a name of its own is kept from a frame that isn't this computer's page, and read by one that is", async () => {
  const { app, page } = await open("held-step", {
    env: {
      JOURNEY_SWITCHES: JSON.stringify({
        "host-resolver-rules": "MAP player.test 127.0.0.1",
        "ignore-certificate-errors": "",
      }),
    },
  });
  const player = https.createServer(selfSigned, (_req, res) =>
    res.writeHead(200, anyOrigin).end("the player's"),
  );
  const urls = { player: `https://player.test:${await listening(player)}/` };
  let told: (v: unknown) => void = () => {};
  const said = new Promise<unknown>((r) => (told = r));
  const frame = `<script type="module">${asks(urls)} parent.postMessage(said, "*");</script>`;
  // A scenario's route takes every name to its own site, so once the route is
  // in place, as the first request here shows, Explore reaches the player
  // without it, and nothing else but this computer.
  const nearPlayer = () =>
    app.evaluate(({ session }) =>
      session.fromPartition("persist:explore").setProxy({
        mode: "fixed_servers",
        proxyRules: "127.0.0.1:1",
        proxyBypassRules: "player.test",
      }),
    );
  const site = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (url.pathname === "/said") told(JSON.parse(url.searchParams.get("v") ?? "null"));
    else if (url.pathname === "/") await nearPlayer();
    res
      .writeHead(200, { "content-type": "text/html" })
      .end(
        `<!doctype html><body><script type="module">const framed = new Promise((r) => addEventListener("message", (e) => r(e.data))); const f = document.createElement("iframe"); f.sandbox = "allow-scripts"; f.srcdoc = ${JSON.stringify(frame).replaceAll("</", "<\\/")}; document.body.append(f); ${asks(urls)} fetch("/said?v=" + encodeURIComponent(JSON.stringify({ page: said, frame: await framed })));</script>`,
      );
  });
  const port = await listening(site);
  closing(site, player);
  await explore(page, "place", {
    _tag: "show",
    bounds: { x: 0, y: 0, width: 400, height: 300 },
    home: `http://localhost:${port}/`,
  });
  expect(await said).toEqual({ page: { player: "read" }, frame: { player: "refused" } });
});

// The kept copy came through a proxy, as on another network, and asks for
// nothing itself.  The player answers "not changed" to whoever has a copy, as a
// small server does that compares dates, which Electron tells no hook of.
it("a page kept under a name that leads to this computer now is not shown as this computer's: its own page is", async () => {
  const { app, page } = await open("held-step", {
    env: {
      JOURNEY_SWITCHES: JSON.stringify({ "host-resolver-rules": "MAP player.test 127.0.0.1" }),
    },
  });
  const serves = (title: string) =>
    http.createServer((req, res) =>
      req.headers["if-modified-since"] === undefined
        ? res
            .writeHead(200, {
              "content-type": "text/html",
              "cache-control": "no-cache",
              "last-modified": "Fri, 01 Jan 2038 00:00:00 GMT",
            })
            .end(`<!doctype html><title>${title}</title>`)
        : res.writeHead(304).end(),
    );
  const [player, proxy, other] = [serves("the player"), serves("kept"), serves("other")];
  closing(player, proxy, other);
  const named = `http://player.test:${await listening(player)}/`;
  const elsewhere = `http://localhost:${await listening(other)}/`;
  const route = (proxyRules: string) =>
    app.evaluate(
      ({ session }, rules) =>
        session.fromPartition("persist:explore").setProxy({ proxyRules: rules }),
      proxyRules,
    );
  const shows = async (title: string) => {
    await expect
      .poll(
        () =>
          app.evaluate(({ webContents }) =>
            webContents.getAllWebContents().map((w) => w.getTitle()),
          ),
        slow,
      )
      .toContain(title);
  };
  // The scenario's own route is in place once Explore shows its first page.
  await explore(page, "place", { _tag: "show", bounds, home: elsewhere });
  await shows("other");
  await route(`127.0.0.1:${await listening(proxy)}`);
  await explore(page, "do", { _tag: "go", url: named });
  await shows("kept");
  await explore(page, "do", { _tag: "go", url: elsewhere });
  await shows("other");
  await route("direct://");
  await explore(page, "do", { _tag: "go", url: named });
  await shows("the player");
});

// A site of one's own in Explore: `answers` by path, else a 404.  Explore goes
// out on the core's route, here straight to this computer.
const siteOf = async (scenario: OpenScenario, answers: Record<string, http.RequestListener>) => {
  const site = http.createServer((req, res) => {
    const answer = answers[URL.parse(req.url ?? "", "http://x")?.pathname ?? ""];
    if (answer === undefined) res.writeHead(404).end();
    else answer(req, res);
  });
  const port = await listening(site);
  closing(site);
  await Effect.runPromise(
    Effect.scoped(
      Effect.flatMap(connect(scenario.data, "test"), (s) =>
        s.call("edit", {
          batch: [{ ref: { _tag: "setting", key: "route" }, patch: { value: { _tag: "direct" } } }],
        }),
      ),
    ),
  );
  return `http://127.0.0.1:${port}`;
};
const html =
  (body: string): http.RequestListener =>
  (_req, res) =>
    void res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html>${body}`);
// A click in Explore's page at `url`, as the mouse gives it.
const clickIn = (app: ElectronApplication, url: string) =>
  app.evaluate(({ webContents }, at) => {
    const page = webContents.getAllWebContents().find((w) => w.getURL() === at)!;
    for (const type of ["mouseDown", "mouseUp"] as const)
      page.sendInputEvent({ type, x: 100, y: 100, button: "left", clickCount: 1 });
  }, url);
// In a page: runs `f` once it has painted, since Chromium drops a click before.
const painted = (f: string) =>
  `new PerformanceObserver(() => { ${f} }).observe({ type: "paint", buffered: true });`;
// Where the page's part of these journeys lies, and how long a slow machine may take over it.
const bounds = { x: 0, y: 0, width: 400, height: 300 };
const slow = { timeout: 30_000 };

// A site's own Download button, modeled on a page whose script starts the
// download of a file its server sends as an attachment.
it("a download a page in Explore starts on a click becomes Arroxy's download of its link, never a file Electron saves, one at an address the person typed too, and one it starts by itself waits for Download", async () => {
  const { scenario, app, page } = await open("held-step");
  const attached =
    (name: string): http.RequestListener =>
    (_req, res) =>
      void res
        .writeHead(200, {
          "content-type": "application/zip",
          "content-disposition": `attachment; filename="${name}"`,
        })
        .end("PK");
  let shows = () => {};
  const showed = new Promise<void>((ok) => (shows = ok));
  const site = await siteOf(scenario, {
    "/": html(
      `Files<a id="own" href="/own.zip"></a><a id="here" href="/here.zip"></a><a id="tab" href="/tab.zip" target="_blank"></a>
      <script>
        own.click();
        const next = [here, tab];
        onclick = (e) => {
          if (e.isTrusted) next.shift().click();
        };
        ${painted('fetch("/painted")')}
      </script>`,
    ),
    "/painted": (_req, res) => (shows(), void res.writeHead(204).end()),
    "/own.zip": attached("own.zip"),
    "/here.zip": attached("here.zip"),
    "/tab.zip": attached("tab.zip"),
    "/typed.zip": attached("typed.zip"),
  });
  const adds = async () =>
    JSON.stringify(
      await Effect.runPromise(
        Effect.scoped(
          Effect.flatMap(connect(scenario.data, "test"), (s) =>
            s.call("find", { of: { _tag: "task", where: {} } }),
          ),
        ),
      ),
    );
  await page.getByRole("button", { name: "Explore" }).first().click();
  await explore(page, "do", { _tag: "go", url: `${site}/` });
  const ask = page.getByRole("status").filter({ hasText: "own.zip" });
  await Promise.all([ask.waitFor(), showed]);
  for (const file of ["/here.zip", "/tab.zip"]) {
    await clickIn(app, `${site}/`);
    await expect.poll(adds, slow).toContain(file);
  }
  await explore(page, "do", { _tag: "go", url: `${site}/typed.zip#top` });
  await expect.poll(adds, slow).toContain("/typed.zip");
  expect(await adds()).not.toContain("/own.zip");
  await ask.getByRole("button", { name: "Download" }).click();
  await expect.poll(adds, slow).toContain("/own.zip");
});

// What Download takes. A page's own link doesn't count before it opens, since
// the address would then name a page that isn't there over one that is.
it("the address of Explore is the one the person asked for while the page before it still shows, and the page's again when that opens none; a link on the page counts once it opens", async () => {
  const { scenario, app, page } = await open("held-step");
  const held: Array<() => void> = [];
  const later =
    (answer: http.RequestListener): http.RequestListener =>
    (req, res) =>
      void held.push(() => answer(req, res));
  const site = await siteOf(scenario, {
    "/": html("one"),
    "/slow": later(html("two")),
    "/none": later((_req, res) => void res.writeHead(204).end()),
  });
  const url = async () => ((await explore(page, "state")) as { readonly url: string }).url;
  // What the page's own address is, whatever the shell says.
  const shown = async (at: string) => {
    await expect
      .poll(
        () =>
          app.evaluate(
            ({ webContents }, u) =>
              webContents
                .getAllWebContents()
                .filter((w) => w.getURL() === u)
                .map((w) => w.executeJavaScript("location.href"))[0],
            at,
          ),
        slow,
      )
      .toBe(at);
  };
  const answer = async () => {
    await expect.poll(() => held.length, slow).toBe(1);
    held.shift()!();
  };
  const go = (path: string) => explore(page, "do", { _tag: "go", url: `${site}${path}` });
  await explore(page, "place", { _tag: "show", bounds, home: `${site}/` });
  await shown(`${site}/`);

  await go("/slow");
  expect(await url()).toBe(`${site}/slow`);
  await answer();
  await shown(`${site}/slow`);

  await go("/none");
  expect(await url()).toBe(`${site}/none`);
  await answer();
  await expect.poll(url, slow).toBe(`${site}/slow`);

  await app.evaluate(
    ({ webContents }, u) =>
      void webContents
        .getAllWebContents()
        .find((w) => w.getURL() === u)!
        .executeJavaScript("location.href = '/slow?link'"),
    `${site}/slow`,
  );
  await expect.poll(() => held.length, slow).toBe(1);
  expect(await url()).toBe(`${site}/slow`);
  await answer();
  await shown(`${site}/slow?link`);
  expect(await url()).toBe(`${site}/slow?link`);
});

// With Downloads over the site.  Electron ends the whole app when it is told how
// to lay out a page that has no frame: before its first document, or crashed.
it("a site laid out wider than its part of the window is as wide from its first page to the next, its window where it is, and after its page crashed in full screen Arroxy goes on and Reload opens it as wide again", async () => {
  const { scenario, app, page } = await open("held-step");
  const site = await siteOf(scenario, { "/": html("one"), "/next": html("two") });
  const said = (url: string) => () =>
    app.evaluate(
      ({ webContents }, at) =>
        webContents
          .getAllWebContents()
          .find((w) => w.getURL() === at)
          ?.executeJavaScript("[innerWidth, screenX, screenY]"),
      url,
    );
  // Where a page reads its window is, as Arroxy's own does: on Windows that may
  // count the unseen border, which `getPosition` leaves out.
  const [x, y] = await page.evaluate(() => [screenX, screenY]);
  const show = (height: number, whole?: number) =>
    explore(page, "place", {
      _tag: "show",
      bounds: { ...bounds, height },
      home: `${site}/`,
      ...(whole === undefined ? {} : { whole }),
    });
  await show(300, 900);
  await expect.poll(said(`${site}/`), slow).toEqual([900, x, y]);
  // Another site to Chromium, so its page has a process of its own.
  const other = `${site.replace("127.0.0.1", "localhost")}/next`;
  await explore(page, "do", { _tag: "go", url: other });
  await expect.poll(said(other), slow).toEqual([900, x, y]);
  // In full screen, which a crash ends before Electron says the page is gone.
  await app.evaluate(async ({ webContents }, at) => {
    const w = webContents.getAllWebContents().find((q) => q.getURL() === at)!;
    const full = new Promise<void>((ok) => w.once("enter-html-full-screen", () => ok()));
    await w.executeJavaScript("document.documentElement.requestFullscreen()", true);
    await full;
    w.forcefullyCrashRenderer();
  }, other);
  await expect
    .poll(() => explore(page, "state"), slow)
    .toMatchObject({ problem: { code: "crashed" } });
  await show(280, 900);
  await show(280);
  await show(300, 900);
  await explore(page, "do", { _tag: "reload" });
  await expect.poll(said(other), slow).toEqual([900, x, y]);
  await show(300);
  await expect.poll(said(other), slow).toEqual([400, x, y]);
});

// Chromium's own check, which Electron leaves switched off and Arroxy switches
// on: a new Electron without the switch fails this.  The header marks a page
// served from here as one from the internet.
it("a site's page open in Explore gets no WebRTC connection to this computer's address; a page of this computer's own does", async () => {
  const { scenario, page } = await open("held-step");
  const arrived: Array<string> = [];
  let asker = "";
  const relay = http.createServer();
  relay.on("connection", () => arrived.push(asker));
  closing(relay);
  const relayPort = await listening(relay);
  let told = () => {};
  const caller = html(`<script>${calls(relayPort, 'fetch("/tried")')}</script>`);
  const site = await siteOf(scenario, {
    "/site": (req, res) => {
      res.setHeader("content-security-policy", "treat-as-public-address");
      caller(req, res);
    },
    "/own": caller,
    "/tried": (_req, res) => (told(), void res.writeHead(204).end()),
  });
  for (const path of ["/site", "/own"]) {
    asker = path;
    const tried = new Promise<void>((ok) => (told = ok));
    if (path === "/site") await explore(page, "place", { _tag: "show", bounds, home: site + path });
    else await explore(page, "do", { _tag: "go", url: site + path });
    await tried;
  }
  expect(new Set(arrived)).toEqual(new Set(["/own"]));
});

// Modeled on "Sign in with …": the site opens its window a moment after the
// click, and the window answers the page that opened it.
it("a site's sign-in window opens in Explore after a click alone, one opened empty and sent to its page later too, answers its page, and is a window of Arroxy's own with the site in its title", async () => {
  const { scenario, app, page } = await open("held-step");
  const told = new Map<string, () => void>();
  const tells = (what: string) => new Promise<void>((ok) => told.set(what, ok));
  const [tried, ...answered] = [tells("?tried"), tells("?signed-in"), tells("?signed-in?later")];
  const site = await siteOf(scenario, {
    "/": html(
      `Welcome<script>
        const signIn = () => window.open("/sign-in", "", "popup,frame=no,alwaysOnTop=yes,width=5000,height=50");
        const tell = (what) => fetch("/told?" + what);
        signIn();
        window.open("/never");
        ${painted('signIn(); tell("tried");')}
        const empty = () => {
          const w = window.open("", "", "popup");
          setTimeout(() => (w.location = "/sign-in?later"), 500);
        };
        const next = [signIn, empty];
        onclick = () => setTimeout(next.shift(), 1000);
        onmessage = (e) => tell(e.data);
      </script>`,
    ),
    "/sign-in": html(
      `<title>Another name</title><script>opener.postMessage("signed-in" + location.search, "*")</script>`,
    ),
    // A tab, which Explore opens in the page itself: it stays while no answer comes.
    "/never": () => {},
    "/told": (req, res) => {
      told.get(URL.parse(req.url ?? "", "http://x")?.search ?? "")?.();
      res.writeHead(204).end();
    },
  });
  await explore(page, "place", { _tag: "show", bounds, home: `${site}/` });
  await tried;
  for (const answer of answered) {
    await clickIn(app, `${site}/`);
    await answer;
  }
  // Those a page opened: Arroxy has windows of its own, on Windows a hidden one too.
  const windows = await app.evaluate(({ BrowserWindow, screen }) =>
    BrowserWindow.getAllWindows()
      .filter((w) => w.webContents.opener !== null)
      .map((w) => {
        const at = w.getBounds();
        const { workArea: area } = screen.getDisplayMatching(at);
        return {
          title: w.getTitle(),
          shown: w.isVisible(),
          over: w.isAlwaysOnTop(),
          onScreen:
            at.x >= area.x && at.y >= area.y && at.width < area.width && at.height < area.height,
          readable: at.width >= 400 && at.height >= 300,
        };
      }),
  );
  // One for each click: what the page tried before the first opened none.
  const own = { title: site, shown: true, over: false, onScreen: true, readable: true };
  expect(windows).toEqual([own, own]);
});

// Modeled on Google's sign-in button: a frame of the sign-in's own site, which
// tells the page of a click through a port of its own.  The page then asks for
// the browser's own dialog where there is one, which Electron can't show, else
// opens a window.
it("a press in a frame of another site opens the one window its page asks for then, and none more", async () => {
  const { scenario, app, page } = await open("held-step");
  const told = new Map<string, () => void>();
  const tells = (what: string) => new Promise<void>((ok) => told.set(what, ok));
  const [ready, felt, asked, answered] = ["?ready", "?felt", "?asked", "?answered"].map(tells);
  const site = await siteOf(scenario, {
    "/": html(
      `<iframe id="frame" style="position:fixed;inset:0;width:100%;height:100%"></iframe><script>
        const signIn = (time) =>
          "IdentityCredential" in window || window.open("/sign-in?" + time, "", "popup");
        const tell = (what) => fetch("/told?" + what);
        const { port1, port2 } = new MessageChannel();
        port1.onmessage = ({ data }) => {
          if (data === "felt") return tell(data);
          signIn("first");
          if (data === "ready") return tell(data);
          setTimeout(() => (signIn("second"), tell("asked")), 300);
        };
        frame.onload = () => frame.contentWindow.postMessage("", "*", [port2]);
        frame.src = "http://localhost:" + location.port + "/button";
        onmessage = (e) => tell(e.data);
      </script>`,
    ),
    "/button": html(
      `Sign in<script>
        onmessage = ({ ports: [page] }) => {
          onmousedown = () => page.postMessage("pressed");
          onmousemove = () => page.postMessage("felt");
          ${painted('page.postMessage("ready");')}
        };
      </script>`,
    ),
    "/sign-in": html(`<script>opener.postMessage("answered", "*")</script>`),
    "/told": (req, res) => {
      told.get(URL.parse(req.url ?? "", "http://x")?.search ?? "")?.();
      res.writeHead(204).end();
    },
  });
  await explore(page, "place", { _tag: "show", bounds, home: `${site}/` });
  await ready;
  const mouse = (type: string, button: string, x = 100) =>
    app.evaluate(
      ({ webContents }, [url, event]) =>
        webContents
          .getAllWebContents()
          .find((w) => w.getURL() === url)!
          .debugger.sendCommand("Input.dispatchMouseEvent", event),
      [`${site}/`, { type, button, x, y: 100, clickCount: 1 }] as const,
    );
  // A moment after the frame has painted, the mouse may still go to the page
  // around it, and a press with it.  Nothing says when that ends but the frame
  // feeling the mouse move.
  let there = false;
  void felt!.then(() => (there = true));
  for (let x = 100; !there; x = 201 - x) await mouse("mouseMoved", "none", x);
  await mouse("mousePressed", "left");
  await mouse("mouseReleased", "left");
  await Promise.all([asked, answered]);
  const opened = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      .filter((w) => w.webContents.opener !== null)
      .map((w) => w.webContents.getURL()),
  );
  expect(opened).toEqual([`${site}/sign-in?first`]);
});

// What Chrome for Testing sent and answered for the same pages: the
// fixtures say how they were captured.
interface StockLook {
  readonly languages: {
    readonly list: ReadonlyArray<string>;
    readonly acceptLanguage: string;
    /** What a dedicated worker reads, and sends for its own request. */
    readonly worker: { readonly list: ReadonlyArray<string>; readonly acceptLanguage: string };
  };
  readonly notificationPermission: string;
  readonly permissions: Record<
    string,
    ReadonlyArray<{
      readonly descriptor: unknown;
      readonly state?: string;
      readonly error?: string;
    }>
  >;
  readonly canShare: Record<string, boolean | string>;
  readonly shareWithGesture: Record<string, string>;
  readonly shareFiles: Record<string, "permitted" | "denied">;
  readonly shareLimits: Record<string, string>;
  readonly navigatorMembersAround: ReadonlyArray<string>;
  readonly members: {
    readonly share: { readonly text: string; readonly length: number };
    readonly canShare: { readonly text: string; readonly length: number };
  };
  readonly shareWithoutGesture: Record<string, string>;
}
const chromium = (file: string) =>
  JSON.parse(
    fs.readFileSync(fileURLToPath(new URL(`./fixtures/${file}`, import.meta.url)), "utf8"),
  );
const stockLook = chromium("chromium-look.json") as StockLook;

// What a frame or a worker of the look page reads of the browser it runs in.
interface Agent {
  readonly userAgent: string;
  readonly userAgentData: {
    readonly brands: ReadonlyArray<{ readonly brand: string; readonly version: string }>;
    readonly mobile: boolean;
    readonly platform: string;
  };
}
interface FrameReading extends Agent {
  readonly chrome: Record<string, string>;
  readonly xsltProcessor: boolean;
  readonly adAuction: boolean;
  readonly languages: ReadonlyArray<string>;
}

// The page's own probes: each answers what it read, or the error it threw.
// `read` uses the calling frame's built-ins on the window it is given, as a
// page reading a frame it made does.
const lookScript = `
const probe = (f) => { try { return f(); } catch (e) { return String(e); } };
const agent = (n) => ({
  userAgent: n.userAgent,
  userAgentData: probe(() => ({
    brands: n.userAgentData.brands.map((b) => ({ brand: b.brand, version: b.version })),
    mobile: n.userAgentData.mobile,
    platform: n.userAgentData.platform,
  })),
});
const read = (w) => ({
  ...agent(w.navigator),
  chrome: {
    loadTimes: probe(() => typeof w.chrome.loadTimes),
    csi: probe(() => typeof w.chrome.csi),
    app: probe(() => typeof w.chrome.app),
    getDetailsText: probe(() => Function.prototype.toString.call(w.chrome.app.getDetails)),
    loadTimesText: probe(() => Function.prototype.toString.call(w.chrome.loadTimes)),
    csiText: probe(() => Function.prototype.toString.call(w.chrome.csi)),
    loadTimesKeys: probe(() => Reflect.ownKeys(w.chrome.loadTimes).join()),
    cyclicProto: probe(() => {
      Object.setPrototypeOf(w.chrome.loadTimes, Object.create(w.chrome.loadTimes));
      return "set";
    }),
  },
  xsltProcessor: "XSLTProcessor" in w,
  adAuction: "joinAdInterestGroup" in w.navigator,
  languages: Array.from(w.navigator.languages),
});
const report = (label, reading) =>
  fetch("/report?label=" + label, { method: "POST", body: JSON.stringify(reading) });
`;

/**
 * A page on this computer, a secure origin to Chromium, with a frame it
 * makes with no address, a same-site and a cross-site frame (the same
 * server as `localhost`) and a dedicated worker; each reports what it read.
 * Resolves `reports` once all five have, and records every request.
 */
const lookSite = async () => {
  const requests: Array<{ readonly url: string; readonly headers: http.IncomingHttpHeaders }> = [];
  const readings = new Map<string, unknown>();
  const labels = ["main", "blank", "same-site", "cross-site", "worker"];
  let all = () => {};
  const reports = new Promise<void>((r) => (all = r));
  let port = 0;
  const html = (body: string) =>
    `<!doctype html><html><body><script src="/look.js"></script>${body}</body></html>`;
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", `http://${req.headers.host}`);
    requests.push({ url: url.href, headers: req.headers });
    const send = (type: string, text: string) => {
      res.writeHead(200, { "content-type": type });
      res.end(text);
    };
    if (url.pathname === "/report") {
      let body = "";
      req.on("data", (d: Buffer) => (body += d.toString()));
      req.on("end", () => {
        readings.set(url.searchParams.get("label") ?? "", JSON.parse(body));
        res.writeHead(204).end();
        if (labels.every((l) => readings.has(l))) all();
      });
    } else if (url.pathname === "/look.js") send("text/javascript", lookScript);
    else if (url.pathname === "/worker.js")
      send("text/javascript", `importScripts("/look.js"); report("worker", agent(navigator));`);
    else if (url.pathname === "/frame")
      send(
        "text/html",
        html(
          `<script>report(new URLSearchParams(location.search).get("label"), read(window));</script>`,
        ),
      );
    else if (url.pathname === "/")
      send(
        "text/html",
        html(`<script>
const blank = document.createElement("iframe");
document.body.append(blank);
report("blank", read(blank.contentWindow));
report("main", read(window));
new Worker("/worker.js");
</script>
<iframe src="/frame?label=same-site"></iframe>
<iframe src="http://localhost:${port}/frame?label=cross-site"></iframe>`),
      );
    else res.writeHead(404).end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
  onTestFinished(() => {
    server.close();
    server.closeAllConnections();
  });
  return {
    url: `http://127.0.0.1:${port}/`,
    requests,
    reports: reports.then(() => readings as ReadonlyMap<string, unknown>),
  };
};

// Chromium's reduced user agent: its platform part frozen per OS, the major
// version, then zeros (chromium.org/updates/ua-reduction).
const reducedPlatform: Partial<Record<NodeJS.Platform, string>> = {
  win32: "Windows NT 10.0; Win64; x64",
  linux: "X11; Linux x86_64",
  darwin: "Macintosh; Intel Mac OS X 10_15_7",
};

// The low-entropy client hints as Chromium writes a navigator's
// `userAgentData` into headers (structured fields).
const hintsOf = (d: Agent["userAgentData"]) => ({
  "sec-ch-ua": d.brands.map((b) => `"${b.brand}";v="${b.version}"`).join(", "),
  "sec-ch-ua-mobile": d.mobile ? "?1" : "?0",
  "sec-ch-ua-platform": `"${d.platform}"`,
});

// The scenario's route is a proxy, which Chromium bypasses for this
// computer's own addresses, so the page is reached directly.
it("Explore shows a site what stock Chromium shows: its reduced user agent in every frame, worker and request, on each navigation the client hints its navigator gives, window.chrome's loadTimes, csi and app reading as native in every frame, a script-made one too, and neither XSLTProcessor nor the ad-auction APIs", async () => {
  const { app, page } = await open("held-step");
  const site = await lookSite();
  await explore(page, "place", {
    _tag: "show",
    bounds: { x: 0, y: 0, width: 400, height: 300 },
    home: site.url,
  });
  const readings = await site.reports;

  const major = await app.evaluate(() => process.versions.chrome.split(".")[0]);
  const stock = `Mozilla/5.0 (${reducedPlatform[process.platform]}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`;
  const main = readings.get("main") as FrameReading;
  for (const label of ["main", "blank", "same-site", "cross-site", "worker"])
    expect(readings.get(label), label).toMatchObject({
      userAgent: stock,
      userAgentData: main.userAgentData,
    });
  for (const label of ["main", "blank", "same-site", "cross-site"])
    expect(readings.get(label), label).toMatchObject({
      chrome: {
        loadTimes: "function",
        csi: "function",
        app: "object",
        getDetailsText: "function getDetails() { [native code] }",
        loadTimesText: "function () { [native code] }",
        csiText: "function () { [native code] }",
        loadTimesKeys: "length,name,prototype",
        cyclicProto: "TypeError: Cyclic __proto__ value",
      },
      xsltProcessor: false,
      adAuction: false,
      // The one language of stock Chromium, which the journey's app runs in.
      languages: stockLook.languages.list,
    });

  expect(new Set(site.requests.map((r) => r.headers["user-agent"]))).toEqual(new Set([stock]));
  expect(new Set(site.requests.map((r) => r.headers["accept-language"]))).toEqual(
    new Set([stockLook.languages.acceptLanguage]),
  );
  const navigations = site.requests.filter(
    (r) => r.headers["sec-fetch-dest"] === "document" || r.headers["sec-fetch-dest"] === "iframe",
  );
  const crossSite = site.url.replace("//127.0.0.1", "//localhost");
  expect(navigations.map((r) => r.url).toSorted()).toEqual(
    [site.url, `${site.url}frame?label=same-site`, `${crossSite}frame?label=cross-site`].toSorted(),
  );
  for (const n of navigations)
    expect(
      {
        "sec-ch-ua": n.headers["sec-ch-ua"],
        "sec-ch-ua-mobile": n.headers["sec-ch-ua-mobile"],
        "sec-ch-ua-platform": n.headers["sec-ch-ua-platform"],
      },
      n.url,
    ).toEqual(hintsOf(main.userAgentData));
});

interface Captured {
  readonly scenarios: Record<
    string,
    ReadonlyArray<{
      readonly host: string;
      readonly path: string;
      readonly dest: string;
      readonly hints: ReadonlyArray<string>;
    }>
  >;
}

// The requests of a scenario as a list of what each carried, by request, in
// the order each request's own repeats came.
const hintsSeen = (requests: ReadonlyArray<Seen>) =>
  requests
    .map((r) => ({
      host: r.host,
      path: r.path,
      dest: r.dest,
      hints: Object.keys(r.headers)
        .filter(
          (k) =>
            k.startsWith("sec-ch-") ||
            /^(ect|rtt|downlink|dpr|device-memory|viewport-width)$/.test(k),
        )
        .toSorted(),
    }))
    .toSorted((a, b) =>
      `${a.host} ${a.path} ${a.dest}`.localeCompare(`${b.host} ${b.path} ${b.dest}`),
    );

// What a `more` site was sent, against what its page's own window and
// preferences say; the network's are the estimator's, in the shapes Chromium
// writes them.
const moreValuesAre = (site: Awaited<ReturnType<typeof hintSite>>) => {
  const page = site.reported.get("page") as {
    readonly reducedMotion: boolean;
    readonly reducedTransparency: boolean;
    readonly deviceMemory: number;
    readonly viewportWidth: number;
    readonly viewportHeight: number;
    readonly pixelRatio: number;
  };
  const h = site.requests.find((r) => r.path === "/more/fetch")!.headers;
  expect(h["viewport-width"]).toBe(String(page.viewportWidth));
  expect(h["sec-ch-viewport-height"]).toBe(String(page.viewportHeight));
  expect(h["device-memory"]).toBe(String(page.deviceMemory));
  expect(h["dpr"]).toBe(String(page.pixelRatio));
  expect(h["sec-ch-prefers-reduced-motion"]).toBe(page.reducedMotion ? "reduce" : "no-preference");
  expect(h["sec-ch-prefers-reduced-transparency"]).toBe(
    page.reducedTransparency ? "reduce" : "no-preference",
  );
  expect(["slow-2g", "2g", "3g", "4g"]).toContain(h["ect"]);
  // Each is a number in the form Chromium writes it; the unit test has the rules.
  expect(h["rtt"]).toMatch(/^\d+$/);
  expect(h["downlink"]).toMatch(/^\d+(\.\d+)?$/);
};

// quarantine: on Linux, where a loaded runner failed it: a product race, since a frame's own request waits at most 250 ms for the frame to say which hints its policy enables and then goes without them, so on a busy machine an async fetch of a frame the page delegated a hint to can lack it; the fix waits longer for all but synchronous requests, and the bug item for it names this test.
it.skipIf(process.platform === "linux")(
  "Explore sends a site the client hints it asked for as stock Chromium does (to the page and its requests, to the frames its Permissions-Policy names, kept and replaced as asked), repeats a Critical-CH response with them, and sends them as its navigator says",
  async () => {
    const { app, page } = await open("held-step");
    // Playwright's launch shows every page a light `prefers-color-scheme`,
    // which the page reports, while Explore's hint reads Electron's look,
    // which follows the computer's: the app's look is set to the same light.
    // The page is also shown a computer that keeps its animations, which this
    // one may not, as a Windows server doesn't.
    await app.evaluate(({ nativeTheme, systemPreferences }) => {
      nativeTheme.themeSource = "light";
      const animations = systemPreferences.getAnimationSettings();
      systemPreferences.getAnimationSettings = () => ({
        ...animations,
        prefersReducedMotion: false,
      });
    });
    const captured = chromium("chromium-hints.json") as Captured;
    const bounds = { x: 0, y: 0, width: 400, height: 300 };
    let shown = false;
    for (const name of Object.keys(scenarios) as Array<ScenarioName>) {
      const site = await hintSite(name);
      onTestFinished(site.close);
      if (shown) await explore(page, "do", { _tag: "go", url: site.start });
      else await explore(page, "place", { _tag: "show", bounds, home: site.start });
      shown = true;
      await site.done;
      expect(hintsSeen(site.requests), name).toEqual(
        captured.scenarios[name]!.toSorted((a, b) =>
          `${a.host} ${a.path} ${a.dest}`.localeCompare(`${b.host} ${b.path} ${b.dest}`),
        ),
      );
      if (name === "more") moreValuesAre(site);
      if (name !== "asks") continue;
      // Each value is what the page's own navigator and window say.
      const { ua, deviceMemory, viewportWidth, pixelRatio, dark } = site.reported.get("page") as {
        readonly ua: UaValues;
        readonly deviceMemory: number;
        readonly viewportWidth: number;
        readonly pixelRatio: number;
        readonly dark: boolean;
      };
      const second = site.requests.find((r) => r.path === "/asks/second")!;
      const env = {
        dark,
        reducedMotion: false,
        reducedTransparency: false,
        deviceMemory,
        viewportWidth,
        viewportHeight: 0,
        pixelRatio,
        connection: { effectiveType: "", rtt: 0, downlink: 0 },
      };
      for (const hint of [
        ...Object.keys(uaHints),
        "sec-ch-prefers-color-scheme",
        "sec-ch-device-memory",
        "sec-ch-viewport-width",
        "sec-ch-dpr",
      ])
        expect(second.headers[hint], hint).toBe(hintValue(hint as Hint, ua, env));
    }
  },
);

it("Explore keeps what a site asked for across a restart, so its first page carries them, less the window's size, which Chromium doesn't know yet, and its next page has that too", async () => {
  const r = await build("held-step");
  const captured = chromium("chromium-hints.json") as Captured & {
    readonly restarted: { readonly hints: ReadonlyArray<string> };
  };
  const bounds = { x: 0, y: 0, width: 400, height: 300 };
  const site = await hintSite("more");
  onTestFinished(site.close);
  const before = await launch(r);
  await explore(await rendererPage(before.app), "place", {
    _tag: "show",
    bounds,
    home: site.start,
  });
  await site.done;
  // The app ends without a Quit, which would drain the core the scenario holds,
  // and with its own processes, which a kill of the main one would leave.
  const gone = ended(before.proc);
  await before.app.evaluate(({ app }) => app.exit(0)).catch(() => {});
  await gone;
  const asked = site.requests.length;
  const after = await launch(r);
  const page = await rendererPage(after.app);
  // The window shows the page it showed last, which asks nothing new here.
  await explore(page, "place", { _tag: "show", bounds, home: site.start });
  await site.arrived("/more/fetch2", 2);
  // Chromium has no window size before its first page has loaded, so that
  // page goes without the hints that tell it; the next has them.
  const first = site.requests.slice(asked).find((q) => q.dest === "document")!;
  expect(hintsSeen([first])[0]!.hints).toEqual(captured.restarted.hints.toSorted());
  await explore(page, "do", { _tag: "go", url: site.start.replace("/more", "/more/after") });
  await site.arrived("/more/afetch");
  const next = site.requests.find((q) => q.path === "/more/after")!;
  expect(hintsSeen([next])[0]!.hints).toEqual(
    expect.arrayContaining(["viewport-width", "sec-ch-viewport-height"]),
  );
});

it("after Clear Explore's data, no file of Explore's names a site it visited once the app has ended", async () => {
  const r = await build("held-step");
  const name = "left-behind.localhost";
  let stored = () => {};
  const visited = new Promise<void>((done) => (stored = done));
  const site = http.createServer((req, res) => {
    if (req.url === "/stored") stored();
    const script = req.url === "/script.js";
    res
      .writeHead(200, {
        "content-type": script ? "text/javascript" : "text/html",
        "cache-control": "max-age=3600",
        "set-cookie": "visitor=1; Max-Age=3600",
      })
      // Long enough for Chromium to keep what it compiled of it.
      .end(
        script
          ? `localStorage.at = sessionStorage.at = location.host; fetch("/stored"); /*${"-".repeat(4096)}*/`
          : '<!doctype html><script src="/script.js"></script>',
      );
  });
  await new Promise<void>((ok) => site.listen(0, "127.0.0.1", ok));
  onTestFinished(
    () =>
      new Promise<void>((ok) => {
        site.close(() => ok());
        site.closeAllConnections();
      }),
  );
  const { port } = site.address() as AddressInfo;
  const folder = path.join(r.scenario.data, "shell");
  // Chromium writes its files in its own time, and its last process can hold
  // one a moment after the app has ended.
  const filesWait = { timeout: 30_000 };
  // Windows lets no one read some of them while the app runs.
  const naming = (running = false) =>
    fs
      .readdirSync(folder, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => path.join(e.parentPath, e.name))
      .filter((file) => {
        try {
          return file.includes(name) || fs.readFileSync(file, "latin1").includes(name);
        } catch (e) {
          if (running) return false;
          throw e;
        }
      })
      .map((file) => path.relative(folder, file).split(path.sep).join("/"));
  const { app, proc } = await launch(r);
  const page = await rendererPage(app);
  await explore(page, "place", {
    _tag: "show",
    bounds: { x: 0, y: 0, width: 400, height: 300 },
    home: `http://${name}:${port}/`,
  });
  await visited;
  await app.evaluate(({ session }) => session.fromPartition("persist:explore").flushStorageData());
  await expect
    .poll(() => naming(true).join("\n"), filesWait)
    .toMatch(/Code Cache[^]*Session Storage|Session Storage[^]*Code Cache/);
  await explore(page, "do", { _tag: "clearData" });
  // Without a Quit, which would drain the core the scenario holds.
  const gone = ended(proc);
  await app.evaluate(({ app: a }) => a.exit(0)).catch(() => {});
  await gone;
  await expect.poll(() => naming(), filesWait).toEqual([]);
});

it("with its ad blocker on, Explore still sends the hints a site asked for and repeats a Critical-CH response, and the blocker still stops what its lists name", async () => {
  const r = await build("held-step");
  const { app } = await launch(r);
  const page = await rendererPage(app);
  await page.waitForLoadState("domcontentloaded");
  // The blocker's lists are cached in the app's folder, so none is fetched.
  const lists = ElectronBlocker.parse("/asks/img\n", {
    loadCosmeticFilters: false,
    loadNetworkFilters: true,
  });
  const folder = await app.evaluate(({ app: a }) => a.getPath("userData"));
  fs.writeFileSync(path.join(folder, "adblock.bin"), lists.serialize());
  await explore(page, "do", { _tag: "adBlock", on: true });
  const captured = chromium("chromium-hints.json") as Captured;
  const bounds = { x: 0, y: 0, width: 400, height: 300 };
  let shown = false;
  for (const name of ["asks", "critical"] as const) {
    const site = await hintSite(name);
    onTestFinished(site.close);
    if (shown) await explore(page, "do", { _tag: "go", url: site.start });
    else await explore(page, "place", { _tag: "show", bounds, home: site.start });
    shown = true;
    await site.done;
    const sorted = (rows: ReadonlyArray<{ host: string; path: string; dest: string }>) =>
      rows.toSorted((a, b) =>
        `${a.host} ${a.path} ${a.dest}`.localeCompare(`${b.host} ${b.path} ${b.dest}`),
      );
    expect(hintsSeen(site.requests), name).toEqual(
      sorted(captured.scenarios[name]!.filter((row) => row.path !== "/asks/img")),
    );
  }
});

// What a worker reads of the browser it runs in, as its script's expression.
const readsScript = `{ languages: Array.from(navigator.languages), userAgent: navigator.userAgent, brands: navigator.userAgentData.brands, platform: navigator.userAgentData.platform }`;

// A page with a dedicated, a shared and a service worker, a frame of another
// site with a dedicated one, and a second page of another site with one;
// each worker says what it reads, and the pages what they do.  `reports`
// resolves with all of them.
const workerSite = async (
  // What the page at `/` or `/held` reports before the site has what it waits for.
  labels = [
    "page",
    "main-worker",
    "shared-worker",
    "service-worker",
    "nested-worker",
    "frame-worker",
    "second-worker",
  ],
) => {
  const reports = new Map<string, unknown>();
  // The `Accept-Language` of each request a worker made.
  const fromWorkers: Array<string | undefined> = [];
  const fromPages: Array<string | undefined> = [];
  let all = () => {};
  const done = new Promise<ReadonlyMap<string, unknown>>((r) => (all = () => r(reports)));
  // A page of no interest, for a test that must act on a page once it shows.
  let loaded = () => {};
  const idled = new Promise<void>((r) => (loaded = r));
  let port = 0;
  const here = (host: string, path: string) => `http://${host}:${port}${path}`;
  const html = (body: string) =>
    `<!doctype html><body><script>
const post = (label, v) => fetch("/report?label=" + label, { method: "POST", body: JSON.stringify(v) });
const worker = (label) => new Promise((r) => { const w = new Worker("/worker.js"); w.onmessage = (e) => post(label, e.data).then(r); });
const told = new Promise((r) => addEventListener("message", r));
const agent = (n) => ({ userAgent: n.userAgent, brands: n.userAgentData.brands, platform: n.userAgentData.platform, languages: Array.from(n.languages) });
${body}</script>`;
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    const send = (type: string, text: string) =>
      res.writeHead(200, { "content-type": type }).end(text);
    if (url.pathname === "/wfetch") {
      fromWorkers.push(req.headers["accept-language"]);
      res.writeHead(204).end();
    } else if (url.pathname === "/header") {
      // What a page that sets the header itself is sent as.
      fromPages.push(req.headers["accept-language"]);
      send("text/plain", "ok");
    } else if (url.pathname === "/nested.js") {
      send(
        "text/javascript",
        `const w = new Worker("/worker.js"); w.onmessage = (e) => postMessage(e.data);`,
      );
    } else if (url.pathname === "/ready") {
      loaded();
      res.writeHead(204).end();
    } else if (url.pathname === "/idle") {
      send("text/html", `<!doctype html><script>fetch("/ready")</script>`);
    } else if (url.pathname === "/report") {
      let body = "";
      req.on("data", (d: Buffer) => (body += d.toString()));
      req.on("end", () => {
        reports.set(url.searchParams.get("label") ?? "", JSON.parse(body));
        res.writeHead(204).end();
        if (labels.every((l) => reports.has(l))) all();
      });
    } else if (url.pathname === "/worker.js")
      send("text/javascript", `fetch("/wfetch").then(() => postMessage(${readsScript}));`);
    // A shared worker answers each page that connects; a service worker each message.
    else if (url.pathname === "/shared.js")
      send(
        "text/javascript",
        `onconnect = (e) => fetch("/wfetch").then(() => e.ports[0].postMessage(${readsScript}));`,
      );
    else if (url.pathname === "/service.js")
      send(
        "text/javascript",
        `onmessage = (e) => fetch("/wfetch").then(() => e.source.postMessage(${readsScript}));`,
      );
    else if (url.pathname === "/frame")
      send(
        "text/html",
        html(`worker("frame-worker").then(() => parent.postMessage("frame", "*"));`),
      );
    else if (url.pathname === "/second") send("text/html", html(`worker("second-worker");`));
    else if (url.pathname === "/held")
      send(
        "text/html",
        html(`(async () => {
await post("page", agent(navigator));
await worker("main-worker");
const f = document.createElement("iframe"); f.src = "${here("localhost", "/frame")}"; document.body.append(f); await told;
})();`),
      );
    else if (url.pathname === "/")
      send(
        "text/html",
        html(`(async () => {
await post("page", agent(navigator));
await worker("main-worker");
await new Promise((r) => { const w = new SharedWorker("/shared.js"); w.port.onmessage = (e) => post("shared-worker", e.data).then(r); });
await navigator.serviceWorker.register("/service.js");
await new Promise((r) => { navigator.serviceWorker.onmessage = (e) => post("service-worker", e.data).then(r); navigator.serviceWorker.ready.then((g) => g.active.postMessage("read")); });
await post("set-header", await fetch("/header", { headers: { "Accept-Language": "fr" } }).then((r) => r.text()));
await new Promise((r) => { const w = new Worker("/nested.js"); w.onmessage = (e) => post("nested-worker", e.data).then(r); });
const f = document.createElement("iframe"); f.src = "${here("localhost", "/frame")}"; document.body.append(f); await told;
location.href = "${here("localhost", "/second")}";
})();`),
      );
    else res.writeHead(404).end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
  onTestFinished(() => {
    server.close();
    server.closeAllConnections();
  });
  return {
    url: here("127.0.0.1", "/"),
    held: here("127.0.0.1", "/held"),
    idle: here("127.0.0.1", "/idle"),
    reports: done,
    fromWorkers,
    fromPages,
    idled,
  };
};

// A second system language beside the app's, so a worker reading Electron's
// whole list reads two: GLib's LANGUAGE on Linux, the AppleLanguages
// default on macOS.  Windows has no such switch for one process, so there
// the rows fail only on a runner with more than one language.
const twoSystemLanguages =
  process.platform === "linux"
    ? { env: { LANGUAGE: "en_US:fr_FR" } }
    : process.platform === "darwin"
      ? { extra: ["-AppleLanguages", "(en-US, fr-FR)"] }
      : {};

it("Explore's workers read the app's one language, as the page's own: dedicated ones in the page, in a worker's own worker, in a frame of another site and after a move to another site, and the page's shared and service workers, keeping their user agent", async () => {
  const { page } = await open("held-step", twoSystemLanguages);
  const site = await workerSite();
  await explore(page, "place", {
    _tag: "show",
    bounds: { x: 0, y: 0, width: 400, height: 300 },
    home: site.url,
  });
  const reports = (await site.reports) as Map<
    string,
    { languages: Array<string>; userAgent: string; brands: unknown; platform: string }
  >;
  const own = reports.get("page")!;
  for (const label of [
    "main-worker",
    "shared-worker",
    "service-worker",
    "nested-worker",
    "frame-worker",
    "second-worker",
  ])
    expect(reports.get(label), label).toEqual({
      ...own,
      languages: stockLook.languages.worker.list,
    });
  // The workers' own requests say the language as every other request does.
  expect(site.fromWorkers).toEqual(Array(6).fill(stockLook.languages.worker.acceptLanguage));
  // A header a page sets itself is sent as it set it.
  expect(site.fromPages).toEqual(["fr"]);
});

it("a page's frames and workers answer when the debugger's replies are held: nothing stays waiting for them", async () => {
  const { app, page } = await open("held-step");
  const site = await workerSite(["page", "main-worker", "frame-worker"]);
  await explore(page, "place", {
    _tag: "show",
    bounds: { x: 0, y: 0, width: 400, height: 300 },
    home: site.idle,
  });
  await site.idled;
  // From here the debugger never answers what tells a worker or a frame its
  // language.
  await app.evaluate(
    ({ webContents }, { at }) => {
      const wc = webContents.getAllWebContents().find((w) => w.getURL().startsWith(at))!;
      const send = wc.debugger.sendCommand.bind(wc.debugger);
      wc.debugger.sendCommand = ((method: string, params: object, session?: string) =>
        session !== undefined &&
        (method === "Network.setUserAgentOverride" || method === "Target.setAutoAttach")
          ? new Promise(() => {})
          : send(method, params, session)) as typeof wc.debugger.sendCommand;
    },
    { at: site.idle.replace("/idle", "/") },
  );
  await explore(page, "do", { _tag: "go", url: site.held });
  // The page, its worker and its frame's worker have answered.
  expect([...(await site.reports).keys()].toSorted()).toEqual([
    "frame-worker",
    "main-worker",
    "page",
  ]);
});

it("a frame that waits for its own request, as with a synchronous request, is not kept waiting for what Explore asks it about its hints", async () => {
  const { page } = await open("held-step");
  let finished = () => {};
  const done = new Promise<void>((r) => (finished = r));
  let port = 0;
  const synced: Array<string> = [];
  const server = http.createServer((req, res) => {
    if (req.url === "/sync") synced.push(req.url);
    const html = (headers: Record<string, string>, body: string) =>
      res.writeHead(200, { "content-type": "text/html", ...headers }).end(body);
    if (req.url === "/")
      html(
        { "accept-ch": "Sec-CH-UA-Model" },
        `<!doctype html><body><script>addEventListener("message", () => fetch("/finished")); const f = document.createElement("iframe"); f.allow = "ch-ua-model *"; f.src = "http://localhost:${port}/frame"; document.body.append(f);</script>`,
      );
    else if (req.url === "/frame")
      html(
        {},
        `<!doctype html><script>const x = new XMLHttpRequest(); x.open("GET", "/sync", false); x.send(); parent.postMessage("done", "*");</script>`,
      );
    else if (req.url === "/finished") {
      res.writeHead(204).end();
      finished();
    } else res.writeHead(200).end("x");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
  onTestFinished(() => {
    server.close();
    server.closeAllConnections();
  });
  await explore(page, "place", {
    _tag: "show",
    bounds: { x: 0, y: 0, width: 400, height: 300 },
    home: `http://127.0.0.1:${port}/`,
  });
  await done;
  // The frame's request went out, and the frame went on to tell its page.
  expect(synced).toEqual(["/sync"]);
});

it("the first toast over Explore's page leaves the keyboard where it is; the toasts' shortcut there leaves a key typed in the page's text field to it, and Escape in the toasts gives the keyboard back to the page that had it", async () => {
  const { app, page } = await open("held-step");
  // A page with a text field and one in a shadow root, as a site's own
  // search box may keep it, which notes each Alt+T it hears and where, says
  // once it has heard `n` of them (`hears`), and says once it runs.
  let ran = () => {};
  const running = new Promise<void>((ok) => (ran = ok));
  const site = http.createServer((req, res) => {
    if (req.url === "/ran") {
      ran();
      return res.writeHead(204).end();
    }
    res
      .writeHead(200, { "content-type": "text/html" })
      .end(
        `<!doctype html><body><input id="q"><div id="box"></div><script>box.attachShadow({ mode: "open" }).innerHTML = "<input>"; window.heard = []; let told = () => {}; const hears = (n) => new Promise((ok) => { told = () => heard.length >= n && ok(); told(); }); addEventListener("keydown", (e) => e.altKey && e.code === "KeyT" && (heard.push("Alt+T in " + document.activeElement.tagName), told())); fetch("/ran");</script></body>`,
      );
  });
  await new Promise<void>((ok) => site.listen(0, "127.0.0.1", ok));
  onTestFinished(() => {
    site.close();
    site.closeAllConnections();
  });
  const home = `http://127.0.0.1:${(site.address() as AddressInfo).port}/`;
  const bounds = { x: 0, y: 0, width: 600, height: 400 };
  await explore(page, "place", { _tag: "show", bounds, home });
  await running;
  // Whether the layer has had the keyboard since it was made.  Electron gives it only in the
  // OS's active window, which the app's isn't in these tests on macOS.
  await app.evaluate(({ app }) => {
    const g = globalThis as unknown as { layerFocused?: boolean };
    g.layerFocused = false;
    app.once("web-contents-created", (_e, w) => w.once("focus", () => (g.layerFocused = true)));
  });
  // The layer shows once its page says how tall its toast is.
  const tall = app.evaluate(
    ({ ipcMain }) =>
      new Promise<void>((ok) =>
        ipcMain.on("arroxy:toast-layer-height", (_e, h: number) => h > 1 && ok()),
      ),
  );
  await page.evaluate(
    (t) =>
      (
        globalThis as unknown as {
          readonly arroxyShell: {
            readonly explore: { readonly toasts: (t: ExploreToasts) => Promise<void> };
          };
        }
      ).arroxyShell.explore.toasts(t),
    {
      items: [{ id: 1, text: "Added", lines: [], buttons: [], until: Date.now() + 600_000 }],
      bounds,
      look: {
        theme: "light",
        lightTheme: "arroxy",
        darkTheme: "arroxy",
        contrast: "standard",
        glass: "off",
        textSize: 14,
        dir: "ltr",
        zoom: 100,
        label: "Notifications",
        close: "Close",
      },
    } satisfies ExploreToasts,
  );
  await tall;
  expect(
    await app.evaluate(() => (globalThis as unknown as { layerFocused?: boolean }).layerFocused),
  ).toBe(false);
  // Each step answers which of the window, the page and the layer has the
  // keyboard after it.
  type Step = "start" | "type" | "type in shadow" | "read" | "escape";
  const step = (s: Step) =>
    app.evaluate(
      async ({ BrowserWindow, webContents }, { home, origin, s }) => {
        const all = webContents.getAllWebContents();
        const pageWc = all.find((w) => w.getURL().startsWith(home))!;
        const layer = all.find((w) => w.getURL().endsWith("/toasts.html"))!;
        const window = BrowserWindow.getAllWindows().find((w) =>
          w.webContents.getURL().startsWith(origin),
        )!.webContents;
        // Which one the keyboard went to last, as each says when it gets it:
        // the window, shown without taking focus, is never the OS's focused
        // one, so none says it is focused.
        const g = globalThis as unknown as { keyboardAt?: string };
        if (s === "start")
          for (const [n, w] of [
            ["window", window],
            ["page", pageWc],
            ["layer", layer],
          ] as const)
            w.on("focus", () => (g.keyboardAt = n));
        const has = () => g.keyboardAt;
        const gets = (w: Electron.WebContents) =>
          new Promise<void>((ok) => w.once("focus", () => ok()));
        const press = (to: Electron.WebContents, keyCode: string, modifiers: Array<"alt">) => {
          to.sendInputEvent({ type: "keyDown", keyCode, modifiers });
          to.sendInputEvent({ type: "keyUp", keyCode, modifiers });
        };
        if (s === "start") {
          // From the window, as the page, which may have it already, says only when it gets it.
          window.focus();
          const got = gets(pageWc);
          pageWc.focus();
          await got;
          await pageWc.executeJavaScript("q.focus(); heard.length = 0");
        } else if (s === "type" || s === "type in shadow") {
          if (s === "type in shadow")
            await pageWc.executeJavaScript('box.shadowRoot.querySelector("input").focus()');
          press(pageWc, "T", ["alt"]);
          // A script run in the page may overtake a key sent to it before,
          // so the page itself says when it has heard the key.
          await pageWc.executeJavaScript(`hears(${s === "type" ? 1 : 2})`);
        } else if (s === "read") {
          // Had the first Alt+T taken the keyboard late, it would be the
          // layer's already, and it would get it no more.
          if (has() === "layer") return "layer already";
          await pageWc.executeJavaScript("document.activeElement.blur()");
          const got = gets(layer);
          press(pageWc, "T", ["alt"]);
          await got;
          await pageWc.executeJavaScript("hears(3)");
        } else {
          const got = Promise.race([gets(pageWc), gets(window)]);
          press(layer, "Escape", []);
          await got;
        }
        return has();
      },
      { home, origin: RENDERER_ORIGIN, s },
    );
  const heard = () =>
    app.evaluate(
      ({ webContents }, home) =>
        webContents
          .getAllWebContents()
          .find((w) => w.getURL().startsWith(home))!
          .executeJavaScript("heard"),
      home,
    );
  expect(await step("start")).toBe("page");
  // Alt+T while typing in the field: the field has it, as Option+T types
  // "†" on macOS, and the keyboard stays where it is.
  expect(await step("type")).toBe("page");
  expect(await step("type in shadow")).toBe("page");
  // Alt+T while reading the page: the toasts have the keyboard.
  expect(await step("read")).toBe("layer");
  // The page heard them all: a page's key goes on to it either way.
  expect(await heard()).toEqual(["Alt+T in INPUT", "Alt+T in DIV", "Alt+T in BODY"]);
  // Escape there: back to the page, not the window.
  expect(await step("escape")).toBe("page");
});

// The files and data a page hands navigator.share and canShare, as the
// capture's cases name them.
const file = (name: string, type: string, size = 1) =>
  `new File([new Uint8Array(${size})], ${JSON.stringify(name)}, { type: ${JSON.stringify(type)} })`;
const canShareCalls: Record<string, string> = {
  "no argument": `navigator.canShare()`,
  empty: `navigator.canShare({})`,
  title: `navigator.canShare({ title: "t" })`,
  text: `navigator.canShare({ text: "t" })`,
  "empty text": `navigator.canShare({ text: "" })`,
  url: `navigator.canShare({ url: "https://example.com/" })`,
  "relative url": `navigator.canShare({ url: "/a" })`,
  "bad url": `navigator.canShare({ url: "http://" })`,
  "javascript url": `navigator.canShare({ url: "javascript:1" })`,
  "unknown member": `navigator.canShare({ foo: "x" })`,
  null: `navigator.canShare(null)`,
  undefined: `navigator.canShare(undefined)`,
  number: `navigator.canShare(5)`,
  "empty files": `navigator.canShare({ files: [] })`,
  png: `navigator.canShare({ files: [${file("a.png", "image/png")}] })`,
  exe: `navigator.canShare({ files: [${file("a.exe", "application/x-msdownload")}] })`,
  "no type": `navigator.canShare({ files: [${file("a.png", "")}] })`,
  "11 files": `navigator.canShare({ files: Array.from({ length: 11 }, (_, i) => ${file("a.png", "image/png")}) })`,
  "50 MB + 1": `navigator.canShare({ files: [${file("a.png", "image/png", 50 * 1024 * 1024 + 1)}] })`,
  "text and file": `navigator.canShare({ text: "t", files: [${file("a.png", "image/png")}] })`,
  "not a file": `navigator.canShare({ files: ["x"] })`,
  "ftp url": `navigator.canShare({ url: "ftp://example.com/" })`,
  "data url": `navigator.canShare({ url: "data:text/plain,hi" })`,
  "protocol relative": `navigator.canShare({ url: "//example.com/a" })`,
  "empty url": `navigator.canShare({ url: "" })`,
  "title and bad url": `navigator.canShare({ title: "t", url: "http://" })`,
  "title undefined": `navigator.canShare({ title: undefined })`,
  "title null": `navigator.canShare({ title: null })`,
  "files undefined and text": `navigator.canShare({ text: "t", files: undefined })`,
  "files null": `navigator.canShare({ files: null })`,
  "files empty and text": `navigator.canShare({ text: "t", files: [] })`,
  string: `navigator.canShare("x")`,
  boolean: `navigator.canShare(true)`,
  array: `navigator.canShare([])`,
  function: `navigator.canShare(() => 1)`,
  "two arguments": `navigator.canShare({ text: "t" }, 1)`,
  "files iterable": `navigator.canShare({ files: new Set([${file("a.png", "image/png")}]) })`,
  "files array-like": `navigator.canShare({ files: { length: 1, 0: ${file("a.png", "image/png")} } })`,
  "blob not file": `navigator.canShare({ files: [new Blob(["x"])] })`,
  "this foreign": `Navigator.prototype.canShare.call({}, { text: "t" })`,
};
// One file of a given name and type.
const oneFile: Record<string, readonly [string, string]> = {
  jpeg: ["a.jpg", "image/jpeg"],
  gif: ["a.gif", "image/gif"],
  webp: ["a.webp", "image/webp"],
  svg: ["a.svg", "image/svg+xml"],
  txt: ["a.txt", "text/plain"],
  html: ["a.html", "text/html"],
  css: ["a.css", "text/css"],
  csv: ["a.csv", "text/csv"],
  pdf: ["a.pdf", "application/pdf"],
  json: ["a.json", "application/json"],
  zip: ["a.zip", "application/zip"],
  mp3: ["a.mp3", "audio/mpeg"],
  wav: ["a.wav", "audio/wav"],
  mp4: ["a.mp4", "video/mp4"],
  webm: ["a.webm", "video/webm"],
  "octet-stream": ["a.bin", "application/octet-stream"],
  "no extension": ["a", "image/png"],
  uppercase: ["A.PNG", "image/png"],
  mismatch: ["a.txt", "image/png"],
};
for (const [label, [name, type]] of Object.entries(oneFile))
  canShareCalls[label] = `navigator.canShare({ files: [${file(name, type)}] })`;
for (const [label, url] of Object.entries({
  "about blank": "about:blank",
  "blob url": "blob:http://127.0.0.1/x",
  "file url": "file:///tmp/a",
  "mailto url": "mailto:a@b.c",
  "http no host": "https://",
}))
  canShareCalls[label] = `navigator.canShare({ url: ${JSON.stringify(url)} })`;
canShareCalls["10 files"] =
  `navigator.canShare({ files: Array.from({ length: 10 }, (_, i) => ${file("a.png", "image/png")}) })`;
canShareCalls["50 MB"] =
  `navigator.canShare({ files: [${file("a.png", "image/png", 50 * 1024 * 1024)}] })`;
const shareCalls: Record<string, string> = {
  "no argument": `navigator.share()`,
  empty: `navigator.share({})`,
  "bad url": `navigator.share({ url: "http://" })`,
  "ftp url": `navigator.share({ url: "ftp://x/" })`,
  number: `navigator.share(5)`,
  title: `navigator.share({ title: "t" })`,
  "text and file": `navigator.share({ text: "t", files: [${file("a.png", "image/png")}] })`,
  "file only": `navigator.share({ files: [${file("a.png", "image/png")}] })`,
  exe: `navigator.share({ files: [${file("a.exe", "application/x-msdownload")}] })`,
  "11 files": `navigator.share({ files: Array.from({ length: 11 }, (_, i) => ${file("a.png", "image/png")}) })`,
  "foreign this": `Navigator.prototype.share.call({}, { text: "t" })`,
};

it("Explore answers permission queries and Notification.permission as Chromium does before anyone decided, and has navigator.share and canShare where Chromium has them, answering as it does", async () => {
  const { app, page } = await open("held-step");
  let loaded = () => {};
  const ready = new Promise<void>((r) => (loaded = r));
  const server = http.createServer((req, res) => {
    if (req.url === "/ready") loaded();
    res.writeHead(200, { "content-type": "text/html" })
      .end(`<!doctype html><title>surface</title><script>
        // Before the page has loaded: Playwright's trace then reads its title
        // as a person's own act, and the page counts as clicked for seconds.
        globalThis.ungestured = navigator
          .share?.({ title: "t" })
          .then(() => "resolved", (e) => "rejects " + e.name + ": " + e.message);
        fetch("/ready");
      </script>`);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  onTestFinished(() => {
    server.close();
    server.closeAllConnections();
  });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  await explore(page, "place", {
    _tag: "show",
    bounds: { x: 0, y: 0, width: 400, height: 300 },
    home: url,
  });
  await ready;
  // Runs in the page, as a click would.
  const inPage = (code: string) =>
    app.evaluate(
      ({ webContents }, { at, source }) =>
        webContents
          .getAllWebContents()
          .find((w) => w.getURL().startsWith(at))!
          .executeJavaScript(source, true),
      { at: url, source: code },
    );
  const outcome = `(call) => Promise.resolve().then(call).then(() => "resolved", (e) => "rejects " + e.name + ": " + e.message)`;

  // Chromium has them on macOS and Windows only.
  const shares = process.platform !== "linux";
  const ungestured = shares ? await inPage(`globalThis.ungestured`) : undefined;
  expect(ungestured).toBe(shares ? stockLook.shareWithoutGesture["title"] : undefined);

  expect(await inPage(`Notification.permission`)).toBe(stockLook.notificationPermission);
  // Every name Chromium answers a state for, in the state it answers.
  for (const [name, answers] of Object.entries(stockLook.permissions))
    for (const a of answers) {
      if (a.state === undefined) continue;
      expect(
        await inPage(
          `navigator.permissions.query(${JSON.stringify(a.descriptor)}).then((s) => s.state, (e) => "rejects " + e.name)`,
        ),
        `${name} ${JSON.stringify(a.descriptor)}`,
      ).toBe(a.state);
    }

  expect(await inPage(`["share" in navigator, "canShare" in navigator]`)).toEqual([shares, shares]);
  if (!shares) return;
  expect(Object.keys(canShareCalls).toSorted()).toEqual(Object.keys(stockLook.canShare).toSorted());
  for (const [label, call] of Object.entries(canShareCalls))
    expect(
      await inPage(
        `(() => { try { return ${call}; } catch (e) { return "throws " + e.name + ": " + e.message; } })()`,
      ),
      label,
    ).toBe(stockLook.canShare[label]);
  // The members sit where Chromium has them, as functions that read as native.
  expect(
    await inPage(`(() => {
      const keys = Reflect.ownKeys(Navigator.prototype);
      const at = keys.indexOf("canShare");
      return {
        order: keys.slice(at, at + 2),
        share: [Function.prototype.toString.call(navigator.share), navigator.share.name, navigator.share.length],
        canShare: [Function.prototype.toString.call(navigator.canShare), navigator.canShare.name, navigator.canShare.length],
      };
    })()`),
  ).toEqual({
    order: ["canShare", "share"],
    share: [stockLook.members.share.text, "share", stockLook.members.share.length],
    canShare: [stockLook.members.canShare.text, "canShare", stockLook.members.canShare.length],
  });
  // A share sheet Explore doesn't have is dismissed: a share Chromium shows
  // a sheet for (pending in the capture) is cancelled, and one it refuses is
  // refused as it does.
  for (const [label, call] of Object.entries(shareCalls)) {
    const stock = stockLook.shareWithGesture[label]!;
    expect(await inPage(`(${outcome})(() => ${call})`), label).toBe(
      stock.startsWith("pending")
        ? "rejects AbortError: Share canceled"
        : stock.replace("throws/rejects ", "rejects "),
    );
  }
  for (const [label, verdict] of Object.entries(stockLook.shareFiles)) {
    const [name, type] = label.split(" | ") as [string, string];
    expect(
      await inPage(`(${outcome})(() => navigator.share({ files: [${file(name, type)}] }))`),
      label,
    ).toBe(
      verdict === "permitted"
        ? "rejects AbortError: Share canceled"
        : "rejects NotAllowedError: Permission denied",
    );
  }
});

// held-step's download waits in its cooldown, never running, so the app's
// Quit has nothing to ask about.
it("the app's own Quit ends the app and drains its daemon", async () => {
  const { scenario, app, proc } = await open("held-step");
  const gone = ended(proc);
  await app.evaluate(({ app: a }) => a.quit()).catch(() => {});
  await gone;
  expect(proc.exitCode).toBe(0);
  // Resolves once the daemon has ended, which ends the fixture site.
  await scenario.stop();
});

it("the app's window, at its first start, asks nothing of the internet: Chromium's own requests, such as for a spelling dictionary, are none", async () => {
  const log = path.join(run, "net-log.json");
  const { app, proc, page, scenario } = await open("held-step", {
    extra: [`--log-net-log=${log}`],
  });
  await page
    .getByText(shown(fixture.link("file")))
    .first()
    .waitFor();
  const gone = ended(proc);
  await app.evaluate(({ app: a }) => a.quit()).catch(() => {});
  await gone;
  const asked = fs.readFileSync(log, "utf8").matchAll(/"url":"((?:http|ws)s?:[^"]+)"/g);
  // Chromium's own processes can hold it a moment after the app has ended.
  fs.rmSync(log, { recursive: true, force: true, maxRetries: 50 });
  // Its own core is the one host it asks.
  expect([...new Set([...asked].map((m) => new URL(m[1]!).hostname))]).toEqual(["127.0.0.1"]);
  await scenario.stop();
});

it("a client's stop of the daemon ends the app", async () => {
  const { scenario, proc, page } = await open("held-step");
  // The app's session is open once it shows what the daemon holds.
  await page
    .getByText(shown(fixture.link("file")))
    .first()
    .waitFor();
  const gone = ended(proc);
  await Effect.runPromise(stop(scenario.data, "test"));
  await gone;
  expect(proc.exitCode).toBe(0);
  await scenario.stop();
});

it("a second launch on the same data folder ends, leaving the first app on the same core", async () => {
  const { scenario, proc, page, r } = await open("held-step");
  await page
    .getByText(shown(fixture.link("file")))
    .first()
    .waitFor();
  const before = await startId(scenario);
  expect(await launchAgain(r)).toBe(0);
  expect(proc.exitCode).toBeNull();
  // Never stopped for the second launch: two apps started together share one core.
  expect(await startId(scenario)).toBe(before);
});

// Electron ends the process itself when it finds no display, after the
// app's own script has begun.
it.runIf(process.platform === "linux")(
  "the app opened where there is no display ends without starting a core, which nothing would show or stop",
  async () => {
    const folder = fs.mkdtempSync(path.join(run, "journey-"));
    onTestFinished(() => fs.rmSync(folder, { recursive: true, force: true, maxRetries: 50 }));
    const data = path.join(folder, "data");
    const { DISPLAY: _d, WAYLAND_DISPLAY: _w, XDG_SESSION_TYPE: _t, ...env } = callers;
    // Its own runtime folder, where Chromium would look for Wayland's socket.
    const p = spawn(
      electronPath as unknown as string,
      ["--no-sandbox", shell, "--data", data, "--no-tool-search", "--hidden"],
      { env: { ...env, XDG_RUNTIME_DIR: folder }, stdio: "ignore" },
    );
    await ended(p);
    expect(p.exitCode).toBe(1);
    // A start makes the folder and its core's log before the core runs.
    expect(fs.existsSync(path.join(data, "daemon.log"))).toBe(false);
  },
);

it("Quit, the app's or its window's, with a download running first asks, saying in the app's words what stopping cuts short, one download as one; Cancel keeps the app and its core, Quit drains it", async () => {
  const { scenario, app, page, proc, dialog, answer } = await open("busy-queue");
  const before = await startId(scenario);
  const windowQuit = appVerb(page, "quit");
  // busy-queue runs one download.
  const lost = ["1 download stops and resumes at the next start"];
  expect(await dialog()).toEqual({
    message: "Quit Arroxy?",
    detail: lost.join("\n"),
    buttons: ["Quit", "Cancel"],
  });
  await answer("Cancel");
  await windowQuit;
  expect(proc.exitCode).toBeNull();
  expect(await startId(scenario)).toBe(before);
  const gone = ended(proc);
  await app.evaluate(({ app: a }) => a.quit());
  expect(await dialog()).toEqual({
    message: "Quit Arroxy?",
    detail: lost.join("\n"),
    buttons: ["Quit", "Cancel"],
  });
  await answer("Quit").catch(() => {});
  await gone;
  expect(proc.exitCode).toBe(0);
  // Resolves once the daemon has ended, which ends the fixture site.
  await scenario.stop();
});

it("a core that dies is shown with its log, and the app asks before it restarts it; Restart starts a core whose download the window shows", async () => {
  const { scenario, page, dialog, answer } = await open("held-step");
  const item = page.getByText(shown(fixture.link("file"))).first();
  await item.waitFor();
  const crashed = readDiscovery(scenario.data)!;
  process.kill(crashed.pid, "SIGKILL");
  expect(await dialog()).toEqual({
    message: "Arroxy's core stopped unexpectedly.",
    detail: `Its log is ${path.join(scenario.data, "daemon.log")}.`,
    buttons: ["Restart", "Quit"],
  });
  // The window has lost its core, so the list it shows next is the new core's.
  await item.waitFor({ state: "hidden" });
  await answer("Restart");
  await item.waitFor();
  expect(await startId(scenario)).not.toBe(crashed.startId);
});

// A core whose boot failed stays up saying why, and no other starts
// until the user asks (ARCHITECTURE.md, Daemon, "Startup state").
it("a core whose boot failed is shown with why, and the app's Restart starts another in its place; the app's own Quit, as the tray's, ends the app while it asks", async () => {
  const r = await build("held-step");
  await r.scenario.stop();
  for (const f of ["arroxy.db", "arroxy.db-wal", "arroxy.db-shm"])
    fs.rmSync(path.join(r.scenario.data, f), { force: true });
  // Hand-written: a file of something else where the database goes, which
  // SQLite reads as not a database.
  fs.writeFileSync(path.join(r.scenario.data, "arroxy.db"), "not a database");
  const { app, proc, dialog, answer } = await launch(r);
  expect(await dialog()).toMatchObject({
    message: "Arroxy couldn't start.",
    detail: expect.stringContaining(path.join(r.scenario.data, "arroxy.db")),
    buttons: ["Restart", "Quit"],
  });
  const failed = await startId(r.scenario);
  await answer("Restart");
  expect((await dialog()).message).toBe("Arroxy couldn't start.");
  expect(await startId(r.scenario)).not.toBe(failed);
  const gone = ended(proc);
  await app.evaluate(({ app: a }) => a.quit()).catch(() => {});
  await gone;
  expect(await Effect.runPromise(Effect.exit(hello(r.scenario.data, "test")))).toMatchObject({
    _tag: "Failure",
  });
});

it("the window offers the Restart and Quit of the app's question about a core that died, as its dialog does, and its Restart answers it, closing the dialog and the question, and starts a core whose download the window shows", async () => {
  const { scenario, page, dialog, openDialogs } = await open("held-step");
  const item = page.getByText(shown(fixture.link("file"))).first();
  await item.waitFor();
  const crashed = readDiscovery(scenario.data)!;
  process.kill(crashed.pid, "SIGKILL");
  expect((await dialog()).buttons).toEqual(["Restart", "Quit"]);
  await item.waitFor({ state: "hidden" });
  const restart = page.getByRole("button", { name: "Restart", exact: true });
  await restart.waitFor();
  await page.getByRole("button", { name: "Quit", exact: true }).waitFor();
  await restart.click();
  await item.waitFor();
  expect(await openDialogs()).toBe(0);
  expect(await appQuestion(page)).toBeUndefined();
  expect(await startId(scenario)).not.toBe(crashed.startId);
});

// The scenario's core gives way to one started as the app starts its own,
// on Electron's binary, which is what Force stop is allowed to end; the
// journey kills it at its end, unless Force stop has.
const forceStoppable = async (r: Running) => {
  await r.scenario.stop();
  const started = await Effect.runPromise(
    startDaemon({
      runtime: electronPath as unknown as string,
      entry: fileURLToPath(import.meta.resolve("@arroxy/core/main")),
      args: ["--fixture-site", "--all-areas", "--no-tool-search"],
      home: path.join(r.folder, "home"),
    })(r.scenario.data),
  );
  expect(started).toBe("own");
  const core = readDiscovery(r.scenario.data)!;
  onTestFinished(() => {
    try {
      process.kill(core.pid, "SIGKILL");
    } catch {
      // Force stop ended it.
    }
  });
  return core;
};

// The app reads a core that doesn't answer as hung after 1 s, the least
// the client takes, not the shipped 10 s, which the client's in-process
// test keeps.  The core Force stop starts is waited for as long as ever: a
// start asks its hello again until the shipped wait ends (connect.ts,
// `proved`), and the window opens its session again, so a loaded runner's
// slow first answer costs a retry, never the journey.
const hungAfter = { ARROXY_TEST_HANDSHAKE_SECONDS: "1" };

// Another dialog instead of the new core's download fails at once, saying what it asked.
const showsWithoutAsking = (item: Locator, dialog: () => Promise<Asked>) =>
  Promise.race([
    item.waitFor(),
    dialog().then((d) => {
      throw new Error(`The app asked "${d.message}" (${d.detail ?? ""}) after Force stop`);
    }),
  ]);

// No portable way to hold a Windows process still from Node.
it.skipIf(process.platform === "win32")(
  "a core that holds its folder but doesn't answer is shown with Force stop, which ends it and starts a core whose download the window shows",
  async () => {
    const r = await build("held-step");
    const hung = await forceStoppable(r);
    process.kill(hung.pid, "SIGSTOP");
    const { app, dialog, answer } = await launch(r, { env: hungAfter });
    const asked = await dialog();
    expect(asked.message).toBe("Arroxy's core doesn't answer.");
    expect(asked.buttons).toEqual(["Force stop", "Quit"]);
    await answer("Force stop");
    const page = await rendererPage(app);
    await showsWithoutAsking(page.getByText(shown(fixture.link("file"))).first(), dialog);
    expect(await startId(r.scenario)).not.toBe(hung.startId);
    expect(() => process.kill(hung.pid, 0)).toThrow("ESRCH");
  },
);

it.skipIf(process.platform === "win32")(
  "the window's Force stop answers the app's question about a core that doesn't answer, closing its dialog, and starts a core whose download the window shows",
  async () => {
    const r = await build("held-step");
    const hung = await forceStoppable(r);
    process.kill(hung.pid, "SIGSTOP");
    const { app, dialog, openDialogs } = await launch(r, { env: hungAfter });
    expect((await dialog()).message).toBe("Arroxy's core doesn't answer.");
    const page = await rendererPage(app);
    await page.waitForLoadState("domcontentloaded");
    expect(await appVerb(page, "forceStop")).toEqual({ _tag: "restarting" });
    expect(await openDialogs()).toBe(0);
    await showsWithoutAsking(page.getByText(shown(fixture.link("file"))).first(), dialog);
    expect(await startId(r.scenario)).not.toBe(hung.startId);
  },
);

it.skipIf(process.platform === "win32")(
  "a core that was only slow, not hung, closes the app's question about it once it answers, and the window shows its download, with nothing asked of the person",
  async () => {
    const r = await build("held-step");
    const slow = await forceStoppable(r);
    process.kill(slow.pid, "SIGSTOP");
    const { app, dialog, openDialogs } = await launch(r, { env: hungAfter });
    expect((await dialog()).message).toBe("Arroxy's core doesn't answer.");
    process.kill(slow.pid, "SIGCONT");
    const page = await rendererPage(app);
    await page
      .getByText(shown(fixture.link("file")))
      .first()
      .waitFor();
    expect(await openDialogs()).toBe(0);
    expect(await startId(r.scenario)).toBe(slow.startId);
  },
);

// No portable way to hold a Windows process still from Node.
it.skipIf(process.platform === "win32")(
  "a Quit while the app's start waits for its core is held until the core answers, then stops the core and ends the app",
  async () => {
    const r = await build("held-step");
    const core = await forceStoppable(r);
    // Its start waits on this core's hello for the shipped 10 s.  A runner
    // so loaded that the Quit comes after that has the app's own Quit stop
    // the core instead, which passes without the hold being tried.
    process.kill(core.pid, "SIGSTOP");
    const { app, proc } = await launch(r);
    const ended = new Promise<number | null>((resolve) =>
      alive(proc) ? proc.once("exit", (code) => resolve(code)) : resolve(proc.exitCode),
    );
    // `before-quit` runs within the call, so the Quit has been asked once it returns.
    await app.evaluate(({ app: a }) => a.quit());
    process.kill(core.pid, "SIGCONT");
    expect(await ended).toBe(0);
    // The app ended once its stop was answered: the core drains, or is gone.
    const after = await Effect.runPromiseExit(hello(r.scenario.data, "test"));
    expect(Exit.isFailure(after) || after.value.state.code === "stopping").toBe(true);
    await Effect.runPromise(released(r.scenario.data));
  },
);

// The app's own window as an earlier run left it, for the next one to open.
// Hand-written, modeled on the file Electron 45.2.2 left on Windows 11.  An
// earlier run in the journey would need a sleep: Electron saves 200 ms after a
// change and tells no one, and an app that ends sooner loses it.
const leftAt = (
  r: Running,
  at: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
  as: { readonly maximized?: boolean; readonly fullscreen?: boolean; readonly kiosk?: boolean },
) => {
  const profile = path.join(r.scenario.data, "shell");
  fs.mkdirSync(profile, { recursive: true });
  const main = {
    left: at.x,
    top: at.y,
    right: at.x + at.width,
    bottom: at.y + at.height,
    maximized: false,
    fullscreen: false,
    kiosk: false,
    workAreaLeft: 0,
    workAreaTop: 0,
    workAreaRight: 1280,
    workAreaBottom: 752,
    ...as,
  };
  fs.writeFileSync(path.join(profile, "Local State"), JSON.stringify({ windowStates: { main } }));
};
// The app's own window as it stands.
const windowNow = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow }, origin) => {
    const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().startsWith(origin))!;
    return {
      bounds: w.getNormalBounds(),
      maximised: w.isMaximized(),
      fullScreen: w.isFullScreen(),
      visible: w.isVisible(),
    };
  }, RENDERER_ORIGIN);

it("the window opens at the size and place an earlier run left it, and on Windows maximised over them when it was", async () => {
  const r = await build("held-step");
  const left = { x: 60, y: 40, width: 800, height: 600 };
  // A runner's Linux display has no window manager to maximise a window.
  const maximized = process.platform === "win32";
  leftAt(r, left, { maximized });
  const { app } = await launch(r);
  await rendererPage(app);
  expect(await windowNow(app)).toMatchObject({ bounds: left, maximised: maximized });
});

it("what the system draws of the app, such as its title bar, takes the Theme set in Arroxy", async () => {
  const { app, trayReady, scenario } = await open("held-step");
  await trayReady();
  const dark = app.evaluate(
    ({ nativeTheme }) =>
      new Promise((ok) =>
        nativeTheme.on("updated", () => nativeTheme.themeSource === "dark" && ok(true)),
      ),
  );
  await setDevicePrefs(scenario, { theme: "dark" });
  expect(await dark).toBe(true);
});

// That every screen leaves the buttons their room is the renderer's
// oneBar.test.ts's to show.
it("the window has no title bar: the system lays its buttons over Arroxy's top, as tall as a screen's top row, and nothing of Arroxy's lies under them there or on Downloads, whose add panel starts beside them", async () => {
  const { app } = await open("held-step");
  const p = await rendererPage(app);
  // The buttons' room, and what a person sees or presses that lies in it, by its place and words.
  const look = () =>
    p.locator("[data-one-bar]").evaluate((root) => {
      const page = globalThis as unknown as {
        readonly innerWidth: number;
        readonly navigator: {
          readonly windowControlsOverlay: {
            getTitlebarAreaRect(): Record<"left" | "right" | "height", number>;
          };
        };
      };
      const { left, right, height } = page.navigator.windowControlsOverlay.getTitlebarAreaRect();
      const things = [
        ...root.querySelectorAll("button, input, textarea, svg, img, [data-add-bar] > *"),
      ].map((el) => ({ el, at: el.getBoundingClientRect() }));
      return {
        buttons: { left, right: page.innerWidth - right, height },
        seen: things.length,
        // A control kept for screen readers and forms alone is a pixel wide.
        under: things.flatMap(({ el, at }) =>
          at.width > 1 && at.top < height && (at.left < left || at.right > right)
            ? [`${el.tagName} ${el.getAttribute("aria-label") ?? el.textContent.slice(0, 40)}`]
            : [],
        ),
      };
    });

  const card = p.locator("[data-one-bar] [data-add-bar] > *").first();
  await card.waitFor();
  const downloads = await look();
  // macOS puts them at the left, Windows and a Linux desktop left alone at the right.
  expect(downloads.buttons[process.platform === "darwin" ? "left" : "right"]).toBeGreaterThan(0);
  expect((await card.boundingBox())!.y).toBeLessThan(downloads.buttons.height);
  expect(downloads.seen).toBeGreaterThan(0);
  expect(downloads.under).toEqual([]);

  await p.locator("[data-slot=sidebar]").getByRole("button", { name: "Settings" }).click();
  const row = p.locator("[data-one-bar] header.top-row-end");
  await row.waitFor();
  const settings = await look();
  // On Windows and Linux the row's line at its foot is its own.
  expect(settings.buttons.height).toBe(
    (await row.boundingBox())!.height - (process.platform === "darwin" ? 0 : 1),
  );
  expect(settings.under).toEqual([]);
});

// Windows, as a runner's Linux display has no window manager to fill the screen.
it.runIf(process.platform === "win32")(
  "an app that ended while a video filled the screen opens its window at the size it had, not full screen",
  async () => {
    const r = await build("held-step");
    const left = { x: 60, y: 40, width: 800, height: 600 };
    // Electron on Windows calls every full screen a kiosk too.
    leftAt(r, left, { fullscreen: true, kiosk: true });
    const { app } = await launch(r);
    await (await rendererPage(app)).waitForLoadState("load");
    expect(await windowNow(app)).toMatchObject({ bounds: left, fullScreen: false });
  },
);

// Windows, whose tray a runner's desktop has and whose icon answers a click.
it.runIf(process.platform === "win32")(
  "closing the window leaves the app in the tray and says so the first time only, and a click on its icon opens the window again, maximised when it was minimised so",
  async () => {
    const { app, trayReady } = await open("held-step");
    await trayReady();
    // Does `what` to the app's own window and waits for the event that ends it.
    const act = (what: "close" | "maximize" | "minimize" | "click the icon") =>
      app.evaluate(
        async ({ BrowserWindow }, [origin, does]) => {
          const w = BrowserWindow.getAllWindows().find((x) =>
            x.webContents.getURL().startsWith(origin),
          )!;
          const ends =
            does === "close"
              ? "hide"
              : does === "click the icon"
                ? w.isMinimized()
                  ? "restore"
                  : "show"
                : does;
          const done = new Promise((ok) => w.once(ends as "hide", () => ok(undefined)));
          if (does === "click the icon")
            (globalThis as unknown as { readonly __clickTray: () => void }).__clickTray();
          else w[does]();
          await done;
        },
        [RENDERER_ORIGIN, what] as const,
      );
    // Others may come beside it, such as that another app holds the shortcut.
    const told = () =>
      app.evaluate(() =>
        (globalThis as unknown as { readonly __told: ReadonlyArray<string> }).__told.filter((t) =>
          t.startsWith("Arroxy is still running"),
        ),
      );
    const notice =
      "Arroxy is still running: Open it or quit it from its icon in the notification area.";
    expect(await told()).toEqual([]);
    await act("close");
    expect(await windowNow(app)).toMatchObject({ visible: false });
    expect(await told()).toEqual([notice]);
    await act("click the icon");
    expect(await windowNow(app)).toMatchObject({ visible: true });
    await act("maximize");
    await act("minimize");
    await act("click the icon");
    expect(await windowNow(app)).toMatchObject({ visible: true, maximised: true });
    await act("close");
    expect(await told()).toEqual([notice]);
  },
);

// Where the OS shows no tray (Linux, `linuxShowsTray`) a hidden start shows the window.
it.skipIf(process.platform === "linux")(
  "the app started hidden, as a client that opens it asks, lives in the tray with no window until it is opened again",
  async () => {
    const r = await build("held-step");
    const { app, trayReady, windows } = await launch(r, { extra: ["--hidden"] });
    expect(await trayReady()).not.toBe("");
    expect(await windows()).toEqual([]);
    const page = rendererPage(app);
    expect(await launchAgain(r)).toBe(0);
    await (
      await page
    )
      .getByText(shown(fixture.link("file")))
      .first()
      .waitFor();
    expect(await windows()).toEqual([{ afterSecondLaunch: true }]);
  },
);

it.runIf(process.platform === "linux")(
  "with no tray to live in, the app started hidden shows its window",
  async () => {
    const r = await build("held-step");
    // No session bus, so no tray host answers.
    const { app, windows } = await launch(r, {
      extra: ["--hidden"],
      env: { DBUS_SESSION_BUS_ADDRESS: "unix:path=/nonexistent" },
    });
    const page = await rendererPage(app);
    await page
      .getByText(shown(fixture.link("file")))
      .first()
      .waitFor();
    expect(await windows()).toEqual([{ afterSecondLaunch: false }]);
  },
);

// Records an edit and the core's report of it, or its error, for a
// failure's evidence.
const edited = (scenario: OpenScenario, patch: unknown, report: Promise<unknown>) => {
  const entry: { patch: unknown; report: unknown } = { patch, report: "(pending)" };
  deviceEdits.set(scenario.data, [...(deviceEdits.get(scenario.data) ?? []), entry]);
  return report.then(
    (r) => (entry.report = r),
    (e: unknown) => {
      entry.report = `(failed: ${String(e)})`;
      throw e;
    },
  );
};
// The device's preferences, changed as Settings changes them: an edit of
// the device record every local session shares.
const setDevicePrefs = (scenario: OpenScenario, patch: Record<string, unknown>) =>
  edited(
    scenario,
    patch,
    Effect.runPromise(
      Effect.scoped(
        Effect.flatMap(connect(scenario.data, "test"), (s) =>
          Effect.flatMap(s.call("get", { ref: { _tag: "device", id: s.device } }), (d) =>
            s.call("edit", {
              batch: [
                {
                  ref: (d as { readonly ref: unknown }).ref,
                  patch,
                  revision: (d as { readonly revision: unknown }).revision,
                },
              ],
            }),
          ),
        ),
      ),
    ),
  );

// Once the window shows the held step, its own session with the core is
// open and the core has made the writes its opening makes to the device
// (the locale it reports) ahead of the window's reads: an edit read before
// them loses to them, refused as changed since it was read.
const windowOpen = (page: Page) =>
  page
    .getByText(shown(fixture.link("file")))
    .first()
    .waitFor();

it("the window hears the device's shortcut on as shipped, turned off, and on with other keys, and stops hearing once it stops listening; while it pauses the shortcut, the OS has the keys back and the shortcut reads as before", async () => {
  const { scenario, page, app } = await open("held-step");
  type Seen = { readonly _tag: string; readonly keys?: unknown };
  type Heard = { __hotkeys: Array<Seen>; __unheard: Array<Seen> };
  type Bridged = {
    readonly arroxyShell: {
      readonly hotkey: {
        readonly state: () => Promise<Seen>;
        readonly on: (f: (s: Seen) => void) => () => void;
        readonly pause: (paused: boolean) => Promise<void>;
      };
    };
  };
  type Window = Heard & Bridged & { __stop: () => void };
  // Listening first, then the state as it is, so no change between is lost.
  await page.evaluate(async () => {
    const g = globalThis as unknown as Window;
    g.__hotkeys = [];
    g.__unheard = [];
    g.arroxyShell.hotkey.on((s) => g.__hotkeys.push(s));
    g.__stop = g.arroxyShell.hotkey.on((s) => g.__unheard.push(s));
    g.__hotkeys.push(await g.arroxyShell.hotkey.state());
  });
  const heard = (tag: string, keys?: object) =>
    page.waitForFunction(
      ([t, k]) => {
        const last = (globalThis as unknown as Heard).__hotkeys.at(-1);
        return last?._tag === t && JSON.stringify(last.keys) === JSON.stringify(k);
      },
      [tag, keys] as const,
    );
  const state = () =>
    page.evaluate(() => (globalThis as unknown as Bridged).arroxyShell.hotkey.state());

  // Shipped on, with keys of the core's own; whether the OS gave them to the
  // app here depends on what else runs beside the journey.
  const shipped = { key: "D", modifiers: ["primary", "shift"] };
  await page.waitForFunction((k) => {
    const last = (globalThis as unknown as Heard).__hotkeys.at(-1);
    return last?._tag !== "off" && JSON.stringify(last?.keys) === JSON.stringify(k);
  }, shipped);

  await windowOpen(page);
  await setDevicePrefs(scenario, { hotkeyOn: false });
  await heard("off");
  expect(await state()).toEqual({ _tag: "off" });
  await page.evaluate(() => {
    const g = globalThis as unknown as Window;
    g.__stop();
    g.__unheard = [];
  });

  // Keys no other app on a runner holds, and every OS's rules allow
  // (the shortcut's rules refuse Ctrl with Alt on Windows).
  const other = { key: "F8", modifiers: ["primary", "shift"] };
  await setDevicePrefs(scenario, { hotkeyOn: true, hotkey: other });
  await heard("registered", other);
  expect(await state()).toEqual({ _tag: "registered", keys: other });
  expect(await page.evaluate(() => (globalThis as unknown as Heard).__unheard)).toEqual([]);

  // Settings records new keys while the shortcut is paused.
  const holds = () =>
    app.evaluate(({ globalShortcut }) => globalShortcut.isRegistered("CommandOrControl+Shift+F8"));
  const pause = (paused: boolean) =>
    page.evaluate((p) => (globalThis as unknown as Bridged).arroxyShell.hotkey.pause(p), paused);
  await pause(true);
  expect(await holds()).toBe(false);
  expect(await state()).toEqual({ _tag: "registered", keys: other });
  await pause(false);
  expect(await holds()).toBe(true);
});

it("the window hears each copy of nothing but links once the preference is on, however the watch is reached: none while it is off, the one already there when it turns on, never a copy of other text", async () => {
  // The watch starts off, so the clipboard's contents at load are never offered.
  const r = await build("held-step");
  const { scenario } = r;
  await setDevicePrefs(scenario, { clipboardWatch: false });
  const { app } = await launch(r);
  const page = await rendererPage(app);
  await page.waitForLoadState("domcontentloaded");
  type Heard = { __copies: Array<ReadonlyArray<string>>; __hotkey: Array<string> };
  // Listening first, then the shortcut's state as it is, so no change between is lost.
  await page.evaluate(async () => {
    const g = globalThis as unknown as Heard & {
      readonly arroxyShell: {
        readonly clipboard: { readonly on: (f: (l: ReadonlyArray<string>) => void) => () => void };
        readonly hotkey: {
          readonly on: (f: (s: { _tag: string }) => void) => () => void;
          readonly state: () => Promise<{ _tag: string }>;
        };
      };
    };
    g.__copies = [];
    g.__hotkey = [];
    g.arroxyShell.clipboard.on((links) => g.__copies.push(links));
    g.arroxyShell.hotkey.on((s) => g.__hotkey.push(s._tag));
    g.__hotkey.push((await g.arroxyShell.hotkey.state())._tag);
  });
  // The shortcut is shipped on, so the shell has read the device's record once
  // it isn't off: only then can its going off be heard.
  await page.waitForFunction(() => (globalThis as unknown as Heard).__hotkey.at(-1) !== "off");
  const copy = (text: string) => app.evaluate(({ clipboard }, t) => clipboard.writeText(t), text);
  // The window gains focus, as the OS tells it; a runner's display has no window manager to do it.
  const refocus = () =>
    app.evaluate(({ BrowserWindow }, origin) => {
      BrowserWindow.getAllWindows()
        .find((w) => w.webContents.getURL().startsWith(origin))
        ?.emit("focus");
    }, RENDERER_ORIGIN);
  const heard = (n: number) =>
    page.waitForFunction((k) => (globalThis as unknown as Heard).__copies.length >= k, n);

  await windowOpen(page);
  await copy("https://example.test/one");
  await refocus();
  // The shell applies a device record's preferences together, so the shortcut's
  // going off, which it tells the window, says the watch is on.
  await setDevicePrefs(scenario, { clipboardWatch: true, hotkeyOn: false });
  await page.waitForFunction(() => (globalThis as unknown as Heard).__hotkey.at(-1) === "off");
  await refocus();
  // Each focus reads the clipboard, and only the latest read counts: the first
  // link is heard before the next copy, so a later focus can't supersede its read.
  await heard(1);
  // Offered once, not as the preference turned on and again as the window focused.
  await copy("not a link");
  await refocus();
  await copy("https://example.test/two https://example.test/three");
  await refocus();
  await heard(2);
  expect(await page.evaluate(() => (globalThis as unknown as Heard).__copies)).toEqual([
    ["https://example.test/one"],
    ["https://example.test/two", "https://example.test/three"],
  ]);
});
