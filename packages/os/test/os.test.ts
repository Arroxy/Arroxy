// What clients share about this machine (ARCHITECTURE.md, Daemon): what
// Force stop reads from the OS to tell its daemon from a stranger, and
// where the data folder is.  The lock is tested through Force stop
// (client) and a second daemon's start (blackbox).

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  checkout,
  defaultDataFolder,
  isUserDataFolder,
  userDataFolder,
} from "../src/dataFolder.ts";
import { withDevTools } from "../src/devTools.ts";
import { daemonEnvironment } from "../src/environment.ts";
import { canReplaceFile, type Install, installKind, thisComputer } from "../src/installKind.ts";
import { endedCheck, isDaemon, sameImage } from "../src/processes.ts";

describe("a PID's start", () => {
  // What Force stop relies on (processes.ts, "Whether `pid` is still the
  // daemon"): a daemon's own start time, which it writes, is never earlier
  // than the OS's reading of its start, beyond two clocks read apart.
  const own = String(Math.floor(performance.timeOrigin));
  const image = fs.realpathSync.native(process.execPath);
  it.each([
    ["its own start and program", process.pid, own, image, true],
    ["another program", process.pid, own, `${image}-other`, false],
    ["a start that isn't whole milliseconds", process.pid, `${own}.5`, image, false],
  ])("names the daemon only with %s", async (_, pid, startedAt, program, expected) => {
    expect(await isDaemon(pid, startedAt, program)).toBe(expected);
  });
  // What a start reads once a daemon that holds the folder doesn't answer:
  // a daemon that ended gets the OS's time to free its folder.  A gone PID
  // is tested through that start (client, force-stop.test.ts).
  it("reads the daemon a discovery file names as ended once a process that started later holds its PID, and never while it runs from the start the file names", async () => {
    const ended = endedCheck();
    expect({
      running: await ended(process.pid, own),
      taken: await ended(process.pid, "0"),
    }).toEqual({ running: false, taken: true });
  });
});

// Hand-written paths, modeled on an AppImage runtime's mount names (`/tmp/.mount_` + the file's name + random characters).
describe("a program's image", () => {
  it.each([
    [
      "one AppImage across two runs",
      "/tmp/.mount_ArroxyAb12Cd/arroxy-app",
      "/tmp/.mount_ArroxyZz99Yy/arroxy-app",
      true,
    ],
    [
      "another binary in an AppImage's mount",
      "/tmp/.mount_ArroxyAb12Cd/arroxy-app",
      "/tmp/.mount_ArroxyZz99Yy/node",
      false,
    ],
    ["a binary outside a mount", "/tmp/.mount_ArroxyAb12Cd/arroxy-app", "/opt/arroxy-app", false],
  ])("compares %s", (_, a, b, same) => {
    expect(sameImage(a, b)).toBe(same);
  });
});

// dataFolder.ts, "The per-user data folder": the OS's local, non-roaming
// app data folder, by each OS's own convention (Apple's Application
// Support, Windows' LOCALAPPDATA, the XDG Base Directory spec), named
// unlike old Arroxy's `arroxy` by more than case.
describe("the per-user data folder", () => {
  it.each([
    ["macOS", "darwin", {}, "/Users/u/Library/Application Support/Arroxy Core"],
    [
      "Windows, under LOCALAPPDATA",
      "win32",
      { LOCALAPPDATA: "D:\\Local" },
      "D:\\Local\\Arroxy Core",
    ],
    ["Windows without it", "win32", {}, "C:\\Users\\u\\AppData\\Local\\Arroxy Core"],
    [
      "Windows with an empty one",
      "win32",
      { LOCALAPPDATA: "" },
      "C:\\Users\\u\\AppData\\Local\\Arroxy Core",
    ],
    ["Linux, under XDG_DATA_HOME", "linux", { XDG_DATA_HOME: "/data" }, "/data/arroxy-core"],
    ["Linux without it", "linux", {}, "/home/u/.local/share/arroxy-core"],
    // The spec says a relative path is invalid and ignored.
    [
      "Linux with a relative XDG_DATA_HOME",
      "linux",
      { XDG_DATA_HOME: "rel" },
      "/home/u/.local/share/arroxy-core",
    ],
  ] as const)("is the local app data folder on %s", (_, platform, env, expected) => {
    const home =
      platform === "win32" ? "C:\\Users\\u" : platform === "darwin" ? "/Users/u" : "/home/u";
    const folder = userDataFolder(platform, env, home);
    expect(folder).toBe(expected);
  });
});

