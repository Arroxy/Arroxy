// Waits for Forgejo CI's verdict on a pushed commit: the one way agents wait
// for CI, so none writes a polling loop of its own.
//
//   node scripts/ci-wait.ts [<rev>] [--workflow <file>]
//   pnpm ci-wait                 HEAD's gate run (check.yml)
//
// Run it in the background: it ends once the run does, printing each job's
// result as it lands and the run's link last; under a failed or cancelled
// verdict, each failed job's failing tests and assertion lines, which the job
// recorded (scripts/ci-gate.ts).  Exit 0: the run passed.
// Exit 1: it failed or was cancelled.  Exit 2: no verdict, because no run
// started for the commit within 3 minutes (not pushed?), the API kept failing
// for 30 minutes in a row (an outage: Forgejo or its host restarting) or
// refused the token, or the run went on for 80 minutes with a job running
// throughout (a hung job, `DEADLINE_MS`), or for 6 hours with none (no runner took it up,
// before its first job or between jobs: a busy pool is waited for, not
// failed).  Time Forgejo was out of reach counts toward none of these.
//
// The verdict is the run's status, never the commit status: a cancelled job
// leaves its commit status at "pending" for good.  A commit pushed to two
// branches has a run per push; the newest one decides.  A work branch's push
// runs nothing, nor does `next`'s; the landing stack's on `queue` runs Linux
// and Windows, and a dispatched one whatever its `system` input asks (macOS alone, for the release gate), so for landing
// only a run on `queue` counts (each run's branch is its `prettyref`).  The API's address
// and token come from the `forgejo` remote and git's credential helper, the
// ones `git push` uses; the token is never printed.

import { execFileSync } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import { jobOfReport } from "./ci-gate.ts";
import { commitRuns, commitStatuses } from "./forgejo-pages.ts";
import type { PushedRun } from "./headroom-history.ts";
import { git } from "./git.ts";

/** A workflow run as `GET /repos/{owner}/{repo}/actions/runs` lists it. */
export interface Run {
  readonly id: number;
  readonly index_in_repo: number;
  readonly status: string;
  readonly workflow_id: string;
  readonly html_url: string;
  /** The branch pushed or dispatched, as Forgejo shortens its ref: `queue`, not `refs/heads/queue`. */
  readonly prettyref: string;
  /** What started it: `push`, or `workflow_dispatch` for a run started by hand or by the gate. */
  readonly trigger_event: string;
  /**
   * When its first job started; the epoch while no job has (Forgejo's
   * `started`).  It stays set while later jobs wait, so it says nothing of
   * whether a job runs now (`isRunning`).
   */
  readonly started?: string;
}

/** A job as `GET /repos/{owner}/{repo}/actions/tasks` lists it. */
export interface Job {
  readonly name: string;
  readonly run_number: number;
  readonly status: string;
}

/** A job not over yet as `GET /repos/{owner}/{repo}/actions/runners/jobs` lists it: it names no run. */
export interface OpenJob {
  readonly name: string;
  /** The labels a runner needs to take it. */
  readonly runs_on: ReadonlyArray<string> | null;
  /** `waiting` for a runner, `blocked` by a job before it, or `running`. */
  readonly status: string;
}

/** A commit status as `GET /repos/{owner}/{repo}/commits/{ref}/statuses` lists it. */
export interface Status {
  readonly context: string;
  readonly status: string;
  readonly target_url: string;
  readonly description: string;
}

export type Verdict = "passed" | "failed" | "cancelled" | "running";

/** What a run's status means for whoever waits on it. */
export const verdict = (status: string): Verdict => {
  switch (status) {
    case "success":
    case "skipped":
      return "passed";
    case "failure":
      return "failed";
    case "cancelled":
      return "cancelled";
    default:
      return "running";
  }
};

/** The run that decides: the newest of `workflow`'s runs, if any. */
export const decidingRun = (runs: ReadonlyArray<Run>, workflow: string): Run | undefined =>
  runs
    .filter((r) => r.workflow_id === workflow)
    .reduce<Run | undefined>(
      (newest, r) => (newest === undefined || r.id > newest.id ? r : newest),
      undefined,
    );

/** The API root and repo path a remote URL names, https or ssh. */
export const apiOf = (remote: string): { readonly host: string; readonly api: string } => {
  const m =
    /^https?:\/\/(?:[^@/]+@)?([^/]+)\/(.+?)(?:\.git)?\/?$/.exec(remote) ??
    /^ssh:\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\/(.+?)(?:\.git)?\/?$/.exec(remote) ??
    /^(?:[^@/]+@)?([^/:]+):(.+?)(?:\.git)?\/?$/.exec(remote);
  if (m === null) throw new Error(`can't read a Forgejo repository from the remote ${remote}`);
  return { host: m[1] ?? "", api: `https://${m[1]}/api/v1/repos/${m[2]}` };
};

