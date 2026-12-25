// The release gate's calls to GitHub, where a release candidate is built
// and signed: `release.yml` dispatched on `main` at the candidate's
// commit, that run as GitHub reports it, and the drafts it leaves, read
// through `release-host.ts`.  A dry run's builds stay on Forgejo
// (`forgejo.ts`) until the history rewrite puts `next`'s commits on GitHub.
// It also reads the runs of the full suite there (`check.yml`, `hosted.ts`),
// which it never starts.

import { execFileSync } from "node:child_process";
import { everyPage } from "../forgejo-pages.ts";
import { git } from "../git.ts";
import { type ReleaseHost, releaseHost } from "../release-host.ts";
import type { GateRun } from "./forgejo.ts";
import { type HostedJob, type HostedRun, testedBy } from "./hosted.ts";
import { type Judged, RELEASE_WORKFLOW } from "./judge.ts";

/** A run of `release.yml` as GitHub's API reports it. */
export interface GitHubRun {
  readonly id: number;
  /** The run's number, which names a draft that isn't a release's (`draftTag`). */
  readonly run_number: number;
  /** `completed` once it ended; every other status may still change. */
  readonly status: string;
  readonly conclusion: string | null;
  /** 1, unless someone re-ran it. */
  readonly run_attempt: number;
  readonly html_url: string;
  readonly created_at: string;
}

/** A job of a run, as GitHub's API reports it. */
interface GitHubJob {
  /** Its check run's id too. */
  readonly id: number;
  readonly name: string;
  readonly conclusion: string | null;
  /** 0 or null for a job no runner took. */
  readonly runner_id: number | null;
  readonly steps: HostedJob["steps"];
  /** The machine it asked for, by name. */
  readonly labels: ReadonlyArray<string>;
}

/** GitHub's annotation on a job it cancelled itself, after no runner took it. */
const NOT_ACQUIRED = /was not acquired by Runner/;

/**
 * GitHub's annotation on a Mac's job that `release.yml` ended itself, once
 * another Mac had claimed the build: it names the job's concurrency group.
 */
const SPARE = /^Canceling since a higher priority waiting request for spare-mac-/;

/** The jobs of `release.yml` that only end the wait for a Mac nothing needs. */
const ENDS_WAITS = /^(arrived|spare)\b/;

/**
 * The job of `release.yml` that passes only once every package is on the
 * draft, and after which none can change: it starts when every job that builds
 * has ended.
 */
const LAST = "sums";

/**
 * The jobs of a run that got no runner, were no longer waited for, or broke
 * while they only ended such a wait, and whether its packages are whole
 * without them.
 */
export interface NoRunner {
  readonly jobs: ReadonlyArray<string>;
  /** Whether `LAST` passed: nothing the packages need is among the jobs. */
  readonly whole: boolean;
}

/** What the gate asks of GitHub.  Each call throws on any answer but the one it reads. */
export interface GateGitHub {
  /**
   * Starts `release.yml` on `main` with `inputs` (`commit`, `version`,
   * `feed`), answering the run's id.  Refuses, starting
   * nothing, inputs that name a private network's host
   * (`publicInputsProblem`): a run's inputs are public.
   */
  readonly dispatch: (inputs: Readonly<Record<string, string>>) => Promise<number>;
  readonly run: (id: number) => Promise<GitHubRun>;
  /**
   * The jobs of ended run `id` that GitHub cancelled because it found no
   * runner for them, or because `release.yml` had its Mac already, when
   * nothing else kept the run from passing: every other job passed, or was
   * skipped.  None otherwise, so a failure, a time limit or someone's cancel
   * anywhere in the run answers none, except in the jobs that only end such a
   * wait, once the packages are whole.
   */
  readonly gotNoRunner: (id: number) => Promise<NoRunner | undefined>;
  /** The Mac that built the packages of run `id`, one of those `release.yml` asks for at once. */
  readonly builtOn: (id: number) => Promise<string>;
  /** Whether the repository has commit `sha`, on any branch. */
  readonly has: (sha: string) => Promise<boolean>;
  /** The dispatches of `release.yml` that haven't ended, among the newest 1000, all GitHub lists. */
  readonly going: () => Promise<ReadonlyArray<GitHubRun>>;
  /** Every run of `check.yml` that tested a commit whose tree is `tree`, on any branch. */
  readonly checks: (tree: string) => Promise<ReadonlyArray<HostedRun>>;
  /** Every job of ended run `id`, each with its log when all of them passed. */
  readonly checkJobs: (id: number) => Promise<ReadonlyArray<HostedJob>>;
  /** The repository's releases, drafts included. */
  readonly releases: ReleaseHost;
}

/** `owner/name` of the GitHub repository a remote URL names. */
export const repoOf = (url: string): string => {
  const m = /github\.com[:/]([^/]+\/[^/]+?)(?:\.git)?\/?$/.exec(url);
  if (m?.[1] === undefined) throw new Error(`${url} isn't a GitHub repository`);
  return m[1];
};

const PAGE = 100;

