// The desktop app's Install for a tool whose Arroxy build can't be set up
// or run: the core names the command that installs the user's own
// with a package manager, and this opens a visible terminal that runs it at
// once.  The user watches every line and answers any password, admin or
// licence prompt there, the click being the consent; the terminal stays
// open after the command ends, at the user's own shell, so its result can
// be read.  Nothing waits for Enter, and nothing needs macOS Accessibility
// or Automation.  The core then finds the installed tool and offers it.
//
// The page names only the tool.  The command is the one the queue record,
// watched by the shell's own session, offers as `install_tool` on its
// notice about that tool: that session is on the core's computer,
// which is where the command belongs, and no page can have the shell run a
// line of its own.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { osProgram } from "@arroxy/os/processes";
import { spawn } from "@arroxy/os/spawn";

/**
 * The command the queue record offers to install `tool`, on its notice
 * about that tool, if it offers one.
 */
export const installCommandOf = (
  queue: Readonly<Record<string, unknown>> | undefined,
  tool: unknown,
): string | undefined => {
  const notices = queue?.["notices"];
  if (typeof tool !== "string" || !Array.isArray(notices)) return undefined;
  for (const n of notices as ReadonlyArray<Record<string, unknown> | null>) {
    const actions = n?.["actions"];
    if (n?.["tool"] !== tool || !Array.isArray(actions)) continue;
    for (const a of actions as ReadonlyArray<Record<string, unknown> | null>) {
      const params = a?.["params"] as Record<string, unknown> | undefined;
      if (a?.["code"] === "install_tool" && params?.["tool"] === tool) {
        const command = params["command"];
        if (typeof command === "string" && command !== "") return command;
      }
    }
  }
  return undefined;
};

/**
 * A program to start, and what it is given; `waits`: one that hands the
 * script on and exits, whose exit code says whether it did.
 */
export interface Launch {
  readonly file: string;
  readonly args: ReadonlyArray<string>;
  readonly waits?: boolean;
}

// POSIX quoting, for the line the script prints before it runs it.
const quoted = (s: string) => `'${s.replaceAll("'", "'\\''")}'`;

// The script a terminal runs on macOS and Linux: it removes itself, shows
// the command as typed, runs it, then hands the window to the user's
// shell, so a terminal that closes when its program ends stays open.
const posixScript = (command: string): string =>
  [
    "#!/bin/sh",
    'rm -f "$0"; rmdir "${0%/*}" 2>/dev/null',
    `printf '%s\\n' ${quoted(`$ ${command}`)}`,
    command,
    'exec "${SHELL:-/bin/sh}"',
    "",
  ].join("\n");

// The PowerShell the Windows terminal runs: the command as typed, then the
// command.  The first is a bare string, which PowerShell prints: it may take
// half a minute to find `Write-Host` (`dotNetOnly`, os/processes.ts).  Its
// single quote also ends at a curly one.
const powershellScript = (command: string): string =>
  `'> ${command.replace(/['‘’‚‛]/g, "$&$&")}'\n${command}\n`;

// Linux's terminals, the user's default first: xdg-terminal-exec (the
// freedesktop proposal) and Debian's x-terminal-emulator, then each
// desktop's own.  Each takes the words after its "run this" option, or
// all its words, as the program and its arguments (their manuals; Debian
// policy holds x-terminal-emulator's `-e` to xterm's).  The script goes to
// `/bin/sh`, so a temporary folder mounted noexec still runs it.
const linuxTerminals: ReadonlyArray<readonly [string, ReadonlyArray<string>]> = [
  ["xdg-terminal-exec", []],
  ["x-terminal-emulator", ["-e"]],
  ["ptyxis", ["--"]],
  ["gnome-terminal", ["--"]],
  ["kgx", ["--"]],
  ["konsole", ["-e"]],
  ["xfce4-terminal", ["-x"]],
  ["mate-terminal", ["-x"]],
  ["tilix", ["-e"]],
  ["alacritty", ["-e"]],
  ["kitty", []],
  ["foot", []],
  ["xterm", ["-e"]],
];

