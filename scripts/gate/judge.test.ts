import { describe, expect, it } from "vitest";
import type { Job, Run, Status } from "../ci-wait.ts";
import { judgeCommit } from "./judge.ts";

// Run and task fields as Forgejo 15's `actions/runs` and `actions/tasks`
// returned them on 2026-11-17 (captured with curl from this repo's
// instance); the job names are hand-written from check.yml's matrix, in the
// key order a name captured that day shows.  A re-run's second task of a
// job is modeled on Forgejo 15.0.1's source (`PrepareNextAttempt`: a new
// task, same run number and job name).  The failure status's context is
// `scripts/ci-gate.ts`'s.  Ids and links are hand-written.
const run = (
  n: number,
  status: string,
  prettyref: string,
  trigger_event: string,
  workflow_id = "check.yml",
): Run => ({
  id: n + 2,
  index_in_repo: n,
  status,
  workflow_id,
  html_url: `https://forgejo.example/owner/arroxy/actions/runs/${n}`,
  prettyref,
  trigger_event,
});
const task = (run_number: number, name: string): Job => ({ run_number, name, status: "success" });
// Jobs' names: the matrix values in their keys' alphabetical order
// (checks, job, part, runner, timeout).  A Linux job on `docker`, as a work
// branch's run names it, and a queue run's did before `queue` got its own
// label.
const LINUX = "check (2, linux suite, checks and suite, docker, 20)";
// The same job on the label `queue` and `next` runs' Linux jobs take.
const LINUX_ON_QUEUE = "check (2, linux suite, checks and suite, queue, 20)";
const WINDOWS = "check (1, windows suite, suite, windows-suite, 20)";
const SHA = "d17761eadc2d643713919b8c3ef31fd4c60eaa9e";

