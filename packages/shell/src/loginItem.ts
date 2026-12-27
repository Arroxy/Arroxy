// Start at login: the core's `start_at_login` setting, which the app applies
// to the OS on each change and checks at each start (ARCHITECTURE.md, Daemon,
// "Start at login applies").  Windows keeps it as a login item and macOS as a
// launch agent of the bundle's, which main.ts sets through Electron; Linux as
// an XDG autostart entry, written here.  Node only, so tests run it with a
// config folder of their own.

import { execFile } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { HIDDEN } from "@arroxy/client/node/connect";
import {
  installKind,
  type LoginUnsupported,
  loginUnsupported,
  thisComputer,
} from "@arroxy/os/installKind";
import type { LoginOff } from "@arroxy/client/bridge";
import { APP_ID, LOGIN_AGENT, PRODUCT_NAME } from "./identity.ts";

/**
 * How a login starts this app, hidden in the tray: the OS's login item
 * (`path` already quoted for Windows' Run key, which Electron writes as
 * given; on macOS the bundle's launch agent `LOGIN_AGENT`), an XDG
 * autostart entry's Exec line, or none where a login can't start this app
 * again, with why (`loginUnsupported`).
 */
export type LoginItem =
  | { readonly _tag: "none"; readonly reason: LoginUnsupported }
  | {
      readonly _tag: "item";
      readonly path?: string;
      readonly args: ReadonlyArray<string>;
      readonly agent?: string;
    }
  | { readonly _tag: "autostart"; readonly exec: string };

export const loginItem = (h: {
  readonly packaged: boolean;
  readonly execPath: string;
  readonly env: NodeJS.ProcessEnv;
  readonly platform: NodeJS.Platform;
  readonly ownDataFolder: boolean;
  // Whether a file exists: the OS's answer unless a test gives one.
  readonly exists?: (file: string) => boolean;
  // Whether a folder is on a read-only volume: the OS's answer unless a
  // test gives one.
  readonly readOnly?: (folder: string) => boolean;
}): LoginItem => {
  const install = installKind({
    ...thisComputer,
    ...h,
    exists: h.exists ?? thisComputer.exists,
    readOnly: h.readOnly ?? thisComputer.readOnly,
  });
  const reason = loginUnsupported({ ...h, install });
  if (reason !== undefined) return { _tag: "none", reason };
  // The agent passes `--hidden` itself (`LOGIN_AGENT`).
  if (h.platform === "darwin") return { _tag: "item", args: [], agent: LOGIN_AGENT };
  // A portable build and an AppImage start as the file the user has, never
  // the copy that runs.
  const exe = "file" in install ? install.file : h.execPath;
  if (h.platform === "win32") return { _tag: "item", path: `"${exe}"`, args: [HIDDEN] };
  return { _tag: "autostart", exec: [exe, HIDDEN].map(execWord).join(" ") };
};

/** The OS's login items, as Electron's `app` keeps them on macOS and Windows. */
export interface LoginItems {
  readonly get: (of: LoginItemOf) => {
    readonly openAtLogin: boolean;
    readonly status?: string;
  };
  readonly set: (
    s: LoginItemOf & { readonly openAtLogin: boolean; readonly enabled?: boolean },
  ) => void;
}
/** One of them: by default the app itself, on Windows as `path` with `args`. */
type LoginItemOf = {
  readonly type?: "agentService";
  readonly serviceName?: string;
  readonly path?: string;
  readonly args?: Array<string>;
};

/**
 * Turns `item` on or off in the OS's login items.  Unless the setting was just
 * `turnedOn`, one the user switched off in the system stays off: one already
 * there is left alone, since setting it again clears that on Windows, and a
 * macOS agent isn't added beside an earlier Arroxy's item, the app itself,
 * that was switched off.  Otherwise the agent, once macOS has it on, replaces
 * that item, so a login starts the app once.  An agent switched off in System
 * Settings can be turned on only there.  `off`: Windows has the item's name
 * switched off (`startupOff`), which it keeps whatever program the item
 * starts, so one written anew for another path is written as switched off.
 */
