// The scripts the release gate installs, removes and checks each package
// by (package/install.ts), run for real where this OS has their shell: on
// a fake package of each kind the table lists, in a home and a folder of
// the test's own.  The PowerShell ones run only on Windows, the portable's
// alone, since the installer's would register it with the real user's
// Windows (the gate runs it); elsewhere only what holds without running
// them is checked.

import { execFile } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { userDataFolder } from "@arroxy/os/dataFolder";
import { type Script, scriptCommand, scriptsOf } from "../package/install.ts";
import { type Package, PACKAGES } from "../package/packages.ts";
import { appFolder, commandFolders } from "../src/command.ts";
import { autostartFile, configHome } from "../src/loginItem.ts";

const run = promisify(execFile);

const root = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy install "));
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

// What a fake app prints when it starts.
const STARTED = "the fake app started";
const fakeApp = (file: string) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `#!/bin/sh\necho '${STARTED}'\n`, { mode: 0o755 });
};

// A package of `p`'s kind holding a fake app where the table says its user
// finds it, made with the tools that make such files.
const fakePackage = async (p: Package): Promise<string> => {
  const made = fs.mkdtempSync(path.join(root, "package "));
  const file = path.join(made, p.file);
  const content = path.join(made, "content");
  switch (p.install.by) {
    case "unpacking":
      fakeApp(path.join(content, p.install.app));
      await run("tar", ["-czf", file, "-C", content, p.install.app.split("/")[0]!]);
      break;
    case "copying_from_disk_image":
      fakeApp(path.join(content, p.install.app));
      await run("hdiutil", ["create", "-quiet", "-srcfolder", content, "-volname", "Arroxy", file]);
      break;
    case "making_executable":
      // As downloaded: not yet executable.
      fakeApp(file);
      fs.chmodSync(file, 0o644);
      break;
    default:
      throw new Error(`no fake ${p.install.by} package`);
  }
  return file;
};

// The packages whose scripts run on this OS: bash ones, which Windows
// doesn't run as Linux and macOS do, and a disk image's only on macOS.
// The Flatpak's, which install outside the folder, have their own test.
const runnable = PACKAGES.filter(
  (p) =>
    process.platform !== "win32" &&
    scriptsOf(p)?.install.shell === "bash" &&
    p.install.by !== "installing_with_flatpak" &&
    (p.install.by !== "copying_from_disk_image" || process.platform === "darwin"),
);
const packages = new Map<string, string>();
beforeAll(async () => {
  for (const p of runnable) packages.set(p.file, await fakePackage(p));
});

// Runs `script` as its documented command line does (install.ts, `Script`).
const runScript = async (
  script: Script,
  args: ReadonlyArray<string>,
  env: NodeJS.ProcessEnv,
): Promise<ReadonlyArray<string>> => {
  const dir = fs.mkdtempSync(path.join(root, "script "));
  const file = path.join(dir, script.shell === "bash" ? "script.sh" : "script.ps1");
  fs.writeFileSync(file, script.text);
  const [command = "", ...flags] = scriptCommand(script.shell);
  const { stdout } = await run(command, [...flags, file, ...args], { env });
  return stdout.split(/\r?\n/).filter((l) => l !== "");
};

// A home and an install folder of the test's own, with `vars` set to
// folders in the home.
const machine = (vars: Record<string, string>) => {
  const home = fs.mkdtempSync(path.join(root, "home "));
  const env = {
    PATH: process.env["PATH"],
    TMPDIR: os.tmpdir(),
    HOME: home,
    ...Object.fromEntries(Object.entries(vars).map(([k, v]) => [k, path.join(home, v)])),
  };
  return { home, env, folder: path.join(home, "Apps Folder") };
};

