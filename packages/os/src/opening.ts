// Opening a file in the app the computer picks for it, for the daemon,
// which does it for every client on the core's own computer.  Whatever a
// client asks, nothing started runs a program: only kinds an app shows or
// plays, found by the real path, and never a network path.

import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

/**
 * What starting the system's opener needs: `start` hands `target`, a file,
 * to the computer's own opener (`open`, `xdg-open`, Windows' shell) and
 * rejects when no app takes it (`NotTaken`), when the computer has no display
 * to open it on (`NoDisplay`), or when none could be started; `reveal` shows
 * `target`, a file or a folder, in the computer's file manager, selecting it
 * where the manager can, and never runs it, whatever its kind.
 * `systemOpener` is the real one, a test's is a stand-in.
 */
export interface Opener {
  readonly start: (target: string) => Promise<void>;
  readonly reveal: (target: string) => Promise<void>;
  /**
   * The type the computer's opener will give `target`, where it types by the
   * file's content rather than its name (Linux's `xdg-open` does, without
   * the `mimetype` tool): `openFile` starts the file only when that type is
   * one an app only shows or plays, since a download's text can be written by
   * its site and typed as a script.  An opener without it types by name.
   * It rejects where it can't say the type its opener will act on, as on a
   * Linux desktop whose `xdg-open` types files its own way (`xdgType`): the
   * file is revealed instead.
   */
  readonly typeOf?: (target: string) => Promise<string>;
}

/** There is no display to open a file on, as on a Linux server. */
export class NoDisplay extends Error {
  constructor() {
    super("This computer has no display to open it on");
  }
}

/** The opener ran and said no app took the file, by its exit code. */
export class NotTaken extends Error {}

/** A command line for the computer's opener. */
export interface Launch {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  /** Whether the launcher's exit code says the file was taken. */
  readonly reads: boolean;
  /** The arguments are one command line to pass as written (Windows). */
  readonly verbatim?: true;
}

/**
 * The command that starts `target` (`start`) or reveals it (`reveal`) on
 * `platform`, or why there is none.  The path is always handed as one
 * argument the launcher takes literally: macOS `open` and `xdg-open` read
 * no wildcards, and on Windows `rundll32`'s ShellExec_RunDLL takes the path
 * as it is, in any script.  Ruled out there: PowerShell's Start-Process,
 * which reads `[` and `]` in a name such as `Title [id].mp4` as a character
 * class, and url.dll's FileProtocolHandler, which takes only letters of the
 * computer's own code page, so a Japanese or Cyrillic name on an English
 * Windows opened nothing.  On a Linux computer
 * with no display, `xdg-open` falls back to `$BROWSER` or a text browser on
 * this computer, so there is none.
 */
export const launchFor = (
  platform: NodeJS.Platform,
  verb: "start" | "reveal",
  target: string,
  env: NodeJS.ProcessEnv,
): Launch | Error => {
  if (platform === "darwin")
    return {
      command: "/usr/bin/open",
      args: verb === "reveal" ? ["-R", target] : [target],
      reads: true,
    };
  if (platform === "win32") {
    // By full path: Windows looks in the current folder before PATH.
    const root = env["SystemRoot"] ?? "C:\\Windows";
    return verb === "reveal"
      ? // Explorer exits 1 whether or not it selected the file, and reads
        // `/select,"<path>"` as written: Node's own quoting of the whole
        // argument opens nothing.  A Windows name holds no quote.
        {
          command: `${root}\\explorer.exe`,
          args: [`/select,"${target}"`],
          reads: false,
          verbatim: true,
        }
      : {
          command: `${root}\\System32\\rundll32.exe`,
          args: ["shell32.dll,ShellExec_RunDLL", target],
          reads: false,
        };
  }
  if ((env["DISPLAY"] ?? "") === "" && (env["WAYLAND_DISPLAY"] ?? "") === "")
    return new NoDisplay();
  return {
    command: "xdg-open",
    args: [verb === "reveal" ? path.dirname(target) : target],
    reads: true,
  };
};

