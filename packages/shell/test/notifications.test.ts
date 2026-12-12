import { expect, it } from "vitest";
import { openNotificationSettings } from "../src/notifications.ts";

it("opens macOS's Notifications pane, and nothing where the OS asks no permission", async () => {
  const opened: Array<string> = [];
  const open = async (url: string) => void opened.push(url);
  expect(await openNotificationSettings("darwin", open)).toBe(true);
  expect(opened).toEqual(["x-apple.systempreferences:com.apple.Notifications-Settings.extension"]);
  expect(await openNotificationSettings("win32", open)).toBe(false);
  expect(await openNotificationSettings("linux", open)).toBe(false);
  expect(opened).toHaveLength(1);
});
