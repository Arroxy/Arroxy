import { describe, expect, it } from "vitest";
import { OutOfReach, type Run, type Status } from "../ci-wait.ts";
import {
  checkBranch,
  checkBranchAt,
  TOOLS_NO_RUN_MS,
  TOOLS_RUN_LIMIT_MIN,
  TOOLS_WAIT_MS,
  type ToolsApi,
  toolsCheck,
} from "./tools-check.ts";

const SHA = "a".repeat(40);
const MIN = 60_000;
const link = "https://forgejo.example/actions/runs/7";

/** A Forgejo whose run of the check is `status(m)` at minute `m` of the check, and who has `statuses`. */
const setup = (
  status: (m: number) => string | undefined,
  statuses: ReadonlyArray<Status> = [],
  out: (m: number) => boolean = () => false,
) => {
  let now = 0;
  const pushed: Array<string> = [];
  const removed: Array<string> = [];
  const dispatched: Array<{ branch: string; inputs: Readonly<Record<string, string>> }> = [];
  const api: ToolsApi = {
    push: (_sha, branch) => {
      pushed.push(branch);
      return undefined;
    },
    remove: (branch) => void removed.push(branch),
    forgejo: {
      dispatch: async (_workflow, branch, inputs) => {
        dispatched.push({ branch, inputs: inputs ?? {} });
      },
      runs: async () => {
        if (out(now / MIN)) throw new OutOfReach("fetch failed");
        const s = status(now / MIN);
        const branch = pushed[0] ?? "";
        return s === undefined
          ? []
          : [
              {
                id: 7,
                index_in_repo: 7,
                status: s,
                workflow_id: "manual.yml",
                prettyref: branch,
                trigger_event: "workflow_dispatch",
                html_url: link,
              } satisfies Run,
            ];
      },
      statuses: async () => statuses,
    },
  };
  const check = (
    files = ["packages/core/test/media.tools.test.ts"],
    runner: "docker" | "windows" = "docker",
    more: Partial<Parameters<typeof toolsCheck>[2]> = {},
  ) =>
    toolsCheck(
      api,
      {
        now: () => now,
        sleep: async (ms) => {
          now += ms;
        },
        pollMs: MIN,
      },
      { sha: SHA, files, runner, ...more },
    );
  return { check, pushed, removed, dispatched, minutes: () => now / MIN };
};

