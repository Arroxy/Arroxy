// A core as a new user first meets it: nothing added, and Arroxy's shipped
// settings, profiles and sign-ins (bar the route, which every scenario
// points at the fixture site's deny proxy); the same with the areas a
// release turns off turned off, where every other dev core has them on;
// the same in an installed app, where a login can start it again; and that
// app once its browser extension is in the stores.

import { Effect } from "effect";
import type { Scenario } from "../build.ts";

export const fresh: Scenario = {
  about: "a core with nothing added: the settings, profiles and sign-ins Arroxy ships",
  build: () => Effect.succeed({ refs: [] }),
};

export const released: Scenario = {
  about:
    "a fresh core that turns off what a release turns off, such as the media library, searching by name and the YouTube Arroxy view",
  releaseAreas: true,
  build: () => Effect.succeed({ refs: [] }),
};

// What the core says of the browsers of a Linux computer that has one of each
// sort: two that can have the extension, one whose store lacks it, one the system asks about first, one
// whose sandbox keeps it from Arroxy, and one it hasn't come to.
const browsers = [
  { browser: "firefox", reach: "yes", page: "https://store.example/firefox" },
  { browser: "chrome", reach: "yes", page: "https://store.example/chrome" },
  { browser: "edge", reach: "yes" },
  { browser: "firefox", reach: "asks", sandbox: "snap", page: "https://store.example/firefox" },
  { browser: "chromium", reach: "sandboxed", sandbox: "flatpak" },
  { browser: "opera", reach: "coming" },
];
export const extension: Scenario = {
  about:
    "a fresh core of an installed app whose browser extension is in the stores, on a computer with six browsers",
  daemon: () => ["--login-ok", "--extension", JSON.stringify({ browsers })],
  build: () => Effect.succeed({ refs: [] }),
};

export const firstStartExtension: Scenario = {
  about: "the same computer at its first start, whose last page tells of the extension",
  firstStart: true,
  daemon: () => ["--login-ok", "--extension", JSON.stringify({ browsers })],
  build: () => Effect.succeed({ refs: [] }),
};

export const installed: Scenario = {
  about:
    "a fresh core of an installed app, on the user's own data folder, where Start at login applies",
  daemon: () => ["--login-ok"],
  build: () => Effect.succeed({ refs: [] }),
};
