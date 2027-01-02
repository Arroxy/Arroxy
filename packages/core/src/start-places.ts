// The folders no download goes to: those a computer starts things from by
// itself, at sign-in, on a timer or as a shell or another program opens, and
// Arroxy's own. A site names the files Arroxy saves, so none is ever saved in
// one (ARCHITECTURE.md, Choices, profiles and settings, "No download goes
// where the computer starts things from").

import * as path from "node:path";

// Each by its last folders, in lower case: at any depth, wherever the home or
// the drive above them is.
const places: ReadonlyArray<ReadonlyArray<string>> = [
  // macOS
  "library/launchagents",
  "library/launchdaemons",
  "library/startupitems",
  // Windows: what starts at sign-in, the user's commands and PowerShell's profile
  "start menu/programs/startup",
  "microsoft/windowsapps",
  "windows/system32/tasks",
  "windowspowershell",
  "documents/powershell",
  // Linux: desktops, systemd, D-Bus and cron
  ".config/autostart",
  ".config/autostart-scripts",
  ".kde/autostart",
  ".kde4/autostart",
  ".config/plasma-workspace",
  ".config/environment.d",
  ".config/systemd",
  ".local/share/systemd",
  "lib/systemd",
  ".local/share/applications",
  ".local/share/dbus-1",
  "var/spool/cron",
  "var/at",
  "usr/lib/cron",
  // Shells that read every file of a folder
  ".config/fish",
  ".config/powershell",
  ".bashrc.d",
  ".zshrc.d",
  ".profile.d",
  ".oh-my-zsh",
  // Programs that run every file of a folder with the right ending as they
  // open. No list holds them all: these are those that people who download
  // videos, or whose agents do, most often have, in folders they can write to.
  // Video players' scripts
  "mpv/scripts",
  ".mpv/scripts",
  "portable_config/scripts",
  "vlc/lua",
  "org.videolan.vlc/lua",
  // Word's and Excel's templates and add-ins, on Windows and macOS
  "microsoft/word/startup",
  "xlstart",
  "startup.localized",
  // Python's packages, whose `.pth` files every Python program runs, and yt-dlp's plugins
  "site-packages",
  "dist-packages",
  "yt-dlp/plugins",
  ".yt-dlp/plugins",
  "yt-dlp-plugins",
  // Vim and Neovim
  ".vim",
  "vimfiles",
  ".config/nvim",
  "appdata/local/nvim",
  "appdata/local/nvim-data",
  ".local/share/nvim",
].map((p) => p.split("/"));

/**
 * Why no download goes to a folder: the computer starts things from it, or
 * it is Arroxy's own: its data, with the tools it runs, or the app itself,
 * which its next update replaces with all that lies there.
 */
export type FolderBar = "starts_things" | "arroxys_own";
/** The failure a download, or a file added to one, ends with for each. */
export const barredCode = {
  starts_things: "folder_starts_things",
  arroxys_own: "folder_arroxys_own",
} as const satisfies { readonly [K in FolderBar]: string };
/** One of Arroxy's own folders, with all in it, or `alone`, where a folder in it may be the user's. */
export interface OwnFolder {
  readonly at: string;
  readonly alone?: true;
}
/**
 * Arroxy's own folders, for `barred` (host.ts): the user's data folder
 * whole, or in one someone named, where their downloads may lie too, its
 * `tools`; and the folder of the app (`appFolder`).  Of a tar.gz's, only
 * the folder itself and the one with its code are: any other in it takes
 * downloads, as the user may have made it, and those the app ships there hold
 * no code.  The app's isn't where one of the `usual` folders downloads go to lies in
 * it, as where the app was unpacked right into Downloads.
 */
export const ownFolders = (o: {
  readonly data: string;
  readonly usersData: boolean;
  readonly tools: string;
  readonly app?: { readonly at: string; readonly code?: string } | undefined;
  readonly usual: ReadonlyArray<string>;
}): ReadonlyArray<OwnFolder> => {
  const { app } = o;
  const holds = (dir: string, p: string) => {
    const rel = path.relative(dir, p);
    return rel === "" || (rel.split(path.sep)[0] !== ".." && !path.isAbsolute(rel));
  };
  return [
    { at: o.usersData ? o.data : o.tools },
    ...(app?.code === undefined ? [] : [{ at: app.code }]),
    ...(app === undefined || o.usual.some((u) => holds(app.at, u))
      ? []
      : [{ at: app.at, ...(app.code === undefined ? {} : { alone: true as const }) }]),
  ];
};
/** Which of the two a folder's state is, if either. */
export const barOf = (state: string): FolderBar | undefined =>
  Object.hasOwn(barredCode, state) ? (state as FolderBar) : undefined;

/**
 * Whether the absolute path `folder` is such a place or inside one, in any
 * case, as Windows and macOS open it, on every OS: a share or a drive may be
 * another computer's.
 */
export const startsThings = (folder: string): boolean => startsAt(folder, Infinity);
/**
 * Whether `below`, folders still to be made in `folder`, would make such a place of
 * what is there: `LaunchAgents` in `Library`.  One that lies whole inside the first of
 * them is none, such as the `site-packages` of a program somebody packed.
 */
export const wouldStartThings = (folder: string, below: string): boolean =>
  startsAt(path.join(folder, below), folder.split(/[\\/]+/).filter((p) => p !== "").length);
// `last`: the last part a place may begin at.
const startsAt = (folder: string, last: number): boolean => {
  const parts = folder
    .split(/[\\/]+/)
    .filter((p) => p !== "")
    // Windows opens `Startup.` and `Startup::$INDEX_ALLOCATION` as `Startup`.
    .map((p) =>
      p
        .replace(/(?<=.):.*$/s, "")
        .replace(/(?<=[^. ])[. ]+$/, "")
        .normalize("NFC")
        .toLowerCase(),
    );
  // The system's own settings, `/private/etc` where macOS keeps them.
  if (folder.startsWith("/") && parts[parts[0] === "private" ? 1 : 0] === "etc") return true;
  return places.some((place) =>
    parts.some((_, i) => i <= last && place.every((name, j) => parts[i + j] === name)),
  );
};
