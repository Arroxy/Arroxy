// The unsigned package of this OS, as CI builds it (scripts/ci-package.sh,
// ARROXY_PACKAGE names its folder), run as a user runs it: the app starts
// its daemon from the package's own files, the command's entry runs there,
// and on Linux and Windows the app updates itself from a feed of the test's own.

import { type ChildProcess, execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { type ElectronApplication, _electron as electron, type Page } from "playwright";
import { Effect, Stream } from "effect";
import { expect, it, onTestFinished } from "vitest";
import { connect, hello, released, stop } from "@arroxy/client/node/connect";
import { readRegistryText } from "@arroxy/core/host";
import { logGains } from "@arroxy/dev/logged";
import { finishFirstStart } from "@arroxy/dev/scenarios";
import { userDataFolder } from "@arroxy/os/dataFolder";
import { lockHeld } from "@arroxy/os/lock";
import { unpackedFolder } from "../package/config.ts";
import { nsisKeys } from "../package/install.ts";
import { appFolder, osPlace } from "../src/command.ts";
import { updaterCacheRoot } from "../src/updater.ts";
import { opensWindow } from "../../../scripts/app-window.ts";
import { rendererPage } from "./rendererPage.ts";
import { keepUserPath, rawUserPath, setUserPath } from "./userPath.ts";

const run = promisify(execFile);
// Ends `p`, Windows, with every process it started, as `kill` alone doesn't:
// a killed Electron main leaves its helpers, which hold the install's folder.
const endTree = (p: ChildProcess | undefined) =>
  p?.pid === undefined || p.exitCode !== null || p.signalCode !== null
    ? Promise.resolve()
    : run("taskkill", ["/T", "/F", "/PID", String(p.pid)]).then(
        () => {},
        () => {},
      );

opensWindow(import.meta.filename);

const pack = process.env["ARROXY_PACKAGE"];
if (pack === undefined) throw new Error("ARROXY_PACKAGE names the built package's folder");

// The unpacked app's executable and its resources, per OS (electron-builder's
// layout), as this runner's architecture builds it.
const unpacked = () => {
  if (process.platform === "win32") {
    const folder = unpackedFolder(pack, "win", process.arch);
    return { exe: path.join(folder, "Arroxy.exe"), resources: path.join(folder, "resources") };
  }
  if (process.platform === "linux") {
    const folder = unpackedFolder(pack, "linux", process.arch);
    return { exe: path.join(folder, "arroxy-app"), resources: path.join(folder, "resources") };
  }
  const bundle = path.join(unpackedFolder(pack, "mac", process.arch), "Arroxy.app", "Contents");
  return { exe: path.join(bundle, "MacOS", "Arroxy"), resources: path.join(bundle, "Resources") };
};

// The hello of the daemon of `data` once its log gains a `ready` line past
// its first `from` bytes (all of it, once a start moved the log aside): an
// app's daemon takes a moment to start.
const ready = async (data: string, from = 0) => {
  await logGains(path.join(data, "daemon.log"), ["ready"], from);
  return Effect.runPromise(hello(data, "test"));
};
// How much the daemon log of `data` holds now.
const logged = (data: string) =>
  fs.statSync(path.join(data, "daemon.log"), { throwIfNoEntry: false })?.size ?? 0;

// A folder of the test's own, which is the app's home, data and temp: the
// app puts the `arroxy` command in its user's startup files.  With
// `ownDataFolder` the app runs on the user's own data folder, as a user's
// does, which every OS folder it reads puts inside that home.  Called inside
// a test, which ends by stopping its daemon and removing it, after every
// cleanup the test registers later (`onTestFinished` runs them last first),
// such as ending an app that still holds the folder on Windows.
const sandbox = ({ ownDataFolder = false }: { readonly ownDataFolder?: boolean } = {}) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-pack-"));
  const home = path.join(dir, "home");
  const { ARROXY_DATA: _, ...caller } = process.env;
  const env = {
    ...caller,
    HOME: home,
    USERPROFILE: home,
    // Windows sets APPDATA to the Roaming known folder, which Electron reads
    // through USERPROFILE and which must exist, so it stays where the home
    // puts it.
    APPDATA: path.join(home, "AppData", "Roaming"),
    LOCALAPPDATA: path.join(home, "AppData", "Local"),
    // macOS's own folders, which Electron reads past HOME.
    CFFIXED_USER_HOME: home,
    // On the user's own data folder, the user's config and data folders
    // aren't where their home alone puts them, so the app must hand them on.
    XDG_CONFIG_HOME: path.join(home, ownDataFolder ? "moved-config" : ".config"),
    XDG_DATA_HOME: path.join(home, ownDataFolder ? "moved-data" : path.join(".local", "share")),
    ...(ownDataFolder ? {} : { ARROXY_DATA: path.join(dir, "data") }),
  };
  const data = ownDataFolder ? userDataFolder(process.platform, env, home) : path.join(dir, "data");
  onTestFinished(async () => {
    await Effect.runPromiseExit(stop(data, "test"));
    // A folder still held fails the test, and the removal is still tried.
    try {
      await Effect.runPromise(released(data));
    } finally {
      await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 50 });
    }
  });
  fs.mkdirSync(home);
  return { dir, home, data, env };
};

// Every entry under `dir`, by its path there: a file's contents, and each
// entry's mtime, which a file made and removed again still moves on its folder.
const tree = (dir: string) =>
  Object.fromEntries(
    [".", ...fs.readdirSync(dir, { recursive: true, encoding: "utf8" })].map((rel) => {
      const at = path.join(dir, rel);
      const stat = fs.statSync(at);
      const content = stat.isFile()
        ? createHash("sha256").update(fs.readFileSync(at)).digest("hex")
        : "folder";
      return [rel, `${content} ${stat.mtimeMs}`];
    }),
  );

