// Other programs of this computer, as the app finds and starts them: a
// terminal (installTerminal.ts) or a browser (storePage.ts).

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { spawn } from "@arroxy/os/spawn";

/**
 * A program to start, and what it is given; `waits`: one that hands the
 * script on and exits, whose exit code says whether it did.
 */
export interface Launch {
  readonly file: string;
  readonly args: ReadonlyArray<string>;
  readonly waits?: boolean;
}

/** Where `name` is among the PATH's folders, as an executable file. */
export const onPath = (
  name: string,
  env: { readonly [k: string]: string | undefined },
): string | undefined => {
  for (const dir of (env["PATH"] ?? "").split(path.delimiter)) {
    if (!path.isAbsolute(dir)) continue;
    const file = path.join(dir, name);
    try {
      fs.accessSync(file, fs.constants.X_OK);
      if (fs.statSync(file).isFile()) return file;
    } catch {
      // Not there, or not runnable.
    }
  }
  return undefined;
};

/**
 * Starts `l` detached, in the home folder; answers whether it started (or, if
 * it `waits`, succeeded).
 */
export const startProgram = (l: Launch): Promise<boolean> =>
  new Promise((resolve) => {
    // Hidden: only a console of its own on Windows, such as `cmd`'s, which its
    // `start` leaves at once; the window the program opens shows.
    const child = spawn(l.file, [...l.args], {
      cwd: os.homedir(),
      detached: true,
      stdio: "ignore",
      windowsHide: true,
    });
    child.once("error", () => resolve(false));
    if (l.waits === true) child.once("exit", (code) => resolve(code === 0));
    else
      child.once("spawn", () => {
        child.unref();
        resolve(true);
      });
  });
