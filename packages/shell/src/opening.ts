// What the app hands to the user's other programs on the window's behalf:
// a file shown in the file manager and a page in the system browser
// (`ShellBridge`'s `reveal` and `showLogs`, `window.ts`'s handler).  The window is never
// trusted with the choice: whatever it asks, nothing handed over runs a
// program.  A file opened in its app is the core's (`@arroxy/os/opening`).

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

/** What showing a file needs of the OS: Electron's `shell`, in tests a stand-in. */
export interface FileHandOff {
  readonly showItemInFolder: (file: string) => void;
}

// The path the window gave, as one this computer looks up: absolute, with
// a leading `~` at this user's home (the core's user, who runs this app
// too).  Never a network path, whose look-up alone would sign in to its
// host.
const localPath = (given: unknown): string | undefined => {
  if (typeof given !== "string") return undefined;
  const file = /^~(?=$|[\\/])/.test(given) ? path.join(os.homedir(), given.slice(1)) : given;
  return path.isAbsolute(file) && !/^[\\/]{2}/.test(file) ? file : undefined;
};

/** `ShellBridge.reveal`. */
export const reveal = (given: unknown, to: FileHandOff): "shown" | "missing" | "refused" => {
  const file = localPath(given);
  if (file === undefined) return "refused";
  if (!fs.existsSync(file)) return "missing";
  to.showItemInFolder(file);
  return "shown";
};

/** `ShellBridge.showLogs`, for the log of the core on `dataFolder` (the core's log.ts). */
export const showLogs = (dataFolder: string, to: FileHandOff) => {
  const folder = path.join(dataFolder, "logs");
  const left = [path.join(folder, "arroxy.log"), folder].find((f) => fs.existsSync(f));
  to.showItemInFolder(left ?? dataFolder);
};

/** Whether `url` is a web page, for the system browser: http or https, nothing else. */
export const webPage = (url: string) => {
  const u = URL.parse(url);
  return u !== null && (u.protocol === "https:" || u.protocol === "http:");
};