/** Whether `e` says GitHub lacks a commit: 404, or 422 "No commit found for SHA", which it answers for a full sha. */
const lacks = (e: unknown): boolean =>
  e instanceof Error && /^GitHub answered (404|422) /.test(e.message);

const WORKFLOW = `/actions/workflows/${RELEASE_WORKFLOW}`;

/**
 * Whether `host`, as a URL parser reads it (IPv6 in brackets, an address in
 * any notation as dotted decimal), is an address or name only a private
 * network knows: not loopback, which names no one's network.  A public name
 * that resolves privately can't be told without a lookup.
 */
const privateHost = (host: string): boolean => {
  const h = host
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "");
  if (h === "" || h === "localhost" || h === "::1" || h.startsWith("127.")) return false;
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(h);
  const v4 =
    mapped === null
      ? /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(h)
      : [
          "",
          String(parseInt(mapped[1] ?? "0", 16) >> 8),
          String(parseInt(mapped[1] ?? "0", 16) & 255),
        ];
  if (v4 !== null) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return (
      a === 10 ||
      a === 0 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254) ||
      (a === 100 && b >= 64 && b <= 127)
    );
  }
  if (h.includes(":")) return /^(f[cd]|fe[89a-f])/.test(h);
  return !h.includes(".") || /\.(local|lan|private|internal|home\.arpa)$/.test(h);
};

/**
 * Why `inputs` may not be dispatched on GitHub, or undefined: a run's
 * inputs show on its public page, so none may name an address or host of
 * a private network (loopback names none).
 */
export const publicInputsProblem = (
  inputs: Readonly<Record<string, string>>,
): string | undefined => {
  for (const [name, value] of Object.entries(inputs))
    for (const m of value.matchAll(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]*/gi)) {
      if (!URL.canParse(m[0])) return `input ${name} has an address (${m[0]}) the gate can't read`;
      const host = new URL(m[0]).hostname;
      if (privateHost(host))
        return `input ${name} names ${host}, a host of a private network, and a GitHub run's inputs are public`;
    }
  return undefined;
};

/**
 * GitHub for repository `repo` with `token`, which must see drafts (push
 * access) and start workflows.
 */
