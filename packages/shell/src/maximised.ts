import * as fs from "node:fs";
import type { BrowserWindow } from "electron";

/**
 * Opens `window` maximised where the last run ended with it minimised from
 * maximised, which Electron keeps as not maximised (`windowStatePersistence`).
 * `file` is there from such a minimise until the window is back, so a
 * shutdown needs no last word from the app.  Call it before the window is
 * first shown.
 */
export const opensMaximised = (window: BrowserWindow, file: string) => {
  let maximised = false;
  const note = (is: boolean) => {
    try {
      if (is) fs.writeFileSync(file, "");
      else fs.rmSync(file, { force: true });
    } catch {
      // Unwritable: the next start may open it at the wrong size.
    }
  };
  // Events alone don't tell: on Linux a minimise says `unmaximize` first, and
  // macOS says none when a person drags a zoomed window smaller.
  const look = () => {
    if (!window.isMinimized()) maximised = window.isMaximized();
  };
  window.on("maximize", look);
  window.on("unmaximize", look);
  window.on("resize", look);
  window.on("move", look);
  window.on("enter-full-screen", look);
  window.on("leave-full-screen", look);
  window.on("minimize", () => note(maximised));
  window.on("restore", () => {
    note(false);
    look();
  });
  // Maximising shows a window, so not before it is to be.
  window.once("show", () => {
    if (fs.existsSync(file)) {
      note(false);
      window.maximize();
    }
    look();
  });
};
