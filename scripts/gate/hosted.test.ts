import { describe, expect, it } from "vitest";
import { type PlannedJob, wholeRun } from "../queue/hosted-run.ts";
import { HOSTED_WORKFLOW, passedJobs } from "./hosted.fake.ts";
import { type HostedJob, type HostedRun, judgeHosted } from "./hosted.ts";

const TESTED = "a".repeat(40);
const TREE = "7".repeat(40);
const RUN: HostedRun = {
  id: 9,
  run_number: 9,
  status: "completed",
  conclusion: "success",
  run_attempt: 1,
  html_url: "https://github.example/run/9",
  created_at: "2026-12-24T06:09:10Z",
  run_started_at: "2026-12-24T06:09:10Z",
  tested: TESTED,
  headTree: TREE,
};
const judge = (run: Partial<HostedRun> = {}, jobs = passedJobs(TESTED)) =>
  judgeHosted({ ...RUN, ...run }, jobs, wholeRun(HOSTED_WORKFLOW), TREE);
/** The passed jobs, with job `name` changed. */
const but = (name: string, change: (j: HostedJob) => Partial<HostedJob>) =>
  passedJobs(TESTED).map((j) => (j.name === name ? { ...j, ...change(j) } : j));

describe("a run of the full suite on GitHub's machines", () => {
  it("that passed all its workflow plans covers Linux and Windows, with every screens test on Linux alone", () => {
    expect(judge()).toMatchObject({
      verdict: "green",
      systems: ["linux", "windows"],
      screens: ["linux"],
      why: expect.stringContaining(`${RUN.html_url} of ${TESTED}`),
    });
  });

  it("that was re-run is as new as its last attempt, so none of our own runs from before it clears it", () => {
    const again = { run_attempt: 2, run_started_at: "2026-12-24T09:00:00Z" };
    expect(judge(again).run.created).toBe(again.run_started_at);
  });

  const PLAN = wholeRun(HOSTED_WORKFLOW);
  const BOTH = ["linux", "windows"];
  /** The plan with the jobs of `part` on Linux changed. */
  const linux = (part: string, change: (p: PlannedJob) => ReadonlyArray<PlannedJob>) =>
    PLAN.flatMap((p) => (p.job.startsWith("linux") && p.part === part ? change(p) : [p]));
  const noShard = (p: PlannedJob) => {
    const { shard: _, ...rest } = p;
    return [rest];
  };
  it.each<[string, ReadonlyArray<PlannedJob>, ReadonlyArray<string>, ReadonlyArray<string>]>([
    [
      "leaves the window tests to halves of the Linux suite",
      linux("suite", noShard).filter((p) => p.part !== "screens"),
      BOTH,
      [],
    ],
    [
      "misses one share of the window tests",
      linux("screens", (p) => [{ ...p, shard: "1/2" }]),
      BOTH,
      [],
    ],
    [
      "tells Windows' suite of no share",
      PLAN.flatMap((p) => (p.job.startsWith("windows suite") ? noShard(p) : [p])),
      BOTH,
      ["linux"],
    ],
    [
      "misses one share of the Linux suite",
      linux("suite", (p) => (p.split?.startsWith("1/") ? [p] : [])),
      ["windows"],
      ["linux"],
    ],
  ])(
    "whose workflow %s covers only what it can show, and never Windows's window tests",
    (_, plan, systems, screens) => {
      expect(judgeHosted(RUN, passedJobs(TESTED, plan), plan, TREE)).toMatchObject({
        verdict: "green",
        systems,
        screens,
      });
    },
  );

  it.each<[string, Partial<HostedRun>, ReadonlyArray<HostedJob>, string]>([
    ["without one planned job", {}, passedJobs(TESTED).slice(1), "passed_over"],
    [
      "with a job skipped",
      {},
      but("linux tools", () => ({ conclusion: "skipped" })),
      "passed_over",
    ],
    [
      "with a job's test step skipped",
      {},
      but("windows packaged", (j) => ({
        steps: j.steps.map((s) =>
          s.name === "packaged journeys" ? { ...s, conclusion: "skipped" } : s,
        ),
      })),
      "passed_over",
    ],
    [
      "with a job given a smaller share of the tests under a planned name",
      {},
      but("linux suite 1", (j) => ({ log: j.log.replace("SPLIT: 1/2", "SPLIT: 1/20") })),
      "passed_over",
    ],
    [
      "with a job on another machine",
      {},
      but("windows suite 1", () => ({ labels: ["ubuntu-24.04"] })),
      "passed_over",
    ],
    [
      "started on another tree's workflow",
      { headTree: "8".repeat(40) },
      passedJobs(TESTED),
      "passed_over",
    ],
    ["whose jobs tested another commit", {}, passedJobs("b".repeat(40)), "passed_over"],
    ["still going", { status: "in_progress", conclusion: null }, [], "going"],
    [
      "cancelled with no failure",
      { conclusion: "cancelled" },
      but("linux app", () => ({ conclusion: "cancelled" })),
      "passed_over",
    ],
    [
      "cancelled after a failure",
      { conclusion: "cancelled" },
      but("linux app", () => ({ conclusion: "failure" })),
      "red",
    ],
    ["that never started", { conclusion: "startup_failure" }, [], "red"],
    ["re-run to green", { run_attempt: 2 }, passedJobs(TESTED), "red"],
  ])("%s is never green", (_, run, jobs, verdict) => {
    expect(judge(run, jobs).verdict).toBe(verdict);
  });
});
