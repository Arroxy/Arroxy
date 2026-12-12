// The `arroxy` command old Arroxy's Linux install script left: a link in
// `~/.local/bin` to its AppImage, which its updater replaces in place, so
// after the update to this app the link starts it with the CLI's
// arguments.  An AppImage gets no command of its own (`command.ts`), so a
// start under that name runs the CLI, as the shim does elsewhere.

import { spawnSync } from "node:child_process";
import * as os from "node:os";
import * as path from "node:path";
import { appImageFile } from "@arroxy/os/appImage";

/**
 * The CLI's arguments when this start, of the binary at `execPath`, is the
 * `arroxy` command: an AppImage started under that name, which the
 * AppImage's runtime puts in `ARGV0` (its menu entry runs its own file's
 * name).  The AppImage's
 * launcher puts `--no-sandbox` first where the system gives Chromium no
 * sandbox; the CLI takes no such flag.
 */
export const commandArgs = (
  env: NodeJS.ProcessEnv,
  argv: ReadonlyArray<string>,
  execPath: string,
): ReadonlyArray<string> | undefined => {
  const argv0 = env["ARGV0"];
  if (appImageFile(env, execPath) === undefined || argv0 === undefined) return undefined;
  if (path.basename(argv0) !== "arroxy") return undefined;
  const args = argv.slice(1);
  return args[0] === "--no-sandbox" ? args.slice(1) : args;
};

/**
 * Runs the CLI with `args` on the app's own binary in Node mode, on the
 * caller's terminal, and answers its exit code.  It waits synchronously,
 * so Electron goes no further than its main script: a terminal with no
 * display, such as an SSH session, still runs the command, and nothing of
 * the app's profile is touched.  The CLI opens the app from `APPIMAGE`,
 * never from this run's mount, which ends with it.
 */
export const runCommand = (o: {
  readonly runtime: string;
  readonly entry: string;
  readonly args: ReadonlyArray<string>;
  readonly env: NodeJS.ProcessEnv;
}): number => {
  // Without the name, so the app the CLI opens from the AppImage is the app
  // even where its runtime leaves an inherited `ARGV0`.
  const { ARGV0: _, ...env } = o.env;
  const run = spawnSync(o.runtime, [o.entry, ...o.args], {
    stdio: "inherit",
    env: { ...env, ELECTRON_RUN_AS_NODE: "1" },
  });
  if (run.error !== undefined) {
    console.error(`arroxy: ${run.error.message}`);
    // As a shell answers for a command it can't run.
    return 127;
  }
  return run.status ?? 128 + (run.signal === null ? 0 : (os.constants.signals[run.signal] ?? 0));
};
