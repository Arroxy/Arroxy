// What a window a site opens from Explore looks like (explorePopup.ts).
import { expect, it, vi } from "vitest";
import { popupBounds, popupTitle } from "../src/explorePopup.ts";

vi.mock("electron", () => ({ BrowserWindow: class {}, screen: {} }));

const area = { x: 0, y: 25, width: 1440, height: 875 };
const opener = { x: 170, y: 70, width: 1100, height: 760 };

it.each([
  ["the size and place it asks for", { width: 500, height: 600, x: 30, y: 40 }, [30, 40, 500, 600]],
  ["the middle of Arroxy without a place", { width: 500, height: 600 }, [470, 150, 500, 600]],
  ["all of it on the screen", { width: 500, height: 600, x: -9000, y: 9000 }, [0, 300, 500, 600]],
  ["never the whole screen", { width: 9000, height: 9000, x: 0, y: 0 }, [0, 25, 1296, 788]],
  ["never too small to read", { width: 1, height: 1, x: 0, y: 25 }, [0, 25, 400, 300]],
  ["a usual size for what is no size", { width: Number.NaN, height: "a" }, [320, 150, 800, 600]],
])("a site's window gets %s", (_what, wants, [x, y, width, height]) => {
  expect(popupBounds(wants, opener, area)).toEqual({ x, y, width, height });
});

it.each([
  ["https://accounts.example.com/signin?next=1", "accounts.example.com"],
  ["http://example.com/", "http://example.com"],
  ["https://accounts.google.com@example.net/", "example.net"],
  // Cut at its start: an address says who it is at its end.
  [`https://accounts.google.com.${"a".repeat(40)}.example.net/`, `…${"a".repeat(28)}.example.net`],
  ["", "about:blank"],
  ["about:blank", "about:blank"],
])("a site's window at %s is titled %s", (url, title) => {
  expect(popupTitle(url)).toBe(title);
});
