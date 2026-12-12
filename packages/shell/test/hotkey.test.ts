import type { HotkeyState } from "@arroxy/client/bridge";
import * as fs from "node:fs";
import * as os_ from "node:os";
import * as path from "node:path";
import { expect, it } from "vitest";
import {
  askedMemory,
  gateOf,
  hotkeyHolder,
  ozoneOf,
  portalPresent,
  kwinKeys,
  type HotkeySession,
  type PortalFiles,
} from "../src/hotkey.ts";
import { accelerator, type Hotkey } from "../src/status.ts";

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

it("the shortcut the preferences turn on is registered and calls its handler on each press; turned off, the OS has it back", () => {
  const o = os();
  let pressed = 0;
  const { h, changes } = holder(o, () => pressed++);
  expect(h.state()).toEqual({ _tag: "off" });

  h.use(cmdShiftD);
  expect(h.state()).toEqual({ _tag: "registered", keys: cmdShiftD });
  o.press("CommandOrControl+Shift+D");
  expect(pressed).toBe(1);

  h.use(undefined);
  expect(h.state()).toEqual({ _tag: "off" });
  expect([...o.held.keys()]).toEqual([]);
  expect(changes).toEqual([{ _tag: "registered", keys: cmdShiftD }, { _tag: "off" }]);
});

it("keys another app holds are taken, asked for again only once other keys or none come between", () => {
  const o = os(["CommandOrControl+Shift+D"]);
  const { h, changes } = holder(o);
  h.use(cmdShiftD);
  expect(h.state()).toEqual({ _tag: "taken", keys: cmdShiftD });

  // Equal keys in a new record, modifiers in any order: not asked again.
  h.use({ key: "D", modifiers: ["shift", "primary"] });
  expect(o.asked()).toBe(1);

  // Turned off and on, as a person tries again.
  h.use(undefined);
  h.use(cmdShiftD);
  expect(o.asked()).toBe(2);

  h.use(altF9);
  expect(h.state()).toEqual({ _tag: "registered", keys: altF9 });
  h.use(cmdShiftD);
  expect(o.asked()).toBe(4);
  expect(h.state()).toEqual({ _tag: "taken", keys: cmdShiftD });
  expect(changes.map((c) => c._tag)).toEqual(["taken", "off", "taken", "registered", "taken"]);
});

it("new keys let go of the old ones, and the same keys again change nothing", () => {
  const o = os();
  const { h, changes } = holder(o);
  h.use(cmdShiftD);
  h.use(cmdShiftD);
  expect(o.asked()).toBe(1);

  h.use(altF9);
  expect([...o.held.keys()]).toEqual(["Alt+F9"]);
  h.use(undefined);
  h.use(undefined);
  expect(changes.map((c) => c._tag)).toEqual(["registered", "registered", "off"]);
});

// While Settings recorded the shortcut, a press of the keys held
// fired it (downloading the copied link) and never reached the recorder.
it("while paused, the OS has the keys back and the shortcut reads as before; after, the keys fire again, are taken if another app took them meanwhile, and keys asked for meanwhile are held then", () => {
  const o = os();
  let fired = 0;
  const { h, changes } = holder(o, () => fired++);
  h.use(cmdShiftD);
  h.pause(true);
  o.press("CommandOrControl+Shift+D");
  expect(fired).toBe(0);
  expect(h.state()).toEqual({ _tag: "registered", keys: cmdShiftD });
  h.pause(false);
  o.press("CommandOrControl+Shift+D");
  expect(fired).toBe(1);

  h.pause(true);
  h.use(altF9);
  expect([...o.held.keys()]).toEqual([]);
  h.pause(false);
  expect([...o.held.keys()]).toEqual(["Alt+F9"]);
  expect(changes).toEqual([
    { _tag: "registered", keys: cmdShiftD },
    { _tag: "registered", keys: altF9 },
  ]);

  // Another app takes the keys during a pause.
  const others: Array<string> = [];
  const taken = holder(os(others));
  taken.h.use(cmdShiftD);
  taken.h.pause(true);
  others.push("CommandOrControl+Shift+D");
  taken.h.pause(false);
  expect(taken.h.state()).toEqual({ _tag: "taken", keys: cmdShiftD });
  expect(taken.changes.at(-1)).toEqual({ _tag: "taken", keys: cmdShiftD });
});

