import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Run, Status } from "../ci-wait.ts";
import { git } from "../git.ts";
import { queueRun, stackVerdict, windowsRunCommand } from "./forgejo.ts";

// Hand-written on the model of ci-wait.test.ts's runs and statuses, captured
// from this repo's Forgejo: a run's status as `actions/runs` reports it, its
// branch as `prettyref`, and a failed job's record as the commit status
// `failures / <job>` that ci-gate.ts sends, linked to its run.
const run = (id: number, status: string, prettyref = "queue", workflow_id = "check.yml"): Run => ({
  id,
  index_in_repo: id - 2,
  status,
  workflow_id,
  html_url: `https://forgejo.example/antonio/arroxy/actions/runs/${id - 2}`,
  prettyref,
  trigger_event: workflow_id === "check.yml" ? "push" : "workflow_dispatch",
});

const report = (of: Run): Status => ({
  context: "failures / windows",
  status: "failure",
  target_url: of.html_url,
  description: "FAIL  |in process| scripts/a.test.ts > adds\n  AssertionError: expected 2 to be 3",
});

describe("a stack's verdict", () => {
  it.each<[string, Run | undefined, ReadonlyArray<Status>, string]>([
    ["no run yet is none", undefined, [], "none"],
    ["a run still waiting or running is going", run(310, "running"), [], "going"],
    ["a passed run passes", run(310, "success"), [], "passed"],
    ["a failed run, a timeout included, is red", run(310, "failure"), [], "red"],
    [
      "a cancelled run whose job recorded a failure is red",
      run(310, "cancelled"),
      [report(run(310, "cancelled"))],
      "red",
    ],
    [
      "a cancelled run with no failure of its own is no verdict, though an older run's or another workflow's failure is there",
      run(310, "cancelled"),
      [
        report(run(309, "failure")),
        // Hand-written on the model of the status Forgejo posts for each
        // job, as captured for check.yml's: here hunt.yml's red pass.
        {
          context: " / hunt (workflow_dispatch)",
          status: "failure",
          target_url: `${run(311, "failure", "next", "hunt.yml").html_url}/jobs/0`,
          description: "Failing after 9m12s",
        },
      ],
      "cancelled",
    ],
    ["a run skipped as a whole tested nothing: no verdict", run(310, "skipped"), [], "cancelled"],
  ])("%s", (_n, r, statuses, verdict) => {
    expect(stackVerdict(r, statuses)).toBe(verdict);
  });

  it("is its newest gate run on queue, whatever its status, not a work branch's, next's or another workflow's", () => {
    const runs = [
      run(310, "failure"),
      run(312, "cancelled"),
      run(313, "success", "feat/a-change"),
      run(314, "success", "next"),
      run(315, "success", "queue", "manual.yml"),
    ];
    expect(queueRun(runs)?.id).toBe(312);
    expect(queueRun([run(313, "success", "feat/a-change")])).toBeUndefined();
  });
});

describe("a Windows run on request", () => {
  let repo: string;
  beforeEach(() => {
    repo = realpathSync(mkdtempSync(join(tmpdir(), "forgejo-")));
    git(["init", "-q", repo]);
  });
  afterEach(() => rmSync(repo, { recursive: true, force: true }));

  it("is a dispatch of manual.yml on the branch, runner windows, to the forgejo remote's API", () => {
    git(["remote", "add", "forgejo", "https://forgejo.example/antonio/arroxy.git"], repo);
    const command = windowsRunCommand("feat/a-change", repo);
    expect(command).toContain(
      "https://forgejo.example/api/v1/repos/antonio/arroxy/actions/workflows/manual.yml/dispatches",
    );
    expect(command).toContain(`'{"ref":"feat/a-change","inputs":{"runner":"windows"}}'`);
  });

  it("with no remote it reads, is where to start it in Forgejo", () => {
    expect(windowsRunCommand("feat/a-change", repo)).toBe(
      "Forgejo's Actions > manual.yml > Run workflow, on feat/a-change, runner windows",
    );
  });
});
