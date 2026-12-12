// Where old Arroxy kept its data folder, which the core's import reads and
// the release gate's journey stages.

import * as path from "node:path";

/**
 * Old Arroxy's usual folders on `platform`, as Electron named its profile
 * folder from the environment the daemon runs with (`daemonEnvironment`
 * keeps the OS folders they hang from): Windows' `%APPDATA%\arroxy`, for
 * the installer and the portable build alike; macOS'
 * `~/Library/Application Support/arroxy`; and on Linux and the BSDs
 * `$XDG_CONFIG_HOME/arroxy`, else `~/.config/arroxy`, each also as `Arroxy`,
 * since old scripts disagreed on its case; `~/.config` is searched after
 * a set XDG_CONFIG_HOME too, in case it changed since old Arroxy ran.  The import takes the first that
 * holds old Arroxy's settings.
 */
export const oldArroxyPlaces = (
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
): ReadonlyArray<string> => {
  if (platform === "win32") {
    const home = env["USERPROFILE"] ?? env["HOME"];
    const set = env["APPDATA"];
    const appData =
      (set !== undefined && path.win32.isAbsolute(set) ? set : undefined) ??
      (home === undefined ? undefined : path.win32.join(home, "AppData", "Roaming"));
    return appData === undefined ? [] : [path.win32.join(appData, "arroxy")];
  }
  const home = env["HOME"];
  if (platform === "darwin")
    return home === undefined
      ? []
      : [path.posix.join(home, "Library", "Application Support", "arroxy")];
  const configs = [
    ...(env["XDG_CONFIG_HOME"] === undefined || !path.posix.isAbsolute(env["XDG_CONFIG_HOME"])
      ? []
      : [env["XDG_CONFIG_HOME"]]),
    ...(home === undefined ? [] : [path.posix.join(home, ".config")]),
  ];
  return [...new Set(configs)].flatMap((c) => [
    path.posix.join(c, "arroxy"),
    path.posix.join(c, "Arroxy"),
  ]);
};