// How long a launcher that reads its exit code may run before the app it
// started is taken as up: `xdg-open` stays until some handlers' apps quit,
// and the edit that asked holds the write lock meanwhile.
const LAUNCH_MS = 2000;

/** Runs `launch`, resolving when the launcher says the file was taken. */
export const runLaunch = (launch: Launch | Error): Promise<void> =>
  launch instanceof Error
    ? Promise.reject(launch)
    : new Promise<void>((resolve, reject) => {
        const { BROWSER: _ignored, ...env } = process.env;
        const child = spawn(launch.command, launch.args, {
          stdio: "ignore",
          windowsVerbatimArguments: launch.verbatim === true,
          env,
        });
        const timer = setTimeout(() => {
          child.unref();
          resolve();
        }, LAUNCH_MS);
        child.once("error", (e) => (clearTimeout(timer), reject(e)));
        child.once("close", (code) => {
          clearTimeout(timer);
          if (code === 0 || !launch.reads) resolve();
          else reject(new NotTaken(`${launch.command} exited ${code}`));
        });
      });

// The desktop xdg-utils' `xdg-open` and `xdg-mime` take this session for, by
// the environment they read (`detectDE` in xdg-utils' xdg-utils-common.in,
// without its D-Bus probe for GNOME, which also says gnome, and without the
// desktop overrides, which `xdgTypesAsOpener` refuses), as one of the words
// they switch on; `generic` where none is found.  `exists` says
// whether a file is there (`/run/.toolboxenv`, `/.flatpak-info`).
export const xdgDesktop = (env: NodeJS.ProcessEnv, exists: (file: string) => boolean): string =>
  exists("/.flatpak-info") ? "flatpak" : detected(env, exists);
const detected = (env: NodeJS.ProcessEnv, exists: (file: string) => boolean): string => {
  if (exists("/run/.toolboxenv")) return "toolbx";
  const named: { readonly [name: string]: string } = {
    Cinnamon: "cinnamon",
    "X-Cinnamon": "cinnamon",
    ENLIGHTENMENT: "enlightenment",
    GNOME: "gnome",
    KDE: "kde",
    DEEPIN: "deepin",
    Deepin: "deepin",
    deepin: "deepin",
    DDE: "deepin",
    LXDE: "lxde",
    LXQt: "lxqt",
    MATE: "mate",
    XFCE: "xfce",
    Budgie: "budgie",
    "X-Generic": "generic",
  };
  for (const d of (env["XDG_CURRENT_DESKTOP"] ?? "").split(":")) {
    const found = Object.hasOwn(named, d) ? named[d] : undefined;
    if (found !== undefined) return found;
  }
  if (env["KDE_FULL_SESSION"]) return "kde";
  if (env["GNOME_DESKTOP_SESSION_ID"]) return "gnome";
  if (env["MATE_DESKTOP_SESSION_ID"]) return "mate";
  if ((env["DESKTOP"] ?? "").startsWith("Enlightenment")) return "enlightenment";
  if (env["LXQT_SESSION_CONFIG"]) return "lxqt";
  const session = env["DESKTOP_SESSION"] ?? "";
  if (session === "gnome") return "gnome";
  if (session === "LXDE" || session === "Lubuntu") return "lxde";
  if (session === "MATE") return "mate";
  if (["xfce", "xfce4", "Xfce Session"].includes(session)) return "xfce";
  return "generic";
};

// The desktops whose `xdg-open` types a file with the library `xdg-mime
// query filetype` types it with, read from xdg-utils' `open_*` and `info_*`
// functions (xdg-open.in, xdg-mime.in): KDE's `kde-open` and
// `kmimetypefinder`, `gio open` and `gio info` on GNOME and its kin, LXQt's
// `qtxdg-mat open` and `mimetype`, and the generic route, which asks
// `xdg-mime query filetype` itself.  The others open through their own
// opener (Xfce's `exo-open`, LXDE's `pcmanfm`, Deepin's `dde-open`,
// Enlightenment's, and the portal on Flatpak and Toolbx) while `xdg-mime`
// types by `file`, `mimetype` or `gio`, so the type it names may not be the
// one the opener acts on.
const sameTyping: ReadonlySet<string> = new Set([
  "kde",
  "gnome",
  "gnome3",
  "cinnamon",
  "budgie",
  "mate",
  "lxqt",
  "generic",
]);

