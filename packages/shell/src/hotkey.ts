// The device's global shortcut, Download the copied link, as the shell
// holds it with the OS: which one the device's preferences ask for, and
// whether the OS gave it to Arroxy.  `tray.ts` applies the preferences
// through it and the window reads how it stands (`ShellBridge`'s `hotkey`).

import * as fs from "node:fs";
import type { HotkeyState } from "@arroxy/client/bridge";
import { accelerator, type Hotkey } from "./status.ts";

/** What the shortcut needs of the OS: Electron's `globalShortcut`, in tests a stand-in. */
export interface Shortcuts {
  /** Whether the OS gave `accelerator` to the app, calling `fire` on each press. */
  readonly register: (accelerator: string, fire: () => void) => boolean;
  readonly unregister: (accelerator: string) => void;
}

/**
 * How the session lets an app have a global shortcut.  `open`: asking the OS
 * is all it takes, as on macOS, Windows and X11, where nothing prompts.
 * `portal`: a Wayland session with the GlobalShortcuts portal, which may
 * show a consent dialog the first time the app binds, so the app binds only
 * after the user's act.  `absent`: a Wayland session with no portal, where
 * no app can have one.  `xwayland`: a Wayland session where Electron runs as
 * an X11 app, whose key grabs fire only while an X11 window has focus, so
 * the shortcut can't work from every app, unless the compositor shows
 * XWayland apps the keys (`kwinKeys`), when it is `open`.  `xwayland_kde`:
 * the same on Plasma 6 where its setting, Legacy X11 App Support, hides the
 * keys from X11 apps, so the user can change it; `xwayland_kde5`, on Plasma
 * 5.27, where that page has other labels.  `xwayland_kde5_combinations`: 5.27
 * where it shows X11 apps a key only with a modifier held, so a function key
 * alone can't work from every app and any other shortcut can.
 */
export type Gate =
  | "open"
  | "portal"
  | "absent"
  | "xwayland"
  | "xwayland_kde"
  | "xwayland_kde5"
  | "xwayland_kde5_combinations";

/** What the portal check reads of the computer: a file's presence, a folder's entries, a file's text. */
export interface PortalFiles {
  readonly exists: (file: string) => boolean;
  readonly list: (dir: string) => ReadonlyArray<string> | undefined;
  readonly read: (file: string) => string | undefined;
}

/**
 * The folders services install under: `XDG_DATA_DIRS`, else the spec's
 * defaults, and always the two usual places, since a launcher may set the
 * variable without them.
 */
const dataDirs = (env: Readonly<Record<string, string | undefined>>) => [
  ...new Set([
    ...(env["XDG_DATA_DIRS"] ?? "").split(":").filter((d) => d !== ""),
    "/usr/local/share",
    "/usr/share",
  ]),
];

const GLOBAL_SHORTCUTS = "org.freedesktop.impl.portal.GlobalShortcuts";

/**
 * Whether the session has a portal with a backend that binds a Wayland app's
 * global shortcuts.  A Flatpak and a Snap reach the host's, whatever the
 * sandbox shows.  Elsewhere the portal's service must be installed, where
 * NixOS and the usual places keep it; and where the backends' `.portal` files
 * are readable, one must list GlobalShortcuts, which Sway's and GNOME's
 * before 48 don't.  Which backend serves which desktop is the portal's to
 * decide, so any one counts.  Backends it can't read leave the portal
 * assumed, since a wrong "none" is for good.
 */
export const portalPresent = (
  files: PortalFiles,
  env: Readonly<Record<string, string | undefined>>,
): boolean => {
  if (files.exists("/.flatpak-info") || env["SNAP"] !== undefined) return true;
  const dirs = dataDirs(env);
  const service = [
    ...dirs.map((d) => `${d}/dbus-1/services/org.freedesktop.portal.Desktop.service`),
    "/usr/lib/systemd/user/xdg-desktop-portal.service",
  ];
  if (!service.some(files.exists)) return false;
  const backends = dirs.flatMap((d) =>
    (files.list(`${d}/xdg-desktop-portal/portals`) ?? [])
      .filter((f) => f.endsWith(".portal"))
      .flatMap((f) => files.read(`${d}/xdg-desktop-portal/portals/${f}`) ?? []),
  );
  if (backends.length === 0) return true;
  return backends.some((text) =>
    text.split("\n").some((line) => {
      const [key, ...value] = line.trim().split("=");
      return (
        key?.trim() === "Interfaces" &&
        value
          .join("=")
          .split(";")
          .some((i) => i.trim() === GLOBAL_SHORTCUTS)
      );
    }),
  );
};

