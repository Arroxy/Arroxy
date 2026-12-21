// The window's page process ending (windowGone.ts): the core hears of it
// as the shell's crash, and the window loads its page again, once a minute
// at most, a reload held back waiting for the window to be shown.
import { expect, it } from "vitest";
import { windowGone } from "../src/windowGone.ts";

const watched = (report: () => unknown = () => undefined) => {
  const h = {
    now: 0,
    quitting: false,
    visible: true,
    reports: [] as Array<unknown>,
    reloads: 0,
  };
  const w = windowGone({
    report: (crash) => {
      h.reports.push(crash);
      return report();
    },
    reload: () => void (h.reloads += 1),
    now: () => h.now,
    quitting: () => h.quitting,
    visible: () => h.visible,
  });
  return { h, w };
};

it("reloads a hidden window whose page Chromium ended for memory only once it is shown", () => {
  const { h, w } = watched();
  h.visible = false;
  w.gone({ reason: "memory-eviction", exitCode: 0 });
  expect(h.reloads).toBe(0);
  h.visible = true;
  w.shown();
  expect(h.reloads).toBe(1);
});
