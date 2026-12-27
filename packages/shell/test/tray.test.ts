// The app's icon as a person meets it (tray.ts), on a stand-in for
// Electron's tray, menus and notifications, hand-written from its docs.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const seen = vi.hoisted(() => ({
  trayClick: undefined as (() => void) | undefined,
  told: [] as Array<string>,
  supported: true,
}));
vi.mock("electron", () => ({
  app: { commandLine: { getSwitchValue: () => "" } },
  BrowserWindow: { getFocusedWindow: () => null },
  powerSaveBlocker: { start: () => 1, stop: () => {} },
  globalShortcut: { register: () => true, unregister: () => {} },
  Menu: { buildFromTemplate: (t: unknown) => t },
  nativeImage: { createFromPath: () => ({}) },
  Notification: class {
    static isSupported = () => seen.supported;
    readonly said: string;
    constructor(o: { readonly title: string; readonly body: string }) {
      this.said = `${o.title}: ${o.body}`;
    }
    on() {}
    show() {
      seen.told.push(this.said);
    }
  },
  Tray: class {
    on(event: string, f: () => void) {
      if (event === "click") seen.trayClick = f;
    }
    setToolTip() {}
    setContextMenu() {}
    displayBalloon(o: { readonly title: string; readonly content: string }) {
      seen.told.push(`${o.title}: ${o.content}`);
    }
  },
}));

const { presence } = await import("../src/tray.ts");

const real = Object.getOwnPropertyDescriptor(process, "platform")!;
const on = (platform: NodeJS.Platform) =>
  Object.defineProperty(process, "platform", { ...real, value: platform });

let folder = "";
beforeEach(() => {
  seen.trayClick = undefined;
  seen.told = [];
  seen.supported = true;
  folder = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-tray-"));
});
afterEach(() => {
  Object.defineProperty(process, "platform", real);
  fs.rmSync(folder, { recursive: true, force: true });
});

// The app's icon, as one start of the app makes it on the profile `folder`.
const started = (balloons = false) => {
  let shows = 0;
  let over = 0;
  const icon = presence({
    icon: "tray.png",
    show: () => void shows++,
    showOver: () => void over++,
    quit: () => {},
    restartToUpdate: async () => {},
    hotkeyChanged: () => {},
    hotkeyCaught: () => {},
    hotkeyMemory: { granted: undefined, remember: () => {}, forget: () => {} },
    closeTold: path.join(folder, "close-told"),
    everNotified: path.join(folder, "notified"),
    balloons,
  });
  return { icon, shows: () => shows, over: () => over };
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

it.each([
  ["darwin", false, "menu bar"],
  ["win32", false, "notification area"],
  // The portable's notifications are its icon's balloons.
  ["win32", true, "notification area"],
  ["linux", false, "system tray"],
] as const)(
  "on %s (balloons: %s) the first close to the tray says Arroxy still runs and that its icon is in the %s; no later one does, in this run or the next",
  (platform, balloons, place) => {
    on(platform);
    const { icon } = started(balloons);
    expect(seen.told).toEqual([]);
    // Allowed at first start, which on macOS asks the system's question then.
    icon.testNotification();
    seen.told = [];
    icon.closed();
    const first = [`Arroxy is still running: Open it or quit it from its icon in the ${place}.`];
    expect(seen.told).toEqual(first);
    icon.closed();
    started(balloons).icon.closed();
    expect(seen.told).toEqual(first);
  },
);

it("on macOS a first close that brings the system's question about notifications, which covers what it says, is told again at the next close, and no more", () => {
  on("darwin");
  started().icon.closed();
  const { icon } = started();
  icon.closed();
  expect(seen.told).toHaveLength(2);
  icon.closed();
  started().icon.closed();
  expect(seen.told).toHaveLength(2);
});

it("where the profile can't remember that the first close was told, one run still tells it only once", () => {
  on("linux");
  fs.rmSync(folder, { recursive: true });
  const { icon } = started();
  icon.closed();
  icon.closed();
  expect(seen.told).toHaveLength(1);
});

it.each([
  // It takes a notification it doesn't show, and says it was shown.
  ["darwin", true, 1],
  ["linux", false, 1],
  ["win32", true, 0],
] as const)(
  "on %s (notifications: %s) the last minute before Sleep when done opens the window over the app in front %i times",
  (platform, supported, times) => {
    on(platform);
    seen.supported = supported;
    const { icon, over } = started();
    icon.queue({ whenDone: "sleep", sleepAt: new Date(Date.now() + 60_000).toISOString() });
    expect(over()).toBe(times);
    icon.queue({});
  },
);
