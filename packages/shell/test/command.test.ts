// The `arroxy` command on the PATH, with folders and a PATH of the
// test's own: the shim runs the CLI on the app's binary in Node mode, each
// start points it at the app and puts it where a terminal looks unless the
// user removed it, and it never takes the name from another program.  On
// Windows the shim is the launcher, built here as packaging builds it.

import { execFile, spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import electronPath from "electron";
import { userDataFolder } from "@arroxy/os/dataFolder";
import { osProgram } from "@arroxy/os/processes";
import { afterAll, afterEach, beforeAll, expect, it } from "vitest";
import { buildLauncher } from "../launcher/build.ts";
import { MAC_COMMAND } from "../src/identity.ts";
import { addTo, type AppsHost } from "../src/agentApps.ts";
import type { AgentHost } from "@arroxy/client/bridge";
import {
  type CommandHost,
  type CommandPlace,
  retireCommand,
  serveCommand,
  startupFileJoin,
  terminalPath,
  userPathAt,
  userPathJoin,
} from "../src/command.ts";

// Windows refuses for a moment to delete a program that has just run, which
// `fs.promises.rm` tries again and `rmSync` doesn't.
const remove = (dir: string) =>
  fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10 });
const dirs: Array<string> = [];
afterEach(async () => {
  for (const d of dirs.splice(0)) await remove(d);
});
const windows = process.platform === "win32";

// The launcher the app ships, which only Windows builds and runs; elsewhere
// a file the user's-PATH tests copy without running.
const launcherDir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy launcher "));
const launcher = path.join(launcherDir, "arroxy.exe");
beforeAll(() =>
  windows ? buildLauncher(launcher) : fs.writeFileSync(launcher, "a launcher, not run here"),
);
afterAll(() => remove(launcherDir));

// A folder whose name a shell or cmd.exe would misread unquoted, in a
// script other than the console's.
const tempDir = (name: string) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `${name} it's (&) Олена `));
  dirs.push(dir);
  return dir;
};

// An installed app on this user's own data folder, whose PATH is the
// test's: an installer's folder first, then on Windows the user's PATH it
// holds, with one entry of the user's own; elsewhere two folders the shim
// may go in, and a startup file that joins a folder after them.
const packageScript = (f: string) => /[\\/]app[\\/]dist[\\/]core\.js$/.test(f);

const setup = (onUserPath = windows) => {
  const dir = tempDir("arroxy command");
  const entry = path.join(dir, "cli.mjs");
  // The CLI: says whether it runs in Node mode, the command it was started
  // by, the data folder it was pointed at and what it was given, and ends with 3, the CLI's code for a
  // question left unanswered; given `hold`, once its input ends.
  fs.writeFileSync(
    entry,
    "console.log(JSON.stringify({ mode: process.env.ELECTRON_RUN_AS_NODE, command: process.env.ARROXY_COMMAND, data: process.env.ARROXY_DATA, args: process.argv.slice(2) })); process.exitCode = 3; if (process.argv[2] === 'hold') process.stdin.resume();",
  );
  const home = path.join(dir, "home");
  const dataFolder = userDataFolder(process.platform, {}, home);
  const folder = path.join(dataFolder, "shell");
  const installer = path.join(dir, "installer");
  const folders = [path.join(dir, "first"), path.join(dir, "second")];
  const userPath = { value: "%USERPROFILE%\\bin" };
  // What a new terminal searches before any join; `blind` when the app
  // can't learn it.
  const terminal = { value: [installer, ...folders], blind: false, joins: true };
  const joined: Array<string> = [];
  const place: CommandPlace = onUserPath
    ? {
        file: "arroxy.exe",
        names: ["arroxy.exe", "arroxy.cmd"],
        searched: async () =>
          terminal.blind
            ? undefined
            : [installer, ...userPath.value.split(";").filter((e) => e !== "")],
        folders: [path.join(folder, "bin")],
        join: userPathJoin({
          read: async () => userPath.value,
          write: async (v) => void (userPath.value = v),
        }),
        caseless: true,
      }
    : {
        file: "arroxy",
        names: ["arroxy"],
        searched: async () => (terminal.blind ? undefined : [...terminal.value, ...joined]),
        folders,
        join: {
          add: async (f) => terminal.joins && joined.push(f) > 0,
          remove: async (f) =>
            void joined.splice(0, joined.length, ...joined.filter((j) => j !== f)),
          restore: async () => {},
        },
        caseless: false,
      };
  const host: CommandHost = {
    packaged: true,
    runtime: process.execPath,
    entry,
    launcher,
    dataFolder,
    folder,
    env: {},
    home,
    platform: process.platform,
    place,
    // A package's only file the test needs: the daemon's script in its app
    // folder, which `@arroxy/os/installKind` looks for; a row adds others.
    exists: packageScript,
  };
  // Where this app's command goes first.
  const first = path.join(place.folders[0]!, place.file);
  const written = () =>
    [...folders, ...place.folders]
      .map((f) => path.join(f, place.file))
      .filter((f) => fs.existsSync(f));
  return { dir, host, place, folders, installer, userPath, terminal, joined, first, written };
};

// Runs the command by its bare name, as a program finds it on the PATH;
// on Windows, Node starts only a `.exe` that way.
const run = (file: string, args: ReadonlyArray<string>) => {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => k.toUpperCase() !== "PATH"),
  );
  return spawnSync("arroxy", args, {
    encoding: "utf8",
    env: { ...env, PATH: path.dirname(file) },
  });
};
const output = (file: string, args: ReadonlyArray<string>) => JSON.parse(run(file, args).stdout);

