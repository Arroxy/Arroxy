import { describe, expect, it } from "vitest";
import { OutOfReach, type Run, type Status } from "../ci-wait.ts";
import {
  checkBranch,
  TOOLS_NO_RUN_MS,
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
                created: "2026-11-18T05:00:00Z",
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

  it("asks manual.yml to run a file as the gate's suite step does, and on Electron, as the job that failed it ran it", async () => {
    const s = setup(() => "success");

    await s.check(["a.test.ts"], "docker", { repeat: 5, suite: true, runtime: "electron" });

    expect(s.dispatched[0]?.inputs).toMatchObject({
      runner: "docker",
      repeat: "5",
      like: "suite",
      runtime: "electron",
    });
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

  it("waits past 25 minutes only while its caller says a verdict is worth it, and not at all once it is worth nothing", async () => {
    const until = 60 * MIN;
    const held = setup((minute) => (minute < 40 ? "running" : "success"));
    expect((await held.check(undefined, "docker", { until, worth: () => "longer" })).kind).toBe(
      "passed",
    );
    expect(held.minutes()).toBe(40);

    // Worth no more than the usual wait from 30 minutes in.
    const dropped = setup(() => "running");
    const r = await dropped.check(undefined, "docker", {
      until,
      worth: () => (dropped.minutes() < 30 ? "longer" : "usual"),
    });
    expect(r.kind === "skipped" ? r.reason : r.kind).toBe(`no verdict in 30 min (${link})`);

    // From before 25 minutes: nothing changes until then.
    const early = setup(() => "running");
    const e = await early.check(undefined, "docker", {
      until,
      worth: () => (early.minutes() < 10 ? "longer" : "usual"),
    });
    expect(e.kind === "skipped" ? e.reason : e.kind).toBe(`no verdict in 25 min (${link})`);

    const gone = setup(() => "running");
    await gone.check(undefined, "docker", {
      until,
      worth: () => (gone.minutes() < 10 ? "longer" : "none"),
    });
    expect(gone.minutes()).toBe(10);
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
});
