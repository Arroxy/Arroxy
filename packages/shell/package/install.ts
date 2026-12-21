// How a user installs each package of the release table (packages.ts),
// removes it, and what that leaves behind, as scripts a clean machine runs
// without Node: the release gate's step 2.  The release build puts
// each commit's own scripts beside its journey bundle
// (scripts/release-build.ts), so the gate installs a candidate, and later
// its parent, by that commit's rules.
//
// Where a script names a place the app keeps things, the place comes from
// the module that owns it, run here on stand-ins for the variables the
// script reads at run time (`Dialect`), never written out again.

import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { userDataFolder } from "@arroxy/os/dataFolder";
import { appFolder, commandFolders } from "../src/command.ts";
import { APP_ID, APP_NAME, PRODUCT_NAME } from "../src/identity.ts";
import { autostartFile, configHome, RUN_KEY, RUN_VALUE } from "../src/loginItem.ts";
import { NSIS_INCLUDE } from "./config.ts";
import type { Install, Package } from "./packages.ts";

/**
 * A script and the shell that runs it, by `scriptCommand`.  A script exits
 * non-zero when it fails.  The PowerShell ones are plain ASCII.
 */
export interface Script {
  readonly shell: "bash" | "powershell";
  readonly text: string;
}

/**
 * The command line that runs a script of `shell`, the script's file and
 * its arguments following: `bash` on Linux and macOS, Windows PowerShell
 * 5.1 (which every Windows has) by `-File` on Windows, never prompting.
 */
