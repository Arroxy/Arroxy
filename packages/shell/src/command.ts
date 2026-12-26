// **The app puts the `arroxy` command on the PATH, without asking,**
// wherever a new terminal finds no other `arroxy`, such as an installer's:
// a shim that runs the CLI on the app's binary in Node mode (on Windows a
// copy of the launcher the app ships, `launcher/launcher.cs`, whose side
// file names what it runs; elsewhere a shell script), only ever in a folder
// of the user's own (`~/.local/bin`, or `~/bin` when only it is on the
// PATH; on Windows Arroxy's own folder), joined to the PATH, where a new
// terminal's PATH lacks it, after its other entries: through lines of the
// app's own in the shell's startup file (zsh's in its `ZDOTDIR`, bash's,
// fish's in its XDG folder), or the user's PATH on Windows.  The startup
// file is edited in place, never one the user can't write or one that is a
// link, which a dotfile manager or a sync owns, and each start puts back
// lines something rewrote away.  Each start points an existing shim at the
// app again, so a moved app is found; only where there is none does a
// start look at the PATH, which means running the user's shell, and it
// adds nothing when that shell doesn't answer.  Settings shows whether a
// new terminal finds it, and Remove, which deletes the shim and the app's
// lines; after it no start adds them back until the user's Install.  Only
// an app on this user's own data folder has one, never the portable build,
// an AppImage, a Flatpak or Snap, a checkout or an app still in its disk
// image; an AppImage started under the name `arroxy`, as old Arroxy's
// install script linked it in `~/.local/bin`, runs the CLI instead of the
// app (`appImageCommand.ts`).  Why: every user gets the command with no
// step, with a way to see and undo it; a shared folder such as Homebrew's
// would break other users' commands and block a package's own; an
// installer's command is never shadowed; a `.cmd` shim splits a link at
// `&` from PowerShell, can't be started by bare name from Node or Python,
// and asks "Terminate batch job" on Ctrl+C; and replacing a startup file by
// renaming over it turns a link into a copy and drops its owner and mode.
//
// A package may put the command on the PATH itself: the Windows installer
// runs this module's start (`installCommand.ts`), and the Homebrew cask
// links the macOS bundle's own command (package/arroxy.sh) into its bin
// folder, which Settings shows as this Arroxy's, added and taken away by
// its package.
//
// Node only: tests run it on plain Node, with folders and a PATH of their
// own.

import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type {
  AgentHost,
  CommandState,
  CommandUnsupported as Unsupported,
} from "@arroxy/client/bridge";
import { userDataFolder } from "@arroxy/os/dataFolder";
import {
  type HostCommand,
  hostApps,
  hostCommand,
  hostConfig,
  hostLine,
  hostPrompt,
} from "@arroxy/os/hostCommand";
import { type Install, installKind, thisComputer } from "@arroxy/os/installKind";
import { dotNetOnly, osProgram } from "@arroxy/os/processes";
import { windowsTerminalPath } from "@arroxy/os/terminalPath";
import { spawn } from "@arroxy/os/spawn";
import { MAC_COMMAND } from "./identity.ts";
import { configHome } from "./loginItem.ts";
import { say } from "./say.ts";

/** Where a terminal looks for `arroxy`, and where this app may put it. */
export interface CommandPlace {
  // The shim's file name: `arroxy.exe` on Windows, else `arroxy`.
  readonly file: string;
  // The file names a terminal runs as `arroxy`.
  readonly names: ReadonlyArray<string>;
  // The folders a new terminal searches, in its order, read afresh;
  // undefined when the app can't learn them.
  readonly searched: () => Promise<ReadonlyArray<string> | undefined>;
  // This user's own folders the shim may go in, preferred first: the first
  // a terminal searches, else the first, which `join` adds to the PATH.
  readonly folders: ReadonlyArray<string>;
  readonly join: PathJoin;
  // Whether folder names compare case aside, as on Windows.
  readonly caseless: boolean;
}

/** How a folder joins the PATH a new terminal gets, after what is there. */
export interface PathJoin {
  // Whether it could: false for a shell whose startup file it can't edit, or
  // a user's PATH Windows doesn't let it change.
  readonly add: (folder: string) => Promise<boolean>;
  // Takes back only what `add` did; what it can't change stays, an entry for
  // a folder the command is no longer in.
  readonly remove: (folder: string) => Promise<void>;
  // At each start: puts back what `add` did where something took it away,
  // such as a dotfile manager rewriting the startup file.
  readonly restore: () => Promise<void>;
}