// Old Arroxy keeps its data in Electron's folder of app profiles, and its
// downloaded update in electron-updater's cache, both under its own name
// `arroxy`: the app's own name, profile and cache must be other folders
// (see docs/adr/0013-own-name-and-data-folder.md).  On the user's own data folder the app asks its core to look
// for old Arroxy's settings there, which it only reads: the core asks what
// to bring over, and brings it on the answer.  On
// Windows the install always replaces old Arroxy, so the start clears old
// Arroxy's downloaded update too.
it("a packaged start on the user's own data folder reads as Arroxy, asks about old Arroxy's settings and brings them on the answer, and clears its own downloaded update, and it and Quit leave old Arroxy's data folder as they found it, and its downloaded update too except on Windows, where the start clears it", async () => {
  const { exe } = unpacked();
  await keepUserPath();
  const s = sandbox({ ownDataFolder: true });
  const env = { ...s.env, XDG_CACHE_HOME: path.join(s.home, ".cache") };
  // The folder Electron keeps app profiles in, which old Arroxy's is in:
  // `%APPDATA%\arroxy`, `~/Library/Application Support/arroxy`, `~/.config/arroxy`.
  const appData =
    process.platform === "win32"
      ? env.APPDATA
      : process.platform === "darwin"
        ? path.join(s.home, "Library", "Application Support")
        : env.XDG_CONFIG_HOME;
  // Hand-written, modeled on old Arroxy 0.7.4's settings.json, with its
  // download speed limited to 2 MiB/s, and its Electron profile.
  const old = path.join(appData, "arroxy");
  fs.mkdirSync(path.join(old, "Local Storage", "leveldb"), { recursive: true });
  fs.writeFileSync(path.join(old, "settings.json"), '{"common":{"limitRate":"2M"}}');
  fs.writeFileSync(path.join(old, "Local Storage", "leveldb", "CURRENT"), "MANIFEST-000001\n");
  // Hand-written, modeled on the copy electron-updater keeps on Linux of a
  // release it downloaded, waiting for the next Quit: old Arroxy's, which a
  // Windows start clears, and one the app left itself, which each start clears.
  const cache = updaterCacheRoot({ env, home: s.home });
  const oldUpdate = path.join(cache, "arroxy-updater");
  const ownUpdate = path.join(cache, "arroxy-app-updater");
  for (const folder of [oldUpdate, ownUpdate]) {
    fs.mkdirSync(path.join(folder, "pending"), { recursive: true });
    fs.writeFileSync(
      path.join(folder, "pending", "update-info.json"),
      '{"fileName":"Arroxy-1.9.0.AppImage"}',
    );
  }
  // Once the app's start has cleared what it clears: on Windows both cache
  // folders; elsewhere one, whichever it is.
  const cleared = new Promise<void>((resolve) => {
    const check = () => {
      const left = [oldUpdate, ownUpdate].filter((f) => fs.existsSync(f)).length;
      if (left > (process.platform === "win32" ? 0 : 1)) return;
      watcher.close();
      resolve();
    };
    const watcher = fs.watch(cache, check);
    check();
  });
  // Old Arroxy's folders under either case, where the disk tells them apart,
  // its downloaded update only where the start leaves it.
  const oldNames = process.platform === "win32" ? ["arroxy"] : ["arroxy", "arroxy-updater"];
  const olds = () =>
    Object.fromEntries(
      [
        ...fs.readdirSync(appData).map((name) => path.join(appData, name)),
        ...fs.readdirSync(cache).map((name) => path.join(cache, name)),
      ]
        .filter((p) => oldNames.includes(path.basename(p).toLowerCase()))
        .map((p) => [p, tree(p)]),
    );
  const before = olds();
  let proc: ChildProcess | undefined;
  onTestFinished(async () => {
    await endTree(proc);
    proc?.kill();
  });
  // What the start reached, in milliseconds since its launch, and the app's
  // output: a start that fails, by its limit too, says where it stopped.
  // Registered after the app's end and the sandbox's cleanup, so it runs
  // before anything is ended or removed.
  const began = performance.now();
  const reached: Array<string> = [];
  const reach = (what: string) =>
    void reached.push(`${what} ${Math.round(performance.now() - began)} ms`);
  let output = "";
  onTestFinished(({ task }) => {
    if (task.result?.state !== "fail") return;
    const read = (name: string) => {
      const log = path.join(s.data, name);
      return fs.existsSync(log) ? fs.readFileSync(log, "utf8").slice(-3000) : "(none)";
    };
    throw new Error(
      `reached: ${reached.join(", ") || "(nothing: the launch never returned)"}\nthe app's output:\n${output.slice(-3000)}\ndaemon.log:\n${read("daemon.log")}\ncore.log:\n${read("core.log")}`,
    );
  });
  const app = await electron.launch({
    executablePath: exe,
    args: process.platform === "linux" ? ["--no-sandbox"] : [],
    env: env as Record<string, string>,
  });
  const launched = app.process();
  proc = launched;
  reach("launched");
  for (const out of [launched.stdout, launched.stderr]) out?.on("data", (d) => void (output += d));
  const ended = new Promise((r) => launched.once("exit", r));
  launched.once("exit", (code, signal) => reach(`the app ended (${code ?? signal})`));
  await ready(s.data);
  reach("its core ready");
  // The folder the test seeded is the one Electron's profile would take,
  // so the check can't pass by looking elsewhere.
  const electronAppData = await app.evaluate(({ app: electronApp }) =>
    electronApp.getPath("appData"),
  );
  reach("its folders read");
  const id = (folder: string) => {
    const { dev, ino } = fs.statSync(folder, { bigint: true });
    return `${dev}:${ino}`;
  };
  expect(id(electronAppData)).toBe(id(appData));
  // The name menus, dialogs and notifications show.
  expect(await app.evaluate(({ app: electronApp }) => electronApp.getName())).toBe("Arroxy");
  reach("named");
  await cleared;
  reach("its update cleared");
  expect(fs.existsSync(ownUpdate)).toBe(false);
  // The app's core runs on the user's own data folder, inside the test's
  // home, asks about old Arroxy's speed limit, and takes it on the answer.
  const call = (method: string, payload: unknown) =>
    Effect.runPromise(
      Effect.scoped(Effect.flatMap(connect(s.data, "cli"), (c) => c.call(method, payload))),
    ) as Promise<{ readonly [k: string]: any }>;
  const question = await call("get", { ref: { _tag: "import" } });
  expect(question["groups"]).toContainEqual({
    group: "network",
    changes: [{ on: "setting", key: "speed_limit", value: 2 * 1024 * 1024 }],
    left: [],
  });
  await call("edit", {
    batch: [{ ref: { _tag: "import" }, patch: { groups: ["network"], profiles: [] } }],
  });
  const limit = await call("get", { ref: { _tag: "setting", key: "speed_limit" } });
  expect(limit["spec"]?.["value"]).toBe(2 * 1024 * 1024);
  reach("its setting read");
  await app.evaluate(({ app: electronApp }) => electronApp.quit()).catch(() => {});
  reach("quit asked");
  await ended;
  await Effect.runPromise(released(s.data));
  reach("its folder released");
  expect(olds()).toEqual(before);
});