/** Forgejo refused the call (bad token, no such repo): retrying can't help. */
export class Refused extends Error {}

/** Forgejo didn't answer: no connection, a stalled transfer or a server error. */
export class OutOfReach extends Error {}

const tokenFor = (host: string): string => {
  const out = execFileSync("git", ["credential", "fill"], {
    input: `protocol=https\nhost=${host}\n\n`,
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
  });
  const token = /^password=(.*)$/m.exec(out)?.[1];
  if (token === undefined) throw new Refused(`git has no credential for ${host}`);
  return token;
};

/**
 * Forgejo's API as the scripts use it.  Each call throws `OutOfReach` when
 * Forgejo didn't answer or answered that it can't now (a server error, a
 * timeout, too many requests, a conflict), which a wait rides out, and
 * `Refused` when it answered no.
 */
export interface Forgejo {
  /** Every run of commit `sha`, of any workflow and branch. */
  readonly runs: (sha: string) => Promise<ReadonlyArray<Run>>;
  /** A page of 50 runs of pushes of any workflow and branch, the newest first, from page 1. */
  readonly pushRuns: (page: number) => Promise<ReadonlyArray<PushedRun>>;
  /** The latest jobs, for printing each one's result during a wait. */
  readonly jobs: () => Promise<ReadonlyArray<Job>>;
  /** Every job of the repository that waits or runs. */
  readonly openJobs: () => Promise<ReadonlyArray<OpenJob>>;
  /**
   * Commit `sha`'s latest status per context, where each gate job records
   * its failures: one per context, so an older run's statuses never crowd
   * out the newest one's.
   */
  readonly statuses: (sha: string) => Promise<ReadonlyArray<Status>>;
  /** Starts `workflow` on `branch`'s tip with `inputs`, as its Run workflow button does. */
  readonly dispatch: (
    workflow: string,
    branch: string,
    inputs?: Readonly<Record<string, string>>,
  ) => Promise<void>;
}

/**
 * One call to the API of the repository the `forgejo` remote in `cwd`
 * names, with the credentials `git push` uses: `path` is below the
 * repository's API root (`/actions/runs`), or a whole URL on the same host
 * (an attachment's download link).  It answers the parsed JSON (`raw`: the
 * response itself), `undefined` for 204, and throws `OutOfReach` when
 * Forgejo didn't answer or can't now (a server error, a timeout, too many
 * requests, a conflict) and `Refused` when it answered no, or the remote,
 * the repository or the credential is missing.
 */
export type ForgejoCall = {
  <T>(path: string, init?: RequestInit): Promise<T | undefined>;
  (path: string, init: RequestInit & { readonly raw: true }): Promise<Response>;
};

export const forgejoCall = (cwd: string): ForgejoCall => {
  let conn: { readonly api: string; readonly token: string } | undefined;
  const connect = (): { readonly api: string; readonly token: string } => {
    try {
      const { host, api } = apiOf(git(["remote", "get-url", "forgejo"], cwd).trim());
      return { api, token: tokenFor(host) };
    } catch (e) {
      if (e instanceof Refused) throw e;
      throw new Refused((e as Error).message.trim());
    }
  };
  return (async (path: string, init?: RequestInit & { readonly raw?: true }) => {
    conn ??= connect();
    const url = /^[a-z]+:/.test(path) ? path : `${conn.api}${path}`;
    if (!url.startsWith("https:"))
      throw new Refused(`${url} isn't https: the token goes only there`);
    if (new URL(url).host !== new URL(conn.api).host)
      throw new Refused(`${url} isn't on the forgejo remote's host: its token stays there`);
    let res: Response;
    try {
      res = await fetch(url, {
        ...init,
        headers: {
          Authorization: `token ${conn.token}`,
          Accept: "application/json",
          "Content-Type": "application/json",
        },
      });
    } catch (e) {
      throw new OutOfReach(`Forgejo didn't answer: ${(e as Error).message}`);
    }
    if (res.status >= 500 || [408, 409, 429].includes(res.status))
      throw new OutOfReach(`Forgejo answered ${res.status} for ${path}`);
    if (!res.ok) throw new Refused(`Forgejo answered ${res.status} for ${path}`);
    if (init?.raw === true) return res;
    return res.status === 204 ? undefined : await res.json();
  }) as ForgejoCall;
};