/** What the app knows of itself, from which `serveCommand` decides. */
export interface CommandHost {
  readonly packaged: boolean;
  // The app's executable and the CLI's entry script, which the shim runs.
  readonly runtime: string;
  readonly entry: string;
  // The launcher the app ships, which the Windows command is a copy of.
  readonly launcher: string;
  // The data folder this app runs on, and the shell's folder in it, which
  // holds what the user chose (and on Windows the shim).
  readonly dataFolder: string;
  readonly folder: string;
  readonly env: NodeJS.ProcessEnv;
  readonly home: string;
  readonly platform: NodeJS.Platform;
  // This OS's place by default (`osPlace`).
  readonly place?: CommandPlace;
  // Whether a file exists: the OS's answer unless a test gives one.
  readonly exists?: (file: string) => boolean;
  // Whether a folder is on a read-only volume: the OS's answer unless a
  // test gives one.
  readonly readOnly?: (folder: string) => boolean;
}

export interface CommandService {
  // At each start: points this app's command at this app, and puts it on
  // the PATH where it isn't, unless the user removed it.
  readonly atStart: () => Promise<void>;
  // The window's requests, each answering how the command stands after.
  readonly state: () => Promise<CommandState>;
  readonly install: () => Promise<CommandState>;
  readonly remove: () => Promise<CommandState>;
  // How an agent host starts the MCP server, for the Agents screen, and
  // the command itself, which adding it to an app sends (`agentApps.ts`).
  readonly host: () => Promise<AgentHost>;
  readonly entry: () => Promise<HostCommand>;
}

/**
 * The app's one way to the command.  Operations run one at a time, so a
 * Remove sent during a start's install is never undone by it.
 */
export const serveCommand = (host: CommandHost): CommandService => {
  const unsupported = unsupportedOn(host);
  if (unsupported !== undefined) {
    const state: CommandState = { _tag: "unsupported", reason: unsupported };
    const answer = async () => state;
    return {
      atStart: async () => {},
      state: answer,
      install: answer,
      remove: answer,
      host: async () => agentHost(host, state),
      entry: async () => agentCommand(host, state),
    };
  }
  const s: Setup = { ...host, place: host.place ?? osPlace(host.home, host.folder, host.platform) };
  let last: Promise<unknown> = Promise.resolve();
  const serial = <A>(f: () => Promise<A>): Promise<A> => {
    const p = last.then(f, f);
    last = p.catch(() => undefined);
    return p;
  };
  return {
    atStart: () => serial(() => (readChoice(s) === "removed" ? Promise.resolve() : atStart(s))),
    state: () => serial(() => commandState(s)),
    install: () => serial(() => install(s)),
    remove: () => serial(() => remove(s)),
    host: () => serial(async () => agentHost(s, await commandState(s))),
    entry: () => serial(async () => agentCommand(s, await commandState(s))),
  };
};

const installOf = (h: CommandHost): Install =>
  installKind({
    platform: h.platform,
    env: h.env,
    execPath: h.runtime,
    ...thisComputer,
    exists: h.exists ?? thisComputer.exists,
    readOnly: h.readOnly ?? thisComputer.readOnly,
  });
const ownDataFolder = (h: CommandHost) =>
  path.resolve(h.dataFolder) === path.resolve(userDataFolder(h.platform, h.env, h.home));

// An agent host runs this app's command where the app wrote one, which a
// moved or updated app keeps pointing at it, even off the PATH, since a
// host names it by its path; else the app's binary, on this data folder.
const agentCommand = (h: CommandHost, state: CommandState) =>
  hostCommand({
    shim:
      state._tag === "installed" ||
      state._tag === "off_path" ||
      state._tag === "unknown" ||
      state._tag === "by_package"
        ? state.where
        : undefined,
    runtime: h.runtime,
    entry: h.entry,
    node: false,
    install: installOf(h),
    data: ownDataFolder(h) ? undefined : h.dataFolder,
    env: h.env,
  });

const agentHost = (h: CommandHost, state: CommandState): AgentHost => {
  const c = agentCommand(h, state);
  return c._tag === "unsupported"
    ? c
    : {
        _tag: "runs",
        config: hostConfig(c),
        line: hostLine(c, h.platform),
        env: c.env,
        prompt: hostPrompt(c, h.platform),
        onPath: state._tag === "installed" || state._tag === "by_package",
        apps: hostApps(h.platform),
      };
};

