// The `arroxy` command old Arroxy's Linux install script left: a link in
// `~/.local/bin` to its AppImage, which its updater replaces in place, so
// after the update to this app the link starts it with the CLI's
// arguments.  An AppImage gets no command of its own (`command.ts`), so a
// start under that name can run the CLI, as the shim does elsewhere:
// `commandArgs` says which starts do.

import { spawnSync } from "node:child_process";
import * as os from "node:os";
import * as path from "node:path";
import { AT_DOWNLOAD, HIDDEN } from "@arroxy/client/node/connect";
import { appImageFile } from "@arroxy/os/appImage";
import { BROWSER_HOST } from "@arroxy/os/hostCommand";

const COMMAND = "arroxy";

/**
 * The CLI's arguments when this start, of the binary at `execPath`, is the
 * `arroxy` command: an AppImage started under that name, which the
 * AppImage's runtime puts in `ARGV0` (its menu entry runs its own file's
 * name).  The AppImage's
 * launcher puts `--no-sandbox` first where the system gives Chromium no
 * sandbox; the CLI takes no such flag.
 *
 * The name alone can't decide.  Where the file itself is called `arroxy`,
 * every start has it, the one the CLI makes to open the app too, which would
 * run the CLI again without end.  So a start as Arroxy itself opens the app
 * (`HIDDEN` or `AT_DOWNLOAD` first) is the app.  So is any start of a file of that name with
 * no arguments, through a link too, as a file manager, a menu entry (AM, an
 * AppImage manager, names its files so) or an update's restart makes it.
 * Only a link `arroxy` to a file of another name is the command with none,
 * and prints its help.
 */
export const commandArgs = (
  env: NodeJS.ProcessEnv,
  argv: ReadonlyArray<string>,
  execPath: string,
): ReadonlyArray<string> | undefined => {
  const argv0 = env["ARGV0"];
  const file = appImageFile(env, execPath);
  if (file === undefined || argv0 === undefined) return undefined;
  if (path.basename(argv0) !== COMMAND) return undefined;
  const given = argv.slice(1);
  const args = given[0] === "--no-sandbox" ? given.slice(1) : given;
  if (args[0] === HIDDEN || args[0]?.startsWith(AT_DOWNLOAD)) return undefined;
  return args.length === 0 && path.basename(file) === COMMAND ? undefined : args;
};

/**
 * Whether this start, of the binary at `execPath`, is a browser's, of the
 * browser host: an AppImage started under that name (browsers.ts).
 */
export const startsBrowserHost = (env: NodeJS.ProcessEnv, execPath: string): boolean =>
  appImageFile(env, execPath) !== undefined &&
  path.basename(env["ARGV0"] ?? "") === BROWSER_HOST.name;

/**
 * Runs the program at `entry`, the CLI or the browser host, with `args` on the app's own binary in Node mode, on the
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
  // Without the name, so a start from this run is judged by its own, even
  // where the AppImage's runtime leaves an inherited `ARGV0`.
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
