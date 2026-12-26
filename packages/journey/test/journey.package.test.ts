// The journey run as a release check runs it on a clean machine: on the unsigned
// packages of this OS (scripts/ci-package.sh, ARROXY_PACKAGE names its
// folder), by the app's own binary in Node mode, opening the app itself on
// the user's data folder in a home of the test's own.  On Linux each
// package is installed as packages.ts says its user does, as far as CI
// allows, and the tar.gz's core reads a feed of the test's own; on Windows
// the portable is placed as its user does; and the journey also runs the
// unpacked app the build leaves.  A package has no tools yet, so it
// downloads nothing.  The Flatpak is installed and checked, but not run: CI
// can't run its sandbox.

import { type ChildProcess, execFile, spawn } from "node:child_process";
import * as fs from "node:fs";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { promisify } from "node:util";
import { Effect } from "effect";
import { expect, it, onTestFinished } from "vitest";
import { ensure, hello, type Launch, openApp, released, stop } from "@arroxy/client/node/connect";
import { userDataFolder } from "@arroxy/os/dataFolder";
import { FLATPAK_COMMAND, installKind } from "@arroxy/os/installKind";
import { lockHeld } from "@arroxy/os/lock";
import { startsOf } from "@arroxy/os/processes";
import { UNPUBLISHED_FEED, unpackedFolder } from "../../shell/package/config.ts";
import { FLATPAK_REPO } from "../../shell/package/flatpak.ts";
import { type Package, packagesOf, type UpdateAnswer } from "../../shell/package/packages.ts";
import { opensWindow } from "../../../scripts/app-window.ts";
import { savedFolder, savedReleases } from "../../../scripts/saved-databases.ts";
import { oldStore } from "../../os/test/oldStore.ts";
import { environmentForOwnHome } from "../../os/test/ownHome.ts";
import { keepUserPath } from "../../shell/test/userPath.ts";
import { buildJourney } from "../build.ts";
import { diagnostics, type Run, runJourney } from "./run.ts";

type Obj = { readonly [k: string]: any };

const runFile = promisify(execFile);

opensWindow(import.meta.filename);

const pack = process.env["ARROXY_PACKAGE"];
if (pack === undefined) throw new Error("ARROXY_PACKAGE names the built package's folder");

/**
 * An app the journey runs: its executable, its resources, what its runtime
 * adds to its environment, and the file the journey opens the app as when
 * it isn't the executable (the AppImage, the portable's `.exe`).
 */
interface App {
  readonly exe: string;
  readonly resources: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly opens?: string;
}

// The unpacked app's executable and its resources on Windows and macOS
// (electron-builder's layout).
const unpacked = (): App => {
  if (process.platform === "win32") {
    const folder = unpackedFolder(pack, "win", process.arch);
    return { exe: path.join(folder, "Arroxy.exe"), resources: path.join(folder, "resources") };
  }
  const bundle = path.join(unpackedFolder(pack, "mac", process.arch), "Arroxy.app", "Contents");
  return { exe: path.join(bundle, "MacOS", "Arroxy"), resources: path.join(bundle, "Resources") };
};

// A folder of the test's own, which is the app's home and temp, so the
// user's data folder the journey finds is under it.  Called inside a test,
// which ends by stopping a daemon the journey left and removing the folder.
const sandbox = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-journey-"));
  const home = path.join(dir, "home");
  fs.mkdirSync(home);
  fs.mkdirSync(path.join(dir, "temp"));
  const env: NodeJS.ProcessEnv = {
    ...environmentForOwnHome(),
    HOME: home,
    USERPROFILE: home,
    APPDATA: path.join(home, "AppData", "Roaming"),
    LOCALAPPDATA: path.join(home, "AppData", "Local"),
    // macOS's own folders, which Electron reads past HOME.
    CFFIXED_USER_HOME: home,
    // Where the portable unpacks the app at each start.
    TEMP: path.join(dir, "temp"),
    TMP: path.join(dir, "temp"),
    // CI runs Linux as root, where Chromium's sandbox refuses to start, and
    // the app the journey opens takes no --no-sandbox: Electron reads this.
    ...(process.platform === "linux" ? { ELECTRON_DISABLE_SANDBOX: "1" } : {}),
  };
  const data = userDataFolder(process.platform, env, home);
  onTestFinished(async ({ task }) => {
    // Read before the stop adds to it: a core that never answered says only there how far it got.
    const log = path.join(data, "daemon.log");
    if (task.result?.state === "fail" && fs.existsSync(log))
      console.error(`${log}:\n${fs.readFileSync(log, "utf8").slice(-4000)}`);
    await Effect.runPromiseExit(stop(data, "test"));
    // A folder still held fails the test, and the removal is still tried.
    try {
      await Effect.runPromise(released(data));
    } finally {
      await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 50 });
    }
  });
  return { dir, data, env };
};

