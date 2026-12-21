// A core's first start after old Arroxy, as it happens: old Arroxy's folder
// sits where Electron kept it for an app named `arroxy`, under the dev
// daemon's own home, so the import reads only the scenario's copy, and What's
// new asks what comes over.  The core runs as a packaged app's does, in
// Germany, whose law has usage reports ask too, as they do on a real first
// start there for anyone who left old Arroxy's reports on.  The person answers in the app, which then tells what came over and
// what didn't.

import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { Effect } from "effect";
import type { Obj, Scenario } from "../build.ts";
import { reportingFrom } from "./usageReports.ts";
import { intake } from "./feedbackIntake.ts";

// Hand-written, modeled on old Arroxy 0.7.4's settings.json, with custom
// profiles, a speed limit and a download folder (packages/core/test/old-arroxy/README.md).
const settings = fileURLToPath(
  new URL("../../../core/test/old-arroxy/settings-0.7.4-changed.json", import.meta.url),
);

// Where old Arroxy kept its folder under the dev daemon's home (daemon.ts).
const oldFolder = (folder: string) =>
  path.join(
    folder,
    "home",
    ...(process.platform === "win32"
      ? ["AppData", "Roaming"]
      : process.platform === "darwin"
        ? ["Library", "Application Support"]
        : [".config"]),
    "arroxy",
  );

export const upgrade: Scenario = {
  about:
    "a core's first start after old Arroxy, asking what comes over (its settings by group, its profiles and its browser's sign-ins, its language Hungarian, which Arroxy has no words for) beside the question about usage reports; answered in the app, What's new tells what came over and what didn't",
  daemon: (folder) => {
    // The dev daemon's home (daemon.ts), where old Arroxy kept its folder.
    const home = path.join(folder, "home");
    const old = oldFolder(folder);
    fs.mkdirSync(old, { recursive: true });
    const file = JSON.parse(fs.readFileSync(settings, "utf8"));
    file.common.cookiesMode = "browser";
    // A language no release ships, so the import and Settings say it has no words.
    file.common.language = "hu";
    // A download shortcut of the user's own, which comes over with the
    // preferences on every OS (Windows takes no Ctrl with Alt, its AltGr).
    file.common.hotkeyAccelerator = "CommandOrControl+Shift+K";
    // Under the home the core serves, as a user's are, so a window names
    // them with `~`.
    file.common.defaultOutputDir = path.join(home, "Movies", "Arroxy");
    // The user's own tools would read this computer's files, which no
    // scenario does (scenarios.ts).
    delete file.common.binaryOverrides;
    // Old Arroxy sent usage reports unless this was turned off, and an
    // import carries that choice: with it unset, the question stays open.
    delete file.common.analyticsEnabled;
    fs.writeFileSync(path.join(old, "settings.json"), JSON.stringify(file));
    // What's new lists these as the notes of the running version.
    const notes = [
      {
        version: "0.0.0-next",
        intro: ["This is the new Arroxy."],
        sections: [
          {
            kind: "highlight",
            entries: [{ lead: "Pick a profile.", text: "Each download keeps its own choices." }],
          },
          { kind: "fix", entries: [{ text: "A stalled download fails and says why." }] },
        ],
      },
    ];
    // A packaged app's daemon has a feedback address, where a vote goes.
    return ["--old-arroxy", "--notes", JSON.stringify(notes), ...reportingFrom("DE"), ...intake];
  },
  build: (ctx) =>
    Effect.gen(function* () {
      const question = (yield* ctx.call("get", { ref: { _tag: "import" } })) as Obj;
      if (question["_tag"] !== "import")
        return yield* Effect.fail(
          new Error(`the core asks no import question: ${JSON.stringify(question)}`),
        );
      return { refs: [] };
    }),
};

/**
 * The same core on a computer whose language is German: the Hungarian setting
 * that comes over has no words, so the window keeps to German and says so.
 */
export const upgradeGerman: Scenario = {
  ...upgrade,
  about:
    "a core's first start after old Arroxy, whose language Hungarian has no words, on a computer in German: once it comes over, the window stays German and Settings says why",
  locale: "de-DE",
};

/** The same core with first start still open, which the window walks through. */
export const upgradeFirstStart: Scenario = {
  ...upgrade,
  about:
    "a core's first start after old Arroxy with first start still open: the window asks what comes over first, then walks the steps",
  firstStart: true,
  // The window is a packaged app's, where Start at login applies.
  daemon: async (folder) => [...(await upgrade.daemon!(folder)), "--login-ok"],
};
