// Start at login: how a login starts the app on each OS, and the Linux
// autostart entry, in a config folder of the test's own.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, expect, it } from "vitest";
import { launchedByLoginWindow, linuxAutostart, loginItem } from "../src/loginItem.ts";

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
    name: "the installed Mac app",
    h: { platform: "darwin", execPath: "/Applications/Arroxy.app/Contents/MacOS/Arroxy" },
    is: { _tag: "item", args: [] },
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