/**
 * The windowing platform Electron runs on, `x11` or `wayland`: it writes the
 * one it chose into `--ozone-platform` before the app's code runs, whether
 * the user gave a switch, a hint or nothing (measured on Electron 45 under
 * GNOME Wayland, by the platform's own window handle).  A hint never decides.
 */
export const ozoneOf = (value: (name: string) => string): string | undefined =>
  value("ozone-platform") || undefined;

/**
 * Whether KWin shows XWayland apps the keys typed in native Wayland windows;
 * `hidden_kde5` is `hidden` on Plasma 5.27, whose System Settings page has
 * other labels than Plasma 6's; `combinations_kde5` is 5.27's `Combinations`,
 * which shows them a key only while a modifier is held.
 */
export type KwinKeys = "shown" | "hidden" | "hidden_kde5" | "combinations_kde5";

/**
 * Whether the compositor lets an X11 app see the key combinations typed in
 * native Wayland windows, which is what makes a shortcut grabbed through X11
 * work from every app: `shown` or `hidden`, and none where this can't say.
 * Only KWin does, by a setting, "Legacy X11 App Support" in System Settings,
 * kept in `kwinrc` as `[Xwayland] XwaylandEavesdrops`: `None`, `Modifiers`,
 * `Combinations` or `All`.  In Plasma 6 the last two pass a key typed with
 * Ctrl, Alt or Meta held, or a function key, which is every key an Arroxy
 * shortcut can be.  Where nothing sets it KWin uses `Combinations` in Plasma
 * 6 (from its first point releases) and `None` before; this reads unset the
 * same way.  Plasma 5.27 has the setting too, on a page with other labels,
 * defaulting to `None`, and its `Combinations` passes a key only while a
 * modifier, Shift included, is held, so a function key alone needs `All`
 * (`combinations_kde5`); an earlier 5 has none.  `KDE_SESSION_VERSION`
 * can't tell them apart, but 5.27 installs the page's QML package (`kwin-data`
 * on Debian and Ubuntu), which Plasma 6 doesn't, so a refusal on a 5 says
 * something only where that package is.  Read once, as the app starts, from
 * the files KConfig reads: the user's, then those in `XDG_CONFIG_DIRS`, the
 * first holding the key deciding.  A sandbox can't read the host's, so it
 * says nothing.
 */
export const kwinKeys = (
  env: Readonly<Record<string, string | undefined>>,
  files: Pick<PortalFiles, "read" | "exists">,
): KwinKeys | undefined => {
  if (!(env["XDG_CURRENT_DESKTOP"] ?? "").split(":").includes("KDE")) return undefined;
  if (files.read("/.flatpak-info") !== undefined || env["SNAP"] !== undefined) return undefined;
  const plasma6 = Number(env["KDE_SESSION_VERSION"]) >= 6;
  const plasma527 =
    !plasma6 &&
    dataDirs(env).some((d) =>
      files.exists(`${d}/kpackage/kcms/kcm_kwinxwayland/contents/ui/main.qml`),
    );
  const hidden = plasma6 ? "hidden" : plasma527 ? "hidden_kde5" : undefined;
  const home = env["XDG_CONFIG_HOME"] || `${env["HOME"] ?? ""}/.config`;
  const dirs = [home, ...(env["XDG_CONFIG_DIRS"] || "/etc/xdg").split(":")];
  for (const dir of dirs) {
    let value: string | undefined;
    let inGroup = false;
    for (const line of (files.read(`${dir}/kwinrc`) ?? "").split("\n")) {
      const t = line.trim();
      if (t.startsWith("[")) inGroup = t === "[Xwayland]";
      else if (inGroup && /^XwaylandEavesdrops\s*=/.test(t))
        value = t.slice(t.indexOf("=") + 1).trim();
    }
    if (value !== undefined)
      return /^all$/i.test(value) || (plasma6 && /^combinations$/i.test(value))
        ? "shown"
        : /^combinations$/i.test(value)
          ? "combinations_kde5"
          : hidden;
  }
  return plasma6 ? "shown" : hidden;
};

