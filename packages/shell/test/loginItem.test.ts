// Start at login: how a login starts the app on each OS, and the Linux
// autostart entry, in a config folder of the test's own.

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, it, vi } from "vitest";
import {
  applyLoginItem,
  autostartFile,
  launchedByLoginWindow,
  linuxAutostart,
  loginItem,
  type LoginItems,
  loginSwitchedOff,
} from "../src/loginItem.ts";

const dirs: Array<string> = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

const installed = {
  packaged: true,
  execPath: "/opt/Arroxy/arroxy",
  env: {},
  platform: "linux",
  ownDataFolder: true,
  // A package's only file the test needs: the daemon's script in its app
  // folder, which `@arroxy/os/installKind` looks for; a row adds others.
  exists: (f: string) => /[\\/]app[\\/]dist[\\/]core\.js$/.test(f),
} as const;
const withFiles =
  (...files: ReadonlyArray<string>) =>
  (f: string) =>
    files.includes(f) || installed.exists(f);

it("turning start at login on writes an autostart entry whose Exec line starts the app in the tray, and off removes it", () => {
  const config = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy autostart "));
  dirs.push(config);
  const entry = path.join(config, "autostart", "com.arroxy.app.desktop");
  // As the AppImage runtime starts it: from its mount, which `APPDIR` names.
  const item = loginItem({
    ...installed,
    execPath: "/tmp/.mount_ArroxyAb12Cd/arroxy",
    env: { APPIMAGE: "/home/o'neil/100% \\ $1.AppImage", APPDIR: "/tmp/.mount_ArroxyAb12Cd" },
  });
  const written = path.join(config, "written");
  linuxAutostart(config, item._tag === "autostart" ? item.exec : "", { turnedOn: true, written });
  const text = fs.readFileSync(entry, "utf8");
  linuxAutostart(config, undefined, { turnedOn: false, written });
  // The Desktop Entry spec: `$` and `\` escaped inside the quotes, then
  // each backslash escaped again as a string value's, and `%` doubled.
  expect({
    exec: text.split("\n").find((l) => l.startsWith("Exec=")),
    removed: !fs.existsSync(entry),
  }).toEqual({
    exec: String.raw`Exec="/home/o'neil/100%% \\\\ \\$1.AppImage" "--hidden"`,
    removed: true,
  });
});