const unsupportedOn = (h: CommandHost): Unsupported | undefined => {
  if (!h.packaged) return "checkout";
  const install = installOf(h);
  if (install.kind === "portable" || install.kind === "scoop") return "portable";
  if (install.kind === "appimage") return "appimage";
  if (install.kind === "flatpak" || install.kind === "snap") return "sandboxed";
  if (install.kind === "mac_not_moved") return "not_moved";
  if (!ownDataFolder(h)) return "data_folder";
  return undefined;
};

type Setup = CommandHost & { readonly place: CommandPlace };

const choiceOf = (s: Setup) => path.join(s.folder, "command.json");
const readChoice = (s: Setup) => {
  try {
    return (JSON.parse(fs.readFileSync(choiceOf(s), "utf8")) as { choice?: unknown }).choice;
  } catch {
    return undefined;
  }
};
const writeChoice = (s: Setup, choice: "added" | "removed") => {
  fs.mkdirSync(s.folder, { recursive: true });
  fs.writeFileSync(choiceOf(s), JSON.stringify({ choice }));
};

// The mark on whatever this app writes, so a start rewrites only its own
// shim and Remove takes away nothing else.
const MARK = "arroxy-app-command";

// A word for /bin/sh, quoted whole.
const sh = (word: string) => `'${word.replaceAll("'", "'\\''")}'`;
// A Windows command is the launcher, whose side file names what it runs.
const launched = (file: string) => file.toLowerCase().endsWith(".exe");
const sideOf = (file: string) => `${file.slice(0, -".exe".length)}.shim`;

// The shim: the CLI on the app's binary as Node, the user's arguments
// passed on as they are, its exit code the command's, with `ARROXY_COMMAND`
// naming the shim's own file, which the CLI shows as the command an agent
// host runs (`@arroxy/os/hostCommand`).  When the binary or
// the CLI's script is gone, as when the app has moved or old Arroxy's
// binary took its place without the script, it says where Arroxy was and
// how to remove the command, until the app's next start rewrites it.  On
// Windows this is the side file at `file`, in the launcher's format.
const shimText = (s: Setup, file: string) => {
  const gone = launched(file)
    ? say("command.goneFolder", { runtime: s.runtime, folder: path.dirname(file) })
    : say("command.gone", { runtime: s.runtime, file });
  return launched(file)
    ? [
        `# ${MARK}: the Arroxy app rewrites this file at each start, and its Remove deletes it.`,
        `run ${s.runtime}`,
        `need ${s.entry}`,
        `arg ${s.entry}`,
        "env ELECTRON_RUN_AS_NODE=1",
        `env ARROXY_COMMAND=${file}`,
        `gone ${gone}`,
        "",
      ].join("\r\n")
    : [
        "#!/bin/sh",
        `# ${MARK}: the Arroxy app rewrites this file at each start, and its Remove deletes it.`,
        `if [ ! -x ${sh(s.runtime)} ] || [ ! -f ${sh(s.entry)} ]; then`,
        `  echo ${sh(gone)} >&2`,
        "  exit 127",
        "fi",
        `ARROXY_COMMAND=${sh(file)} ELECTRON_RUN_AS_NODE=1 exec ${sh(s.runtime)} ${sh(s.entry)} "$@"`,
        "",
      ].join("\n");
};

// Whether `file` is this app's command: the mark in a script or a
// launcher's side file; a launcher whose side file is gone is ours when it
// is the launcher the app ships, byte for byte, so a start writes its side
// file again.  The side file's format alone says nothing: other tools'
// launchers read `.shim` files too.
const isOurs = (s: Setup, file: string) => {
  try {
    if (launched(file) && !fs.statSync(file).isFile()) return false;
    if (launched(file) && !fs.existsSync(sideOf(file)))
      return fs.readFileSync(file).equals(fs.readFileSync(s.launcher));
    const text = launched(file) ? sideOf(file) : file;
    return fs.readFileSync(text, "utf8").slice(0, 512).includes(MARK);
  } catch {
    return false;
  }
};

// Whether two paths name one file or folder: compared as the OS does, a
// trailing separator aside, and on Windows case and the slash's direction
// aside; and with every link followed, as where a home is reached through one.
const same = (s: Setup, a: string, b: string) => {
  const norm = (p: string) => {
    const t = p.replace(/[\\/]+$/, "");
    return s.place.caseless ? t.replaceAll("/", "\\").toLowerCase() : t;
  };
  const real = (p: string) => {
    try {
      return fs.realpathSync(p);
    } catch {
      return p;
    }
  };
  return norm(a) === norm(b) || norm(real(a)) === norm(real(b));
};
const searches = (s: Setup, searched: ReadonlyArray<string>, folder: string) =>
  searched.some((e) => same(s, e, folder));