it("the first start puts the command where a terminal looks, and it runs the CLI on the app's binary in Node mode with the user's arguments, telling it the command's own file, ending with its exit code", async () => {
  const { host, first } = setup();
  const command = serveCommand(host);
  await command.atStart();
  const args = [
    "add",
    "https://a.example/watch?v=1&list=2",
    "it's done!",
    'say "hi"',
    "C:\\a dir\\",
    "",
    "Олена",
  ];
  const ran = run(first, args);
  expect({
    state: await command.state(),
    ran: JSON.parse(ran.stdout),
    status: ran.status,
  }).toEqual({
    state: { _tag: "installed", where: first },
    ran: { mode: "1", command: first, args },
    status: 3,
  });
});

// Starts Settings' agent host entry as a host does: the command by the
// path it names, with the variables it names and none of a terminal's, and
// a first message, at which the Windows command's relay starts the server.
const startAsHost = (host: AgentHost) => {
  if (host._tag !== "runs") throw new Error(`no entry: ${host.reason}`);
  const { command, args, env } = (
    JSON.parse(host.config) as {
      mcpServers: { arroxy: { command: string; args: Array<string>; env?: object } };
    }
  ).mcpServers.arroxy;
  const system = windows ? { SystemRoot: process.env["SystemRoot"] } : {};
  return JSON.parse(
    spawnSync(command, args, {
      encoding: "utf8",
      env: { ...system, ...env },
      input: '{"jsonrpc":"2.0","method":"notifications/initialized"}\n',
    }).stdout,
  ) as unknown;
};

it("Settings' agent host entry runs the CLI's mcp by the app's command once a start put it where a terminal looks, and on the app's binary in Node mode once the user removed it", async () => {
  const { host, first } = setup();
  const command = serveCommand(host);
  await command.atStart();
  const added = startAsHost(await command.host());
  await command.remove();
  expect({ added, removed: startAsHost(await command.host()) }).toEqual({
    added: { mode: "1", command: first, args: ["mcp"] },
    removed: { mode: "1", args: ["mcp"] },
  });
});

// Each app is opened at what it takes, made from the entry Settings shows:
// the link of its own (whose format the os package's tests read back), or
// for Claude Desktop an MCPB bundle in the shell's folder.
it("Add to an app opens the app's link to add the entry Settings shows, or for Claude Desktop writes its install file in the shell's folder and opens it; when no app took it, it says so", async () => {
  const { host, first } = setup();
  const command = serveCommand(host);
  await command.atStart();
  const shown = await command.host();
  if (shown._tag !== "runs") throw new Error("no entry");
  const entry = JSON.parse(shown.config).mcpServers.arroxy;
  // What it opened, links and files, and whether an app took them.
  const opened: Array<string> = [];
  let takes = true;
  const apps: AppsHost = {
    folder: host.folder,
    platform: host.platform,
    version: "2.1.0",
    // The apps it adds to, each by its own links; `takes` below is whether
    // the app, though there, took what it was handed.
    takes: (url) => /^(cursor|claude|vscode):/.test(url),
    open: {
      link: async (url) => opened.push(url) > 0 && takes,
      file: async (file) => opened.push(file) > 0 && takes,
    },
  };
  const cursor = await addTo(await command.entry(), "cursor", apps);
  const claude = await addTo(await command.entry(), "claude", apps);
  takes = false;
  const missing = await addTo(await command.entry(), "vscode", apps);
  const [link, file, vscode] = opened;
  const config = new URLSearchParams(link!.split("?")[1]).get("config")!;
  expect({
    cursor,
    claude,
    missing,
    link: link!.startsWith("cursor:"),
    sent: JSON.parse(Buffer.from(config, "base64").toString("utf8")),
    file: path.relative(host.folder, file!),
    bundle: fs.readFileSync(file!).includes(`"command": ${JSON.stringify(first)}`),
    vscode: vscode!.startsWith("vscode:"),
  }).toEqual({
    cursor: { _tag: "opened" },
    claude: { _tag: "opened" },
    missing: { _tag: "no_app" },
    link: true,
    sent: entry,
    file: "Arroxy.mcpb",
    bundle: true,
    vscode: true,
  });
});

// An OS given a link or a file no app takes shows its own box, as macOS's
// "no application set to open", or nothing at all, as Linux's gio does
// while Electron answers that it opened: Arroxy's own words are the only
// ones the user should see.
it("Add to an app hands the OS nothing when no app on this computer takes the app's links, Claude Desktop's included, and says no app opened", async () => {
  const { host } = setup();
  const command = serveCommand(host);
  await command.atStart();
  const opened: Array<string> = [];
  const apps: AppsHost = {
    folder: host.folder,
    platform: host.platform,
    version: "2.1.0",
    // Only a browser: Kiro's link is a web page.
    takes: (url) => url.startsWith("https:"),
    open: {
      link: async (url) => opened.push(url) > 0,
      file: async (file) => opened.push(file) > 0,
    },
  };
  const added = {
    lmstudio: await addTo(await command.entry(), "lmstudio", apps),
    claude: await addTo(await command.entry(), "claude", apps),
    kiro: await addTo(await command.entry(), "kiro", apps),
  };
  expect({ added, opened: opened.map((u) => u.split(":")[0]) }).toEqual({
    added: { lmstudio: { _tag: "no_app" }, claude: { _tag: "no_app" }, kiro: { _tag: "opened" } },
    opened: ["https"],
  });
});

// An app on another data folder, as a checkout's dev app or one started
// with `--data`, has no command, which reaches the user's own.
it("Settings' agent host entry of an app on a data folder other than the user's runs the app's binary in Node mode on that folder", async () => {
  const { host, dir } = setup();
  const elsewhere = path.join(dir, "elsewhere");
  expect(startAsHost(await serveCommand({ ...host, dataFolder: elsewhere }).host())).toEqual({
    mode: "1",
    data: elsewhere,
    args: ["mcp"],
  });
});

