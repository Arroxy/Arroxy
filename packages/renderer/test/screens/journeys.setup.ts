// The run's folder of journeys, where each journey makes its own
// (`journey.ts`).  A journey's daemon is a process of its own, which
// outlives a test whose end ran out of time and a worker that died: the
// run's end stops every daemon still running here, and a run killed before
// its end leaves its reaper to stop them.
import { mkdtempSync, readdirSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { TestProject } from "vitest/node";
import { endScenario } from "@arroxy/dev/journey";
import { reaped } from "@arroxy/dev/reaper";
import type { Programs } from "@arroxy/dev/scenarios";
import { bundlePrograms } from "./programs.ts";

declare module "vitest" {
  export interface ProvidedContext {
    /** The run's folder, where each journey makes its own. */
    journeys: string;
    /** The daemon and fixture site every journey starts, as bundles. */
    programs: Programs;
  }
}

export default async function setup(project: TestProject) {
  project.provide("programs", await bundlePrograms());
  // Never a sweep of the temp folder, which other checkouts' runs share.
  const journeys = mkdtempSync(path.join(tmpdir(), "arroxy-journeys-"));
  project.provide("journeys", journeys);
  reaped(journeys);
  return () => endJourneys(journeys);
}

/**
 * Stops every daemon still running in the run's folder of journeys, and
 * deletes the folder once no journey kept its own there: a journey that
 * passed deleted its folder; one that failed keeps it, with its daemon's
 * logs.  Rejects, naming each, if a daemon didn't stop.
 */
async function endJourneys(journeys: string) {
  const left = readdirSync(journeys).map((f) => path.join(journeys, f));
  const ended = await Promise.allSettled(left.map(endScenario));
  if (left.length === 0) rmdirSync(journeys);
  else console.error(`Journeys kept their folders, with their daemons' logs: ${left.join(", ")}`);
  const failed = ended.flatMap((r) => (r.status === "rejected" ? [String(r.reason)] : []));
  if (failed.length) throw new Error(`Journeys' daemons didn't stop: ${failed.join("; ")}`);
}
