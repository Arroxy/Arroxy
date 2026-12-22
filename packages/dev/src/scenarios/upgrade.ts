// A core's first start after old Arroxy, as it happens: old Arroxy's folder
// sits where Electron kept it for an app named `arroxy`, under the dev
// daemon's own home, so the import reads only the scenario's copy, and What's
// new asks what comes over.  The core runs as a packaged app's does, in
// Germany, whose law has usage reports ask too, as they do on a real first
// start there for anyone who left old Arroxy's reports on.  The person answers in the app, which then tells what came over and
// what didn't.

import * as fs from "node:fs";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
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

// The cookies old Arroxy's Explore kept, as `@arroxy/os/oldExplore` reads them,
// invented: signed in to YouTube, to Instagram once, and at a forum Arroxy knows
// no sign-in for.
const signedIn = (folder: string) => {
  const store = path.join(oldFolder(folder), "Partitions", "arroxy-explore");
  fs.mkdirSync(store, { recursive: true });
  const db = new DatabaseSync(path.join(store, "Cookies"));
  db.exec(`CREATE TABLE cookies (host_key TEXT, top_frame_site_key TEXT, name TEXT, value TEXT,
    encrypted_value BLOB, path TEXT, expires_utc INTEGER, is_secure INTEGER, is_httponly INTEGER,
    samesite INTEGER, has_expires INTEGER)`);
  const add = db.prepare(
    `INSERT INTO cookies VALUES (?, '', ?, 'invented', x'', '/', (? + 11644473600) * 1000000, 1, 1, -1, 1)`,
  );
  const now = Math.floor(Date.now() / 1000);
  add.run(".youtube.com", "SID", now + 90 * 86_400);
  add.run(".instagram.com", "sessionid", now - 86_400);
  add.run(".forum.test", "sid", now + 86_400);
  db.close();
};

/** The same core where the person had also signed in to sites in old Arroxy's Explore. */
export const upgradeSignIns: Scenario = {
  ...upgrade,
  about:
    "a core's first start after old Arroxy, in whose Explore the person had signed in to YouTube, and to Instagram, which has signed them out since: What's new asks whether the sign-ins come over too",
  daemon: async (folder) => {
    const args = await upgrade.daemon!(folder);
    signedIn(folder);
    return args;
  },
};

/** The same with first start still open. */
export const upgradeSignInsFirstStart: Scenario = {
  ...upgradeSignIns,
  about:
    "a core's first start after old Arroxy with sign-ins made in its Explore, first start still open: the window asks what comes over, sign-ins among it",
  firstStart: true,
  daemon: async (folder) => [...(await upgradeSignIns.daemon!(folder)), "--login-ok"],
};