// The CLI runs on the app's binary in Node mode, which, unlike plain Node,
// hands its inherited handles on to every process it starts: as the app it
// opens when no core runs.  A caller's output reaches the command as its
// own (a script reading it) or only as a handle its shell holds (a script
// whose shell sends the command's output to a file).
it.runIf(windows).each(["read by the caller", "sent to a file by the caller's shell"])(
  "a process the command's program starts that outlives it holds none of its caller's output: with the command's output %s, the caller sees its own end with the command",
  async (way) => {
    const { host, first, dir } = setup();
    const entry = path.join(dir, "opens.cjs");
    fs.writeFileSync(
      entry,
      [
        'const { spawn } = require("node:child_process");',
        'const lives = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { detached: true, stdio: "ignore" });',
        "lives.unref();",
        "console.log(lives.pid);",
      ].join("\n"),
    );
    await serveCommand({ ...host, runtime: electronPath as unknown as string, entry }).atStart();
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([k]) => k.toUpperCase() !== "PATH"),
    );
    const file = path.join(dir, "out.txt");
    const command =
      way === "read by the caller"
        ? spawn("arroxy", [], { env: { ...env, PATH: path.dirname(first) } })
        : spawn(process.env["ComSpec"] ?? "cmd.exe", ["/d", "/s", "/c", `"arroxy > "${file}""`], {
            env: { ...env, PATH: path.dirname(first) },
            windowsVerbatimArguments: true,
          });
    let out = "";
    command.stdout.on("data", (d: Buffer) => (out += d.toString()));
    const said = () =>
      way === "read by the caller" || !fs.existsSync(file) ? out : fs.readFileSync(file, "utf8");
    // Ended before the test's folder goes, which its output file is in.
    try {
      // Once it has exited and both its outputs have ended.
      await new Promise((closed) => command.once("close", closed));
      const pid = Number(said().trim());
      const alive = (() => {
        try {
          return process.kill(pid, 0);
        } catch {
          return false;
        }
      })();
      expect({ said: said(), alive }).toEqual({
        said: expect.stringMatching(/^\d+\r?\n$/),
        alive: true,
      });
    } finally {
      const pid = Number(said().trim());
      if (pid > 0) spawnSync(osProgram("taskkill"), ["/F", "/PID", String(pid)]);
    }
  },
);

it("Remove takes the command and its folder off the PATH, no later start puts it back, and Install does", async () => {
  const { host, userPath, joined, terminal, first, written } = setup();
  terminal.value = [];
  const command = serveCommand(host);
  await command.atStart();
  const removed = await command.remove();
  const gone = () =>
    written().length === 0 &&
    (windows ? userPath.value === "%USERPROFILE%\\bin" : joined.length === 0);
  const goneAfterRemove = gone();
  await serveCommand(host).atStart();
  expect({
    removed,
    goneAfterRemove,
    afterStart: await command.state(),
    goneAfterStart: gone(),
    installed: await command.install(),
  }).toEqual({
    removed: { _tag: "removed" },
    goneAfterRemove: true,
    afterStart: { _tag: "removed" },
    goneAfterStart: true,
    installed: { _tag: "installed", where: first },
  });
});

it("An uninstall takes the command and its folder off the PATH as Remove does, and keeps the user's choice: a later start puts the command back, unless the user had removed it", async () => {
  const { host, userPath, joined, terminal, first, written } = setup();
  terminal.value = [];
  await serveCommand(host).atStart();
  await retireCommand(host);
  const gone = () =>
    written().length === 0 &&
    (windows ? userPath.value === "%USERPROFILE%\\bin" : joined.length === 0);
  const goneAfterUninstall = gone();
  await serveCommand(host).atStart();
  const afterInstall = await serveCommand(host).state();
  await serveCommand(host).remove();
  await retireCommand(host);
  await serveCommand(host).atStart();
  expect({
    goneAfterUninstall,
    afterInstall,
    afterRemove: await serveCommand(host).state(),
  }).toEqual({
    goneAfterUninstall: true,
    afterInstall: { _tag: "installed", where: first },
    afterRemove: { _tag: "removed" },
  });
});

it("an uninstall takes away the command's own folder with the copies a running launcher left there, and leaves it while it holds a file of the user's", async () => {
  const left = async (own: ReadonlyArray<string>) => {
    const { host } = setup(true);
    await serveCommand(host).atStart();
    const bin = path.join(host.folder, "bin");
    for (const f of [`arroxy.exe.${randomUUID()}.old`, `arroxy.shim.${process.pid}.tmp`, ...own])
      fs.writeFileSync(path.join(bin, f), "");
    await retireCommand(host);
    return fs.existsSync(bin) ? fs.readdirSync(bin) : "gone";
  };
  expect({ alone: await left([]), withTheUsers: await left(["notes.txt"]) }).toEqual({
    alone: "gone",
    withTheUsers: ["notes.txt"],
  });
});

it("on the user's PATH, the app's launcher whose side file is gone is still the app's command, and the next start writes its side file again", async () => {
  const { host, first } = setup(true);
  await serveCommand(host).atStart();
  const side = `${first.slice(0, -".exe".length)}.shim`;
  fs.rmSync(side);
  const command = serveCommand(host);
  const lost = await command.state();
  await command.atStart();
  expect({ lost, after: await command.state(), side: fs.existsSync(side) }).toEqual({
    lost: { _tag: "installed", where: first },
    after: { _tag: "installed", where: first },
    side: true,
  });
});

it("a terminal that finds another program named arroxy first gets no command from the app, which says where that one is, and Remove leaves it", async () => {
  const { host, installer, userPath, written } = setup();
  const other = path.join(installer, windows ? "arroxy.exe" : "arroxy");
  fs.mkdirSync(installer);
  fs.writeFileSync(other, "an installer's arroxy", { mode: 0o755 });
  const command = serveCommand(host);
  await command.atStart();
  const state = await command.state();
  const writtenAtStart = written();
  await command.remove();
  expect({
    state,
    writtenAtStart,
    userPath: userPath.value,
    other: fs.readFileSync(other, "utf8"),
  }).toEqual({
    state: { _tag: "elsewhere", where: other },
    writtenAtStart: [],
    userPath: "%USERPROFILE%\\bin",
    other: "an installer's arroxy",
  });
});

