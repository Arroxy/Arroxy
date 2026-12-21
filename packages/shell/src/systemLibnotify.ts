// The libnotify the AppImage's notifications use.
//
// electron-builder copies an old libnotify into every x64 AppImage's
// `usr/lib`, which the AppImage's launcher puts first on the library path,
// and that copy predates `notify_notification_get_activation_token`.
// Electron reads that token when a notification is clicked and hands it
// to the window it raises; without it GNOME on Wayland won't bring the
// window forward, and shows its own "Arroxy is ready" instead.  Ubuntu's
// libnotify has the call.  Remove this module once electron-builder can
// leave its libnotify out of the AppImage, or bundles one with the call.

import * as fs from "node:fs";
import * as os from "node:os";

// glibc's RTLD_NODELETE, which Node's constants don't name.
const RTLD_NODELETE = 0x1000;

/** What `preferSystemLibnotify` reads of the process; a test gives its own. */
export interface Here {
  readonly arch: string;
  readonly exists: (file: string) => boolean;
  // Loads a shared library as Node's `process.dlopen` does: a library
  // that is no Node addon is loaded, then refused, and stays loaded only
  // under RTLD_NODELETE.
  readonly dlopen: (file: string) => void;
  // The process's mapped files (`/proc/self/maps`).
  readonly maps: () => string;
  readonly realpath: (file: string) => string;
}

const real: Here = {
  arch: process.arch,
  exists: (file) => fs.existsSync(file),
  dlopen: (file) =>
    process.dlopen({ exports: {} }, file, os.constants.dlopen.RTLD_LAZY | RTLD_NODELETE),
  maps: () => fs.readFileSync("/proc/self/maps", "utf8"),
  realpath: (file) => fs.realpathSync(file),
};

/**
 * Inside the AppImage, loads the system's `libnotify.so.4`, where the
 * system has one, before Electron loads its own: Electron's later
 * `dlopen("libnotify.so.4")` then gets that copy, since glibc answers a
 * library by its soname with one already loaded.  Where none is found, or
 * it doesn't stay loaded, the bundled copy serves as before.  Call it
 * only in the AppImage, before the first notification.  Never throws.
 * Returns the copy loaded, or undefined.
 *
 * Risk: this rests on glibc's soname match and on a library staying loaded
 * when Node refuses it as no addon; the maps are read to check the second,
 * and the bundled copy serves where it fails.
 */
export const preferSystemLibnotify = (here: Here = real): string | undefined => {
  // electron-builder bundles its libraries only in x64 AppImages.
  if (here.arch !== "x64") return undefined;
  const file = ["/usr/lib/x86_64-linux-gnu", "/lib/x86_64-linux-gnu", "/usr/lib64", "/usr/lib"]
    .map((dir) => `${dir}/libnotify.so.4`)
    .find(here.exists);
  if (file === undefined) return undefined;
  try {
    here.dlopen(file);
  } catch {
    // Expected: Node refuses a library that registers no addon, after loading it.
  }
  try {
    // The maps name the file a link leads to.
    const loaded = here.maps().includes(here.realpath(file));
    console.info(
      loaded
        ? `Notifications use the system's libnotify, ${file}`
        : `The system's libnotify, ${file}, didn't stay loaded: notifications use the AppImage's`,
    );
    return loaded ? file : undefined;
  } catch {
    return undefined;
  }
};