export const scriptCommand = (shell: Script["shell"]): ReadonlyArray<string> =>
  shell === "bash"
    ? ["bash"]
    : ["powershell", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File"];

/**
 * One package's scripts, run in this order on one machine.  What each prints
 * on stdout to a pipe or a file is UTF-8, every letter whole in any code page.
 */
export interface Scripts {
  // `<package file> <folder>`: installs the package into the folder as its
  // user does, making the folder if it isn't there.  The last line on
  // stdout is the absolute path of the binary a user starts: the app's
  // executable, or the file itself where that is what runs (the AppImage,
  // the portable).  An install of the app's folder or bundle (the tarball,
  // the disk image) replaces what an earlier install of it put there, and
  // touches nothing else in the folder.  The Flatpak installs for the user where flatpak keeps
  // its apps, leaving the folder alone, and its path is the app's binary
  // inside its sandbox; installing its runtime needs Flathub, as a user's
  // install does.
  readonly install: Script;
  // `<app> <args...>`: runs `app`, the path install printed, as Node
  // (`ELECTRON_RUN_AS_NODE=1`) with `args`, which hold no double quote and
  // don't end in a backslash, and exits with its exit code once it has
  // ended.  Each argument holding a slash (on Windows, or a backslash) whose
  // folder exists passes to the app as an absolute path, since a launcher
  // may start the app in another folder (the portable's does); any other
  // passes as it is.  On Linux it runs in the desktop session the user's
  // systemd manager knows (the machine logs its user in to one), failing
  // when there is none, since a bare SSH session has no display.  On
  // Windows it runs
  // in SSH's session 0, the app's stdout and stderr going to files beside
  // the script, which it prints once the app has ended: started with
  // ELECTRON_RUN_AS_NODE, Electron's binary, a GUI program, may otherwise
  // not reach SSH's pipes.  The Flatpak's runs inside its sandbox, which
  // for this run also reaches the folder of each such path.
  readonly node: Script;
  // `<folder>`: removes what install put there as its user does, returning
  // once it's gone: the package's uninstaller where it has one, else
  // deleting the file, folder or bundle install made, or flatpak's
  // uninstall.  The folder itself stays unless the uninstaller removes it,
  // since it may be the user's (Applications).
  readonly uninstall: Script;
  // `<folder>`: what is still on the machine, one per line, nothing when
  // clean: what install put in the folder (or the folder, for an
  // uninstaller's install), the data folder, the `arroxy` command (and on
  // Windows its entry in the user's PATH, as `HKCU:\Environment\Path`),
  // the login's start of the app (an autostart file, or on Windows its Run
  // value as `<key>\<value name>`), and for NSIS's installer its
  // shortcuts, its entry in the installed apps (a registry key), WinGet's
  // mark and start at login as an update keeps it (registry values); not the PATH lines the app
  // may add to a shell's startup file on Linux and macOS, which only the
  // user's shell can find (command.ts, `startupFileJoin`).  The data
  // folder stays by design (packages/os/src/dataFolder.ts),
  // and nothing a user removes by deleting takes the command or the login
  // item away, so what is listed is for the gate to judge, not a failure
  // here.  For the Flatpak, which has no command or login item, its app in
  // flatpak's user installation and its folder under `~/.var/app`, which
  // holds everything it kept and which flatpak's uninstall keeps; not the
  // runtime and remote its install added, which flatpak shares with every
  // app of the user's and keeps for them.
  readonly left: Script;
}

/**
 * `p`'s scripts, in the shell its OS has.  None for the updater's file,
 * which no one installs by hand.
 */
export const scriptsOf = (p: Package): Scripts | undefined => {
  const install = p.install;
  if (install.by === "updater") return undefined;
  const d = p.os === "win" ? powershell : bash;
  const head = (what: string, args: string) =>
    `${d.comment(`${p.file}: ${what}. Arguments: ${args}. Written by packages/shell/package/install.ts.`)}\n`;
  return {
    install: {
      shell: d.shell,
      text:
        head(
          "installs it as its user does; prints the app's path last",
          "<package file> <folder>",
        ) +
        d.prologue(
          ["package", "folder"],
          install.by !== "running" && install.by !== "installing_with_flatpak",
        ) +
        installBody(d, p, install),
    },
    node: {
      shell: d.shell,
      text:
        head("runs the installed app as Node, with its exit code", "<app> <args...>") +
        nodeBody(p, install),
    },
    uninstall: {
      shell: d.shell,
      text:
        head("removes it as its user does", "<folder>") +
        d.prologue(["folder"], false) +
        uninstallBody(d, p, install),
    },
    left: {
      shell: d.shell,
      text:
        head("lists what is left on this machine, one per line", "<folder>") +
        d.prologue(["folder"], false) +
        leftBody(d, p, install),
    },
  };
};

// A way of installing a package by hand.
type ByHand = Exclude<Install, { by: "updater" }>;

// What a package's install puts in the folder, relative to it; "" for an
// uninstaller's install, which owns the whole folder.
const placed = (p: Package, install: ByHand): string => {
  switch (install.by) {
    case "running":
      return "";
    case "copying_from_disk_image":
      return install.bundle;
    case "unpacking":
      return install.app.split("/")[0]!;
    case "making_executable":
    case "placing":
      return p.file;
    case "installing_with_flatpak":
      throw new Error(`${p.file}: flatpak installs outside the folder`);
  }
};

const installBody = (d: Dialect, p: Package, install: ByHand) => {
  const at = (rel: string) => d.word(d.join(d.variable("folder"), rel));
  switch (install.by) {
    case "running":
      d.only("powershell", p);
      // Unattended, the folder last and unquoted, as NSIS reads `/D=`.
      return [
        ...waitRun("$package", `${d.literal([...install.silent, "/D="].join(" "))} + $folder`),
        d.print(at(install.app)),
      ].join("\n");
    case "copying_from_disk_image":
      d.only("bash", p);
      return [
        "mount=$(mktemp -d)",
        'hdiutil attach -nobrowse -noautoopen -readonly -mountpoint "$mount" "$package" >/dev/null',
        'trap \'hdiutil detach "$mount" >/dev/null && rmdir "$mount"\' EXIT',
        // As Finder's "Replace" does: the new bundle, not a merge into the old one's files.
        d.remove(at(install.bundle)),
        `ditto "$mount"/${d.literal(install.bundle)} ${at(install.bundle)}`,
        `printf '%s\\n' ${at(install.app)}`,
      ].join("\n");
    case "unpacking":
      d.only("bash", p);
      return [
        // The app's folder is replaced whole, as a user who unpacks a new one beside the old does.
        d.remove(at(placed(p, install))),
        'tar -xzf "$package" -C "$folder"',
        `printf '%s\\n' ${at(install.app)}`,
      ].join("\n");
    case "making_executable":
      d.only("bash", p);
      return [
        d.copy("package", at(p.file)),
        `chmod +x ${at(p.file)}`,
        `printf '%s\\n' ${at(p.file)}`,
      ].join("\n");
    case "placing":
      return [d.copy("package", at(p.file)), d.print(at(p.file))].join("\n");
    case "installing_with_flatpak":
      d.only("bash", p);
      return [
        "command -v flatpak >/dev/null || { echo \"flatpak isn't installed: a Flatpak's user installs it first\" >&2; exit 1; }",
        // A bundle names its runtime's repository, which `-y` adds as its
        // user agrees to (flatpak-install(1)).
        'flatpak install --user --noninteractive -y "$package" >&2',
        `printf '%s\\n' ${d.literal(install.app)}`,
      ].join("\n");
  }
};

const uninstallBody = (d: Dialect, p: Package, install: ByHand) => {
  const u = p.uninstall;
  switch (u.by) {
    case "running":
      // NSIS's uninstaller copies itself to the temporary folder, starts
      // that copy and returns at once, so a caller can't wait for it; run
      // from elsewhere with `_?=<folder>`, last and unquoted, it removes
      // the folder in place and returns when done (NSIS's manual, 3.2.2,
      // "Uninstaller Specific Options").  electron-builder's own installer
      // removes the previous install so (app-builder-lib 26.18.0,
      // `templates/nsis/include/installUtil.nsh`).
      if (p.target !== "nsis") throw new Error(`${p.file}: only NSIS's uninstaller is known`);
      d.only("powershell", p);
      return [
        `$copy = Join-Path ([IO.Path]::GetTempPath()) ('arroxy-uninstall-' + [guid]::NewGuid() + '.exe')`,
        `Copy-Item -LiteralPath ${d.word(d.join(d.variable("folder"), u.file))} -Destination $copy`,
        "try {",
        ...waitRun("$copy", `${d.literal([...u.silent, "_?="].join(" "))} + $folder`).map(
          (l) => `  ${l}`,
        ),
        "} finally {",
        "  Remove-Item -LiteralPath $copy -Force -ErrorAction SilentlyContinue",
        "}",
      ].join("\n");
    case "deleting":
      return d.remove(d.word(d.join(d.variable("folder"), placed(p, install))));
    case "uninstalling_with_flatpak":
      d.only("bash", p);
      return `flatpak uninstall --user --noninteractive -y ${d.literal(u.id)} >&2`;
  }
};

// PowerShell that starts a process by `Start-Process` with `parameters`
// and waits for it alone, as `$p`: `Start-Process -Wait` would also wait
// for whatever it starts.  Reading `Handle` first keeps the exit code,
// which .NET otherwise loses for a process `Start-Process` started.
const startWait = (parameters: string) => [
  `$p = Start-Process ${parameters} -PassThru`,
  "$null = $p.Handle",
  "$p.WaitForExit()",
];

// PowerShell that runs `file` with `args` (expressions) and waits for it,
// failing on a non-zero exit.
const waitRun = (file: string, args: string) => [
  ...startWait(`-FilePath ${file} -ArgumentList (${args})`),
  `if ($p.ExitCode -ne 0) { throw "${file} exited with $($p.ExitCode)" }`,
];

// The variables a program needs to reach the desktop session: its display
// (X11's or Wayland's), X11's cookie file, which GDM keeps in the runtime
// folder, the runtime folder, its session bus, and which of X11 or Wayland
// it is, by which Electron picks its display: SSH's own (`tty`) has it
// take X11, which a Flatpak on a Wayland session isn't given.
const SESSION = [
  "DISPLAY",
  "WAYLAND_DISPLAY",
  "XAUTHORITY",
  "XDG_RUNTIME_DIR",
  "DBUS_SESSION_BUS_ADDRESS",
  "XDG_SESSION_TYPE",
];

const nodeBody = (p: Package, install: ByHand) => {
  if (p.os === "win")
    return [
      "$ErrorActionPreference = 'Stop'",
      "if ($args.Count -lt 1) { throw 'usage: <app> <args...>' }",
      "$app, $rest = $args",
      // Start-Process joins its arguments with spaces, quoting none.
      "$words = @(foreach ($w in $rest) {",
      "  if ($w -match '\"|\\\\$') { throw \"can't pass $w to the app\" }",
      // An argument that isn't a path, such as a link, passes as it is.
      "  if ($w -match '[\\\\/]') { try { $d = Split-Path -Parent $w; if ($d -ne '' -and (Test-Path -LiteralPath $d -PathType Container)) { $w = Join-Path (Resolve-Path -LiteralPath $d).ProviderPath (Split-Path -Leaf $w) } } catch {} }",
      "  '\"' + $w + '\"'",
      "})",
      "$out = $PSCommandPath + '.stdout'",
      "$err = $PSCommandPath + '.stderr'",
      "$start = @{ FilePath = $app; NoNewWindow = $true; RedirectStandardOutput = $out; RedirectStandardError = $err }",
      "if ($words.Count -gt 0) { $start.ArgumentList = $words }",
      "$env:ELECTRON_RUN_AS_NODE = '1'",
      ...startWait("@start"),
      "foreach ($f in @(@($out, [Console]::OpenStandardOutput()), @($err, [Console]::OpenStandardError()))) {",
      "  $b = [IO.File]::ReadAllBytes($f[0])",
      "  $f[1].Write($b, 0, $b.Length)",
      "  $f[1].Flush()",
      "}",
      "exit $p.ExitCode",
    ].join("\n");
  const lines = ["set -eu", "app=${1:?usage: <app> <args...>}", "shift"];
  if (p.os === "linux")
    lines.push(
      // The user's systemd manager, which an SSH session reaches by its
      // XDG_RUNTIME_DIR, holds what the desktop session gave it; systemd
      // writes each line for a shell to read back, escaping a value as
      // $'...' where it needs it (systemctl(1), show-environment).
      "session=$(systemctl --user show-environment) || { echo \"the user's systemd manager can't be reached, so there is no desktop session to run the app in\" >&2; exit 1; }",
      `unset ${SESSION.join(" ")}`,
      "while IFS= read -r line; do",
      `  case "$line" in ${SESSION.map((v) => `${v}=*`).join("|")}) eval "export $line" ;; esac`,
      'done <<<"$session"',
      'if [ -z "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]; then',
      '  echo "no graphical session: systemctl --user show-environment names no DISPLAY or WAYLAND_DISPLAY; log $(id -un) in to the desktop, as automatic login does" >&2',
      "  exit 1",
      "fi",
    );
  const flatpak = install.by === "installing_with_flatpak";
  lines.push(
    ...(flatpak ? ["grants=()"] : []),
    "args=()",
    'for a in "$@"; do',
    '  case "$a" in',
    "    */*)",
    '      d=$(dirname -- "$a")',
    '      if [ -d "$d" ]; then',
    '        d=$(CDPATH= cd -- "$d" >/dev/null && pwd)',
    ...(flatpak ? ['        grants+=("--filesystem=$d")'] : []),
    '        a="${d%/}/$(basename -- "$a")"',
    "      fi",
    "      ;;",
    "  esac",
    '  args+=("$a")',
    "done",
  );
  if (install.by === "making_executable") {
    // The AppImage's launcher (AppRun) puts --no-sandbox first where the
    // system refuses user namespaces, which Node mode refuses ("bad
    // option"), so the app's own binary runs from the AppImage's mount, as
    // the app's daemon and command do, with what the runtime would set:
    // `APPIMAGE`, the file, and `APPDIR`, the mount.  The mount lasts as
    // long as the process that made it, which no signal handler ends
    // cleanly, so the trap ignores how it ends: the script's code is the
    // app's.
    lines.push(
      "pipe=$(mktemp -d)",
      'mkfifo "$pipe/mount"',
      '"$app" --appimage-mount >"$pipe/mount" &',
      "mounter=$!",
      `trap 'kill "$mounter" 2>/dev/null || :; wait "$mounter" 2>/dev/null || :; rm -rf -- "$pipe"' EXIT`,
      'IFS= read -r mnt <"$pipe/mount" || { echo "the AppImage didn\'t mount" >&2; exit 1; }',
      "code=0",
      `APPIMAGE="$app" APPDIR="$mnt" ELECTRON_RUN_AS_NODE=1 "$mnt/${APP_NAME}" \${args[@]+"\${args[@]}"} || code=$?`,
      'exit "$code"',
    );
    return lines.join("\n");
  }
  if (!flatpak) {
    lines.push('ELECTRON_RUN_AS_NODE=1 exec "$app" ${args[@]+"${args[@]}"}');
    return lines.join("\n");
  }
  // `flatpak run` takes the app's permissions for one run and its
  // environment by `--env` (flatpak-run(1)).
  lines.push(
    `exec flatpak run --env=ELECTRON_RUN_AS_NODE=1 \${grants[@]+"\${grants[@]}"} --command="$app" ${bash.literal(install.id)} \${args[@]+"\${args[@]}"}`,
  );
  return lines.join("\n");
};

const leftBody = (d: Dialect, p: Package, install: ByHand) => {
  if (install.by === "installing_with_flatpak") {
    d.only("bash", p);
    // Flatpak's user installation is in the user's data folder, found as
    // the app's own is (flatpak(1), FILE FORMATS).
    return [
      d.byVariable("installed", "XDG_DATA_HOME", (env) =>
        d.join(
          path.posix.dirname(userDataFolder("linux", env, d.home)),
          "flatpak",
          "app",
          install.id,
        ),
      ),
      d.printExisting([
        d.word(d.variable("installed")),
        d.word(d.join(d.home, ".var", "app", install.id)),
      ]),
    ].join("\n");
  }
  const platform = ({ win: "win32", mac: "darwin", linux: "linux" } as const)[p.os];
  const data = d.variable("data");
  const place = commandFolders(d.home, appFolder(data), platform);
  // A folder the app made for the command, inside its own, goes whole, as
  // `retireCommand` takes it; in a folder the user shares, only the command.
  const commands = place.folders.map((f) =>
    path.dirname(f) === appFolder(data) ? f : d.join(f, place.file),
  );
  const lines = [
    d.byVariable("data", platform === "win32" ? "LOCALAPPDATA" : "XDG_DATA_HOME", (env) =>
      userDataFolder(platform, env, d.home),
    ),
  ];
  const paths = [d.join(d.variable("folder"), placed(p, install)), data, ...commands].map((f) =>
    d.word(f),
  );
  if (platform === "linux") {
    lines.push(d.byVariable("config", "XDG_CONFIG_HOME", (env) => configHome(env, d.home)));
    paths.push(d.word(autostartFile(d.variable("config"))));
  }
  const nsis = p.target === "nsis";
  if (nsis)
    // electron-builder's one-click shortcuts, on the user's Desktop and in
    // the Start Menu's Programs, named for the product (app-builder-lib
    // 26.18.0: `templates/nsis/common.nsh`, `$newDesktopLink` and
    // `$newStartMenuLink`; `getEffectiveOptions`, its sanitized productName
    // when config.ts sets no `shortcutName` or `menuCategory`).
    paths.push(
      ...["Desktop", "Programs"].map(
        (f) => `([Environment]::GetFolderPath('${f}') + ${d.literal(`\\${PRODUCT_NAME}.lnk`)})`,
      ),
    );
  lines.push(d.printExisting(paths));
  if (platform === "win32") {
    // The command's entry in the user's PATH, which `userPathJoin` adds,
    // compared as it compares folders; and the login item.
    const bin = d.word(place.folders[0]!);
    lines.push(
      "$norm = { param($e) $e.TrimEnd('\\', '/').Replace('/', '\\').ToLowerInvariant() }",
      "$userPath = (Get-Item -LiteralPath 'HKCU:\\Environment').GetValue('Path', '', 'DoNotExpandEnvironmentNames')",
      `if ($userPath.Split(';') | Where-Object { (& $norm $_) -eq (& $norm ${bin}) }) { ${d.print(d.literal("HKCU:\\Environment\\Path"))} }`,
      registryValue(RUN_KEY, RUN_VALUE),
    );
  }
  if (nsis)
    lines.push(
      // The installed apps' entry electron-builder's installer writes and
      // its uninstaller deletes (`templates/nsis/multiUser.nsh`,
      // `UNINSTALL_REGISTRY_KEY`), under the app's GUID.
      `if (Test-Path -LiteralPath ${d.literal(`HKCU:\\${UNINSTALL_KEY}`)}) { ${d.print(d.literal(`HKCU:\\${UNINSTALL_KEY}`))} }`,
      // WinGet's mark, and start at login as an update keeps it, which the
      // repo's `customUnInstall` deletes.
      registryValue(nsisDefine("WINGET_KEY"), nsisDefine("WINGET_VALUE")),
      registryValue(nsisDefine("WINGET_KEY"), nsisDefine("LOGIN_KEPT")),
    );
  // macOS keeps its login items in its Background Task Management store,
  // which only root can list (`sfltool dumpbtm`), so none is listed there.
  return lines.join("\n");
};

// PowerShell that prints `HKCU:\<key>\<name>` when that value exists.
const registryValue = (key: string, name: string) => {
  const k = powershell.literal(`HKCU:\\${key}`);
  const n = powershell.literal(name);
  return `if ((Test-Path -LiteralPath ${k}) -and $null -ne (Get-Item -LiteralPath ${k}).GetValue(${n}, $null)) { ${powershell.print(`(${k} + '\\' + ${n})`)} }`;
};

// The value of `!define <name> "<value>"` in the repo's NSIS include.
const nsisDefine = (name: string) => {
  const m = new RegExp(`^!define ${name} "([^"]*)"$`, "m").exec(
    fs.readFileSync(NSIS_INCLUDE, "utf8"),
  );
  if (m === null) throw new Error(`${NSIS_INCLUDE} defines no ${name}`);
  return m[1]!;
};

// The GUID electron-builder's NSIS installer registers the app under when
// config.ts sets no `nsis.guid`: a name-based (v5) UUID of the app id in
// electron-builder's own namespace (app-builder-lib 26.18.0,
// `NsisTarget.ts`, `ELECTRON_BUILDER_NS_UUID`; builder-util-runtime's
// `UUID.v5`, lowercase as RFC 9562 writes it).
const nsisGuid = (() => {
  const namespace = Buffer.from("50e065bc313411e69bab38c9862bdaf3", "hex");
  const hash = crypto.createHash("sha1").update(namespace).update(APP_ID).digest();
  hash[6] = (hash[6]! & 0x0f) | 0x50;
  hash[8] = (hash[8]! & 0x3f) | 0x80;
  const hex = hash.subarray(0, 16).toString("hex");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join("-");
})();

// The NSIS install's entry in the installed apps, under HKEY_CURRENT_USER.
const UNINSTALL_KEY = `Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${nsisGuid}`;

/**
 * The keys under HKEY_CURRENT_USER an NSIS install writes and its
 * uninstaller deletes: its entry in the installed apps and its own key,
 * which holds where it went (app-builder-lib 26.18.0,
 * `templates/nsis/multiUser.nsh`, `UNINSTALL_REGISTRY_KEY` and
 * `INSTALL_REGISTRY_KEY`).  A later install reads them to find this one.
 */
export const nsisKeys = [UNINSTALL_KEY, `Software\\${nsisGuid}`] as const;

/**
 * How one shell writes what the scripts do.  Paths are built here with
 * stand-ins for what the script knows only at run time, its own
 * variables (`variable`) and the user's environment (`home`, `byVariable`),
 * and `word` turns one into the shell's expression for it.
 */
interface Dialect {
  readonly shell: Script["shell"];
  readonly join: (...parts: ReadonlyArray<string>) => string;
  readonly comment: (text: string) => string;
  // Strict mode and the named arguments, the last of which is the folder,
  // made absolute where it exists; `makeFolder` makes it first where the
  // install itself doesn't.
  readonly prologue: (names: ReadonlyArray<string>, makeFolder: boolean) => string;
  // A stand-in for the script's variable `name`.
  readonly variable: (name: string) => string;
  // A stand-in for the user's home folder.
  readonly home: string;
  // A string, quoted to be taken as it is.
  readonly literal: (text: string) => string;
  // A path with stand-ins as the shell's expression for it.
  readonly word: (pathWithStandIns: string) => string;
  // Sets the script's variable `name` to `of(env)`, a folder that
  // depends on whether the environment's `variable` is an absolute path,
  // as `userDataFolder` and `configHome` do: `of` gives both answers here,
  // and the script picks one by that test, the one rule restated.
  readonly byVariable: (
    name: string,
    variable: string,
    of: (env: NodeJS.ProcessEnv) => string,
  ) => string;
  readonly copy: (fromVariable: string, to: string) => string;
  readonly remove: (word: string) => string;
  readonly print: (word: string) => string;
  // Prints each of `words` that exists.
  readonly printExisting: (words: ReadonlyArray<string>) => string;
  // Refuses a kind of install this shell's OS has no tool for.
  readonly only: (shell: Script["shell"], p: Package) => void;
}

const only =
  (mine: Script["shell"]) =>
  (shell: Script["shell"], p: Package): void => {
    if (shell !== mine) throw new Error(`${p.file}: no ${p.install.by} install in ${mine}`);
  };

const bash: Dialect = {
  shell: "bash",
  join: (...parts) => path.posix.join(...parts),
  comment: (text) => `#!/bin/bash\n# ${text}`,
  prologue: (names, makeFolder) =>
    [
      "set -eu",
      ...names.map((n, i) => `${n}=\${${i + 1}:?usage: <${names.join("> <")}>}`),
      ...(makeFolder ? ['mkdir -p "$folder"'] : []),
      'if [ -d "$folder" ]; then folder=$(CDPATH= cd -- "$folder" >/dev/null && pwd); fi',
      "",
    ].join("\n"),
  variable: (name) => `/@${name}@`,
  home: "/@ENV:HOME@",
  literal: (text) => `'${text.replaceAll("'", "'\\''")}'`,
  // Paths built on a Windows host take its separator where the modules
  // join with `path.join`; none of these holds a backslash of its own.
  word: (p) =>
    `"${p.replaceAll("\\", "/").replace(/["$`]/g, "\\$&")}"`.replace(
      /\/@(?:ENV:)?(\w+)@/g,
      (_, v: string) => `\${${v}}`,
    ),
  byVariable: (name, variable, of) => {
    const set = of({ [variable]: `/@ENV:${variable}@` });
    const unset = of({});
    return set === unset
      ? `${name}=${bash.word(unset)}`
      : [
          `case "\${${variable}:-}" in`,
          `  /*) ${name}=${bash.word(set)} ;;`,
          `  *) ${name}=${bash.word(unset)} ;;`,
          "esac",
        ].join("\n");
  },
  copy: (from, to) => `cp "$${from}" ${to}`,
  remove: (w) => `rm -rf ${w}`,
  print: (w) => `printf '%s\\n' ${w}`,
  printExisting: (words) =>
    [
      `for f in ${words.join(" ")}; do`,
      `  if [ -e "$f" ] || [ -L "$f" ]; then printf '%s\\n' "$f"; fi`,
      "done",
    ].join("\n"),
  only: only("bash"),
};