/**
 * Whether `xdg-mime query filetype` names the type `xdg-open` acts on, on the
 * desktop `env` says.  Never where a desktop override (`XDG_UTILS_*_OVERRIDE_DE`)
 * is set: only the newest xdg-utils read one, each tool its own, so the two
 * may pick different desktops, and an older xdg-open ignores it.
 */
export const xdgTypesAsOpener = (
  env: NodeJS.ProcessEnv,
  exists: (file: string) => boolean = fs.existsSync,
): boolean =>
  !Object.keys(env).some((k) => /^XDG_UTILS_(?:[A-Z]+_)?OVERRIDE_DE$/.test(k) && env[k]) &&
  sameTyping.has(xdgDesktop(env, exists));

// What a tool that names a file's type prints, lowercased; rejects where it
// fails, says nothing or takes too long.
const typeSaid = (command: string, args: ReadonlyArray<string>): Promise<string> =>
  new Promise<string>((resolve, reject) => {
    const { BROWSER: _ignored, ...env } = process.env;
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "ignore"], env });
    let out = "";
    child.stdout.on("data", (d: Buffer) => (out += d.toString()));
    const timer = setTimeout(
      () => (child.kill(), reject(new Error(`${command} took too long`))),
      2000,
    );
    child.once("error", (e) => (clearTimeout(timer), reject(e)));
    child.once("close", (code) => {
      clearTimeout(timer);
      if (code === 0 && out.trim() !== "") resolve(out.trim().toLowerCase());
      else reject(new Error(`${command} exited ${code}`));
    });
  });

// The kinds the Flatpak may open, by extension.  There `xdg-open` hands the
// file to the desktop's portal, which types it on the host with GLib
// (xdg-desktop-portal, open-uri.c), whatever the desktop, and the sandbox
// can't ask the host.  GLib goes by the name alone where exactly one type
// claims it (gcontenttype-fdo.c, `g_content_type_guess_impl`), and else by
// the contents, which a site wrote.  So these are the names one type alone
// claims, one that is only shown, in shared-mime-info 1.9 (2017), 1.15, 2.1,
// 2.2, 2.4 and 2.5.1: a host as old as any that runs a Flatpak knows them.
// Left out for being newer or in none: `avif heic heif jxl azw3 lrc`, `mks
// weba caf ttml sbv`; and `ts` and `ass`, which other types claim too and
// whose contents have no sure start.
const portalNames = new Set(
  [
    "mp4 m4v mkv webm mov avi flv wmv mpg mpeg m2ts 3gp ogv",
    "mp3 m4a m4b aac flac wav aif aiff wma mka ape wv",
    "jpg jpeg gif webp bmp tif tiff",
    "pdf epub mobi cbz cbr cb7 txt",
    "srt vtt ssa",
  ]
    .join(" ")
    .split(" "),
);
// And those several types claim, each with what a real one starts with, so
// that whichever GLib settles on, it isn't one of a page or a QML file.
const portalStarts: { readonly [ext: string]: string } = {
  ogg: "OggS",
  oga: "OggS",
  opus: "OggS",
  djvu: "AT&TFORM",
  png: "\x89PNG\r\n\x1a\n",
};
// Names the type databases claim whatever the extension, so that a second type claims the file.
const anyExtension = /^(?:readme|makefile\.|sconscript\.|dockerfile\.)|\.so\.[0-9]/i;
const startsWith = async (file: string, start: string): Promise<boolean> => {
  const f = await fs.promises.open(file);
  try {
    const { buffer, bytesRead } = await f.read(Buffer.alloc(start.length), 0, start.length, 0);
    return buffer.toString("latin1", 0, bytesRead) === start;
  } finally {
    await f.close();
  }
};
// The type the portal will act on: what GLib says in the sandbox, whose
// runtime carries its `gio` and a type database of its own, for a file the
// host's types alike.
const portalType = async (target: string): Promise<string> => {
  const ext = path.extname(target).slice(1).toLowerCase();
  const start = portalStarts[ext];
  if (
    anyExtension.test(path.basename(target)) ||
    !(start === undefined ? portalNames.has(ext) : await startsWith(target, start))
  )
    throw new Error("the desktop may type this file by its contents");
  const said = await typeSaid("gio", ["info", "-a", "standard::content-type", target]);
  const type = /^\s*standard::content-type:\s*(\S+)$/m.exec(said)?.[1];
  if (type === undefined) throw new Error("gio named no type");
  return type;
};