it.each([
  {
    name: "the Windows app, its path quoted for the Run key",
    h: { platform: "win32", execPath: "C:\\Users\\Jo Ann\\AppData\\Local\\Arroxy\\Arroxy.exe" },
    is: {
      _tag: "item",
      path: '"C:\\Users\\Jo Ann\\AppData\\Local\\Arroxy\\Arroxy.exe"',
      args: ["--hidden"],
    },
  },
  {
    name: "the installed Windows app, not the file of another app's portable launcher that started it",
    h: {
      platform: "win32",
      execPath: "C:\\Users\\Jo\\AppData\\Local\\Programs\\arroxy-app\\Arroxy.exe",
      env: { PORTABLE_EXECUTABLE_FILE: "D:\\Other-Portable.exe" },
      exists: withFiles(
        "C:\\Users\\Jo\\AppData\\Local\\Programs\\arroxy-app\\Uninstall Arroxy.exe",
      ),
    },
    is: {
      _tag: "item",
      path: '"C:\\Users\\Jo\\AppData\\Local\\Programs\\arroxy-app\\Arroxy.exe"',
      args: ["--hidden"],
    },
  },
  {
    name: "the unpacked app, not an AppImage whose terminal started it",
    h: {
      env: { APPIMAGE: "/home/jo/Terminal.AppImage", APPDIR: "/tmp/.mount_TerminZz99Yy" },
    },
    is: { _tag: "autostart", exec: '"/opt/Arroxy/arroxy" "--hidden"' },
  },
  // Which drops Chromium's sandbox where the system refuses it.
  {
    name: "the tar.gz's launcher, not the binary it starts",
    h: { execPath: "/opt/Arroxy/arroxy-app.bin" },
    is: { _tag: "autostart", exec: '"/opt/Arroxy/arroxy-app" "--hidden"' },
  },
  {
    name: "the portable file, not its unpacked copy",
    h: {
      platform: "win32",
      execPath: "C:\\Users\\a\\AppData\\Local\\Temp\\2x\\Arroxy.exe",
      env: { PORTABLE_EXECUTABLE_FILE: "D:\\Arroxy.exe" },
    },
    is: { _tag: "item", path: '"D:\\Arroxy.exe"', args: ["--hidden"] },
  },
  {
    name: "the installed Mac app, by its launch agent",
    h: { platform: "darwin", execPath: "/Applications/Arroxy.app/Contents/MacOS/Arroxy" },
    is: { _tag: "item", args: [], agent: "com.arroxy.app.login.plist" },
  },
  {
    name: "nothing from a Mac's disk image",
    h: {
      platform: "darwin",
      execPath: "/Volumes/Arroxy/Arroxy.app/Contents/MacOS/Arroxy",
      readOnly: (f: string) => /^\/Volumes\/Arroxy(\/|$)/.test(f),
    },
    is: { _tag: "none", reason: "not_moved" },
  },
  {
    name: "nothing where macOS translocated the app",
    h: {
      platform: "darwin",
      execPath: "/private/var/folders/x/AppTranslocation/1A/d/Arroxy.app/Contents/MacOS/Arroxy",
    },
    is: { _tag: "none", reason: "not_moved" },
  },
  {
    name: "nothing from a checkout",
    h: { packaged: false },
    is: { _tag: "none", reason: "checkout" },
  },
  {
    name: "nothing on another data folder than the user's own",
    h: { platform: "win32", execPath: "C:\\Arroxy\\Arroxy.exe", ownDataFolder: false },
    is: { _tag: "none", reason: "data_folder" },
  },
  {
    name: "nothing in a Flatpak",
    h: { execPath: "/app/arroxy/arroxy", exists: withFiles("/.flatpak-info") },
    is: { _tag: "none", reason: "sandboxed" },
  },
  {
    name: "nothing in a Snap",
    h: { execPath: "/snap/arroxy/1/arroxy" },
    is: { _tag: "none", reason: "sandboxed" },
  },
] as const)("a login starts $name", ({ h, is }) => {
  expect(loginItem({ ...installed, ...h })).toEqual(is);
});

// Bug: Arroxy started at login on macOS opened its window at about half the
// logins: Electron's `wasOpenedAtLogin` was false at those, though
// LaunchServices recorded loginwindow as the launch's parent at every one.
// Hand-written, modeled on `lsappinfo` 27.0 in a macOS 27 VM (2026-12-16):
// `info -long <pid>` lists `"LSParentASN"=…` only for a launch another app
// asked for, and `info -only bundleID <asn>` names that app.
it("tells a macOS launch by loginwindow, as a login's, from one a person made, and from one LaunchServices can't answer for", async () => {
  // The parent may follow other fields on its line, as `-long` prints it.
  const record = (parent?: string) =>
    [
      `"LSBundlePath"="/Applications/Arroxy.app"`,
      `"LSLaunchDoNotBringFrontmost"=true`,
      ...(parent === undefined ? [] : [` Arch=!!none  "LSParentASN"=${parent}`]),
    ].join("\n");
  // loginwindow's ASN differs from one boot to the next.
  const apps: Record<string, string> = {
    "ASN:0x0-0x3003:": "com.apple.loginwindow",
    "ASN:0x0-0x2002:": "com.apple.loginwindow",
    "ASN:0x0-0xf00f:": "com.apple.finder",
  };
  const asked = (parent?: string, answers = true) =>
    launchedByLoginWindow(713, async (args) => {
      if (!answers) return undefined;
      if (args.join(" ") === "info -long 713") return record(parent);
      const app = args[0] === "info" && args[1] === "-only" ? apps[args[3] ?? ""] : undefined;
      return app === undefined ? "" : `[ NULL ]  ${args[3]} \n    bundleID="${app}" \n`;
    });
  // A login: loginwindow asked for the launch.
  expect(await asked("ASN:0x0-0x3003:")).toBe(true);
  expect(await asked("ASN:0x0-0x2002:")).toBe(true);
  // A person's open: from Finder, or from `open`, which records no parent.
  expect(await asked("ASN:0x0-0xf00f:")).toBe(false);
  expect(await asked()).toBe(false);
  // No answer: the window shows.
  expect(await asked("ASN:0x0-0x3003:", false)).toBe(false);
});