// Where the app leaves the user's things on `p`'s OS, from the modules that
// put them there: the data folder, the `arroxy` command in each folder it
// may go in, and on Linux the login's autostart entry.
const appPlaces = (p: Package, home: string, env: NodeJS.ProcessEnv) => {
  const platform = p.os === "mac" ? "darwin" : "linux";
  const data = userDataFolder(platform, env, home);
  const place = commandFolders(home, appFolder(data), platform);
  return [
    data,
    ...place.folders.map((f) => path.join(f, place.file)),
    ...(platform === "linux" ? [autostartFile(configHome(env, home))] : []),
  ];
};

const plant = (place: string) => {
  fs.mkdirSync(path.dirname(place), { recursive: true });
  fs.writeFileSync(place, "");
};

it.each(runnable)(
  "installs $file as its user does, the app starting from the path it prints, and uninstall takes it away and leaves nothing left lists",
  async (p) => {
    const scripts = scriptsOf(p)!;
    const { env, folder } = machine({});
    const installed = await runScript(scripts.install, [packages.get(p.file)!, folder], env);
    const app = installed.at(-1)!;
    expect(app.startsWith(folder + path.sep)).toBe(true);
    expect((await run(app, [])).stdout.trim()).toBe(STARTED);

    await runScript(scripts.uninstall, [folder], env);
    expect(fs.existsSync(app)).toBe(false);
    // The folder may be the user's, such as Applications.
    expect(fs.existsSync(folder)).toBe(true);
    expect(await runScript(scripts.left, [folder], env)).toEqual([]);
  },
);

// A user who drags a new Arroxy.app onto an old one replaces it, as Finder asks
// ("Replace"), and one who unpacks a new tarball over the old folder's name
// gets the new folder: what only the old one held isn't in the new one, and
// what else the install folder holds stays.
it.each(runnable.filter((p) => ["copying_from_disk_image", "unpacking"].includes(p.install.by)))(
  "installs $file over an installed one by replacing the app's folder, so a file only the old one held is gone and a neighbour in the install folder stays",
  async (p) => {
    const scripts = scriptsOf(p)!;
    const { env, folder } = machine({});
    const old = (await runScript(scripts.install, [packages.get(p.file)!, folder], env)).at(-1)!;
    const stale = path.join(path.dirname(old), "only-in-the-old-one");
    const neighbour = path.join(folder, "a neighbour");
    fs.writeFileSync(stale, "");
    fs.writeFileSync(neighbour, "");

    const app = (await runScript(scripts.install, [packages.get(p.file)!, folder], env)).at(-1)!;
    expect(app).toBe(old);
    expect(fs.existsSync(stale)).toBe(false);
    expect(fs.existsSync(neighbour)).toBe(true);
    expect((await run(app, [])).stdout.trim()).toBe(STARTED);
  },
);

// Skipped where nothing runs: a suite with no test fails the run.
describe.runIf(runnable.length > 0).each([
  { label: "the default folders", vars: {} },
  { label: "XDG folders set", vars: { XDG_DATA_HOME: "xdg data", XDG_CONFIG_HOME: "xdg config" } },
])("with $label", ({ vars }) => {
  it.each(runnable)(
    "left lists exactly what is still there after $file: what install put in the folder, the data folder, the arroxy command and the login autostart",
    async (p) => {
      const scripts = scriptsOf(p)!;
      const { home, env, folder } = machine(vars);
      await runScript(scripts.install, [packages.get(p.file)!, folder], env);
      const installed = fs.readdirSync(folder).map((f) => path.join(folder, f));
      const places = appPlaces(p, home, env);
      for (const place of places) plant(place);

      expect((await runScript(scripts.left, [folder], env)).toSorted()).toEqual(
        [...installed, ...places].toSorted(),
      );
    },
  );
});

// A systemctl that answers `--user show-environment` with `lines`, in
// the form systemctl(1) documents: VARIABLE=value, or VARIABLE=$'value'
// where the value has whitespace or characters special to the shell.
const systemctl = (lines: ReadonlyArray<string>) => {
  const bin = fs.mkdtempSync(path.join(root, "bin "));
  fs.writeFileSync(
    path.join(bin, "systemctl"),
    `#!/bin/sh
[ "$*" = "--user show-environment" ] || exit 1
cat <<'EOF'
${lines.join("\n")}
EOF
`,
    { mode: 0o755 },
  );
  return bin;
};