// Hand-written, modeled on Homebrew's cask (scripts/channels.ts), whose
// `binary` links the macOS bundle's own command into Homebrew's bin folder.
it.skipIf(windows)(
  "a terminal that finds this Arroxy's own bundle command, as Homebrew's cask links it, reads as its package's: the app adds no command of its own, Remove leaves the link, and an agent host runs the link",
  async () => {
    const { dir, host, installer, written } = setup();
    const contents = path.join(dir, "Arroxy.app", "Contents");
    const bundled = path.join(contents, ...MAC_COMMAND);
    fs.mkdirSync(path.dirname(bundled), { recursive: true });
    fs.writeFileSync(bundled, "#!/bin/sh\n", { mode: 0o755 });
    fs.mkdirSync(installer);
    const link = path.join(installer, "arroxy");
    fs.symlinkSync(bundled, link);
    const mac = {
      ...host,
      platform: "darwin" as const,
      dataFolder: userDataFolder("darwin", {}, host.home),
      runtime: path.join(contents, "MacOS", "Arroxy"),
    };
    const command = serveCommand(mac);
    await command.atStart();
    const state = await command.state();
    const writtenAtStart = written();
    const entry = await command.entry();
    await command.remove();
    expect({ state, writtenAtStart, entry, linked: fs.readlinkSync(link) }).toEqual({
      state: { _tag: "by_package", where: link },
      writtenAtStart: [],
      entry: { _tag: "runs", command: link, args: ["mcp"], env: {} },
      linked: bundled,
    });
  },
);

it.skipIf(windows)(
  "after the user removed the app's command, a terminal that finds the bundle's command reads as its package's, and one that finds another arroxy as elsewhere",
  async () => {
    const { dir, host, installer } = setup();
    const contents = path.join(dir, "Arroxy.app", "Contents");
    const bundled = path.join(contents, ...MAC_COMMAND);
    fs.mkdirSync(path.dirname(bundled), { recursive: true });
    fs.writeFileSync(bundled, "#!/bin/sh\n", { mode: 0o755 });
    fs.mkdirSync(installer);
    const link = path.join(installer, "arroxy");
    const mac = {
      ...host,
      platform: "darwin" as const,
      dataFolder: userDataFolder("darwin", {}, host.home),
      runtime: path.join(contents, "MacOS", "Arroxy"),
    };
    const command = serveCommand(mac);
    await command.atStart();
    await command.remove();
    const none = await command.state();
    fs.symlinkSync(bundled, link);
    const package_ = await command.state();
    fs.rmSync(link);
    fs.writeFileSync(link, "another arroxy", { mode: 0o755 });
    const other = await command.state();
    expect({ none, package_, other }).toEqual({
      none: { _tag: "removed" },
      package_: { _tag: "by_package", where: link },
      other: { _tag: "elsewhere", where: link },
    });
  },
);

it.skipIf(windows)(
  "where the bundle's command comes first, the app's own command from an earlier install shows as left, and Remove takes it and its PATH lines away, leaving the package's command",
  async () => {
    const { dir, host, installer, folders, joined, first } = setup();
    const contents = path.join(dir, "Arroxy.app", "Contents");
    const bundled = path.join(contents, ...MAC_COMMAND);
    fs.mkdirSync(path.dirname(bundled), { recursive: true });
    fs.writeFileSync(bundled, "#!/bin/sh\n", { mode: 0o755 });
    fs.mkdirSync(installer);
    const link = path.join(installer, "arroxy");
    const mac = {
      ...host,
      platform: "darwin" as const,
      dataFolder: userDataFolder("darwin", {}, host.home),
      runtime: path.join(contents, "MacOS", "Arroxy"),
    };
    const command = serveCommand(mac);
    // The disk-image app's own command and its PATH lines, before the cask.
    await command.atStart();
    joined.push(folders[0]!);
    fs.symlinkSync(bundled, link);
    const shadowed = await command.state();
    const removed = await command.remove();
    expect({ shadowed, removed, shim: fs.existsSync(first), joined }).toEqual({
      shadowed: { _tag: "by_package", where: link, left: first },
      removed: { _tag: "by_package", where: link },
      shim: false,
      joined: [],
    });
  },
);

it.skipIf(windows)(
  "the app's own command in a folder the PATH reaches by another name, as through a linked home, reads as installed",
  async () => {
    const { dir, host, folders, terminal, joined } = setup();
    const linked = path.join(dir, "linked");
    fs.mkdirSync(folders[0]!, { recursive: true });
    fs.symlinkSync(folders[0]!, linked);
    terminal.value = [linked];
    const command = serveCommand(host);
    await command.atStart();
    expect({ state: await command.state(), joined }).toEqual({
      state: { _tag: "installed", where: path.join(linked, "arroxy") },
      joined: [],
    });
  },
);

it.skipIf(windows)(
  "where no folder of the user's is on the PATH, the first joins it, after the folders already there",
  async () => {
    const { host, folders, terminal, joined, first } = setup();
    terminal.value = ["/usr/bin"];
    const command = serveCommand(host);
    await command.atStart();
    expect({ state: await command.state(), joined }).toEqual({
      state: { _tag: "installed", where: first },
      joined: [folders[0]],
    });
  },
);

it.skipIf(windows)(
  "where the folder can't join the PATH, the command is written there and the app says no terminal finds it",
  async () => {
    const { host, terminal, first } = setup();
    terminal.value = ["/usr/bin"];
    terminal.joins = false;
    const command = serveCommand(host);
    await command.atStart();
    expect(await command.state()).toEqual({ _tag: "off_path", where: first });
  },
);