// CONTRIBUTING.md, Traps: a client run from a checkout never reaches a real
// user's data folder unless told to.
it("is the default only outside a checkout, after ARROXY_DATA", () => {
  // From source, the checkout is this repo's root.
  expect(checkout).toBeDefined();
  const root = checkout ?? "";
  expect(fs.existsSync(path.join(root, "pnpm-workspace.yaml"))).toBe(true);
  expect(defaultDataFolder(root, {})).toBe(path.join(root, ".dev", "data"));
  expect(defaultDataFolder(root, { ARROXY_DATA: "/d" })).toBe("/d");
  expect(defaultDataFolder(undefined, {})).toBe(userDataFolder());
  expect(defaultDataFolder(undefined, { ARROXY_DATA: "/d" })).toBe("/d");
});

// The core finds a tool WinGet installed in its Links folders, which
// Windows names by LOCALAPPDATA and ProgramFiles, wherever it redirects
// them; yt-dlp finds a browser's profiles by APPDATA and LOCALAPPDATA
// (cookies.py).  A dev or test daemon's home keeps it off the person's
// own (CONTRIBUTING.md, Traps).
it("starts a daemon with where Windows keeps programs and the user's folders, its own home's when that isn't the account's in any case, and no variable of its caller's beyond those it keeps", () => {
  vi.stubEnv("APPDATA", "D:\\Profiles\\Jo\\Roaming");
  vi.stubEnv("LOCALAPPDATA", "D:\\Profiles\\Jo\\Local");
  vi.stubEnv("ProgramFiles", "D:\\Programs");
  vi.stubEnv("ARROXY_SECRET", "caller's own");
  try {
    const account = os.homedir();
    const own = daemonEnvironment(account, "win32");
    expect(own).toMatchObject({
      APPDATA: "D:\\Profiles\\Jo\\Roaming",
      LOCALAPPDATA: "D:\\Profiles\\Jo\\Local",
      ProgramFiles: "D:\\Programs",
      USERPROFILE: account,
    });
    expect(own).not.toHaveProperty("ARROXY_SECRET");
    // Windows reads a path whatever its case.
    expect(daemonEnvironment(account.toUpperCase(), "win32")).toMatchObject({
      APPDATA: "D:\\Profiles\\Jo\\Roaming",
    });
    expect(daemonEnvironment("C:\\checkout\\.dev\\home", "win32")).toMatchObject({
      APPDATA: "C:\\checkout\\.dev\\home\\AppData\\Roaming",
      LOCALAPPDATA: "C:\\checkout\\.dev\\home\\AppData\\Local",
      ProgramFiles: "D:\\Programs",
      USERPROFILE: "C:\\checkout\\.dev\\home",
    });
    // Elsewhere HOME alone names them.
    const posix = daemonEnvironment("/home/jo", "linux");
    expect(posix).toMatchObject({ HOME: "/home/jo" });
    expect(posix).not.toHaveProperty("APPDATA");
    expect(posix).not.toHaveProperty("LOCALAPPDATA");
  } finally {
    vi.unstubAllEnvs();
  }
});

// The core tells which package it is by what the package's runtime
// sets.  A sandbox's own variables are read by the core's sandbox check,
// so a dev daemon started from a sandboxed terminal never takes them for
// its own.
it("starts a daemon with the variables a package's runtime sets to say which package the app is, and none of a sandbox its caller runs in", () => {
  vi.stubEnv("APPIMAGE", "/home/jo/Arroxy-linux-x64.AppImage");
  vi.stubEnv("APPDIR", "/tmp/.mount_ArroxyAb12Cd");
  vi.stubEnv("PORTABLE_EXECUTABLE_FILE", "D:\\Arroxy.exe");
  vi.stubEnv("FLATPAK_ID", "com.visualstudio.code");
  vi.stubEnv("SNAP", "/snap/code/12");
  try {
    const env = daemonEnvironment("/home/jo", "linux");
    expect(env).toMatchObject({
      APPIMAGE: "/home/jo/Arroxy-linux-x64.AppImage",
      APPDIR: "/tmp/.mount_ArroxyAb12Cd",
      PORTABLE_EXECUTABLE_FILE: "D:\\Arroxy.exe",
    });
    for (const v of ["FLATPAK_ID", "SNAP"]) expect(env).not.toHaveProperty(v);
  } finally {
    vi.unstubAllEnvs();
  }
});