// Installs Linux package `p` into `dir` as its user does (packages.ts).
const install = async (p: Package, dir: string): Promise<App> => {
  const file = path.join(pack, p.file);
  if (p.install.by === "making_executable") {
    const installed = path.join(dir, p.file);
    fs.copyFileSync(file, installed);
    fs.chmodSync(installed, 0o755);
    // No FUSE in CI: the journey runs on the AppImage unpacked, with what
    // its runtime sets, `APPIMAGE`, the AppImage, and `APPDIR`, the folder
    // it runs from; so the app it opens is the AppImage itself
    // (`appExecutable`), which unpacks itself again to run.
    await runFile(installed, ["--appimage-extract"], { cwd: dir });
    const root = path.join(dir, "squashfs-root");
    return {
      exe: path.join(root, "arroxy-app"),
      resources: path.join(root, "resources"),
      env: { APPIMAGE: installed, APPDIR: root, APPIMAGE_EXTRACT_AND_RUN: "1" },
      opens: installed,
    };
  }
  if (p.install.by === "unpacking") {
    await runFile("tar", ["-xzf", file, "-C", dir]);
    const exe = path.join(dir, p.install.app);
    return { exe, resources: path.join(path.dirname(exe), "resources") };
  }
  throw new Error(`No Linux package installs by ${p.install.by}`);
};

// The Windows package `p` placed in `dir` as its user does (packages.ts):
// the portable, which packs the app the same build leaves (win-unpacked)
// and unpacks it into TEMP at each start, so the app's files, its feed's
// address among them, are those.
const placed = async (p: Package, dir: string): Promise<App> => {
  const file = path.join(dir, p.file);
  fs.copyFileSync(path.join(pack, p.file), file);
  return { ...unpacked(), exe: file, opens: file };
};

// The ways this OS's app runs: on Linux each package of this architecture,
// with the update answer it should get unless it is `sealed`, which no
// test can point at a feed of its own (the AppImage's answer is checked by
// the update journey that installs it, the shell's
// packaged.package.test.ts); on Windows the unpacked app and the portable;
// on macOS the unpacked app.
const ways: ReadonlyArray<{
  readonly label: string;
  readonly app: (dir: string) => Promise<App>;
  readonly update?: UpdateAnswer;
  // What the test's name adds for an update answer it checks.
  readonly offer: string;
}> =
  process.platform === "linux"
    ? packagesOf("linux", process.arch)
        .filter((p) => p.install.by !== "installing_with_flatpak")
        .map((p) => ({
          label: `${p.file}, ${
            p.install.by === "making_executable"
              ? "unpacked (CI has no FUSE) and opened as itself"
              : "installed as its user does"
          }`,
          app: (dir: string) => install(p, dir),
          ...(p.sealed === true
            ? { offer: "" }
            : {
                update: p.update,
                offer: ", which offers the feed's newer release as that package takes it",
              }),
        }))
    : [
        { label: "the unpacked app", app: async () => unpacked(), offer: "" },
        ...packagesOf("win", process.arch)
          .filter((p) => p.install.by === "placing")
          .map((p) => ({
            label: `${p.file}, placed in a folder as its user does`,
            app: async (dir: string) => placed(p, dir),
            offer: "",
          })),
      ];

