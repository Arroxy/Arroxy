// The command that installs a user's own tool on the core's computer,
// which the core names as the fix (`install_tool`) only while Arroxy's own
// build of the tool can't be set up or run (no build for this computer,
// blocked, changed, failed, or no source served its build a second try in
// a row, between tries too, while no older version runs; Tools' `stuck`)
// and the user has none found or set, and never otherwise, as old
// Arroxy's repair offered Homebrew and WinGet only when its own tool
// failed to set up.  With no command, the tool's notice says why
// (`noInstall`): no package manager Arroxy can use, none there that ships
// a current build, or a sandbox.  An unserved tool's notice,
// `tool_unreachable`, needs no person, since Arroxy tries again by itself.
//
// Arroxy never runs a package manager itself, since the core can't
// show a password, admin or licence prompt, and an install it ran would
// change other packages with no install delay.  It names the command,
// which each client offers (ARCHITECTURE.md, Subprocesses and files,
// "`install_tool` is a no-call action").
//
// Only a distribution's own package manager is named with `sudo`, as the
// terminal shows it; Homebrew and pipx install as the user.
//
// Per tool, the first package manager there that ships a current build of
// it: Homebrew (by its path when the terminal may not find it), then
// WinGet; then, for yt-dlp and gallery-dl, pipx, since the distributions'
// packages lag months behind; then, for FFmpeg, the distribution's own
// (`apt`, `dnf`, `pacman`; no `dnf` on an image-based system).  Fedora's
// FFmpeg without RPM Fusion is `ffmpeg-free`.

import * as path from "node:path";
import type { installManagers } from "@arroxy/contract/codes";
import { commandLine } from "@arroxy/os/commandLine";
import type { OwnToolName } from "./tools.ts";

export type Manager = keyof typeof installManagers;
const order: ReadonlyArray<Manager> = ["homebrew", "winget", "pipx", "apt", "dnf", "pacman"];

/** Where a package manager's own program may be, and whether a terminal finds it by name. */
export interface ManagerPlace {
  readonly manager: Manager;
  readonly file: string;
  readonly onPath: boolean;
}

/** A tool's install command on this computer. */
export interface InstallCommand {
  readonly tool: OwnToolName;
  readonly manager: Manager;
  readonly command: string;
}

type Env = { readonly [k: string]: string | undefined };

// Where each package manager's program may be on `platform`, PATH folders
// first.  `root`: where the fixed folders sit, `/` but in a test;
// `atomic`: an image-based system (Fedora Atomic), whose `dnf` can't
// install on the host.
export const managerPlaces = (
  env: Env,
  platform: NodeJS.Platform,
  home: string,
  o: { readonly root?: string; readonly atomic?: boolean } = {},
): ReadonlyArray<ManagerPlace> => {
  const win = platform === "win32";
  const p = win ? path.win32 : path.posix;
  const fixed = (d: string) => (o.root === undefined ? d : p.join(o.root, d));
  const onPath = (env["PATH"] ?? env["Path"] ?? "")
    .split(win ? ";" : ":")
    .map((d) => d.trim().replace(/^"(.*)"$/, "$1"))
    .filter((d) => d !== "" && p.isAbsolute(d));
  const named = (manager: Manager, name: string, more: ReadonlyArray<string>) => [
    ...onPath.map((d) => ({ manager, file: p.join(d, name), onPath: true })),
    ...more.map((d) => ({ manager, file: p.join(d, name), onPath: false })),
  ];
  if (win)
    return env["LOCALAPPDATA"] === undefined
      ? []
      : // An app execution alias, which a terminal finds by name.
        [
          {
            manager: "winget",
            file: p.join(env["LOCALAPPDATA"], "Microsoft", "WindowsApps", "winget.exe"),
            onPath: true,
          },
        ];
  return [
    ...named("homebrew", "brew", [
      fixed("/opt/homebrew/bin"),
      fixed("/usr/local/bin"),
      fixed("/home/linuxbrew/.linuxbrew/bin"),
      p.join(home, ".linuxbrew", "bin"),
    ]),
    ...named("pipx", "pipx", [p.join(home, ".local", "bin"), fixed("/usr/bin")]),
    ...(platform === "linux"
      ? [
          ...named("apt", "apt", [fixed("/usr/bin")]),
          ...(o.atomic === true ? [] : named("dnf", "dnf", [fixed("/usr/bin")])),
          ...named("pacman", "pacman", [fixed("/usr/bin")]),
        ]
      : []),
  ];
};

const wingetIds: { readonly [T in OwnToolName]: string } = {
  "yt-dlp": "yt-dlp.yt-dlp",
  "gallery-dl": "mikf.gallery-dl",
  ffmpeg: "Gyan.FFmpeg",
};

// The words that install `tool` with the manager at `place`, or none when
// that manager doesn't ship a current build of it.  A program the
// terminal wouldn't find by name, as Homebrew outside launchd's PATH, is
// named by its path.
const wordsFor = (tool: OwnToolName, place: ManagerPlace): ReadonlyArray<string> | undefined => {
  const program = place.onPath ? path.basename(place.file) : place.file;
  switch (place.manager) {
    case "homebrew":
      return [program, "install", tool];
    case "winget":
      // The licence prompt is the user's to answer in the terminal.
      return ["winget", "install", "--id", wingetIds[tool], "-e", "--source", "winget"];
    case "pipx":
      // yt-dlp's `default` extra brings its YouTube challenge scripts
      // (yt-dlp-ejs), without which YouTube fails (its README).
      return tool === "ffmpeg"
        ? undefined
        : [program, "install", tool === "yt-dlp" ? "yt-dlp[default]" : tool];
    case "apt":
      return tool === "ffmpeg" ? ["sudo", "apt", "install", "ffmpeg"] : undefined;
    case "dnf":
      return tool === "ffmpeg" ? ["sudo", "dnf", "install", "ffmpeg-free"] : undefined;
    case "pacman":
      return tool === "ffmpeg" ? ["sudo", "pacman", "-S", "ffmpeg"] : undefined;
  }
};

/** `tool`'s install command with the first manager present that ships it, or none. */
export const installCommand = (
  tool: OwnToolName,
  present: ReadonlyArray<ManagerPlace>,
  platform: NodeJS.Platform,
): InstallCommand | undefined => {
  for (const manager of order) {
    const place = present.find((m) => m.manager === manager);
    const words = place === undefined ? undefined : wordsFor(tool, place);
    if (words !== undefined) return { tool, manager, command: commandLine(words, platform) };
  }
  return undefined;
};