// macOS runs the agent as it is registered too, with Arroxy already running,
// and at a login may be reopening Arroxy itself: opening it again would show
// its window or start a second one.
it.skipIf(process.platform === "win32")(
  "the Mac's launch agent runs the bundle's own program as Node, which opens that bundle hidden as an app again, also where it can't tell what runs, and nothing while that Arroxy runs or starts",
  () => {
    const pkg = (f: string) =>
      fs.readFileSync(fileURLToPath(new URL(`../package/${f}`, import.meta.url)), "utf8");
    const plist = pkg("login-agent.plist");
    const valueOf = (key: string) =>
      new RegExp(`<key>${key}</key>\\s*<string>([^<]*)<`).exec(plist)?.[1];
    const words = [...plist.matchAll(/<string>([^<]*)</g)].map((m) => m[1]!);
    const at = words.indexOf("-e");
    // Run on Node as on the bundle's program in Node mode, whose `execPath` is
    // its own.  `lsappinfo` names the app at `running`, as macOS 27 does, and `open`
    // writes down what it was asked.
    const opened = (running?: (bundle: string) => string) => {
      const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "login-agent-")));
      dirs.push(dir);
      const bundle = path.join(dir, "Arroxy.app");
      const program = path.join(bundle, valueOf("BundleProgram")!);
      fs.mkdirSync(path.join(bundle, "Contents/Resources"), { recursive: true });
      const tool = (name: string, text: string) => {
        fs.writeFileSync(path.join(dir, name), `#!/bin/sh\n${text}\n`, { mode: 0o755 });
        return JSON.stringify(path.join(dir, name));
      };
      const list = running === undefined ? "exit 1" : `echo '    bundle path="${running(bundle)}"'`;
      fs.writeFileSync(
        path.join(bundle, "Contents/Resources/login.cjs"),
        pkg("login.cjs")
          .replace('"/usr/bin/lsappinfo"', tool("lsappinfo", list))
          .replace(
            '"/usr/bin/open"',
            tool("open", `printf '%s\\n' "Node: $ELECTRON_RUN_AS_NODE" "$@" > '${dir}/asked'`),
          ),
      );
      execFileSync(
        process.execPath,
        ["-e", `process.execPath = ${JSON.stringify(program)}; ${words[at + 1]}`],
        {
          env: { ...process.env, ELECTRON_RUN_AS_NODE: valueOf("ELECTRON_RUN_AS_NODE") },
        },
      );
      const asked = path.join(dir, "asked");
      return fs.existsSync(asked)
        ? fs.readFileSync(asked, "utf8").replaceAll(bundle, "<bundle>").trim().split("\n")
        : [];
    };
    const asked = ["Node: ", "-g", "-j", "-a", "<bundle>", "--args", "--hidden"];
    expect({
      program: words[at - 1],
      asNode: valueOf("ELECTRON_RUN_AS_NODE"),
      running: opened((bundle) => bundle),
      another: opened(() => "/Users/a/Downloads/Arroxy.app"),
      untold: opened(),
    }).toEqual({
      program: valueOf("BundleProgram"),
      asNode: "1",
      running: [],
      another: asked,
      untold: asked,
    });
  },
);

// What an earlier Arroxy registered as the login item, the app itself,
// would start it a second time, and with its window.
it("a Mac's start at login goes through its launch agent alone, in place of the app's own login item an earlier Arroxy added once macOS has the agent on, and neither is turned on again at a start where System Settings has it switched off", () => {
  const item = loginItem({
    ...installed,
    platform: "darwin",
    execPath: "/Applications/Arroxy.app/Contents/MacOS/Arroxy",
  });
  if (item._tag !== "item") throw new Error("no login item");
  // What macOS holds after, from what it held before; `adds` is what it says
  // of an agent added to none.
  const after = (
    before: { app?: string; agent?: string },
    how: { on?: boolean; turnedOn?: boolean; adds?: string } = {},
  ) => {
    const now: Record<string, string | undefined> = { ...before };
    const of = (x: { readonly serviceName?: string }) => {
      if (x.serviceName === undefined) return "app";
      expect(x).toMatchObject({ type: "agentService", serviceName: "com.arroxy.app.login.plist" });
      return "agent";
    };
    applyLoginItem(item, how.on ?? true, how.turnedOn ?? false, {
      get: (x) => ({ openAtLogin: now[of(x)] === "enabled", status: now[of(x)] ?? "not-found" }),
      set: ({ openAtLogin, ...x }) => {
        if (openAtLogin) now[of(x)] ??= how.adds ?? "enabled";
        else delete now[of(x)];
      },
    });
    return now;
  };
  const off = "requires-approval";
  expect({
    first: after({}),
    upgraded: after({ app: "enabled" }),
    refused: after({ app: "enabled" }, { adds: off }),
    appOff: after({ app: off }),
    agentOff: after({ agent: off }),
    turnedOn: after({ app: off }, { turnedOn: true }),
    off: after({ app: "enabled", agent: "enabled" }, { on: false }),
  }).toEqual({
    first: { agent: "enabled" },
    upgraded: { agent: "enabled" },
    refused: { app: "enabled", agent: off },
    appOff: { app: off },
    agentOff: { agent: off },
    turnedOn: { agent: "enabled" },
    off: {},
  });
});