describe("toolsCheck", () => {
  it("runs the files on a Linux runner at the commit, one a line, on a branch of its own that it deletes, and passes when its run succeeds", async () => {
    const s = setup((m) => (m < 4 ? "running" : "success"));

    const r = await s.check(["a.tools.test.ts", "b/c.tools.test.ts"]);

    expect(r).toEqual({ kind: "passed", ms: 4 * MIN, link });
    expect(s.dispatched).toEqual([
      {
        branch: checkBranch(SHA, 0),
        inputs: {
          runner: "docker",
          file: "a.tools.test.ts\nb/c.tools.test.ts",
          minutes: "15",
          deadline: String(TOOLS_WAIT_MS / 1000),
        },
      },
    ]);
    expect(s.removed).toEqual([checkBranch(SHA, 0)]);
  });

  it("asks manual.yml to run its tests a number of times, one name only", async () => {
    const s = setup(() => "success");

    await s.check(["a.test.ts"], "windows", {
      repeat: 10,
      name: "lists \\(1\\)",
    });

    expect(s.dispatched[0]?.inputs).toMatchObject({
      runner: "windows",
      file: "a.test.ts",
      repeat: "10",
      minutes: "15",
      name: "lists \\(1\\)",
    });
  });

  it("passes a Windows run with the slow tests its job recorded for its own run, and a Linux run with none", async () => {
    const slow = "12.4 s of 30 s: scripts/a.test.ts > parks a stack";
    const recorded: Array<Status> = [
      {
        context: "headroom / manual windows",
        status: "success",
        target_url: link,
        description: slow,
      },
      {
        context: "headroom / manual windows",
        status: "success",
        target_url: "https://forgejo.example/actions/runs/6",
        description: "9 s of 30 s: scripts/old.test.ts > an older run's",
      },
    ];

    expect(await setup(() => "success", recorded).check(["a.test.ts"], "windows")).toMatchObject({
      kind: "passed",
      link,
      slow: [slow],
    });
    expect(
      await setup(() => "success", recorded).check(["a.test.ts"], "docker"),
    ).not.toHaveProperty("slow");
  });

  it("fails with the lines its job recorded for its own run, and deletes the branch", async () => {
    const mine: Status = {
      context: "failures / manual",
      status: "failure",
      target_url: link,
      description: "FAIL  |real tools| media.tools.test.ts > merges a DASH\n  AssertionError: red",
    };
    const other: Status = { ...mine, target_url: "https://forgejo.example/actions/runs/6" };
    const s = setup(() => "failure", [other, mine]);

    const r = await s.check();

    expect(r).toEqual({
      kind: "failed",
      ms: MIN,
      link,
      text: "manual failed:\n  FAIL  |real tools| media.tools.test.ts > merges a DASH\n    AssertionError: red",
    });
    expect(s.removed).toHaveLength(1);
  });

  it("is no verdict on the branch when its job failed with no test named, when nothing runs it, when it is cancelled or too slow, or when Forgejo is out of reach", async () => {
    const reason = async (s: ReturnType<typeof setup>) => {
      const r = await s.check();
      expect(s.removed).toHaveLength(1);
      return r.kind === "skipped" ? r.reason : r.kind;
    };

    expect(await reason(setup(() => "failure"))).toBe(
      `infra: its job failed before its tests ran (${link})`,
    );
    const none = setup(() => undefined);
    expect(await reason(none)).toBe("no run of the check showed in 3 min");
    expect(none.minutes()).toBe(TOOLS_NO_RUN_MS / MIN);
    expect(await reason(setup(() => "cancelled"))).toBe(
      `its run was cancelled, by hand or by its 15 min limit (${link})`,
    );
    const slow = setup(() => "running");
    expect(await reason(slow)).toBe(`no verdict in 25 min (${link})`);
    expect(slow.minutes()).toBe(TOOLS_WAIT_MS / MIN);
    expect(
      await reason(
        setup(
          () => "success",
          [],
          () => true,
        ),
      ),
    ).toBe("infra: fetch failed");
  });

  it("refuses no branch for a job whose report names no failed test, nor one whose tests all timed out, and counts a skipped run as no verdict", async () => {
    const report = (description: string): Status => ({
      context: "failures / manual",
      status: "failure",
      target_url: link,
      description,
    });
    const reason = async (s: ReturnType<typeof setup>) => {
      const r = await s.check();
      return r.kind === "skipped" ? r.reason : r.kind;
    };

    expect(
      await reason(
        setup(() => "failure", [report("no check's log shows the failure: read the run's log")]),
      ),
    ).toBe(`infra: its job failed before its tests ran (${link})`);
    expect(
      await reason(
        setup(
          () => "failure",
          [report("FAIL  |real tools| a.tools.test.ts > slow\nTest timed out in 120000ms.")],
        ),
      ),
    ).toBe(`timed out on the gate runner: 1 test past their limit (${link})`);
    expect(await reason(setup(() => "skipped"))).toBe(`its run was skipped (${link})`);
  });

  it("gives its run a limit of its own that ends before the wait does for a run started in its first ten minutes, as Forgejo can't cancel a run its caller gave up on", () => {
    expect(TOOLS_RUN_LIMIT_MIN * MIN + 10 * MIN).toBeLessThanOrEqual(TOOLS_WAIT_MS);
  });

  it("runs on the Windows runner the queue's journeys use, the daemon on Electron, on a branch of its own, and fails a test that timed out there, which a Linux runner's check lets pass", async () => {
    const timedOut = (): Status[] => [
      {
        context: "failures / manual",
        status: "failure",
        target_url: link,
        description: "FAIL  |real tools| a.tools.test.ts > slow\nTest timed out in 30000ms.",
      },
    ];

    const win = setup(() => "failure", timedOut());
    const r = await win.check(["a.tools.test.ts"], "windows");
    expect(r.kind).toBe("failed");
    expect(win.dispatched).toEqual([
      {
        branch: checkBranch(SHA, 0, "windows"),
        inputs: {
          runner: "windows",
          file: "a.tools.test.ts",
          minutes: "15",
          runtime: "electron",
          deadline: String(TOOLS_WAIT_MS / 1000),
        },
      },
    ]);
    expect(checkBranch(SHA, 0, "windows")).not.toBe(checkBranch(SHA, 0));

    const linux = setup(() => "failure", timedOut());
    expect((await linux.check(["a.tools.test.ts"])).kind).toBe("skipped");
  });

  it("names its branch by the commit and the time, so a branch a dead caller left can be told by its age", () => {
    expect(checkBranchAt(checkBranch(SHA, 1_700_000_000_000))).toBe(1_700_000_000_000);
    expect(checkBranchAt(checkBranch(SHA, 1_700_000_000_000, "windows"))).toBe(1_700_000_000_000);
    expect(checkBranchAt("check/hand-made")).toBeUndefined();
    expect(checkBranchAt("probe/aaaaaaaaaaaa-zz")).toBeUndefined();
  });
});
