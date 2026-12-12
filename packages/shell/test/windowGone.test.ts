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
const settled = () => new Promise((go) => setTimeout(go));

it("tells the core why the page process ended and loads the page again, not twice within a minute, the one held back when the window is shown; a clean exit is no crash", async () => {
  const { h, w } = watched();
  w.gone({ reason: "clean-exit", exitCode: 0 });
  expect(h.reloads).toBe(0);
  w.gone({ reason: "oom", exitCode: 9 });
  expect(h.reloads).toBe(1);
  h.now = 59_999;
  w.gone({ reason: "crashed", exitCode: 11 });
  expect(h.reloads).toBe(1);
  w.shown();
  expect(h.reloads).toBe(2);
  // Shown again with nothing held back, the page stays as it is.
  w.shown();
  expect(h.reloads).toBe(2);
  await settled();
  expect(h.reports).toEqual([
    { message: "The window's page process ended: oom, code 9", part: "process" },
    { message: "The window's page process ended: crashed, code 11", part: "process" },
  ]);
});

it("reloads a hidden window whose page Chromium ended for memory only once it is shown", () => {
  const { h, w } = watched();
  h.visible = false;
  w.gone({ reason: "memory-eviction", exitCode: 0 });
  expect(h.reloads).toBe(0);
  h.visible = true;
  w.shown();
  expect(h.reloads).toBe(1);
});

it("neither reports nor reloads a page that ends while the app quits", async () => {
  const { h, w } = watched();
  h.quitting = true;
  w.gone({ reason: "killed", exitCode: 15 });
  w.shown();
  await settled();
  expect(h.reports).toEqual([]);
  expect(h.reloads).toBe(0);
});

it("still loads the page again when the core can't be told, whether there is no core or it refuses", async () => {
  for (const report of [() => undefined, () => Promise.reject(new Error("no session"))]) {
    const { h, w } = watched(report);
    w.gone({ reason: "crashed", exitCode: 11 });
    await settled();
    expect(h.reloads).toBe(1);
  }
});
