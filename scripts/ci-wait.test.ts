import { describe, expect, it } from "vitest";
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { failureSummary, passedRun, reportCommand, stackFiles } from "./ci-gate.ts";
import { decodeSeen, ON_ELECTRON } from "./headroom.ts";
import {
  type Deps,
  forgejoDeps,
  type Run,
  type Status,
  waitForVerdict,
  forgejoApi,
  type ForgejoCall,
} from "./ci-wait.ts";
import { git } from "./git.ts";
import { verdictContext } from "./screens-run.ts";

// Run fields and the statuses success, failure, cancelled and running as
// Forgejo's `actions/runs` API returned them on 2026-11-10 (captured with
// curl from this repo's instance); `waiting` and `skipped` are from its API
// docs.  `prettyref` as Forgejo 15.0.11 returned it on 2026-11-13 for pushes
// to `next`, `queue` and a work branch; `trigger_event` as it returned it
// on 2026-11-17 for a push and a dispatch.  `started` is hand-written on the model of
// the same API: the epoch while no job has started, as the runs listed on
// 2026-11-18 showed for waiting ones.  Ids, links, the work branch's name
// and the remotes below are hand-written.
const run = (
  id: number,
  status: string,
  workflow_id = "check.yml",
  prettyref = "feat/a-change",
  trigger_event = "push",
): Run => ({
  id,
  index_in_repo: id - 2,
  status,
  workflow_id,
  html_url: `https://forgejo.example/antonio/arroxy/actions/runs/${id - 2}`,
  prettyref,
  trigger_event,
  // Forgejo reports the epoch for a run no job has started.
  started: status === "waiting" ? "1970-01-01T00:00:00Z" : "2026-11-18T05:05:56Z",
});

const MINUTE = 60_000;

/** A wait on a fake clock that each sleep moves on; `poll` answers each poll. */
const waitOn = async (
  poll: (n: number) => ReadonlyArray<Run> | null,
  statuses: ReadonlyArray<Status> | ((read: number) => ReadonlyArray<Status>) = [],
) => {
  let t = 0;
  let polls = 0;
  let reads = 0;
  const errors: Array<string> = [];
  const lines: Array<string> = [];
  const deps: Deps = {
    runs: async () => poll(polls++),
    jobs: async () => [],
    statuses: async () => (typeof statuses === "function" ? statuses(reads++) : statuses),
    now: () => t,
    sleep: async (ms) => {
      t += ms;
    },
    out: (line) => lines.push(line),
    err: (line) => errors.push(line),
  };
  const code = await waitForVerdict("check.yml", "f4a85824838e0d0a39d88e1e70717f976f22a54a", deps);
  return { code, minutes: t / MINUTE, polls, errors, out: lines.join("\n") };
};

