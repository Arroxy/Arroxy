// Dev scenarios as a person and a journey run them: each reaches the state
// it names on a real dev daemon, as a client then sees it, so a core change
// that breaks one fails here rather than in a journey built on it.  Each
// run has a folder of its own, never this checkout's `.dev/`.  Half of the
// scenarios are reached here, the others in `scenarios.more.test.ts`.

import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { expect, it } from "vitest";
import { openScenario } from "../src/journey.ts";
import { runScenario } from "../src/scenarios.ts";
import { siteEnded } from "../src/site.ts";
import { programs } from "../src/testPrograms.ts";
import { get, reaches, scenarioRun, scenariosOfPart } from "./scenarios.shared.ts";

const { folder } = scenarioRun();

// oxlint-disable-next-line vitest/expect-expect -- the expects are in `reaches`, shared by the scenario files
it.each(scenariosOfPart(0))(
  "%s reaches its state and leaves its daemon and fixture site up",
  reaches(folder),
);

// Stopped as a person stops a core, not by the dev command.
const stopCore = (data: string) =>
  spawnSync(process.execPath, [programs.cli, "daemon", "stop", "--yes"], {
    env: { ...process.env, ARROXY_DATA: data },
    encoding: "utf8",
  }).status;

// Once its daemon is gone the site ends on its own, saying so; one
// `siteEnded` had to kill would say nothing.
const endedByItself = async (at: string) => {
  await siteEnded(at);
  const log = fs.readFileSync(path.join(at, "site.log"), "utf8");
  expect(log).toContain('{"event":"stopped"}');
  // A site that gave up, such as on a start it didn't find, says so first.
  expect(log).not.toContain('"event":"failed"');
};

it("a scenario's fixture site ends by itself once its daemon is stopped", async () => {
  const at = folder();
  const ran = await runScenario("item-question", at, programs);
  expect(ran._tag).toBe("reached");
  expect(stopCore(ran.data)).toBe(0);
  await endedByItself(at);
});

it("a rerun stops what still runs in the scenario's folder and makes the folder anew", async () => {
  const at = folder();
  const first = await runScenario("item-question", at, programs);
  expect(first._tag).toBe("reached");
  fs.writeFileSync(path.join(at, "left.txt"), "from the first run");
  const second = await runScenario("item-question", at, programs);
  expect(second._tag).toBe("reached");
  expect(fs.existsSync(path.join(at, "left.txt"))).toBe(false);
});

it("a scenario whose core looks out as it starts starts its core twice, and its fixture site ends by itself once the second start is stopped", async () => {
  const at = folder();
  const ran = await runScenario("update-offer", at, programs);
  expect(ran._tag).toBe("reached");
  const starts = fs.readFileSync(path.join(at, "daemon.log"), "utf8").match(/"event":"ready"/g);
  expect(starts).toHaveLength(2);
  expect(stopCore(ran.data)).toBe(0);
  await endedByItself(at);
});

it("a journey opens a scenario on its data folder, pulls its levers, and stops it, after which they refuse, even with its record left behind", async () => {
  const at = folder();
  const s = await openScenario("held-step", at, programs);
  expect((await get(s.data, s.refs[0]!))["ref"]).toEqual(s.refs[0]);
  await s.pull("rate-limit", "off");
  await expect(s.pull("nope")).rejects.toThrow("no lever nope");
  const record = fs.readFileSync(path.join(at, "site.json"));
  await s.stop();
  await expect(s.pull("rate-limit", "off")).rejects.toThrow("isn't running");
  // A record left behind, as by a site that crashed, names a process gone.
  fs.writeFileSync(path.join(at, "site.json"), record);
  await expect(s.pull("rate-limit", "off")).rejects.toThrow("isn't running");
});