const underXwayland = (kwin: KwinKeys | undefined): Gate =>
  kwin === "shown"
    ? "open"
    : kwin === "hidden"
      ? "xwayland_kde"
      : kwin === "hidden_kde5"
        ? "xwayland_kde5"
        : kwin === "combinations_kde5"
          ? "xwayland_kde5_combinations"
          : "xwayland";

/**
 * The gate this session puts on the shortcut; `ozone`, from `ozoneOf`;
 * `xwayland`, whether the X server the app draws on is XWayland, where it
 * could be asked.  An app on X11 that is on XWayland is on a Wayland desktop
 * whatever its environment says.  `kwin`, from `kwinKeys`: where it shows
 * XWayland apps the keys, X11 grabs do work.
 */
export const gateOf = (
  platform: string,
  env: Readonly<Record<string, string | undefined>>,
  portal: boolean,
  ozone?: string,
  xwayland?: boolean,
  kwin?: KwinKeys,
): Gate =>
  platform === "linux" && ozone === "x11" && xwayland === true
    ? underXwayland(kwin)
    : platform !== "linux" || env["XDG_SESSION_TYPE"] === "x11"
      ? "open"
      : env["XDG_SESSION_TYPE"] === "wayland" || (env["WAYLAND_DISPLAY"] ?? "") !== ""
        ? ozone === "x11"
          ? underXwayland(kwin)
          : portal
            ? "portal"
            : "absent"
        : "open";

/**
 * The shortcut as the app holds it, `off` until the first `use`.  Keys
 * the OS refused stay `taken` (`refused` behind a portal), never asked for
 * again until other keys, or none, come between.
 */
export interface HotkeyHolder {
  /**
   * Holds `wanted`, the keys the device's preferences turn on, or none, or
   * `unreadable`, keys this app can't use whole, which it holds as none and
   * reads as `unreadable`: lets go of the keys held and asks the OS for the
   * new ones.  The same keys again, as each device record repeats them,
   * change nothing.
   * While paused it only notes them, and asks once the pause ends.
   * Behind a portal keys are asked only once the portal has granted those
   * very keys; others wait for `ask`, whoever changed them.
   */
  readonly use: (wanted: Hotkey | "unreadable" | undefined) => void;
  /**
   * While `paused`, lets the OS have the keys back, so a press of them
   * reaches the app's window, as Settings' recorder needs, rather than
   * firing; how the shortcut stands reads as before.  Once not paused,
   * holds the wanted keys again, which may be `taken` by then.  Keys
   * wanted and replaced during the pause never reach the OS, so they don't
   * come between `taken` keys and the same keys again.
   */
  readonly pause: (paused: boolean) => void;
  /**
   * The user's act of asking for the shortcut: Try it, or turning it on.
   * Behind a portal it is what asks the OS for keys it hasn't granted;
   * refused keys are asked again.  Answers how the shortcut stands after.
   */
  readonly ask: () => HotkeyState;
  /**
   * While `trying`, a press of the shortcut tells `caught` and does nothing
   * else, as the first-start wizard's Try it needs.  Asks like `ask`.
   */
  readonly tryIt: (trying: boolean) => HotkeyState;
  /** How the shortcut stands now. */
  readonly state: () => HotkeyState;
}

/** What the holder needs of its session. */
export interface HotkeySession {
  readonly gate: Gate;
  /** The keys the portal granted in an earlier run, as an accelerator: behind a portal, only those bind without an act. */
  readonly granted?: string | undefined;
  /** Remembers the keys the portal granted, for the next start. */
  readonly remember?: (keys: Hotkey) => void;
  /** Forgets them: the portal turned them down. */
  readonly forget?: () => void;
  /** A press while trying. */
  readonly caught?: () => void;
}