it("the package ships what the app and the command read from its resources, and the command's entry runs on the app's own binary", async () => {
  const { exe, resources } = unpacked();
  expect(fs.existsSync(path.join(resources, "app", "renderer", "index.html"))).toBe(true);
  // The Windows command is a copy of this launcher: only that package ships it.
  expect(fs.existsSync(path.join(resources, "arroxy.exe"))).toBe(process.platform === "win32");
  const { stdout } = await run(exe, [path.join(resources, "app", "dist", "cli.js"), "--version"], {
    env: { ...sandbox().env, ELECTRON_RUN_AS_NODE: "1" },
  });
  expect(stdout).toMatch(/\d+\.\d+\.\d+/);
});

// ---- The update journeys: the core downloads the release on the user's
// route (see docs/adr/0011-every-request-on-the-users-route.md), the app installs it.

const feedDir = path.join(pack, "feed");
const sha512 = (file: string) =>
  createHash("sha512").update(fs.readFileSync(file)).digest("base64");
// The install's feed lives at a host no one can reach directly: only the
// HTTP proxy this serves, set as the route, answers for it (an HTTP proxy
// is asked for absolute URLs).  `asked` lists the paths it served,
// `requests` every URL it was asked for.
const FEED = "http://arroxy-feed.invalid/";
const feedProxy = () =>
  new Promise<{
    readonly url: string;
    readonly asked: Array<string>;
    readonly requests: Array<string>;
    readonly close: () => void;
  }>((resolve) => {
    const asked: Array<string> = [];
    const requests: Array<string> = [];
    const server = http.createServer((req, res) => {
      const url = req.url ?? "";
      requests.push(`${req.method} ${url}`);
      const name = url.startsWith(FEED) ? decodeURIComponent(url.slice(FEED.length)) : "";
      const file = path.join(feedDir, name);
      if (
        name === "" ||
        path.dirname(file) !== feedDir ||
        !fs.existsSync(file) ||
        name.endsWith(".blockmap")
      ) {
        res.writeHead(404).end();
        return;
      }
      asked.push(name);
      res.writeHead(200, { "content-length": fs.statSync(file).size });
      fs.createReadStream(file).pipe(res);
    });
    server.listen(0, "127.0.0.1", () =>
      resolve({
        url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
        asked,
        requests,
        close: () => server.close(),
      }),
    );
  });
// Points the install's `app-update.yml` at the feed.
const pointFeed = (resources: string) => {
  const config = path.join(resources, "app-update.yml");
  fs.writeFileSync(config, fs.readFileSync(config, "utf8").replace(/^url: .*$/m, `url: ${FEED}`));
};
// Sets the route of the daemon of `data` to `proxy` over the contract, as a
// user's Settings does, then resolves once the queue's record offers the
// update's Install: the core read the feed through the proxy.
const offered = (data: string, proxy: string) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* connect(data, "cli");
        yield* s.call("edit", {
          batch: [
            {
              ref: { _tag: "setting", key: "route" },
              patch: { value: { _tag: "proxy", url: proxy } },
            },
          ],
        });
        yield* s.watch({ of: { _tag: "queue" } }).pipe(
          Stream.filter((e) => {
            const actions =
              (e as { record?: { actions?: ReadonlyArray<{ code?: string }> } }).record?.actions ??
              [];
            return actions.some((a) => a.code === "update");
          }),
          Stream.take(1),
          Stream.runDrain,
        );
      }),
    ),
  );
// Ends the first start of the app on `data` and presses I understand on the page
// that stands behind it, both of which cover the window of a new data folder and
// show no update, then resolves once `page` shows the newer version, as a person sees it before pressing anything: Install, which goes
// through the app's own connection to its core, fails until there is one.
// Where it never shows, the output says what each window did show, and a red
// CI job keeps their pictures (scripts/ci-evidence.ts).
const shownInWindow = async (app: ElectronApplication, page: Page, data: string) => {
  await Effect.runPromise(finishFirstStart(data));
  try {
    await page.getByRole("button", { name: "I understand" }).click();
    await page.getByText("0.0.1-next").filter({ visible: true }).first().waitFor();
  } catch (e) {
    const logs = fileURLToPath(new URL("../../../reports/logs/", import.meta.url));
    fs.mkdirSync(logs, { recursive: true });
    for (const [i, w] of app.windows().entries()) {
      const text = await w.evaluate("document.body.innerText").catch(String);
      console.error(`${w === page ? "the page" : "another window"}, ${w.url()}:\n${String(text)}`);
      await w
        .screenshot({ path: path.join(logs, `update-window-${i}.png`), timeout: 5_000 })
        .catch((why: unknown) => console.error(`no picture of it: ${String(why)}`));
    }
    throw e;
  }
};
// Calls the preload's Install, which the window's Restart to update calls, and
// resolves once `proc`, the app, has ended for the installer; an Install the
// app refuses fails with its error.  The app quitting may cut the call short.
const installAndQuit = async (page: Page, proc: ChildProcess) => {
  const gone = new Promise<void>((r) => proc.once("exit", () => r()));
  await page.evaluate("window.arroxyShell.update.install()").catch((e: unknown) => {
    if (!/has been closed|context was destroyed/.test(String(e))) throw e;
  });
  await gone;
};

it.runIf(process.platform === "linux")(
  "Install downloads the newer release the feed lists, Quit drains the daemon, the installer replaces the AppImage and the app starts again",
  async () => {
    const s = sandbox();
    const installed = path.join(s.dir, "Arroxy-linux-x64.AppImage");
    fs.copyFileSync(path.join(pack, "Arroxy-linux-x64.AppImage"), installed);
    fs.chmodSync(installed, 0o755);
    // No FUSE in CI: the AppImage is unpacked and run from its folder, with
    // what its runtime's extract-and-run sets: `APPIMAGE`, which tells the
    // updater which file to replace, and `APPDIR`, the folder it runs from,
    // by which the core knows it for an AppImage (`@arroxy/os/installKind`).
    await run(installed, ["--appimage-extract"], { cwd: s.dir, env: s.env });
    const root = path.join(s.dir, "squashfs-root");
    const proxy = await feedProxy();
    let output = "";
    onTestFinished(async ({ task }) => {
      if (task.result?.state === "fail")
        await explain(s.data, () => output, proxy, path.join(root, "resources"));
    });
    try {
      pointFeed(path.join(root, "resources"));
      const app = await electron.launch({
        executablePath: path.join(root, "arroxy-app"),
        args: ["--no-sandbox"],
        env: {
          ...s.env,
          APPIMAGE: installed,
          APPDIR: root,
          APPIMAGE_EXTRACT_AND_RUN: "1",
        } as Record<string, string>,
      });
      for (const out of [app.process().stdout, app.process().stderr])
        out?.on("data", (d: Buffer) => (output += d.toString()));
      const page = await rendererPage(app);
      const first = await ready(s.data);
      const before = first.daemon.startId;
      await offered(s.data, proxy.url);
      await shownInWindow(app, page, s.data);
      const from = logged(s.data);
      await installAndQuit(page, app.process());
      // The new app's daemon: another start of the same data folder.
      const after = await ready(s.data, from);
      expect(after.daemon.startId).not.toBe(before);
      // The daemon reports the version the new package was built as.
      expect(after.versions.app).toBe("0.0.1-next");
      expect(first.versions.app).not.toBe(after.versions.app);
      expect(sha512(installed)).toBe(sha512(path.join(feedDir, "Arroxy-linux-x64.AppImage")));
      // The release came over the route: the proxy served it.
      expect(proxy.asked).toContain("Arroxy-linux-x64.AppImage");
    } finally {
      proxy.close();
    }
  },
);

