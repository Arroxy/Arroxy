// The Quit held while the app's start waits for its core, on a stand-in
// for Electron's `app`.

import { EventEmitter } from "node:events";
import { expect, it } from "vitest";
import { holdQuitDuringStart } from "../src/startQuit.ts";

const quitEvent = () => {
  let prevented = false;
  return { e: { preventDefault: () => void (prevented = true) }, prevented: () => prevented };
};

it("a Quit asked while the start waits for its core is held until the start settles, which says it was asked; after that the app's own Quit handling decides", () => {
  const app = new EventEmitter();
  const held = holdQuitDuringStart(app);
  const during = quitEvent();
  app.emit("before-quit", during.e);
  expect(during.prevented()).toBe(true);
  expect(held.settled()).toBe(true);
  const after = quitEvent();
  app.emit("before-quit", after.e);
  expect(after.prevented()).toBe(false);
  expect(app.listenerCount("before-quit")).toBe(0);
});

it("a start with no Quit asked settles saying none was", () => {
  const app = new EventEmitter();
  expect(holdQuitDuringStart(app).settled()).toBe(false);
});