// The installed Arroxy takes the portable's place with a path of its own, so
// Windows has no item for it yet, only the name the person switched off.
it("start at login written anew on Windows, as by the installed Arroxy in the portable's place, stays switched off where the person switched it off, and comes on once they turn the setting on", () => {
  const item = loginItem({
    ...installed,
    platform: "win32",
    execPath: "C:\\Arroxy\\Arroxy.exe",
  });
  if (item._tag !== "item") throw new Error("no login item");
  const written = (turnedOn: boolean, off: boolean) => {
    const set = vi.fn<LoginItems["set"]>();
    applyLoginItem(item, true, turnedOn, { get: () => ({ openAtLogin: false }), set }, off);
    return set.mock.calls.map(([s]) => [s.openAtLogin, s.enabled ?? true]);
  };
  expect({
    off: written(false, true),
    on: written(false, false),
    turnedOn: written(true, true),
  }).toEqual({ off: [[true, false]], on: [[true, true]], turnedOn: [[true, true]] });
});

// Bug: Settings showed Start at login on, with no word on it, after the
// person had switched Arroxy off in the system.
it("says a login doesn't start Arroxy once it is switched off in the system, and where it goes on again: in System Settings alone, or by turning the setting off and on", () => {
  const config = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-login-off-"));
  dirs.push(config);
  const said = (
    h: object,
    get: LoginItems["get"] = () => ({ openAtLogin: false }),
    approval?: string,
  ) => loginSwitchedOff(loginItem({ ...installed, ...h }), { get }, config, approval);
  const mac = (app: string, agent: string) =>
    said(
      { platform: "darwin", execPath: "/Applications/Arroxy.app/Contents/MacOS/Arroxy" },
      (of) => {
        const status = of.serviceName === undefined ? app : agent;
        return { openAtLogin: status === "enabled", status };
      },
    );
  // Task Manager leaves the entry and marks it off beside it: hand-written, as
  // `reg query` prints such a value, whose later bytes say when.
  const windows = (first?: string) =>
    said(
      { platform: "win32", execPath: "C:\\Arroxy\\Arroxy.exe" },
      () => ({ openAtLogin: true }),
      first && `\r\n    com.arroxy.app    REG_BINARY    ${first}0000006BD1A5F0C5DA01\r\n`,
    );
  const linux = (how?: (entry: string) => string) => {
    const file = autostartFile(config);
    linuxAutostart(config, "arroxy", { turnedOn: true, written: path.join(config, "written") });
    if (how === undefined) fs.rmSync(file);
    else fs.writeFileSync(file, how(fs.readFileSync(file, "utf8")));
    return said({});
  };
  expect({
    mac: [mac("not-found", "enabled"), mac("not-found", "requires-approval")],
    olderMac: [mac("requires-approval", "not-registered"), mac("requires-approval", "enabled")],
    windows: [windows(), windows("02"), windows("06"), windows("03"), windows("07")],
    linux: [
      linux((e) => e),
      linux((e) => e.replace("enabled=true", "enabled=false")),
      linux((e) => `${e}Hidden=true\n`),
      linux(),
    ],
  }).toEqual({
    mac: [undefined, "system"],
    olderMac: ["setting", undefined],
    windows: [undefined, undefined, undefined, "setting", "setting"],
    linux: [undefined, "setting", "setting", "setting"],
  });
});
