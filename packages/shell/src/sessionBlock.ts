// The shell's native module, on Windows only (`native/`): it gives
// Windows the reason a shutdown or logout waits for the daemon's drain
// (sessionEnd.ts).  A build without it, as every check's is, runs as the
// app did before it: Windows ends the app on its word.

import * as fs from "node:fs";
import { createRequire } from "node:module";

/** The module's file name: in a packaged app's resources, in a checkout's `packages/shell/native/`. */
export const SESSION_MODULE = "session.node";

interface SessionModule {
  readonly blockShutdown: (handle: Buffer, reason: string) => boolean;
}

/**
 * The module's way to give Windows a reason for the window whose native
 * handle it takes, which only the thread that made that window may call;
 * none where the module's file isn't there or won't load.
 */
export const shutdownBlocker = (file: string) => {
  if (process.platform !== "win32" || !fs.existsSync(file)) return undefined;
  try {
    return (createRequire(import.meta.url)(file) as SessionModule).blockShutdown;
  } catch (e) {
    process.stderr.write(`The shutdown hold's module didn't load: ${String(e)}\n`);
    return undefined;
  }
};