it("when the app can't learn a new terminal's PATH, a start adds no command and the app says it can't tell; Install writes one anyway", async () => {
  const { host, terminal, first, written } = setup();
  terminal.blind = true;
  const command = serveCommand(host);
  await command.atStart();
  expect({
    writtenAtStart: written(),
    state: await command.state(),
    installed: await command.install(),
  }).toEqual({
    writtenAtStart: [],
    state: { _tag: "unknown" },
    installed: { _tag: "unknown", where: first },
  });
});

it("once the app has moved, the command says where Arroxy was, and the app's next start points it at the new place", async () => {
  const { dir, host, first } = setup();
  // The app's binary at two places in turn; a copy on Windows, which makes
  // no symbolic link without a privilege, nor a hard link to a file it
  // doesn't own.
  const at = (name: string) => {
    const file = path.join(dir, windows ? `${name}.exe` : name);
    if (windows) fs.copyFileSync(process.execPath, file);
    else fs.symlinkSync(process.execPath, file);
    return file;
  };
  const before = at("before");
  await serveCommand({ ...host, runtime: before }).atStart();
  fs.rmSync(before);
  const moved = run(first, ["--help"]);
  await serveCommand({ ...host, runtime: at("after") }).atStart();
  expect({
    status: moved.status,
    said: moved.stderr.includes(`Arroxy is no longer at ${before}.`),
    runs: output(first, ["list"]),
  }).toEqual({ status: 127, said: true, runs: { mode: "1", command: first, args: ["list"] } });
});

// Going back to old Arroxy puts its binary where Arroxy's was, under the
// same name, without the CLI's script.
it("once another app takes Arroxy's place, keeping its binary's name but not the CLI's script, the command says Arroxy is gone and how to remove the command", async () => {
  const { host, first } = setup();
  await serveCommand(host).atStart();
  fs.rmSync(host.entry);
  const gone = run(first, ["--help"]);
  expect({
    status: gone.status,
    said: gone.stderr.includes(`Arroxy is no longer at ${host.runtime}.`),
    removal: gone.stderr.includes(windows ? path.dirname(first) : first),
    ran: gone.stdout,
  }).toEqual({ status: 127, said: true, removal: true, ran: "" });
});

it("a command someone deleted reads as missing, and the app's next start puts it back", async () => {
  const { host, first } = setup();
  const command = serveCommand(host);
  await command.atStart();
  fs.rmSync(first);
  const missing = await command.state();
  await serveCommand(host).atStart();
  expect({ missing, next: await command.state() }).toEqual({
    missing: { _tag: "missing" },
    next: { _tag: "installed", where: first },
  });
});

it.each([
  { reason: "checkout", host: { packaged: false } },
  {
    reason: "portable",
    host: { platform: "win32", env: { PORTABLE_EXECUTABLE_FILE: "D:\\Arroxy.exe" } },
  },
  {
    reason: "portable",
    host: {
      platform: "win32",
      env: { PORTABLE_EXECUTABLE_FILE: "C:\\Users\\a\\scoop\\apps\\arroxy\\current\\Arroxy.exe" },
    },
  },
  {
    reason: "appimage",
    host: {
      platform: "linux",
      runtime: "/tmp/.mount_ArroxyAb12Cd/arroxy-app",
      env: { APPIMAGE: "/home/a/Arroxy.AppImage", APPDIR: "/tmp/.mount_ArroxyAb12Cd" },
    },
  },
  {
    reason: "sandboxed",
    host: {
      platform: "linux",
      runtime: "/app/arroxy/arroxy-app",
      exists: (f: string) => f === "/.flatpak-info" || packageScript(f),
    },
  },
  { reason: "sandboxed", host: { platform: "linux", runtime: "/snap/arroxy/12/arroxy-app" } },
  {
    reason: "not_moved",
    host: {
      platform: "darwin",
      runtime: "/Volumes/Arroxy/Arroxy.app/Contents/MacOS/Arroxy",
      readOnly: (f: string) => /^\/Volumes\/Arroxy(\/|$)/.test(f),
    },
  },
  {
    reason: "not_moved",
    host: {
      platform: "darwin",
      runtime: "/private/var/folders/x/AppTranslocation/0A1B/d/Arroxy.app/Contents/MacOS/Arroxy",
    },
  },
  { reason: "data_folder", host: { dataFolder: "elsewhere" } },
] as const)(
  "an app with no command of its own, $reason, says why and writes nothing",
  async ({ reason, host: changed }) => {
    const { host, userPath, written } = setup();
    const command = serveCommand({ ...host, ...changed } as CommandHost);
    await command.atStart();
    expect({
      install: await command.install(),
      remove: await command.remove(),
      state: await command.state(),
      written: written(),
      choice: fs.existsSync(host.folder),
      userPath: userPath.value,
    }).toEqual({
      install: { _tag: "unsupported", reason },
      remove: { _tag: "unsupported", reason },
      state: { _tag: "unsupported", reason },
      written: [],
      choice: false,
      userPath: "%USERPROFILE%\\bin",
    });
  },
);

it("an app installed on another disk of a Mac has the command", async () => {
  const { host } = setup();
  const mac = {
    ...host,
    platform: "darwin" as const,
    dataFolder: userDataFolder("darwin", {}, host.home),
    runtime: "/Volumes/Data/Applications/Arroxy.app/Contents/MacOS/Arroxy",
  };
  expect((await serveCommand(mac).state())._tag).not.toBe("unsupported");
});