export const gateGitHub = (repo: string, token: string, get: typeof fetch = fetch): GateGitHub => {
  const base = `https://api.github.com/repos/${repo}`;
  const ask = async (route: string, init: { method?: string; body?: string } = {}) => {
    const res = await get(`${base}${route}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
      },
    });
    if (!res.ok)
      throw new Error(
        `GitHub answered ${res.status} to ${init.method ?? "GET"} ${route}: ${await res.text()}`,
      );
    return res;
  };
  const call = async <T>(route: string, init: { method?: string; body?: string } = {}) =>
    (await (await ask(route, init)).json()) as T;
  /** Every job of run `id`. */
  const jobsOf = async (id: number): Promise<ReadonlyArray<GitHubJob>> => {
    const { total_count, jobs } = await call<{
      total_count: number;
      jobs: ReadonlyArray<GitHubJob>;
    }>(`/actions/runs/${id}/jobs?per_page=100`);
    if (jobs.length !== total_count)
      throw new Error(`GitHub listed ${jobs.length} of run ${id}'s ${total_count} jobs`);
    return jobs;
  };
  return {
    dispatch: async (inputs) => {
      const problem = publicInputsProblem(inputs);
      if (problem !== undefined) throw new Error(`${problem}: nothing was dispatched`);
      const { workflow_run_id } = await call<{ workflow_run_id?: number }>(
        `${WORKFLOW}/dispatches`,
        {
          method: "POST",
          body: JSON.stringify({ ref: "main", inputs, return_run_details: true }),
        },
      );
      if (workflow_run_id === undefined)
        throw new Error(`GitHub started ${RELEASE_WORKFLOW} but named no run`);
      return workflow_run_id;
    },
    run: (id) => call<GitHubRun>(`/actions/runs/${id}`),
    gotNoRunner: async (id) => {
      const jobs = await jobsOf(id);
      const stopped = jobs.filter((j) => j.conclusion !== "success" && j.conclusion !== "skipped");
      const whole = jobs.some((j) => j.name === LAST && j.conclusion === "success");
      for (const j of stopped) {
        if (whole && ENDS_WAITS.test(j.name)) continue;
        if (j.conclusion !== "cancelled") return undefined;
        const said = await call<ReadonlyArray<{ readonly message: string | null }>>(
          `/check-runs/${j.id}/annotations`,
        );
        // A spare Mac may come in the moment it is ended.
        const why =
          (j.runner_id ?? 0) === 0 && j.steps.length === 0 ? [NOT_ACQUIRED, SPARE] : [SPARE];
        if (!said.some((a) => why.some((w) => w.test(a.message ?? "")))) return undefined;
      }
      if (stopped.length === 0) return undefined;
      return {
        jobs: stopped.map((j) => j.name),
        whole,
      };
    },
    builtOn: async (id) => {
      const mac = (await jobsOf(id)).find(
        (j) =>
          j.name.startsWith("mac (") &&
          j.steps.some((s) => s.name === "build" && s.conclusion === "success"),
      );
      return /\((.*)\)/.exec(mac?.name ?? "")?.[1] ?? "unknown Mac";
    },
    has: async (sha) => {
      try {
        await call(`/commits/${sha}`);
        return true;
      } catch (e) {
        if (lacks(e)) return false;
        throw e;
      }
    },
    going: async () =>
      (
        await everyPage(
          (limit, page) =>
            `${WORKFLOW}/runs?event=workflow_dispatch&per_page=${limit}&page=${page}`,
          async (path) =>
            (await call<{ workflow_runs: ReadonlyArray<GitHubRun> }>(path)).workflow_runs,
          (r) => r.id,
        )
      ).filter((r) => r.status !== "completed"),
    checks: async (tree) => {
      const treeOf = async (sha: string): Promise<string | undefined> => {
        try {
          return (await call<{ tree: { sha: string } }>(`/git/commits/${sha}`)).tree.sha;
        } catch (e) {
          // It named a commit GitHub lacks, so it tested nothing.
          if (lacks(e)) return undefined;
          throw e;
        }
      };
      // By id: a run started while the pages are read moves another onto the next page too.
      const found = new Map<number, HostedRun>();
      for (let page = 1; ; page++) {
        const { workflow_runs: runs } = await call<{
          workflow_runs: ReadonlyArray<
            GitHubRun & {
              readonly head_sha: string;
              readonly head_commit: { readonly tree_id: string } | null;
              readonly display_title: string;
              readonly run_started_at: string;
            }
          >;
        }>(`/actions/workflows/check.yml/runs?per_page=${PAGE}&page=${page}`);
        for (const run of runs) {
          const tested = testedBy(run.display_title);
          if (tested === undefined) continue;
          const headTree = run.head_commit?.tree_id;
          if ((tested === run.head_sha ? headTree : await treeOf(tested)) === tree)
            found.set(run.id, { ...run, tested, headTree });
        }
        if (runs.length < PAGE) return [...found.values()];
      }
    },
    checkJobs: async (id) => {
      const jobs = await jobsOf(id);
      const passed = jobs.every((j) => j.conclusion === "success");
      return Promise.all(
        jobs.map(async (j) => ({
          name: j.name,
          conclusion: j.conclusion,
          labels: j.labels,
          steps: j.steps,
          log: passed ? await (await ask(`/actions/jobs/${j.id}/logs`)).text() : "",
        })),
      );
    },
    releases: releaseHost(
      { GITHUB_SERVER_URL: "https://github.com", GITHUB_REPOSITORY: repo, GITHUB_TOKEN: token },
      get,
    ),
  };
};

/**
 * The repository the `origin` remote in `cwd` names, and the token `gh`
 * holds for it.
 */
export const gitHubAccess = (cwd: string): { readonly repo: string; readonly token: string } => ({
  repo: repoOf(git(["remote", "get-url", "origin"], cwd).trim()),
  token: execFileSync("gh", ["auth", "token"], { cwd, encoding: "utf8" }).trim(),
});

/** GitHub as `gitHubAccess` reaches it from `cwd`. */
export const gateGitHubOf = (cwd: string): GateGitHub => {
  const { repo, token } = gitHubAccess(cwd);
  return gateGitHub(repo, token);
};

/**
 * GitHub's run `run` of the release build at `commit`, judged by the
 * strict rule (only `success` is green), as a row of the record names it:
 * its id stands for Forgejo's run number.  A run past its first attempt
 * is red once it ends, as a Forgejo job run twice is (`judge.ts`); until
 * then it is going, since it may still write to its draft.  One that ended
 * without success only for jobs that `gotNoRunner` names (`noRunner`) is
 * green when its packages are whole without them, and else gives no verdict
 * and is passed over.
 */
export const judgeGitHub = (
  run: GitHubRun,
  commit: string,
  noRunner: NoRunner | undefined,
): Judged<GateRun> => {
  const ended = run.status === "completed";
  const status = ended ? (run.conclusion ?? "unknown") : run.status;
  return {
    run: {
      id: run.id,
      index_in_repo: run.id,
      status,
      workflow_id: RELEASE_WORKFLOW,
      html_url: run.html_url,
      prettyref: "main",
      trigger_event: "workflow_dispatch",
      created: run.created_at,
      commit_sha: commit,
    },
    rule: "strict",
    systems: [],
    ...(!ended
      ? { verdict: "going", why: status }
      : run.run_attempt > 1
        ? { verdict: "red", why: `GitHub ran it ${run.run_attempt} times (re-run)` }
        : status === "success"
          ? { verdict: "green", why: `GitHub: ${status}` }
          : noRunner === undefined
            ? { verdict: "red", why: `GitHub: ${status}` }
            : noRunner.whole
              ? {
                  verdict: "green",
                  why: `every package built; GitHub says ${status} only for ${noRunner.jobs.join(", ")}, which nothing needed`,
                }
              : {
                  verdict: "passed_over",
                  why: `GitHub: ${status}, as it found no runner for ${noRunner.jobs.join(", ")}; no other job failed`,
                }),
  };
};
