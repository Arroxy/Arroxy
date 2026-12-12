// `oldArroxyPlaces` (`@arroxy/os/oldArroxy`).

import { expect, it } from "vitest";
import { oldArroxyPlaces } from "../src/oldArroxy.ts";

// ---- Where old Arroxy kept its settings: Electron's profile folder for an
// app named `arroxy`, under the OS's per-user config folder.

it.each([
  [
    "Windows, in APPDATA",
    "win32",
    { APPDATA: "D:\\Profiles\\Jo\\Roaming", USERPROFILE: "C:\\Users\\Jo" },
    ["D:\\Profiles\\Jo\\Roaming\\arroxy"],
  ],
  [
    "Windows, with no APPDATA, in the home's Roaming folder",
    "win32",
    { USERPROFILE: "C:\\Users\\Jo" },
    ["C:\\Users\\Jo\\AppData\\Roaming\\arroxy"],
  ],
  [
    "Windows, a relative APPDATA ignored",
    "win32",
    { APPDATA: "Roaming", USERPROFILE: "C:\\Users\\Jo" },
    ["C:\\Users\\Jo\\AppData\\Roaming\\arroxy"],
  ],
  ["macOS", "darwin", { HOME: "/Users/jo" }, ["/Users/jo/Library/Application Support/arroxy"]],
  [
    "Linux, in XDG_CONFIG_HOME, then ~/.config, each in either case",
    "linux",
    { HOME: "/home/jo", XDG_CONFIG_HOME: "/srv/jo/config" },
    [
      "/srv/jo/config/arroxy",
      "/srv/jo/config/Arroxy",
      "/home/jo/.config/arroxy",
      "/home/jo/.config/Arroxy",
    ],
  ],
  [
    "Linux, a relative XDG_CONFIG_HOME ignored, as the spec says",
    "linux",
    { HOME: "/home/jo", XDG_CONFIG_HOME: "config" },
    ["/home/jo/.config/arroxy", "/home/jo/.config/Arroxy"],
  ],
] as const)("old Arroxy's folder on %s", (_, platform, env, places) => {
  expect(oldArroxyPlaces(platform, env)).toEqual(places);
});