// What a terminal runs as `arroxy`: the first runnable file of that name
// along the folders it searches.
const firstOnPath = (s: Setup, searched: ReadonlyArray<string>) => {
  for (const folder of searched)
    for (const name of s.place.names) {
      const file = path.join(folder, name);
      try {
        if (!fs.statSync(file).isFile()) continue;
        if (!s.place.caseless) fs.accessSync(file, fs.constants.X_OK);
        return file;
      } catch {
        // Absent, a link to nothing, or not runnable: the terminal goes on.
      }
    }
  return undefined;
};

// Whether `file` is, or links to, the command inside this app's macOS
// bundle, beside its binary's folder.
const bundled = (s: Setup, file: string) => {
  if (s.platform !== "darwin") return false;
  try {
    const own = path.join(path.dirname(s.runtime), "..", ...MAC_COMMAND);
    return fs.realpathSync(file) === fs.realpathSync(own);
  } catch {
    return false;
  }
};

// This app's shims, in the folders it may write.
const ours = (s: Setup) =>
  s.place.folders.map((f) => path.join(f, s.place.file)).filter((f) => isOurs(s, f));

// Writes `data` at `file` when it differs, through a file renamed into
// place, so a terminal running the command never reads half of it.  A
// running launcher can't be renamed over, but can be renamed away: the
// copy left behind goes at a later write.
const replace = (file: string, data: Buffer | string) => {
  try {
    if (fs.readFileSync(file).equals(Buffer.from(data))) return;
  } catch {
    // Not there yet.
  }
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, data, { mode: 0o755 });
  fs.chmodSync(temp, 0o755);
  try {
    fs.renameSync(temp, file);
  } catch (e) {
    if (!launched(file) || !fs.existsSync(file)) throw e;
    fs.renameSync(file, aside(file));
    fs.renameSync(temp, file);
  }
};

// A name to move a running launcher to, which a later write deletes.
const aside = (file: string) => `${file}.${randomUUID()}.old`;

// Puts the shim into `folder`; on Windows the launcher and its side file.
const writeShim = (s: Setup, folder: string) => {
  const file = path.join(folder, s.place.file);
  fs.mkdirSync(folder, { recursive: true });
  if (!launched(file)) {
    replace(file, shimText(s, file));
    return file;
  }
  for (const old of fs.readdirSync(folder))
    if (old.endsWith(".old"))
      try {
        fs.rmSync(path.join(folder, old));
      } catch {
        // Still running.
      }
  // The side file first: a launcher never runs with no side file.
  replace(sideOf(file), shimText(s, file));
  replace(file, fs.readFileSync(s.launcher));
  return file;
};

// Takes this app's shim away.  A launcher still running, such as an MCP
// host's, is moved aside, and its side file goes first, so Remove never
// stops short of taking the folder off the PATH.
const removeShim = (file: string) => {
  if (!launched(file)) return fs.rmSync(file, { force: true });
  try {
    fs.rmSync(sideOf(file), { force: true });
    fs.rmSync(file, { force: true });
  } catch {
    try {
      fs.renameSync(file, aside(file));
    } catch {
      // Without its side file it runs nothing of the app's.
    }
  }
};

/**
 * Where the command stands, by what the PATH holds and the user chose: the
 * first `arroxy` a terminal finds, when it is a package's or another's,
 * whatever the user chose; else `removed` when the user removed it.
 */
const commandState = async (s: Setup, searched?: ReadonlyArray<string>): Promise<CommandState> => {
  const removed = readChoice(s) === "removed";
  const looked = searched ?? (await s.place.searched());
  const mine = ours(s)[0];
  if (looked === undefined) {
    if (removed) return { _tag: "removed" };
    return mine === undefined ? { _tag: "unknown" } : { _tag: "unknown", where: mine };
  }
  const first = firstOnPath(s, looked);
  if (first !== undefined) {
    if (!ours(s).some((f) => same(s, first, f))) {
      const left = mine === undefined ? {} : { left: mine };
      return bundled(s, first)
        ? { _tag: "by_package", where: first, ...left }
        : { _tag: "elsewhere", where: first, ...left };
    }
    return removed ? { _tag: "removed" } : { _tag: "installed", where: first };
  }
  if (removed) return { _tag: "removed" };
  return mine === undefined ? { _tag: "missing" } : { _tag: "off_path", where: mine };
};

