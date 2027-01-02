// What each CI run on a release candidate's commit counts for in the
// release gate (gate.ts; the record's rules are record.ts's).
// `check.yml` runs and `release.yml` runs (the release build) are sorted by
// where they ran:
//
// - a run on `queue` (the landing queue starts one for the stack it pushed
//   there, and again when none showed) is judged by the landing queue's own rule
//   (`stackVerdict`): a run cancelled with no failure, or skipped, tested
//   nothing and is passed over;
// - a short check there, of a stack the app can't read (queue/short.ts),
//   tested no system, so it is passed over too: a candidate that is such a
//   landing needs check.yml dispatched by hand at its commit, on Linux and
//   Windows, which `pnpm gate step1` doesn't do;
// - a push anywhere else is ignored: the gate runs on none, and `next`'s of
//   before it stopped running skipped every row;
// - every other run (a dispatch anywhere but `queue`: the gate's own, at the
//   commit, and anyone else's) gets the strict rule: only `success` is
//   green.
//
// A `screens.yml` run (every screens test, which a queue run runs on Linux
// alone) gets the strict rule too, and covers the systems whose verdict
// its own jobs posted on the commit (screens-run.ts), each linked to its
// run, as its jobs' names don't say that their tests ran.  Forgejo keeps only the latest status per
// context, so a later run's verdict hides an earlier run's: the earlier one
// then covers only what is still its own, and is red when it ended other
// than `success` whatever its verdicts say.  A run that posted none tested
// nothing and is passed over.
//
// A green run on `queue` also covers every screens test on Linux when each of
// the shares its Linux jobs split them into (queue/screens.ts) passed.
//
// Under either rule a job past its first attempt makes the run red, whether
// it was re-run before or after the gate first read it: Forgejo's Re-run
// keeps the run and changes its result, so a rerun to green would otherwise
// read as a pass.  Forgejo's API has no attempt field; it keeps one task per
// attempt of a job, all listed by `actions/tasks` under the run's number and
// the job's name (Forgejo 15, `PrepareNextAttempt`).

import type { Job, Run, Status } from "../ci-wait.ts";
import { QUEUE, stackVerdict, WORKFLOW } from "../queue/forgejo.ts";
import { HEAD_START } from "../queue/screens.ts";
import { LINUX, verdictContext, WINDOWS } from "../screens-run.ts";

/** The release build's workflow (`.forgejo/workflows/release.yml`). */
export const RELEASE_WORKFLOW = "release.yml";

/** The full screens run's workflow (`.forgejo/workflows/screens.yml`). */
export const SCREENS_WORKFLOW = "screens.yml";

/** The system each job of the full screens run covers. */
const SCREENS_JOBS: ReadonlyArray<readonly [string, System]> = [
  [LINUX.job, "linux"],
  [WINDOWS.job, "windows"],
];

/**
 * The system each runner label in `check.yml`'s and `release.yml`'s
 * matrices runs, which Forgejo puts among the values in a job's name, as in
 * `check (2, linux suite, checks and suite, queue, 20)` or `build (docker)`.
 */
export const SYSTEM_OF_RUNNER: Readonly<Record<string, System>> = {
  docker: "linux",
  queue: "linux",
  windows: "windows",
  "windows-suite": "windows",
  "windows-screens": "windows",
  "windows-hunt": "windows",
  macos: "macos",
};

export type System = "linux" | "windows" | "macos";

/** How a run counts: by the landing queue's rule, or by the strict one. */
export type Rule = "queue" | "strict";

/** One counted run of the commit, judged. */
export interface Judged<R extends Run = Run> {
  readonly run: R;
  readonly rule: Rule;
  /** The systems its jobs ran on, in `SYSTEM_OF_RUNNER`'s order. */
  readonly systems: ReadonlyArray<System>;
  /** The systems a green run of the full suite ran every screens test on too. */
  readonly screens?: ReadonlyArray<System>;
  /**
   * `going` until it ends; `passed_over` for a run that gives no
   * verdict; then `green` or `red`.  `why` is the row's note.
   */
  readonly verdict: "going" | "passed_over" | "green" | "red";
  readonly why: string;
}

const ruleOf = (run: Run): Rule | undefined =>
  run.prettyref === QUEUE ? "queue" : run.trigger_event === "push" ? undefined : "strict";

/** The matrix values in a job's name. */
const valuesOf = (jobName: string): ReadonlyArray<string> =>
  (/\((.*)\)\s*$/.exec(jobName)?.[1]?.split(",") ?? []).map((v) => v.trim());

const systemOf = (jobName: string): System | undefined => {
  for (const v of valuesOf(jobName)) {
    const system = SYSTEM_OF_RUNNER[v];
    if (system !== undefined) return system;
  }
  return undefined;
};

/** Whether `tasks`, a queue run's, hold one Linux job for each share of the screens tests, each passed. */
const everyShare = (tasks: ReadonlyArray<Job>): boolean =>
  Object.keys(HEAD_START).every((share) => {
    const own = tasks.filter(
      (t) => systemOf(t.name) === "linux" && valuesOf(t.name).includes(share),
    );
    return own.length === 1 && own[0]?.status === "success";
  });

