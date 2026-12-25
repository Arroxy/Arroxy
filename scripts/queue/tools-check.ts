// A branch's real-tool tests while it waits in the queue.  The join's related
// tests run in process and can't run the real tools (`*.tools.test.ts`, which
// need the yt-dlp, ffmpeg and gallery-dl of a gate runner), so a branch that
// changed one of those files, or what one imports, would find its failures only
// in the queue's run, which ejects it and costs every branch in its stack the
// run.  `pnpm land` runs those files through manual.yml, at the branch's
// commit merged onto `next` (the tree its related tests ran on), on a Linux
// runner, and takes the branch out of the queue when they fail, unless a stack's
// run judges it already (decide.ts, `toolsVerdict`).  The run also takes
// the screens test files a branch's changes call for (join-tests.ts,
// `screensTests`), which `manual.yml` runs as any file.  Whatever else goes
// wrong, a runner that is down, a run that never shows, Forgejo out of reach,
// the branch waits on without the check, and its landing says so: the gate
// never depends on it.
//
// Not on Windows, where the queue's run judges a branch: a check there would
// take a Windows runner those runs wait for, for a verdict that mostly comes
// once the branch is in a stack and changes nothing.  Only a quarantine's lift
// and an ejected branch's repeats ask for Windows (quarantine-lift.ts,
// rejoin.ts).

import {
  failuresOf,
  type Forgejo,
  OutOfReach,
  POLL_MS,
  Refused,
  type Run,
  verdict,
} from "../ci-wait.ts";
import { failingTests } from "./decide.ts";
import { PROBE_WORKFLOW } from "./forgejo.ts";

/**
 * How long a check may take, from its dispatch to its verdict, before the
 * branch goes on without it, unless its caller gives a later `until`.
 */
export const TOOLS_WAIT_MS = 25 * 60_000;
/**
 * The limit, in minutes, the check's run gets for itself (manual.yml's
 * `minutes`): Forgejo has no call that cancels a run, so a run its caller
 * gave up on holds its runner until its own limit.  Well past the 2.3 minutes
 * all of the real-tool tests took on a quiet runner (a Linux run that also holds
 * screens tests takes minutes more; one past this limit ends without a verdict,
 * and the branch goes on without the check), and short enough that a
 * run started within the first ten minutes of a 25-minute wait is over by its
 * end; one that starts later keeps its runner up to this long past the
 * give-up, unless it starts after it, when it does nothing (manual.yml's
 * `deadline`).  The limit counts from the job's start, and a job it stops
 * records no report.
 */
export const TOOLS_RUN_LIMIT_MIN = 15;
/** How long its run may take to show after the dispatch. */
export const TOOLS_NO_RUN_MS = 3 * 60_000;

/** How long a check's verdict is worth waiting for (`toolsCheck`'s `worth`). */
export type Worth = "longer" | "usual" | "none";

export type ToolsCheck =
  | {
      readonly kind: "passed";
      readonly ms: number;
      readonly link: string;
    }
  | {
      readonly kind: "failed";
      readonly ms: number;
      readonly link: string;
      /** The failures its job recorded, as the queue's reports word them. */
      readonly text: string;
    }
  | { readonly kind: "skipped"; readonly reason: string };

/**
 * Where a check runs: a Linux gate runner (`docker`), or the Windows runner
 * the queue's journeys job runs on (`windows`, which runs the daemon on
 * Electron as the gate does there).
 */
export type ToolsRunner = "docker" | "windows";

/**
 * The branch a check runs on: its own per check, which `manual.yml` is
 * dispatched at and the landing deletes when the check ends.  `at` (ms) is in
 * the name so a branch a dead caller left is told from one a live check uses,
 * and the runner when it isn't Linux's, so a Linux and a Windows check of one
 * commit started together have branches of their own.
 */
export const checkBranch = (sha: string, at: number, runner: ToolsRunner = "docker"): string =>
  `check/${sha.slice(0, 12)}-${at.toString(36)}${runner === "windows" ? ".windows" : ""}`;

/** The time (ms) a `checkBranch` name was made at; undefined for any other branch. */
export const checkBranchAt = (branch: string): number | undefined => {
  const m = /^check\/[0-9a-f]{12}-([0-9a-z]+)(?:\.windows)?$/.exec(branch);
  return m?.[1] === undefined ? undefined : parseInt(m[1], 36);
};

/** How old a check's branch is when it is no live check's: well past the latest `until` a landing gives (land.ts, `FOLLOW_MS`), so its caller died. */
export const CHECK_ABANDONED_MS = 3 * 60 * 60_000;

/** Forgejo as a check meets it. */
export interface ToolsApi {
  /** Puts commit `sha` on `branch` on Forgejo; what Forgejo answered when it refused, else undefined. Throws `OutOfReach`. */
  readonly push: (sha: string, branch: string) => string | undefined;
  /** Deletes `branch` on Forgejo; never throws. */
  readonly remove: (branch: string) => void;
  readonly forgejo: Pick<Forgejo, "runs" | "statuses" | "dispatch">;
}

/** What a check needs of the landing's clock. */
export interface ToolsEnv {
  readonly now: () => number;
  readonly sleep: (ms: number) => Promise<void>;
  readonly pollMs?: number;
}

/**
 * Runs the test files `files` (as repo paths) on a runner of kind `runner`
 * (Linux's by default) at commit `sha`, which must be on Forgejo's side of
 * the repository: its verdict.  Never refuses a branch for anything but a
 * failed test.
 */
