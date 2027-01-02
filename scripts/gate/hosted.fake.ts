// Jobs of a run of `.github/workflows/check.yml`, as the gate reads them,
// for tests.  Hand-written, modeled on what GitHub's API and a job's log
// answered for a green run on 2026-12-24.

import * as fs from "node:fs";
import * as path from "node:path";
import { type PlannedJob, wholeRun } from "../queue/hosted-run.ts";
import type { HostedJob } from "./hosted.ts";

/** The workflow file as this checkout has it. */
export const HOSTED_WORKFLOW = fs.readFileSync(
  path.join(import.meta.dirname, "..", "..", ".github", "workflows", "check.yml"),
  "utf8",
);

const STEPS_OF: Readonly<Record<string, ReadonlyArray<string>>> = {
  checks: ["static checks"],
  suite: ["check"],
  screens: ["check"],
  tools: ["real tools"],
  package: ["package", "packaged journeys"],
  app: ["shell journeys"],
};

/** Every job `plan` lists, the workflow's own unless given, passed, of a run that tested `tested`. */
export const passedJobs = (
  tested: string,
  plan: ReadonlyArray<PlannedJob> = wholeRun(HOSTED_WORKFLOW),
): ReadonlyArray<HostedJob> =>
  plan.map((p) => {
    const env = {
      PART: p.part,
      JOB_NAME: p.job,
      COMMIT: tested,
      SCREENS_SHARD: p.shard ?? "",
      SPLIT: p.split ?? "",
      CHECKS: String(p.checks),
    };
    return {
      name: p.job,
      conclusion: "success",
      labels: [p.runner],
      steps: [...p.part.split(", ").flatMap((x) => STEPS_OF[x] ?? []), "every check ran"].map(
        (name) => ({ name, conclusion: "success" }),
      ),
      log: [
        "##[group]Run a step",
        "env:",
        ...Object.entries(env).map(([k, v]) => `  ${k}: ${v}`),
        "##[endgroup]",
      ]
        .map((line) => `2026-12-24T06:09:15.1931757Z ${line}`)
        .join("\n"),
    };
  });
