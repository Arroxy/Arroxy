// A core as a new user first meets it: nothing added, and Arroxy's shipped
// settings, profiles and sign-ins (bar the route, which every scenario
// points at the fixture site's deny proxy); the same with the areas a
// release turns off turned off, where every other dev core has them on;
// and the same in an installed app, where a login can start it again.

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

export const installed: Scenario = {
  about:
    "a fresh core of an installed app, on the user's own data folder, where Start at login applies",
  daemon: () => ["--login-ok"],
  build: () => Effect.succeed({ refs: [] }),
};
