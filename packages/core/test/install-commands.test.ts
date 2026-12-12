import { expect, it } from "vitest";
import { installCommand, type ManagerPlace, managerPlaces } from "../src/install-commands.ts";

// Each command is what that package manager's own docs install the tool
// with; the package names were checked on repology on 2026-11-13 (Fedora
// ships FFmpeg as ffmpeg-free; its repos and Arch's have no gallery-dl).
const at = (manager: ManagerPlace["manager"], file: string, onPath = true): ManagerPlace => ({
  manager,
  file,
  onPath,
});

it("names Homebrew's command first, by brew's path when a terminal might not find it by name, and WinGet's on Windows with its licence prompt left to the user", () => {
  const brew = [at("homebrew", "/opt/homebrew/bin/brew", false), at("pipx", "/usr/bin/pipx")];
  expect(installCommand("yt-dlp", brew, "darwin")).toEqual({
    tool: "yt-dlp",
    manager: "homebrew",
    command: "/opt/homebrew/bin/brew install yt-dlp",
  });
  expect(installCommand("ffmpeg", [at("homebrew", "/usr/local/bin/brew")], "darwin")?.command).toBe(
    "brew install ffmpeg",
  );
  const winget = [
    at("winget", "C:\\Users\\Jo\\AppData\\Local\\Microsoft\\WindowsApps\\winget.exe"),
  ];
  expect(installCommand("gallery-dl", winget, "win32")?.command).toBe(
    "winget install --id mikf.gallery-dl -e --source winget",
  );
  expect(installCommand("ffmpeg", winget, "win32")?.command).toBe(
    "winget install --id Gyan.FFmpeg -e --source winget",
  );
});

it("installs yt-dlp and gallery-dl with pipx as the user and FFmpeg with the distribution's own under sudo on Linux, and names none it doesn't ship", () => {
  const linux = [at("pipx", "/home/jo/.local/bin/pipx", false), at("apt", "/usr/bin/apt")];
  // With its `default` extra, whose YouTube scripts yt-dlp's README names
  // as required, quoted so zsh doesn't read the brackets as a pattern.
  expect(installCommand("yt-dlp", linux, "linux")?.command).toBe(
    "/home/jo/.local/bin/pipx install 'yt-dlp[default]'",
  );
  expect(installCommand("gallery-dl", linux, "linux")?.command).toBe(
    "/home/jo/.local/bin/pipx install gallery-dl",
  );
  expect(installCommand("ffmpeg", linux, "linux")).toEqual({
    tool: "ffmpeg",
    manager: "apt",
    command: "sudo apt install ffmpeg",
  });
  expect(installCommand("ffmpeg", [at("dnf", "/usr/bin/dnf")], "linux")?.command).toBe(
    "sudo dnf install ffmpeg-free",
  );
  expect(installCommand("ffmpeg", [at("pacman", "/usr/bin/pacman")], "linux")?.command).toBe(
    "sudo pacman -S ffmpeg",
  );
  // The distributions' yt-dlp lags months behind the sites.
  expect(installCommand("yt-dlp", [at("apt", "/usr/bin/apt")], "linux")).toBeUndefined();
  expect(installCommand("gallery-dl", [at("dnf", "/usr/bin/dnf")], "linux")).toBeUndefined();
  expect(installCommand("ffmpeg", [at("pipx", "/usr/bin/pipx")], "linux")).toBeUndefined();
});

// The folders are each manager's documented default: Homebrew's prefixes
// (/opt/homebrew, /usr/local, /home/linuxbrew/.linuxbrew), pipx's
// ~/.local/bin, WinGet's app alias in LOCALAPPDATA's WindowsApps.
it("looks for each package manager on the PATH and where it installs itself, WinGet on Windows only, and no dnf on an image-based system", () => {
  const mac = managerPlaces({ PATH: "/usr/bin" }, "darwin", "/Users/jo");
  expect(mac).toContainEqual(at("homebrew", "/opt/homebrew/bin/brew", false));
  expect(mac).toContainEqual(at("homebrew", "/usr/bin/brew"));
  expect(mac.map((m) => m.manager)).not.toContain("apt");
  expect(mac.map((m) => m.manager)).not.toContain("winget");
  const linux = managerPlaces({ PATH: "/usr/bin" }, "linux", "/home/jo");
  expect(linux.map((m) => m.manager)).not.toContain("winget");
  expect(linux).toContainEqual(at("homebrew", "/home/linuxbrew/.linuxbrew/bin/brew", false));
  expect(linux).toContainEqual(at("pipx", "/home/jo/.local/bin/pipx", false));
  expect(linux.map((m) => m.manager)).toContain("dnf");
  expect(
    managerPlaces({ PATH: "/usr/bin" }, "linux", "/home/jo", { atomic: true }).map(
      (m) => m.manager,
    ),
  ).not.toContain("dnf");
  expect(
    managerPlaces(
      { Path: "C:\\Windows", LOCALAPPDATA: "C:\\Users\\Jo\\AppData\\Local" },
      "win32",
      "C:\\Users\\Jo",
    ),
  ).toEqual([at("winget", "C:\\Users\\Jo\\AppData\\Local\\Microsoft\\WindowsApps\\winget.exe")]);
});
