import { describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ALONE_SLOW,
  aloneCommand,
  failureSummary,
  passedRun,
  reportCommand,
  authoredTests,
  type Stack,
  slowBefore,
  stackFiles,
} from "./ci-gate.ts";
import { decodeSeen, encodeSeen, HEADROOM_FAILED, overLimit, runConfig } from "./headroom.ts";
import {
  apiOf,
  decidingRun,
  type Deps,
  forgejoDeps,
  Refused,
  type Run,
  type Status,
  waitForVerdict,
  forgejoApi,
  type ForgejoCall,
} from "./ci-wait.ts";
import { git } from "./git.ts";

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
  it.each([
    ["success", 0],
    ["skipped", 0],
    ["failure", 1],
    // A cancelled job's commit status stays "pending"; its run must still end the wait.
    ["cancelled", 1],
  ])("a run that ends %s exits %i once it ends", async (status, code) => {
    const r = await waitOn((n) => [run(315, n < 2 ? "running" : status)]);
    expect(r).toMatchObject({ code, polls: 3 });
  });

  it("a commit with no run gives up with 2 after 3 minutes, saying it may not be pushed", async () => {
    const r = await waitOn(() => null);
    expect(r.code).toBe(2);
    expect(r.minutes).toBeGreaterThan(3);
    expect(r.minutes).toBeLessThan(4);
    expect(r.errors.join("\n")).toMatch(/pushed/);
  });

  it("a run still going an hour after a runner took it up gives 2, saying so", async () => {
    const r = await waitOn(() => [run(315, "running")]);
    expect(r.code).toBe(2);
    expect(r.minutes).toBeGreaterThan(60);
    expect(r.minutes).toBeLessThan(61);
    expect(r.errors.join("\n")).toMatch(/still going 60 minutes after a runner last took it up/);
  });

  it("a run waiting for a runner is waited for: the hour counts from when a runner takes it up", async () => {
    // Waiting 5.5 hours, then going 59 minutes: past the 6-hour bound, which a started run no longer has.
    const r = await waitOn((n) => {
      const at = (n * 15_000) / MINUTE;
      if (at < 330) return [run(315, "waiting")];
      return [run(315, at < 389 ? "running" : "success")];
    });
    expect(r.code).toBe(0);
  });

  it("a run waiting for runners between jobs is waited for: the hour counts while a job runs", async () => {
    // Its first jobs run 30 minutes, its next ones wait 90 for a runner, then
    // run 50: 80 minutes running in all, never an hour at a stretch.  While
    // they wait, Forgejo keeps `started` set, as it did on 2026-11-20 for
    // runs 2268-2270 (status "waiting", started 12:34 UTC, their plan done).
    const between = { ...run(315, "waiting"), started: "2026-11-18T05:05:56Z" };
    const r = await waitOn((n) => {
      const at = (n * 15_000) / MINUTE;
      if (at < 30) return [run(315, "running")];
      if (at < 120) return [between];
      return [run(315, at < 170 ? "running" : "success")];
    });
    expect(r.code).toBe(0);
  });

  it("a newer run of the commit gets an hour of its own", async () => {
    // The first run goes 50 minutes, then a newer one of the same commit 50 more.
    const r = await waitOn((n) => {
      const at = (n * 15_000) / MINUTE;
      if (at < 50) return [run(315, "running")];
      return [run(315, "cancelled"), run(316, at < 100 ? "running" : "success")];
    });
    expect(r.code).toBe(0);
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

  it("an API that keeps failing for 30 minutes gives 2; one that recovers sooner doesn't", async () => {
    const down = await waitOn(() => {
      throw new Error("Forgejo answered 502");
    });
    expect(down.code).toBe(2);
    expect(down.minutes).toBeGreaterThanOrEqual(30);
    expect(down.minutes).toBeLessThan(31);
    // Failing every other poll for 40 minutes is never 30 minutes in a row.
    const flaky = await waitOn((n) => {
      if (n * 15_000 < 40 * MINUTE) {
        if (n % 2 === 0) throw new Error("Forgejo answered 502");
        return [run(315, "running")];
      }
      return [run(315, "success")];
    });
    expect(flaky.code).toBe(0);
  });

  it.each([
    // Running until minute 80, Forgejo out of reach from 55 to 75.
    ["the hour", [{ from: 55, to: 75 }], 0, 80],
    // Out of reach from the push until minute 10, the run showing at 12.
    ["the 3 minutes a run has to show", [{ from: 0, to: 10 }], 12, 30],
  ])("time Forgejo was out of reach doesn't count toward %s", async (_n, down, shows, done) => {
    const r = await waitOn((n) => {
      const at = (n * 15_000) / MINUTE;
      if (down.some((o) => at >= o.from && at < o.to)) throw new Error("fetch failed");
      if (at < shows) return null;
      return [run(315, at < done ? "running" : "success")];
    });
    expect(r.code).toBe(0);
  });

  it("a refused token ends the wait at once with 2", async () => {
    const r = await waitOn(() => {
      throw new Refused("Forgejo answered 401");
    });
    expect(r).toMatchObject({ code: 2, polls: 1 });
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

  it("the newest gate run decides, not an older push's or another workflow's", () => {
    const runs = [run(314, "success"), run(316, "running", "manual.yml"), run(315, "failure")];
    expect(decidingRun(runs, "check.yml")?.id).toBe(315);
    expect(decidingRun([run(316, "running", "manual.yml")], "check.yml")).toBeUndefined();
  });

  it.each([
    "https://forgejo.example/antonio/arroxy.git",
    "ssh://git@forgejo.example:2222/antonio/arroxy.git",
    "git@forgejo.example:antonio/arroxy.git",
  ])("reads the API's address from the remote %s", (remote) => {
    expect(apiOf(remote)).toEqual({
      host: "forgejo.example",
      api: "https://forgejo.example/api/v1/repos/antonio/arroxy",
    });
  });

  it.each([
    ["failed", "failure"],
    // As the queue cancels a run once one of its jobs failed.
    ["cancelled", "cancelled"],
  ])(
    "a %s run prints each failed job's recorded failures, not another run's or a passing job's",
    async (_, ended) => {
      // Statuses as scripts/ci-gate.ts records them; hand-written.
      const status = (
        context: string,
        state: string,
        url: number,
        description: string,
      ): Status => ({
        context,
        status: state,
        target_url: `https://forgejo.example/antonio/arroxy/actions/runs/${url}`,
        description,
      });
      const r = await waitOn(
        () => [run(315, ended)],
        [
          status(
            "failures / windows",
            "failure",
            313,
            "FAIL a > b\n  AssertionError: expected 2 to be 3",
          ),
          status("failures / docker", "success", 313, "none"),
          status("failures / windows", "failure", 312, "FAIL an older run's test"),
          status("/ check (windows, 15) (push)", "failure", 313, "Failing after 3m"),
        ],
      );
      expect(r.code).toBe(1);
      expect(r.out).toContain(
        "windows failed:\n  FAIL a > b\n    AssertionError: expected 2 to be 3",
      );
      expect(r.out).not.toMatch(/older run|docker failed|Failing after/);
    },
  );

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
  // their limit, two in sites.test.ts's file and land-queue.test.ts's; the
  // Forgejo is a hand-written stand-in that records the statuses posted.
  const log = readFileSync(new URL("fixtures/vitest-windows-suite.log", import.meta.url), "utf8");
  const windowsSuite = "windows suite";
  const sites = "packages/core/test/sites.test.ts";

  interface Posted {
    readonly state: string;
    readonly context: string;
    readonly description: string;
  }

  // The log's slowest test of sites.test.ts, which the stack authored below.
  const sitesTest = `${sites} > a gone own probe's signed-in retry waits as pacing when the account's hourly allowance is used up`;
  const stackOf =
    (authored: ReadonlyArray<string>, ...slow: ReadonlyArray<string>) =>
    async () =>
      ({ authored: new Set(authored), slow: new Set(slow) }) satisfies Stack;
  const reported = async ({
    stack = stackOf([]),
    earlier = [],
    ref = "queue",
    jobStatus = "success",
    logText = `${log}\n Test Files  5 passed (5)\n`,
    postStatus = 201,
    event = "push",
    sha = "abc123",
    job = windowsSuite,
    logName = "check",
  }: {
    stack?: (flagged: ReadonlyArray<string>) => Promise<Stack>;
    /** The queue runs before this one, newest first, and what each recorded as past 40%. */
    earlier?: ReadonlyArray<{ sha: string; seen?: string; index?: number }>;
    ref?: string;
    jobStatus?: string;
    logText?: string;
    postStatus?: number;
    event?: string;
    /** The commit under test. */
    sha?: string;
    /** The job reporting, and the name of the log its tests ran in. */
    job?: string;
    logName?: string;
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
        const url = new URL(req.url ?? "", "http://x");
        if (url.pathname.endsWith("/actions/runs"))
          return void res.writeHead(200).end(
            JSON.stringify({
              workflow_runs:
                url.searchParams.get("page") === "1"
                  ? earlier.map((e, i) => ({
                      prettyref: "queue",
                      workflow_id: "check.yml",
                      index_in_repo: e.index ?? 1990 - i,
                      commit_sha: e.sha,
                    }))
                  : [],
            }),
          );
        const sha = /commits\/([^/]+)\/status/.exec(url.pathname)?.[1];
        if (sha !== undefined) {
          const seen = earlier.find((e) => e.sha === sha)?.seen;
          return void res.writeHead(200).end(
            JSON.stringify({
              statuses:
                seen === undefined
                  ? []
                  : [{ context: `headroom seen / ${job}`, status: "success", description: seen }],
            }),
          );
        }
        res.writeHead(404).end("{}");
      });
    });
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    const saved = { ...process.env };
    try {
      writeFileSync(join(dir, `${logName}.passed.log`), logText);
      const address = server.address();
      Object.assign(process.env, {
        GITHUB_SERVER_URL: `http://127.0.0.1:${typeof address === "object" ? address?.port : 0}`,
        GITHUB_REPOSITORY: "o/r",
        GITHUB_TOKEN: "t",
        GITHUB_SHA: sha,
        GITHUB_REF_NAME: ref,
        GITHUB_EVENT_NAME: event,
        GITHUB_RUN_NUMBER: "2000",
        JOB_NAME: job,
        JOB_STATUS: jobStatus,
      });
      const code = await reportCommand([join(dir, `${logName}.log`)], stack);
      return { code, posted };
    } finally {
      for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
      Object.assign(process.env, saved);
      await new Promise((ok) => server.close(ok));
      rmSync(dir, { recursive: true, force: true });
    }
  };

  it("a queue run records the tests it saw past 40% of their limit on its commit, whatever the stack changed, and no other run does", async () => {
    const queue = await reported();
    expect(queue.code).toBe(0);
    const seen = queue.posted.find((p) => p.context === "headroom seen / windows suite");
    expect(decodeSeen(seen?.description ?? "")?.size).toBe(4);
    const next = await reported({ ref: "next" });
    expect(next.posted.map((p) => p.context)).not.toContain("headroom seen / windows suite");
  });

  it("fails its job for a test past 40% of its limit that the stack authored, and says which, and only which, in the job's report", async () => {
    const run = await reported({ stack: stackOf([sitesTest]) });
    expect(run.code).toBe(1);
    const failure = run.posted.find((p) => p.state === "failure");
    expect(failure?.context).toBe("failures / windows suite");
    expect(failure?.description.split("\n")[0]).toBe(HEADROOM_FAILED);
    expect(failure?.description).toContain("sites.test.ts");
    expect(failure?.description).not.toContain("land-queue.test.ts");
  });

  it("tells a slow test of the black-box suite's Electron pass, in the Linux journeys job, from one of its plain Node pass, in the job's status and its report", async () => {
    const stack = stackOf([sitesTest]);
    const electron = await reported({ job: "linux journeys", logName: "electron", stack });
    const node = await reported({ job: "linux journeys", logName: "tools", stack });

    const reportOf = (r: typeof electron) => r.posted.find((p) => p.state === "failure");
    expect(reportOf(electron)?.description).toContain(" on Electron: ");
    expect(reportOf(node)?.description).not.toContain("Electron");
    const status = (r: typeof electron) =>
      r.posted.find((p) => p.context === "headroom / linux journeys")?.description;
    expect(status(electron)).toContain("4.2 s of 5 s on Electron: ");
    expect(status(node)).toContain("4.2 s of 5 s: ");
  });

  it("passes a job whose slow tests the stack didn't author, in a file it changed or not: they are slow with or without the stack", async () => {
    const run = await reported({
      stack: stackOf([`${sites} > a test of the file nobody here wrote`]),
    });
    expect(run.code).toBe(0);
    expect(run.posted.filter((p) => p.state === "failure")).toEqual([]);
  });

  it("passes, blaming no test, when what the stack wrote can't be read", async () => {
    const run = await reported({
      stack: () => Promise.reject(new Error("no next to compare with")),
    });
    expect(run.code).toBe(0);
  });

  // A hand-made history: `landed` commits ending in the base, and one commit
  // of a stack that never landed, as a stack holding an ejected branch was.
  const history = () => {
    const dir = mkdtempSync(join(tmpdir(), "ci-gate-history-"));
    const at = (...args: ReadonlyArray<string>) => git(args, dir).trim();
    const commit = (n: string) => {
      writeFileSync(join(dir, "f"), n);
      at("add", ".");
      at("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", n);
      return at("rev-parse", "HEAD");
    };
    git(["init", "-q", "-b", "next", dir]);
    const landed = ["a", "b", "c", "d", "e", "f", "g"].map(commit);
    const base = landed.at(-1) ?? "";
    at("checkout", "-q", "-b", "ejected", landed[0] ?? "");
    const ejected = commit("ejected");
    return { dir, landed, base, ejected };
  };
  const slowSites = async () => {
    const flagged = overLimit([log], (await runConfig()).limits);
    return {
      seenSites: encodeSeen(
        flagged.filter((f) => f.test === sitesTest),
        3000,
      ),
      other: encodeSeen(
        flagged.filter((f) => f.test !== sitesTest),
        3000,
      ),
    };
  };
  const blamesSites = (run: { posted: ReadonlyArray<{ state: string; description: string }> }) =>
    run.posted.find((p) => p.state === "failure")?.description.includes("sites.test.ts");

  it("blames no test one of the job's latest 5 queue runs of what landed recorded as past 40%, and blames the others", async () => {
    const { dir, landed, base } = history();
    try {
      const stack = async (flagged: ReadonlyArray<string>) => ({
        authored: new Set(flagged),
        slow: await slowBefore(base, dir),
      });
      const { seenSites, other } = await slowSites();
      const runs = (...seen: ReadonlyArray<string | undefined>) =>
        seen.map((s, i) => ({ sha: landed[i] ?? "", ...(s === undefined ? {} : { seen: s }) }));
      // Four recorded runs back, with one that recorded nothing between: inside the 5.
      const inside = await reported({
        stack,
        earlier: runs(other, undefined, other, other, seenSites),
      });
      expect(inside.code).toBe(0);
      // The run is judged by the 5 latest recorded, a 6th back counts for nothing.
      const six = await reported({
        stack,
        earlier: runs(other, other, other, other, other, seenSites),
      });
      expect(blamesSites(six)).toBe(true);
      // A run numbered after this one, or this commit's own, is no earlier run.
      const later = await reported({
        stack,
        sha: landed[1] ?? "",
        earlier: [
          { sha: landed[0] ?? "", seen: seenSites, index: 2001 },
          { sha: landed[1] ?? "", seen: seenSites },
        ],
      });
      expect(blamesSites(later)).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("counts no run of a stack that never landed, such as one that held the branch itself before it was ejected, and no commit git doesn't know", async () => {
    const { dir, base, ejected } = history();
    try {
      const stack = async (flagged: ReadonlyArray<string>) => ({
        authored: new Set(flagged),
        slow: await slowBefore(base, dir),
      });
      const { seenSites } = await slowSites();
      const run = await reported({
        stack,
        earlier: [
          { sha: ejected, seen: seenSites },
          { sha: "0".repeat(40), seen: seenSites },
        ],
      });
      expect(blamesSites(run)).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("asks for the stack only when a test is past 40%, since reading it fetches next's history", async () => {
    let asked = 0;
    const quiet = await reported({
      logText: "no vitest here\n",
      stack: async () => {
        asked++;
        return stackOf([sitesTest])();
      },
    });
    expect(quiet.code).toBe(0);
    expect(asked).toBe(0);
  });

  it("keeps a red job's own failures in its report, where a slow test of the stack would otherwise replace them", async () => {
    const red = await reported({ stack: stackOf([sitesTest]), jobStatus: "failure" });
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

  it("still fails its job for such a test when Forgejo refuses every status it posts", async () => {
    const refused = await reported({ stack: stackOf([sitesTest]), postStatus: 500 });
    expect(refused.code).toBe(1);
  });
});

describe("ci-gate's alone verb", () => {
  // The captured log of the report verb's tests, whose tests past 40% fail it.
  const log = readFileSync(new URL("fixtures/vitest-windows-suite.log", import.meta.url), "utf8");
  const alone = async (text: string, tests?: ReadonlyArray<string>) => {
    const dir = mkdtempSync(join(tmpdir(), "ci-gate-alone-"));
    const saved = console.error;
    const said: Array<string> = [];
    console.error = (m: string) => void said.push(m);
    const was = process.env["TESTS"];
    if (tests !== undefined) process.env["TESTS"] = JSON.stringify(tests);
    try {
      writeFileSync(join(dir, "test.log"), text);
      return { code: await aloneCommand([join(dir, "test.log")]), said: said.join("\n") };
    } finally {
      console.error = saved;
      if (was === undefined) delete process.env["TESTS"];
      else process.env["TESTS"] = was;
      rmSync(dir, { recursive: true, force: true });
    }
  };

  const sitesTest =
    "packages/core/test/sites.test.ts > a gone own probe's signed-in retry waits as pacing when the account's hourly allowance is used up";

  it("fails when a test of a run alone is past 40% of its limit, naming it, and passes when none is", async () => {
    const slow = await alone(`${log}\n Test Files  5 passed (5)\n`);
    expect(slow.code).toBe(1);
    expect(slow.said).toContain(ALONE_SLOW);
    expect(slow.said).toContain("sites.test.ts");
    const quick = " ✓ in process  scripts/a.test.ts (1 tests) 31ms\n\n Test Files  1 passed (1)\n";
    expect((await alone(quick)).code).toBe(0);
  });

  it("judges only the tests it was asked about, so another slow test of the file never fails it", async () => {
    const run = `${log}\n Test Files  5 passed (5)\n`;
    const other = await alone(run, ["scripts/land-queue.test.ts > not slow here"]);
    expect(other.code).toBe(0);
    const asked = await alone(run, [sitesTest]);
    expect(asked.code).toBe(1);
    expect(asked.said).toContain("sites.test.ts");
    expect(asked.said).not.toContain("land-queue.test.ts");
  });

  it("fails when the tests it was asked about are not a JSON list of names, rather than reading nothing as fast", async () => {
    const run = `${log}\n Test Files  5 passed (5)\n`;
    await expect(alone(run, "abc" as unknown as ReadonlyArray<string>)).rejects.toThrow(
      "not a JSON list",
    );
  });

  it("fails a run that printed no vitest result, since nothing ran is not fast", async () => {
    const none = await alone("No test files found, exiting with code 1\n");
    expect(none.code).toBe(1);
    expect(none.said).toContain("nothing ran");
  });
});

describe("ci-gate's authoredTests", () => {
  // A hand-made repo: a test file with two tests at the base, then a branch
  // that adds a test, retitles one and edits another's body.
  it("are the flagged tests whose title the branch added or whose file gained it, not the other tests of a file it changed, nor a test its file doesn't spell", () => {
    const dir = mkdtempSync(join(tmpdir(), "ci-gate-authored-"));
    const at = (...args: ReadonlyArray<string>) => git(args, dir).trim();
    const commit = (files: Readonly<Record<string, string>>) => {
      for (const [f, text] of Object.entries(files)) writeFileSync(join(dir, f), text);
      at("add", ".");
      at("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "c");
      return at("rev-parse", "HEAD");
    };
    try {
      git(["init", "-q", "-b", "next", dir]);
      const base = commit({
        "a.test.ts":
          'it("old slow", () => {});\nit("body edited", () => {\n  one();\n});\nit.each(rows)("row %s", () => {});\nit("pauses a task", () => {});\n',
        "other.test.ts": 'it("untouched file", () => {});\n',
      });
      commit({
        "a.test.ts":
          'it("old slow", () => {});\nit("body edited", () => {\n  two();\n});\nit.each(rows)("row %s", () => {});\nit("new \\"slow\\"", () => {});\nit("pauses a task and resumes it", () => {});\n',
        "new.test.ts": 'it("in a new file", () => {});\nit.each(rows)("row %s", () => {});\n',
      });
      const tests = [
        "a.test.ts > old slow",
        "a.test.ts > body edited",
        'a.test.ts > new "slow"',
        "a.test.ts > row 1",
        "a.test.ts > pauses a task",
        "new.test.ts > in a new file",
        "new.test.ts > row 1",
        "other.test.ts > untouched file",
      ];
      expect([...authoredTests(tests, base, dir)].sort()).toEqual(
        ['a.test.ts > new "slow"', "new.test.ts > in a new file", "new.test.ts > row 1"].sort(),
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("leave out a test whose title another test file had at the base, which the branch only moved, and keep the ones whose titles are new", () => {
    const dir = mkdtempSync(join(tmpdir(), "ci-gate-moved-"));
    const at = (...args: ReadonlyArray<string>) => git(args, dir).trim();
    const commit = (files: Readonly<Record<string, string>>) => {
      for (const [f, text] of Object.entries(files)) writeFileSync(join(dir, f), text);
      at("add", ".");
      at("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "c");
      return at("rev-parse", "HEAD");
    };
    try {
      git(["init", "-q", "-b", "next", dir]);
      const base = commit({
        "big.test.ts": 'it("moved out", () => {});\nit("stays", () => {});\n',
      });
      // big.test.ts loses one test to moved.test.ts and gains one of its own.
      commit({
        "big.test.ts": 'it("stays", () => {});\nit("written here", () => {});\n',
        "moved.test.ts": 'it("moved out", () => {});\nit("written there", () => {});\n',
      });
      const tests = [
        "moved.test.ts > moved out",
        "moved.test.ts > written there",
        "big.test.ts > stays",
        "big.test.ts > written here",
      ];
      expect([...authoredTests(tests, base, dir)].sort()).toEqual(
        ["big.test.ts > written here", "moved.test.ts > written there"].sort(),
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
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

  it("on any other branch, are none: a run on next has no branch to blame", async () => {
    expect(await run("next")).toBeUndefined();
  });
});

describe("ci-wait's Forgejo client", () => {
  it("lists a workflow's runs by the workflow, as Forgejo 15 lists none for event=schedule though a timer's run says schedule", async () => {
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
      return q.get("workflow_id") === "screens.yml" && q.get("event") === null
        ? { total_count: 1, workflow_runs: [run] }
        : { total_count: 0, workflow_runs: [] };
    }) as ForgejoCall;
    const runs = await forgejoApi(".", call).workflowRuns("screens.yml");
    expect(runs.map((r) => r.index_in_repo)).toEqual([6185]);
    expect(asked).toHaveLength(1);
  });
});
