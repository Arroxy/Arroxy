// The steps a device's first start walks, and the core's asks within them:
// the paths of the first-start wizard's spec (§2.3, §6b) as the core lists them.

import { expect, it } from "@effect/vitest";
import { firstStart, type FirstStartFacts } from "../src/first-start.ts";

const open: FirstStartFacts = {
  coreOpen: true,
  importState: "not_asked",
  brought: false,
  unticked: [],
  reportsAsk: false,
  loginLeftOut: false,
};

it.each([
  {
    name: "a fresh first start asks the whole list, with the reports question where one waits",
    facts: { reportsAsk: true },
    steps: ["welcome", "downloads", "background", "privacy"],
    asks: ["folder", "login"],
  },
  {
    name: "a fresh first start where nothing reports has no reports step",
    facts: {},
    steps: ["welcome", "downloads", "background"],
    asks: ["folder", "login"],
  },
  {
    name: "a second device is asked its own choices only",
    facts: { coreOpen: false, reportsAsk: true },
    steps: ["welcome", "downloads", "background"],
    asks: [],
  },
  {
    name: "an open import is the only step until it is answered",
    facts: { importState: "asking" },
    steps: ["import"],
    asks: [],
  },
  {
    name: "Start fresh after the import walks the whole list",
    facts: { importState: "answered", brought: false, reportsAsk: true },
    steps: ["welcome", "downloads", "background", "privacy"],
    asks: ["folder", "login"],
  },
  {
    name: "Bring over leaves only what is new, then the reports question",
    facts: { importState: "answered", brought: true, reportsAsk: true },
    steps: ["news", "privacy"],
    asks: ["login"],
  },
  {
    name: "Bring over with the look and language group unticked asks it again after what is new, with while you work",
    facts: { importState: "answered", brought: true, unticked: ["preferences"] },
    steps: ["news", "welcome", "background"],
    asks: ["login"],
  },
  {
    name: "Bring over with the download folder group unticked asks its folder again",
    facts: { importState: "answered", brought: true, unticked: ["downloads"] },
    steps: ["news", "downloads"],
    asks: ["folder", "login"],
  },
  {
    name: "starting at login is left out where no user can lift what stops it",
    facts: { loginLeftOut: true },
    steps: ["welcome", "downloads", "background"],
    asks: ["folder"],
  },
] as const)("$name", ({ facts, steps, asks }) => {
  expect(firstStart({ ...open, ...facts } as FirstStartFacts)).toEqual({ steps, asks });
});