// A start: this app's command points at this app again; only where there
// is none does the start look at the PATH, which runs the user's shell.
const atStart = async (s: Setup) => {
  const mine = ours(s);
  for (const file of mine) writeShim(s, path.dirname(file));
  if (mine.length === 0) await place(s, false);
  else await s.place.join.restore();
};

/** The user's Install. */
const install = async (s: Setup) => {
  writeChoice(s, "added");
  for (const file of ours(s)) writeShim(s, path.dirname(file));
  return place(s, true);
};

// Where a new terminal finds no `arroxy`, puts this app's where it looks,
// else in the first folder, joined to the PATH.  Not knowing the PATH, a
// start adds nothing, since it can't tell whether an installer's is there;
// the user's Install adds it off the PATH.
const place = async (s: Setup, asked: boolean): Promise<CommandState> => {
  if (readChoice(s) === undefined) writeChoice(s, "added");
  let searched = await s.place.searched();
  if (searched === undefined) {
    if (asked && ours(s).length === 0) writeShim(s, s.place.folders[0]!);
    return commandState(s, searched);
  }
  if (firstOnPath(s, searched) !== undefined) return commandState(s, searched);
  const at =
    ours(s)[0] === undefined
      ? (s.place.folders.find((f) => searches(s, searched!, f)) ?? s.place.folders[0]!)
      : path.dirname(ours(s)[0]!);
  writeShim(s, at);
  if (!searches(s, searched, at) && (await s.place.join.add(at)))
    searched = await s.place.searched();
  return commandState(s, searched);
};

/** The user's Remove: takes this app's command off the PATH for good. */
const takeAway = async (s: Setup) => {
  for (const file of ours(s)) removeShim(file);
  for (const folder of s.place.folders) await s.place.join.remove(folder);
};
const remove = async (s: Setup): Promise<CommandState> => {
  writeChoice(s, "removed");
  await takeAway(s);
  return commandState(s);
};

/**
 * Electron's `userData` for a data folder: the app's own profile (Explore's
 * sign-ins, `command.json`, on Windows the command's `bin`), never to be
 * deleted whole.
 */
export const appFolder = (dataFolder: string) => path.join(dataFolder, "shell");

/**
 * An uninstall of the app (the Windows uninstaller runs it) takes the
 * command away as Remove does, but not the user's choice: the data folder
 * stays, and a later install puts the command back unless the user had
 * removed it.  The folder the app made for it goes too, with the launcher
 * copies a running one left, once nothing else is in it.
 */
export const retireCommand = async (host: {
  readonly home: string;
  readonly platform: NodeJS.Platform;
  readonly env: NodeJS.ProcessEnv;
  // This OS's place by default (`osPlace`).
  readonly place?: CommandPlace;
}): Promise<void> => {
  const dataFolder = userDataFolder(host.platform, host.env, host.home);
  const folder = appFolder(dataFolder);
  const s: Setup = {
    home: host.home,
    platform: host.platform,
    env: host.env,
    packaged: true,
    runtime: process.execPath,
    entry: "",
    launcher: "",
    dataFolder,
    folder,
    place: host.place ?? osPlace(host.home, folder, host.platform),
  };
  await takeAway(s);
  for (const bin of s.place.folders) {
    if (path.dirname(bin) !== path.resolve(folder)) continue;
    try {
      for (const left of fs.readdirSync(bin))
        if (left.endsWith(".old") || left.endsWith(".tmp")) fs.rmSync(path.join(bin, left));
      fs.rmdirSync(bin);
    } catch {
      // Another file of the user's, or a launcher still running.
    }
  }
};

/**
 * The command's file name on `platform` and the folders it may go in,
 * preferred first, `folder` being the app's own (`appFolder`): `osPlace`'s
 * `file` and `folders`, which read nothing of this machine.
 */
export const commandFolders = (
  home: string,
  folder: string,
  platform: NodeJS.Platform,
): Pick<CommandPlace, "file" | "folders"> =>
  platform === "win32"
    ? { file: "arroxy.exe", folders: [path.join(folder, "bin")] }
    : { file: "arroxy", folders: [path.join(home, ".local", "bin"), path.join(home, "bin")] };

/**
 * This OS's place for the command.  Windows: Arroxy's own `bin` folder in
 * `folder`, joined to the user's PATH; a terminal runs `arroxy` with any of
 * `PATHEXT`'s extensions along the system's PATH,
 * then the user's.  Elsewhere: `~/.local/bin`, or `~/bin` when only it is
 * on the PATH, joined where neither is through the login shell's startup
 * file; a new terminal's PATH is what that shell exports.
 */
