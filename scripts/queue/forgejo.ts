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
  Refused,
  type Run,
  type Status,
  type Verdict,
  verdict,
} from "../ci-wait.ts";
import { execFileSync } from "node:child_process";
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

// Commits Forgejo answered it doesn't serve, asked no more by this process.
const unserved = new Set<string>();

/** Those of `shas` this clone lacks, by one `git cat-file`. */
const lacking = (cwd: string, shas: ReadonlyArray<string>): ReadonlyArray<string> => {
  const asked = [...new Set(shas)].filter((sha) => !had.has(`${cwd}\0${sha}`));
  if (asked.length === 0) return [];
  const out = execFileSync("git", ["cat-file", "--batch-check=%(objecttype)"], {
    cwd,
    input: `${asked.map((sha) => `${sha}^{commit}`).join("\n")}\n`,
    encoding: "utf8",
  }).split("\n");
  asked.forEach((sha, i) => {
    if (out[i] === "commit") had.add(`${cwd}\0${sha}`);
  });
  return asked.filter((_, i) => out[i] !== "commit");
};

/**
 * Makes sure this clone has every commit of `needed` (fetching the missing
 * ones from `forgejo` in one go), and of `wanted` as far as Forgejo serves
 * them.  The queue's state is shared by every machine, so it names commits
 * another machine joined, which this clone may never have fetched.  Throws
 * `OutOfReach` when Forgejo is, and `Refused`, naming them, when it answered
 * that it doesn't serve one of `needed`, as when a force-push left it on no
 * branch and Forgejo collected it.
 */
export const haveCommits = (
  cwd: string,
  needed: ReadonlyArray<string>,
  wanted: ReadonlyArray<string> = [],
): void => {
  const missing = lacking(cwd, needed);
  if (missing.length > 0) {
    try {
      forgejoGit(["fetch", "--quiet", "--no-write-fetch-head", REMOTE, ...missing], cwd);
    } catch (e) {
      if (e instanceof OutOfReach) throw e;
      throw new Refused(
        `forgejo doesn't serve ${missing.map((m) => m.slice(0, 10)).join(", ")}, which the landing queue's state names for a waiting branch: ${(e as Error).message.trim()}`,
      );
    }
    for (const sha of missing) had.add(`${cwd}\0${sha}`);
  }
  // One a time, so one Forgejo won't serve doesn't keep the rest out.
  for (const sha of lacking(cwd, wanted)) {
    if (unserved.has(`${cwd}\0${sha}`)) continue;
    try {
      forgejoGit(["fetch", "--quiet", "--no-write-fetch-head", REMOTE, sha], cwd);
      had.add(`${cwd}\0${sha}`);
    } catch (e) {
      if (e instanceof OutOfReach) return;
      unserved.add(`${cwd}\0${sha}`);
    }
  }
};

/** Makes sure this clone has commit `sha`, fetching it from `forgejo` with no ref written. */
export const haveCommit = (cwd: string, sha: string): void => haveCommits(cwd, [sha]);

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

/** The newest `PROBE_WORKFLOW` run of `sha`'s probe branch started at `at`, of `runs`. */
export const probeRun = (runs: ReadonlyArray<Run>, sha: string, at: number): Run | undefined =>
  runs
    .filter((r) => r.workflow_id === PROBE_WORKFLOW && r.prettyref === probeBranch(sha, at))
    .reduce<Run | undefined>((n, r) => (n === undefined || r.id > n.id ? r : n), undefined);

/** What `probeRun` says: its verdict, or none while no run shows. */
export const probeVerdict = (
  runs: ReadonlyArray<Run>,
  sha: string,
  at: number,
): Verdict | "none" => {
  const run = probeRun(runs, sha, at);
  return run === undefined ? "none" : verdict(run.status);
};

/** The run of a commit's runs that judges it as a stack: its newest gate run on `queue`. */
export const queueRun = (runs: ReadonlyArray<Run>): Run | undefined =>
  runs
    .filter((r) => r.workflow_id === WORKFLOW && r.prettyref === QUEUE)
    .reduce<Run | undefined>((n, r) => (n === undefined || r.id > n.id ? r : n), undefined);

/**
 * A stack's verdict from its `queue` run and the commit's `statuses`: none
 * yet, still going, passed, red (failed, timeouts included, or cancelled or
 * even reported a success after a job recorded a failure: Forgejo has shown
 * a run green whose screens job had failed), or ended with nothing tested and
 * no failure (cancelled, or skipped as a whole), which is no verdict.
 */
export const stackVerdict = (
  run: Run | undefined,
  statuses: ReadonlyArray<Status>,
): StackVerdict => {
  if (run === undefined) return "none";
  switch (run.status) {
    case "success":
      return failuresOf(run, statuses).length > 0 ? "red" : "passed";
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