export const applyLoginItem = (
  item: Extract<LoginItem, { _tag: "item" }>,
  on: boolean,
  turnedOn: boolean,
  items: LoginItems,
  off = false,
) => {
  const kept = on && !turnedOn;
  if (item.agent === undefined) {
    const own = { ...(item.path === undefined ? {} : { path: item.path }), args: [...item.args] };
    if (kept && items.get(own).openAtLogin) return;
    return items.set({ openAtLogin: on, ...own, ...(kept && off ? { enabled: false } : {}) });
  }
  const agent = { type: "agentService", serviceName: item.agent } as const;
  // Never added, macOS says either of one.
  const added = (of: LoginItemOf) =>
    !["not-registered", "not-found"].includes(items.get(of).status ?? "not-found");
  if (!on) {
    for (const own of [{}, agent]) if (added(own)) items.set({ openAtLogin: false, ...own });
    return;
  }
  if (kept && items.get({}).status === "requires-approval") return;
  if (!kept || !added(agent)) items.set({ openAtLogin: true, ...agent });
  if (added({}) && items.get(agent).status === "enabled") items.set({ openAtLogin: false });
};

/**
 * A word of a desktop entry's Exec line: quoted, with `"`, `` ` ``, `$` and
 * `\` escaped inside the quotes, then a string value's escape of each
 * backslash, and `%` doubled so no field code reads it.
 */
export const execWord = (w: string) =>
  `"${w.replace(/["`$\\]/g, "\\$&")}"`.replace(/\\/g, "\\\\").replace(/%/g, "%%");

/**
 * Windows' login item: the value `RUN_VALUE` of the key `RUN_KEY` under
 * HKEY_CURRENT_USER, as Electron's `setLoginItemSettings` (main.ts) writes
 * it, naming it by default for the app's AppUserModelId (Electron's docs,
 * `app.setLoginItemSettings`, `name`), which main.ts sets to `APP_ID`.
 */
export const RUN_KEY = "Software\\Microsoft\\Windows\\CurrentVersion\\Run";
export const RUN_VALUE = APP_ID;

// Where Task Manager and Settings keep whether an entry of `RUN_KEY` runs, a
// binary value under the entry's name; none is one nobody switched off.
const APPROVED_KEY =
  "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run";
/**
 * What `reg query` prints of whether Windows runs the app's login item;
 * undefined where it has no such value, or not on Windows.
 */
export const readStartupApproval = (platform: NodeJS.Platform, systemRoot = "C:\\Windows") =>
  platform !== "win32"
    ? Promise.resolve(undefined)
    : new Promise<string | undefined>((resolve) =>
        execFile(
          path.win32.join(systemRoot, "System32", "reg.exe"),
          ["query", APPROVED_KEY, "/v", RUN_VALUE],
          { timeout: 2000, windowsHide: true },
          (e, out) => resolve(e === null ? out : undefined),
        ),
      );
// Its first byte is odd for one switched off (03, 07) and even for one that
// runs (02, 06), of which Electron's own answer takes 06 for switched off.
export const startupOff = (approval: string | undefined) => {
  const first = /REG_BINARY\s+([0-9A-F]{2})/i.exec(approval ?? "")?.[1];
  return first !== undefined && parseInt(first, 16) % 2 === 1;
};

/** The XDG autostart entry `linuxAutostart` writes in `configHome`. */
export const autostartFile = (configHome: string) =>
  path.join(configHome, "autostart", `${APP_ID}.desktop`);

const readOrNone = (file: string) => {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return undefined;
  }
};

/**
 * Writes `exec` as `<APP_ID>.desktop` in `configHome`'s `autostart` folder,
 * which runs it when the user logs in, or removes the entry.  Unless the
 * setting was just `turnedOn`, an entry the user switched off in the desktop's
 * own startup settings stays off: one marked off there gets only its Exec line
 * renewed, and one removed there, as GNOME's Tweaks does, isn't written again.
 * `written` is the app's own file that names the entry it wrote and the
 * computer, so a data folder brought from elsewhere counts for none here;
 * scripts/install.sh removes it with the entry.
 */
