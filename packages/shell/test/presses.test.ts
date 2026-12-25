import { EventEmitter } from "node:events";
import type { WebContents } from "electron";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { pressesIn } from "../src/presses.ts";

// A computer with a touch screen: a page may always ask there, so what is made
// of Chromium's word shows.
vi.mock("electron", () => ({
  app: { isAccessibilitySupportEnabled: () => false },
  screen: { getAllDisplays: () => [{ touchSupport: "available" }] },
}));
beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const made = () => {
  const page = new EventEmitter();
  const presses = pressesIn(page as unknown as WebContents);
  return {
    ...presses,
    click: () => page.emit("before-mouse-event", {}, { type: "mouseDown" }),
    // Whether a window the page asks for opens; `said`: Chromium's word that a person pressed.
    window: (said: boolean) => {
      page.emit("-add-new-contents", { preventDefault: () => {} }, {}, "new-window", said);
      return presses.opens();
    },
  };
};

it("a click opens one window within 5 seconds, also before Chromium knows of the click, and no second once it does", () => {
  const page = made();
  page.click();
  expect([page.window(false), page.window(true), page.window(false)]).toEqual([true, false, false]);
  page.click();
  vi.advanceTimersByTime(5_001);
  expect(page.window(false)).toBe(false);
});

it("with no click heard, a window opens on Chromium's word alone, which says nothing after a page Arroxy loaded", () => {
  const page = made();
  expect([page.window(false), page.window(true)]).toEqual([false, true]);
  page.loads("https://example.com/", false);
  expect(page.window(true)).toBe(false);
});

it("one click serves a window or a download, never both", () => {
  const page = made();
  page.click();
  expect([page.window(false), page.takes("https://example.com/a.zip", true)]).toEqual([
    true,
    false,
  ]);
  page.click();
  expect([page.takes("https://example.com/b.zip", true), page.window(true)]).toEqual([true, false]);
});
