// The journeys' own harness (journey.ts, journeys.setup.ts): what a journey opens
// ends with its test, however the test ends, and a daemon a journey couldn't
// end ends with the run.
// Shows: no screen folder.
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import type { Browser } from "playwright";
import type { TestProject } from "vitest/node";
import { afterAll, beforeAll, expect, inject, onTestFinished, test } from "vitest";
import { startDaemon } from "@arroxy/dev/daemon";
import { openScenario } from "@arroxy/dev/journey";
import { stopScenario } from "@arroxy/dev/scenarios";
import { journey } from "./journey.ts";
import setup from "./journeys.setup.ts";
import { launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

// A journey's core once outlived its test, which ran out of time while the
// scenario was still building, as a process of its own that nothing ended.
test("a journey whose test ends while its scenario is still opening ends that scenario's core once it is up", async () => {
  // The scenario's own folder, apart from the journey's, which the journey
  // deletes as it ends: the check reads the daemon's lock there.
  const own = mkdtempSync(path.join(inject("journeys"), "check-"));
  // Settled once the scenario is up; a scenario that never came up fails
  // the check.
  const up = Promise.withResolvers<void>();
  // Registered before the journey's own end, so it runs after it: by then
  // no core may run in the scenario's folder.  A core still there is
  // stopped here, so the check leaves none behind either.
  onTestFinished(async () => {
    await up.promise;
    expect((await stopScenario(own))._tag).toBe("none");
    rmSync(own, { recursive: true, force: true });
  });
  void journey(browser, {
    name: "ended-early",
    open: async () => {
      const opened = openScenario("fresh", own);
      opened.then(() => up.resolve(), up.reject);
      return opened;
    },
  }).catch(() => {});
});

// Whether process `pid` still runs.
const runs = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

test("a journey opens in the run's folder, and one whose own opening fails after starting a core ends that core", async () => {
  let pid: number | undefined;
  let opensIn: string | undefined;
  // Registered before the journey's own end, so it runs after it.  A core
  // still running is ended here, since the journey deleted its folder.
  onTestFinished(() => {
    expect(opensIn).toBe(inject("journeys"));
    expect(pid).toBeDefined();
    const left = runs(pid!);
    if (left) process.kill(pid!);
    expect(left).toBe(false);
  });
  const opened = journey(browser, {
    name: "open-fails",
    open: async (folder) => {
      opensIn = path.dirname(folder);
      const started = await startDaemon(path.join(folder, "data"));
      if (started._tag === "ready") pid = started.pid;
      throw new Error("the window's state wasn't reached");
    },
  });
  await expect(opened).rejects.toThrow("the window's state wasn't reached");
});

// A journey's end that runs out of time, or a worker that dies, leaves its
// core running: the run's end stops it, and keeps that journey's folder.
test("the run's end stops every core its journeys left, keeping their folders", async () => {
  let run = "";
  const end = await setup({
    provide: (_: "journeys", folder: string) => {
      run = folder;
    },
  } as unknown as TestProject);
  onTestFinished(async () => {
    await Promise.all(["a", "b"].map((j) => stopScenario(path.join(run, j))));
    rmSync(run, { recursive: true, force: true });
  });
  const left = await Promise.all(
    ["a", "b"].map(async (j) => {
      const data = path.join(run, j, "data");
      mkdirSync(data, { recursive: true });
      const started = await startDaemon(data);
      if (started._tag !== "ready") throw new Error(`No core: ${JSON.stringify(started)}`);
      return started.pid;
    }),
  );
  await end();
  expect(left.filter(runs)).toEqual([]);
  expect(readdirSync(run).sort()).toEqual(["a", "b"]);
});