// The feed of the newer release CI built (scripts/ci-package.sh), served
// at the URL this answers until the test ends.
const feedDir = path.join(pack, "feed");
const serveFeed = () =>
  new Promise<string>((resolve) => {
    const server = http.createServer((req, res) => {
      const name = decodeURIComponent((req.url ?? "").slice(1));
      const file = path.join(feedDir, name);
      if (name === "" || path.dirname(file) !== feedDir || !fs.existsSync(file)) {
        res.writeHead(404).end();
        return;
      }
      res.writeHead(200, { "content-length": fs.statSync(file).size });
      fs.createReadStream(file).pipe(res);
    });
    onTestFinished(() => void server.close());
    server.listen(0, "127.0.0.1", () =>
      resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`),
    );
  });

// The update a core offers as the answer `a` says
// (packages/core/src/update.ts): the download link, an https page.  No row
// checks another yet.
const offerOf = (a: UpdateAnswer) => {
  if (a !== "link") throw new Error(`No journey checks the answer ${a} yet`);
  return { code: "steps", params: { link: expect.stringMatching(/^https:\/\//) } };
};

// Each step's limit in the run, in seconds, a hang guard like the packaged
// tests' own limit: the three steps a run without a link takes, a quit's
// force stop after its limit (up to 30 s for the OS to free the folder),
// the bundle's build and a package's install all fit within that limit's
// 300 s, so a hung step fails in the report rather than the test timing
// out.  It is well past a slow start: the portable unpacks the whole app
// into TEMP at each start and the system scans the new files, so its start
// can take 20 s or more on a loaded Windows runner, as a release machine's
// first start can (gate.ts).
const STEP_LIMIT = "60";

it.each(ways)(
  "$label: carries the feed's address, and run by the app's own binary, the journey opens the app, reaches its core at the package's version$offer, quits it, sees the core and the app end, and exits 0",
  async (way) => {
    // On Windows the app puts its command on the real user's PATH (userPath.ts).
    await keepUserPath();
    const s = sandbox();
    const { exe, resources, env = {}, opens } = await way.app(s.dir);
    // Every package carries the feed's address, which the core reads
    // (ARCHITECTURE.md, Updates): the one CI's build names.  The test
    // points it at its own feed where it checks the answer.
    const config = path.join(resources, "app-update.yml");
    expect(/^url: (.*)$/m.exec(fs.readFileSync(config, "utf8"))?.[1]).toBe(UNPUBLISHED_FEED);
    let feedVersion: string | undefined;
    if (way.update !== undefined) {
      const url = await serveFeed();
      fs.writeFileSync(
        config,
        fs.readFileSync(config, "utf8").replace(/^url: .*$/m, `url: ${url}`),
      );
      // The packager names the feed's file after the release's channel
      // (`next-linux.yml` for `0.0.1-next`), which the core reads by its own.
      const listed = fs.readdirSync(feedDir).find((f) => f.endsWith("-linux.yml"));
      feedVersion =
        listed === undefined
          ? undefined
          : /^version: (.+)$/m.exec(fs.readFileSync(path.join(feedDir, listed), "utf8"))?.[1];
      if (feedVersion === undefined) throw new Error("The feed CI built lists no version");
    }
    const version = (
      JSON.parse(fs.readFileSync(path.join(resources, "app", "package.json"), "utf8")) as {
        version: string;
      }
    ).version;
    const bundle = await buildJourney(path.join(s.dir, "journey"), version);
    const appLog = path.join(s.dir, "app.log");
    // Through a file: the portable's launcher passes on no output.
    const reportFile = path.join(s.dir, "report.json");
    let run: Run | undefined;
    // Registered after the sandbox's, so it runs before the folder goes; on a
    // time-out too, when the run may still be going.
    onTestFinished(({ task }) => {
      if (task.result?.state !== "fail" || run === undefined) return;
      const seen = diagnostics(run, reportFile, {
        "app log": appLog,
        "app stderr": `${appLog}.err`,
        "core log": path.join(s.data, "daemon.log"),
        "core's own lines": path.join(s.data, "core.log"),
      });
      // A run the test gave up on stops here; the sandbox's own cleanup stops its core.
      if (run.child.exitCode === null && run.child.signalCode === null) run.child.kill("SIGKILL");
      throw new Error(seen);
    });
    run = runJourney(
      exe,
      bundle,
      [
        "--step-limit",
        STEP_LIMIT,
        "--app-log",
        appLog,
        "--report",
        reportFile,
        ...(way.update === undefined ? [] : ["--wait-update"]),
      ],
      { ...s.env, ...env, ELECTRON_RUN_AS_NODE: "1" },
    );
    const code = await run.ended;
    if (!fs.existsSync(reportFile))
      throw new Error(`The journey exited ${String(code)} with no report`);
    const report = JSON.parse(fs.readFileSync(reportFile, "utf8")) as Obj;
    const steps = Object.fromEntries(
      (report["steps"] as ReadonlyArray<Obj>).map((x) => [x["name"], x]),
    );
    // The journey opened the app as its user does: the file they have.
    expect(steps["start"]).toMatchObject({
      verdict: "passed",
      detail: { app: opens ?? exe, started: true },
    });
    expect(steps["ready"]).toMatchObject({ verdict: "passed", detail: { version } });
    // The offer, less its message, where the row checks it.
    const offered = report["update"] as Obj | undefined;
    expect(
      way.update &&
        offered && {
          version: offered["version"],
          how: { code: offered["how"]["code"], params: offered["how"]["params"] },
        },
    ).toEqual(way.update && { version: feedVersion, how: offerOf(way.update) });
    expect(steps["download"]["verdict"]).toBe("skipped");
    expect(steps["quit"]).toMatchObject({
      verdict: "passed",
      detail: { daemonEnded: true, appExited: true, appExit: 0 },
    });
    expect(report["version"]).toBe(version);
    expect(report["passed"]).toBe(true);
    expect(code).toBe(0);
    // The app was given the files named for its output.  It prints nothing
    // on a normal start, so what reaches them shows only in a failed run.
    expect([appLog, `${appLog}.err`].map((f) => fs.existsSync(f))).toEqual([true, true]);
    // The core of the user's data folder ran, and let go of it.
    expect(fs.existsSync(path.join(s.data, "daemon.log"))).toBe(true);
    expect(lockHeld(s.data)).toBe(false);
  },
);

it("with --saved-database the packaged app starts on the oldest release's saved database and serves all it held", async () => {
  await keepUserPath();
  const s = sandbox();
  const { exe, env = {} } = await ways[0]!.app(s.dir);
  const bundle = await buildJourney(path.join(s.dir, "journey"), "0.0.0");
  const reportFile = path.join(s.dir, "report.json");
  const run = runJourney(
    exe,
    bundle,
    [
      "--step-limit",
      STEP_LIMIT,
      "--report",
      reportFile,
      "--saved-database",
      path.join(savedFolder, `${savedReleases()[0]}.db`),
    ],
    { ...s.env, ...env, ELECTRON_RUN_AS_NODE: "1" },
  );
  const code = await run.ended;
  const report = JSON.parse(fs.readFileSync(reportFile, "utf8")) as Obj;
  expect(report["steps"]).toContainEqual({
    name: "saved",
    verdict: "passed",
    ms: expect.any(Number),
    detail: { tasks: 5, results: 2, profiles: 1, settings: 1 },
  });
  expect(code).toBe(0);
});

// Old Arroxy's data as the release gate gives it (scripts/gate/gate.ts), its
// Explore signed in to one site with an invented cookie.
const oldArroxy = path.resolve(import.meta.dirname, "../../core/test/old-arroxy");
const withOldArroxy = (dir: string): ReadonlyArray<string> => [
  "--old-arroxy",
  path.join(
    oldArroxy,
    `settings-0.7.4-${process.platform === "win32" ? "windows" : "changed"}.json`,
  ),
  "--old-queue",
  path.join(oldArroxy, "queue-0.7.4.json"),
  "--old-cookies",
  oldStore(path.join(dir, "old-cookies"), [
    {
      host: ".instagram.com",
      name: "sessionid",
      value: "invented",
      expires: Math.floor(Date.now() / 1000) + 86_400,
    },
  ]),
];

it.each([
  ["who starts it for the first time", undefined, { downloads: 6, sites: 1 }],
  ["who brought everything over in 1.0.0", "everything", { downloads: 11, sites: 1 }],
  ["who started fresh in 1.0.0", "startFresh", { downloads: 5, sites: 0 }],
] as const)(
  "a user of old Arroxy %s is asked about their downloads and sign-ins once: the packaged app's window then shows them, or none once left behind, and old Arroxy's folder and files stay as they were",
  async (_, answered, shown) => {
    await keepUserPath();
    const s = sandbox();
    const { exe, env = {} } = await ways[0]!.app(s.dir);
    const bundle = await buildJourney(path.join(s.dir, "journey"), "0.0.0");
    const reportFile = path.join(s.dir, "report.json");
    const saved = path.join(s.dir, "saved");
    fs.mkdirSync(saved);
    for (const file of [
      path.join(savedFolder, "1.0.0.db"),
      path.join(savedFolder, "1.0.0.json"),
      path.join(savedFolder, "..", "answered-1.0.0.json"),
    ])
      fs.copyFileSync(file, path.join(saved, path.basename(file)));
    const run = runJourney(
      exe,
      bundle,
      [
        "--step-limit",
        STEP_LIMIT,
        "--report",
        reportFile,
        ...withOldArroxy(s.dir),
        ...(answered === undefined
          ? []
          : ["--saved-database", path.join(saved, "1.0.0.db"), "--answered", answered]),
      ],
      { ...s.env, ...env, ELECTRON_RUN_AS_NODE: "1" },
    );
    const code = await run.ended;
    const report = JSON.parse(fs.readFileSync(reportFile, "utf8")) as Obj;
    const steps = new Map(
      (report["steps"] as ReadonlyArray<Obj>).map((x) => [x["name"] as string, x]),
    );
    // First, as it names each failed step and its reason.
    expect([...steps.values()].filter((x) => x["verdict"] === "failed")).toEqual([]);
    expect(steps.get("import")).toMatchObject({
      verdict: "passed",
      detail:
        answered === "startFresh"
          ? { leftBehind: ["old_downloads", "explore_sign_ins"] }
          : { downloads: { came: { finished: 4, unfinished: 2, missing: 1 } } },
    });
    expect(steps.get("window")).toMatchObject({ verdict: "passed", detail: shown });
    expect(steps.get("old_folder")).toMatchObject({ verdict: "passed" });
    expect(code).toBe(0);
  },
);

// A keyfile's groups, each a map of its keys to their values: flatpak's
// metadata.
const keyFile = (text: string) => {
  const groups: { [group: string]: { [key: string]: string } } = {};
  let group: { [key: string]: string } | undefined;
  for (const line of text.split("\n")) {
    const head = /^\[(.+)\]$/.exec(line);
    if (head !== null) groups[head[1]!] = group = {};
    else if (group !== undefined && line.includes("="))
      group[line.slice(0, line.indexOf("="))] = line.slice(line.indexOf("=") + 1);
  }
  return groups;
};

// A keyfile's list value as its items.
const items = (list: string | undefined) => list?.split(";").filter((x) => x !== "");

// The Flatpak installed as its user does, by flatpak's `--user` in the
// test's home.  CI runs Linux in an unprivileged container, where
// bubblewrap can make no namespace ("Creating new namespace failed:
// Operation not permitted"), so `flatpak run` can't start the app there;
// the row checks what the install gives its user instead: the command the
// launcher runs, what the sandbox lets the app reach, and the app's files.
it
  .runIf(process.platform === "linux")
  .each(
    packagesOf("linux", process.arch).filter((p) => p.install.by === "installing_with_flatpak"),
  )(
  "$file, installed by flatpak as its user does (CI can't run its sandbox), is on old Arroxy's id and branch, which the table's update command names; its launcher runs the app's command; `flatpak list` shows the app's version; it reaches only the network, the display, the GPU, notifications, the tray and the Downloads, Videos and Music folders; it carries the feed's address, holds its app where its core reads it as a Flatpak, and uninstalls; the build keeps beside it the repo it came from, which publishing serves, holding that ref",
  async (p) => {
    const { install: i, uninstall: u } = p;
    if (i.by !== "installing_with_flatpak" || u.by !== "uninstalling_with_flatpak")
      throw new Error(`flatpak doesn't install ${p.file}`);
    const s = sandbox();
    const flatpak = async (command: string, ...args: ReadonlyArray<string>) =>
      (await runFile("flatpak", [command, "--user", ...args], { env: s.env })).stdout;
    // `--no-deps`: the runtime and base app are installed ahead, and a
    // user's install would also fetch the bundle's `--runtime-repo` file
    // from Flathub, which CI's runners can't reach (flatpak 1.16.6,
    // `handle_runtime_repo_deps_from_bundle`); the gate's run on a test VM
    // installs it as a user does.
    await flatpak("install", "--noninteractive", "-y", "--no-deps", path.join(pack, p.file));
    // Old Arroxy's id and branch, which its installs update on, and which
    // the core's `flatpak update` names.
    const ref = (await flatpak("info", "--show-ref", i.id)).trim();
    const [kind, id, , branch] = ref.split("/");
    expect({ kind, id, branch }).toEqual({
      kind: "app",
      id: "io.github.antonio_orionus.Arroxy",
      branch: "master",
    });
    expect(p.update).toEqual({ command: `flatpak update ${id}` });
    const repo = path.join(pack, FLATPAK_REPO);
    expect((await runFile("flatpak", ["repo", "--branches", repo])).stdout).toContain(ref);

    const meta = keyFile(await flatpak("info", "--show-metadata", i.id));
    const command = path.posix.basename(FLATPAK_COMMAND);
    expect(meta["Application"]?.["command"]).toBe(command);
    // Old Arroxy's permissions but the keyring, with the tray's
    // watcher, without which closing the window quits the app, and logind,
    // whose delay lock holds a shutdown for the daemon's drain.  flatpak records
    // `--socket=fallback-x11` as `x11` and `fallback-x11`, and gives X11
    // only where no Wayland runs.
    const context = meta["Context"] ?? {};
    expect({
      context: Object.fromEntries(
        Object.entries(context).map(([k, v]) => [k, items(v)?.toSorted()]),
      ),
      session: meta["Session Bus Policy"],
      system: meta["System Bus Policy"],
    }).toEqual({
      context: {
        shared: ["ipc", "network"],
        sockets: ["fallback-x11", "wayland", "x11"],
        devices: ["dri"],
        filesystems: ["xdg-download", "xdg-music", "xdg-videos"],
      },
      session: {
        "org.freedesktop.Notifications": "talk",
        "org.kde.StatusNotifierWatcher": "talk",
      },
      system: { "org.freedesktop.login1": "talk" },
    });

    // The launcher flatpak exports runs the command.
    const launcher = fs.readFileSync(
      path.join(
        s.env["HOME"]!,
        ".local",
        "share",
        "flatpak",
        "exports",
        "share",
        "applications",
        `${i.id}.desktop`,
      ),
      "utf8",
    );
    expect(/^Exec=(.*)$/m.exec(launcher)?.[1]?.split(" ")).toEqual(
      expect.arrayContaining([`--command=${command}`, i.id]),
    );
    const files = path.join((await flatpak("info", "--show-location", i.id)).trim(), "files");
    const inApp = (file: string) => path.join(files, path.posix.relative("/app", file));
    // Every package carries the feed's address, which the core reads.
    const config = fs.readFileSync(
      inApp(path.posix.join(path.posix.dirname(i.app), "resources", "app-update.yml")),
      "utf8",
    );
    expect(/^url: (.*)$/m.exec(config)?.[1]).toBe(UNPUBLISHED_FEED);
    // `flatpak list` shows the app's version, as a user checks which Arroxy is installed.
    const version = (
      JSON.parse(
        fs.readFileSync(
          inApp(path.posix.join(path.posix.dirname(i.app), "resources", "app", "package.json")),
          "utf8",
        ),
      ) as { version: string }
    ).version;
    const row = (await flatpak("list", "--app", "--columns=application,version"))
      .split("\n")
      .map((l) => l.split("\t"))
      .find((c) => c[0] === i.id);
    expect(row?.[1]).toBe(version);
    // The core inside it, on the package's binary, knows it for the
    // Flatpak, which flatpak marks by `/.flatpak-info` in every sandbox, so
    // it answers an update with flatpak's command (the core's update tests).
    expect(
      installKind({
        platform: "linux",
        env: {},
        execPath: i.app,
        exists: (f) => f === "/.flatpak-info" || fs.existsSync(inApp(f)),
        realpath: (f) => f,
        // A Flatpak's files are read-only.
        readOnly: () => true,
      }),
    ).toEqual({ kind: "flatpak" });

    await flatpak("uninstall", "--noninteractive", "-y", u.id);
    await expect(flatpak("info", u.id)).rejects.toThrow(/not installed/);
    expect(fs.existsSync(files)).toBe(false);
  },
);

// How a process ended: its exit code, or its signal.
const ended = (child: ChildProcess) =>
  new Promise<number | string | null>((resolve) => {
    if (child.exitCode !== null) return resolve(child.exitCode);
    child.once("exit", (code, signal) => resolve(code ?? signal));
  });

it
  .runIf(process.platform === "win32")
  .each(packagesOf("win", process.arch).filter((p) => p.install.by === "placing"))(
  "$file started again while it runs hands over to the running app, whose files and core stay, after removing the app folder an earlier start left in TEMP; Quit ends both",
  async (p) => {
    await keepUserPath();
    const s = sandbox();
    const { opens: file = "" } = await placed(p, s.dir);
    // Started as a user starts it, in the test's own home and TEMP.
    const launched: Array<ChildProcess> = [];
    const launch: Launch = (args) => {
      const child = spawn(file, [...args], { env: s.env, stdio: "ignore", cwd: s.dir });
      launched.push(child);
      return { process: child, release: () => {} };
    };
    const first = await Effect.runPromise(ensure(s.data, "test", openApp(file, launch)));
    // The app the first start unpacked and runs from: its daemon's binary's
    // folder, under the test's TEMP.
    const image = (await startsOf([first.hello.daemon.pid])).get(first.hello.daemon.pid)?.image;
    const app = path.dirname(image ?? "");
    expect(path.relative(path.join(s.dir, "temp"), app).startsWith("..")).toBe(false);
    const core = path.join(app, "resources", "app", "dist", "core.js");
    expect(fs.existsSync(core)).toBe(true);
    const files = fs.readdirSync(path.join(app, "resources"), { recursive: true }).length;
    // An earlier start's leftover, laid out as the launcher lays out the
    // running one, which the start removes: a layout the packager
    // changes fails here rather than leaving copies behind unseen.
    const temp = path.join(s.dir, "temp");
    expect(path.relative(temp, app)).toMatch(/^ns[^\\/]*\.tmp[\\/]app$/i);
    const leftover = path.join(temp, "ns0000.tmp");
    // What a launcher leaves: the files a process of the app still mapped.
    fs.mkdirSync(path.join(leftover, "app"), { recursive: true });
    for (const f of [path.basename(image ?? ""), "d3dcompiler_47.dll", "vk_swiftshader.dll"])
      fs.writeFileSync(path.join(leftover, "app", f), "");

    const again = launch([]).process;
    // Its app hands over to the running one and ends; its launcher with it.
    expect(await ended(again)).toBe(0);
    expect(fs.existsSync(leftover)).toBe(false);
    expect(fs.existsSync(core)).toBe(true);
    expect(fs.readdirSync(path.join(app, "resources"), { recursive: true })).toHaveLength(files);
    const now = await Effect.runPromise(hello(s.data, "test"));
    expect(now.daemon.startId).toBe(first.hello.daemon.startId);

    await Effect.runPromise(Effect.andThen(stop(s.data, "test"), released(s.data)));
    expect(await ended(launched[0]!)).toBe(0);
  },
);