// Inside the Flatpak, the app runs under zypak, whose preload sends every
// start of the app's own binary, the daemon's included, through
// `zypak-helper`, found on PATH, which aborts without ZYPAK_BIN and
// ZYPAK_LIB: seen on Ubuntu 26.04 as daemon.log's "Failed to get
// environment variable: ZYPAK_BIN" and a SIGABRT.  A setting of zypak's own,
// such as ZYPAK_SPAWN_LATEST_ON_REEXEC, which sends the start out of the
// app's sandbox, isn't the daemon's to take.
it("starts a daemon with what zypak starts the app's own binary by, its helper's folder first on PATH, under any home, so it starts inside the Flatpak", () => {
  // Hand-written: BIN and LIB as zypak-wrapper.sh sets them, SPAWN_LATEST
  // a setting a manifest or `flatpak override` may add.
  vi.stubEnv("ZYPAK_BIN", "/app/bin");
  vi.stubEnv("ZYPAK_LIB", "/app/lib");
  vi.stubEnv("ZYPAK_SPAWN_LATEST_ON_REEXEC", "1");
  vi.stubEnv("PATH", "/usr/bin:/app/bin");
  try {
    for (const home of [os.homedir(), path.join(os.tmpdir(), "checkout", "home")]) {
      const env = daemonEnvironment(home, "linux");
      expect(env).toMatchObject({
        ZYPAK_BIN: "/app/bin",
        ZYPAK_LIB: "/app/lib",
        PATH: "/app/bin:/usr/bin",
      });
      expect(env).not.toHaveProperty("ZYPAK_SPAWN_LATEST_ON_REEXEC");
    }
  } finally {
    vi.unstubAllEnvs();
  }
});

// With the user's own home, the daemon reads the user's own config and
// data folders, and its tools reach the user's desktop session, where
// yt-dlp finds the keyring that holds a Chrome-family browser's key
// (cookies.py, `_get_linux_desktop_environment`, and the secret service
// over the session bus); a dev or test daemon's home reads none of the
// user's.  Windows' own folders are the test above's.
it("starts a daemon on the user's own home with the user's config and data folders and desktop session, and one on another home without them", () => {
  // Hand-written, as a GNOME and a KDE session set them.
  const session = {
    XDG_CONFIG_HOME: "/srv/jo/config",
    XDG_DATA_HOME: "/srv/jo/data",
    // Inside the Flatpak, the host's config folder, which Flatpak sets
    // only where the host set its own (docs.flatpak.org, "Requirements &
    // Conventions").
    HOST_XDG_CONFIG_HOME: "/srv/jo/host-config",
    DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/1000/bus",
    XDG_CURRENT_DESKTOP: "ubuntu:GNOME",
    DESKTOP_SESSION: "ubuntu",
    GNOME_DESKTOP_SESSION_ID: "this-is-deprecated",
    KDE_FULL_SESSION: "true",
    KDE_SESSION_VERSION: "6",
  };
  for (const [k, v] of Object.entries(session)) vi.stubEnv(k, v);
  try {
    expect(daemonEnvironment(os.homedir(), "linux")).toMatchObject(session);
    const other = daemonEnvironment(path.join(os.tmpdir(), "checkout", "home"), "linux");
    for (const k of Object.keys(session)) expect(other).not.toHaveProperty(k);
  } finally {
    vi.unstubAllEnvs();
  }
});

// The daemon's locale is where usage reports read the user's language and
// region from (ARCHITECTURE.md, Daemon): Node's `Intl` knows no other source
// on Linux, and with none it says en-US on every computer.
// So is its proxy, which the `system` route follows on Linux.
it("starts a daemon on the user's own home with the user's language and proxy variables, and one on another home without them", () => {
  // Hand-written: a Dutch session that sets its messages' language apart,
  // behind a proxy as a VPN app's system-proxy mode sets it.
  const language = {
    LANG: "nl_NL.UTF-8",
    LC_ALL: "nl_BE.UTF-8",
    LC_MESSAGES: "nl_NL.UTF-8",
    https_proxy: "http://127.0.0.1:7890",
    NO_PROXY: "localhost,.internal",
  };
  for (const [k, v] of Object.entries(language)) vi.stubEnv(k, v);
  try {
    expect(daemonEnvironment(os.homedir(), "linux")).toMatchObject(language);
    const other = daemonEnvironment(path.join(os.tmpdir(), "checkout", "home"), "linux");
    for (const k of Object.keys(language)) expect(other).not.toHaveProperty(k);
  } finally {
    vi.unstubAllEnvs();
  }
});

