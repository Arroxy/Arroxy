// The Quit held while the app's start waits for its core, on a stand-in
// for Electron's `app`.

import { EventEmitter } from "node:events";
import { expect, it } from "vitest";
import { holdQuitDuringStart } from "../src/startQuit.ts";

const quitEvent = () => {
  let prevented = false;
  return { e: { preventDefault: () => void (prevented = true) }, prevented: () => prevented };
};

it("a Quit asked while the start waits for its core is held until the start settles, which says it was asked, and further ones stay held while it is carried out; with none asked, the app's own Quit handling decides from then on", () => {
  const app = new EventEmitter();
  const held = holdQuitDuringStart(app);
  const during = quitEvent();
  app.emit("before-quit", during.e);
  expect(during.prevented()).toBe(true);
  expect(held.settled()).toBe(true);
  const after = quitEvent();
  app.emit("before-quit", after.e);
  expect(after.prevented()).toBe(true);
  const unasked = new EventEmitter();
  expect(holdQuitDuringStart(unasked).settled()).toBe(false);
  const later = quitEvent();
  unasked.emit("before-quit", later.e);
  expect(later.prevented()).toBe(false);
});
