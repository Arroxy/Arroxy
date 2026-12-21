// The Linux desktop session a client opens the app in when its own
// environment has no display, as an agent host's MCP server has: hosts built
// on the MCP SDK start it with only HOME, LOGNAME, PATH, SHELL, TERM and USER,
// and the app, given no display, ends at once.

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { displayVariables } from "@arroxy/os/environment";

type Env = { readonly [name: string]: string | undefined };

// What places a program in the desktop session: its display, as the core
// opens files on it (`displayVariables`: X11's or Wayland's, X11's cookie
// file, which GDM keeps in the runtime folder, and which of X11 or Wayland it
// is, by which Electron picks its display), the runtime folder and its session
// bus.  The package install harness takes the same list
// (packages/shell/package/install.ts, SESSION): a change here belongs there.
const SESSION = [...displayVariables, "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS"];

const hasDisplay = (env: Env) =>
  (env["DISPLAY"] ?? "") !== "" || (env["WAYLAND_DISPLAY"] ?? "") !== "";

/**
 * The environment the app opens with on Linux, given `env`, the caller's, and
 * `manager`, what `systemctl --user show-environment` printed (`undefined`
 * when the user's systemd manager couldn't be reached).  A caller with a
 * display is left as it is, and so is one when the manager has none either.
 * Otherwise the desktop session's variables come from the manager as a set,
 * those it lacks dropped, since the caller's describe a session with no
 * display: an SSH session's `XDG_SESSION_TYPE=tty` would have Electron take
 * X11, which a Flatpak on a Wayland session isn't given.  Every other variable
 * the caller lacks comes from the manager too, which is what the desktop
 * starts its apps with, so the app gets the session's language and desktop as
 * when the user opens it; the caller's own values win.  `display` says
 * whether the result has one; without it the app can't open.
 */
export const launchEnvironment = (
  env: Env,
  manager: string | undefined,
): { readonly env: Env; readonly display: boolean } => {
  if (hasDisplay(env)) return { env, display: true };
  const desktop = parseEnvironment(manager ?? "");
  if (!hasDisplay(desktop)) return { env, display: false };
  const filled: { [name: string]: string | undefined } = { ...desktop, ...env };
  for (const name of SESSION) filled[name] = desktop[name];
  for (const name of SESSION) if (filled[name] === undefined) delete filled[name];
  return { env: filled, display: true };
};

/**
 * The variables of `show-environment`'s output: one `NAME=value` a line, the
 * value quoted as `$'…'` where a shell needs it, with C's escapes and octal
 * bytes (systemctl(1); systemd's `shell_maybe_quote`).  A line it can't read
 * is skipped.
 */
const parseEnvironment = (text: string): { [name: string]: string } => {
  const vars: { [name: string]: string } = {};
  for (const line of text.split("\n")) {
    const m = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
    if (m === null) continue;
    const value = m[2]!;
    if (!value.startsWith("$'")) vars[m[1]!] = value;
    else {
      const unquoted = ansiC(value);
      if (unquoted !== undefined) vars[m[1]!] = unquoted;
    }
  }
  return vars;
};

const ESCAPES: { readonly [c: string]: number } = {
  a: 7,
  b: 8,
  f: 12,
  n: 10,
  r: 13,
  t: 9,
  v: 11,
  "\\": 92,
  '"': 34,
  "'": 39,
};

// A `$'…'` word's value, decoded as bytes so octal escapes of a multibyte
// character join up; `undefined` when it isn't one whole word.
const ansiC = (word: string): string | undefined => {
  const bytes: Array<number> = [];
  const body = word.slice(2);
  for (let i = 0; i < body.length; i++) {
    const c = body[i]!;
    if (c === "'") return i === body.length - 1 ? Buffer.from(bytes).toString("utf8") : undefined;
    if (c !== "\\") {
      bytes.push(...Buffer.from(c, "utf8"));
      continue;
    }
    const octal = /^[0-7]{1,3}/.exec(body.slice(i + 1))?.[0];
    if (octal !== undefined) {
      bytes.push(parseInt(octal, 8) & 0xff);
      i += octal.length;
      continue;
    }
    const escaped = ESCAPES[body[i + 1] ?? ""];
    if (escaped === undefined) return undefined;
    bytes.push(escaped);
    i++;
  }
  return undefined;
};

/**
 * `launchEnvironment` of `env` and the user's systemd manager, which is asked
 * only when `env` has no display.
 */
export const desktopEnvironment = (env: Env): { readonly env: Env; readonly display: boolean } =>
  launchEnvironment(env, hasDisplay(env) ? undefined : managerEnvironment(env));

// What the user's systemd manager prints for `show-environment`, reached at
// the runtime folder of `env` or else the user's own, as an SSH session or a
// stripped environment would lack it; `undefined` when it can't be reached.
const managerEnvironment = (env: Env): string | undefined => {
  // On the caller's PATH, as NixOS keeps it outside /usr/bin and /bin.
  const systemctl = [...(env["PATH"] ?? "").split(":").filter((d) => d !== ""), "/usr/bin", "/bin"]
    .map((d) => path.join(d, "systemctl"))
    .find((p) => fs.existsSync(p));
  const uid = process.getuid?.();
  if (systemctl === undefined || uid === undefined) return undefined;
  try {
    return execFileSync(systemctl, ["--user", "--no-pager", "show-environment"], {
      env: { ...env, XDG_RUNTIME_DIR: env["XDG_RUNTIME_DIR"] || `/run/user/${uid}` },
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 5000,
    });
  } catch {
    return undefined;
  }
};