/** The shortcut, calling `fire` on each press of it and `changed` on each change of how it stands. */
export const hotkeyHolder = (
  os: Shortcuts,
  fire: () => void,
  changed: (state: HotkeyState) => void,
  session: HotkeySession = { gate: "open" },
): HotkeyHolder => {
  let state: HotkeyState = { _tag: "off" };
  let wanted: Hotkey | "unreadable" | undefined;
  let paused = false;
  let trying = false;
  // The user asked while paused, which could bind nothing until the resume.
  let pending = false;
  // Behind a portal, the keys it granted, as an accelerator.
  let granted = session.granted;
  // Why no keys can be had here, in a session that can give none.
  const unavailable =
    session.gate === "absent"
      ? "no_portal"
      : session.gate === "xwayland" ||
          session.gate === "xwayland_kde" ||
          session.gate === "xwayland_kde5"
        ? session.gate
        : undefined;
  // KWin shows X11 apps a key only with a modifier held: a function key alone
  // would register and never fire from other apps, so it isn't asked of the OS.
  const needsModifier = session.gate === "xwayland_kde5_combinations";
  // The keys the OS gives the app now.
  let held: string | undefined;
  const press = () => (trying ? session.caught?.() : fire());
  const ask = (keys: Hotkey) => {
    const asked = accelerator(keys);
    held = os.register(asked, press) ? asked : undefined;
    if (session.gate === "portal") {
      // What the portal answered is what is remembered.
      if (held !== undefined && granted !== asked) session.remember?.(keys);
      if (held === undefined && granted !== undefined) session.forget?.();
      granted = held;
    }
    return held !== undefined ? "registered" : session.gate === "portal" ? "refused" : "taken";
  };
  // How `keys` stand: asked of the OS, unless the session keeps them for the user's act.
  const settle = (keys: Hotkey): HotkeyState =>
    unavailable !== undefined
      ? { _tag: "unavailable", reason: unavailable }
      : needsModifier && keys.modifiers.length === 0
        ? { _tag: "needs_modifier", keys }
        : session.gate === "portal" && granted !== accelerator(keys)
          ? { _tag: "unasked", keys }
          : { _tag: ask(keys), keys };
  // Whether `keys` are the keys the state names.
  const keysOf = (s: HotkeyState) => ("keys" in s ? accelerator(s.keys) : undefined);
  const now = (keys: Hotkey | "unreadable" | undefined) =>
    keys === "unreadable"
      ? state._tag === "unreadable"
      : state._tag !== "unreadable" &&
        keysOf(state) === (keys === undefined ? undefined : accelerator(keys));
  const use = (keys: Hotkey | "unreadable" | undefined) => {
    wanted = keys;
    if (paused) return;
    if (unavailable !== undefined && state._tag === "unavailable") return;
    if (unavailable === undefined && now(keys)) return;
    if (held !== undefined) os.unregister(held);
    held = undefined;
    // Where no keys can be had, that holds whatever keys the user wants, or none.
    state =
      unavailable !== undefined
        ? { _tag: "unavailable", reason: unavailable }
        : keys === "unreadable"
          ? { _tag: "unreadable" }
          : keys !== undefined
            ? settle(keys)
            : { _tag: "off" };
    changed(state);
  };
  const act = () => {
    const stands = state._tag === "unasked" || state._tag === "refused" ? state : undefined;
    if (paused) pending = true;
    if (stands !== undefined && !paused) {
      state = { _tag: ask(stands.keys), keys: stands.keys };
      changed(state);
    }
    return state;
  };
  return {
    use,
    pause: (on) => {
      if (on === paused) return;
      paused = on;
      // An ask made while paused is spent by the resume, whichever way it goes.
      const asked = pending && !on;
      if (!on) pending = false;
      if (on) {
        if (held !== undefined) os.unregister(held);
        held = undefined;
      } else if (state._tag === "registered" && now(wanted)) {
        // The keys held before the pause, which another app may have taken meanwhile.
        if (ask(state.keys) !== "registered")
          changed(
            (state = { _tag: session.gate === "portal" ? "refused" : "taken", keys: state.keys }),
          );
      } else if (asked && (state._tag === "unasked" || state._tag === "refused") && now(wanted)) {
        act();
      } else use(wanted);
    },
    ask: act,
    tryIt: (on) => {
      trying = on;
      return on ? act() : state;
    },
    state: () => state,
  };
};

/**
 * The keys the portal granted in an earlier run, kept as a file holding their
 * accelerator, which this computer's app alone writes: what the portal
 * answered is the shell's own state, never the core's.
 */
export const askedMemory = (file: string) => {
  const read = () => {
    try {
      return fs.readFileSync(file, "utf8").trim() || undefined;
    } catch {
      return undefined;
    }
  };
  return {
    granted: read(),
    remember: (keys: Hotkey) => {
      try {
        fs.writeFileSync(file, accelerator(keys));
      } catch {
        // Unwritable: the grant counts for this run, and the next start waits for an act.
      }
    },
    forget: () => {
      try {
        fs.rmSync(file, { force: true });
      } catch {
        // Not removable: the next start binds the keys once, and the portal answers again.
      }
    },
  };
};
