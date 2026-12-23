// Whether this Linux session has a display for the app, as far as a look at
// its files tells.  Electron's own look comes only after the app's script
// has begun, and ends the process when it finds none (main.ts).

import * as fs from "node:fs";
import * as path from "node:path";
import { cookieFor, displayNumber, socketsOf } from "./xserver.ts";

const isSocket = (file: string) => {
  try {
    return fs.statSync(file).isSocket();
  } catch {
    return false;
  }
};

/**
 * Whether the display Electron will draw on is there: `ozone`, `wayland` or
 * `x11` (`ozoneOf`, hotkey.ts), has its socket, and an X server's cookie is in the
 * file `env` names, else in `home`.  False where it can't tell, such as a
 * display on another machine or a server that asks for no cookie; true for
 * one that only looks alive, such as a socket a crash left.  Answers
 * at once: before Electron is ready nothing a script waits for arrives.
 */
export const displayThere = (
  ozone: string | undefined,
  env: { readonly [name: string]: string | undefined },
  home: string,
): boolean => {
  if (ozone === "wayland")
    return isSocket(
      path.resolve(env["XDG_RUNTIME_DIR"] ?? "/", env["WAYLAND_DISPLAY"] || "wayland-0"),
    );
  const number = displayNumber(env["DISPLAY"]);
  return (
    number !== undefined &&
    socketsOf(number).some(isSocket) &&
    cookieFor(env["XAUTHORITY"] ?? path.join(home, ".Xauthority"), number) !== undefined
  );
};
