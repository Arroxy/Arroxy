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
  created: "2026-11-18T05:00:00Z",
});
const task = (run_number: number, name: string): Job => ({ run_number, name, status: "success" });
// Jobs' names: the matrix values in their keys' alphabetical order
// (checks, job, part, runner, timeout).  A Linux job on `docker`, as a work
// branch's run names it, and a queue run's did before `queue` got its own
// label.
const LINUX = "check (2, linux suite, checks and suite, docker, 20)";

describe("judgeCommit", () => {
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

  it("a queue run's short check covers no system, so it is no green of the candidate's", () => {
    const short = "check (2, linux short, checks, short, queue, 20, 10)";
    expect(judgeCommit([run(5, "success", "queue", "push")], [task(5, short)], [])).toMatchObject([
      { verdict: "passed_over", systems: [] },
    ]);
    expect(judgeCommit([run(5, "failure", "queue", "push")], [task(5, short)], [])).toMatchObject([
      { verdict: "red" },
    ]);
  });
});
