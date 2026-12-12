// The per-user data folder: where a computer's one daemon keeps its
// database, lock, discovery file and sign-ins, and the shell its Electron
// profile.  On a desktop it is the OS's local, non-roaming app data folder,
// computed only here (`userDataFolder`).  Why: library paths belong to one
// machine; old Arroxy's folder is never written, so going back to it still
// works and the import can read it (its updater's cache is not that
// folder: on Windows the app's start clears it); and every client finds
// the daemon through it, so its location is frozen from release 1
// (docs/adr/0013-own-name-and-data-folder.md).

import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * This user's data folder on `platform`: the OS's local, non-roaming app
 * data folder, `Arroxy Core` on Windows and macOS and `arroxy-core` under
 * the XDG data folder elsewhere.  Old Arroxy's folder, `arroxy` in the
 * roaming or config folder, differs by more than case, so it is never
 * written, even on a case-insensitive disk.  The Windows portable uses this
 * folder too: one beside its file would lose start at login, need a
 * writable folder and run a second Arroxy beside the installed one.  `env`
 * and `home` are this process's by default.
 */
export const userDataFolder = (
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  home: string = os.homedir(),
): string => {
  if (platform === "win32") {
    const local = env["LOCALAPPDATA"];
    return path.win32.join(
      local !== undefined && path.win32.isAbsolute(local)
        ? local
        : path.win32.join(home, "AppData", "Local"),
      "Arroxy Core",
    );
  }
  if (platform === "darwin")
    return path.posix.join(home, "Library", "Application Support", "Arroxy Core");
  const xdg = env["XDG_DATA_HOME"];
  // The XDG spec ignores a relative one.
  const base =
    xdg !== undefined && path.posix.isAbsolute(xdg)
      ? xdg
      : path.posix.join(home, ".local", "share");
  return path.posix.join(base, "arroxy-core");
};

/**
 * Whether `folder` is this user's data folder, as `platform` compares
 * folders: case aside on Windows and macOS.
 */
export const isUserDataFolder = (
  folder: string,
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  home: string = os.homedir(),
): boolean => {
  const p = platform === "win32" ? path.win32 : path.posix;
  const fold = (f: string) =>
    platform === "win32" || platform === "darwin" ? p.resolve(f).toLowerCase() : p.resolve(f);
  return fold(folder) === fold(userDataFolder(platform, env, home));
};

/** A checkout's own dev data folder, `.dev/data` at its root (CONTRIBUTING.md, Traps). */
export const devDataFolder = (checkout: string) => path.join(checkout, ".dev", "data");

// Defined `true` by a build that bundles for a package (the app's,
// packages/shell/package/bundle.ts, and the journey's,
// packages/journey/build.ts); code run from source leaves it out.
declare const __ARROXY_PACKAGED__: boolean | undefined;

/**
 * The root of the Arroxy checkout this code runs from, or none when it runs
 * from a package.  The package's build says so, wherever the package is
 * put: a staged app inside a checkout is still a package.
 */
export const checkout: string | undefined =
  typeof __ARROXY_PACKAGED__ === "boolean" && __ARROXY_PACKAGED__
    ? undefined
    : fileURLToPath(new URL("../../../", import.meta.url));

/**
 * The data folder a client reaches unless told another: `ARROXY_DATA`, else
 * `root`'s dev data folder, when the client runs from that checkout, so a
 * dev client never reaches a real user's, else this user's.
 */
export const defaultDataFolder = (root: string | undefined, env: NodeJS.ProcessEnv = process.env) =>
  env["ARROXY_DATA"] ?? (root === undefined ? userDataFolder() : devDataFolder(root));
