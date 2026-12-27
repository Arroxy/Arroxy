// Windows' portable version beside the installed one.  Both keep everything
// in the same data folder (`@arroxy/os/dataFolder`), so the switch to the
// installed version moves nothing: its installer runs, and the installed app
// opens on what is there.  The portable's own file stays where the person
// put it, and may be opened again long after the switch.

import * as fs from "node:fs";
import * as path from "node:path";
import electronUpdater from "electron-updater";
import type { NsisUpdater } from "electron-updater";
import { older } from "@arroxy/client/node/connect";
import { INSTALL_VARIABLES } from "@arroxy/os/installKind";
import { readRegistry, registryValue } from "@arroxy/os/registry";
import { spawn } from "@arroxy/os/spawn";
import { PRODUCT_NAME } from "./identity.ts";

/**
 * Where the installer writes the folder it installed to, as its value
 * `InstallLocation`: a key named by electron-builder's id for `APP_ID`
 * (`NsisTarget`, the UUID v5 of the app's id), which its uninstall removes.
 */
export const INSTALL_KEY = "HKCU\\Software\\676f1cb1-b4d3-53ac-88ee-2c2f796d54e2";

/** The installed Arroxy: its program and version. */
export interface Installed {
  readonly exe: string;
  readonly version: string;
}

/**
 * The Arroxy installed for this user, none where there is none, where its
 * files are gone, and where it is old Arroxy, which keeps its version inside
 * an archive.  `registry` reads a key's text values, a test's own in a test.
 */
export const installedArroxy = async (
  registry: (key: string) => Promise<string | undefined> = readRegistry,
): Promise<Installed | undefined> => {
  const folder = registryValue((await registry(INSTALL_KEY)) ?? "", "InstallLocation");
  if (folder === undefined || folder === "") return undefined;
  const exe = path.join(folder, `${PRODUCT_NAME}.exe`);
  try {
    await fs.promises.access(exe);
    const app = await fs.promises.readFile(
      path.join(folder, "resources", "app", "package.json"),
      "utf8",
    );
    const version = (JSON.parse(app) as { readonly version?: unknown }).version;
    return typeof version === "string" ? { exe, version } : undefined;
  } catch {
    return undefined;
  }
};

/**
 * Whether a portable at `version` gives way to `installed`: one as new or
 * newer.  A person who switched and opens the old file out of habit gets
 * the Arroxy they switched to, rather than an older core on the data the
 * newer one wrote.  A portable newer than the installed one runs as itself.
 */
export const givesWay = (installed: Installed | undefined, version: string): boolean =>
  installed !== undefined && !older(installed.version, version);

/**
 * Starts `file` with `args`, to outlive this app; resolves once it runs, and
 * fails where Windows won't start it.  In its own folder, never the launcher's
 * temporary one, which the launcher deletes, and without the variables that
 * say a portable started it (`INSTALL_VARIABLES`): an installed Arroxy whose
 * uninstaller is gone would read itself as this portable, and open itself.
 */
export const open = (file: string, args: ReadonlyArray<string>): Promise<void> =>
  new Promise((resolve, reject) => {
    const env = { ...process.env };
    for (const name of INSTALL_VARIABLES) delete env[name];
    const child = spawn(file, args, {
      detached: true,
      stdio: "ignore",
      cwd: path.dirname(file),
      env,
    });
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });

/**
 * What the portable's file is started with after a switch that installed
 * nothing, so the new start says so.
 */
export const NOT_INSTALLED = "--not-installed";

/**
 * electron-updater's updater for the portable, which stays until its
 * installer has ended: an installed app's file has to be free for its
 * installer, the portable's needn't be, and only an app still there can tell
 * that Windows stopped the installer or that it gave up.  The installer shows
 * its progress, as nothing else on screen says that Arroxy is coming back,
 * and opens the installed app, which waits for this one's end
 * (main.ts, `singleInstance`).  It isn't told that it updates an install
 * (`--updated`): it would then close an old Arroxy at work without asking.
 * `done` ends this app once an Arroxy newer than `version`, this one's, is
 * installed; an install that didn't happen is the updater's `error`.
 */
export const portableUpdater = (version: string, done: () => void): NsisUpdater => {
  class Watched extends electronUpdater.NsisUpdater {
    override quitAndInstall(): void {
      const file = this.installerPath;
      const failed = (why: string) => void this.emit("error", new Error(why));
      if (file === null) return failed("The updater has no downloaded installer");
      const child = spawn(file, ["--force-run"], {
        detached: true,
        stdio: "ignore",
      });
      child.once("error", (e) => failed(`Windows didn't start the installer: ${e.message}`));
      child.once("exit", (code) => {
        void installedArroxy().then((there) =>
          code === 0 && there !== undefined && older(version, there.version)
            ? done()
            : failed(`The installer ended with ${String(code)} and installed nothing`),
        );
      });
    }
  }
  return new Watched();
};