/** The API of the repository the `forgejo` remote in `cwd` names (`forgejoCall`), or `call`'s. */
export const forgejoApi = (cwd: string, call: ForgejoCall = forgejoCall(cwd)): Forgejo => {
  return {
    runs: (sha) =>
      commitRuns(
        sha,
        async (path) =>
          (await call<{ workflow_runs: ReadonlyArray<Run> | null }>(path))?.workflow_runs,
      ),
    pushRuns: async (page) =>
      (
        await call<{ workflow_runs: ReadonlyArray<PushedRun> | null }>(
          `/actions/runs?event=push&limit=50&page=${page}`,
        )
      )?.workflow_runs ?? [],
    jobs: async () =>
      (await call<{ workflow_runs: ReadonlyArray<Job> | null }>("/actions/tasks?limit=50"))
        ?.workflow_runs ?? [],
    openJobs: async () =>
      (await call<ReadonlyArray<OpenJob> | null>("/actions/runners/jobs")) ?? [],
    statuses: (sha) =>
      commitStatuses(
        sha,
        async (path) => (await call<{ statuses: ReadonlyArray<Status> | null }>(path))?.statuses,
      ),
    dispatch: async (workflow, branch, inputs) => {
      await call(`/actions/workflows/${workflow}/dispatches`, {
        method: "POST",
        body: JSON.stringify({ ref: branch, ...(inputs === undefined ? {} : { inputs }) }),
      });
    },
  };
};

/** What each failed job of `run` recorded (scripts/ci-gate.ts), as lines to print; empty when none did. */
export const failuresOf = (run: Run, statuses: ReadonlyArray<Status>): ReadonlyArray<string> =>
  statuses
    .filter(
      (s) =>
        s.target_url === run.html_url &&
        s.status === "failure" &&
        jobOfReport(s.context) !== undefined,
    )
    .flatMap((s) => [
      `${jobOfReport(s.context)} failed:`,
      ...s.description.split("\n").map((l) => `  ${l}`),
    ]);

export const POLL_MS = 15_000;
export const NO_RUN_MS = 3 * 60_000;
/**
 * How long a run may go on with a job running throughout, timed from when it
 * last went from no job running to one: longer means a job hung.  It is above
 * the longest job limit in check.yml (70 minutes, the screens jobs'), so jobs
 * that run side by side, each to its own limit, fail with their evidence
 * rather than read as hung.  A job that starts while another still runs
 * doesn't start the clock again, so jobs one runner takes one after another
 * share it.
 */
export const DEADLINE_MS = 80 * 60_000;
/**
 * How long a run may go on with no job running, waiting for a runner before
 * its first job or between jobs: a busy pool is waiting, so this is long.
 */
export const NO_RUNNER_MS = 6 * 60 * 60_000;

/**
 * Whether a job of `run` is running now.  Forgejo says "waiting" for a run
 * whose next jobs wait for a runner, even after earlier ones ran.
 */
export const isRunning = (run: Run): boolean => run.status === "running";
/** How long a wait rides out Forgejo out of reach before it gives up. */
export const OUTAGE_MS = 30 * 60_000;

/**
 * Forgejo out of reach, as one wait sees it: a failed call starts an outage
 * or goes on with it, an answer ends it.  `failed` says whether the outage
 * has now lasted `OUTAGE_MS`; `lost` is the time outages took so far, which
 * the wait's other limits leave out.
 */
export const outageClock = (now: () => number) => {
  let since: number | undefined;
  let lost = 0;
  return {
    down: (): boolean => since !== undefined,
    failed: (): boolean => {
      since ??= now();
      return now() - since >= OUTAGE_MS;
    },
    answered: (): void => {
      if (since !== undefined) lost += now() - since;
      since = undefined;
    },
    lost: (): number => lost + (since === undefined ? 0 : now() - since),
  };
};

/** What the wait reads and where it writes: Forgejo, the clock, the terminal. */
export interface Deps {
  /** `workflow_runs` of the commit's runs, or of its jobs; null is none. */
  readonly runs: () => Promise<ReadonlyArray<Run> | null>;
  readonly jobs: () => Promise<ReadonlyArray<Job> | null>;
  /** The commit's latest status per context, where each gate job records its failures. */
  readonly statuses: () => Promise<ReadonlyArray<Status> | null>;
  readonly now: () => number;
  readonly sleep: (ms: number) => Promise<void>;
  readonly out: (line: string) => void;
  readonly err: (line: string) => void;
}

