// The environment a client opens the app with on Linux, against what
// `systemctl --user show-environment` prints.  Its outputs here are
// hand-written, modeled on systemctl(1) and systemd's `shell_maybe_quote`: one
// `NAME=value` a line, quoted `$'…'` with C's escapes and octal bytes where a
// shell needs it.

import { expect, it } from "vitest";
import { launchEnvironment } from "../src/node/desktop.ts";

// What hosts built on the MCP SDK give a stdio server by default.
const SDK = {
  HOME: "/home/a",
  LOGNAME: "a",
  PATH: "/usr/bin:/bin",
  SHELL: "/bin/bash",
  TERM: "xterm",
  USER: "a",
};

const WAYLAND = [
  "LANG=uk_UA.UTF-8",
  "PATH=/usr/local/bin:/usr/bin",
  "XDG_RUNTIME_DIR=/run/user/1000",
  "DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/1000/bus",
  "WAYLAND_DISPLAY=wayland-0",
  "DISPLAY=:0",
  "XAUTHORITY=/run/user/1000/.mutter-Xwaylandauth.5ZQ8V3",
  "XDG_SESSION_TYPE=wayland",
  "XDG_CURRENT_DESKTOP=ubuntu:GNOME",
  "",
].join("\n");

it.each([
  {
    name: "a caller with a display opens the app with its own environment, untouched",
    env: { ...SDK, DISPLAY: ":1" },
    manager: WAYLAND,
    expected: { env: { ...SDK, DISPLAY: ":1" }, display: true },
  },
  {
    name: "a caller without one gets a Wayland session's display, runtime folder, bus, session type and the rest of its environment",
    env: SDK,
    manager: WAYLAND,
    expected: {
      env: {
        ...SDK,
        LANG: "uk_UA.UTF-8",
        XDG_RUNTIME_DIR: "/run/user/1000",
        DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/1000/bus",
        WAYLAND_DISPLAY: "wayland-0",
        DISPLAY: ":0",
        XAUTHORITY: "/run/user/1000/.mutter-Xwaylandauth.5ZQ8V3",
        XDG_SESSION_TYPE: "wayland",
        XDG_CURRENT_DESKTOP: "ubuntu:GNOME",
      },
      display: true,
    },
  },
  {
    name: "a caller without one gets an X11 session's display and cookie file",
    env: SDK,
    manager: "DISPLAY=:0\nXAUTHORITY=/run/user/1000/gdm/Xauthority\nXDG_SESSION_TYPE=x11\n",
    expected: {
      env: {
        ...SDK,
        DISPLAY: ":0",
        XAUTHORITY: "/run/user/1000/gdm/Xauthority",
        XDG_SESSION_TYPE: "x11",
      },
      display: true,
    },
  },
  {
    // An SSH session's own say `tty`, on which Electron takes X11, which a
    // Flatpak on a Wayland session isn't given.
    name: "the caller's own values win, but for the session's, which come from the desktop as a set",
    env: {
      ...SDK,
      LANG: "en_US.UTF-8",
      XDG_SESSION_TYPE: "tty",
      XAUTHORITY: "/home/a/.Xauthority",
    },
    manager: WAYLAND,
    expected: {
      env: {
        ...SDK,
        LANG: "en_US.UTF-8",
        XDG_RUNTIME_DIR: "/run/user/1000",
        DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/1000/bus",
        WAYLAND_DISPLAY: "wayland-0",
        DISPLAY: ":0",
        XAUTHORITY: "/run/user/1000/.mutter-Xwaylandauth.5ZQ8V3",
        XDG_SESSION_TYPE: "wayland",
        XDG_CURRENT_DESKTOP: "ubuntu:GNOME",
      },
      display: true,
    },
  },
  {
    name: "values the manager quotes as $'…' are read back as the shell would",
    env: SDK,
    manager: [
      "DISPLAY=:0",
      "XAUTHORITY=$'/home/a/My Files/.Xauthority'",
      "QUOTED=$'it\\'s \"a\" \\\\ b\\tc\\nd'",
      // systemd writes a control byte, and the bytes of a noncharacter such
      // as U+FDD0, in octal.
      "OCTAL=$'\\357\\267\\220 \\001'",
      "RAW=Київ",
      "BROKEN=$'unended",
      "",
    ].join("\n"),
    expected: {
      env: {
        ...SDK,
        DISPLAY: ":0",
        XAUTHORITY: "/home/a/My Files/.Xauthority",
        QUOTED: 'it\'s "a" \\ b\tc\nd',
        OCTAL: "\ufdd0 \u0001",
        RAW: "Київ",
      },
      display: true,
    },
  },
  {
    name: "a session's variable the desktop lacks is dropped, as a Wayland session without X11's cookie file",
    env: { ...SDK, XAUTHORITY: "/home/a/.Xauthority" },
    manager:
      "WAYLAND_DISPLAY=wayland-0\nXDG_SESSION_TYPE=wayland\nXDG_RUNTIME_DIR=/run/user/1000\n",
    expected: {
      env: {
        ...SDK,
        WAYLAND_DISPLAY: "wayland-0",
        XDG_SESSION_TYPE: "wayland",
        XDG_RUNTIME_DIR: "/run/user/1000",
      },
      display: true,
    },
  },
  {
    name: "a manager that can't be reached leaves the caller's environment, with no display",
    env: { ...SDK, XDG_SESSION_TYPE: "tty" },
    manager: undefined,
    expected: { env: { ...SDK, XDG_SESSION_TYPE: "tty" }, display: false },
  },
  {
    name: "a manager with no desktop session leaves the caller's environment, with no display",
    env: SDK,
    manager: "LANG=C.UTF-8\nPATH=/usr/bin\n",
    expected: { env: SDK, display: false },
  },
])("$name", ({ env, manager, expected }) => {
  expect(launchEnvironment(env, manager)).toStrictEqual(expected);
});
