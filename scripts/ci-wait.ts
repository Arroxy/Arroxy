// Waits for CI's verdict on a run, Forgejo's or GitHub's: the one way agents
// wait for CI, so none writes a polling loop of its own.
//
//   node scripts/ci-wait.ts [<rev>] [--workflow <file>] [--all]
//   node scripts/ci-wait.ts <a GitHub run's address> [--all]
//   pnpm ci-wait                 HEAD's gate run (check.yml) on Forgejo
//
// Run it in the background: it ends at the run's first failed job, or once
// the run passed, printing each job's result as it lands and the run's link
// last; under a failed or cancelled verdict, each failed job's failing tests
// and assertion lines, and the jobs that haven't ended.  With `--all` it
// waits for those too, for whoever wants every failure together or times the
// run.  Exit 0: the run passed.  Exit 1: a job failed or the run was
// cancelled.  Exit 2: no verdict, because no run started for the commit
// within 3 minutes (not pushed?), the API kept failing for 30 minutes in a
// row (an outage: Forgejo or its host restarting) or refused the token, or
// the run went on for 80 minutes with a job running throughout (a hung job,
// `DEADLINE_MS`), or for 6 hours with none (no runner took it up, before its
// first job or between jobs: a busy pool is waited for, not failed).  Time
// the API was out of reach counts toward none of these.
//
// On Forgejo:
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
import { commitRuns, commitStatuses, type Dated, runTasks } from "./forgejo-pages.ts";
import type { ListedRun } from "./headroom-history.ts";
import { git } from "./git.ts";
import { gitHubRun, gitHubRunAt } from "./github-run.ts";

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
  readonly created: string;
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
  readonly queueRuns: (page: number) => Promise<ReadonlyArray<ListedRun>>;
  /** Every job of `run` a runner took up, one per attempt, newest first, among the newest `JOB_PAGES` pages (`runTasks`). */
  readonly jobs: (run: Run) => Promise<ReadonlyArray<Job>>;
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

/** 500 jobs: far more than are made while one run goes on, and an older run's are only printed. */
const JOB_PAGES = 10;

