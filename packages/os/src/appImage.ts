// Whether a program runs from an AppImage.  The AppImage's runtime tells
// the app `APPIMAGE`, its own file, and `APPDIR`, the mount it runs from,
// and every process started from it inherits both: a terminal opened from
// another AppImage's app hands them to whatever it runs.  So only a program
// whose binary lies in that mount is the AppImage's.

import * as fs from "node:fs";
import * as path from "node:path";

// `file` with every link resolved, as the OS reads it; `file` itself when
// it is gone or unreadable.
const realOrGiven = (file: string): string => {
  try {
    return fs.realpathSync(file);
  } catch {
    return file;
  }
};

/**
 * The AppImage file `execPath` runs from, or undefined when it runs from
 * none.  `realpath` resolves a path's links as the OS does; a test gives
 * its own.  AppImages run only on Linux, so paths read as POSIX ones.
 */
export const appImageFile = (
  env: NodeJS.ProcessEnv,
  execPath: string,
  realpath: (file: string) => string = realOrGiven,
): string | undefined => {
  const file = env["APPIMAGE"];
  const dir = env["APPDIR"];
  if (file === undefined || file === "" || dir === undefined || dir === "") return undefined;
  // The binary's path is its real one (`/proc/self/exe`); the mount's may
  // pass through a link, such as a linked temp folder, and the runtime
  // builds it from `TMPDIR` as given, doubled separators included.
  const inside = path.posix.relative(
    realpath(path.posix.resolve(dir)),
    path.posix.resolve(execPath),
  );
  const outside = inside === "" || inside === ".." || inside.startsWith("../");
  return outside || path.posix.isAbsolute(inside) ? undefined : file;
};
