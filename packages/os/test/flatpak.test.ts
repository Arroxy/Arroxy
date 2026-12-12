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
const chromeNeeds: ReadNeeds = {
  folders: [{ under: "config", path: "google-chrome" }],
  keyring: true,
};
const chrome = {
  files: ["xdg-config/google-chrome:ro"],
  keyring: true,
  command: `flatpak override --user --filesystem=xdg-config/google-chrome:ro --talk-name=org.freedesktop.secrets ${ID}`,
};
const KEYRING = "org.freedesktop.secrets=talk";

describe("a read inside the Flatpak", () => {
  it("as shipped, needs its folders read-only, home-relative, under the config folder or by absolute path, and the keyring where it takes one", () => {
    const f = jo(shipped());
    expect(missingShare(f, firefoxNeeds, true)).toEqual(firefox);
    expect(missingShare(f, chromeNeeds, true)).toEqual(chrome);
    expect(
      missingShare(f, { folders: [{ under: "root", path: "/media/jo/ff" }], keyring: false }, true),
    ).toEqual({
      files: ["/media/jo/ff:ro"],
      keyring: false,
      command: `flatpak override --user --filesystem=/media/jo/ff:ro ${ID}`,
    });
    // A folder with a space, or a quote, is one argument the shell reads back.
    expect(
      missingShare(
        f,
        {
          folders: [{ under: "home", path: ".config/google-chrome/Profile 1" }],
          keyring: false,
        },
        true,
      )?.command,
    ).toBe(`flatpak override --user '--filesystem=~/.config/google-chrome/Profile 1:ro' ${ID}`);
    expect(
      missingShare(
        f,
        { folders: [{ under: "root", path: "/media/jo's/ff" }], keyring: false },
        true,
      )?.command,
    ).toBe(`flatpak override --user '--filesystem=/media/jo'\\''s/ff:ro' ${ID}`);
  });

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

  // A read that failed with one of its folders shared may have its profile
  // in another: a Flatpak Firefox's, when the whole home is shared.
  it.each([
    ["one of its folders alone", "~/.var/app/org.mozilla.firefox/.mozilla/firefox:ro;"],
    ["the whole home", "home;"],
  ])("still names all its folders while it shares %s", (_, filesystems) => {
    expect(missingShare(jo(shipped({ filesystems })), firefoxNeeds, true)).toEqual(firefox);
  });

  // A read that found the browser's store, and failed or left
  // cookies undecrypted all the same, had its folder shared, so no folder
  // share helps it: a Firefox read stopped by a locked database, with one
  // root shared, is yt-dlp's to explain.
  it("once yt-dlp found the store, needs only the keyring, never a folder", () => {
    const one = jo(shipped({ filesystems: "~/.mozilla/firefox:ro;" }));
    expect(missingShare(one, firefoxNeeds, false)).toBeUndefined();
    expect(missingShare(jo(shipped({ bus: KEYRING })), chromeNeeds, false)).toBeUndefined();
    expect(missingShare(jo(shipped()), chromeNeeds, false)).toEqual(chrome);
  });

  // Flatpak mounts an empty folder over ~/.var/app unless a folder there
  // is shared itself (flatpak-context.c, 1.16).
  it("needs another app's folder under ~/.var/app shared itself: the home, the host or ~/.var don't reach it", () => {
    const flatpakFirefox: ReadNeeds = {
      folders: [{ under: "home", path: ".var/app/org.mozilla.firefox/.mozilla/firefox" }],
      keyring: false,
    };
    for (const filesystems of ["home;", "host;", "~/.var:ro;"])
      expect(missingShare(jo(shipped({ filesystems })), flatpakFirefox, true)).toBeDefined();
    expect(
      missingShare(
        jo(shipped({ filesystems: "~/.var/app/org.mozilla.firefox:ro;" })),
        flatpakFirefox,
        true,
      ),
    ).toBeUndefined();
  });

  it("names the keyring only while it is missing: talking to it by name, a prefix or the whole session bus shares it, seeing its name doesn't; and never for a read that found no store with its folders shared", () => {
    const folder = "xdg-config/google-chrome:ro;";
    // The folder shared, the keyring not, for a read that found the store
    // and left its cookies undecrypted: both, the keyring's step included.
    expect(missingShare(jo(shipped({ filesystems: folder })), chromeNeeds, false)).toEqual(chrome);
    expect(
      missingShare(
        jo(shipped({ filesystems: folder, bus: "org.freedesktop.secrets=see" })),
        chromeNeeds,
        false,
      ),
    ).toEqual(chrome);
    // A read that found no store with its folder shared: yt-dlp looks for
    // the store before it asks for a key, so the keyring wouldn't help.
    expect(missingShare(jo(shipped({ filesystems: folder })), chromeNeeds, true)).toBeUndefined();
    // The keyring shared, the folder not: the folder alone.
    expect(missingShare(jo(shipped({ bus: KEYRING })), chromeNeeds, true)).toEqual({
      files: chrome.files,
      keyring: false,
      command: `flatpak override --user --filesystem=xdg-config/google-chrome:ro ${ID}`,
    });
    for (const more of [
      { filesystems: folder, bus: KEYRING },
      { filesystems: "home;", bus: "org.freedesktop.*=talk" },
      { filesystems: "xdg-config;", sockets: "session-bus;" },
    ])
      expect(missingShare(jo(shipped(more)), chromeNeeds, true)).toBeUndefined();
  });

  it("reads the config folder as the host's: ~/.config, or HOST_XDG_CONFIG_HOME where the host set its own, an empty one read as unset", () => {
    const more = { filesystems: "~/.config/google-chrome:ro;", bus: KEYRING };
    expect(jo("", {}).configHome).toBe("/home/jo/.config");
    expect(jo("", { HOST_XDG_CONFIG_HOME: "" }).configHome).toBe("/home/jo/.config");
    expect(missingShare(jo(shipped(more)), chromeNeeds, true)).toBeUndefined();
    const elsewhere = { HOST_XDG_CONFIG_HOME: "/srv/jo/config" };
    expect(jo("", elsewhere).configHome).toBe("/srv/jo/config");
    expect(missingShare(jo(shipped(more), elsewhere), chromeNeeds, true)).toMatchObject({
      files: chrome.files,
      keyring: false,
    });
    expect(
      missingShare(
        jo(shipped({ filesystems: "/srv/jo/config/google-chrome:ro;", bus: KEYRING }), elsewhere),
        chromeNeeds,
        true,
      ),
    ).toBeUndefined();
  });
});