describe.skipIf(process.platform === "win32")("node, on a bash OS", () => {
  // A fake app that prints its Node mode, the session it reached and its
  // arguments, and exits 3.
  const app = path.join(root, "node app", "arroxy");
  fs.mkdirSync(path.dirname(app), { recursive: true });
  fs.writeFileSync(
    app,
    [
      "#!/bin/sh",
      'echo "node=$ELECTRON_RUN_AS_NODE"',
      'echo "display=${DISPLAY:-} wayland=${WAYLAND_DISPLAY:-} xauth=${XAUTHORITY:-}"',
      'echo "runtime=${XDG_RUNTIME_DIR:-} bus=${DBUS_SESSION_BUS_ADDRESS:-} type=${XDG_SESSION_TYPE:-}"',
      'printf "%s\\n" "$@"',
      "exit 3",
    ].join("\n"),
    { mode: 0o755 },
  );
  const node = async (
    name: Package["name"],
    env: NodeJS.ProcessEnv,
    args: ReadonlyArray<string> = ["--report", "a report.json"],
    cwd?: string,
    file = app,
  ) => {
    const script = scriptsOf(PACKAGES.find((p) => p.name === name && scriptsOf(p) !== undefined)!)!;
    const dir = fs.mkdtempSync(path.join(root, "script "));
    const nodeScript = path.join(dir, "node.sh");
    fs.writeFileSync(nodeScript, script.node.text);
    const [command = "", ...flags] = scriptCommand(script.node.shell);
    return run(command, [...flags, nodeScript, file, ...args], {
      env,
      ...(cwd ? { cwd } : {}),
    }).then(
      () => ({ code: 0, stdout: "", stderr: "" }),
      (e: { code: number; stdout: string; stderr: string }) => e,
    );
  };

  it("on Linux, runs the app as Node with its arguments in the desktop session the user's systemd manager names, answering its exit code, rather than in SSH's", async () => {
    const bin = systemctl([
      "DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/1000/bus",
      "DISPLAY=:0",
      "LANG=C.UTF-8",
      "WAYLAND_DISPLAY=wayland-0",
      "XAUTHORITY=/run/user/1000/gdm/Xauthority",
      "XDG_RUNTIME_DIR=$'/run/user/1000 a'",
      "XDG_SESSION_TYPE=wayland",
    ]);
    const ran = await node("tar.gz", {
      PATH: `${bin}${path.delimiter}${process.env["PATH"]}`,
      DISPLAY: "localhost:10.0",
      XAUTHORITY: "/home/gate/.Xauthority",
      XDG_RUNTIME_DIR: "/run/user/1000",
      XDG_SESSION_TYPE: "tty",
    });
    expect(ran.code).toBe(3);
    expect(ran.stdout.split("\n")).toEqual([
      "node=1",
      "display=:0 wayland=wayland-0 xauth=/run/user/1000/gdm/Xauthority",
      "runtime=/run/user/1000 a bus=unix:path=/run/user/1000/bus type=wayland",
      "--report",
      "a report.json",
      "",
    ]);
  });

  it("on Linux, fails saying so when the user's systemd manager knows no graphical session, never starting the app", async () => {
    const bin = systemctl(["HOME=/home/gate", "XDG_RUNTIME_DIR=/run/user/1000"]);
    const ran = await node("tar.gz", {
      PATH: `${bin}${path.delimiter}${process.env["PATH"]}`,
      DISPLAY: "localhost:10.0",
    });
    expect(ran.code).not.toBe(0);
    expect(ran.stdout).toBe("");
    expect(ran.stderr).toMatch(/no graphical session/);
  });

  it("passes each argument naming a path in an existing folder to the app as an absolute path, since a launcher may start it in another folder, and any other as it is", async () => {
    const home = fs.mkdtempSync(path.join(root, "home "));
    const work = path.join(home, "arroxy-gate");
    fs.mkdirSync(work);
    const ran = await node(
      "dmg",
      { PATH: process.env["PATH"] },
      [
        "arroxy-gate/journey.mjs",
        "--report",
        "arroxy-gate/a report.json",
        "/at the root",
        "no folder/x",
        "60",
      ],
      home,
    );
    expect(ran.code).toBe(3);
    const real = fs.realpathSync(work);
    // After the fake app's lines of its Node mode and session.
    expect(
      ran.stdout
        .split("\n")
        .filter((l) => l !== "")
        .slice(3),
    ).toEqual([
      `${real}/journey.mjs`,
      "--report",
      `${real}/a report.json`,
      "/at the root",
      "no folder/x",
      "60",
    ]);
  });

  // A stand-in AppImage, modeled on the type 2 runtime's `--appimage-mount`
  // (AppImageKit's runtime.c): it mounts the app, prints where and keeps
  // the mount until it is ended.  Started any other way it is its launcher,
  // AppRun, which on Ubuntu 24.04 on puts --no-sandbox first, as Node mode
  // refuses ("bad option").
  it("on Linux, runs the AppImage's own binary as Node from its mount, as its runtime would set it up, never through its launcher, and ends the mount", async () => {
    const appImage = path.join(fs.mkdtempSync(path.join(root, "appimage ")), "Arroxy.AppImage");
    const mounts = fs.mkdtempSync(path.join(root, "mounts "));
    // The app's binary in it, which prints its Node mode, what the runtime
    // set and its arguments, and exits 3.
    const binary = path.join(mounts, "binary");
    fs.writeFileSync(
      binary,
      [
        "#!/bin/sh",
        'echo "node=$ELECTRON_RUN_AS_NODE"',
        'echo "appimage=${APPIMAGE:-}"',
        'echo "appdir=${APPDIR:-}"',
        'echo "mount=$(dirname "$0")"',
        'printf "%s\\n" "$@"',
        "exit 3",
      ].join("\n"),
      { mode: 0o755 },
    );
    fs.writeFileSync(
      appImage,
      [
        "#!/bin/sh",
        '[ "${1:-}" = --appimage-mount ] || { echo "bad option: --no-sandbox" >&2; exit 9; }',
        `d=$(mktemp -d "${mounts}/.mount_XXXXXX")`,
        `cp "${binary}" "$d/arroxy-app"`,
        // Started before the trap, so it never inherits the trap's handler: a
        // TERM reaching it before its exec would be caught and lost, and it
        // would outlive the mount. Its stdio goes nowhere, so an orphan can't
        // hold the pipes the test waits on.
        "sleep 1000 </dev/null >/dev/null 2>&1 & s=$!",
        // Killed by the signal, as the runtime, which handles none.
        "trap 'kill $s 2>/dev/null; rm -rf \"$d\"; trap - TERM INT; kill -TERM $$' TERM INT",
        'echo "$d"',
        'wait "$s"',
      ].join("\n"),
      { mode: 0o755 },
    );
    const bin = systemctl(["DISPLAY=:0", "XDG_RUNTIME_DIR=/run/user/1000"]);
    const ran = await node(
      "appimage",
      { PATH: `${bin}${path.delimiter}${process.env["PATH"]}` },
      ["--report", "a report.json"],
      undefined,
      appImage,
    );
    expect(ran.code).toBe(3);
    const [node1, appimage, appdir = "", mount = "", ...rest] = ran.stdout.split("\n");
    expect(path.dirname(mount.slice("mount=".length))).toBe(mounts);
    expect([node1, appimage, appdir, ...rest]).toEqual([
      "node=1",
      `appimage=${appImage}`,
      `appdir=${mount.slice("mount=".length)}`,
      "--report",
      "a report.json",
      "",
    ]);
    // Ended with the script.
    expect(fs.readdirSync(mounts)).toEqual(["binary"]);
  });

  it("on macOS, runs the app as Node with its arguments, answering its exit code", async () => {
    const ran = await node("dmg", { PATH: process.env["PATH"] });
    expect(ran.code).toBe(3);
    expect(
      ran.stdout.split("\n").filter((l) => l.startsWith("node=") || l.includes("report")),
    ).toEqual(["node=1", "--report", "a report.json"]);
  });
});

