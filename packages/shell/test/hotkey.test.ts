import type { HotkeyState } from "@arroxy/client/bridge";
import * as fs from "node:fs";
import * as os_ from "node:os";
import * as path from "node:path";
import { expect, it } from "vitest";
import {
  askedMemory,
  gateOf,
  hotkeyHolder,
  portalPresent,
  kwinKeys,
  type HotkeySession,
  type PortalFiles,
} from "../src/hotkey.ts";
import { type Hotkey } from "../src/status.ts";

// Hand-written, modeled on Electron's `globalShortcut`: `register` answers
// false for keys already held, by Arroxy or by `others`.  `held` is what
// the OS has given Arroxy; `asked` counts each ask.
const os = (others: ReadonlyArray<string> = []) => {
  const held = new Map<string, () => void>();
  let asked = 0;
  return {
    held,
    asked: () => asked,
    press: (accelerator: string) => held.get(accelerator)?.(),
    shortcuts: {
      register: (accelerator: string, fire: () => void) => {
        asked++;
        if (others.includes(accelerator) || held.has(accelerator)) return false;
        held.set(accelerator, fire);
        return true;
      },
      unregister: (accelerator: string) => void held.delete(accelerator),
    },
  };
};

// A holder on `o`, with each change it told.
const holder = (o: ReturnType<typeof os>, fire: () => void = () => {}, session?: HotkeySession) => {
  const changes: Array<HotkeyState> = [];
  return { h: hotkeyHolder(o.shortcuts, fire, (s) => changes.push(s), session), changes };
};

const cmdShiftD: Hotkey = { key: "D", modifiers: ["primary", "shift"] };
const altF9: Hotkey = { key: "F9", modifiers: ["alt"] };

it("a shortcut the shell can't read whole reads unreadable, not off, letting go of the keys it held, and keys it can read or none after read as before", () => {
  const o = os();
  const { h, changes } = holder(o);
  h.use(cmdShiftD);
  h.use("unreadable");
  expect([...o.held.keys()]).toEqual([]);
  h.use("unreadable");
  h.use(undefined);
  h.use("unreadable");
  h.use({ key: "F9", modifiers: ["alt"] });
  expect(changes.map((c) => c._tag)).toEqual([
    "registered",
    "unreadable",
    "off",
    "unreadable",
    "registered",
  ]);
});