// What a failed update journey needs to be read: the app's output, the
// daemon's log, the proxy's requests, the install's feed config and the
// queue's update as the core sees it.
const explain = async (
  data: string,
  output: () => string,
  proxy: { readonly requests: ReadonlyArray<string> },
  resources: string,
) => {
  const read = (f: string) =>
    fs.existsSync(f) ? fs.readFileSync(f, "utf8").slice(-4000) : "(none)";
  const queue = await Effect.runPromise(
    Effect.scoped(
      Effect.flatMap(connect(data, "cli"), (s) => s.call("get", { ref: { _tag: "queue" } })),
    ),
  ).then(
    (q) => {
      const r = q as {
        update?: unknown;
        actions?: ReadonlyArray<{ code?: string }>;
        notices?: unknown;
      };
      return JSON.stringify({
        update: r.update,
        actions: r.actions?.map((a) => a.code),
        notices: r.notices,
      });
    },
    (e: unknown) => `(unreadable: ${String(e)})`,
  );
  console.error(
    `app-update.yml:\n${read(path.join(resources, "app-update.yml"))}\nfeed: ${fs.readdirSync(feedDir).join(", ")}\nproxy requests:\n${proxy.requests.join("\n")}\nqueue: ${queue}\napp output:\n${output().slice(-4000)}\ndaemon.log:\n${read(path.join(data, "daemon.log"))}\ncore.log:\n${read(path.join(data, "core.log"))}`,
  );
};

// ---- The update journey, on Windows: the per-user NSIS installer, silent.

// These two write the real user's registry and command folder, as a user's
// own install does: only on a CI runner, whose VM is reset for every job.
const onCiWindows = process.platform === "win32" && process.env["CI"] !== undefined;

const defaultData = () => userDataFolder("win32", process.env, os.homedir());

const versionOf = (installed: string) =>
  (
    JSON.parse(
      fs.readFileSync(path.join(installed, "resources", "app", "package.json"), "utf8"),
    ) as { version: string }
  ).version;

it.runIf(onCiWindows)(
  "Install downloads the newer installer the feed lists, Quit drains the daemon, the installer runs silently over the install and the app starts again, and a WinGet install stays WinGet's",
  async () => {
    await keepUserPath();
    const s = sandbox();
    const installed = path.join(s.dir, "installed");
    // Silent and per-user, into a folder of the test's own (`/D` goes last,
    // unquoted), with the switch WinGet's manifest adds, as old Arroxy's had.
    await nsis(path.join(pack, "Arroxy-win-x64-Setup.exe"), ["/S", "--winget"], `/D=${installed}`);
    const uninstall = path.join(installed, "Uninstall Arroxy.exe");
    // What tells the core WinGet installed it, as old Arroxy's installer wrote it.
    const winget = path.join(installed, "installed-by-winget");
    // A feed without the newer installer would leave the app on a failed Install, not ending.
    expect(fs.existsSync(path.join(feedDir, "Arroxy-win-x64-Setup.exe"))).toBe(true);
    expect(fs.readdirSync(feedDir).some((f) => f.endsWith(".yml"))).toBe(true);
    const proxy = await feedProxy();
    let output = "";
    // The command as the old uninstaller, run by the app under its own environment, would
    // find it: marked as the app's (`arroxy-app-command`). An update leaves it; only a Remove takes it away.
    const bin = osPlace(s.home, appFolder(userDataFolder("win32", s.env, s.home)), "win32")
      .folders[0]!;
    const command = path.join(bin, "arroxy.shim");
    fs.mkdirSync(bin, { recursive: true });
    fs.writeFileSync(command, "# arroxy-app-command\n");
    fs.writeFileSync(path.join(bin, "arroxy.exe"), "");
    // The app's process as taken at launch: Playwright's `process()` throws
    // once an ended app's connection has closed, and a throw in the cleanup
    // would skip the rest of it, leaving the relaunched app holding the folder.
    let launched: ChildProcess | undefined;
    // What a failure needs to be read, the test's limit included (an app
    // that never ends after Install fails there), taken before the cleanup.
    onTestFinished(async ({ task }) => {
      if (task.result?.state === "fail") {
        await explain(s.data, () => output, proxy, path.join(installed, "resources"));
        const read = (f: string) =>
          fs.existsSync(f) ? fs.readFileSync(f, "utf8").slice(-3000) : "(none)";
        const running = await run("tasklist", ["/FI", "IMAGENAME eq Arroxy.exe"]).then(
          (r) => r.stdout,
          () => "(tasklist failed)",
        );
        let version: string;
        try {
          version = versionOf(installed);
        } catch {
          version = "(unreadable)";
        }
        console.error(
          `installed version: ${version}\nArroxy.exe running:\n${running}\nthe default data folder exists: ${fs.existsSync(defaultData())}\napp output:\n${output.slice(-3000)}\ndaemon.log:\n${read(path.join(s.data, "daemon.log"))}\ncore.log:\n${read(path.join(s.data, "core.log"))}`,
        );
      }
      proxy.close();
      await endTree(launched);
      await Effect.runPromiseExit(stop(s.data, "test"));
      // The relaunched app ends with its daemon, which holds the install's files.
      await Effect.runPromiseExit(stop(defaultData(), "test"));
      try {
        await Effect.runPromise(released(defaultData()));
      } finally {
        await nsis(uninstall, ["/S"], `_?=${installed}`).catch(() => {});
        // What a failed uninstall left, which would make the next install WinGet's.
        await run("reg", ["delete", "HKCU\\Software\\Arroxy", "/v", "InstallSource", "/f"]).catch(
          () => {},
        );
      }
    });
    expect(fs.existsSync(winget)).toBe(true);
    expect(versionOf(installed)).toBe("0.0.0-next");
    pointFeed(path.join(installed, "resources"));
    const app = await electron.launch({
      executablePath: path.join(installed, "Arroxy.exe"),
      env: s.env as Record<string, string>,
    });
    const proc = app.process();
    launched = proc;
    for (const out of [proc.stdout, proc.stderr])
      out?.on("data", (d: Buffer) => (output += d.toString()));
    const page = await rendererPage(app);
    await ready(s.data);
    await offered(s.data, proxy.url);
    await shownInWindow(app, page, s.data);
    // Before Install, so the relaunched app's `ready` can't come first.
    const fromDefault = logged(defaultData());
    await installAndQuit(page, proc);
    // Quit drained it: no daemon holds the folder when the installer runs.
    expect(lockHeld(s.data)).toBe(false);
    // The installer starts the new app as a user's own, with no word of the
    // test's data folder: its daemon is the default folder's.
    const after = await ready(defaultData(), fromDefault);
    expect(after.versions.app).toBe("0.0.1-next");
    expect(versionOf(installed)).toBe("0.0.1-next");
    expect(fs.existsSync(command)).toBe(true);
    expect(fs.existsSync(path.join(bin, "arroxy.exe"))).toBe(true);
    expect(fs.existsSync(winget)).toBe(true);
    expect(proxy.asked).toContain("Arroxy-win-x64-Setup.exe");
  },
);