// The app treats only the user's own data folder as a user's (start at
// login, the import from old Arroxy), however the folder is written.
it.each([
  ["macOS, in another case", "darwin", "/users/jo/library/application support/arroxy core/", true],
  ["Windows, in another case", "win32", "c:\\users\\jo\\appdata\\local\\arroxy core", true],
  ["Linux, in another case", "linux", "/home/jo/.local/share/Arroxy-Core", false],
  ["Linux, with a trailing separator", "linux", "/home/jo/.local/share/arroxy-core/", true],
  ["a test's folder", "darwin", "/tmp/arroxy-test/data", false],
] as const)("on %s, whether a folder is the user's data folder", (_, platform, folder, own) => {
  const home =
    platform === "win32" ? "C:\\Users\\Jo" : platform === "darwin" ? "/Users/jo" : "/home/jo";
  expect(isUserDataFolder(folder, platform, {}, home)).toBe(own);
});

describe("a run from a checkout", () => {
  const cwd = path.join(os.tmpdir(), "checkout");
  it.each([
    [
      "the cache ARROXY_DEV_TOOLS names, from where it runs",
      "cache",
      [],
      ["--tools", path.join(cwd, "cache")],
    ],
    ["no tools list while it is unset", undefined, [], []],
    ["no tools list while it is empty", "", [], []],
    ["the tools list its own flags name", "cache", ["--tools", "/own"], ["--tools", "/own"]],
  ] as const)("gets %s", (_, cache, flags, want) => {
    const env = cache === undefined ? {} : { ARROXY_DEV_TOOLS: cache };
    expect(withDevTools(flags, env, cwd)).toEqual(want);
  });
});

