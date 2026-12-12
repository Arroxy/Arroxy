// Forgejo as the landing queue meets it.  Through git: the commits `next`,
// `queue` and a branch name (`ls-remote`, so callers never fight over the
// locks of `refs/remotes/forgejo/*`), fetching a commit by its sha, and the
// pushes that move `next` and `queue`.  Through the API: a commit's runs,
// the failures its jobs recorded (scripts/ci-gate.ts), and a dispatch.
//
// Forgejo out of reach (no connection, no answer, a server error) throws
// `OutOfReach`, which a landing rides out (land.ts); a refusal Forgejo
// answered is `Refused` from the API (ci-wait.ts, `forgejoApi`), and a push
// it refused is a result.

import {
  apiOf,
  failuresOf,
  type Forgejo,
  forgejoApi,
  OutOfReach,
  type Run,
  type Status,
  type Verdict,
  verdict,
} from "../ci-wait.ts";
import { git } from "../git.ts";
import type { StackVerdict } from "./decide.ts";

export { failuresOf, type Forgejo, forgejoApi, OutOfReach };

export const REMOTE = "forgejo";
/** The gate's workflow, whose runs on `queue` decide a stack. */
export const WORKFLOW = "check.yml";
/** The branch each stack is pushed to for its run. */
export const QUEUE = "queue";

/**
 * Whether git's message says Forgejo was out of reach (no connection, no
 * answer, a server error), rather than that it answered no.  Read from git
 * run with `LC_ALL=C` (`forgejoGit`), whose messages are English.
 */
export const outOfReach = (message: string): boolean =>
  // A 4xx is Forgejo (or a proxy before it) answering, whatever else git says.
  !/HTTP 4\d\d|returned error: 4\d\d/.test(message) &&
  /Could not resolve host|Failed to connect|Couldn't connect|Connection (refused|reset|timed out)|Operation (timed out|too slow)|returned error: 5\d\d|remote end hung up|RPC failed|Empty reply|Recv failure|Send failure/.test(
    message,
  );

/**
 * Git talking to Forgejo: in English for `outOfReach`, and giving up on a
 * transfer that stalls for a minute, so no call outlasts an outage's limit.
 * Throws `OutOfReach` when Forgejo was out of reach, git's own error when it
 * answered no.
 */
export const forgejoGit = (args: ReadonlyArray<string>, cwd: string): string => {
  try {
    return git(["-c", "http.lowSpeedLimit=1000", "-c", "http.lowSpeedTime=60", ...args], cwd, {
      ...process.env,
      LC_ALL: "C",
    });
  } catch (e) {
    const message = (e as Error).message.trim();
    if (outOfReach(message)) throw new OutOfReach(message);
    throw e;
  }
};

/** The commit each of `branches` names on `forgejo`; a branch it lacks is absent. */
export const remoteHeads = (
  cwd: string,
  branches: ReadonlyArray<string>,
): ReadonlyMap<string, string> => {
  const out = forgejoGit(["ls-remote", REMOTE, ...branches.map((b) => `refs/heads/${b}`)], cwd);
  const heads = new Map<string, string>();
  for (const line of out.split("\n")) {
    const [sha, ref] = line.split("\t");
    if (sha !== undefined && ref?.startsWith("refs/heads/")) heads.set(ref.slice(11), sha);
  }
  return heads;
};

// Commits known to be in a clone, which stay there: asked once per process.
const had = new Set<string>();

/** Makes sure this clone has commit `sha`, fetching it from `forgejo` with no ref written. */
export const haveCommit = (cwd: string, sha: string): void => {
  const key = `${cwd}\0${sha}`;
  if (had.has(key)) return;
  try {
    git(["cat-file", "-e", `${sha}^{commit}`], cwd);
  } catch {
    forgejoGit(["fetch", "--quiet", "--no-write-fetch-head", REMOTE, sha], cwd);
  }
  had.add(key);
};