// A program run as a terminal runs it, watched: what it printed so far, and
// whether it exited and whether its output closed, which a caller capturing
// that output waits for.
const watched = (file: string, args: ReadonlyArray<string>, env: NodeJS.ProcessEnv) => {
  const seen = { output: "", exited: undefined as number | null | undefined, closed: false };
  const p = spawn(file, args, { env });
  for (const out of [p.stdout, p.stderr])
    out.on("data", (d: Buffer) => (seen.output += d.toString()));
  const done = new Promise<void>((ok, fail) => {
    p.once("error", fail);
    p.once("exit", (code) => (seen.exited = code));
    p.once("close", () => {
      seen.closed = true;
      ok();
    });
  });
  return { seen, done, process: p };
};

it.runIf(onCiWindows)(
  "the arroxy command Install puts on the PATH runs by its bare name in a new terminal, answers its top-level help without opening the app, opens the app for a command's help when no core runs, lists the core's subcommands, and ends with its output closed while the app it opened runs on",
  async () => {
    await keepUserPath();
    const s = sandbox();
    const installed = path.join(s.dir, "installed");
    await nsis(path.join(pack, "Arroxy-win-x64-Setup.exe"), ["/S"], `/D=${installed}`);
    const ps = (script: string, env: Record<string, string> = {}) =>
      run("powershell", ["-NoProfile", "-NonInteractive", "-Command", script], {
        env: { ...process.env, ...env },
      }).then((r) => r.stdout.replaceAll("\r", "").trim());
    const userPath = "[Environment]::GetEnvironmentVariable('Path', 'User')";
    const shell = appFolder(defaultData());
    let help: ReturnType<typeof watched> | undefined;
    let killApp = () => Promise.resolve();
    onTestFinished(async ({ task }) => {
      // What a failure needs to be read, the test's limit included, taken before the cleanup.
      if (task.result?.state === "fail") {
        const read = (f: string) =>
          fs.existsSync(f) ? fs.readFileSync(f, "utf8").slice(-3000) : "(none)";
        const running = await run("tasklist", ["/V"]).then(
          (r) =>
            r.stdout
              .split("\n")
              .filter((l) => /arroxy|cmd\.exe|node\.exe/i.test(l))
              .join("\n"),
          () => "(tasklist failed)",
        );
        console.error(
          `arroxy task --help: exited ${String(help?.seen.exited)}, output closed ${String(help?.seen.closed)}\noutput so far:\n${help?.seen.output.slice(-3000) ?? "(not run)"}\nprocesses:\n${running}\nthe default data folder held: ${String(lockHeld(defaultData()))}\ndaemon.log:\n${read(path.join(defaultData(), "daemon.log"))}\ncore.log:\n${read(path.join(defaultData(), "core.log"))}\nthe command's side file:\n${read(path.join(osPlace(os.homedir(), shell, "win32").folders[0] ?? "", "arroxy.shim"))}`,
        );
      }
      // A command that never ended, with what it started; the installed
      // app, if the test failed before it quit; the app the command opened,
      // which ends with its daemon.
      if (help !== undefined && !help.seen.closed && help.process.pid !== undefined)
        await run("taskkill", ["/T", "/F", "/PID", String(help.process.pid)]).catch(() => {});
      await killApp();
      await Effect.runPromiseExit(stop(defaultData(), "test"));
      try {
        await Effect.runPromise(released(defaultData()));
      } finally {
        // What the install made, taken away without its uninstaller, whose
        // run would add a third to this journey; the uninstall journey runs
        // the real one.  A registration left behind would have the next
        // install run an uninstaller that is gone.  Its shortcuts stay, and
        // the next install writes them again.
        for (const key of nsisKeys)
          await run("reg", ["delete", `HKCU\\${key}`, "/f"]).catch(() => {});
        fs.rmSync(installed, { recursive: true, force: true, maxRetries: 5 });
        fs.rmSync(shell, { recursive: true, force: true });
      }
    });
    // The installed app puts its command where it keeps it, as a user's Install does, then quits.
    const app = await electron.launch({
      executablePath: path.join(installed, "Arroxy.exe"),
      env: process.env as Record<string, string>,
    });
    const proc = app.process();
    killApp = () => endTree(proc);
    const page = await rendererPage(app);
    expect(await page.evaluate("window.arroxyShell.command.install()")).toMatchObject({
      _tag: "installed",
    });
    const ended = new Promise((r) => proc.once("exit", r));
    await app.evaluate(({ app: electronApp }) => electronApp.quit()).catch(() => {});
    await ended;
    await Effect.runPromise(released(defaultData()));
    // A new terminal's PATH: the machine's, then the user's, as the registry holds them now.
    const terminalPath = await ps(
      `[Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + ${userPath}`,
    );
    // Windows reads its variables' names in any case: every spelling of PATH goes.
    const env = Object.fromEntries(
      Object.entries(process.env).filter(
        ([k]) => k.toUpperCase() !== "PATH" && k !== "ARROXY_DATA",
      ),
    );
    // With no core running, the top level's help answers at once and opens no app.
    const top = watched("cmd.exe", ["/d", "/c", "arroxy", "--help"], {
      ...env,
      PATH: terminalPath,
    });
    await top.done;
    expect(top.seen.output).toContain("Most commands come from the core");
    expect(top.seen.exited).toBe(0);
    expect(lockHeld(defaultData())).toBe(false);
    help = watched("cmd.exe", ["/d", "/c", "arroxy", "task", "--help"], {
      ...env,
      PATH: terminalPath,
    });
    // The command's output closes, which a script or an agent capturing it
    // waits for, though the app it opened runs on.
    await help.done;
    // The core's subcommands: the help of a command, unlike the top level's, comes from a core,
    // which the command opens the app for.
    expect(help.seen.output).toMatch(/^\s+list\s/m);
    expect(help.seen.exited).toBe(0);
    // The installed app runs, opened hidden by the command, and its core with it.
    const opened = await ps(
      `@(Get-CimInstance Win32_Process -Filter "Name='Arroxy.exe'" | Where-Object { $_.ExecutablePath -eq $env:ARROXY_TEST_EXE -and $_.CommandLine -match ' --hidden' -and $_.CommandLine -notmatch '--type=' }).Count`,
      { ARROXY_TEST_EXE: path.join(installed, "Arroxy.exe") },
    );
    expect(opened).toBe("1");
    expect(lockHeld(defaultData())).toBe(true);
  },
);