// A stand-in for flatpak 1.16's `--user` install, run and uninstall,
// hand-written from flatpak-install(1), flatpak-run(1), flatpak-uninstall(1)
// and flatpak(1)'s FILE FORMATS: an install goes into the user's data
// folder's `flatpak/app/<id>`, and `run` makes the app's `~/.var/app/<id>`
// and starts the command, `/app` being the installed files, with `--env`'s
// variables, in a sandbox that reaches only the `--filesystem` folders,
// which it tells the app in SANDBOX_GRANTS.  Stricter than flatpak on
// purpose, it starts the app outside the caller's folder, where flatpak
// starts it there when the sandbox reaches it and in the home otherwise,
// so a relative path the app is given reaches nothing.  Its bundle is a
// tar of the app's id and files.
const FAKE_FLATPAK = `#!/bin/bash
set -eu
data=\${XDG_DATA_HOME:-$HOME/.local/share}
case "$1" in
install|uninstall)
  what=$1
  shift
  user=
  for a in "$@"; do
    case "$a" in
      --user) user=1 ;;
      --noninteractive|-y) ;;
      -*) echo "flatpak $what: $a" >&2; exit 1 ;;
      *) target=$a ;;
    esac
  done
  [ -n "$user" ] || { echo "flatpak $what: only --user here" >&2; exit 1; }
  if [ "$what" = install ]; then
    id=$(tar -xOzf "$target" ./id)
    mkdir -p "$data/flatpak/app/$id"
    tar -xzf "$target" -C "$data/flatpak/app/$id"
  else
    [ -d "$data/flatpak/app/$target" ] || { echo "$target is not installed" >&2; exit 1; }
    rm -rf "$data/flatpak/app/$target"
  fi
  ;;
run)
  shift
  grants=
  command=
  while :; do
    case "$1" in
      --env=*) export "\${1#--env=}" ;;
      --filesystem=*) grants="$grants:\${1#--filesystem=}" ;;
      --command=*) command=\${1#--command=} ;;
      -*) echo "flatpak run: $1" >&2; exit 1 ;;
      *) break ;;
    esac
    shift
  done
  id=$1
  shift
  files=$data/flatpak/app/$id/files
  [ -d "$files" ] || { echo "$id is not installed" >&2; exit 1; }
  mkdir -p "$HOME/.var/app/$id"
  cd /
  SANDBOX_GRANTS=$grants exec "$files/\${command#/app/}" "$@"
  ;;
*) exit 1 ;;
esac
`;