export const toolsCheck = async (
  api: ToolsApi,
  env: ToolsEnv,
  a: {
    readonly sha: string;
    readonly files: ReadonlyArray<string>;
    readonly runner?: ToolsRunner;
    /** Runs the files this many times in a row, as a quarantine's lift needs. */
    readonly repeat?: number;
    /** Only the tests whose name matches this pattern (vitest's `-t`). */
    readonly name?: string;
    /** Runs them as the gate's suite step does (manual.yml's `like: suite`), not as its journeys. */
    readonly suite?: true;
    /** The daemon on Electron in Node mode; always so on Windows, as the queue's Windows jobs run it. */
    readonly runtime?: "electron";
    /**
     * When (ms) it gives up for no verdict, and a run not started by then does
     * nothing: `TOOLS_WAIT_MS` from its start when not given.  The run's own
     * limit counts from its job's start, so a later one waits out a busy runner.
     */
    readonly until?: number;
    /**
     * How long its verdict is worth waiting for, asked at each look: `longer`,
     * to `until`; `usual`, to `TOOLS_WAIT_MS`; `none`, no more, as when the
     * branch has landed meanwhile.  To `until` when not given.  A run that
     * starts after the give-up but before
     * `until` still runs, holding its runner, as Forgejo can't cancel it.
     */
    readonly worth?: () => Worth;
  },
): Promise<ToolsCheck> => {
  const start = env.now();
  const until = a.until ?? start + TOOLS_WAIT_MS;
  const runner = a.runner ?? "docker";
  const branch = checkBranch(a.sha, start, runner);
  const skip = (reason: string): ToolsCheck => ({ kind: "skipped", reason });
  try {
    const refused = api.push(a.sha, branch);
    if (refused !== undefined) return skip(`infra: Forgejo refused ${branch}: ${refused}`);
    await api.forgejo.dispatch(PROBE_WORKFLOW, branch, {
      runner,
      file: a.files.join("\n"),
      minutes: String(TOOLS_RUN_LIMIT_MIN),
      ...(a.repeat === undefined ? {} : { repeat: String(a.repeat) }),
      ...(a.name === undefined ? {} : { name: a.name }),
      deadline: String(Math.floor(until / 1000)),
      ...(runner === "windows" || a.runtime === "electron" ? { runtime: "electron" } : {}),
      ...(a.suite === true ? { like: "suite" } : {}),
    });
    for (;;) {
      await env.sleep(env.pollMs ?? POLL_MS);
      const now = env.now();
      const worth = a.worth?.() ?? "longer";
      if (worth === "none") return skip("no one waits for its verdict any more");
      const run = newest(await api.forgejo.runs(a.sha), branch);
      if (run === undefined) {
        if (now - start >= TOOLS_NO_RUN_MS)
          return skip(`no run of the check showed in ${minutes(TOOLS_NO_RUN_MS)}`);
        continue;
      }
      switch (verdict(run.status)) {
        case "passed":
          if (run.status === "skipped") return skip(`its run was skipped (${run.html_url})`);
          return {
            kind: "passed",
            ms: now - start,
            link: run.html_url,
          };
        case "failed": {
          const lines = failuresOf(run, await api.forgejo.statuses(a.sha));
          // The report always says something of a failed job; only a failed
          // test is the branch's.  A test that timed out on a Linux runner is
          // no verdict: the queue's run holds the tests to their limit on a
          // quieter one.  On Windows the runner is the queue's own journeys
          // runner, and a test past its limit there is what the queue's run
          // would eject the branch for.
          if (failingTests(lines).length === 0)
            return skip(`infra: its job failed before its tests ran (${run.html_url})`);
          const slow = runner === "docker" ? timedOut(lines) : 0;
          return slow > 0
            ? skip(
                `timed out on the gate runner: ${slow} test${slow === 1 ? "" : "s"} past their limit (${run.html_url})`,
              )
            : { kind: "failed", ms: now - start, link: run.html_url, text: lines.join("\n") };
        }
        case "cancelled":
          return skip(
            `its run was cancelled, by hand or by its ${TOOLS_RUN_LIMIT_MIN} min limit (${run.html_url})`,
          );
        default:
          if (now >= until || (worth === "usual" && now - start >= TOOLS_WAIT_MS))
            return skip(`no verdict in ${minutes(Math.min(now, until) - start)} (${run.html_url})`);
      }
    }
  } catch (e) {
    if (e instanceof OutOfReach || e instanceof Refused) return skip(`infra: ${e.message}`);
    throw e;
  } finally {
    api.remove(branch);
  }
};

/**
 * How many tests failed, when every failing test (a `FAIL` line of
 * `failureSummary`) ended in vitest's "Test timed out in"; 0 when any failed
 * another way, or none is named.  Linux's check skips on these alone, since
 * the runner it uses runs the heaviest tests slower than the queue's.
 */
export const timedOut = (lines: ReadonlyArray<string>): number => {
  const tests: Array<string | undefined> = [];
  for (const line of lines.map((l) => l.trim())) {
    if (/^FAIL\s/.test(line)) tests.push(undefined);
    else if (tests.length > 0 && tests.at(-1) === undefined && line !== "")
      tests[tests.length - 1] = line;
  }
  return tests.length > 0 && tests.every((t) => /^(Error: )?Test timed out in \d+ms/.test(t ?? ""))
    ? tests.length
    : 0;
};

const newest = (runs: ReadonlyArray<Run>, branch: string): Run | undefined =>
  runs
    .filter((r) => r.workflow_id === PROBE_WORKFLOW && r.prettyref === branch)
    .reduce<Run | undefined>((n, r) => (n === undefined || r.id > n.id ? r : n), undefined);

const minutes = (ms: number): string => `${(ms / 60_000).toFixed(0)} min`;