// The processes running `exe` now, each as its arguments: Linux's own list.
const runningOf = (exe: string) =>
  fs
    .readdirSync("/proc")
    .filter((d) => /^\d+$/.test(d))
    .flatMap((d) => {
      try {
        return [fs.readFileSync(path.join("/proc", d, "cmdline"), "utf8").split("\0")];
      } catch {
        return []; // Ended meanwhile.
      }
    })
    .filter((args) => args[0] === exe);

it.runIf(process.platform === "linux")(
  "the arroxy command Install puts on the PATH runs by its bare name in a new terminal of the user's shell, answers its top-level help without opening the app, opens the app for a command's help when no core runs, lists the core's subcommands, and ends with its output closed while the app it opened runs on",
  async () => {
    const s = sandbox();
    // The user's own data folder in the sandbox's home, as Install puts the
    // command only for that (an ARROXY_DATA folder isn't the user's).
    const { ARROXY_DATA: _, XDG_DATA_HOME: __, ...env }: NodeJS.ProcessEnv = s.env;
    const data = userDataFolder("linux", env, s.home);
    onTestFinished(async () => {
      await Effect.runPromiseExit(stop(data, "test"));
      await Effect.runPromise(released(data));
    });
    const exe = fs.realpathSync(unpacked().exe);
    let help: ReturnType<typeof watched> | undefined;
    let output = "";
    onTestFinished(async ({ task }) => {
      // What a failure needs to be read, taken before the cleanup; the app
      // the command opened ends with its daemon, which the sandbox stops.
      if (task.result?.state === "fail") {
        const read = (f: string) =>
          fs.existsSync(f) ? fs.readFileSync(f, "utf8").slice(-3000) : "(none)";
        console.error(
          `arroxy task --help: exited ${String(help?.seen.exited)}, output closed ${String(help?.seen.closed)}\noutput so far:\n${help?.seen.output.slice(-3000) ?? "(not run)"}\nthe installing app's output:\n${output.slice(-3000)}\nrunning the app: ${JSON.stringify(runningOf(exe))}\nthe user's shell: ${os.userInfo().shell ?? "(none)"}\n.bashrc:\n${read(path.join(s.home, ".bashrc"))}\ndaemon.log:\n${read(path.join(data, "daemon.log"))}\ncore.log:\n${read(path.join(data, "core.log"))}`,
        );
      }
      if (help !== undefined && !help.seen.closed) help.process.kill("SIGKILL");
    });
    // The app puts its command where it keeps it, as a user's Install does, then quits.
    const app = await electron.launch({
      executablePath: exe,
      args: ["--no-sandbox"],
      env: env as Record<string, string>,
    });
    const proc = app.process();
    for (const out of [proc.stdout, proc.stderr])
      out?.on("data", (d: Buffer) => (output += d.toString()));
    const page = await rendererPage(app);
    expect(await page.evaluate("window.arroxyShell.command.install()")).toMatchObject({
      _tag: "installed",
    });
    const ended = new Promise((r) => proc.once("exit", r));
    await app.evaluate(({ app: electronApp }) => electronApp.quit()).catch(() => {});
    await ended;
    await Effect.runPromise(released(data));
    // A new terminal: the user's shell, interactive, as a terminal starts
    // it, reading the startup file Install wrote in the sandbox's home.
    // CI runs as root, where Chromium's sandbox refuses to start, and the
    // app the command opens takes no --no-sandbox: Electron reads this instead.
    // With no core running, the top level's help answers at once and opens no app.
    const top = watched(os.userInfo().shell ?? "/bin/sh", ["-i", "-c", "arroxy --help"], {
      ...env,
      ELECTRON_DISABLE_SANDBOX: "1",
    });
    await top.done;
    expect(top.seen.output).toContain("Most commands come from the core");
    expect(top.seen.exited).toBe(0);
    expect(lockHeld(data)).toBe(false);
    help = watched(os.userInfo().shell ?? "/bin/sh", ["-i", "-c", "arroxy task --help"], {
      ...env,
      ELECTRON_DISABLE_SANDBOX: "1",
    });
    // The command's output closes, which a script or an agent capturing it
    // waits for, though the app it opened runs on.
    await help.done;
    // The core's subcommands: the help of a command, unlike the top level's, comes from a core,
    // which the command opens the app for.
    expect(help.seen.output).toMatch(/^\s+list\s/m);
    expect(help.seen.exited).toBe(0);
    // The app runs, opened hidden by the command on this data folder, and its core with it.
    const opened = runningOf(exe).filter(
      (args) =>
        args.includes("--hidden") &&
        args.includes(data) &&
        !args.some((a) => a.startsWith("--type=")),
    );
    expect(opened).toHaveLength(1);
    expect(lockHeld(data)).toBe(true);
  },
);

// The Run key's value `name`, which a login starts the app from, as `reg
// query` prints its line; none when the key has no such value.  Read through
// `reg export`, which writes UTF-16 (core's `readRegistryText`): `reg query`
// prints in the console's code page, which turns a letter of the install
// folder's path that the page lacks into `?`, so a check for the app's path
// in it would pass whether the value stayed or not.
const RUN_KEY = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run";
const runEntry = async (name: string) =>
  (await Effect.runPromise(readRegistryText(RUN_KEY)))
    ?.split("\r\n")
    .find((line) => line.trimStart().startsWith(`${name}    `));