/**
 * The type `xdg-open` will act on for `target`: in the Flatpak the desktop
 * portal's (`portalType`); elsewhere `xdg-mime query filetype`'s, the typing
 * `xdg-open` itself asks in its generic mode and its own libraries on the
 * desktops `xdgTypesAsOpener` names.  Rejects where neither can say it, on
 * any other desktop and for a kind the portal may type by its contents.
 */
export const xdgType = async (
  target: string,
  exists: (file: string) => boolean = fs.existsSync,
): Promise<string> => {
  if (xdgDesktop(process.env, exists) === "flatpak") return portalType(target);
  if (!xdgTypesAsOpener(process.env, exists))
    throw new Error("this desktop's xdg-open types files its own way");
  return typeSaid("xdg-mime", ["query", "filetype", target]);
};

/**
 * The computer's own opener.  Success is the launcher's own exit: a file no
 * app takes makes `start` reject where the `open` package would resolve once
 * the launcher started.
 */
export const systemOpener: Opener = {
  start: (target) => runLaunch(launchFor(process.platform, "start", target, process.env)),
  reveal: (target) => runLaunch(launchFor(process.platform, "reveal", target, process.env)),
  ...(process.platform === "linux" ? { typeOf: (target) => xdgType(target) } : {}),
};

/** An opener that starts nothing and takes everything: a dry run's. */
export const inertOpener: Opener = {
  start: () => Promise.resolve(),
  reveal: () => Promise.resolve(),
};

/**
 * What `openFile` did: `opened` in its app; `shown` revealed in its folder
 * instead, because the file is not a kind that only an app shows or plays;
 * `no_app` revealed instead, because no app took it; `missing` nothing is
 * there; `refused` a path this computer may not look up; `no_display` there
 * is no display to open or show it on, as on a Linux server; `failed`
 * neither the opener nor the file manager could be started.
 */
export type Opened =
  | "opened"
  | "shown"
  | "no_app"
  | "missing"
  | "refused"
  | "no_display"
  | "failed";

// The path a client gave, as one this computer looks up: absolute, with a
// leading `~` at this user's home (the core's user).  Never a network path,
// whose look-up alone would sign in to its host.
const localPath = (given: unknown): string | undefined => {
  if (typeof given !== "string") return undefined;
  const file = /^~(?=$|[\\/])/.test(given) ? path.join(os.homedir(), given.slice(1)) : given;
  return path.isAbsolute(file) && !/^[\\/]{2}/.test(file) ? file : undefined;
};

// Kinds Arroxy downloads whose own app only shows or plays them, by
// extension: an allow list, since what a name runs differs by OS and
// grows.  Not `nfo` (Windows' System Information reads it as XML), nor
// `csv`, `xml`, `json` or `md`, which open in apps that run what they hold,
// such as Excel's formulas.
const viewOnly = new Set(
  [
    "mp4 m4v mkv mks webm mov avi flv wmv mpg mpeg ts m2ts 3gp ogv",
    "mp3 m4a m4b aac opus ogg oga weba flac wav aif aiff caf wma mka ape wv",
    "jpg jpeg png gif webp avif heic heif bmp tif tiff jxl",
    "pdf epub mobi azw3 djvu cbz cbr cb7 txt",
    "srt vtt ass ssa lrc ttml sbv",
  ]
    .join(" ")
    .split(" "),
);