export const osPlace = (
  home: string,
  folder: string,
  platform: NodeJS.Platform = process.platform,
): CommandPlace => {
  if (platform === "win32") {
    const userPath = userPathAt("Environment", true);
    const exts = (process.env["PATHEXT"] ?? ".COM;.EXE;.BAT;.CMD")
      .split(";")
      .filter((e) => e !== "");
    return {
      ...commandFolders(home, folder, platform),
      names: exts.map((e) => `arroxy${e.toLowerCase()}`),
      searched: () => windowsTerminalPath().catch(() => undefined),
      join: userPathJoin(userPath),
      caseless: true,
    };
  }
  const shell = userShell();
  return {
    ...commandFolders(home, folder, platform),
    names: ["arroxy"],
    // macOS's terminals start login shells; Linux's inherit the session's
    // PATH, which the app has too, and start interactive ones.
    searched: () => terminalPath(home, shell, platform === "darwin"),
    join: startupFileJoin(home, shell, platform, path.join(folder, "path-join.json")),
    caseless: false,
  };
};

// The user's login shell, as the system's user database names it.
const userShell = () => {
  try {
    const shell = os.userInfo().shell;
    if (shell !== null && shell !== "") return shell;
  } catch {
    // No entry for this user.
  }
  return process.env["SHELL"] ?? "/bin/sh";
};

// The shells whose startup this app knows how to run and edit.
const SHELLS = ["sh", "bash", "zsh", "dash", "ksh", "fish"];

/**
 * The PATH a new terminal has: what `shell`, started as a terminal starts
 * it (a login shell when `login`), exports.  Undefined for a shell this app
 * doesn't know, or as `askShell` says.
 */
export const terminalPath = async (
  home: string,
  shell: string,
  login: boolean,
): Promise<ReadonlyArray<string> | undefined> => {
  // fish joins a path variable with `:` too.
  const entries = (await askShell(home, shell, login, '"$PATH"'))
    ?.split(":")
    .filter((e) => e !== "");
  return entries === undefined || entries.length === 0 ? undefined : entries;
};

/**
 * What `word` expands to in `shell` started as a terminal starts it, in
 * the app's own environment: printed between marks that set it apart from
 * what its startup files print.  Undefined for a shell this app doesn't
 * know, one that fails or prints nothing, or one that doesn't answer
 * within ten seconds, whose whole process group then ends.  It decides on
 * the closing mark, or once the shell's output ends, never on its exit,
 * which may come before its last output is read.
 */
const askShell = (
  home: string,
  shell: string,
  login: boolean,
  word: string,
): Promise<string | undefined> => {
  if (!SHELLS.includes(path.basename(shell))) return Promise.resolve(undefined);
  const mark = `ARROXY${randomUUID().replaceAll("-", "")}`;
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: home };
  delete env["ELECTRON_RUN_AS_NODE"];
  return new Promise((resolve) => {
    let out = "";
    let done = false;
    const finish = (value: string | undefined) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      child.stdout?.destroy();
      resolve(value);
    };
    const child = spawn(shell, [login ? "-ilc" : "-ic", `printf '%s\\n' ${mark} ${word} ${mark}`], {
      env,
      detached: true,
      stdio: ["ignore", "pipe", "ignore"],
    });
    const timer = setTimeout(() => {
      try {
        if (child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
      } catch {
        // Ended meanwhile.
      }
      finish(undefined);
    }, 10_000);
    const parse = () => {
      const parts = out.split(`${mark}\n`);
      if (parts.length < 3) return false;
      const value = parts[1]!.trim();
      finish(value === "" ? undefined : value);
      return true;
    };
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (d: string) => {
      out += d;
      parse();
    });
    child.stdout?.on("end", () => {
      if (!parse()) finish(undefined);
    });
    child.on("error", () => finish(undefined));
    child.unref();
  });
};

/**
 * Joins a folder to the PATH of `shell`'s new terminals with lines of the
 * app's own, after what the PATH holds, so an installer's `arroxy` still
 * comes first: zsh's `.zshrc` in the folder its `ZDOTDIR` names; bash's
 * `.bashrc`, or on macOS, whose terminals start login shells, the first of
 * `.bash_profile`, `.bash_login` and `.profile` that exists, since bash
 * reads only that one; fish's own file in its `conf.d`.  `record` keeps
 * which file got the lines, so each start puts them back when something,
 * such as a dotfile manager, rewrote the file without them.
 *
 * The file is edited in place, keeping its owner, mode and links.  A file
 * the user can't write, or one that is a link, symbolic or hard, gets
 * nothing: a link means a dotfile manager or a sync owns it, whose copy
 * the edit would change everywhere.  Nor does any other shell.  Remove
 * takes the lines from every such file, whichever shell the user has now.
 */