it.skipIf(process.platform === "win32").each([
  { label: "the default folders", vars: {} },
  { label: "XDG_DATA_HOME set", vars: { XDG_DATA_HOME: "xdg data" } },
])(
  "with $label, installs the Flatpak by flatpak for the user, outside the folder; runs its binary as Node in its sandbox, which reaches its path arguments' folders that exist; uninstall takes it away, and left lists it and the app's folder flatpak keeps",
  async ({ vars }) => {
    const p = PACKAGES.find((q) => q.install.by === "installing_with_flatpak")!;
    if (p.install.by !== "installing_with_flatpak") throw new Error("no Flatpak in the table");
    const scripts = scriptsOf(p)!;
    const { home, env, folder } = machine(vars);
    const bin = systemctl(["DISPLAY=:0", "XDG_RUNTIME_DIR=/run/user/1000"]);
    fs.writeFileSync(path.join(bin, "flatpak"), FAKE_FLATPAK, { mode: 0o755 });
    env.PATH = `${bin}${path.delimiter}${env.PATH}`;

    // The bundle: the id, and an app that prints its Node mode and whether
    // it reaches each path argument, and exits 3.
    const made = fs.mkdtempSync(path.join(root, "package "));
    fs.writeFileSync(path.join(made, "id"), p.install.id);
    const binary = path.join(made, "files", path.posix.relative("/app", p.install.app));
    fs.mkdirSync(path.dirname(binary), { recursive: true });
    fs.writeFileSync(
      binary,
      `#!/bin/sh
echo "node=\${ELECTRON_RUN_AS_NODE:-}"
for a in "$@"; do
  case "$a" in
    /*)
      r="can't reach"
      IFS=:
      for g in $SANDBOX_GRANTS; do case "$a" in "$g"/*) [ -n "$g" ] && r=reaches ;; esac; done
      unset IFS
      echo "$r $a" ;;
    */*) echo "can't reach $a" ;;
    *) echo "$a" ;;
  esac
done
exit 3
`,
      { mode: 0o755 },
    );
    const bundle = path.join(made, p.file);
    await run("tar", ["-czf", bundle, "-C", made, "./id", "./files"]);

    const app = (await runScript(scripts.install, [bundle, folder], env)).at(-1)!;
    expect(app).toBe(p.install.app);
    expect(fs.existsSync(folder)).toBe(false);

    // As the gate runs it: from the home, its files under arroxy-gate.
    fs.mkdirSync(path.join(home, "arroxy-gate"));
    // As the script finds it: by the physical path it starts in.
    const work = path.join(fs.realpathSync(home), "arroxy-gate");
    const elsewhere = fs.mkdtempSync(path.join(root, "elsewhere "));
    const dir = fs.mkdtempSync(path.join(root, "script "));
    fs.writeFileSync(path.join(dir, "node.sh"), scripts.node.text);
    const ran = await run(
      "bash",
      [
        path.join(dir, "node.sh"),
        app,
        "arroxy-gate/journey.mjs",
        "--report",
        "arroxy-gate/a report.json",
        "--step-limit",
        "3",
        "--app-log",
        path.join(elsewhere, "app.log"),
        "arroxy-gate/no folder/x",
      ],
      { env, cwd: home },
    ).then(
      () => ({ code: 0, stdout: "" }),
      (e: { code: number; stdout: string }) => e,
    );
    expect(ran.code).toBe(3);
    expect(ran.stdout.split("\n").filter((l) => l !== "")).toEqual([
      "node=1",
      `reaches ${work}/journey.mjs`,
      "--report",
      `reaches ${work}/a report.json`,
      "--step-limit",
      "3",
      "--app-log",
      `reaches ${path.join(elsewhere, "app.log")}`,
      "can't reach arroxy-gate/no folder/x",
    ]);

    const data = (env as NodeJS.ProcessEnv)["XDG_DATA_HOME"] ?? path.join(home, ".local", "share");
    const installed = path.join(data, "flatpak", "app", p.install.id);
    const kept = path.join(home, ".var", "app", p.install.id);
    expect((await runScript(scripts.left, [folder], env)).toSorted()).toEqual(
      [installed, kept].toSorted(),
    );
    await runScript(scripts.uninstall, [folder], env);
    expect(fs.existsSync(installed)).toBe(false);
    expect(await runScript(scripts.left, [folder], env)).toEqual([kept]);
  },
);

