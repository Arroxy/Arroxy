// A core as a new user's first window meets it: nothing added, Arroxy's
// shipped settings, and the first start the window walks through still open.

import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { Effect } from "effect";
import type { Scenario } from "../build.ts";
import { reportingFrom } from "./usageReports.ts";
import { intake } from "./feedbackIntake.ts";

// A first start is a packaged app's on the user's own data folder, where
// Start at login applies.
const asTheApp = ["--login-ok"];

export const firstStart: Scenario = {
  about:
    "a core with nothing added whose first start is still open, which the window walks through before it shows Downloads",
  firstStart: true,
  daemon: () => asTheApp,
  build: () => Effect.succeed({ refs: [] }),
};

export const firstStartEea: Scenario = {
  about:
    "a first start in Germany, where the law asks before usage reports are sent, so the steps include that question",
  firstStart: true,
  daemon: () => [...asTheApp, ...reportingFrom("DE")],
  build: () => Effect.succeed({ refs: [] }),
};

export const firstStartBritain: Scenario = {
  about:
    "a first start in Britain, where users are told about usage reports and the steps have no question about them",
  firstStart: true,
  daemon: () => [...asTheApp, ...reportingFrom("GB")],
  build: () => Effect.succeed({ refs: [] }),
};

export const firstStartHungarian: Scenario = {
  about:
    "a first start on a computer whose language is Hungarian, which no release has words for: the window shows English, says why under Language, and offers once to ask for Hungarian",
  firstStart: true,
  locale: "hu-HU",
  // A packaged app's daemon has a feedback address, where the ask goes.
  daemon: () => [...asTheApp, ...intake],
  build: () => Effect.succeed({ refs: [] }),
};

// 1.3.1's saved database, which the core updates as it starts.
const saved = fileURLToPath(
  new URL("../../../core/test/captured/databases/1.3.1.db", import.meta.url),
);

export const termsAfterUpdate: Scenario = {
  about:
    "a core just updated from 1.3.1, which didn't say yet what Arroxy is for: a page over the window says it before anything added there downloads",
  termsUnread: true,
  daemon: (folder) => {
    const data = path.join(folder, "data"); // the daemon's (scenarios.ts)
    fs.mkdirSync(data, { recursive: true });
    fs.copyFileSync(saved, path.join(data, "arroxy.db"));
    return asTheApp;
  },
  build: () => Effect.succeed({ refs: [] }),
};