// Only a volume mounted read-only answers so: a folder the user can write,
// or one that isn't there, never reads as a disk image.
it("this computer reads a writable folder and a missing one as not read-only", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-ro-"));
  try {
    expect([thisComputer.readOnly(dir), thisComputer.readOnly(path.join(dir, "gone"))]).toEqual([
      false,
      false,
    ]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// Nor one the user may not write (EACCES), as /Applications is to a
// standard Mac user.  Windows ignores a folder's read-only attribute for
// access(2), and root may write any folder, so neither can make one.
it.runIf(process.platform !== "win32" && process.getuid?.() !== 0)(
  "this computer reads a folder the user may not write as not read-only",
  () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-ro-"));
    const locked = path.join(dir, "locked");
    fs.mkdirSync(locked, { mode: 0o555 });
    const denied = (() => {
      try {
        fs.accessSync(locked, fs.constants.W_OK);
        return undefined;
      } catch (e) {
        return (e as NodeJS.ErrnoException).code;
      }
    })();
    try {
      expect([denied, thisComputer.readOnly(locked)]).toEqual(["EACCES", false]);
    } finally {
      fs.chmodSync(locked, 0o755);
      fs.rmSync(dir, { recursive: true, force: true });
    }
  },
);

// Which package an install is, by the files and variables each
// package really has.  Paths are hand-written, modeled on electron-builder's
// layouts (NSIS writes `Uninstall <productName>.exe` into the install
// folder, and old Arroxy's installer wrote `installed-by-winget` beside it
// once WinGet ran it; its portable launcher unpacks the app elsewhere and sets
// `PORTABLE_EXECUTABLE_FILE` to the `.exe` the user ran; the app's folder is
// `resources/app`, `Contents/Resources/app` on macOS), on old Arroxy's Scoop
// bucket, whose app is `arroxy` and installs the portable `.exe`, on what
// the AppImage runtime sets (docs.appimage.org, "Environment variables":
// `APPIMAGE` the file, `APPDIR` its mount), on the file Flatpak puts in
// every sandbox and on where snapd mounts a Snap.  A variable a process
// inherits from whatever started it, another app's portable launcher or an
// AppImage'd terminal, never makes a package of it.
describe("which package an install is", () => {
  // A package's binary on each OS, and its files: the daemon's script in
  // its app folder, with whatever else the row puts there.
  const win = "C:\\Users\\Jo\\AppData\\Local\\Programs\\arroxy-app\\Arroxy.exe";
  const winTemp = "C:\\Users\\Jo\\AppData\\Local\\Temp\\2bQ\\Arroxy.exe";
  const linux = "/opt/Arroxy/arroxy-app";
  const mac = "/Applications/Arroxy.app/Contents/MacOS/Arroxy";
  const appScript = (execPath: string, platform: NodeJS.Platform) =>
    platform === "win32"
      ? `${execPath.slice(0, execPath.lastIndexOf("\\"))}\\resources\\app\\dist\\core.js`
      : platform === "darwin"
        ? `${execPath.slice(0, execPath.lastIndexOf("/MacOS/"))}/Resources/app/dist/core.js`
        : `${execPath.slice(0, execPath.lastIndexOf("/"))}/resources/app/dist/core.js`;
  const kindOf = (o: {
    readonly platform: NodeJS.Platform;
    readonly execPath: string;
    readonly env?: NodeJS.ProcessEnv;
    readonly files?: ReadonlyArray<string>;
    // Links on the way to a path, `from` to `to`.
    readonly links?: Readonly<Record<string, string>>;
    readonly packaged?: boolean;
    // Volumes mounted read-only: they and everything on them.
    readonly readOnly?: ReadonlyArray<string>;
  }) => {
    const files = new Set([
      ...(o.packaged === false ? [] : [appScript(o.execPath, o.platform)]),
      ...(o.files ?? []),
    ]);
    return installKind({
      platform: o.platform,
      env: o.env ?? {},
      execPath: o.execPath,
      exists: (f) => files.has(f),
      // As `realpath` reads a path: its links followed, its doubled and
      // trailing separators gone.
      realpath: (f) => {
        let real = path.posix.normalize(f).replace(/(.)\/+$/, "$1");
        for (const [from, to] of Object.entries(o.links ?? {}))
          if (real === from || real.startsWith(`${from}/`)) real = to + real.slice(from.length);
        return real;
      },
      readOnly: (f) => (o.readOnly ?? []).some((v) => f === v || f.startsWith(`${v}/`)),
    });
  };
  it.each<[string, Parameters<typeof kindOf>[0], Install]>([
    [
      "Windows' installer, by its uninstaller beside the app",
      {
        platform: "win32",
        execPath: win,
        files: ["C:\\Users\\Jo\\AppData\\Local\\Programs\\arroxy-app\\Uninstall Arroxy.exe"],
      },
      { kind: "installer", winget: false },
    ],
    [
      "WinGet's install, by the installer's WinGet marker beside the app",
      {
        platform: "win32",
        execPath: win,
        files: [
          "C:\\Users\\Jo\\AppData\\Local\\Programs\\arroxy-app\\Uninstall Arroxy.exe",
          "C:\\Users\\Jo\\AppData\\Local\\Programs\\arroxy-app\\installed-by-winget",
        ],
      },
      { kind: "installer", winget: true },
    ],
    [
      "Windows' portable, by the file the user ran",
      {
        platform: "win32",
        execPath: winTemp,
        env: { PORTABLE_EXECUTABLE_FILE: "D:\\Apps\\Arroxy-win-x64-Portable.exe" },
      },
      { kind: "portable", file: "D:\\Apps\\Arroxy-win-x64-Portable.exe" },
    ],
    [
      "Scoop's portable, in Scoop's folder for Arroxy",
      {
        platform: "win32",
        execPath: winTemp,
        env: {
          PORTABLE_EXECUTABLE_FILE:
            "C:\\Users\\Jo\\scoop\\apps\\arroxy\\current\\Arroxy-win-x64-Portable.exe",
        },
      },
      {
        kind: "scoop",
        file: "C:\\Users\\Jo\\scoop\\apps\\arroxy\\current\\Arroxy-win-x64-Portable.exe",
      },
    ],
    [
      "Scoop's portable installed for every user",
      {
        platform: "win32",
        execPath: winTemp,
        env: {
          PORTABLE_EXECUTABLE_FILE:
            "C:\\ProgramData\\scoop\\apps\\arroxy\\0.9.0\\Arroxy-win-x64-Portable.exe",
        },
      },
      {
        kind: "scoop",
        file: "C:\\ProgramData\\scoop\\apps\\arroxy\\0.9.0\\Arroxy-win-x64-Portable.exe",
      },
    ],
    [
      "a portable in Scoop's folder for another app",
      {
        platform: "win32",
        execPath: winTemp,
        env: {
          PORTABLE_EXECUTABLE_FILE: "C:\\Users\\Jo\\scoop\\apps\\arroxy-old\\current\\Arroxy.exe",
        },
      },
      {
        kind: "portable",
        file: "C:\\Users\\Jo\\scoop\\apps\\arroxy-old\\current\\Arroxy.exe",
      },
    ],
    [
      "the AppImage, by the file the runtime names",
      {
        platform: "linux",
        execPath: "/tmp/.mount_ArroxyAb12Cd/arroxy-app",
        env: {
          APPIMAGE: "/home/jo/Apps/Arroxy-linux-x64.AppImage",
          APPDIR: "/tmp/.mount_ArroxyAb12Cd",
        },
      },
      { kind: "appimage", file: "/home/jo/Apps/Arroxy-linux-x64.AppImage" },
    ],
    [
      "the AppImage unpacked by its runtime's extract-and-run",
      {
        platform: "linux",
        execPath: "/tmp/appimage_extracted_0cc175b9c0f1b6a831c399e269772661/arroxy-app",
        env: {
          APPIMAGE: "/home/jo/Apps/Arroxy-linux-x64.AppImage",
          APPDIR: "/tmp/appimage_extracted_0cc175b9c0f1b6a831c399e269772661",
        },
      },
      { kind: "appimage", file: "/home/jo/Apps/Arroxy-linux-x64.AppImage" },
    ],
    // The runtime builds `APPDIR` from `TMPDIR` as given.
    [
      "the AppImage under a TMPDIR with a trailing separator",
      {
        platform: "linux",
        execPath: "/tmp/.mount_ArroxyAb12Cd/arroxy-app",
        env: { APPIMAGE: "/home/jo/Arroxy.AppImage", APPDIR: "/tmp//.mount_ArroxyAb12Cd" },
      },
      { kind: "appimage", file: "/home/jo/Arroxy.AppImage" },
    ],
    [
      "the AppImage under a linked TMPDIR",
      {
        platform: "linux",
        execPath: "/data/tmp/.mount_ArroxyAb12Cd/arroxy-app",
        env: { APPIMAGE: "/home/jo/Arroxy.AppImage", APPDIR: "/tmp/.mount_ArroxyAb12Cd" },
        links: { "/tmp": "/data/tmp" },
      },
      { kind: "appimage", file: "/home/jo/Arroxy.AppImage" },
    ],
    [
      "the AppImage whose APPDIR ends in a separator",
      {
        platform: "linux",
        execPath: "/tmp/.mount_ArroxyAb12Cd/arroxy-app",
        env: { APPIMAGE: "/home/jo/Arroxy.AppImage", APPDIR: "/tmp/.mount_ArroxyAb12Cd/" },
      },
      { kind: "appimage", file: "/home/jo/Arroxy.AppImage" },
    ],
    [
      "the Flatpak",
      { platform: "linux", execPath: "/app/arroxy/arroxy-app", files: ["/.flatpak-info"] },
      { kind: "flatpak" },
    ],
    ["the Snap", { platform: "linux", execPath: "/snap/arroxy/12/arroxy-app" }, { kind: "snap" }],
    [
      "a tar.gz started from a terminal another AppImage runs",
      {
        platform: "linux",
        execPath: `${linux}.bin`,
        env: {
          APPIMAGE: "/home/jo/Apps/Terminal.AppImage",
          APPDIR: "/tmp/.mount_TerminZz99Yy",
        },
      },
      { kind: "tarball", file: linux },
    ],
    [
      "a tar.gz started from a sandboxed terminal's variables",
      {
        platform: "linux",
        execPath: `${linux}.bin`,
        env: { FLATPAK_ID: "com.visualstudio.code", SNAP: "/snap/code/12" },
      },
      { kind: "tarball", file: linux },
    ],
    [
      "Windows' installer started by another app's portable launcher",
      {
        platform: "win32",
        execPath: win,
        env: { PORTABLE_EXECUTABLE_FILE: "D:\\Apps\\Other-Portable.exe" },
        files: ["C:\\Users\\Jo\\AppData\\Local\\Programs\\arroxy-app\\Uninstall Arroxy.exe"],
      },
      { kind: "installer", winget: false },
    ],
    // Its launcher (`arroxy-app`), which the user starts, starts the binary
    // beside it; a tar.gz from before the launcher has the binary alone.
    [
      "Linux's unpacked tar.gz, by its launcher",
      { platform: "linux", execPath: `${linux}.bin` },
      { kind: "tarball", file: linux },
    ],
    [
      "Linux's unpacked tar.gz from before its launcher",
      { platform: "linux", execPath: linux },
      { kind: "tarball", file: linux },
    ],
    [
      "a Mac app moved out of its disk image",
      { platform: "darwin", execPath: mac },
      { kind: "mac_app", homebrew: false },
    ],
    [
      "a Mac app Homebrew's cask installed on Apple silicon",
      { platform: "darwin", execPath: mac, files: ["/opt/homebrew/Caskroom/arroxy"] },
      { kind: "mac_app", homebrew: true },
    ],
    [
      "a Mac app Homebrew's cask installed on Intel",
      { platform: "darwin", execPath: mac, files: ["/usr/local/Caskroom/arroxy"] },
      { kind: "mac_app", homebrew: true },
    ],
    [
      "a Mac app still on its disk image",
      {
        platform: "darwin",
        execPath: "/Volumes/Arroxy 1.2.0-arm64/Arroxy.app/Contents/MacOS/Arroxy",
        readOnly: ["/Volumes/Arroxy 1.2.0-arm64"],
      },
      { kind: "mac_not_moved" },
    ],
    [
      "a Mac app in a folder on its disk image",
      {
        platform: "darwin",
        execPath: "/Volumes/Arroxy/Apps/Arroxy.app/Contents/MacOS/Arroxy",
        readOnly: ["/Volumes/Arroxy"],
      },
      { kind: "mac_not_moved" },
    ],
    [
      "a Mac app copied to the root of an external drive",
      { platform: "darwin", execPath: "/Volumes/Backup/Arroxy.app/Contents/MacOS/Arroxy" },
      { kind: "mac_app", homebrew: false },
    ],
    [
      "a Mac app Gatekeeper translocated",
      {
        platform: "darwin",
        execPath:
          "/private/var/folders/x/T/AppTranslocation/0A1B/d/Arroxy.app/Contents/MacOS/Arroxy",
      },
      { kind: "mac_not_moved" },
    ],
    [
      "a checkout's daemon on Electron's own app",
      {
        platform: "darwin",
        execPath: "/w/arroxy/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron",
        packaged: false,
      },
      { kind: "none" },
    ],
    [
      "the black-box suite's daemon on Node in a Flatpak sandbox",
      {
        platform: "linux",
        execPath: "/usr/bin/node",
        files: ["/.flatpak-info"],
        packaged: false,
      },
      { kind: "none" },
    ],
    // The portable is the one kind its launcher's variable alone tells:
    // only a Windows build no package put there, which Arroxy doesn't ship,
    // reads as the portable of whatever launcher started it.
    [
      "a Windows build no package put there, started by another app's portable launcher",
      {
        platform: "win32",
        execPath: win,
        env: { PORTABLE_EXECUTABLE_FILE: "D:\\Apps\\Other-Portable.exe" },
      },
      { kind: "portable", file: "D:\\Apps\\Other-Portable.exe" },
    ],
    [
      "a Windows build neither an installer nor the portable launcher put there",
      { platform: "win32", execPath: win },
      { kind: "none" },
    ],
  ])("knows %s", (_, facts, want) => {
    expect(kindOf(facts)).toEqual(want);
  });
});

describe("whether a file can be replaced where it lies", () => {
  it("is its folder's write access: yes in the user's own, no in one that isn't there", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-replace-"));
    try {
      expect(canReplaceFile(path.join(dir, "Arroxy.AppImage"))).toBe(true);
      expect(canReplaceFile(path.join(dir, "gone", "Arroxy.AppImage"))).toBe(false);
    } finally {
      fs.rmSync(dir, { recursive: true });
    }
  });
});
