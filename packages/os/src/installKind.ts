// Which package this install is: the one fact, besides the feed its
// `app-update.yml` names, that decides how it takes an update
// (ARCHITECTURE.md, Updates), and that the app's `arroxy` command and start
// at login read too, so no two places tell the packages apart their own way.

import * as fs from "node:fs";
import * as path from "node:path";
import { appImageFile } from "./appImage.ts";

/** What `installKind` reads: this process's facts, which a test gives. */
export interface InstallFacts {
  readonly platform: NodeJS.Platform;
  readonly env: NodeJS.ProcessEnv;
  // The binary this process runs on: in the app, the app's own.
  readonly execPath: string;
  readonly exists: (file: string) => boolean;
  // An absolute path with every link resolved, as the OS reads it; the
  // path itself when it can't be resolved.
  readonly realpath: (file: string) => string;
  // Whether a folder is on a volume mounted read-only, as a disk image is.
  readonly readOnly: (folder: string) => boolean;
}

/** `InstallFacts`' files as this computer has them. */
export const thisComputer: Pick<InstallFacts, "exists" | "realpath" | "readOnly"> = {
  exists: fs.existsSync,
  realpath: (file) => {
    try {
      return fs.realpathSync(file);
    } catch {
      return file;
    }
  },
  // access(2) answers EROFS for write access on a read-only volume, and
  // only there: a folder the user may not write is EACCES.
  readOnly: (folder) => {
    try {
      fs.accessSync(folder, fs.constants.W_OK);
      return false;
    } catch (e) {
      return (e as NodeJS.ErrnoException).code === "EROFS";
    }
  },
};

/**
 * The package an install is.  `file` is the file the user starts, which a
 * login starts and the updater replaces: the portable `.exe`, which
 * unpacks itself elsewhere to run, the AppImage, which runs from where it
 * mounts, or the tar.gz's launcher, which starts the binary beside it
 * (`TARBALL_BINARY_SUFFIX`); a tar.gz from before its launcher has only
 * its binary to start.  `winget`: WinGet installed or upgraded it at least
 * once, and no uninstall has run since.
 * `homebrew`: Homebrew's cask installed it.  `none`: no package, such as a
 * checkout's daemon or the black-box suite's, or one this function doesn't
 * know.
 */
export type Install =
  | {
      readonly kind:
        | "flatpak"
        | "snap"
        | "mac_not_moved" // a macOS bundle still on its disk image, or translocated
        | "none";
    }
  // Windows' installer (electron-builder's NSIS)
  | { readonly kind: "installer"; readonly winget: boolean }
  // `tarball`: Linux's unpacked folder, from a tar.gz.
  | { readonly kind: "portable" | "scoop" | "appimage" | "tarball"; readonly file: string }
  | { readonly kind: "mac_app"; readonly homebrew: boolean };

/**
 * Whether the user may replace `file` where it lies, which an AppImage's
 * update needs: the new file is put beside it and takes its name
 * (packages/shell/src/appImageUpdater.ts), so it is the folder that must be
 * writable, not the file.
 */