// What another program passes on is no sign of which package this is.
it("an installed app started by another app's portable launcher, or a tar.gz from an AppImage's terminal, has the command", async () => {
  const { host } = setup();
  const installedWin = "C:\\Users\\Jo\\AppData\\Local\\Programs\\arroxy-app\\Arroxy.exe";
  const windows = {
    ...host,
    platform: "win32" as const,
    dataFolder: userDataFolder("win32", {}, host.home),
    runtime: installedWin,
    env: { PORTABLE_EXECUTABLE_FILE: "D:\\Other-Portable.exe" },
    exists: (f: string) =>
      f === "C:\\Users\\Jo\\AppData\\Local\\Programs\\arroxy-app\\Uninstall Arroxy.exe" ||
      packageScript(f),
  };
  const tarball = {
    ...host,
    platform: "linux" as const,
    dataFolder: userDataFolder("linux", {}, host.home),
    runtime: "/opt/Arroxy/arroxy-app",
    env: { APPIMAGE: "/home/a/Terminal.AppImage", APPDIR: "/tmp/.mount_TerminZz99Yy" },
  };
  for (const app of [windows, tarball])
    expect([app.runtime, (await serveCommand(app).state())._tag]).not.toEqual([
      app.runtime,
      "unsupported",
    ]);
});

it("a Remove sent while a start puts the command on the PATH ends with it removed", async () => {
  const { host, place, written } = setup();
  // The start's look at the PATH answers only once the Remove is sent.
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  let looks = 0;
  const command = serveCommand({
    ...host,
    place: {
      ...place,
      searched: async () => {
        if (looks++ === 0) await held;
        return place.searched();
      },
    },
  });
  const starting = command.atStart();
  const removing = command.remove();
  release();
  await starting;
  expect({ removed: await removing, written: written() }).toEqual({
    removed: { _tag: "removed" },
    written: [],
  });
});

it.each([
  {
    name: "joins it once, after the user's own entries as written",
    before: () => "%USERPROFILE%\\bin",
    added: (bin: string) => `%USERPROFILE%\\bin;${bin}`,
    after: "%USERPROFILE%\\bin",
  },
  {
    name: "joins it keeping its empty entries",
    before: () => "a;;b;",
    added: (bin: string) => `a;;b;${bin}`,
    after: "a;;b",
  },
  {
    name: "is already there when written in another case with a trailing separator",
    before: (bin: string) => `x;${bin.toUpperCase()}\\`,
    added: (bin: string) => `x;${bin.toUpperCase()}\\`,
    after: "x",
  },
])(
  "where the command goes on the user's PATH, as on Windows, its folder $name, and Remove takes out only it",
  async ({ before, added, after }) => {
    const { host, userPath } = setup(true);
    const bin = path.join(host.folder, "bin");
    userPath.value = before(bin);
    const command = serveCommand(host);
    await command.atStart();
    await command.install();
    const joined = userPath.value;
    await command.remove();
    expect({ joined, after: userPath.value }).toEqual({ joined: added(bin), after });
  },
);

// PowerShell, for a check of what the registry holds.
const powershell = (script: string) =>
  new Promise<string>((resolve, reject) =>
    execFile(
      osProgram("powershell"),
      ["-NoProfile", "-NonInteractive", "-Command", script],
      { windowsHide: true },
      (e, out) => (e === null ? resolve(out.trim()) : reject(e)),
    ),
  );

it.runIf(windows)(
  "the user's PATH is read and written as the registry holds it, a folder in Cyrillic, a %VARIABLE% and an empty PATH included, kept expandable",
  async () => {
    const key = `HKCU:\\Software\\Arroxy test ${process.pid}`;
    await powershell(`New-Item -Path '${key}' -Force | Out-Null`);
    try {
      const userPath = userPathAt(key, false);
      const value = "C:\\Users\\Олена\\bin;%USERPROFILE%\\tools;;D:\\Ünïcode";
      const absent = await userPath.read();
      await userPath.write(value);
      const read = await userPath.read();
      const kind = await powershell(`(Get-Item -LiteralPath '${key}').GetValueKind('Path')`);
      await userPath.write("");
      expect({ absent, read, kind, emptied: await userPath.read() }).toEqual({
        absent: "",
        read: value,
        kind: "ExpandString",
        emptied: "",
      });
    } finally {
      await powershell(`Remove-Item -LiteralPath '${key}' -Recurse -Force`);
    }
  },
);

it.skipIf(windows)(
  "a new terminal's PATH is what the user's login shell exports, not what its startup files print",
  async () => {
    const home = tempDir("arroxy login");
    fs.writeFileSync(
      path.join(home, ".profile"),
      'echo "PATH=/printed/not/exported"\nexport PATH="/from/profile:$PATH"\n',
    );
    expect((await terminalPath(home, "/bin/sh", true))?.[0]).toBe("/from/profile");
  },
);

it.skipIf(windows)(
  "a shell the app doesn't know, or one that doesn't start, gives no PATH",
  async () => {
    const home = tempDir("arroxy login");
    // Shells the OS refuses to run, for which Node throws at once rather
    // than emitting: an empty file (ENOEXEC; Linux hands it to /bin/sh,
    // which prints nothing), and a path through a file (ENOTDIR, on every
    // system here).
    const refused = path.join(home, "refused", "zsh");
    fs.mkdirSync(path.dirname(refused));
    fs.writeFileSync(refused, "");
    fs.chmodSync(refused, 0o755);
    expect({
      tcsh: await terminalPath(home, "/bin/tcsh", true),
      absent: await terminalPath(home, path.join(home, "zsh"), true),
      refused: await terminalPath(home, refused, true),
      throughFile: await terminalPath(home, path.join(refused, "zsh"), true),
    }).toEqual({ tcsh: undefined, absent: undefined, refused: undefined, throughFile: undefined });
  },
);

