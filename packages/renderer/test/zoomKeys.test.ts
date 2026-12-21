import { expect, it } from "vitest";
import { zoomKey } from "../src/view/zoom.ts";

const key = (k: string, mods: { ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean } = {}) => ({
  key: k,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  ...mods,
});

it("Ctrl or ⌘ with + or − steps the zoom through Settings' sizes and stops at the ends", () => {
  expect(zoomKey(key("=", { ctrlKey: true }), 100)).toBe(110);
  expect(zoomKey(key("+", { metaKey: true }), 100)).toBe(110);
  expect(zoomKey(key("-", { ctrlKey: true }), 100)).toBe(90);
  expect(zoomKey(key("+", { ctrlKey: true }), 175)).toBe(175);
  expect(zoomKey(key("-", { ctrlKey: true }), 80)).toBe(80);
});
