// The app's icon as a person meets it (tray.ts), on a stand-in for
// Electron's tray, menus and notifications, hand-written from its docs.

import { afterEach, beforeEach, expect, it, vi } from "vitest";

const seen = vi.hoisted(() => ({
  trayClick: undefined as (() => void) | undefined,
}));
vi.mock("electron", () => ({
  app: { commandLine: { getSwitchValue: () => "" } },
  globalShortcut: { register: () => true, unregister: () => {} },
  Menu: { buildFromTemplate: (t: unknown) => t },
  nativeImage: { createFromPath: () => ({}) },
  Notification: class {
    static isSupported = () => true;
    on() {}
    show() {}
  },
  Tray: class {
    on(event: string, f: () => void) {
      if (event === "click") seen.trayClick = f;
    }
    setToolTip() {}
    setContextMenu() {}
  },
}));

const { presence } = await import("../src/tray.ts");

const real = Object.getOwnPropertyDescriptor(process, "platform")!;
const on = (platform: NodeJS.Platform) =>
  Object.defineProperty(process, "platform", { ...real, value: platform });

beforeEach(() => {
  seen.trayClick = undefined;
});
afterEach(() => void Object.defineProperty(process, "platform", real));

// The app's icon, as one start of the app makes it.
const started = () => {
  let shows = 0;
  presence({
    icon: "tray.png",
    show: () => void shows++,
    quit: () => {},
    restartToUpdate: async () => {},
    hotkeyChanged: () => {},
    hotkeyCaught: () => {},
    hotkeyMemory: { granted: undefined, remember: () => {}, forget: () => {} },
    balloons: false,
  });
  return { shows: () => shows };
};

it.each([
  ["win32", 1],
  ["linux", 1],
  // macOS opens the icon's menu on a click, so a window as well would cover it.
  ["darwin", 0],
] as const)("on %s a click on the app's icon opens the window %i times", (platform, times) => {
  on(platform);
  const { shows } = started();
  seen.trayClick?.();
  expect(shows()).toBe(times);
});
