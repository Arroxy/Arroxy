// The window capture for a feedback screenshot: the PNG of the window's own
// page, and nothing when there is no picture.  The shell journeys can't run
// without Electron's binary, so the Electron call is a stand-in here.
import { expect, it } from "vitest";
import { type Capturable, captureWindow } from "../src/capture.ts";

const window = (png: Uint8Array | undefined, destroyed = false): Capturable => ({
  isDestroyed: () => destroyed,
  webContents: {
    capturePage: async () => ({
      isEmpty: () => png === undefined,
      toPNG: () => png ?? new Uint8Array(),
    }),
  },
});

it("answers the window's page as PNG bytes", async () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
  expect(await captureWindow(window(png))).toEqual(png);
});

it("answers nothing for no window, a closed one or a blank page", async () => {
  expect(await captureWindow(undefined)).toBeUndefined();
  expect(await captureWindow(window(new Uint8Array([1]), true))).toBeUndefined();
  expect(await captureWindow(window(undefined))).toBeUndefined();
});
