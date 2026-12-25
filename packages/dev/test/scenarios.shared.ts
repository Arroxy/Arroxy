// What the scenario test files share, so that the scenarios are reached by `SHARDS`
// files that Vitest can run on separate workers.  Not a test file.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Effect } from "effect";
import { afterAll, expect, onTestFinished } from "vitest";
import { connect } from "@arroxy/client/node/connect";
import { reaped } from "../src/reaper.ts";
import { nothingRuns, runScenario, scenarios, stopScenario } from "../src/scenarios.ts";
import { runningSite } from "../src/site.ts";
import { programs } from "../src/testPrograms.ts";

type Obj = { readonly [k: string]: any };

/** How many files reach the scenarios: `scenariosOfPart(part)` is used by one file for each part below it. */
export const SHARDS = 2;

/** The scenarios the file of `part` reaches: every `SHARDS`th one in the order `scenarios` lists them. */
export const scenariosOfPart = (part: number): string[] =>
  Object.keys(scenarios).filter((_, i) => i % SHARDS === part);

/**
 * The file's folder, whose dev daemons end with this process however it ends: a run
 * killed before a test's end leaves none running.  Deleted at the end once no failed
 * test kept its own folder there.  Call it once per test file, at its top.
 */
export const scenarioRun = () => {
  const run = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-scenario-"));
  reaped(run);
  afterAll(() => {
    if (fs.readdirSync(run).length === 0) fs.rmdirSync(run);
  });

  // A folder for the running test, whose daemon and site stop when it ends: scenarios
  // left up until the file ends hold a daemon and a site each at once, gigabytes a CI
  // runner running other files beside this one lacks.
  const folder = () => {
    const dir = fs.mkdtempSync(path.join(run, "test-"));
    onTestFinished(async () => {
      // A scenario that wouldn't stop fails here, its folder kept with its logs.
      const stopped = await stopScenario(path.join(dir, "scenario"));
      expect(nothingRuns(stopped), `the scenario's daemon: ${stopped._tag}`).toBe(true);
      // Once its daemon is gone the site ends on its own, saying so; one that
      // `siteEnded` had to kill after ten seconds says nothing, and costs the test them.
      const log = path.join(dir, "scenario", "site.log");
      if (fs.existsSync(log))
        expect(
          fs.readFileSync(log, "utf8"),
          "the scenario's fixture site ended by itself",
        ).toContain('{"event":"stopped"}');
      fs.rmSync(dir, { recursive: true, force: true });
    });
    return path.join(dir, "scenario");
  };
  return { folder };
};

export const get = (data: string, ref: Obj) =>
  Effect.runPromise(
    Effect.scoped(Effect.flatMap(connect(data, "cli"), (s) => s.call("get", { ref }))),
  ) as Promise<Obj>;

/**
 * The body of the test of each scenario's file: what each scenario's build waits for is
 * its own; here, that it leaves what a journey then drives, the daemon and the site's
 * levers.
 */
export const reaches = (folder: () => string) => async (name: string) => {
  const at = folder();
  const ran = await runScenario(name, at, programs);
  expect(ran._tag, JSON.stringify(ran)).toBe("reached");
  if (ran._tag !== "reached") return;
  // One session for them all: a scenario at scale returns about 150.
  const got = (await Effect.runPromise(
    Effect.scoped(
      Effect.flatMap(connect(ran.data, "cli"), (s) =>
        Effect.forEach(ran.refs, (ref) => s.call("get", { ref })),
      ),
    ),
  )) as ReadonlyArray<Obj>;
  for (const [i, ref] of ran.refs.entries()) expect(got[i]!["ref"]).toEqual(ref);
  expect(await (await runningSite(at))!.pull("denied")).toEqual([]);
};
