// The Windows portable's leftovers. Its launcher (electron-builder
// 26.18.0, `portable.nsi`, with `unpackDirName: true`, config.ts) unpacks
// the app at each start into its own folder in TEMP, `ns<random>.tmp\app`,
// and deletes that folder once the app's main process ends; the files a
// process of the app still maps then stay (the binary and the GPU's DLLs),
// about 200 MB a start. So each start removes what earlier ones left, and
// so does the installed app's, after which the portable may be deleted.

import * as fs from "node:fs";
import * as path from "node:path";

// The folder the launcher unpacks into, which NSIS names `ns<random>.tmp`.
const LAUNCHER = /^ns.*\.tmp$/i;
// What a launcher keeps beside `app` until it exits: the archive it unpacks
// (`app-64.7z`) and the folder it unpacks it into (`7z-out`)
// (`extractAppPackage.nsh`).  A launcher killed rather than ended keeps
// them for good.
const LAUNCHERS = /^(app-.*|7z-out)$/i;
// Longer than any launcher takes to unpack the app and start it: before it
// starts, no process runs its binary, so only its age tells it from a
// killed launcher's leftover.
const STARTING_MS = 10 * 60_000;

/**
 * Removes the copies of the app that earlier starts of the portable left:
 * where `exe`, this start's binary, runs from a launcher's
 * `<TEMP>\ns*.tmp\app`, beside its own; for the installed app, in `temp`.
 * Those are every other `ns*.tmp` there whose launcher isn't still starting
 * (at `now`) and whose `app` holds a binary of `exe`'s name that no process
 * runs. Does nothing for a binary anywhere else without `temp`.  A copy a
 * process that has just ended still holds is removed once it has let go:
 * `fs.promises.rm` retries that refusal, which Node 24's `fs.rmSync` on
 * Windows doesn't whatever its `maxRetries`.
 */
export const sweepLeftovers = async (
  exe: string,
  { temp: given, now = Date.now() }: { readonly temp?: string; readonly now?: number } = {},
): Promise<void> => {
  const app = path.dirname(exe);
  const own = path.dirname(app);
  const launched = path.basename(app).toLowerCase() === "app" && LAUNCHER.test(path.basename(own));
  const temp = launched ? path.dirname(own) : given;
  if (temp === undefined) return;
  let names: ReadonlyArray<string>;
  try {
    names = fs.readdirSync(temp);
  } catch {
    return;
  }
  for (const name of names) {
    if (!LAUNCHER.test(name)) continue;
    if (launched && name.toLowerCase() === path.basename(own).toLowerCase()) continue;
    const folder = path.join(temp, name);
    try {
      if (
        fs.readdirSync(folder).some((f) => LAUNCHERS.test(f)) &&
        now - fs.statSync(folder).mtimeMs < STARTING_MS
      )
        continue;
      // Windows refuses to delete a binary any process runs, and every
      // process of a copy, its daemon and the tools' JS runtime too, runs
      // it: so a running copy keeps its files.  Never renamed, which
      // Windows allows a running binary.
      fs.unlinkSync(path.join(folder, "app", path.basename(exe)));
      await fs.promises.rm(folder, { recursive: true, force: true, maxRetries: 3 });
    } catch {
      // Not a copy of the app, a running one, or held past the retries.
    }
  }
};