it.runIf(process.platform === "win32")(
  "runs the Windows portable as Node, answering its exit code, with each argument naming a path in an existing folder made absolute, since its launcher starts the app in another folder, and any other as it is",
  async () => {
    const p = PACKAGES.find((q) => q.target === "portable")!;
    const scripts = scriptsOf(p)!;
    const home = fs.mkdtempSync(path.join(root, "home "));
    const work = path.join(home, "arroxy-gate");
    fs.mkdirSync(work);
    // The app: Node itself, printing its Node mode and the arguments after
    // its script, and exiting 3.
    const printer = path.join(work, "print.js");
    fs.writeFileSync(
      printer,
      [
        "console.log(`node=${process.env.ELECTRON_RUN_AS_NODE}`);",
        "for (const a of process.argv.slice(2)) console.log(a);",
        "process.exit(3);",
      ].join("\n"),
    );
    const script = path.join(fs.mkdtempSync(path.join(root, "script ")), "node.ps1");
    fs.writeFileSync(script, scripts.node.text);
    const [command = "", ...flags] = scriptCommand(scripts.node.shell);
    const ran = await run(
      command,
      [
        ...flags,
        script,
        process.execPath,
        "arroxy-gate/print.js",
        "--report",
        "arroxy-gate/a report.json",
        "arroxy-gate\\b.json",
        "no folder/x",
        "https://example.test/x",
        "60",
      ],
      { cwd: home },
    ).then(
      () => ({ code: 0, stdout: "" }),
      (e: { code: number; stdout: string }) => e,
    );
    expect(ran.code).toBe(3);
    expect(ran.stdout.split(/\r?\n/).filter((l) => l !== "")).toEqual([
      "node=1",
      "--report",
      path.join(work, "a report.json"),
      path.join(work, "b.json"),
      "no folder/x",
      "https://example.test/x",
      "60",
    ]);
  },
);