// The types a file may have where the opener types by content
// (`Opener.typeOf`), and its app is picked by that type: video and sound, but
// not a playlist, whose links a player follows; a picture's, a document's own;
// plain text and subtitles.  Never XML, which a browser renders as a page.
// Pictures are named one by one, by every name the type databases give them,
// since many a drawing's type is a picture's by its name (`image/…`) while its
// app runs what it holds: SVG, PostScript, and formats few have heard of.
const notShown = new Set([
  "audio/x-mpegurl",
  "audio/mpegurl",
  "application/x-mpegurl",
  "application/vnd.apple.mpegurl",
  "audio/x-scpls",
  "video/vnd.mpegurl",
  "video/x-ms-asx",
  "audio/x-ms-asx",
]);
const shown = new Set([
  "image/jpeg",
  "image/pjpeg",
  "image/png",
  "image/apng",
  "image/vnd.mozilla.apng",
  "image/gif",
  "image/webp",
  "image/avif",
  "image/avif-sequence",
  "image/heif",
  "image/heif-sequence",
  "image/heic",
  "image/heic-sequence",
  "image/bmp",
  "image/x-bmp",
  "image/x-ms-bmp",
  "image/tiff",
  "image/jxl",
  "image/vnd.djvu",
  "image/vnd.djvu+multipage",
  "image/x-djvu",
  "image/x.djvu",
  "application/pdf",
  "application/x-pdf",
  "application/epub+zip",
  "application/x-mobipocket-ebook",
  "application/vnd.amazon.ebook",
  "application/vnd.amazon.mobi8-ebook",
  "application/vnd.comicbook+zip",
  "application/x-cbz",
  "application/zip",
  "application/vnd.comicbook-rar",
  "application/x-cbr",
  "application/vnd.rar",
  "application/x-rar",
  "application/x-cb7",
  "application/x-7z-compressed",
  "text/plain",
  "text/vtt",
  "application/x-subrip",
  "text/x-ssa",
  "text/x-lrc",
  "application/ttml+xml",
]);
const isShown = (type: string) =>
  shown.has(type) || (/^(video|audio)\//.test(type) && !notShown.has(type));

/**
 * Opens `given` in its app.  The link's target decides, since that is what
 * the OS opens, and it must be a file of a kind that only shows or plays:
 * anything else, a folder or a package kind included, is revealed in the
 * file manager; so is a file the opener types, by its content, as something
 * that isn't only shown, which selects it and never runs it.  A network path is
 * refused, neither opened nor shown; a host that doesn't answer makes it
 * `missing`.  A link swapped in between the check and the open is not
 * caught: that needs write access to the folder within milliseconds, and on
 * Windows the name given still picks the app.
 */
export const openFile = async (given: unknown, to: Opener): Promise<Opened> => {
  const file = localPath(given);
  if (file === undefined) return "refused";
  let real: string;
  let isFile: boolean;
  try {
    real = await fs.promises.realpath(file);
    isFile = (await fs.promises.stat(real)).isFile();
  } catch {
    return "missing";
  }
  if (localPath(real) === undefined) return "refused";
  let notTaken = false;
  if (isFile && viewOnly.has(path.extname(real).slice(1).toLowerCase())) {
    try {
      // A type that isn't only shown, or none, reveals the file below.
      if (to.typeOf !== undefined && !isShown(await to.typeOf(real))) throw new Error("type");
      await to.start(real);
      return "opened";
    } catch (e) {
      if (e instanceof NoDisplay) return "no_display";
      notTaken = e instanceof NotTaken;
      // Revealed below.
    }
  }
  try {
    await to.reveal(file);
    return notTaken ? "no_app" : "shown";
  } catch (e) {
    return e instanceof NoDisplay ? "no_display" : "failed";
  }
};