// Where `name` is among the PATH's folders, as an executable file.
const onPath = (
  name: string,
  env: { readonly [k: string]: string | undefined },
): string | undefined => {
  for (const dir of (env["PATH"] ?? "").split(path.delimiter)) {
    if (!path.isAbsolute(dir)) continue;
    const file = path.join(dir, name);
    try {
      fs.accessSync(file, fs.constants.X_OK);
      if (fs.statSync(file).isFile()) return file;
    } catch {
      // Not there, or not runnable.
    }
  }
  return undefined;
};

// The programs that may open a terminal running `command`, in the order to
// try them.  macOS: Terminal runs a `.command` file it is handed in a new
// window.  Windows: `start` opens PowerShell in a console of its own,
// which Windows 11 shows in the user's default terminal, and `-NoExit`
// keeps it open; the script goes encoded, past every quoting rule and the
// execution policy, which applies only to script files.
const launches = (host: TerminalHost, command: string, script: string): ReadonlyArray<Launch> => {
  if (host.platform === "darwin")
    return [{ file: "/usr/bin/open", args: ["-a", "Terminal", script], waits: true }];
  if (host.platform === "win32") {
    const encoded = Buffer.from(powershellScript(command), "utf16le").toString("base64");
    return [
      {
        file: host.env["ComSpec"] ?? "cmd.exe",
        args: [
          "/d",
          "/c",
          "start",
          "",
          osProgram("powershell"),
          "-NoExit",
          "-EncodedCommand",
          encoded,
        ],
      },
    ];
  }
  return linuxTerminals.flatMap(([name, run]) => {
    const file = onPath(name, host.env);
    return file === undefined ? [] : [{ file, args: [...run, "/bin/sh", script] }];
  });
};

/** What opening a terminal needs from the computer, faked in a test. */
export interface TerminalHost {
  readonly platform: NodeJS.Platform;
  readonly env: { readonly [k: string]: string | undefined };
  /** A new folder only this user can open, for the script. */
  readonly tmp: () => string;
  /** Starts `l` detached; answers whether it started (or, if it `waits`, succeeded). */
  readonly start: (l: Launch) => Promise<boolean>;
}

/**
 * Starts a visible terminal that runs `command` at once and stays open;
 * answers false, leaving no script behind, when no terminal program could
 * be started.  Started is all it can know: a terminal that starts and
 * then fails to show its window still answers true.
 */
export const openInstallTerminal = async (command: string, host: TerminalHost) => {
  let script = "";
  if (host.platform !== "win32") {
    script = path.join(host.tmp(), host.platform === "darwin" ? "install.command" : "install.sh");
    fs.writeFileSync(script, posixScript(command), { mode: 0o700, flag: "wx" });
  }
  for (const l of launches(host, command, script)) if (await host.start(l)) return true;
  if (script !== "") fs.rmSync(path.dirname(script), { recursive: true, force: true });
  return false;
};

/** This computer, for `openInstallTerminal`. */
export const thisComputer = (): TerminalHost => ({
  platform: process.platform,
  env: process.env,
  tmp: () => fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-install-")),
  start: (l) =>
    new Promise((resolve) => {
      // Hidden: only Windows' `cmd`, which `start` leaves at once; the
      // terminal it starts shows, in the home folder, where the user's own
      // terminal starts.
      const child = spawn(l.file, [...l.args], {
        cwd: os.homedir(),
        detached: true,
        stdio: "ignore",
        windowsHide: true,
      });
      child.once("error", () => resolve(false));
      if (l.waits === true) child.once("exit", (code) => resolve(code === 0));
      else
        child.once("spawn", () => {
          child.unref();
          resolve(true);
        });
    }),
});