it.skipIf(windows)(
  "bash's startup file joins the folder at the end of a new terminal's PATH, and Remove leaves the file as it was",
  async () => {
    const home = tempDir("arroxy bash");
    const rc = path.join(home, ".bashrc");
    const own = "alias ll='ls -l'";
    fs.writeFileSync(rc, own);
    const folder = path.join(home, "it's bin");
    const join = startupFileJoin(home, "/bin/bash", "linux", path.join(home, "joined.json"));
    const added = await join.add(folder);
    const searched = await terminalPath(home, "/bin/bash", false);
    await join.remove(folder);
    expect({ added, last: searched?.at(-1), after: fs.readFileSync(rc, "utf8") }).toEqual({
      added: true,
      last: folder,
      after: `${own}\n`,
    });
  },
);

it.skipIf(windows)(
  "a bash user's login file on macOS is the one bash already reads, never a new one that would hide it",
  async () => {
    const home = tempDir("arroxy bash");
    fs.writeFileSync(path.join(home, ".profile"), "export EDITOR=vi\n");
    const folder = path.join(home, ".local", "bin");
    await startupFileJoin(home, "/bin/bash", "darwin", path.join(home, "joined.json")).add(folder);
    expect({
      bashProfile: fs.existsSync(path.join(home, ".bash_profile")),
      searched: (await terminalPath(home, "/bin/bash", true))?.at(-1),
    }).toEqual({ bashProfile: false, searched: folder });
  },
);

it.skipIf(windows)(
  "Remove takes the app's lines from the startup file of a shell the user has since left",
  async () => {
    const home = tempDir("arroxy zsh");
    const zshrc = path.join(home, ".zshrc");
    fs.writeFileSync(zshrc, "setopt autocd\n");
    const joined = path.join(home, "joined.json");
    await startupFileJoin(home, "/bin/zsh", "darwin", joined).add(path.join(home, ".local", "bin"));
    await startupFileJoin(home, "/bin/bash", "darwin", joined).remove(
      path.join(home, ".local", "bin"),
    );
    expect(fs.readFileSync(zshrc, "utf8")).toBe("setopt autocd\n");
  },
);

it.skipIf(windows).each([
  {
    name: "a link to another file",
    make: (rc: string, own: string) => fs.symlinkSync(own, rc),
    link: (own: string) => own,
  },
  {
    name: "a link to nothing",
    make: (rc: string, own: string) => fs.symlinkSync(`${own}.gone`, rc),
    link: (own: string) => `${own}.gone`,
  },
  {
    name: "another name of a file",
    make: (rc: string, own: string) => fs.linkSync(own, rc),
    link: () => 2,
  },
])(
  "a startup file that is $name belongs to whatever manages it: the join leaves it as it is",
  async ({ make, link }) => {
    const home = tempDir("arroxy dotfiles");
    const own = path.join(home, "dotfiles-bashrc");
    fs.writeFileSync(own, "alias ll='ls -l'\n");
    const rc = path.join(home, ".bashrc");
    make(rc, own);
    const join = startupFileJoin(home, "/bin/bash", "linux", path.join(home, "joined.json"));
    expect({
      added: await join.add(path.join(home, "bin")),
      own: fs.readFileSync(own, "utf8"),
      link: fs.lstatSync(rc).isFile() ? fs.lstatSync(rc).nlink : fs.readlinkSync(rc),
      made: fs.existsSync(`${own}.gone`),
    }).toEqual({ added: false, own: "alias ll='ls -l'\n", link: link(own), made: false });
  },
);

it.skipIf(windows || process.getuid?.() === 0)(
  "a startup file the user can't write is left as it is",
  async () => {
    const home = tempDir("arroxy read-only");
    const rc = path.join(home, ".bashrc");
    fs.writeFileSync(rc, "set -o vi\n", { mode: 0o444 });
    const join = startupFileJoin(home, "/bin/bash", "linux", path.join(home, "joined.json"));
    expect({
      added: await join.add(path.join(home, "bin")),
      rc: fs.readFileSync(rc, "utf8"),
      mode: fs.statSync(rc).mode & 0o777,
    }).toEqual({ added: false, rc: "set -o vi\n", mode: 0o444 });
  },
);

it.skipIf(windows)(
  "the join edits the startup file in place, keeping the file and its mode",
  async () => {
    const home = tempDir("arroxy in place");
    const rc = path.join(home, ".bashrc");
    fs.writeFileSync(rc, "set -o vi\n", { mode: 0o600 });
    const before = fs.statSync(rc);
    const join = startupFileJoin(home, "/bin/bash", "linux", path.join(home, "joined.json"));
    const added = await join.add(path.join(home, "bin"));
    const after = fs.statSync(rc);
    expect({ added, same: after.ino === before.ino, mode: after.mode & 0o777 }).toEqual({
      added: true,
      same: true,
      mode: 0o600,
    });
  },
);

it.skipIf(windows || !fs.existsSync("/bin/zsh"))(
  "zsh's startup file is the one in the folder its ZDOTDIR names, so a new terminal finds the command",
  async () => {
    // ASCII: macOS's zsh garbles some other letters of a ZDOTDIR its
    // `.zshenv` sets, which the join then leaves alone.
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy zdotdir it's (&) "));
    dirs.push(home);
    fs.writeFileSync(path.join(home, ".zshenv"), 'ZDOTDIR="$HOME/.config/zsh"\n');
    const folder = path.join(home, "it's bin");
    await startupFileJoin(home, "/bin/zsh", "darwin", path.join(home, "joined.json")).add(folder);
    expect({
      home: fs.existsSync(path.join(home, ".zshrc")),
      last: (await terminalPath(home, "/bin/zsh", true))?.at(-1),
    }).toEqual({ home: false, last: folder });
  },
);