const GOING: ReadonlySet<string> = new Set(["waiting", "running", "blocked"]);

/** The one job of a queue run's short check (check.yml), in its name as Forgejo lists it. */
const SHORT_JOB = ", linux short,";

/** Whether a run in Forgejo's `status` may still end otherwise; any other status has ended. */
export const isGoing = (status: string): boolean => GOING.has(status);

const verdictOf = (
  run: Run,
  rule: Rule,
  attempts: number,
  statuses: ReadonlyArray<Status>,
): Pick<Judged, "verdict" | "why"> => {
  if (attempts > 1) return { verdict: "red", why: `a job ran ${attempts} times (re-run)` };
  if (rule === "queue")
    switch (stackVerdict(run, statuses)) {
      case "none":
      case "going":
        return { verdict: "going", why: run.status };
      case "cancelled":
        return { verdict: "passed_over", why: `${run.status} with nothing tested` };
      case "red":
        return {
          verdict: "red",
          why: run.status === "success" ? "a job recorded a failure" : run.status,
        };
      case "passed":
        return { verdict: "green", why: run.status };
    }
  if (run.status === "success") return { verdict: "green", why: run.status };
  return { verdict: isGoing(run.status) ? "going" : "red", why: run.status };
};

/**
 * A `screens.yml` run judged by the verdicts its jobs posted on the commit,
 * each linked to its run: green when every one it posted passed and the run
 * ended `success`, passed over when it posted none.
 */
const screensJudged = <R extends Run>(
  run: R,
  attempts: number,
  statuses: ReadonlyArray<Status>,
): Judged<R> => {
  const own = SCREENS_JOBS.flatMap(([job, system]) => {
    const s = statuses.find(
      (x) =>
        x.context === verdictContext(job) && x.target_url.endsWith(`/runs/${run.index_in_repo}`),
    );
    return s === undefined ? [] : [{ system, state: s.status }];
  });
  const systems = [...new Set(Object.values(SYSTEM_OF_RUNNER))].filter((sys) =>
    own.some((o) => o.system === sys),
  );
  const base = { run, rule: "strict" as const, systems };
  if (attempts > 1) return { ...base, verdict: "red", why: `a job ran ${attempts} times (re-run)` };
  // A run that ended with a verdict still `pending` (cancelled, timed out, its runner lost) gave none: red.
  if (isGoing(run.status)) return { ...base, verdict: "going", why: run.status };
  if (own.length === 0 && run.status === "success")
    return { ...base, verdict: "passed_over", why: "it posted no verdict: nothing to run" };
  return run.status === "success" && own.every((o) => o.state === "success")
    ? { ...base, verdict: "green", why: run.status }
    : {
        ...base,
        verdict: "red",
        why: `${run.status}${own.length === 0 ? "" : `: ${own.map((o) => `${o.system} ${o.state}`).join(", ")}`}`,
      };
};

/**
 * Every `check.yml`, `release.yml` and `screens.yml` run of one commit that counts, oldest
 * first, each judged.  `runs` are the commit's runs, `tasks` every task of
 * them (all attempts; more tasks do no harm), `statuses` the commit's
 * statuses, where a `queue` run's jobs record their failures.
 */
export const judgeCommit = <R extends Run>(
  runs: ReadonlyArray<R>,
  tasks: ReadonlyArray<Job>,
  statuses: ReadonlyArray<Status>,
): ReadonlyArray<Judged<R>> =>
  runs
    .filter(
      (r) =>
        r.workflow_id === WORKFLOW ||
        r.workflow_id === RELEASE_WORKFLOW ||
        r.workflow_id === SCREENS_WORKFLOW,
    )
    .slice()
    .sort((a, b) => a.id - b.id)
    .flatMap((run) => {
      const rule = ruleOf(run);
      if (rule === undefined) return [];
      const perJob = new Map<string, number>();
      for (const t of tasks)
        if (t.run_number === run.index_in_repo) perJob.set(t.name, (perJob.get(t.name) ?? 0) + 1);
      const ran = new Set([...perJob.keys()].map(systemOf));
      const systems = [...new Set(Object.values(SYSTEM_OF_RUNNER))].filter((s) => ran.has(s));
      const attempts = Math.max(0, ...perJob.values());
      if (run.workflow_id === SCREENS_WORKFLOW) return [screensJudged(run, attempts, statuses)];
      const said = verdictOf(run, rule, attempts, statuses);
      if (rule === "queue" && [...perJob.keys()].some((name) => name.includes(SHORT_JOB)))
        return [
          {
            run,
            rule,
            systems: [],
            // Green, it says nothing of any system; red, it is red.
            ...(said.verdict === "green"
              ? {
                  verdict: "passed_over" as const,
                  why: "a short check: the full suite needs check.yml dispatched at the commit",
                }
              : said),
          },
        ];
      const screens =
        rule === "queue" &&
        said.verdict === "green" &&
        everyShare(tasks.filter((t) => t.run_number === run.index_in_repo));
      const judged: Judged<R> = {
        run,
        rule,
        systems,
        ...(screens ? { screens: ["linux"] } : {}),
        ...said,
      };
      return [judged];
    });