const powershell: Dialect = {
  shell: "powershell",
  join: (...parts) => path.win32.join(...parts),
  comment: (text) => `# ${text}`,
  prologue: (names, makeFolder) =>
    [
      `param(${names.map((n) => `[Parameter(Mandatory = $true)][string]$${n}`).join(", ")})`,
      "$ErrorActionPreference = 'Stop'",
      // Windows PowerShell writes a pipe or a file in the console's code
      // page, a `?` for each letter it lacks, so a line printed there is
      // written as UTF-8 bytes instead; a console shows it whole as it is.
      "function Write-Line([string]$line) {",
      "  if (-not [Console]::IsOutputRedirected) { Write-Output $line; return }",
      '  $bytes = [Text.UTF8Encoding]::new($false).GetBytes($line + "`r`n")',
      "  $out = [Console]::OpenStandardOutput(); $out.Write($bytes, 0, $bytes.Length); $out.Flush()",
      "}",
      ...names.map((n) => `$${n} = [IO.Path]::GetFullPath($${n})`),
      ...(makeFolder ? ["New-Item -ItemType Directory -Force -Path $folder | Out-Null"] : []),
      "",
    ].join("\n"),
  variable: (name) => `C:\\@${name}@`,
  home: "C:\\@ENV:USERPROFILE@",
  literal: (text) => `'${text.replaceAll("'", "''")}'`,
  // Windows paths built on a POSIX host take its separator where the
  // modules join with `path.join`; Windows reads either, so they become
  // its own.
  word: (p) =>
    `"${p.replaceAll("/", "\\").replace(/[`"$]/g, "`$&")}"`
      .replace(/C:\\@ENV:(\w+)@/g, (_, v: string) => `$($env:${v})`)
      .replace(/C:\\@(\w+)@/g, (_, v: string) => `$($${v})`),
  byVariable: (name, variable, of) => {
    const set = of({ [variable]: `C:\\@ENV:${variable}@` });
    const unset = of({});
    return set === unset
      ? `$${name} = ${powershell.word(unset)}`
      : // Absolute as Node's `path.win32.isAbsolute` takes it.
        `$${name} = if ($env:${variable} -match '^[A-Za-z]:[\\\\/]|^[\\\\/]') { ${powershell.word(set)} } else { ${powershell.word(unset)} }`;
  },
  copy: (from, to) => `Copy-Item -LiteralPath $${from} -Destination ${to}`,
  remove: (w) =>
    `if (Test-Path -LiteralPath ${w}) { Remove-Item -LiteralPath ${w} -Recurse -Force }`,
  print: (w) => `Write-Line ${w}`,
  printExisting: (words) =>
    `foreach ($f in @(${words.join(", ")})) { if (Test-Path -LiteralPath $f) { Write-Line $f } }`,
  only: only("powershell"),
};
