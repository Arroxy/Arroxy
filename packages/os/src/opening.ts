// Opening a file in the app the computer picks for it, for the daemon,
// which does it for every client on the core's own computer.  Whatever a
// client asks, nothing started runs a program: only kinds an app shows or
// plays, found by the real path, and never a network path.

import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { pathToFileURL } from "node:url";

/**
 * What starting the system's opener needs: `start` hands `target`, a file,
 * to the computer's own opener (`open`, `xdg-open`, Windows' shell) and
 * rejects when no app takes it (`NotTaken`), when the computer has no display
 * to open it on (`NoDisplay`), or when none could be started; `reveal` shows
 * `target`, a file or a folder, in the computer's file manager, selecting it
 * where the manager can, and never runs it, whatever its kind; `ask` has the
 * computer ask the person at its screen, in a window of its own, which app
 * opens `target`, and resolves once that window is on its way: what they pick
 * is never told.  It rejects when no app opens the file (`NotTaken`), when
 * there is no display (`NoDisplay`), and for any other reason where nothing on
 * this computer asks.
 * On Windows what `start` and `reveal` open comes up behind the program the
 * person is in, unless that is Arroxy's own window: only the program in front
 * may put another there, so a press in a browser leaves its file behind it.
 * `systemOpener` is the real one, a test's is a stand-in.
 */