it("behind a portal, a grant the portal takes back is forgotten, so the next start waits for the user's act", () => {
  const dir = fs.mkdtempSync(path.join(os_.tmpdir(), "arroxy-granted-"));
  try {
    const file = path.join(dir, "shortcut-granted");
    const memory = askedMemory(file);
    // Granted once, then turned down: the file is gone for the next start.
    const first = os();
    const earlier = holder(first, () => {}, { gate: "portal", ...memory });
    earlier.h.use(cmdShiftD);
    earlier.h.ask();
    expect(askedMemory(file).granted).toBe("CommandOrControl+Shift+D");
    earlier.h.pause(true);
    first.shortcuts.register("CommandOrControl+Shift+D", () => {});
    earlier.h.pause(false);
    expect(askedMemory(file).granted).toBeUndefined();
    // The next start has nothing remembered: the keys wait, nothing is asked.
    const next = os();
    const restart = holder(next, () => {}, { gate: "portal", ...askedMemory(file) });
    restart.h.use(cmdShiftD);
    expect(restart.h.state()).toEqual({ _tag: "unasked", keys: cmdShiftD });
    expect(next.asked()).toBe(0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }

  // Granted last run, turned down at this start's resume: forgotten.
  const o = os();
  let forgotten = 0;
  const back = holder(o, () => {}, {
    gate: "portal",
    granted: "CommandOrControl+Shift+D",
    forget: () => forgotten++,
  });
  back.h.use(cmdShiftD);
  back.h.pause(true);
  o.shortcuts.register("CommandOrControl+Shift+D", () => {});
  back.h.pause(false);
  expect(back.h.state()).toEqual({ _tag: "refused", keys: cmdShiftD });
  expect(forgotten).toBe(1);
});

it("on XWayland the shortcut is unavailable with its reason, never asked of the OS, and so even when the user wants no keys", () => {
  const o = os();
  const { h, changes } = holder(o, () => {}, { gate: "xwayland" });
  h.use(cmdShiftD);
  expect(h.state()).toEqual({ _tag: "unavailable", reason: "xwayland" });
  expect(h.ask()).toEqual({ _tag: "unavailable", reason: "xwayland" });
  expect(h.tryIt(true)).toEqual({ _tag: "unavailable", reason: "xwayland" });
  h.use(altF9);
  expect(h.state()).toEqual({ _tag: "unavailable", reason: "xwayland" });
  expect(o.asked()).toBe(0);
  expect(changes.length).toBe(1);
  h.use(undefined);
  expect(h.state()).toEqual({ _tag: "unavailable", reason: "xwayland" });
  h.use(cmdShiftD);
  expect(h.state()).toEqual({ _tag: "unavailable", reason: "xwayland" });
  h.use("unreadable");
  expect(h.state()).toEqual({ _tag: "unavailable", reason: "xwayland" });
  expect(o.asked()).toBe(0);

  const never = holder(os(), () => {}, { gate: "xwayland" });
  never.h.use(undefined);
  expect(never.h.state()).toEqual({ _tag: "unavailable", reason: "xwayland" });
});

// Hand-written, modeled on a distribution's files: the portal's service
// file, and `.portal` files naming what each backend implements and where.
const files = (own: Record<string, string>): PortalFiles => ({
  exists: (f) => f in own,
  list: (dir) => {
    const names = Object.keys(own)
      .filter((f) => f.startsWith(`${dir}/`))
      .map((f) => f.slice(dir.length + 1));
    return names.length === 0 ? undefined : names;
  },
  read: (f) => own[f],
});
const SERVICE = "/usr/share/dbus-1/services/org.freedesktop.portal.Desktop.service";
const portalFile = (interfaces: string, useIn?: string) =>
  `[portal]\nDBusName=org.freedesktop.impl.portal.desktop.x\nInterfaces=${interfaces}\n${useIn === undefined ? "" : `UseIn=${useIn}\n`}`;
const PORTALS = "/usr/share/xdg-desktop-portal/portals";

it("a portal none of whose backends has GlobalShortcuts reads as none, whichever desktop they name, and one it can't tell about is assumed there", () => {
  const withBackends = (backends: Record<string, string>) =>
    files({
      [SERVICE]: "",
      ...Object.fromEntries(Object.entries(backends).map(([n, t]) => [`${PORTALS}/${n}`, t])),
    });
  const shortcuts = portalFile(
    "org.freedesktop.impl.portal.FileChooser;org.freedesktop.impl.portal.GlobalShortcuts;",
    "gnome",
  );
  // GNOME 48 and later implement it, for GNOME; the portal picks the backend, so any counts.
  expect(
    portalPresent(withBackends({ "gnome.portal": shortcuts }), {
      XDG_CURRENT_DESKTOP: "ubuntu:GNOME",
    }),
  ).toBe(true);
  expect(portalPresent(withBackends({ "gnome.portal": shortcuts }), {})).toBe(true);
  expect(
    portalPresent(withBackends({ "gnome.portal": shortcuts }), { XDG_CURRENT_DESKTOP: "sway" }),
  ).toBe(true);
  // Earlier GNOME, Sway and the like: backends there, none with it.
  expect(
    portalPresent(
      withBackends({
        "gnome.portal": portalFile("org.freedesktop.impl.portal.FileChooser", "gnome"),
        "gtk.portal": portalFile("org.freedesktop.impl.portal.FileChooser", "gnome;sway"),
      }),
      { XDG_CURRENT_DESKTOP: "GNOME" },
    ),
  ).toBe(false);
  // Spaces round the key and value are the file format's.
  expect(
    portalPresent(
      withBackends({
        "kde.portal":
          "[portal]\r\n  Interfaces = org.freedesktop.impl.portal.GlobalShortcuts ; x\r\n",
      }),
      {},
    ),
  ).toBe(true);
  // No backend files to read: not told otherwise, so it is there.
  expect(portalPresent(files({ [SERVICE]: "" }), {})).toBe(true);
});

it("behind a portal, refused keys asked for again while paused are asked on resume, and not otherwise", () => {
  const others = ["CommandOrControl+Shift+D"];
  const o = os(others);
  const { h } = holder(o, () => {}, { gate: "portal" });
  h.use(cmdShiftD);
  h.ask();
  expect(h.state()).toEqual({ _tag: "refused", keys: cmdShiftD });
  h.pause(true);
  h.pause(false);
  expect(o.asked()).toBe(1);
  h.pause(true);
  others.pop();
  h.ask();
  h.pause(false);
  expect(h.state()).toEqual({ _tag: "registered", keys: cmdShiftD });
});

// Where a compositor shows XWayland apps the keys, an X11 grab works from every app.
it.each([
  ["linux", { XDG_SESSION_TYPE: "wayland" }, true, "x11", undefined, "shown", "open"],
  ["linux", { XDG_SESSION_TYPE: "wayland" }, true, "x11", true, "shown", "open"],
  ["linux", { XDG_SESSION_TYPE: "x11" }, true, "x11", true, "shown", "open"],
  ["linux", { XDG_SESSION_TYPE: "wayland" }, true, "x11", true, "hidden", "xwayland_kde"],
  ["linux", { WAYLAND_DISPLAY: "wayland-0" }, false, "x11", undefined, "hidden", "xwayland_kde"],
  ["linux", { XDG_SESSION_TYPE: "wayland" }, true, "x11", true, "hidden_kde5", "xwayland_kde5"],
  [
    "linux",
    { XDG_SESSION_TYPE: "wayland" },
    true,
    "x11",
    true,
    "combinations_kde5",
    "xwayland_kde5_combinations",
  ],
  ["linux", { XDG_SESSION_TYPE: "wayland" }, true, "x11", true, undefined, "xwayland"],
  // Only an app on X11 is in this case: native Wayland binds through the portal whatever the compositor lets XWayland see.
  ["linux", { XDG_SESSION_TYPE: "wayland" }, true, "wayland", false, "shown", "portal"],
  ["linux", { XDG_SESSION_TYPE: "x11" }, true, "x11", false, "hidden", "open"],
] as const)(
  "%s with %j, a portal %s, ozone %s, XWayland %s and KWin's keys %s is %s",
  (platform, env, portal, ozone, xwayland, kwin, gate) => {
    expect(gateOf(platform, env, portal, ozone, xwayland, kwin)).toBe(gate);
  },
);

it("where KWin passes X11 apps keys only with a modifier held, a function key alone is never asked of the OS and says so, and keys with a modifier are held as usual", () => {
  const o = os();
  const { h, changes } = holder(o, () => {}, { gate: "xwayland_kde5_combinations" });
  const f9: Hotkey = { key: "F9", modifiers: [] };
  h.use(f9);
  expect(h.state()).toEqual({ _tag: "needs_modifier", keys: f9 });
  expect(o.asked()).toBe(0);
  // The same keys again, as each device record repeats them, tell nothing new.
  h.use({ key: "F9", modifiers: [] });
  expect(changes).toEqual([{ _tag: "needs_modifier", keys: f9 }]);
  h.use(altF9);
  expect(h.state()).toEqual({ _tag: "registered", keys: altF9 });
  h.use(f9);
  expect(h.state()).toEqual({ _tag: "needs_modifier", keys: f9 });
  expect([...o.held.keys()]).toEqual([]);
  h.use(undefined);
  expect(h.state()).toEqual({ _tag: "off" });
});

// Hand-written, modeled on the kwinrc of Plasma 6.6.7 (Ubuntu 26.04, 2026-12-02), whose
// [Xwayland] group holds `XwaylandEavesdrops=<choice>` once System Settings'
// "Legacy X11 App Support" is changed, and only Scale before.
const kwinrc = (xwayland: string) =>
  `[Desktops]\nNumber=1\nRows=1\n\n[Tiling]\npadding=4\n\n[Xwayland]\n${xwayland}`;
const kde = { XDG_CURRENT_DESKTOP: "KDE", KDE_SESSION_VERSION: "6", HOME: "/home/a" };

// The page's QML package, which Plasma 5.27's kwin-data installs (Ubuntu 24.04, Debian 12) and
// Plasma 6's, compiled into its plugin, doesn't (Ubuntu 26.04, read on ubu-vm).
const page5 = "/usr/share/kpackage/kcms/kcm_kwinxwayland/contents/ui/main.qml";
const kde5 = { ...kde, KDE_SESSION_VERSION: "5" };

it("no other desktop, no sandbox and no Plasma 5 without the page is said to hide the keys, since the page that changes it is Plasma 5.27's and 6's", () => {
  const all = files({ "/home/a/.config/kwinrc": kwinrc("XwaylandEavesdrops=All\n") });
  const none = files({ "/home/a/.config/kwinrc": kwinrc("XwaylandEavesdrops=None\n") });
  expect(kwinKeys({ ...kde, XDG_CURRENT_DESKTOP: "GNOME" }, all)).toBeUndefined();
  expect(kwinKeys({ ...kde, XDG_CURRENT_DESKTOP: "ubuntu:GNOME" }, all)).toBeUndefined();
  expect(kwinKeys({ HOME: "/home/a" }, all)).toBeUndefined();
  // An earlier Plasma 5 has no such page and no such setting.
  expect(kwinKeys(kde5, all)).toBe("shown");
  const combinations = files({
    "/home/a/.config/kwinrc": kwinrc("XwaylandEavesdrops=Combinations\n"),
  });
  expect(kwinKeys(kde5, combinations)).toBe("combinations_kde5");
  expect(kwinKeys(kde, combinations)).toBe("shown");
  expect(kwinKeys(kde5, none)).toBeUndefined();
  expect(kwinKeys(kde5, files({}))).toBeUndefined();
  expect(kwinKeys({ ...kde5, SNAP: "/snap/x" }, files({ [page5]: "" }))).toBeUndefined();
  expect(kwinKeys(kde, files({ [page5]: "" }))).toBe("shown");
  expect(
    kwinKeys(
      kde,
      files({ [page5]: "", "/home/a/.config/kwinrc": kwinrc("XwaylandEavesdrops=None\n") }),
    ),
  ).toBe("hidden");
  const { KDE_SESSION_VERSION: _, ...unversioned } = kde;
  expect(kwinKeys(unversioned, files({}))).toBeUndefined();
  expect(kwinKeys({ ...kde, SNAP: "/snap/x" }, all)).toBeUndefined();
  expect(
    kwinKeys(
      kde,
      files({
        "/.flatpak-info": "",
        "/home/a/.config/kwinrc": kwinrc("XwaylandEavesdrops=None\n"),
      }),
    ),
  ).toBeUndefined();
});