export const startupFileJoin = (
  home: string,
  shell: string,
  platform: NodeJS.Platform,
  record: string,
  env: NodeJS.ProcessEnv = process.env,
): PathJoin => {
  const name = path.basename(shell);
  const at = (f: string) => path.join(home, f);
  const fish = path.join(configHome(env, home), "fish", "conf.d", "arroxy.fish");
  const bashLogin = [at(".bash_profile"), at(".bash_login"), at(".profile")];
  const file = async () =>
    name === "zsh"
      ? await zshrc()
      : name === "bash"
        ? platform === "darwin"
          ? (bashLogin.find((f) => fs.existsSync(f)) ?? bashLogin[0]!)
          : at(".bashrc")
        : name === "fish"
          ? fish
          : undefined;
  // zsh's in ZDOTDIR, from the session or the user's `.zshenv`, as zsh
  // started as a terminal starts it sees it; none for a relative one, or
  // one zsh gives in bytes that aren't UTF-8, as macOS's zsh does with some
  // letters of a ZDOTDIR set in `.zshenv`, which no path here could name.
  const zshrc = async () => {
    const dir = (await askShell(home, shell, platform === "darwin", '"${ZDOTDIR:-$HOME}"')) ?? home;
    return dir.includes("\uFFFD") || !path.isAbsolute(dir) ? undefined : path.join(dir, ".zshrc");
  };
  const begin = `# ${MARK}: the Arroxy app's Remove deletes these lines.`;
  const end = `# end ${MARK}`;
  const read = (f: string) => {
    try {
      return fs.readFileSync(f, "utf8");
    } catch {
      return undefined;
    }
  };
  // Appends the lines unless they are there, making the file only when
  // `create`; whether they are there now.
  const append = (f: string, folder: string, create: boolean) => {
    try {
      const st = fs.lstatSync(f, { throwIfNoEntry: false });
      if (st === undefined ? !create : !st.isFile() || st.nlink > 1) return false;
      if (linked(f)) return false;
      if (st !== undefined) fs.accessSync(f, fs.constants.W_OK);
      const was = read(f) ?? "";
      if (was.includes(begin)) return true;
      const line =
        f === fish
          ? `contains -- ${sh(folder)} $PATH; or set -gx PATH $PATH ${sh(folder)}`
          : `export PATH="$PATH:"${sh(folder)}`;
      const gap = was === "" || was.endsWith("\n") ? "" : "\n";
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.appendFileSync(f, `${gap}${begin}\n${line}\n${end}\n`, { mode: 0o644 });
      return true;
    } catch {
      return false;
    }
  };
  // Whether a folder between the home folder and `f` is a link, such as
  // GNU stow's `~/.config/fish`, which would put the file in a dotfiles
  // repo.  Links above the home folder, such as macOS's `/var`, are the
  // system's.
  const linked = (f: string) => {
    let at = path.dirname(f);
    while (!fs.existsSync(at) && path.dirname(at) !== at) at = path.dirname(at);
    const below = path.relative(home, at);
    if (below.startsWith("..") || path.isAbsolute(below)) return false;
    return fs.realpathSync(at) !== path.join(fs.realpathSync(home), below);
  };
  const recorded = () => {
    try {
      return JSON.parse(fs.readFileSync(record, "utf8")) as { file: string; folder: string };
    } catch {
      return undefined;
    }
  };
  return {
    add: async (folder) => {
      const f = await file();
      if (f === undefined || !append(f, folder, true)) return false;
      fs.mkdirSync(path.dirname(record), { recursive: true });
      fs.writeFileSync(record, JSON.stringify({ file: f, folder }));
      return true;
    },
    restore: async () => {
      const r = recorded();
      // Never a file the user deleted, such as a `.bash_profile` dropped
      // for `.profile`, which a new one would hide.
      if (r !== undefined) append(r.file, r.folder, false);
    },
    remove: async () => {
      const files = new Set([at(".zshrc"), at(".bashrc"), ...bashLogin, fish]);
      const r = recorded();
      if (r !== undefined) files.add(r.file);
      for (const f of files) {
        const was = read(f);
        const from = was?.indexOf(begin) ?? -1;
        const to = from < 0 ? -1 : was!.indexOf(`${end}\n`, from);
        if (to < 0) continue;
        const now = was!.slice(0, from) + was!.slice(to + end.length + 1);
        try {
          // In place, through any link: only the app's own lines go.  A
          // crash mid-write can cut the file short, the price of keeping
          // its owner, mode and links.
          if (f === fish && now.trim() === "") fs.rmSync(f, { force: true });
          else fs.writeFileSync(f, now);
        } catch {
          // A file it can't write keeps the lines, as it kept them out.
        }
      }
      fs.rmSync(record, { force: true });
    },
  };
};

