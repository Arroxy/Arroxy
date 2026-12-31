// The environment a daemon starts with: fixed, never its caller's
// (ARCHITECTURE.md, Daemon, "In the app, the daemon runs on Electron's own
// binary as Node").

import * as os from "node:os";
import * as path from "node:path";
import { INSTALL_VARIABLES } from "./installKind.ts";
import { proxyVariables } from "./systemProxy.ts";

/**
 * How many file calls a daemon has under way at once: each holds a thread
 * until its drive answers, and with all of them held no file call goes on,
 * whatever drive it is on.  Node's own 4 were too few: one silent drive took
 * them all, and the daemon answered nobody.  Room, not a guarantee, as many
 * downloads to silent drives can still take 16; reads of a hard disk gain
 * nothing from more.  Set before the daemon starts, since Node reads it once.
 */
export const FILE_THREADS = 16;

/**
 * A daemon's environment with `home` as its home folder: the folder every
 * choice left Automatic, such as the download folder, falls under.  It
 * keeps from this process only what finds programs and the OS's own
 * folders: PATH, Windows' SystemRoot and ProgramFiles, and Linux's
 * per-user runtime folder, where its socket goes.  Windows reads a home
 * from USERPROFILE, not HOME, so both are set.
 *
 * The user's own folders follow `home`.  Under the account's own home
 * (compared as Windows does, whatever the case), they are this
 * process's, wherever the user or Windows moved them: Linux's
 * XDG_CONFIG_HOME and XDG_DATA_HOME, under which the core reads the user's
 * own settings, such as the folders `user-dirs.dirs` names, and finds the
 * user's trash, and, in the Flatpak, HOST_XDG_CONFIG_HOME, the host's
 * config folder where the host set one (flatpak.ts), and the desktop
 * session's variables (`desktopSession`), its display
 * (`displayVariables`), its language (`languageVariables`) and its proxy
 * (`proxyVariables`), which the `system` route follows on Linux and the
 * tools never get,
 * and Windows' APPDATA, where Firefox keeps its profiles,
 * and LOCALAPPDATA, where Chrome keeps its and WinGet links the tools it
 * installs.  Under any other home, a dev or test daemon's, Linux's are
 * left out, so they fall under that home, and Windows' are that home's
 * `AppData` folders, so such a daemon never reads the person's settings
 * or profiles, nor finds the tools WinGet linked for the person (a dev
 * core takes its tools from the dev tools list), nor, on Linux, opens
 * anything on the person's screen.
 * It also keeps the variables a package's runtime sets that say which
 * package the app is (installKind.ts), so the daemon decides how its
 * install updates from its own facts, and, whatever the home, what a
 * start of the app's own binary needs (`ownBinaryEnvironment`), since the
 * daemon is that binary.  It keeps none of the variables that say a
 * process runs in a Flatpak or a Snap, which the core knows by their files
 * and paths instead, so a dev daemon started from a sandboxed terminal
 * never takes itself for sandboxed; zypak's, which it may inherit, only
 * put zypak's folder first on its PATH.  `FILE_THREADS` it adds itself, and
 * `ARROXY_TERMS` it hands on, with which whoever runs a server says they have
 * read what Arroxy is for (the core's terms.ts).
 * `platform` is this process's but in a test.
 */
export const daemonEnvironment = (
  home: string,
  platform: NodeJS.Platform = process.platform,
): NodeJS.ProcessEnv => {
  const own = accountHome(home, platform);
  const env: NodeJS.ProcessEnv = {
    PATH: process.env["PATH"],
    UV_THREADPOOL_SIZE: String(FILE_THREADS),
    HOME: home,
    USERPROFILE: home,
    TMPDIR: os.tmpdir(),
    TEMP: os.tmpdir(),
    TMP: os.tmpdir(),
    SystemRoot: process.env["SystemRoot"],
    ProgramFiles: process.env["ProgramFiles"],
    XDG_RUNTIME_DIR: process.env["XDG_RUNTIME_DIR"],
    ...Object.fromEntries(INSTALL_VARIABLES.map((v) => [v, process.env[v]])),
    ARROXY_TERMS: process.env["ARROXY_TERMS"],
    ...ownBinaryEnvironment(process.env["PATH"]),
    ...(own
      ? {
          XDG_CONFIG_HOME: process.env["XDG_CONFIG_HOME"],
          XDG_DATA_HOME: process.env["XDG_DATA_HOME"],
          HOST_XDG_CONFIG_HOME: process.env["HOST_XDG_CONFIG_HOME"],
          ...Object.fromEntries(languageVariables.map((k) => [k, process.env[k]])),
          ...Object.fromEntries(desktopSession.map((k) => [k, process.env[k]])),
          ...Object.fromEntries(displayVariables.map((k) => [k, process.env[k]])),
          ...Object.fromEntries(proxyVariables.map((k) => [k, process.env[k]])),
        }
      : {}),
    ...(platform === "win32" ? windowsFolders(home, own) : {}),
  };
  return Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined));
};