export const canReplaceFile = (file: string): boolean => {
  try {
    fs.accessSync(path.dirname(file), fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
};

/**
 * What the tar.gz's binary adds to its launcher's name, which the user
 * starts (build.ts makes both).  Unprivileged user namespaces, which
 * Chromium's sandbox needs where its setuid helper isn't root's, as in an
 * unpacked folder, are refused on Ubuntu 24.04 on, so the launcher drops
 * the sandbox there, as the AppImage's does, and the binary started
 * directly would abort.
 */
export const TARBALL_BINARY_SUFFIX = ".bin";

/** The Flatpak's id: old Arroxy's, which its installs keep. */
export const FLATPAK_ID = "io.github.antonio_orionus.Arroxy";

/**
 * The Flatpak's command, which its launcher runs: it starts the app's
 * binary through zypak, the Electron base app's wrapper that gives
 * Chromium its sandbox inside Flatpak's, so a client in the sandbox opens
 * the app by it, as the launcher does (packages/shell/package/flatpak.ts).
 */
export const FLATPAK_COMMAND = "/app/bin/arroxy.sh";

/**
 * The variables a package's runtime sets that `installKind` reads, which
 * the daemon's fixed environment keeps (environment.ts).  electron-builder's
 * portable launcher sets `PORTABLE_EXECUTABLE_FILE` to the `.exe` the user
 * ran before it starts the copy it unpacked (its `portable.nsi`); the
 * AppImage runtime sets `APPIMAGE` to the AppImage and `APPDIR` to where it
 * mounted or unpacked it (docs.appimage.org, "Environment variables", and
 * the type 2 runtime's `runtime.c`, in both its mount and its
 * extract-and-run paths).  A process started from one of them inherits
 * them, so neither is read alone.
 */
export const INSTALL_VARIABLES = ["PORTABLE_EXECUTABLE_FILE", "APPIMAGE", "APPDIR"];

/**
 * Which package this install is, by the package's own signs.  Every kind
 * needs the daemon's script in the app's folder beside its binary
 * (packages/shell/package/bundle.ts's `dist/core.js`, in electron-builder's
 * `resources/app`), so a checkout's daemon or a test's, which may run on
 * Electron's own binary, is never taken for a package.  Then each kind has
 * a sign of its own, never a variable alone, which a process inherits from
 * whatever started it, but for the portable:
 * - Windows: the installer when its uninstaller sits beside the binary
 *   (electron-builder's `Uninstall <productFilename>.exe`, which is the
 *   productName here, the shell's PRODUCT_NAME, identity.ts), even when
 *   another app's portable launcher started it, WinGet's when the
 *   installer's `installed-by-winget` sits beside it too (the shell's
 *   installer.nsh, as old Arroxy's wrote it); else the portable `.exe`
 *   the launcher's variable names, which is Scoop's when it sits in
 *   Scoop's folder for Arroxy (`scoop\apps\arroxy\`, the app's name in
 *   Arroxy's Scoop bucket; a folder with another name reads as portable).
 *   The variable alone is enough: the launcher unpacks the app into a
 *   temporary folder that has no other sign, and the only other Windows
 *   package Arroxy ships, the installer, is known first, so only a build
 *   no package put there, started by another app's portable launcher,
 *   reads as that app's portable.
 * - Linux: the AppImage when the binary runs inside the folder `APPDIR`
 *   names (appImage.ts); the Flatpak when `/.flatpak-info` exists, which
 *   Flatpak puts in every sandbox; the Snap when the binary runs under
 *   `/snap/`; else the folder a tar.gz unpacked.
 * - macOS: whether the bundle still runs from a disk image, which mounts
 *   read-only (a bundle on any writable drive is installed), or where
 *   Gatekeeper translocated it, neither of which an updater can replace;
 *   Homebrew's when its Caskroom holds Arroxy's cask (`arroxy`, the
 *   cask's token).
 */
export const installKind = (f: InstallFacts): Install => {
  const p = f.platform === "win32" ? path.win32 : path.posix;
  const at = p.dirname(f.execPath);
  const resources =
    f.platform === "darwin" ? p.join(at, "..", "Resources") : p.join(at, "resources");
  if (!f.exists(p.join(resources, "app", "dist", "core.js"))) return { kind: "none" };
  const env = (name: string) => {
    const v = f.env[name];
    return v === undefined || v === "" ? undefined : v;
  };
  if (f.platform === "win32") {
    if (f.exists(p.join(at, "Uninstall Arroxy.exe")))
      return { kind: "installer", winget: f.exists(p.join(at, "installed-by-winget")) };
    const portable = env("PORTABLE_EXECUTABLE_FILE");
    return portable === undefined
      ? { kind: "none" }
      : {
          kind: /[\\/]scoop[\\/]apps[\\/]arroxy[\\/]/i.test(portable) ? "scoop" : "portable",
          file: portable,
        };
  }
  if (f.platform === "darwin")
    return f.execPath.includes("/AppTranslocation/") ||
      // The folder holding the bundle, `<it>/Arroxy.app/Contents/MacOS`.
      f.readOnly(p.join(at, "..", "..", ".."))
      ? { kind: "mac_not_moved" }
      : {
          kind: "mac_app",
          homebrew: ["/opt/homebrew/Caskroom/arroxy", "/usr/local/Caskroom/arroxy"].some((c) =>
            f.exists(c),
          ),
        };
  if (f.platform !== "linux") return { kind: "none" };
  const appImage = appImageFile(f.env, f.execPath, f.realpath);
  if (appImage !== undefined) return { kind: "appimage", file: appImage };
  if (f.exists("/.flatpak-info")) return { kind: "flatpak" };
  if (f.execPath.startsWith("/snap/")) return { kind: "snap" };
  return {
    kind: "tarball",
    file: f.execPath.endsWith(TARBALL_BINARY_SUFFIX)
      ? f.execPath.slice(0, -TARBALL_BINARY_SUFFIX.length)
      : f.execPath,
  };
};

/**
 * Why a login can't start this app again: run from a `checkout`,
 * which no login item can name; `not_moved`, from its disk image or where
 * macOS translocated it, a path that ends with this run; `sandboxed` in a
 * Flatpak or a Snap, which would write the entry inside its sandbox, where
 * no login reads it; or a `data_folder` other than the user's own, since a
 * login, which passes no `--data`, opens the user's own, and a start on
 * another never replaces the user's entry.
 */
export type LoginUnsupported = "checkout" | "not_moved" | "sandboxed" | "data_folder";

/**
 * Why a login can't start this install, or undefined where it can: the
 * one answer the app applies Start at login by and the core reports on the
 * setting's record, so the two never disagree (ARCHITECTURE.md, Daemon,
 * "Start at login applies only where a login can start this app again").
 */
export const loginUnsupported = (h: {
  readonly packaged: boolean;
  readonly ownDataFolder: boolean;
  readonly install: Install;
}): LoginUnsupported | undefined => {
  if (!h.packaged) return "checkout";
  if (!h.ownDataFolder) return "data_folder";
  if (h.install.kind === "mac_not_moved") return "not_moved";
  if (h.install.kind === "flatpak" || h.install.kind === "snap") return "sandboxed";
  return undefined;
};

/**
 * Why the app adds no app-menu entry of its own here: `not_appimage`,
 * since a package or an installer brings one, and what a person unpacks
 * is theirs to place, or `other_data_folder`, since the user has one
 * entry, which follows the setting of the Arroxy on their own data folder.
 * The one answer the app writes the entry by and the core reports on the
 * `app_menu_entry` setting's record (ARCHITECTURE.md, Daemon, "An AppImage
 * adds its own app-menu entry").
 */
export type AppMenuUnsupported = "not_appimage" | "other_data_folder";

export const appMenuUnsupported = (h: {
  readonly ownDataFolder: boolean;
  readonly install: Install;
}): AppMenuUnsupported | undefined => {
  if (h.install.kind !== "appimage") return "not_appimage";
  return h.ownDataFolder ? undefined : "other_data_folder";
};

/**
 * Why no browser can reach this install, or undefined where one can: run from
 * source, whose place no browser's file may name; from a Mac's disk image, a
 * path that ends with this run; on another data folder than the user's own, the
 * one Arroxy a browser finds; or, as the core alone can tell (`serverCore`), a
 * core with no app, which is what writes the browsers' files.  The one answer the app writes the browsers'
 * files by and the core reports on the `browser_extension` setting's record.
 */
export type BrowsersUnsupported =
  | "browsers_checkout"
  | "browsers_no_app"
  | "browsers_not_moved"
  | "browsers_data_folder";

export const browsersUnsupported = (h: {
  readonly packaged: boolean;
  readonly serverCore?: boolean;
  readonly ownDataFolder: boolean;
  readonly install: Install;
}): BrowsersUnsupported | undefined => {
  if (!h.packaged) return "browsers_checkout";
  if (h.serverCore === true) return "browsers_no_app";
  if (!h.ownDataFolder) return "browsers_data_folder";
  return h.install.kind === "mac_not_moved" ? "browsers_not_moved" : undefined;
};

/**
 * The folder the app itself lies in: the bundle on macOS, else the binary's
 * folder, for the portable and the AppImage the one they unpack or mount to
 * run, never where the file the user starts is kept.  None where no package
 * holds the app.  The app's next update replaces it whole, but for a tar.gz's,
 * which the user unpacked and may keep folders of their own in: `code` is the
 * one in it that holds all the app's code.
 */
export const appFolder = (
  install: Install,
  platform: NodeJS.Platform = process.platform,
  execPath: string = process.execPath,
): { readonly at: string; readonly code?: string } | undefined => {
  if (install.kind === "none") return undefined;
  const p = platform === "win32" ? path.win32 : path.posix;
  const at = p.dirname(execPath);
  if (install.kind === "tarball") return { at, code: p.join(at, "resources") };
  return { at: platform === "darwin" ? p.join(at, "..", "..") : at };
};

/** Which package this process's install is. */
export const thisInstall = (): Install =>
  installKind({
    platform: process.platform,
    env: process.env,
    execPath: process.execPath,
    ...thisComputer,
  });