/**
 * Polls until `workflow`'s deciding run for `sha` ends, and returns the exit
 * code the header promises.
 * Always returns: a run that never shows, an outage past `OUTAGE_MS`, a run
 * that outlives the deadline and one no runner picks up each end it with 2.
 */
export const waitForVerdict = async (workflow: string, sha: string, d: Deps): Promise<number> => {
  d.out(`waiting for ${workflow} on ${sha.slice(0, 10)}`);
  const start = d.now();
  const seen = new Map<string, string>();
  const outage = outageClock(d.now);
  // The wait's own time: outages left out.
  const waited = () => d.now() - start - outage.lost();
  // Since when, on `waited`'s clock, the deciding run has been seen with a
  // job running, or with none.
  let stretch: { run: number; running: boolean; since: number } | undefined;
  for (;;) {
    try {
      const run = decidingRun((await d.runs()) ?? [], workflow);
      if (run !== undefined) {
        const running = isRunning(run);
        if (stretch?.run !== run.id || stretch.running !== running)
          stretch = { run: run.id, running, since: waited() };
        for (const job of (await d.jobs()) ?? []) {
          if (job.run_number !== run.index_in_repo || seen.get(job.name) === job.status) continue;
          seen.set(job.name, job.status);
          d.out(`  ${job.name}: ${job.status}`);
        }
        const v = verdict(run.status);
        if (v !== "running") {
          // A run cancelled after a job failed, such as one the queue
          // stopped, still shows what failed.
          if (v !== "passed") await printFailures(run, v, d);
          d.out(`CI ${v}: ${run.html_url}`);
          return v === "passed" ? 0 : 1;
        }
      } else if (waited() > NO_RUN_MS) {
        d.err(`no ${workflow} run for ${sha.slice(0, 10)}: was it pushed to forgejo?`);
        return 2;
      }
      outage.answered();
    } catch (e) {
      if (e instanceof Refused || outage.failed()) {
        d.err(`no verdict: ${(e as Error).message}`);
        return 2;
      }
    }
    if (stretch?.running && waited() - stretch.since > DEADLINE_MS) {
      d.err(
        `no verdict: the run had a job running for ${DEADLINE_MS / 60_000} minutes without a break`,
      );
      return 2;
    }
    if (stretch?.running === false && waited() - stretch.since > NO_RUNNER_MS) {
      d.err(`no verdict: no runner picked up the run in ${NO_RUNNER_MS / 3_600_000} hours`);
      return 2;
    }
    await d.sleep(POLL_MS);
  }
};

/**
 * Each failed job's own record of what failed in `run`; with none, where to
 * look if it failed, and nothing if it was cancelled.
 */
const printFailures = async (run: Run, v: Verdict, d: Deps): Promise<void> => {
  let lines: ReadonlyArray<string> = [];
  try {
    lines = failuresOf(run, (await d.statuses()) ?? []);
  } catch {
    // The verdict stands without the details.
  }
  if (lines.length === 0 && v === "failed")
    lines = ["no job recorded its failures: read the run's log"];
  for (const line of lines) d.out(line);
};

/** Forgejo's answers for `sha`, read with the credentials `git push` uses. */
export const forgejoDeps = (sha: string, cwd = process.cwd()): Deps => {
  const api = forgejoApi(cwd);
  return {
    runs: () => api.runs(sha),
    statuses: () => api.statuses(sha),
    jobs: () => api.jobs(),
    now: Date.now,
    sleep: (ms) => sleep(ms),
    out: (line) => console.log(line),
    err: (line) => console.error(line),
  };
};

const main = async (): Promise<number> => {
  const { values, positionals } = parseArgs({
    options: { workflow: { type: "string", default: "check.yml" } },
    allowPositionals: true,
  });
  const workflow = values.workflow;
  if (positionals.length > 1) throw new Error("usage: pnpm ci-wait [<rev>] [--workflow <file>]");
  const rev = positionals[0] ?? "HEAD";
  let sha: string;
  try {
    sha = git(["rev-parse", "--verify", "--quiet", `${rev}^{commit}`]).trim();
  } catch {
    throw new Error(`no commit ${rev} here: git fetch forgejo, then try again`);
  }
  return waitForVerdict(workflow, sha, forgejoDeps(sha));
};

if (import.meta.main) {
  main().then(
    (code) => process.exit(code),
    (e: unknown) => {
      console.error((e as Error).message);
      process.exit(2);
    },
  );
}