export interface UserPath {
  readonly read: () => Promise<string>;
  readonly write: (value: string) => Promise<void>;
}

/**
 * Joins a folder at the end of the user's PATH; every other entry stays as
 * written.  A read or a write that fails is logged and leaves the PATH as it
 * is, as on a company's PC whose rules keep PowerShell from .NET.
 */
export const userPathJoin = (userPath: UserPath): PathJoin => {
  // Nothing else rewrites the user's PATH as a dotfile manager rewrites a
  // startup file, so a start puts nothing back.
  const same = (a: string, b: string) =>
    a
      .replace(/[\\/]+$/, "")
      .replaceAll("/", "\\")
      .toLowerCase() ===
    b
      .replace(/[\\/]+$/, "")
      .replaceAll("/", "\\")
      .toLowerCase();
  return {
    add: async (folder) => {
      try {
        const value = await userPath.read();
        if (!value.split(";").some((e) => same(e, folder)))
          await userPath.write(
            value === "" || value.endsWith(";") ? value + folder : `${value};${folder}`,
          );
        return true;
      } catch (e) {
        console.error("The user's PATH wasn't added to:", e);
        return false;
      }
    },
    remove: async (folder) => {
      try {
        const value = await userPath.read();
        if (value.split(";").some((e) => same(e, folder)))
          await userPath.write(
            value
              .split(";")
              .filter((e) => !same(e, folder))
              .join(";"),
          );
      } catch (e) {
        // The folder stays on the PATH, with nothing of the app's in it.
        console.error("The arroxy command's folder stays on the user's PATH:", e);
      }
    },
    restore: async () => {},
  };
};

/**
 * The user's PATH as the registry holds it at `key` (`Environment`) under
 * the user's own root, `%VARIABLES%` unexpanded, so a write changes nothing
 * but the command's folder.  It crosses PowerShell both ways as base64 of
 * UTF-16, never in the console's code page, which would garble a folder named
 * in another script, such as a Cyrillic user name, and write it back so.
 * With `broadcast`, a write tells running programs, as Windows' own settings
 * do, by setting and clearing a variable of Arroxy's through .NET.
 */
export const userPathAt = (key: string, broadcast: boolean): UserPath => {
  const at = `'${key.replaceAll("'", "''")}'`;
  return {
    read: () =>
      powershell(
        `$v = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey(${at}).GetValue('Path', '', 'DoNotExpandEnvironmentNames'); ` +
          "[Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($v))",
      ).then(fromBase64),
    write: async (value) => {
      await powershell(
        [
          "$b = $env:ARROXY_PATH",
          "$v = if ($b) { [Text.Encoding]::Unicode.GetString([Convert]::FromBase64String($b)) } else { '' }",
          `[Microsoft.Win32.Registry]::CurrentUser.OpenSubKey(${at}, $true).SetValue('Path', $v, 'ExpandString')`,
          ...(broadcast
            ? [
                "[Environment]::SetEnvironmentVariable('ARROXY_PATH_CHANGED', '1', 'User')",
                "[Environment]::SetEnvironmentVariable('ARROXY_PATH_CHANGED', $null, 'User')",
              ]
            : []),
        ].join("; "),
        { ARROXY_PATH: Buffer.from(value, "utf16le").toString("base64") },
      );
    },
  };
};

const fromBase64 = (b64: string) => Buffer.from(b64, "base64").toString("utf16le");

const powershell = (script: string, env: NodeJS.ProcessEnv = {}) =>
  new Promise<string>((resolve, reject) =>
    execFile(
      osProgram("powershell"),
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `${dotNetOnly}$ErrorActionPreference = 'Stop'; ${script}`,
      ],
      // Ended after 30 s, so the installer that waits on it never hangs.
      { windowsHide: true, timeout: 30_000, env: { ...process.env, ...env } },
      (e, out) => (e === null ? resolve(out.trim()) : reject(e)),
    ),
  );
