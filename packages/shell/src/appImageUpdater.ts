// The AppImage's own update.  electron-updater deletes the running AppImage
// and then moves the new one to its place, which on another drive than its
// cache is a copy: one that fails, as on a full drive, leaves no app.  Here
// the new file lies whole beside the old one before the app quits, and takes
// its name in one rename, so one of the two is there at every moment.

import * as fs from "node:fs";
import * as path from "node:path";
import { pipeline } from "node:stream/promises";
import electronUpdater from "electron-updater";
import type { AppImageUpdater } from "electron-updater";
import { spawn } from "@arroxy/os/spawn";

// Beside the AppImage, a folder of its own: the new file keeps its name,
// which may be the AppImage's.
const folderBeside = (appImage: string) => path.join(path.dirname(appImage), ".arroxy-update");

// Its bytes alone, as `cp` would: on a FAT or NTFS drive mounted as another
// user's, setting a file's mode is refused, though anyone may write there and
// each file is executable.
const copyBytes = (from: string, to: string) =>
  pipeline(fs.createReadStream(from), fs.createWriteStream(to, { mode: 0o755 }));

/**
 * Puts `file`, a new AppImage, whole on the drive of `appImage` and answers
 * where: a link to it where both share a drive, else a copy, and on the disk
 * itself, so a power cut after `takePlace` finds it there.  One that fails
 * leaves nothing behind and throws the OS's error, naming `appImage`, whose
 * drive it is about.  `link` is a test's.
 */
export const placeBeside = async (
  file: string,
  appImage: string,
  link: (from: string, to: string) => Promise<void> = fs.promises.link,
): Promise<string> => {
  const folder = folderBeside(appImage);
  const placed = path.join(folder, path.basename(file));
  try {
    await clearBeside(appImage);
    await fs.promises.mkdir(folder);
    await link(file, placed).catch(() => copyBytes(file, placed));
    const written = await fs.promises.open(placed, "r+");
    await written.sync().finally(() => written.close());
  } catch (e) {
    await clearBeside(appImage).catch(() => {});
    throw Object.assign(new Error((e as Error).message, { cause: e }), {
      code: (e as NodeJS.ErrnoException).code,
      path: appImage,
    });
  }
  return placed;
};

/** Removes what `placeBeside` put beside `appImage` and no install took. */
export const clearBeside = (appImage: string): Promise<void> =>
  fs.promises.rm(folderBeside(appImage), { recursive: true, force: true });

/**
 * Has `placed`, from `placeBeside`, take the place of `appImage` and answers
 * the app's file now: the same, whatever the user named it, or one with the
 * new file's name where the old name held a version, as electron-updater
 * names it.  One that fails throws and leaves `appImage` as it was.
 */
export const takePlace = (placed: string, appImage: string): string => {
  const named = /\d+\.\d+\.\d+/.test(path.basename(appImage));
  const to = named ? path.join(path.dirname(appImage), path.basename(placed)) : appImage;
  fs.renameSync(placed, to);
  // The new app is there: what stays of the old one is only a file to delete.
  for (const old of [...(to === appImage ? [] : [appImage]), folderBeside(appImage)])
    try {
      fs.rmSync(old, { recursive: true, force: true });
    } catch {
      // Left where it is.
    }
  return to;
};

// Closes every file the caller left open but the three standard ones, then
// becomes the program its first argument names.
const LETS_GO =
  'for f in /proc/self/fd/*; do n=${f##*/}; [ "$n" -gt 2 ] && eval "exec $n>&-"; done; exec "$0" "$@"';
const BASH = "/bin/bash";

/**
 * Opens the AppImage at `file`, which outlives the app that asked.  Not by
 * Electron's `app.relaunch`: what it starts may gain no privileges, and so
 * can't mount an AppImage.  Chromium's open files, which lie in the asking
 * AppImage's mount, would pass to the new app and keep that mount and its
 * file until the new app quits, so bash closes them on the way: `sh` may
 * close none numbered past 9, and `-p` leaves the user's own bash start
 * file out.  Where there is no bash they pass.
 */
export const openAppImage = (file: string, args: ReadonlyArray<string>): void => {
  const [program, words] = fs.existsSync(BASH)
    ? [BASH, ["-p", "-c", LETS_GO, file, ...args]]
    : [file, args];
  spawn(program, words, { detached: true, stdio: "ignore" })
    .on("error", (e) => console.error("The AppImage couldn't be opened:", e.message))
    .unref();
};

/**
 * electron-updater's updater for the AppImage at `appImage`, which installs
 * by `placeBeside` and `takePlace`: `downloadUpdate` fails where the new
 * file has no room or may not be written, while the app still runs.
 */
export const appImageUpdater = (appImage: string): AppImageUpdater => {
  class Beside extends electronUpdater.AppImageUpdater {
    placed: string | undefined;
    override async downloadUpdate(
      ...args: Parameters<AppImageUpdater["downloadUpdate"]>
    ): Promise<Array<string>> {
      const files = await super.downloadUpdate(...args);
      const file = this.installerPath;
      if (file === null) throw new Error("The updater has no downloaded file");
      this.placed = await placeBeside(file, appImage);
      return files;
    }
    protected override doInstall(): boolean {
      if (this.placed === undefined) throw new Error("No update lies beside the AppImage");
      const app = takePlace(this.placed, appImage);
      openAppImage(app, []);
      return true;
    }
  }
  return new Beside();
};
