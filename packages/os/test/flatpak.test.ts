// What a read inside the Flatpak needs its sandbox to share that it
// doesn't, and the `flatpak override` that shares it.  Every
// `/.flatpak-info` here is hand-written, modeled on flatpak-metadata(5):
// its `[Context]` and `[Session Bus Policy]` groups as Flatpak writes the
// effective permissions, the user's overrides included.  The needs are
// hand-written, modeled on the folders yt-dlp reads Firefox and Chrome
// from on Linux (cookies.py).

import { describe, expect, it } from "vitest";
import { flatpakOf, missingShare, type ReadNeeds } from "../src/flatpak.ts";

// The sandbox as Arroxy ships it: its downloads folder and the network,
// with no browser's folder and no keyring.
const shipped = (more: { filesystems?: string; sockets?: string; bus?: string } = {}) =>
  [
    "[Application]",
    "name=io.github.antonio_orionus.Arroxy",
    "runtime=runtime/org.freedesktop.Platform/x86_64/24.08",
    "",
    "[Instance]",
    "instance-id=1234567890",
    "flatpak-version=1.16.1",
    "",
    "[Context]",
    "shared=network;ipc;",
    `sockets=x11;wayland;pulseaudio;${more.sockets ?? ""}`,
    `filesystems=xdg-download;${more.filesystems ?? ""}`,
    "",
    "[Session Bus Policy]",
    "org.freedesktop.Notifications=talk",
    ...(more.bus === undefined ? [] : [more.bus]),
    "",
  ].join("\n");
const jo = (info: string, env: NodeJS.ProcessEnv = {}) => flatpakOf(info, env, "/home/jo");

const ID = "io.github.antonio_orionus.Arroxy";
const firefoxNeeds: ReadNeeds = {
  folders: [
    { under: "config", path: "mozilla/firefox" },
    { under: "home", path: ".mozilla/firefox" },
    { under: "home", path: ".var/app/org.mozilla.firefox/.mozilla/firefox" },
  ],
  keyring: false,
};
const firefox = {
  files: [
    "xdg-config/mozilla/firefox:ro",
    "~/.mozilla/firefox:ro",
    "~/.var/app/org.mozilla.firefox/.mozilla/firefox:ro",
  ],
  keyring: false,
  command: `flatpak override --user --filesystem=xdg-config/mozilla/firefox:ro --filesystem=~/.mozilla/firefox:ro --filesystem=~/.var/app/org.mozilla.firefox/.mozilla/firefox:ro ${ID}`,
};

describe("a read inside the Flatpak", () => {
  const flatpakFirefoxFolder = "~/.var/app/org.mozilla.firefox:ro;";
  it.each([
    ["the override's own folders", firefox.files.join(";") + ";"],
    ["the whole home and the Flatpak Firefox's folder", `home;${flatpakFirefoxFolder}`],
    ["the whole host and the Flatpak Firefox's folder", `host;${flatpakFirefoxFolder}`],
    [
      "parent folders by their absolute paths",
      `/home/jo/.mozilla:rw;/home/jo/.config:ro;${flatpakFirefoxFolder}`,
    ],
  ])("needs nothing more once it shares %s", (_, filesystems) => {
    expect(missingShare(jo(shipped({ filesystems })), firefoxNeeds, true)).toBeUndefined();
  });
});