/**
 * What a start of the app's own binary needs, over an environment whose
 * PATH is `path`, from the runtime the app runs under.  Inside the
 * Flatpak the app runs under zypak, whose preload sends every start of
 * the binary without a `--type`, the daemon's and the core's own JS
 * runtime's included, through `zypak-helper`, run by name from PATH,
 * which aborts without ZYPAK_BIN and ZYPAK_LIB (zypak's
 * src/preload/host/exec_zypak_sandbox.cc, src/helper/main.cc) and needs
 * the session bus, which the daemon keeps on the user's own home
 * (`desktopSession`), as it always runs in the Flatpak, and passes to its
 * tools.  So it gives those two and PATH with the helper's folder first.
 * Nothing outside zypak.
 */
export const ownBinaryEnvironment = (path: string | undefined): NodeJS.ProcessEnv => {
  const bin = process.env["ZYPAK_BIN"];
  const lib = process.env["ZYPAK_LIB"];
  if (bin === undefined || lib === undefined) return {};
  const rest = (path ?? "").split(":").filter((f) => f !== "" && f !== bin);
  return { ZYPAK_BIN: bin, ZYPAK_LIB: lib, PATH: [bin, ...rest].join(":") };
};

/**
 * The variables that say the user's language and region on Linux.  Node
 * reads its `Intl` locale from them alone, so a daemon without them says
 * en-US for every user (`readOsRegion` asks macOS and Windows themselves).
 * The daemon's own code reads them; its tools never get them (`fixedEnv`).
 */
export const languageVariables = ["LANG", "LC_ALL", "LC_MESSAGES"] as const;

/**
 * The variables by which a program finds the user's desktop session on
 * Linux: which desktop it is, and its session bus.  yt-dlp picks the
 * keyring that holds a Chrome-family browser's key by the desktop
 * (cookies.py, `_get_linux_desktop_environment`) and reaches it over the
 * bus; without them it reads the plain-text key, and every sign-in the
 * browser encrypted with the keyring's is dropped without an error.
 */
export const desktopSession = [
  "DBUS_SESSION_BUS_ADDRESS",
  "XDG_CURRENT_DESKTOP",
  "DESKTOP_SESSION",
  "GNOME_DESKTOP_SESSION_ID",
  "KDE_FULL_SESSION",
  "KDE_SESSION_VERSION",
] as const;

/**
 * The variables that place a program on the user's Linux display: X11's or
 * Wayland's, X11's cookie file, and which of the two the session is, by
 * which a toolkit picks its backend.  The daemon opens a download in its app
 * through `xdg-open`, which, and whose app, needs them (`launchFor`); its
 * tools never get them (`fixedEnv`).  The client's `launchEnvironment`
 * places the app on the display by the same list.
 */
export const displayVariables = [
  "DISPLAY",
  "WAYLAND_DISPLAY",
  "XAUTHORITY",
  "XDG_SESSION_TYPE",
] as const;

// The account's home is the one this process's OS calls its home, which a
// packaged app started as the user, or a test playing one, names by HOME
// or USERPROFILE; Windows compares paths whatever their case.
const accountHome = (home: string, platform: NodeJS.Platform) =>
  platform === "win32"
    ? path.win32.resolve(home).toLowerCase() === path.win32.resolve(os.homedir()).toLowerCase()
    : path.posix.resolve(home) === path.posix.resolve(os.homedir());
const windowsFolders = (home: string, own: boolean) => {
  const folder = (name: string, under: string) =>
    (own ? process.env[name] : undefined) ?? path.win32.join(home, "AppData", under);
  return { APPDATA: folder("APPDATA", "Roaming"), LOCALAPPDATA: folder("LOCALAPPDATA", "Local") };
};
