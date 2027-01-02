// The files a program of Arroxy's is started by from outside the app, the
// `arroxy` command's (command.ts) and the browsers' launcher (browsers.ts):
// a shell script, or on Windows a copy of the launcher the app ships
// (launcher/launcher.cs) with a side file that names what it runs.  Replaced
// whole and taken away while one may be running.

import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

/** A word for /bin/sh, quoted whole. */
export const sh = (word: string) => `'${word.replaceAll("'", "'\\''")}'`;
/** Whether `file` is a launcher, whose side file (`sideOf`) names what it runs. */
export const launched = (file: string) => file.toLowerCase().endsWith(".exe");
export const sideOf = (file: string) => `${file.slice(0, -".exe".length)}.shim`;

/**
 * Writes `data` at `file` when it differs, through a file renamed into
 * place, so whoever runs or reads it never sees half of it, and a link at
 * either name is never written through.  A
 * running launcher can't be renamed over, but can be renamed away: the
 * copy left behind goes at a later write (`sweepAside`).
 */
export const replace = (file: string, data: Buffer | string, mode = 0o755) => {
  try {
    if (fs.readFileSync(file).equals(Buffer.from(data))) return;
  } catch {
    // Not there yet.
  }
  const temp = `${file}.${randomUUID()}.tmp`;
  fs.writeFileSync(temp, data, { mode, flag: "wx" });
  fs.chmodSync(temp, mode);
  try {
    fs.renameSync(temp, file);
  } catch (e) {
    if (!launched(file) || !fs.existsSync(file)) throw e;
    fs.renameSync(file, aside(file));
    fs.renameSync(temp, file);
  }
};

// A name to move a running launcher to, which a later write deletes.
const aside = (file: string) => `${file}.${randomUUID()}.old`;

/** Deletes the launchers moved aside in `folder` that no longer run. */
export const sweepAside = (folder: string) => {
  for (const old of fs.readdirSync(folder))
    if (old.endsWith(".old"))
      try {
        fs.rmSync(path.join(folder, old));
      } catch {
        // Still running.
      }
};

/**
 * Takes a shim away.  A launcher still running, such as an MCP host's, is
 * moved aside, and its side file goes first, so it runs nothing more of the
 * app's.
 */
export const removeShim = (file: string) => {
  if (!launched(file)) return fs.rmSync(file, { force: true });
  try {
    fs.rmSync(sideOf(file), { force: true });
    fs.rmSync(file, { force: true });
  } catch {
    try {
      fs.renameSync(file, aside(file));
    } catch {
      // Without its side file it runs nothing of the app's.
    }
  }
};