export interface Opener {
  readonly start: (target: string) => Promise<void>;
  readonly reveal: (target: string) => Promise<void>;
  readonly ask: (target: string, words: AskWords) => Promise<void>;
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

/** The opener ran and said no app took the file, by its exit `code`. */
export class NotTaken extends Error {
  readonly code: number | null;
  constructor(command: string, code: number | null) {
    super(`${command} exited ${code}`);
    this.code = code;
  }
}

/** A command line for the computer's opener. */
export interface Launch {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  /** Whether the launcher's exit code says the file was taken. */
  readonly reads: boolean;
  /** The arguments are one command line to pass as written (Windows). */
  readonly verbatim?: true;
  /**
   * It has the computer ask which app and lives as long as that window, which is
   * up once it `starts`, or once it `says` a line.
   */
  readonly asks?: "starts" | "says";
}

const hasDisplay = (env: NodeJS.ProcessEnv) =>
  (env["DISPLAY"] ?? "") !== "" || (env["WAYLAND_DISPLAY"] ?? "") !== "";

/**
 * The command that starts `target` (`start`) or reveals it (`reveal`) on
 * `platform`, or why there is none.  The path is always handed as one
 * argument the launcher takes literally: macOS `open` and `xdg-open` read
 * no wildcards, and on Windows `rundll32`'s ShellExec_RunDLL takes the path
 * as it is, in any script.  Ruled out there: PowerShell's Start-Process,
 * which reads `[` and `]` in a name such as `Title [id].mp4` as a character
 * class, and url.dll's FileProtocolHandler, which takes only letters of the
 * computer's own code page, so a Japanese or Cyrillic name on an English
 * Windows opened nothing.  An address of an app's own (`obsidian://…`, percent-encoded,
 * so in plain letters) goes the other way round: FileProtocolHandler opens
 * it, and ShellExec_RunDLL does nothing and says nothing.  On a Linux computer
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
          args: [
            /^[a-z][a-z\d+.-]+:\/\//i.test(target)
              ? "url.dll,FileProtocolHandler"
              : "shell32.dll,ShellExec_RunDLL",
            target,
          ],
          reads: false,
        };
  }
  if (!hasDisplay(env)) return new NoDisplay();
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

// How long what asks which app may take to show its window: past it nothing
// says the window came, so it is ended and nobody is told to look for one.
const ASK_MS = 10_000;

/** What a window of Arroxy's own says as it asks which app opens a file: only a Mac's, whose system has none. */
export interface AskWords {
  /** Its title, for the file's name; the menu of apps follows it. */
  readonly title: (name: string) => string;
  readonly open: string;
  readonly cancel: string;
}

// macOS has no window of its own that asks: Finder's Open With is a menu.  So
// this one lists the apps macOS registers for the file, the usual one first,
// each by its icon, and opens the file in the one picked by that app's own
// path, so two of one name stay apart.  It leaves with `NO_APP` before it shows
// anything where no app is registered, and prints a line once it is up.  A
// background process gets the keyboard only as an app, one without a Dock icon
// (activation policy 1).
const NO_APP = 93;
const macChooser = `ObjC.import("AppKit");
ObjC.import("stdlib");
function run([file, title, open, cancel]) {
  const ws = $.NSWorkspace.sharedWorkspace, url = $.NSURL.fileURLWithPath(file);
  const usual = ws.URLForApplicationToOpenURL(url), all = ws.URLsForApplicationsToOpenURL(url);
  const apps = usual.isNil() ? [] : [usual.path.js];
  for (let i = 0; i < all.count; i++) {
    const at = all.objectAtIndex(i).path.js;
    if (!apps.includes(at)) apps.push(at);
  }
  if (apps.length === 0) $.exit(${NO_APP});
  const ns = $.NSApplication.sharedApplication;
  ns.setActivationPolicy(1);
  const list = $.NSPopUpButton.alloc.initWithFramePullsDown($.NSMakeRect(0, 0, 230, 26), false);
  for (const at of apps) {
    const item = $.NSMenuItem.alloc.init, icon = ws.iconForFile(at);
    icon.size = $.NSMakeSize(16, 16);
    item.title = $($.NSFileManager.defaultManager.displayNameAtPath(at).js.replace(/\\.app$/, ""));
    item.image = icon;
    item.representedObject = $(at);
    list.menu.addItem(item);
    if (!usual.isNil() && at === apps[0] && apps.length > 1)
      list.menu.addItem($.NSMenuItem.separatorItem);
  }
  const alert = $.NSAlert.alloc.init;
  alert.messageText = $(title);
  alert.icon = ws.iconForFile(file);
  alert.addButtonWithTitle($(open));
  alert.addButtonWithTitle($(cancel)).keyEquivalent = $("\\u001b");
  alert.accessoryView = list;
  alert.layout;
  alert.window.initialFirstResponder = list;
  ns.activateIgnoringOtherApps(true);
  $.NSFileHandle.fileHandleWithStandardOutput.writeData($("up\\n").dataUsingEncoding(4));
  if (alert.runModal != 1000) return;
  const app = list.selectedItem.representedObject.js;
  $.NSTask.launchedTaskWithLaunchPathArguments("/usr/bin/open", ["-a", app, file]).waitUntilExit;
}`;

// Asks the desktop's portal (`OpenURI.OpenFile` with `ask`), which takes the
// file only as an open one: Node can't hand one over, so this speaks D-Bus
// itself in Python's standard library, all that the Flatpak's runtime and every
// desktop have in common.  The portal takes the call before it has a window, and
// answers 2 at once where the desktop then shows none, so a line says the window
// is up only half a second later.  It stays on the bus until the person has
// answered, since a portal may take back what a caller that left had asked.  The
// Flatpak's proxy drops a caller that sends a file before its greeting is
// answered.
// A file in a folder picked in the Flatpak is opened only as it is sent, and
// sent again where the answer is 2: the document portal has the system drop a
// file's name 10 ms after it was looked up, or sooner, and the desktop's takes
// an open file without its name for a deleted one (xdg-desktop-portal 1.21.1,
// `verify_proc_self_fd`).
// Ruled out: `busctl`, which hands over files only from systemd 257 on (Ubuntu
// 24.04 has 255), and `xdg-open --ask`, which the Flatpak's runtime 25.08 lacks.
const portalChooser = `import os, socket, struct, sys, threading, urllib.parse

def pad(b):
    return b + bytes(-len(b) % 8)

def call(serial, to, path, interface, member, body=b"", signature="", files=0):
    fields = b""
    for code, kind, value in (1, "o", path), (2, "s", interface), (3, "s", member), (6, "s", to), (8, "g", signature), (9, "u", files):
        if value:
            text = str(value).encode() + b"\\0"
            size = struct.pack("B" if kind == "g" else "<I", len(text) - 1)
            fields = pad(fields) + bytes([code, 1]) + kind.encode() + b"\\0" + (struct.pack("<I", value) if kind == "u" else size + text)
    return pad(b"l\\1\\0\\1" + struct.pack("<III", len(body), serial, len(fields)) + fields) + body

where = os.environ.get("DBUS_SESSION_BUS_ADDRESS") or "unix:path=" + os.environ["XDG_RUNTIME_DIR"] + "/bus"
at = dict(p.split("=", 1) for p in where.split(";")[0].split(":", 1)[1].split(","))
bus = socket.socket(socket.AF_UNIX)
bus.connect(urllib.parse.unquote(at["path"]) if "path" in at else "\\0" + urllib.parse.unquote(at["abstract"]))
said = bus.makefile("rb")
bus.sendall(b"\\0AUTH EXTERNAL " + str(os.getuid()).encode().hex().encode() + b"\\r\\nNEGOTIATE_UNIX_FD\\r\\n")
if not said.readline().startswith(b"OK") or not said.readline().startswith(b"AGREE"):
    sys.exit(1)

def heard():
    head = said.read(16)
    if not head or head[1] == 3:
        sys.exit(1)
    order = "<" if head[:1] == b"l" else ">"
    size, _, fields = struct.unpack(order + "III", head[4:])
    rest = said.read(fields + -fields % 8 + size)
    return head[1], rest[:fields], rest[-size:], order

def answered():
    while heard()[0] != 2:
        pass

name = "org.freedesktop.DBus"
bus.sendall(b"BEGIN\\r\\n" + call(1, name, "/org/freedesktop/DBus", name, "Hello"))
answered()
# No window of ours, the first file sent, and one option: ask.
body = bytes(12) + struct.pack("<II", 16, 3) + b"ask\\0\\1b\\0\\0" + struct.pack("<I", 1)
to = "org.freedesktop.portal."
for serial in range(2, 12):
    asks = call(serial, to + "Desktop", "/org/freedesktop/portal/desktop", to + "OpenURI", "OpenFile", body, "sha{sv}", 1)
    file = os.open(sys.argv[1], os.O_RDONLY)
    bus.sendmsg([asks], [(socket.SOL_SOCKET, socket.SCM_RIGHTS, struct.pack("i", file))])
    os.close(file)
    answered()
    up = threading.Timer(0.5, print, ["up"], {"flush": True})
    up.daemon = True
    up.start()
    fields = b""
    while b"Response\\0" not in fields:
        _, fields, said_so, order = heard()
    if up.finished.is_set() or struct.unpack(order + "I", said_so[:4])[0] != 2:
        sys.exit(0)
    up.cancel()
sys.exit(1)`;

/**
 * The command that has `platform` ask the person which app opens `target`,
 * or why there is none.  Windows' own window takes the path as written, to the
 * end of the line and without quotes: a quoted one opens nothing.
 */
export const chooserFor = (
  platform: NodeJS.Platform,
  target: string,
  words: AskWords,
  env: NodeJS.ProcessEnv,
): Launch | Error => {
  if (platform === "darwin")
    return {
      command: "/usr/bin/osascript",
      args: [
        "-l",
        "JavaScript",
        "-e",
        macChooser,
        target,
        words.title(path.basename(target)),
        words.open,
        words.cancel,
      ],
      reads: true,
      asks: "says",
    };
  if (platform === "win32")
    return {
      command: `${env["SystemRoot"] ?? "C:\\Windows"}\\System32\\rundll32.exe`,
      args: [`shell32.dll,OpenAs_RunDLL ${target}`],
      reads: false,
      verbatim: true,
      asks: "starts",
    };
  return hasDisplay(env)
    ? {
        command: "python3",
        args: ["-I", "-c", portalChooser, target],
        reads: true,
        asks: "says",
      }
    : new NoDisplay();
};

/** Runs `launch`, resolving when the launcher says the file was taken. */
export const runLaunch = async (launch: Launch | Error): Promise<void> => {
  if (launch instanceof Error) throw launch;
  const { BROWSER: _ignored, ...env } = process.env;
  await new Promise<void>((resolve, reject) => {
    const child = spawn(launch.command, launch.args, {
      stdio: ["ignore", launch.asks === "says" ? "pipe" : "ignore", "ignore"],
      windowsVerbatimArguments: launch.verbatim === true,
      env,
    });
    const up = () => {
      clearTimeout(timer);
      child.unref();
      resolve();
    };
    const late = () => {
      child.kill();
      reject(new Error(`${launch.command} showed nothing in time`));
    };
    const timer = launch.asks ? setTimeout(late, ASK_MS) : setTimeout(up, LAUNCH_MS);
    if (launch.asks === "starts") child.once("spawn", up);
    child.stdout?.once("data", () => (child.stdout?.destroy(), up()));
    child.once("error", (e) => (clearTimeout(timer), reject(e)));
    child.once("close", (code) => {
      clearTimeout(timer);
      if (code === 0 || !launch.reads) resolve();
      else reject(new NotTaken(launch.command, code));
    });
  });
};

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
 * The command that has a Linux desktop's file manager show `target`'s folder
 * with the file itself marked, by the one call the file managers share; none
 * with no display.  The address holds no quote, which would end the call's
 * text.  Where no file manager takes the call, or `gdbus` isn't there, it
 * fails, and the folder alone is opened (`launchFor`).
 */
const markerFor = (target: string, env: NodeJS.ProcessEnv): Launch | undefined => {
  if (!hasDisplay(env)) return undefined;
  const uri = pathToFileURL(target).href.replaceAll("'", "%27");
  const to = "org.freedesktop.FileManager1";
  return {
    command: "/usr/bin/gdbus",
    args: [
      "call",
      "--session",
      "--timeout=5",
      `--dest=${to}`,
      "--object-path=/org/freedesktop/FileManager1",
      `--method=${to}.ShowItems`,
      `['${uri}']`,
      "",
    ],
    reads: true,
  };
};
const reveal = async (target: string): Promise<void> => {
  const marker = process.platform === "linux" ? markerFor(target, process.env) : undefined;
  if (marker !== undefined)
    try {
      return await runLaunch(marker);
    } catch {
      // No file manager marks it: its folder is opened below.
    }
  await runLaunch(launchFor(process.platform, "reveal", target, process.env));
};

/**
 * The computer's own opener.  Success is the launcher's own exit: a file no
 * app takes makes `start` reject where the `open` package would resolve once
 * the launcher started.
 */
export const systemOpener: Opener = {
  start: (target) => runLaunch(launchFor(process.platform, "start", target, process.env)),
  reveal,
  ask: (target, words) =>
    runLaunch(chooserFor(process.platform, target, words, process.env)).catch((e: unknown) => {
      // Any other exit says that nothing asks, not that no app opens the file.
      throw e instanceof NotTaken && e.code !== NO_APP ? new Error(e.message) : e;
    }),
  ...(process.platform === "linux" ? { typeOf: (target) => xdgType(target) } : {}),
};

/** An opener that starts nothing and takes everything: a dry run's. */
export const inertOpener: Opener = {
  start: () => Promise.resolve(),
  reveal: () => Promise.resolve(),
  ask: () => Promise.resolve(),
};

/**
 * What `openFile` did: `opened` in its app; `asked` the computer asks the
 * person which app; `shown` revealed in its folder
 * instead, because the file is not a kind that only an app shows or plays;
 * `no_app` revealed instead, because no app took it; `missing` nothing is
 * there; `refused` a path this computer may not look up; `no_display` there
 * is no display to open or show it on, as on a Linux server; `no_chooser`
 * no window that asks which app came; `failed`
 * neither the opener nor the file manager could be started.
 */
export type Opened =
  | "opened"
  | "asked"
  | "shown"
  | "no_app"
  | "missing"
  | "refused"
  | "no_display"
  | "no_chooser"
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

/** Whether `openFile` opens a file of this name's kind; any other it only shows in its folder. */
export const opensInApp = (file: string) => viewOnly.has(path.extname(file).slice(1).toLowerCase());

/** How many folders above a note are looked through for its vault. */
const VAULT_UP = 12;
/**
 * Opens a note Arroxy keeps, a Markdown file, in Obsidian where it lies in a vault
 * of its, and else shows it in its folder: the kind is none `openFile` opens, since
 * any app may have it.  The link names the file alone, so nothing in it acts.
 */
export const openNote = async (file: string, to: Opener): Promise<Opened> => {
  const real = localPath(file);
  if (real === undefined) return "refused";
  const isThere = (p: string, dir: boolean) =>
    fs.promises.stat(p).then(
      (s) => s.isDirectory() === dir,
      () => false,
    );
  if (!(await isThere(real, false))) return "missing";
  let taken = true;
  for (let at = path.dirname(real), n = 0; n < VAULT_UP; at = path.dirname(at), n++) {
    if (await isThere(path.join(at, ".obsidian"), true)) {
      try {
        await to.start(`obsidian://open?path=${encodeURIComponent(real)}`);
        return "opened";
      } catch (e) {
        if (e instanceof NoDisplay) return "no_display";
        taken = false;
      }
      break;
    }
    if (path.dirname(at) === at) break;
  }
  try {
    await to.reveal(real);
    return taken ? "shown" : "no_app";
  } catch (e) {
    return e instanceof NoDisplay ? "no_display" : "failed";
  }
};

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
 *
 * With `ask`, the person at the computer picks the app instead, for the same
 * kinds alone.  The type the opener would give it isn't asked then,
 * since nothing starts by it.
 */
export const openFile = async (
  given: unknown,
  to: Opener,
  how?: AskWords | "folder",
): Promise<Opened> => {
  const ask = how === "folder" ? undefined : how;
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
  if (how !== "folder" && isFile && opensInApp(real)) {
    try {
      if (ask !== undefined) {
        await to.ask(real, ask);
        return "asked";
      }
      // A type that isn't only shown, or none, reveals the file below.
      if (to.typeOf !== undefined && !isShown(await to.typeOf(real))) throw new Error("type");
      await to.start(real);
      return "opened";
    } catch (e) {
      if (e instanceof NoDisplay) return "no_display";
      notTaken = e instanceof NotTaken;
      if (ask !== undefined && !notTaken) return "no_chooser";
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