it.runIf(process.platform === "win32")(
  "installs the Windows portable with PowerShell where its user would, left listing it and the data folder until uninstall and the user take them away",
  async () => {
    const p = PACKAGES.find((q) => q.target === "portable")!;
    const scripts = scriptsOf(p)!;
    const home = fs.mkdtempSync(path.join(root, "home "));
    const env = {
      ...process.env,
      USERPROFILE: home,
      APPDATA: path.join(home, "AppData", "Roaming"),
      LOCALAPPDATA: path.join(home, "AppData", "Local"),
    };
    // Named as a user's folder may be, in letters the console's code page
    // lacks, which the script prints back whole.
    const folder = path.join(home, "Тека 文件夹");
    const made = fs.mkdtempSync(path.join(root, "package "));
    const file = path.join(made, p.file);
    fs.writeFileSync(file, "a portable");

    // Only what is under the test's home: left also reads the real user's
    // PATH and Run value in the registry, which an Arroxy install on this
    // machine may have left and the test can't move.
    const left = async () =>
      (await runScript(scripts.left, [folder], env)).filter((l) => l.startsWith(home + path.sep));

    const installed = (await runScript(scripts.install, [file, folder], env)).at(-1)!;
    expect(installed).toBe(path.join(folder, p.file));
    expect(fs.readFileSync(installed, "utf8")).toBe("a portable");
    const data = userDataFolder("win32", env, home);
    fs.mkdirSync(data, { recursive: true });
    expect((await left()).toSorted()).toEqual([installed, data].toSorted());

    await runScript(scripts.uninstall, [folder], env);
    expect(fs.existsSync(installed)).toBe(false);
    expect(await left()).toEqual([data]);
    fs.rmSync(data, { recursive: true });
    expect(await left()).toEqual([]);
  },
);

it("has the NSIS installer's left name the installed apps' entry under the GUID electron-builder registers the app id by", () => {
  const nsis = PACKAGES.find((p) => p.target === "nsis")!;
  // builder-util-runtime 9.7.0's `UUID.v5("com.arroxy.app", <electron-builder's
  // namespace>)`, run on 2026-11-18, as app-builder-lib 26.18.0's NsisTarget
  // calls it.
  expect(scriptsOf(nsis)!.left.text).toContain(
    "'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\676f1cb1-b4d3-53ac-88ee-2c2f796d54e2'",
  );
});

// Windows PowerShell 5.1 reads a script without a byte-order mark in the
// system's ANSI code page; ASCII reads the same in every one, so the
// scripts stay ASCII rather than carry a mark.
it("writes the PowerShell scripts in plain ASCII, which Windows PowerShell reads as written without a byte-order mark", () => {
  const powershell = PACKAGES.flatMap((p) => Object.values(scriptsOf(p) ?? {})).filter(
    (s) => s.shell === "powershell",
  );
  expect(powershell.length).toBeGreaterThan(0);
  expect(powershell.filter((s) => /[^\t\n\r -~]/.test(s.text))).toEqual([]);
});