describe("judgeCommit", () => {
  it("counts no push to next or to a work branch, and no workflow but the gate's and the release build", () => {
    const runs = [
      run(1, "success", "next", "push"),
      run(2, "failure", "feat/a-change", "push"),
      run(3, "failure", SHA, "workflow_dispatch", "manual.yml"),
      run(4, "success", SHA, "workflow_dispatch", "release.yml"),
    ];
    expect(judgeCommit(runs, [], []).map((j) => j.run.index_in_repo)).toEqual([4]);
  });

  it.each([
    ["success", [], "green"],
    ["cancelled", [], "passed_over"],
    ["skipped", [], "passed_over"],
    ["cancelled", ["failure"], "red"],
    ["failure", [], "red"],
    ["running", [], "going"],
  ])(
    "judges a queue run by the landing queue's rule: %s with failures recorded %j is %s",
    (status, failures, verdict) => {
      const r = run(5, status, "queue", "push");
      const statuses: ReadonlyArray<Status> = failures.map(() => ({
        context: "failures / linux",
        status: "failure",
        target_url: r.html_url,
        description: "1 failed",
      }));
      expect(judgeCommit([r], [task(5, LINUX)], statuses)[0]?.verdict).toBe(verdict);
    },
  );

  it("judges a dispatch on queue by the landing queue's rule, as the queue makes one", () => {
    const r = run(11, "cancelled", "queue", "workflow_dispatch");
    expect(judgeCommit([r], [task(11, LINUX)], [])[0]?.verdict).toBe("passed_over");
  });

  it.each([
    [SHA, "success", "green"],
    [SHA, "failure", "red"],
    [SHA, "cancelled", "red"],
    [SHA, "skipped", "red"],
    [SHA, "waiting", "going"],
    ["next", "success", "green"],
    ["next", "cancelled", "red"],
  ])("a dispatch on %s that is %s is %s: only success passes", (ref, status, verdict) => {
    expect(
      judgeCommit([run(6, status, ref, "workflow_dispatch")], [task(6, LINUX)], [])[0]?.verdict,
    ).toBe(verdict);
  });

  it("judges every queue run, not only the newest, oldest first", () => {
    const runs = [run(13, "success", "queue", "push"), run(12, "failure", "queue", "push")];
    expect(
      judgeCommit(runs, [task(12, LINUX), task(13, LINUX)], []).map((j) => [
        j.run.index_in_repo,
        j.verdict,
      ]),
    ).toEqual([
      [12, "red"],
      [13, "green"],
    ]);
  });

  it("a job run twice makes the run red under either rule, though it ended green", () => {
    const runs = [run(7, "success", "queue", "push"), run(8, "success", SHA, "workflow_dispatch")];
    const tasks = [
      task(7, LINUX),
      task(7, WINDOWS),
      task(7, WINDOWS),
      task(8, LINUX),
      task(8, LINUX),
    ];
    expect(judgeCommit(runs, tasks, []).map((j) => j.verdict)).toEqual(["red", "red"]);
  });

  it("names the systems a run's jobs ran on, by their runners", () => {
    const runs = [
      run(9, "success", "queue", "push"),
      run(10, "success", SHA, "workflow_dispatch", "release.yml"),
      run(11, "success", "queue", "push"),
    ];
    const tasks = [
      task(9, LINUX),
      task(9, WINDOWS),
      task(9, "plan"),
      task(10, "build (macos)"),
      task(11, LINUX_ON_QUEUE),
    ];
    expect(judgeCommit(runs, tasks, []).map((j) => j.systems)).toEqual([
      ["linux", "windows"],
      ["macos"],
      ["linux"],
    ]);
  });

  it("judges a full screens run by the verdicts its own jobs posted on the commit, not by its jobs' runners, a later run's verdict hiding an earlier run's", () => {
    // The verdicts' contexts and links are scripts/screens-run.ts's; the job names are
    // hand-written from screens.yml's matrix.  Forgejo keeps the latest status per
    // context (`/commits/<sha>/status`), so each case's statuses hold one per context.
    const verdict = (job: string, status: string, n: number): Status => ({
      context: `screens on next / ${job}`,
      status,
      target_url: `https://forgejo.example/owner/arroxy/actions/runs/${n}`,
      description: status,
    });
    const linux = "screens (screens linux, docker, 40, 30)";
    const judged = (r: Run, statuses: ReadonlyArray<Status>) => {
      const [j] = judgeCommit([r], [task(r.index_in_repo, linux)], statuses);
      return [j?.verdict, j?.systems];
    };
    const screens = (n: number, status: string, trigger = "workflow_dispatch") =>
      run(n, status, trigger === "schedule" ? "next" : SHA, trigger, "screens.yml");
    expect(
      judged(screens(20, "success"), [
        verdict("screens linux", "success", 20),
        verdict("screens windows", "success", 20),
      ]),
    ).toEqual(["green", ["linux", "windows"]]);
    expect(
      judged(screens(21, "failure"), [
        verdict("screens linux", "success", 21),
        verdict("screens windows", "failure", 21),
      ]),
    ).toEqual(["red", ["linux", "windows"]]);
    // A later run's verdict on one system leaves the earlier run the other alone.
    expect(
      judged(screens(22, "success"), [
        verdict("screens linux", "success", 22),
        verdict("screens windows", "success", 30),
      ]),
    ).toEqual(["green", ["linux"]]);
    // A run that failed is red though a later run hid every verdict it posted, or they read success.
    expect(
      judged(screens(23, "failure"), [
        verdict("screens linux", "success", 30),
        verdict("screens windows", "success", 30),
      ]),
    ).toEqual(["red", []]);
    expect(
      judged(screens(24, "failure"), [
        verdict("screens linux", "success", 24),
        verdict("screens windows", "success", 24),
      ]),
    ).toEqual(["red", ["linux", "windows"]]);
    // A green run whose verdicts a later run hid, or a timer's run with nothing to run, tested nothing here.
    expect(judged(screens(25, "success"), [verdict("screens linux", "success", 30)])).toEqual([
      "passed_over",
      [],
    ]);
    expect(judged(screens(26, "success", "schedule"), [])).toEqual(["passed_over", []]);
    // Going while the run goes; a run that ended with a verdict still pending gave none: red.
    expect(judged(screens(27, "running"), [verdict("screens linux", "pending", 27)])).toEqual([
      "going",
      ["linux"],
    ]);
    expect(judged(screens(28, "cancelled"), [verdict("screens linux", "pending", 28)])).toEqual([
      "red",
      ["linux"],
    ]);
  });
});