/**
 * Pushes commit `sha` to `branch` on `forgejo`: a fast-forward, or, with
 * `lease`, over whatever `branch` holds if it still holds `lease` (null: no
 * such branch).  Undefined when it went through or `branch` already held
 * `sha`; else what Forgejo answered.
 */
export const push = (
  cwd: string,
  sha: string,
  branch: string,
  lease?: string | null,
): string | undefined => {
  try {
    forgejoGit(
      [
        "push",
        ...(lease === undefined ? [] : [`--force-with-lease=refs/heads/${branch}:${lease ?? ""}`]),
        REMOTE,
        `${sha}:refs/heads/${branch}`,
      ],
      cwd,
    );
    return undefined;
  } catch (e) {
    if (e instanceof OutOfReach) throw e;
    return (e as Error).message.trim();
  }
};

/** The workflow that runs one test file on one runner, started by hand or by a probe. */
export const PROBE_WORKFLOW = "manual.yml";

/**
 * The branch the probe of tip `sha` started at `at` (ms) runs on, which
 * `manual.yml` is dispatched at: its own per probe, so a later probe of the
 * same tip neither reads this one's runs nor loses its branch to its end.
 */
export const probeBranch = (sha: string, at: number): string =>
  `probe/${sha.slice(0, 12)}-${at.toString(36)}`;

/** Whether `branch` is named as `probeBranch` names one. */
export const isProbeBranch = (branch: string): boolean =>
  /^probe\/[0-9a-f]{12}-[0-9a-z]+$/.test(branch);

/** What the newest `PROBE_WORKFLOW` run of `sha`'s probe branch says: its verdict, or none while no run shows. */
export const probeVerdict = (
  runs: ReadonlyArray<Run>,
  sha: string,
  at: number,
): Verdict | "none" => {
  const run = runs
    .filter((r) => r.workflow_id === PROBE_WORKFLOW && r.prettyref === probeBranch(sha, at))
    .reduce<Run | undefined>((n, r) => (n === undefined || r.id > n.id ? r : n), undefined);
  return run === undefined ? "none" : verdict(run.status);
};

/** The run of a commit's runs that judges it as a stack: its newest gate run on `queue`. */
export const queueRun = (runs: ReadonlyArray<Run>): Run | undefined =>
  runs
    .filter((r) => r.workflow_id === WORKFLOW && r.prettyref === QUEUE)
    .reduce<Run | undefined>((n, r) => (n === undefined || r.id > n.id ? r : n), undefined);

/**
 * A stack's verdict from its `queue` run: none yet, still going, passed, red
 * (failed, timeouts included, or cancelled after a job recorded a failure),
 * or ended with nothing tested and no failure (cancelled, or skipped as a
 * whole), which is no verdict.
 */
export const stackVerdict = (
  run: Run | undefined,
  statuses: ReadonlyArray<Status>,
): StackVerdict => {
  if (run === undefined) return "none";
  switch (run.status) {
    case "success":
      return "passed";
    case "failure":
      return "red";
    case "cancelled":
      return failuresOf(run, statuses).length > 0 ? "red" : "cancelled";
    case "skipped":
      return "cancelled";
    default:
      return "going";
  }
};

/** The command that runs the whole gate on Windows for `branch`, by hand (manual.yml). */
export const windowsRunCommand = (branch: string, cwd: string): string => {
  let where: { host: string; api: string };
  try {
    where = apiOf(git(["remote", "get-url", REMOTE], cwd).trim());
  } catch {
    return `Forgejo's Actions > manual.yml > Run workflow, on ${branch}, runner windows`;
  }
  return `curl -fsS -X POST -H "Authorization: token $(printf 'protocol=https\\nhost=${where.host}\\n\\n' | git credential fill | sed -n 's/^password=//p')" -H 'Content-Type: application/json' -d '{"ref":"${branch}","inputs":{"runner":"windows"}}' ${where.api}/actions/workflows/manual.yml/dispatches`;
};