/**
 * Runs an NSIS installer or uninstaller to its end with `last` (`/D=<folder>`
 * or `_?=<folder>`) as its last word, unquoted, as NSIS takes both, and its
 * own path quoted.  Node quotes an argument with a space: a quoted `_?=` is
 * not taken, so the uninstaller runs a copy of itself from TEMP and returns
 * at once, before it has removed anything (Windows 11 x64, from Node: 0.2 s,
 * against 8 s unquoted), and a quoted `/D=` keeps the quote in the folder
 * electron-builder's installer reads.
 */
const nsis = (
  exe: string,
  args: ReadonlyArray<string>,
  last: string,
  env: NodeJS.ProcessEnv = process.env,
) =>
  new Promise<void>((done, fail) => {
    const child = spawn(exe, [...args, last], {
      env,
      argv0: `"${exe}"`,
      windowsVerbatimArguments: true,
      stdio: "ignore",
    });
    child.on("error", fail);
    child.on("exit", (code) =>
      code === 0 ? done() : fail(new Error(`${path.basename(exe)} exited with ${String(code)}`)),
    );
  });

it.runIf(onCiWindows)(
  "start at login adds a Run entry named by the app's id, which starts the app hidden, and turning it off takes it away",
  async () => {
    const { exe } = unpacked();
    await keepUserPath();
    const s = sandbox();
    // The user's own data folder, under the test's home: start at login
    // applies only there.
    const { ARROXY_DATA: _, ...env } = s.env;
    const data = userDataFolder("win32", env, s.home);
    const startAtLogin = (value: boolean) =>
      Effect.runPromise(
        Effect.scoped(
          Effect.flatMap(connect(data, "cli"), (c) =>
            c.call("edit", {
              batch: [{ ref: { _tag: "setting", key: "start_at_login" }, patch: { value } }],
            }),
          ),
        ),
      );
    const app = await electron.launch({ executablePath: exe, env: env as Record<string, string> });
    const ended = new Promise((r) => app.process().once("exit", r));
    onTestFinished(async () => {
      // The app's own Quit, which drains its daemon and ends every process
      // of the app that holds the test's folder; a killed main leaves them.
      await app.evaluate(({ app: electronApp }) => electronApp.quit()).catch(() => {});
      await ended;
      // The real user's Run key, whether or not the app applied the last change.
      await run("reg", ["delete", RUN_KEY, "/v", "com.arroxy.app", "/f"]).catch(() => {});
      await Effect.runPromiseExit(stop(data, "test"));
      await Effect.runPromise(released(data));
    });
    await ready(data);
    // The app's id as its installer registers it (identity.ts; ARCHITECTURE.md,
    // Updates, "Packaging": release 1 installs over old Arroxy's): only
    // `app.setAppUserModelId` gives the app it, and the Run entry takes it.
    const id = "com.arroxy.app";
    await startAtLogin(true);
    // The app applies the setting when its record comes, and the OS tells
    // no one of a Run key's change: the framework's wait.
    const applied = { timeout: 20_000, interval: 250 };
    await expect
      .poll(async () => (await runEntry(id))?.toLowerCase(), applied)
      .toContain(`"${exe}" --hidden`.toLowerCase());
    await startAtLogin(false);
    await expect.poll(() => runEntry(id), applied).toBeUndefined();
  },
);

// Start at login on an installed app, and its installer and uninstallers
// as a user's machine runs them.  Going back to old Arroxy runs old
// Arroxy's installer, which installs into this one's folder, runs this
// uninstaller as an update does, and writes no Run value of its own.
const installedWithStartAtLogin = async () => {
  await keepUserPath();
  const dir = sandbox().dir;
  const installed = path.join(dir, "installed");
  const install = () =>
    nsis(path.join(pack, "Arroxy-win-x64-Setup.exe"), ["/S"], `/D=${installed}`);
  const id = "com.arroxy.app";
  // Start at login as the app writes it, which the test above shows.
  const on = `"${path.join(installed, "Arroxy.exe")}" --hidden`;
  onTestFinished(async () => {
    await nsis(path.join(installed, "Uninstall Arroxy.exe"), ["/S"], `_?=${installed}`).catch(
      () => {},
    );
    await run("reg", ["delete", RUN_KEY, "/v", id, "/f"]).catch(() => {});
    await run("reg", ["delete", "HKCU\\Software\\Arroxy", "/v", "StartAtLogin", "/f"]).catch(
      () => {},
    );
  });
  await install();
  await run("reg", ["add", RUN_KEY, "/v", id, "/t", "REG_SZ", "/d", on, "/f"]);
  return {
    install,
    uninstall: () => nsis(path.join(installed, "Uninstall Arroxy.exe"), ["/S"], `_?=${installed}`),
    // As another installer runs it (app-builder-lib 26.18.0,
    // `templates/nsis/include/installUtil.nsh`, `uninstallOldVersion`): a
    // copy outside the folder, which an update's uninstall moves aside whole.
    uninstallAsUpdate: async () => {
      const copy = path.join(dir, "old-uninstaller.exe");
      fs.copyFileSync(path.join(installed, "Uninstall Arroxy.exe"), copy);
      await nsis(copy, ["/S", "/KEEP_APP_DATA", "/currentuser", "--updated"], `_?=${installed}`);
    },
    startsAtLogin: async () => (await runEntry(id))?.includes(on) ?? false,
  };
};

it.runIf(onCiWindows)(
  "an install over the app keeps start at login, and an uninstall another installer runs as an update's, as old Arroxy's does, takes it away",
  async () => {
    const app = await installedWithStartAtLogin();
    await app.install();
    const kept = await app.startsAtLogin();
    await app.uninstallAsUpdate();
    expect({ kept, after: await app.startsAtLogin() }).toEqual({ kept: true, after: false });
  },
);

// What runs from the folder is Arroxy's own binary as Node, alone, as an
// agent's `arroxy mcp` is once the app has quit.  The folder's name has an
// apostrophe, as a user's own (`C:\Users\O'Brien`) may.
it.runIf(onCiWindows)(
  "an install over the app ends a process that still runs from its folder, and one that runs from elsewhere goes on",
  async () => {
    await keepUserPath();
    const dir = sandbox().dir;
    const installed = path.join(dir, "O'Brien");
    const install = () =>
      nsis(path.join(pack, "Arroxy-win-x64-Setup.exe"), ["/S"], `/D=${installed}`);
    const runs: Array<ChildProcess> = [];
    const start = async (exe: string) => {
      const p = spawn(exe, ["-e", "console.log('runs'); setInterval(() => {}, 1000)"], {
        env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
        stdio: ["ignore", "pipe", "ignore"],
      });
      runs.push(p);
      await new Promise((ok, fail) => {
        p.stdout!.once("data", ok);
        p.once("error", fail);
        p.once("exit", () => fail(new Error(`${exe} ended`)));
      });
      return p;
    };
    onTestFinished(async () => {
      for (const p of runs) await endTree(p);
      await nsis(path.join(installed, "Uninstall Arroxy.exe"), ["/S"], `_?=${installed}`).catch(
        () => {},
      );
    });
    await install();
    const inside = await start(path.join(installed, "Arroxy.exe"));
    const outside = await start(unpacked().exe);
    await install();
    const ended = (p: ChildProcess) => p.exitCode !== null || p.signalCode !== null;
    expect({ inside: ended(inside), outside: ended(outside) }).toEqual({
      inside: true,
      outside: false,
    });
    expect(fs.existsSync(path.join(installed, "Arroxy.exe"))).toBe(true);
  },
);

