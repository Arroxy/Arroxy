// A core as a new user's first window meets it: nothing added, Arroxy's
// shipped settings, and the first start the window walks through still open.

import { Effect } from "effect";
import type { Scenario } from "../build.ts";
import { reportingFrom } from "./usageReports.ts";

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

export const firstStartPolish: Scenario = {
  about:
    "a first start on a computer whose language is Polish, which Arroxy has no words for: the window shows English and says why under Language",
  firstStart: true,
  locale: "pl-PL",
  daemon: () => asTheApp,
  build: () => Effect.succeed({ refs: [] }),
};