/** The API of the repository the `forgejo` remote in `cwd` names (`forgejoCall`), or `call`'s. */
export const forgejoApi = (cwd: string, call: ForgejoCall = forgejoCall(cwd)): Forgejo => {
  return {
    runs: (sha) =>
      commitRuns(
        sha,
        async (path) =>
          (await call<{ workflow_runs: ReadonlyArray<Run> | null }>(path))?.workflow_runs,
      ),
    queueRuns: async (page) =>
      (
        await call<{ workflow_runs: ReadonlyArray<ListedRun> | null }>(
          `/actions/runs?ref=refs/heads/queue&workflow_id=check.yml&limit=50&page=${page}`,
        )
      )?.workflow_runs ?? [],
    jobs: (run) =>
      runTasks(
        [run],
        async (path) =>
          (await call<{ workflow_runs: ReadonlyArray<Job & Dated> | null }>(path))?.workflow_runs,
        JOB_PAGES,
      ),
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

/** A run as one look at it finds it. */
export interface Look {
  readonly id: number;
  readonly link: string;
  /** `failed` from the run's first failed job on, while others may still go. */
  readonly verdict: Verdict;
  /** Whether a job of it runs now. */
  readonly running: boolean;
  /** Its jobs so far, with what each is at, for printing. */
  readonly jobs: ReadonlyArray<{ readonly name: string; readonly status: string }>;
}

/**
 * The run a wait watches.  Each call throws `Refused` when the host says no,
 * which ends the wait, and `OutOfReach` when it can't answer now, which the
 * wait rides out.
 */
export interface Watched {
  /** What to say when no run shows in `NO_RUN_MS`. */
  readonly missing: string;
  /** How long the wait pauses between looks. */
  readonly pollMs: number;
  /** The run now; undefined while none shows. */
  readonly look: () => Promise<Look | undefined>;
  /** The jobs of the run last looked at that haven't ended. */
  readonly open: () => Promise<ReadonlyArray<string>>;
  /** What failed in the run last looked at, as lines to print. */
  readonly failures: () => Promise<ReadonlyArray<string>>;
}

/** The wait's clock and terminal. */
export interface Deps {
  readonly now: () => number;
  readonly sleep: (ms: number) => Promise<void>;
  readonly out: (line: string) => void;
  readonly err: (line: string) => void;
}

/**
 * Polls until the run fails a job, is cancelled or passes, or with `all`
 * until every job of it has ended, and returns the exit code the header
 * promises.
 * Always returns: a run that never shows, an outage past `OUTAGE_MS`, a run
 * that outlives the deadline and one no runner picks up each end it, with 2,
 * or with 1 and what failed when the run was red already.
 */
export const waitForVerdict = async (
  w: Watched,
  d: Deps,
  o: { readonly all?: boolean } = {},
): Promise<number> => {
  const start = d.now();
  const seen = new Map<string, string>();
  const outage = outageClock(d.now);
  // The wait's own time: outages left out.
  const waited = () => d.now() - start - outage.lost();
  // Since when, on `waited`'s clock, the run has been seen with a job
  // running, or with none.
  let stretch: { run: number; running: boolean; since: number } | undefined;
  // The run last looked at, and its jobs not ended, while it is red.
  let red: { readonly run: Look; readonly open: ReadonlyArray<string> } | undefined;
  const endRed = async ({ run, open }: NonNullable<typeof red>): Promise<number> => {
    // A run cancelled after a job failed, such as one the queue stopped,
    // still shows what failed.
    await printFailures(w, run.verdict, d);
    if (open.length > 0) d.out(`not ended yet (--all waits for them too): ${open.join("; ")}`);
    d.out(`CI ${run.verdict}: ${run.link}`);
    return 1;
  };
  const giveUp = (why: string): Promise<number> | number => {
    d.err(red === undefined ? `no verdict: ${why}` : `waited no longer for its other jobs: ${why}`);
    return red === undefined ? 2 : endRed(red);
  };
  for (;;) {
    try {
      const run = await w.look();
      red = undefined;
      if (run !== undefined) {
        const { running, verdict: v } = run;
        if (stretch?.run !== run.id || stretch.running !== running)
          stretch = { run: run.id, running, since: waited() };
        for (const job of run.jobs) {
          if (seen.get(job.name) === job.status) continue;
          seen.set(job.name, job.status);
          d.out(`  ${job.name}: ${job.status}`);
        }
        if (v === "passed") {
          d.out(`CI passed: ${run.link}`);
          return 0;
        }
        if (v !== "running") {
          red = { run, open: [] };
          // The names only add to a verdict that is known.
          const open = o.all === true ? await w.open() : await w.open().catch(() => []);
          red = { run, open };
          if (o.all !== true || open.length === 0) return await endRed(red);
        }
      } else if (waited() > NO_RUN_MS) {
        d.err(w.missing);
        return 2;
      }
      outage.answered();
    } catch (e) {
      if (e instanceof Refused || outage.failed()) return giveUp((e as Error).message);
    }
    if (stretch?.running && waited() - stretch.since > DEADLINE_MS)
      return giveUp(
        `the run had a job running for ${DEADLINE_MS / 60_000} minutes without a break`,
      );
    if (stretch?.running === false && waited() - stretch.since > NO_RUNNER_MS)
      return giveUp(`no runner picked up the run in ${NO_RUNNER_MS / 3_600_000} hours`);
    await d.sleep(w.pollMs);
  }
};

/**
 * What failed in the run, as each failed job says it; with nothing to say,
 * where to look if it failed, and nothing if it was cancelled.
 */
const printFailures = async (w: Watched, v: Verdict, d: Deps): Promise<void> => {
  let lines: ReadonlyArray<string> = [];
  try {
    lines = await w.failures();
  } catch {
    // The verdict stands without the details.
  }
  if (lines.length === 0 && v === "failed")
    lines = ["no job recorded its failures: read the run's log"];
  for (const line of lines) d.out(line);
};

/** `workflow`'s deciding run for commit `sha` on Forgejo. */
export const forgejoRun = (
  workflow: string,
  sha: string,
  api: Pick<Forgejo, "runs" | "jobs" | "openJobs" | "statuses">,
): Watched => {
  let run: Run | undefined;
  // What each job of `run` that a runner took up is at, by its latest attempt.
  const taken = async (of: Run) =>
    new Map((await api.jobs(of)).toReversed().map((j) => [j.name, j.status]));
  const running = (jobs: ReadonlyMap<string, string>) =>
    [...jobs].filter(([, status]) => status === "running").map(([name]) => name);
  return {
    missing: `no ${workflow} run for ${sha.slice(0, 10)}: was it pushed to forgejo?`,
    pollMs: POLL_MS,
    look: async () => {
      run = decidingRun(await api.runs(sha), workflow);
      if (run === undefined) return undefined;
      const jobs = await taken(run);
      return {
        id: run.id,
        link: run.html_url,
        verdict: verdict(run.status),
        running: isRunning(run) || running(jobs).length > 0,
        jobs: [...jobs].map(([name, status]) => ({ name, status })),
      };
    },
    // Forgejo doesn't say which run a job waiting for a runner is of.  One
    // that shares its name before the matrix values with a job this run has
    // started, under a name the run hasn't used, is likely this run's, and is
    // said to be only that: `--all` may wait on another run's.  Missed is a
    // waiting job of a name of its own, such as release.yml's `session` when
    // `draft` failed.
    open: async () => {
      if (run === undefined) return [];
      // Cancelling a run ends its waiting jobs.
      const cancelled = verdict(run.status) === "cancelled";
      // Before the taken ones, so a job taken up in between is in one of the two.
      const waiting = cancelled
        ? []
        : (await api.openJobs()).filter((j) => j.status !== "running").map((j) => j.name);
      const jobs = await taken(run);
      const base = (name: string) => name.split(" (")[0];
      const ours = new Set([...jobs.keys()].map(base));
      return [
        ...running(jobs),
        ...waiting
          .filter((name) => ours.has(base(name)) && !jobs.has(name))
          .map((name) => `${name}, waiting for a runner (unless it is another run's)`),
      ];
    },
    failures: async () => (run === undefined ? [] : failuresOf(run, await api.statuses(sha))),
  };
};

const USAGE = "usage: pnpm ci-wait [<rev> | <a GitHub run's address>] [--workflow <file>] [--all]";

const main = async (): Promise<number> => {
  const { values, positionals } = parseArgs({
    options: { workflow: { type: "string" }, all: { type: "boolean", default: false } },
    allowPositionals: true,
  });
  if (positionals.length > 1) throw new Error(USAGE);
  const rev = positionals[0] ?? "HEAD";
  const d: Deps = {
    now: Date.now,
    sleep: (ms) => sleep(ms),
    out: (line) => console.log(line),
    err: (line) => console.error(line),
  };
  const all = { all: values.all };
  if (/^https?:/.test(rev)) {
    const at = gitHubRunAt(rev);
    if (at === undefined || values.workflow !== undefined) throw new Error(USAGE);
    console.log(`waiting for ${rev}`);
    return waitForVerdict(gitHubRun(at), d, all);
  }
  const workflow = values.workflow ?? "check.yml";
  let sha: string;
  try {
    sha = git(["rev-parse", "--verify", "--quiet", `${rev}^{commit}`]).trim();
  } catch {
    throw new Error(`no commit ${rev} here: git fetch forgejo, then try again`);
  }
  console.log(`waiting for ${workflow} on ${sha.slice(0, 10)}`);
  return waitForVerdict(forgejoRun(workflow, sha, forgejoApi(process.cwd())), d, all);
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