it.skipIf(windows)("fish's file goes in the config folder XDG_CONFIG_HOME names", async () => {
  const home = tempDir("arroxy fish");
  const config = path.join(home, "xdg");
  await startupFileJoin(home, "/usr/bin/fish", "linux", path.join(home, "joined.json"), {
    XDG_CONFIG_HOME: config,
  }).add(path.join(home, "bin"));
  expect({
    xdg: fs.existsSync(path.join(config, "fish", "conf.d", "arroxy.fish")),
    home: fs.existsSync(path.join(home, ".config")),
  }).toEqual({ xdg: true, home: false });
});

it.skipIf(windows)(
  "lines a dotfile manager wiped from the startup file come back at the app's next start, a start where they are adds none, and a file the user deleted stays deleted",
  async () => {
    const { host, place, terminal } = setup();
    terminal.value = ["/usr/bin"];
    const rc = path.join(host.home, ".bashrc");
    fs.mkdirSync(host.home, { recursive: true });
    fs.writeFileSync(rc, "set -o vi\n");
    const joined = {
      ...host,
      place: {
        ...place,
        join: startupFileJoin(host.home, "/bin/bash", "linux", path.join(host.folder, "j.json")),
      },
    };
    await serveCommand(joined).atStart();
    const added = fs.readFileSync(rc, "utf8");
    fs.writeFileSync(rc, "set -o vi\n");
    await serveCommand(joined).atStart();
    const back = fs.readFileSync(rc, "utf8");
    await serveCommand(joined).atStart();
    const again = fs.readFileSync(rc, "utf8");
    fs.rmSync(rc);
    await serveCommand(joined).atStart();
    expect({
      joined: added !== "set -o vi\n",
      back,
      again,
      deleted: !fs.existsSync(rc),
    }).toEqual({ joined: true, back: added, again: added, deleted: true });
  },
);

it.skipIf(windows)(
  "a startup file in a folder that links into a dotfiles repo is left out of it",
  async () => {
    const home = tempDir("arroxy stow");
    const repo = path.join(home, "dotfiles", "fish");
    fs.mkdirSync(repo, { recursive: true });
    fs.mkdirSync(path.join(home, ".config"));
    fs.symlinkSync(repo, path.join(home, ".config", "fish"));
    const join = startupFileJoin(home, "/usr/bin/fish", "linux", path.join(home, "j.json"), {});
    expect({
      added: await join.add(path.join(home, "bin")),
      repo: fs.readdirSync(repo),
    }).toEqual({ added: false, repo: [] });
  },
);

it.runIf(windows)(
  "Remove takes the command and its folder off the PATH while a program still runs it",
  async () => {
    const { host, userPath, first, written } = setup();
    const command = serveCommand(host);
    await command.atStart();
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([k]) => k.toUpperCase() !== "PATH"),
    );
    const running = spawn("arroxy", ["hold"], {
      env: { ...env, PATH: path.dirname(first) },
      stdio: ["pipe", "pipe", "ignore"],
    });
    await new Promise((r) => running.stdout.once("data", r));
    const removed = await command.remove();
    const left = { written: written(), userPath: userPath.value };
    running.stdin.end();
    await new Promise((r) => running.once("exit", r));
    expect({ removed, ...left }).toEqual({
      removed: { _tag: "removed" },
      written: [],
      userPath: "%USERPROFILE%\\bin",
    });
  },
);

// An AppImage stood in for by a script: like the runtime, it tells the app
// its own file, its mount and the name it was started by, then runs the app
// from the mount, here `main.ts`'s first step on Node, with a CLI that only
// opens the app.  Each start leaves a line, and none past `MOST` runs
// anything, so a start that repeats itself ends there.
const MOST = 4;
it.skipIf(windows).each([
  { file: "arroxy", link: undefined },
  { file: "arroxy", link: "arroxy" },
  { file: "Arroxy.AppImage", link: "arroxy" },
])(
  "the command an AppImage runs opens the app once, whatever its file is called: file $file, link $link",
  async ({ file, link }) => {
    const dir = tempDir("arroxy-appimage");
    const src = (rel: string) => JSON.stringify(new URL(rel, import.meta.url).href);
    const starts = path.join(dir, "starts");
    const cli = path.join(dir, "cli.ts");
    fs.writeFileSync(
      cli,
      `import { Effect } from ${JSON.stringify(import.meta.resolve("effect"))};
import { openApp } from ${src("../../client/src/node/connect.ts")};
await Effect.runPromiseExit(openApp(process.env.APPIMAGE)(${JSON.stringify(path.join(dir, "data"))}));`,
    );
    const main = path.join(dir, "main.ts");
    fs.writeFileSync(
      main,
      `import { appendFileSync } from "node:fs";
import { commandArgs, runCommand } from ${src("../src/appImageCommand.ts")};
const args = commandArgs(process.env, [process.argv[0], ...process.argv.slice(2)], process.execPath);
appendFileSync(${JSON.stringify(starts)}, args === undefined ? "app\\n" : "command\\n");
if (args !== undefined)
  process.exit(runCommand({ runtime: process.execPath, entry: ${JSON.stringify(cli)}, args, env: process.env }));`,
    );
    const appImage = path.join(dir, "files", file);
    fs.mkdirSync(path.dirname(appImage));
    const word = (w: string) => `'${w.replaceAll("'", "'\\''")}'`;
    fs.writeFileSync(
      appImage,
      `#!/bin/sh
[ "$(cat ${word(starts)} 2>/dev/null | wc -l)" -lt ${MOST} ] || exit 1
ARGV0="$0" APPIMAGE=${word(appImage)} APPDIR=${word(path.dirname(fs.realpathSync(process.execPath)))} exec ${word(process.execPath)} ${word(main)} "$@"
`,
      { mode: 0o755 },
    );
    const started = link === undefined ? appImage : path.join(dir, link);
    if (link !== undefined) fs.symlinkSync(appImage, started);
    await new Promise((done) => execFile(started, ["task", "list"], done));
    expect(fs.readFileSync(starts, "utf8").trim().split("\n")).toEqual(["command", "app"]);
  },
);