export const linuxAutostart = (
  configHome: string,
  exec: string | undefined,
  how: { readonly turnedOn: boolean; readonly written: string },
) => {
  const file = autostartFile(configHome);
  if (exec === undefined) {
    fs.rmSync(file, { force: true });
    return fs.rmSync(how.written, { force: true });
  }
  const here = `${file}\n${readOrNone("/etc/machine-id") ?? ""}`;
  if (!how.turnedOn) {
    const now = readOrNone(file);
    if (now === undefined && readOrNone(how.written) === here) return;
    const names = now !== undefined && /^Exec=/m.test(now);
    if (names) {
      const renewed = now.replace(/^Exec=.*$/m, () => `Exec=${exec}`);
      if (renewed !== now) fs.writeFileSync(file, renewed);
    }
    // One that names no program may still say it is off.
    if (names || (now !== undefined && /^Hidden=true\s*$/m.test(now)))
      return fs.writeFileSync(how.written, here);
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(
    file,
    [
      "[Desktop Entry]",
      "Type=Application",
      `Name=${PRODUCT_NAME}`,
      `Exec=${exec}`,
      "X-GNOME-Autostart-enabled=true",
      "",
    ].join("\n"),
  );
  fs.writeFileSync(how.written, here);
};

/**
 * Whether the person switched `item`, which the app turned on, off in the
 * system, and where it goes on again.  `startupApproval`: what
 * `readStartupApproval` answered on Windows.  An entry the desktop's settings
 * removed counts too, since the app doesn't write it again by itself; a
 * system that doesn't say counts as on.
 */
export const loginSwitchedOff = (
  item: LoginItem,
  items: Pick<LoginItems, "get">,
  configHome: string,
  startupApproval: string | undefined,
): LoginOff | undefined => {
  if (item._tag === "none") return undefined;
  if (item._tag === "autostart") {
    const now = readOrNone(autostartFile(configHome));
    const off = /^(Hidden=true|X-GNOME-Autostart-enabled=false)\s*$/m;
    return now === undefined || off.test(now) ? "setting" : undefined;
  }
  if (item.agent === undefined) {
    const own = { ...(item.path === undefined ? {} : { path: item.path }), args: [...item.args] };
    return items.get(own).openAtLogin && startupOff(startupApproval) ? "setting" : undefined;
  }
  const agent = items.get({ type: "agentService", serviceName: item.agent }).status;
  if (agent === "enabled") return undefined;
  if (agent === "requires-approval") return "system";
  // An earlier Arroxy's item, the app itself, which the agent replaces once
  // the setting is turned on again (`applyLoginItem`).
  return items.get({}).status === "requires-approval" ? "setting" : undefined;
};

/** The XDG config folder: `XDG_CONFIG_HOME` when absolute, else `~/.config`. */
export const configHome = (env: NodeJS.ProcessEnv, home: string) => {
  const xdg = env["XDG_CONFIG_HOME"];
  return xdg !== undefined && path.isAbsolute(xdg) ? xdg : path.join(home, ".config");
};

// `lsappinfo`'s answer to `args`, or undefined where it gives none.  By its
// full path, so no folder on the PATH stands in for it.  Its usual answer takes
// some 20 ms; in the first seconds after a login, the very start it is asked
// about, the two it is asked took 8 s together on macOS 27.
const lsappinfo = (args: ReadonlyArray<string>) =>
  new Promise<string | undefined>((resolve) =>
    execFile("/usr/bin/lsappinfo", args, { timeout: 20_000 }, (e, out) =>
      resolve(e === null ? out : undefined),
    ),
  );

/**
 * Whether macOS's loginwindow launched process `pid`, as it launches a login
 * item and an app it reopens at login: LaunchServices records the app that
 * asked for each launch (`lsappinfo`'s `LSParentASN`), and a person's open
 * from Finder, the Dock or `open` records another or none.  Electron's
 * `wasOpenedAtLogin` reads the launch's Apple event instead, which the
 * main-app login item it registered in earlier versions carried at only some
 * logins.  False when `lsappinfo` doesn't answer, so the window shows.
 */
export const launchedByLoginWindow = async (
  pid: number,
  ask: (args: ReadonlyArray<string>) => Promise<string | undefined> = lsappinfo,
): Promise<boolean> => {
  const parent = /"LSParentASN"=(ASN:0x[0-9a-f]+-0x[0-9a-f]+:)/i.exec(
    (await ask(["info", "-long", String(pid)])) ?? "",
  )?.[1];
  if (parent === undefined) return false;
  const app = await ask(["info", "-only", "bundleID", parent]);
  return /\bbundleID="com\.apple\.loginwindow"/.test(app ?? "");
};
