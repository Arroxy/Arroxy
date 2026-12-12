import { expect, it } from "vitest";
import { stepZoom, zoomKey } from "../src/view/zoom.ts";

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

it("Ctrl or ⌘ 0 puts the zoom back to 100", () => {
  expect(zoomKey(key("0", { metaKey: true }), 150)).toBe(100);
});

it("a plain key, or one with Alt, never zooms", () => {
  expect(zoomKey(key("="), 100)).toBeUndefined();
  expect(zoomKey(key("0"), 100)).toBeUndefined();
  expect(zoomKey(key("=", { ctrlKey: true, altKey: true }), 100)).toBeUndefined();
  expect(zoomKey(key("a", { ctrlKey: true }), 100)).toBeUndefined();
});

it("a zoom between the sizes, as an older setting may hold, steps to the next one in the direction", () => {
  expect(stepZoom(120, 1)).toBe(125);
  expect(stepZoom(120, -1)).toBe(110);
});
