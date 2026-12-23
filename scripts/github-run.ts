// A GitHub Actions run as `ci-wait` watches it, read through `gh`, which
// holds the login.
import { execFile } from "node:child_process";
import { failureSummary } from "./ci-gate.ts";
import { type Look, OutOfReach, Refused, type Verdict, type Watched } from "./ci-wait.ts";

/** A run's place on GitHub. */
export interface GitHubRunAt {
  readonly repo: string;
  readonly id: number;
}

/** The run a GitHub address names (one of its jobs' addresses too); undefined for any other. */
export const gitHubRunAt = (address: string): GitHubRunAt | undefined => {
  const m = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/actions\/runs\/(\d+)(?:[/?#]|$)/.exec(
    address,
  );
  return m === null ? undefined : { repo: m[1]!, id: Number(m[2]) };
};

/** `gh api <path>`'s answer as text. Throws `Refused` for a no, `OutOfReach` when GitHub can't answer now. */
export type Gh = (path: string) => Promise<string>;

/** The error of a `gh` that failed with `code` (its exit code, or why it never started) and said `stderr`. */
export const ghError = (code: string | number | null | undefined, stderr: string): Error => {
  const said = stderr.trim().split("\n").at(-1)?.replace(/^gh: /, "");
  const status = Number(/\(HTTP (\d+)\)/.exec(stderr)?.[1]);
  const no =
    code === "ENOENT" ||
    // gh has no login.
    code === 4 ||
    // A spent hourly allowance is a 403 too, and passes.
    (status >= 400 && status < 500 && status !== 429 && !/rate limit/i.test(stderr));
  return new (no ? Refused : OutOfReach)(`GitHub, through gh: ${said || (code ?? "no answer")}`);
};

const gh: Gh = (path) =>
  new Promise((done, failed) =>
    execFile(
      "gh",
      // A job's log holds colours, which gh won't print unasked.
      ["api", ...(path.endsWith("/logs") ? ["--allow-escape-sequences"] : []), path],
      { encoding: "utf8", maxBuffer: 256 * 2 ** 20, timeout: 60_000 },
      (e, stdout, stderr) => (e === null ? done(stdout) : failed(ghError(e.code, stderr))),
    ),
  );

interface Job {
  readonly id: number;
  readonly name: string;
  readonly status: string;
  readonly conclusion: string | null;
}

const failed = (j: Job) => j.conclusion === "failure" || j.conclusion === "timed_out";

/** What an ended run's conclusion means; anything that isn't a pass or a cancel, such as `startup_failure`, is a failure. */
const verdictOf = (conclusion: string | null): Verdict =>
  conclusion === "success" || conclusion === "skipped" || conclusion === "neutral"
    ? "passed"
    : conclusion === "cancelled"
      ? "cancelled"
      : "failed";

/**
 * The run `at`.  A look is one call, and one more once no job it lists is
 * open, since GitHub doesn't list a job before those it needs have ended:
 * every wait shares one hourly allowance.
 */
export const gitHubRun = ({ repo, id }: GitHubRunAt, call: Gh = gh): Watched => {
  const run = `repos/${repo}/actions/runs/${id}`;
  let jobs: ReadonlyArray<Job> = [];
  let ended = false;
  const listed = () => jobs.filter((j) => j.status !== "completed").map((j) => j.name);
  return {
    missing: `no run ${id} in ${repo}`,
    pollMs: 60_000,
    look: async (): Promise<Look> => {
      jobs = (
        JSON.parse(await call(`${run}/jobs?per_page=100`)) as { readonly jobs: ReadonlyArray<Job> }
      ).jobs;
      const red = jobs.some(failed);
      let whole: Pick<Job, "status" | "conclusion"> | undefined;
      if (listed().length === 0)
        try {
          whole = JSON.parse(await call(run)) as typeof whole;
        } catch (e) {
          // A failed job is the verdict without it.
          if (!red) throw e;
        }
      ended = whole?.status === "completed";
      return {
        id,
        link: `https://github.com/${repo}/actions/runs/${id}`,
        verdict: red
          ? "failed"
          : whole?.status === "completed"
            ? verdictOf(whole.conclusion)
            : "running",
        running: jobs.some((j) => j.status === "in_progress"),
        jobs: jobs.map((j) => ({ name: j.name, status: j.conclusion ?? j.status })),
      };
    },
    open: async () => (ended || listed().length > 0 ? listed() : ["jobs GitHub doesn't list yet"]),
    failures: async () => {
      const lines: Array<string> = [];
      for (const j of jobs.filter(failed)) {
        lines.push(`${j.name} failed:`);
        try {
          // Each line of GitHub's log starts with its time; past the last
          // error come only the steps that tidy up.
          const log = (await call(`repos/${repo}/actions/jobs/${j.id}/logs`))
            .replace(/^\uFEFF?\d{4}-\d\d-\d\dT[\d:.]+Z /gm, "")
            .replace(/([^]*\n##\[error\][^\n]*)[^]*/, "$1");
          lines.push(
            ...failureSummary(log)
              .split("\n")
              .map((l) => `  ${l}`),
          );
        } catch (e) {
          lines.push(`  its log can't be read: ${(e as Error).message}`);
        }
      }
      return lines;
    },
  };
};
