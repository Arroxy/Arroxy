// Going back to old Arroxy: the steps for each install's kind, in the order
// a person takes them, each linking old Arroxy 0.7.4's file for that kind
// (its release lists Arroxy-win-x64-Setup.exe, Arroxy-win-x64-Portable.exe,
// Arroxy-mac-arm64.dmg, Arroxy-mac-x64.dmg, Arroxy-linux-x64.AppImage,
// Arroxy-linux-x64.tar.gz and Arroxy-linux-x64.flatpak), and the commands
// that keep a package manager from bringing this Arroxy back.
import { expect, it } from "vitest";
import type { Install } from "@arroxy/os/installKind";
import { goBackSteps } from "../src/go-back.ts";

const release = "https://github.com/Arroxy/Arroxy/releases/download/v0.7.4/";
const file = (name: string) => ({ file: name, link: release + name });
const steps = (install: Install, arch = "x64", startsAtLogin = false) =>
  goBackSteps({
    install,
    arch,
    data: "/home/ann/.local/share/arroxy-core",
    old: "/home/ann/.config/arroxy",
    startsAtLogin,
  });
// The steps between quitting this Arroxy and the warning: this kind's own.
const ownOf = (s: ReturnType<typeof steps>) =>
  s.slice(s.findIndex((x) => x.code === "quit_this") + 1, -2);

it.each([
  [
    "Windows' installer",
    { kind: "installer", winget: false },
    "x64",
    [{ code: "run_installer", params: file("Arroxy-win-x64-Setup.exe") }],
  ],
  [
    "WinGet's",
    { kind: "installer", winget: true },
    "x64",
    [
      { code: "run_installer", params: file("Arroxy-win-x64-Setup.exe") },
      { code: "winget_pin", params: { command: "winget pin add --id AntonioOrionus.Arroxy" } },
    ],
  ],
  [
    "the portable build",
    { kind: "portable", file: "D:\\Arroxy.exe" },
    "x64",
    [{ code: "download_portable", params: file("Arroxy-win-x64-Portable.exe") }],
  ],
  [
    "Scoop's",
    { kind: "scoop", file: "C:\\Users\\ann\\scoop\\apps\\arroxy\\current\\Arroxy.exe" },
    "x64",
    [
      { code: "scoop_uninstall", params: { command: "scoop uninstall arroxy" } },
      { code: "download_portable", params: file("Arroxy-win-x64-Portable.exe") },
    ],
  ],
  [
    "a Mac app on Apple silicon",
    { kind: "mac_app", homebrew: false },
    "arm64",
    [{ code: "replace_app", params: file("Arroxy-mac-arm64.dmg") }],
  ],
  [
    "Homebrew's on an Intel Mac",
    { kind: "mac_app", homebrew: true },
    "x64",
    [
      { code: "brew_uninstall", params: { command: "brew uninstall --cask arroxy" } },
      { code: "replace_app", params: file("Arroxy-mac-x64.dmg") },
    ],
  ],
  [
    "the AppImage",
    { kind: "appimage", file: "/home/ann/Arroxy.AppImage" },
    "x64",
    [{ code: "replace_appimage", params: file("Arroxy-linux-x64.AppImage") }],
  ],
  [
    "the tar.gz",
    { kind: "tarball", file: "/opt/arroxy/arroxy-app" },
    "x64",
    [{ code: "unpack_tarball", params: file("Arroxy-linux-x64.tar.gz") }],
  ],
  [
    "the Flatpak",
    { kind: "flatpak" },
    "x64",
    [
      {
        code: "flatpak_uninstall",
        params: { command: "flatpak uninstall --user io.github.antonio_orionus.Arroxy" },
      },
      {
        code: "flatpak_install",
        params: {
          ...file("Arroxy-linux-x64.flatpak"),
          command: 'flatpak install --user "$(xdg-user-dir DOWNLOAD)/Arroxy-linux-x64.flatpak"',
        },
      },
      {
        code: "flatpak_mask",
        params: { command: "flatpak mask --user io.github.antonio_orionus.Arroxy" },
      },
    ],
  ],
  [
    "a package Arroxy doesn't know",
    { kind: "snap" },
    "x64",
    [
      {
        code: "download",
        params: { link: "https://github.com/Arroxy/Arroxy/releases/tag/v0.7.4" },
      },
    ],
  ],
] as const)("going back from %s takes its own steps", (_, install, arch, own) => {
  expect(ownOf(steps(install as Install, arch))).toEqual(own);
});
