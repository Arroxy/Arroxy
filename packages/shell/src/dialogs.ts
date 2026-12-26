// The shell's native dialogs for the renderer's window: a folder or files
// picked on this computer, whose daemon the window talks to, so a path
// picked here is one on the core's machine, as an action's folder or file
// slot and a file input need.  Beside them, the window's `reveal`, which
// opening.ts decides.  A dropped file's path is the
// preload's (`pathOf`).

import { type BrowserWindow, dialog, type OpenDialogOptions, shell } from "electron";
import { reveal, showLogs } from "./opening.ts";
import { answerRenderer } from "./window.ts";

/** What a pick asks for: one folder, one file, or any number of files. */
export type PickNeed = "folder" | "file" | "files";

const properties: Record<PickNeed, NonNullable<OpenDialogOptions["properties"]>> = {
  folder: ["openDirectory", "createDirectory"],
  file: ["openFile"],
  files: ["openFile", "multiSelections"],
};

/**
 * Answers the preload's `pick`, a dialog over `window` while it is open,
 * opening at the path it is given, with the absolute paths picked, none when the user cancels; and its
 * `reveal` and `showLogs`, the log's in `dataFolder`, as `ShellBridge` says.
 */
export const answerDialogs = (window: () => BrowserWindow | undefined, dataFolder: string) => {
  answerRenderer("arroxy:pick", async (need, title, at) => {
    if (need !== "folder" && need !== "file" && need !== "files")
      throw new Error(`No pick of ${String(need)}`);
    const options: OpenDialogOptions = {
      properties: properties[need],
      // macOS shows `message`, not `title`, on an open dialog.
      ...(typeof title === "string" ? { title, message: title } : {}),
      // Where it opens: the folder or file the window starts from.
      ...(typeof at === "string" && at !== "" ? { defaultPath: at } : {}),
    };
    const w = window();
    const r = await (w === undefined || w.isDestroyed()
      ? dialog.showOpenDialog(options)
      : dialog.showOpenDialog(w, options));
    return r.canceled ? [] : r.filePaths;
  });
  answerRenderer("arroxy:reveal", (given) => reveal(given, shell));
  answerRenderer("arroxy:show-logs", () => showLogs(dataFolder, shell));
};