describe("ci-wait", () => {
  it("a commit with no run gives up with 2 after 3 minutes, saying it may not be pushed", async () => {
    const r = await waitOn(() => null);
    expect(r.code).toBe(2);
    expect(r.minutes).toBeGreaterThan(3);
    expect(r.minutes).toBeLessThan(4);
    expect(r.errors.join("\n")).toMatch(/pushed/);
  });

  it("a run with a job running for 80 minutes without a break gives 2, saying so", async () => {
    const r = await waitOn(() => [run(315, "running")]);
    expect(r.code).toBe(2);
    expect(r.minutes).toBeGreaterThan(80);
    expect(r.minutes).toBeLessThan(81);
    expect(r.errors.join("\n")).toMatch(/had a job running for 80 minutes without a break/);
  });

  it.each([
    ["before its first job", 0],
    ["between jobs", 30],
  ])("a run no runner picks up in 6 hours %s gives 2, saying no runner did", async (_n, ran) => {
    const r = await waitOn((n) => [run(315, (n * 15_000) / MINUTE < ran ? "running" : "waiting")]);
    expect(r.code).toBe(2);
    expect(r.minutes).toBeGreaterThan(ran + 360);
    expect(r.minutes).toBeLessThan(ran + 361);
    expect(r.errors.join("\n")).toMatch(/no runner picked up the run in 6 hours/);
  });

  it.each([
    ["no forgejo remote", undefined],
    ["a forgejo remote that names no Forgejo repository, such as a local path", "/srv/git/arroxy"],
  ])("with %s a wait ends at once with 2, not after riding out 30 minutes", async (_n, remote) => {
    const dir = mkdtempSync(join(tmpdir(), "ci-wait-"));
    try {
      git(["init", "-q", dir]);
      if (remote !== undefined) git(["remote", "add", "forgejo", remote], dir);
      const sha = "f4a85824838e0d0a39d88e1e70717f976f22a54a";
      let t = 0;
      const code = await waitForVerdict("check.yml", sha, {
        ...forgejoDeps(sha, dir),
        now: () => t,
        sleep: async (ms) => {
          t += ms;
        },
        out: () => {},
        err: () => {},
      });
      expect({ code, minutes: t / MINUTE }).toEqual({ code: 2, minutes: 0 });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a failed run no job recorded says to read the log; a cancelled one doesn't", async () => {
    const r = await waitOn(() => [run(315, "failure")]);
    expect(r.code).toBe(1);
    expect(r.out).toContain("read the run's log");
    const cancelled = await waitOn(() => [run(315, "cancelled")]);
    expect(cancelled.code).toBe(1);
    expect(cancelled.out).not.toContain("read the run's log");
  });
});

describe("ci-gate", () => {
  it.each([
    [
      "a passed gate run on queue",
      [run(314, "failure", "check.yml", "queue"), run(315, "success", "check.yml", "queue")],
      315,
    ],
    ["a passed gate run on next", [run(315, "success", "check.yml", "next")], 315],
    // Linux alone, on a commit that isn't the stack.
    ["a work branch's passed gate run", [run(315, "success")], undefined],
    [
      "a failed or running gate run on queue",
      [run(314, "failure", "check.yml", "queue"), run(315, "running", "check.yml", "queue")],
      undefined,
    ],
    ["a passed manual run on queue", [run(316, "success", "manual.yml", "queue")], undefined],
    // A dispatch may ask for macOS alone.
    [
      "a passed dispatched gate run on next",
      [run(317, "success", "check.yml", "next", "workflow_dispatch")],
      undefined,
    ],
    // pnpm land's own, when its push showed no run.
    [
      "a passed dispatched gate run on queue",
      [run(318, "success", "check.yml", "queue", "workflow_dispatch")],
      318,
    ],
  ])(
    "next skips the suite only for its commit's gate run that passed on Linux and Windows on queue or next: %s",
    (_n, runs, id) => {
      expect(passedRun(runs, "check.yml")?.id).toBe(id);
    },
  );

  it("a Vitest failure is summed up as each failing test, its error and where it failed", () => {
    // Captured 2026-11-11 with vitest 5.0.5: `CI=true npx vitest run` on a
    // throwaway file with two failing tests, beside a passing file; the
    // checkout's path replaced.
    const log = readFileSync(new URL("fixtures/vitest-failures.log", import.meta.url), "utf8");
    expect(failureSummary(log)).toBe(
      [
        "FAIL  |in process| scripts/zz-fail.test.ts > probe > adds",
        "  AssertionError: expected 2 to be 3 // Object.is equality",
        "  at scripts/zz-fail.test.ts:3:36",
        "FAIL  |in process| scripts/zz-fail.test.ts > probe > matches",
        "  AssertionError: expected { a: 1, b: 'x' } to match object { a: 2 }",
        "  (1 matching property omitted from actual)",
        "  at scripts/zz-fail.test.ts:4:50",
      ].join("\n"),
    );
  });

  it("a test run killed before its end is summed up as when it stopped and the files still running, not as its last lines", () => {
    // Captured 2026-12-12 with vitest 5.0.5: `CI=true vitest run` with
    // scripts/vitest-progress.ts as a reporter, on a throwaway file that
    // never ends beside one that passes, killed (SIGKILL) 8 s in; the
    // folder's path replaced and the throwaway config's warning dropped.
    const log = readFileSync(new URL("fixtures/vitest-killed.log", import.meta.url), "utf8");
    const at = Date.parse("2026-12-12T17:18:02.668Z");
    expect(failureSummary(log, { check: "check", at })).toBe(
      "cut short: check stopped at 17:18:02Z, 30.0 min after its first file started, with no summary: its step's limit, or a kill such as exit 137 (out of memory); still running: scripts/zz-hang.test.ts (30.0 min)",
    );
  });

  it("a test run with the files' marks that reached its end is summed up as its failing tests, not as cut short", () => {
    // Captured 2026-12-12 with vitest 5.0.5: `CI=true vitest run` with
    // scripts/vitest-progress.ts as a reporter, on a throwaway file whose one
    // test fails; the folder's path replaced.
    const log = readFileSync(
      new URL("fixtures/vitest-failures-marked.log", import.meta.url),
      "utf8",
    );
    expect(failureSummary(log, { check: "check", at: Date.now() })).toBe(
      [
        "FAIL  |in process| scripts/zz-fail.test.ts > adds",
        "  AssertionError: expected 2 to be 3 // Object.is equality",
        "  at scripts/zz-fail.test.ts:2:32",
      ].join("\n"),
    );
  });

  it("any other failure is summed up as the log's last lines, cut to fit a status", () => {
    // Hand-written, modeled on tsc's error lines.
    const log = [
      ...Array.from({ length: 100 }, (_, i) => `building ${i}`),
      "",
      "packages/core/src/a.ts(3,1): error TS2304: Cannot find name 'x'.",
    ].join("\n");
    const summary = failureSummary(log);
    expect(summary.length).toBeLessThan(log.length);
    expect(summary.split("\n").at(-1)).toContain("error TS2304");
    const long = "x".repeat(50_000);
    expect(failureSummary(long).length).toBeLessThan(long.length);
  });
});

describe("ci-gate's report verb", () => {
  // The log is a captured one (scripts/fixtures/vitest-windows-suite.log, as
  // headroom.test.ts says) plus a hand-written vitest summary line, which a
  // captured log of five files' lines lacks, with four tests past 40% of
  // their budget, two in sites.test.ts's file and land-queue.test.ts's; the
  // Forgejo is a hand-written stand-in that records the statuses posted.
  const log = readFileSync(new URL("fixtures/vitest-windows-suite.log", import.meta.url), "utf8");
  const windowsSuite = "windows suite";

  interface Posted {
    readonly state: string;
    readonly context: string;
    readonly description: string;
  }

  const reported = async ({
    ref = "queue",
    jobStatus = "success",
    logText = `${log}\n Test Files  5 passed (5)\n`,
    postStatus = 201,
    event = "push",
    job = windowsSuite,
    logName = "check",
    checks,
    screens = false,
    failed = [],
  }: {
    ref?: string;
    jobStatus?: string;
    logText?: string;
    checks?: string;
    screens?: boolean;
    postStatus?: number;
    event?: string;
    /** The job reporting, and the name of the log its tests ran in. */
    job?: string;
    logName?: string;
    /** Failed checks' logs, by name, given after the passing one in this order. */
    failed?: ReadonlyArray<readonly [string, string]>;
  } = {}) => {
    const dir = mkdtempSync(join(tmpdir(), "ci-gate-report-"));
    const posted: Array<Posted> = [];
    const server = createServer((req, res) => {
      let body = "";
      req.on("data", (c: Buffer) => (body += c.toString()));
      req.on("end", () => {
        if (req.method === "POST") {
          posted.push(JSON.parse(body));
          return void res.writeHead(postStatus).end("{}");
        }
        res.writeHead(404).end("{}");
      });
    });
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    const saved = { ...process.env };
    try {
      writeFileSync(join(dir, `${logName}.passed.log`), logText);
      for (const [name, text] of failed) writeFileSync(join(dir, `${name}.log`), text);
      if (checks !== undefined) {
        process.env["CHECKS_RAN"] = join(dir, "checks-ran");
        writeFileSync(process.env["CHECKS_RAN"], checks);
      }
      const address = server.address();
      Object.assign(process.env, {
        GITHUB_SERVER_URL: `http://127.0.0.1:${typeof address === "object" ? address?.port : 0}`,
        GITHUB_REPOSITORY: "o/r",
        GITHUB_TOKEN: "t",
        GITHUB_SHA: "abc123",
        GITHUB_REF_NAME: ref,
        GITHUB_EVENT_NAME: event,
        GITHUB_RUN_NUMBER: "2000",
        JOB_NAME: job,
        JOB_STATUS: jobStatus,
      });
      if (screens) {
        const code = await new Promise<number>((resolve, reject) =>
          execFile(
            process.execPath,
            ["scripts/screens-run.ts", "verdict", join(dir, `${logName}.log`)],
            (error) => {
              if (!error) resolve(0);
              else if (typeof error.code === "number") resolve(error.code);
              else reject(error);
            },
          ),
        );
        return { code, posted };
      }
      const code = await reportCommand([
        join(dir, `${logName}.log`),
        ...failed.map(([name]) => join(dir, `${name}.log`)),
      ]);
      return { code, posted };
    } finally {
      for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
      Object.assign(process.env, saved);
      await new Promise((ok) => server.close(ok));
      rmSync(dir, { recursive: true, force: true });
    }
  };

  it("a queue run records the tests it saw past 40% of their budget on its commit, whatever the stack changed, and no other run does", async () => {
    const queue = await reported();
    expect(queue.code).toBe(0);
    const seen = queue.posted.find((p) => p.context === "headroom seen / windows suite");
    expect(decodeSeen(seen?.description ?? "")?.size).toBe(4);
    const next = await reported({ ref: "next" });
    expect(next.posted.map((p) => p.context)).not.toContain("headroom seen / windows suite");
  });

  it("records slow tests without failing a successful check and fails an unreadable test log even when statuses cannot be posted", async () => {
    const run = await reported();
    expect(run.code).toBe(0);
    expect(run.posted.some((p) => p.state === "failure")).toBe(false);
    expect(run.posted.find((p) => p.context === "headroom / windows suite")?.description).toContain(
      "sites.test.ts",
    );
    const unavailable = await reported({ postStatus: 500 });
    expect(unavailable.code).toBe(0);
    expect(unavailable.posted.map((p) => p.context)).toContain("headroom seen / windows suite");
    const logText = " Test Files  5 passed (5)\n";
    expect((await reported({ logText, postStatus: 500 })).code).toBe(1);
  });

  it("requires a verdict for every scheduled Vitest check, even beside a passing one, but allows an empty screen shard", async () => {
    const checks = "check.passed.log\n";
    const missing = await reported({
      checks: checks + "tools.passed.log\n",
      logText: log + "\n Test Files  5 passed (5)\n Tests  12 passed (12)\n",
    });
    expect(missing.code).toBe(1);
    expect(missing.posted.find((p) => p.state === "failure")?.description).toContain(
      "tools.passed.log",
    );
    expect((await reported({ checks, logText: log })).code).toBe(1);
    expect(
      (
        await reported({
          checks,
          logText: log + "\n Test Files  5 skipped (5)\n Tests  12 skipped (12)\n",
        })
      ).code,
    ).toBe(1);
    expect(
      (
        await reported({
          checks,
          logText: log + "\n Test Files  5 passed (5)\n Tests  12 passed (12)\n",
        })
      ).code,
    ).toBe(0);
    expect(
      (await reported({ checks: "empty screens\n", logText: "No screens test falls to this job." }))
        .code,
    ).toBe(0);
  });

  it("the full screens gate reports an error for a run that skipped every test, and success for a passing one", async () => {
    const job = "screens linux";
    const run = async (result: string) => {
      const logText = `${log}\n Test Files  5 ${result} (5)\n Tests  12 ${result} (12)\n`;
      const { code, posted } = await reported({ job, logName: "screens", logText, screens: true });
      return [code, posted.find((p) => p.context === verdictContext(job))?.state];
    };
    expect(await run("skipped")).toEqual([1, "error"]);
    expect(await run("passed")).toEqual([0, "success"]);
  });

  it("puts the failures of the black-box suite's Electron pass last in a red job's report, after the line that says they ran on Electron, so a run alone of them can run them there", async () => {
    // Hand-written vitest failures, as the Linux journeys job's checks print them.
    const fail = (file: string) => ` FAIL  |processes| ${file} > breaks\nAssertionError: red\n`;
    const run = await reported({
      job: "linux journeys",
      jobStatus: "failure",
      logName: "tools",
      failed: [
        ["electron", fail("packages/blackbox/test/b.test.ts")],
        ["package", fail("packages/shell/test/p.package.test.ts")],
      ],
    });
    const failure = run.posted.find((p) => p.context === "failures / linux journeys");
    expect(failure?.description.split("\n")).toEqual([
      "FAIL  |processes| packages/shell/test/p.package.test.ts > breaks",
      "  AssertionError: red",
      ON_ELECTRON,
      "FAIL  |processes| packages/blackbox/test/b.test.ts > breaks",
      "  AssertionError: red",
    ]);
  });

  it("tells a slow test of the black-box suite's Electron pass, in the Linux journeys job, from one of its plain Node pass, in the job's status", async () => {
    const electron = await reported({ job: "linux journeys", logName: "electron" });
    const node = await reported({ job: "linux journeys", logName: "tools" });

    const status = (r: typeof electron) =>
      r.posted.find((p) => p.context === "headroom / linux journeys")?.description;
    expect(status(electron)).toContain("4.2 s of 5 s on Electron: ");
    expect(status(node)).toContain("4.2 s of 5 s: ");
  });

  it("keeps a red job's own failures in its report, where a slow test of the stack would otherwise replace them", async () => {
    const red = await reported({ jobStatus: "failure" });
    const reports = red.posted.filter((p) => p.context === "failures / windows suite");
    expect(reports).toHaveLength(1);
    expect(reports[0]?.description).not.toContain("headroom");
  });

  it("records no run of a job whose logs held no vitest files, nor one a dispatch started, so that an infrastructure failure or a dispatch is never read as nothing slow", async () => {
    const dead = await reported({ logText: "prepare failed\n" });
    expect(dead.posted.map((p) => p.context)).not.toContain("headroom seen / windows suite");
    const dispatched = await reported({ event: "workflow_dispatch" });
    expect(dispatched.posted.map((p) => p.context)).not.toContain("headroom seen / windows suite");
  });
});

describe("ci-gate's stackFiles", () => {
  // A hand-made origin with next and a queue branch two commits ahead of it,
  // cloned shallow as the job's checkout is.
  const run = async (ref: string) => {
    const dir = mkdtempSync(join(tmpdir(), "ci-gate-stack-"));
    const origin = join(dir, "origin");
    const clone = join(dir, "clone");
    const at = (cwd: string, ...args: ReadonlyArray<string>) => git(args, cwd).trim();
    const commit = (file: string, text: string) => {
      writeFileSync(join(origin, file), text);
      at(origin, "add", file);
      at(origin, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", file);
    };
    const saved = { ...process.env };
    try {
      git(["init", "-q", "-b", "next", origin]);
      commit("base.txt", "base");
      at(origin, "checkout", "-qb", "queue");
      commit("slow.test.ts", "slow");
      commit("base.txt", "changed");
      const tip = at(origin, "rev-parse", "HEAD");
      // next moved on after the stack was built.
      at(origin, "checkout", "-q", "next");
      commit("later.txt", "later");
      git(["clone", "-q", "--depth", "1", "--branch", "queue", `file://${origin}`, clone]);
      Object.assign(process.env, {
        GITHUB_REF_NAME: ref,
        GITHUB_SHA: tip,
        GITHUB_TOKEN: "t",
      });
      const stack = stackFiles(clone);
      return stack === undefined ? undefined : { ...stack, files: [...stack.files].sort() };
    } finally {
      for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
      Object.assign(process.env, saved);
      rmSync(dir, { recursive: true, force: true });
    }
  };

  it("on queue, are the files the commit under test added or changed since it left next, in a checkout that is shallow, and not the files next gained since", async () => {
    const stack = await run("queue");
    expect(stack?.files).toEqual(["base.txt", "slow.test.ts"]);
    expect(stack?.base).toMatch(/^[0-9a-f]{40}$/);
  });
});

describe("ci-wait's Forgejo client", () => {
  it("lists a workflow's runs by the workflow and the page asked, as Forgejo 15 lists none for event=schedule though a timer's run says schedule", async () => {
    // Hand-written, modeled on Forgejo 15.0.11's answers of 2026-12-02 for the first hourly
    // screens.yml run, read with curl: `?event=schedule` gave total_count 0, `?workflow_id=screens.yml` the run.
    const run = {
      index_in_repo: 6185,
      workflow_id: "screens.yml",
      trigger_event: "schedule",
      prettyref: "next",
      commit_sha: "39fa11676880ab5b3384f6dcbdb70f2e8a2644b8",
    };
    const asked: Array<string> = [];
    const call = (async (path: string) => {
      asked.push(path);
      const q = new URL(path, "https://x").searchParams;
      return q.get("workflow_id") === "screens.yml" &&
        q.get("event") === null &&
        q.get("page") === "2"
        ? { total_count: 1, workflow_runs: [run] }
        : { total_count: 0, workflow_runs: [] };
    }) as ForgejoCall;
    const runs = await forgejoApi(".", call).workflowRuns("screens.yml", 2);
    expect(runs.map((r) => r.index_in_repo)).toEqual([6185]);
    expect(asked).toHaveLength(1);
  });

  describe("lists every run of a commit, each once", () => {
    const sha = "a".repeat(40);
    const run = (n: number): Run => ({
      id: n,
      index_in_repo: n,
      status: "success",
      workflow_id: "check.yml",
      html_url: `https://forgejo.example/run/${n}`,
      prettyref: "next",
      trigger_event: "push",
    });
    const older = Array.from({ length: 120 }, (_, i) => run(1000 - i));
    const another = Array.from({ length: 120 }, (_, i) => run(5000 - i));
    // Hand-written, modeled on Forgejo's actions/runs: one page of at most
    // `limit` runs (30 when none is asked), newest first, of the commit
    // `head_sha` names (of every commit when it names none).
    const listing = (of: (served: number) => ReadonlyArray<Run>, pages = true) => {
      let served = 0;
      let asked = 0;
      return (async (path: string) => {
        // A read that never stops fails here rather than holding the test.
        if (++asked > 10) throw new Error("asked for more than 10 pages");
        const q = new URL(path, "https://x").searchParams;
        const runs = q.get("head_sha") === sha ? of(served++) : another;
        const limit = Number(q.get("limit") ?? 30);
        const page = pages ? Number(q.get("page") ?? 1) : 1;
        return { workflow_runs: runs.slice((page - 1) * limit, page * limit) };
      }) as ForgejoCall;
    };
    const listed = async (call: ForgejoCall) => {
      const ids = (await forgejoApi(".", call).runs(sha)).map((r) => r.index_in_repo);
      expect(ids).toHaveLength(new Set(ids).size);
      return ids;
    };

    it("past Forgejo's page of 50, though a run made meanwhile moves the list down a place", async () => {
      // A run of the commit is made once the first page was read.
      const ids = await listed(listing((served) => (served === 0 ? older : [run(1001), ...older])));
      expect(ids).toEqual(expect.arrayContaining(older.map((r) => r.index_in_repo)));
      expect(ids.filter((n) => n < 2000)).toHaveLength(ids.length);
    });

    it("from a server that answers every page with the first", async () => {
      const ids = await listed(listing(() => older, false));
      expect(ids).toEqual(older.slice(0, 50).map((r) => r.index_in_repo));
    });
  });

  it("lists every context's status of a commit past the 30 Forgejo answers unasked, each once", async () => {
    const sha = "b".repeat(40);
    const contexts = Array.from({ length: 61 }, (_, i) => ({
      context: `job ${i}`,
      status: "success",
      target_url: "https://forgejo.example/run/1",
      description: "",
    }));
    let asked = 0;
    // Hand-written, modeled on Forgejo's commits/{ref}/status, read live on
    // 2026-12-15: one page of at most `limit` contexts (30 when none is asked).
    const call = (async (path: string) => {
      if (++asked > 10) throw new Error("asked for more than 10 pages");
      const url = new URL(path, "https://x");
      expect(url.pathname).toBe(`/commits/${sha}/status`);
      const limit = Number(url.searchParams.get("limit") ?? 30);
      const page = Number(url.searchParams.get("page") ?? 1);
      return { statuses: contexts.slice((page - 1) * limit, page * limit) };
    }) as ForgejoCall;
    const got = (await forgejoApi(".", call).statuses(sha)).map((s) => s.context);
    expect(got).toEqual(contexts.map((s) => s.context));
  });
});
