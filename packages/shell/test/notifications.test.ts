import { expect, it } from "vitest";
import { notifier, openNotificationSettings, type Shown } from "../src/notifications.ts";

it("opens macOS's Notifications pane, and nothing where the OS asks no permission", async () => {
  const opened: Array<string> = [];
  const open = async (url: string) => void opened.push(url);
  expect(await openNotificationSettings("darwin", open)).toBe(true);
  expect(opened).toEqual(["x-apple.systempreferences:com.apple.Notifications-Settings.extension"]);
  expect(await openNotificationSettings("win32", open)).toBe(false);
  expect(await openNotificationSettings("linux", open)).toBe(false);
  expect(opened).toHaveLength(1);
});

// The OS's side, as Electron reports it: each shown notification's click
// and close, which Electron delivers only while the notifier holds it, as
// its object is collected once let go.  Hand-written.
const os = (platform: string) => {
  const made: Array<{
    shown: Shown;
    fire: (event: "click" | "close") => void;
  }> = [];
  let clicks = 0;
  const toast = notifier({
    platform,
    clicked: () => void clicks++,
    make: () => {
      const on = new Map<string, () => void>();
      let showing = false;
      const shown: Shown = {
        on: (event: string, l: () => void) => void on.set(event, l),
        show: () => void (showing = true),
      };
      made.push({
        shown,
        fire: (event) => {
          if (showing && toast.holds(shown)) on.get(event)?.();
        },
      });
      return shown;
    },
  });
  return { toast, made, clicks: () => clicks };
};

it("a notification's click reaches the app, on Windows from the notification centre after its banner closed too", () => {
  for (const [platform, afterClose] of [
    ["win32", 1],
    ["linux", 0],
    ["darwin", 0],
  ] as const) {
    const o = os(platform);
    o.toast.notify("A download needs you", "Waiting for an answer");
    o.made[0]!.fire("click");
    // On Windows the banner times out into the centre: Electron closes it.
    o.toast.notify("A download needs you", "Waiting for an answer");
    o.made[1]!.fire("close");
    o.made[1]!.fire("click");
    expect([platform, o.clicks()]).toEqual([platform, 1 + afterClose]);
    // A click lets its notification go.
    expect([platform, o.toast.holds(o.made[0]!.shown)]).toEqual([platform, false]);
  }
});

it("on Windows holds the newest 32 notifications, so a long run doesn't keep them all; elsewhere each until its click or close", () => {
  for (const [platform, kept] of [
    ["win32", 32],
    ["linux", 40],
  ] as const) {
    const o = os(platform);
    for (let i = 0; i < 40; i++) o.toast.notify(`${i}`, "");
    const held = o.made.map((m) => o.toast.holds(m.shown));
    expect([platform, held]).toEqual([platform, o.made.map((_, i) => i >= 40 - kept)]);
  }
});