// A drive of `mb` megabytes, mounted as an empty folder until the test ends.
// It lies outside the test's temporary folder, whose name has letters
// diskpart can't read in a script.
const smallDrive = async (mb: number) => {
  const dir = fs.mkdtempSync(path.join(process.env["PUBLIC"]!, "arroxy-drive-"));
  const [file, at, script] = ["small.vhd", "small", "script.txt"].map((n) => path.join(dir, n));
  const diskpart = (...lines: ReadonlyArray<string>) => {
    fs.writeFileSync(script!, lines.join("\r\n"));
    return run("diskpart", ["/s", script!]);
  };
  onTestFinished(async () => {
    await diskpart(`select vdisk file="${file}"`, "detach vdisk");
    fs.rmSync(dir, { recursive: true, force: true });
  });
  fs.mkdirSync(at!);
  await diskpart(
    `create vdisk file="${file}" maximum=${mb}`,
    "attach vdisk",
    "create partition primary",
    "format fs=ntfs quick",
    `assign mount="${at}"`,
  );
  return at!;
};

// Only an administrator may mount a drive, as GitHub's Windows machines are;
// the project's own run their jobs as a standard user.
it.runIf(onCiWindows && process.env["RUNNER_ENVIRONMENT"] === "github-hosted")(
  "an update with no room to unpack it ends with Windows' code for a full disk and leaves the installed Arroxy whole",
  async () => {
    await keepUserPath();
    const { dir } = sandbox();
    const installed = path.join(dir, "installed");
    const setup = path.join(pack, "Arroxy-win-x64-Setup.exe");
    onTestFinished(() =>
      nsis(path.join(installed, "Uninstall Arroxy.exe"), ["/S"], `_?=${installed}`).catch(() => {}),
    );
    await nsis(setup, ["/S"], `/D=${installed}`);
    const before = tree(installed);
    const temp = await smallDrive(64);
    await expect(
      nsis(setup, ["/S", "--updated"], `/D=${installed}`, {
        ...process.env,
        TEMP: temp,
        TMP: temp,
      }),
    ).rejects.toThrow("exited with 112");
    expect(tree(installed)).toEqual(before);
  },
);

it.runIf(onCiWindows)("an uninstall takes start at login away", async () => {
  const app = await installedWithStartAtLogin();
  // Read where it is, so a read that finds nothing can't pass the test.
  expect(await app.startsAtLogin()).toBe(true);
  await app.uninstall();
  expect(await app.startsAtLogin()).toBe(false);
});

it.runIf(onCiWindows)(
  "Uninstalling takes away the arroxy command's folder and its PATH entry, and leaves every other entry as it was and the rest of the data folder",
  async () => {
    await keepUserPath();
    const s = sandbox();
    const installed = path.join(s.dir, "installed");
    await nsis(path.join(pack, "Arroxy-win-x64-Setup.exe"), ["/S"], `/D=${installed}`);
    const others = "%USERPROFILE%\\AppData\\Local\\Microsoft\\WindowsApps;C:\\Tools";
    await setUserPath(others, "ExpandString");
    const shell = appFolder(defaultData());
    const keep = path.join(shell, "command.json");
    const bin = path.join(shell, "bin");
    let killApp = () => Promise.resolve();
    try {
      // The installed app puts its own command where it keeps it, as a user's does.
      const app = await electron.launch({
        executablePath: path.join(installed, "Arroxy.exe"),
        env: process.env as Record<string, string>,
      });
      const proc = app.process();
      killApp = () => endTree(proc);
      const page = await rendererPage(app);
      const ended = new Promise((r) => proc.once("exit", r));
      const state = await page.evaluate("window.arroxyShell.command.install()");
      expect(state).toMatchObject({ _tag: "installed" });
      expect(fs.existsSync(path.join(bin, "arroxy.exe"))).toBe(true);
      expect(await rawUserPath()).toContain(`${others};`);
      await app.evaluate(({ app: electronApp }) => electronApp.quit()).catch(() => {});
      await ended;
      await Effect.runPromise(released(defaultData()));
      await nsis(path.join(installed, "Uninstall Arroxy.exe"), ["/S"], `_?=${installed}`);
      expect(fs.existsSync(bin)).toBe(false);
      expect(fs.existsSync(keep)).toBe(true);
      expect(await rawUserPath()).toBe(`${others}\nExpandString`);
    } finally {
      await killApp();
      fs.rmSync(keep, { force: true });
      fs.rmSync(bin, { recursive: true, force: true });
    }
  },
);

// Old Arroxy's WinGet sign, which its installer kept as this one does: WinGet's
// manifest adds `--winget`, kept in `HKCU\Software\Arroxy` until an uninstall.
it.runIf(onCiWindows)(
  "an install WinGet runs is WinGet's until an uninstall, and an install after that isn't",
  async () => {
    await keepUserPath();
    const installed = path.join(sandbox().dir, "installed");
    const install = (...args: ReadonlyArray<string>) =>
      nsis(path.join(pack, "Arroxy-win-x64-Setup.exe"), ["/S", ...args], `/D=${installed}`);
    const uninstall = () =>
      nsis(path.join(installed, "Uninstall Arroxy.exe"), ["/S"], `_?=${installed}`);
    const winget = () => fs.existsSync(path.join(installed, "installed-by-winget"));
    try {
      // That an install without the switch over WinGet's, as the app's own
      // update runs the installer, stays WinGet's is the update test's.
      await install("--winget");
      expect(winget()).toBe(true);
      await uninstall();
      await install();
      expect(winget()).toBe(false);
    } finally {
      await uninstall().catch(() => {});
      // What a failed uninstall left, which would make the next install WinGet's.
      await run("reg", ["delete", "HKCU\\Software\\Arroxy", "/v", "InstallSource", "/f"]).catch(
        () => {},
      );
    }
  },
);
