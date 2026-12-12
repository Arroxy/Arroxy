// Opens a dev scenario in the checkout's desktop app from the contact sheet:
// `pnpm dev app --scenario <name>` on its own, its output in the scenarios'
// `app.log`, as the app's own Scenarios menu runs it, and what it reported as
// an error given back when it fails, for the sheet to show.

import { spawn } from "node:child_process";
import * as fs from "node:fs";
import path from "node:path";
import { scenariosFolder } from "@arroxy/dev/app";
import type { Opened } from "./sheet.ts";

const checkout = path.join(import.meta.dirname, "..", "..", "..", "..");

// How much of what a failed open reported the sheet shows.
const SAID = 600;

/**
 * Opens the scenario `name` in the desktop app, building it first unless it
 * runs.  Settles once `pnpm dev app` has ended: opened, or why not, in what
 * it reported as an error.  It runs on its own, so it outlives the sheet's
 * server.
 */
export const openApp = (name: string): Promise<Opened> =>
  new Promise((done) => {
    fs.mkdirSync(scenariosFolder, { recursive: true });
    const log = path.join(scenariosFolder, "app.log");
    const errors = path.join(scenariosFolder, `app-${name}.err`);
    const out = fs.openSync(log, "a");
    const err = fs.openSync(errors, "w");
    const child = spawn(
      process.execPath,
      [path.join(checkout, "scripts", "dev.ts"), "app", "--scenario", name],
      { cwd: checkout, detached: true, stdio: ["ignore", out, err] },
    );
    fs.closeSync(out);
    fs.closeSync(err);
    child.once("error", (e) => done({ ok: false, why: `pnpm dev app didn't start: ${e.message}` }));
    child.once("close", (code) => {
      const said = fs.readFileSync(errors, "utf8").trim();
      fs.rmSync(errors, { force: true });
      if (said !== "") fs.appendFileSync(log, `${said}\n`);
      if (code === 0) return done({ ok: true });
      done({
        ok: false,
        why:
          said === "" ? `pnpm dev app ended with ${String(code)}; see ${log}` : said.slice(0, SAID),
      });
    });
    child.unref();
  });