// Electron 45's globalShortcut: on a Wayland session the shortcut goes through
// the GlobalShortcuts portal, and GNOME shows a consent dialog on the first
// bind; the maintainer's rule: no permission prompt unless the user tries.
it("behind a portal nothing is asked of the OS until the user's act, and the keys the portal grants are remembered, once", () => {
  const o = os();
  const grants: Array<string> = [];
  const { h, changes } = holder(o, () => {}, {
    gate: "portal",
    remember: (keys) => grants.push(accelerator(keys)),
  });
  h.use(cmdShiftD);
  expect(o.asked()).toBe(0);
  expect(h.state()).toEqual({ _tag: "unasked", keys: cmdShiftD });

  expect(h.ask()).toEqual({ _tag: "registered", keys: cmdShiftD });
  expect(o.asked()).toBe(1);
  // Asked again, as another record repeats it: nothing more is remembered.
  h.ask();
  expect(grants).toEqual(["CommandOrControl+Shift+D"]);
  expect(changes.map((c) => c._tag)).toEqual(["unasked", "registered"]);
});

it("behind a portal, a bind it turns down is refused, not taken, never remembered, and the user's next act asks again", () => {
  const o = os(["CommandOrControl+Shift+D"]);
  let remembered = 0;
  let forgotten = 0;
  const { h } = holder(o, () => {}, {
    gate: "portal",
    remember: () => remembered++,
    forget: () => forgotten++,
  });
  h.use(cmdShiftD);
  expect(h.ask()).toEqual({ _tag: "refused", keys: cmdShiftD });
  expect(h.ask()).toEqual({ _tag: "refused", keys: cmdShiftD });
  expect(o.asked()).toBe(2);
  expect([remembered, forgotten]).toEqual([0, 0]);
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

it("behind a portal, keys changed from outside the window wait for the user's act, even after an earlier one", () => {
  const o = os();
  const { h } = holder(o, () => {}, { gate: "portal" });
  h.use(cmdShiftD);
  h.ask();
  expect(o.asked()).toBe(1);
  // The CLI or an agent sets other keys in the device record.
  h.use(altF9);
  expect(h.state()).toEqual({ _tag: "unasked", keys: altF9 });
  expect(o.asked()).toBe(1);
  expect([...o.held.keys()]).toEqual([]);
  expect(h.ask()).toEqual({ _tag: "registered", keys: altF9 });
  expect(o.asked()).toBe(2);
});

it("behind a portal, an ask made while paused is spent by the resume, so a later resume asks nothing", () => {
  const o = os();
  const { h } = holder(o, () => {}, { gate: "portal" });
  h.use(cmdShiftD);
  h.pause(true);
  h.ask();
  h.pause(false);
  expect(o.asked()).toBe(1);
  // Keys another client sets wait, and leaving the recorder doesn't ask for them.
  h.use(altF9);
  h.pause(true);
  h.pause(false);
  expect(h.state()).toEqual({ _tag: "unasked", keys: altF9 });
  expect(o.asked()).toBe(1);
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
  expect(o.asked()).toBe(0);

  const never = holder(os(), () => {}, { gate: "xwayland" });
  never.h.use(undefined);
  expect(never.h.state()).toEqual({ _tag: "unavailable", reason: "xwayland" });
});

it("behind a portal, keys granted in an earlier run bind at start and other keys don't, and a session with no portal never asks", () => {
  const o = os();
  const earlier = holder(o, () => {}, { gate: "portal", granted: "CommandOrControl+Shift+D" });
  earlier.h.use(cmdShiftD);
  expect(earlier.h.state()).toEqual({ _tag: "registered", keys: cmdShiftD });

  const other = os();
  const changed = holder(other, () => {}, { gate: "portal", granted: "CommandOrControl+Shift+D" });
  changed.h.use(altF9);
  expect(changed.h.state()).toEqual({ _tag: "unasked", keys: altF9 });
  expect(other.asked()).toBe(0);

  const none = os();
  const absent = holder(none, () => {}, { gate: "absent" });
  absent.h.use(cmdShiftD);
  absent.h.use(cmdShiftD);
  expect(absent.h.state()).toEqual({ _tag: "unavailable", reason: "no_portal" });
  expect(absent.h.ask()).toEqual({ _tag: "unavailable", reason: "no_portal" });
  expect(none.asked()).toBe(0);
  absent.h.use(undefined);
  expect(absent.h.state()).toEqual({ _tag: "unavailable", reason: "no_portal" });
});

it("while trying, a press is caught and adds nothing; leaving the try gives the press back to the shortcut", () => {
  const o = os();
  let fired = 0;
  let caught = 0;
  const { h } = holder(o, () => fired++, { gate: "open", caught: () => caught++ });
  h.use(cmdShiftD);
  expect(h.tryIt(true)).toEqual({ _tag: "registered", keys: cmdShiftD });
  o.press("CommandOrControl+Shift+D");
  expect([fired, caught]).toEqual([0, 1]);
  h.tryIt(false);
  o.press("CommandOrControl+Shift+D");
  expect([fired, caught]).toEqual([1, 1]);

  // On a Wayland session, the try is the user's act that binds the keys.
  const wayland = holder(os(), () => fired++, { gate: "portal", caught: () => caught++ });
  wayland.h.use(cmdShiftD);
  expect(wayland.h.tryIt(true)).toEqual({ _tag: "registered", keys: cmdShiftD });
});

it.each([
  ["darwin", {}, true, undefined, undefined, "open"],
  ["win32", { WAYLAND_DISPLAY: "wayland-0" }, true, undefined, undefined, "open"],
  ["linux", { XDG_SESSION_TYPE: "x11", DISPLAY: ":0" }, true, undefined, undefined, "open"],
  ["linux", { XDG_SESSION_TYPE: "wayland" }, true, undefined, undefined, "portal"],
  ["linux", { WAYLAND_DISPLAY: "wayland-0" }, true, undefined, undefined, "portal"],
  ["linux", { XDG_SESSION_TYPE: "wayland" }, false, undefined, undefined, "absent"],
  // Electron told to run on XWayland in a Wayland session: its key grabs fire only while an X11 window has focus.
  ["linux", { XDG_SESSION_TYPE: "wayland" }, true, "x11", undefined, "xwayland"],
  ["linux", { WAYLAND_DISPLAY: "wayland-0" }, false, "x11", undefined, "xwayland"],
  // On an X11 session the same switch is the usual X11: nothing prompts, whatever a login left in WAYLAND_DISPLAY.
  ["linux", { XDG_SESSION_TYPE: "x11", DISPLAY: ":0" }, true, "x11", undefined, "open"],
  [
    "linux",
    { XDG_SESSION_TYPE: "x11", WAYLAND_DISPLAY: "wayland-0" },
    true,
    "x11",
    undefined,
    "open",
  ],
  ["linux", { XDG_SESSION_TYPE: "wayland" }, true, "wayland", undefined, "portal"],
  // The X server says it is XWayland: a Flatpak that sets XDG_SESSION_TYPE=x11, or a session that says nothing, is on a Wayland desktop all the same.
  ["linux", { XDG_SESSION_TYPE: "x11", DISPLAY: ":0" }, true, "x11", true, "xwayland"],
  ["linux", { DISPLAY: ":0" }, true, "x11", true, "xwayland"],
  // An X server that says it is not XWayland, or can't be asked, leaves the environment's word.
  ["linux", { XDG_SESSION_TYPE: "x11", DISPLAY: ":0" }, true, "x11", false, "open"],
  ["linux", { XDG_SESSION_TYPE: "wayland" }, true, "x11", false, "xwayland"],
  // Only an app on X11 draws on an X server.
  ["linux", { XDG_SESSION_TYPE: "wayland" }, true, "wayland", true, "portal"],
  ["darwin", { DISPLAY: ":0" }, true, "x11", true, "open"],
] as const)(
  "%s with %j, a portal %s, ozone %s and XWayland %s is %s",
  (platform, env, portal, ozone, xwayland, gate) => {
    expect(gateOf(platform, env, portal, ozone, xwayland)).toBe(gate);
  },
);

it("Electron's windowing platform is what --ozone-platform names, whatever a hint says, and none when it names none", () => {
  const switches = (v: Record<string, string>) => (name: string) => v[name] ?? "";
  expect(ozoneOf(switches({ "ozone-platform": "x11" }))).toBe("x11");
  expect(ozoneOf(switches({ "ozone-platform": "wayland" }))).toBe("wayland");
  // Electron 45 on a Wayland session runs Wayland with the hint at x11, and says so in --ozone-platform.
  expect(ozoneOf(switches({ "ozone-platform": "wayland", "ozone-platform-hint": "x11" }))).toBe(
    "wayland",
  );
  expect(ozoneOf(switches({ "ozone-platform-hint": "x11" }))).toBeUndefined();
  expect(ozoneOf(switches({}))).toBeUndefined();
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

it("a portal is there in a Flatpak or a Snap, or where its service is installed, in a fixed place or under XDG_DATA_DIRS", () => {
  expect(portalPresent(files({ "/.flatpak-info": "" }), {})).toBe(true);
  expect(portalPresent(files({}), { SNAP: "/snap/arroxy/1" })).toBe(true);
  expect(portalPresent(files({ [SERVICE]: "" }), {})).toBe(true);
  expect(portalPresent(files({}), {})).toBe(false);
  // NixOS keeps it under a profile's share folder.
  const nix = "/run/current-system/sw/share";
  const env = { XDG_DATA_DIRS: `/home/ann/.nix-profile/share:${nix}` };
  expect(
    portalPresent(
      files({ [`${nix}/dbus-1/services/org.freedesktop.portal.Desktop.service`]: "" }),
      env,
    ),
  ).toBe(true);
  // The usual places stay searched when a launcher leaves them out of the variable.
  expect(portalPresent(files({ [SERVICE]: "" }), env)).toBe(true);
});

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

it("behind a portal, an ask made while paused binds on resume, and a pause never asks the portal on its own", () => {
  const o = os();
  const { h } = holder(o, () => {}, { gate: "portal" });
  h.use(cmdShiftD);
  h.pause(true);
  h.ask();
  expect(o.asked()).toBe(0);
  h.pause(false);
  expect(h.state()).toEqual({ _tag: "registered", keys: cmdShiftD });

  const idle = os();
  const quiet = holder(idle, () => {}, { gate: "portal" });
  quiet.h.use(cmdShiftD);
  quiet.h.pause(true);
  quiet.h.pause(false);
  quiet.h.use(undefined);
  quiet.h.use(cmdShiftD);
  quiet.h.use(cmdShiftD);
  expect(idle.asked()).toBe(0);
  expect(quiet.h.state()).toEqual({ _tag: "unasked", keys: cmdShiftD });
});

it("behind a portal, keys the portal turns down on resume read refused, not taken", () => {
  const o = os();
  const { h } = holder(o, () => {}, { gate: "portal", granted: "CommandOrControl+Shift+D" });
  h.use(cmdShiftD);
  h.pause(true);
  // Another holder takes the keys during the pause.
  o.shortcuts.register("CommandOrControl+Shift+D", () => {});
  h.pause(false);
  expect(h.state()).toEqual({ _tag: "refused", keys: cmdShiftD });
});

it("the keys the portal granted are remembered as a file the next run finds, and forgotten when it turns them down", () => {
  const dir = fs.mkdtempSync(path.join(os_.tmpdir(), "arroxy-granted-"));
  const file = path.join(dir, "shortcut-granted");
  try {
    const first = askedMemory(file);
    expect(first.granted).toBeUndefined();
    first.remember(cmdShiftD);
    expect(askedMemory(file).granted).toBe("CommandOrControl+Shift+D");
    askedMemory(file).forget();
    expect(askedMemory(file).granted).toBeUndefined();
    // An unwritable or missing place never throws.
    expect(() => askedMemory(path.join(dir, "none", "x")).remember(cmdShiftD)).not.toThrow();
    expect(() => askedMemory(path.join(dir, "none", "x")).forget()).not.toThrow();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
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

it.each(["xwayland_kde", "xwayland_kde5"] as const)(
  "on KDE, where System Settings can show XWayland apps the keys, the shortcut is unavailable with its own reason (%s), never asked of the OS",
  (reason) => {
    const o = os();
    const { h } = holder(o, () => {}, { gate: reason });
    h.use(cmdShiftD);
    expect(h.state()).toEqual({ _tag: "unavailable", reason });
    expect(h.ask()).toEqual({ _tag: "unavailable", reason });
    h.use(undefined);
    expect(h.state()).toEqual({ _tag: "unavailable", reason });
    expect(o.asked()).toBe(0);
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

it("KWin shows XWayland apps the keys typed with Ctrl, Alt or Meta held by default and when System Settings says Combinations or All, and hides them when it says None or Modifiers", () => {
  const own = (text: string) => files({ "/home/a/.config/kwinrc": text });
  expect(kwinKeys(kde, own(kwinrc("Scale=1\n")))).toBe("shown");
  expect(kwinKeys(kde, files({}))).toBe("shown");
  for (const [choice, kwin] of [
    ["None", "hidden"],
    ["Modifiers", "hidden"],
    ["Combinations", "shown"],
    ["All", "shown"],
  ] as const)
    expect(kwinKeys(kde, own(kwinrc(`Scale=1\nXwaylandEavesdrops=${choice}\n`)))).toBe(kwin);
  // Another group's key of that name says nothing.
  expect(kwinKeys(kde, own("[Other]\nXwaylandEavesdrops=None\n\n[Xwayland]\nScale=1\n"))).toBe(
    "shown",
  );
});

it("the user's kwinrc, in XDG_CONFIG_HOME or ~/.config, outranks the system's in XDG_CONFIG_DIRS or /etc/xdg", () => {
  const none = kwinrc("XwaylandEavesdrops=None\n");
  const all = kwinrc("XwaylandEavesdrops=All\n");
  expect(kwinKeys(kde, files({ "/home/a/.config/kwinrc": all, "/etc/xdg/kwinrc": none }))).toBe(
    "shown",
  );
  expect(kwinKeys(kde, files({ "/etc/xdg/kwinrc": none }))).toBe("hidden");
  expect(
    kwinKeys(
      { ...kde, XDG_CONFIG_HOME: "/c", XDG_CONFIG_DIRS: "/x:/y" },
      files({ "/c/kwinrc": none, "/home/a/.config/kwinrc": all, "/y/kwinrc": all }),
    ),
  ).toBe("hidden");
});

it("a kwinrc with the [Xwayland] group and no such key leaves it to the next file, and the first of XDG_CONFIG_DIRS to hold it decides", () => {
  const none = kwinrc("XwaylandEavesdrops=None\n");
  const all = kwinrc("XwaylandEavesdrops=All\n");
  expect(
    kwinKeys(
      kde,
      files({ "/home/a/.config/kwinrc": kwinrc("Scale=1\n"), "/etc/xdg/kwinrc": none }),
    ),
  ).toBe("hidden");
  const dirs = { ...kde, XDG_CONFIG_DIRS: "/x:/y" };
  expect(kwinKeys(dirs, files({ "/y/kwinrc": none, "/x/kwinrc": all }))).toBe("shown");
  expect(kwinKeys(dirs, files({ "/x/kwinrc": none, "/y/kwinrc": all }))).toBe("hidden");
  // XDG_CONFIG_DIRS replaces /etc/xdg.
  expect(kwinKeys(dirs, files({ "/etc/xdg/kwinrc": none }))).toBe("shown");
});

it("spaces around the = and the choice's case don't change what kwinrc says, and the last of a key written twice decides", () => {
  const own = (text: string) => files({ "/home/a/.config/kwinrc": kwinrc(text) });
  expect(kwinKeys(kde, own("XwaylandEavesdrops = None\n"))).toBe("hidden");
  expect(kwinKeys(kde, own("XwaylandEavesdrops = all\n"))).toBe("shown");
  expect(kwinKeys(kde, own("XwaylandEavesdrops=All\nXwaylandEavesdrops=None\n"))).toBe("hidden");
});

// The page's QML package, which Plasma 5.27's kwin-data installs (Ubuntu 24.04, Debian 12) and
// Plasma 6's, compiled into its plugin, doesn't (Ubuntu 26.04, read on ubu-vm).
const page5 = "/usr/share/kpackage/kcms/kcm_kwinxwayland/contents/ui/main.qml";
const kde5 = { ...kde, KDE_SESSION_VERSION: "5" };

it("on Plasma 5.27, whose System Settings page is installed, KWin hides the keys unless it says Combinations, which passes them with a modifier held, or All, and unset means None", () => {
  const own = (text: string) => files({ [page5]: "", "/home/a/.config/kwinrc": kwinrc(text) });
  expect(kwinKeys(kde5, own("Scale=1\n"))).toBe("hidden_kde5");
  expect(kwinKeys(kde5, files({ [page5]: "" }))).toBe("hidden_kde5");
  for (const [choice, kwin] of [
    ["None", "hidden_kde5"],
    ["Modifiers", "hidden_kde5"],
    ["Combinations", "combinations_kde5"],
    ["All", "shown"],
  ] as const)
    expect(kwinKeys(kde5, own(`XwaylandEavesdrops=${choice}\n`))).toBe(kwin);
  // The page is found in the folders XDG_DATA_DIRS names, as on NixOS.
  const nix = "/n/share/kpackage/kcms/kcm_kwinxwayland/contents/ui/main.qml";
  expect(kwinKeys({ ...kde5, XDG_DATA_DIRS: "/n/share" }, files({ [nix]: "" }))).toBe(
    "hidden_kde5",
  );
});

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
