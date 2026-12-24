// What a run of the full suite on GitHub's machines
// (`.github/workflows/check.yml`) counts for in the release gate: a green
// one that tested the release's own tree covers step 1 on the systems it ran the
// whole suite on.  GitHub calls a run `success` whatever its inputs left
// out, so its word isn't enough.  The jobs are an input of that workflow,
// and its API doesn't say what a run was given; so the run must have every
// job the candidate's own workflow file plans, each passed with each of its
// test steps, and each job's log must show that it was given what the plan
// gives it.  Pure: `github.ts`
// reads the runs.

import type { GateRun } from "./forgejo.ts";
import type { GitHubRun } from "./github.ts";
import type { Judged, System } from "./judge.ts";

/** What the record calls the workflow, apart from Forgejo's `check.yml`. */
export const HOSTED_CHECK = "github-check";

/** A run of `check.yml` that tested the release's own tree. */
export interface HostedRun extends GitHubRun {
  /** The commit it tested (`testedBy`), which needn't be the one it was started on. */
  readonly tested: string;
  /** When its latest attempt started. */
  readonly run_started_at: string;
  /** The tree of the commit it was started on, whose workflow file and scripts it ran. */
  readonly headTree: string | undefined;
}

/** One of its jobs. */
export interface HostedJob {
  readonly name: string;
  readonly conclusion: string | null;
  readonly labels: ReadonlyArray<string>;
  readonly steps: ReadonlyArray<{ readonly name: string; readonly conclusion: string | null }>;
  /** Its log; read only when every job passed. */
  readonly log: string;
}

/**
 * The commit a run tested, which its title names (the workflow's
 * `run-name`): a run started on `main` may test any commit `main` holds.
 * Undefined for any other title, such as that of a run with planted failures.
 */
export const testedBy = (title: string): string | undefined =>
  /^check: ([0-9a-f]{40})$/.exec(title)?.[1];

/** A job the workflow plans, as its `jobs` input lists it. */
export interface Planned {
  readonly job: string;
  readonly runner: string;
  readonly part: string;
  readonly checks: number;
  readonly shard?: string;
  readonly split?: string;
}

/** The jobs a run makes when its `jobs` input is left alone, from the workflow file's `text`; throws when it can't tell. */
export const planOf = (text: string): ReadonlyArray<Planned> => {
  const list = /^ {6}jobs:\n(?: {8}.*\n)*? {8}default: >-\n([\s\S]*?)^\S/m.exec(text)?.[1];
  const plan = list === undefined ? [] : (JSON.parse(list) as ReadonlyArray<Planned>);
  if (plan.length === 0) throw new Error("GitHub's check.yml plans no jobs the gate can read");
  return plan;
};

const systemOf = (runner: string): System | undefined =>
  runner.startsWith("ubuntu-") ? "linux" : runner.startsWith("windows-") ? "windows" : undefined;

/** What Forgejo's full suite runs on each system, apart from its screens tests. */
const SUITE: ReadonlyArray<readonly [System, ReadonlyArray<string>]> = [
  ["linux", ["checks", "suite", "tools", "package", "app"]],
  ["windows", ["suite", "tools", "package", "app"]],
];

/** The steps that run each part, as the workflow names them. */
const STEPS: Readonly<Record<string, ReadonlyArray<string>>> = {
  checks: ["static checks"],
  suite: ["check"],
  screens: ["check"],
  tools: ["real tools"],
  package: ["package", "packaged journeys"],
  app: ["shell journeys"],
};

const partsOf = (p: Planned) => p.part.split(", ");
const runsVitest = (p: Planned) => partsOf(p).some((x) => x === "suite" || x === "screens");

/** Whether `shares`, such as `1/2` and `2/2`, make a whole; none given is one. */
const whole = (shares: ReadonlyArray<string | undefined>): boolean => {
  if (shares.includes(undefined)) return true;
  const of = Number(shares[0]?.split("/")[1]);
  return (
    of > 0 &&
    Array.from({ length: of }, (_, i) => `${i + 1}/${of}`).every((s) => shares.includes(s))
  );
};

/**
 * The systems `plan` runs the whole suite on, and Linux when it runs every
 * screens test there: Windows' always come from our own run.  A job that
 * takes a `split` of the suite has only part of them, so it counts for none.
 */
const coverageOf = (
  plan: ReadonlyArray<Planned>,
): { readonly systems: ReadonlyArray<System>; readonly screens: ReadonlyArray<System> } => {
  const on = (system: System) => plan.filter((p) => systemOf(p.runner) === system);
  const shares = on("linux")
    .filter((p) => runsVitest(p) && p.split === undefined && p.shard !== "none")
    .map((p) => p.shard);
  return {
    systems: SUITE.flatMap(([system, parts]) =>
      parts.every((part) => on(system).some((p) => partsOf(p).includes(part))) &&
      whole(
        on(system)
          .filter((p) => partsOf(p).includes("suite"))
          .map((p) => p.split),
      )
        ? [system]
        : [],
    ),
    screens: shares.length > 0 && whole(shares) ? ["linux"] : [],
  };
};

/** Every value a job's log says its steps were given, by name: GitHub prints each step's environment before it runs. */
const givenIn = (log: string): ReadonlyMap<string, ReadonlySet<string>> => {
  const given = new Map<string, Set<string>>();
  let inside = false;
  for (const line of log.split(/\r?\n/)) {
    const said = line.replace(/^\uFEFF?\S+Z /, "");
    if (said === "env:") inside = true;
    else if (said.startsWith("##[endgroup]")) inside = false;
    const m = inside ? /^ {2}([A-Z_]+): ?(.*)$/.exec(said) : null;
    if (m !== null) given.set(m[1]!, (given.get(m[1]!) ?? new Set()).add(m[2]!));
  }
  return given;
};

/** Why `jobs` don't show that the run that tested `sha` did all of `plan`, or undefined when they do. */
const unproved = (
  jobs: ReadonlyArray<HostedJob>,
  plan: ReadonlyArray<Planned>,
  sha: string,
): string | undefined => {
  for (const p of plan) {
    const [job, ...more] = jobs.filter((j) => j.name === p.job);
    if (job === undefined || more.length > 0)
      return `it ran ${p.job} ${more.length + (job ? 1 : 0)} times`;
    if (job.conclusion !== "success") return `${p.job} was ${job.conclusion ?? "not ended"}`;
    if (!job.labels.includes(p.runner)) return `${p.job} didn't run on ${p.runner}`;
    for (const step of [...partsOf(p).flatMap((x) => STEPS[x] ?? [x]), "every check ran"]) {
      const was = job.steps.find((s) => s.name === step);
      if (was?.conclusion !== "success")
        return `${p.job}'s step "${step}" was ${was?.conclusion ?? "missing"}`;
    }
    const given = givenIn(job.log);
    const wanted: ReadonlyArray<readonly [string, string]> = [
      ["COMMIT", sha],
      ["PART", p.part],
      ["CHECKS", String(p.checks)],
      ...(runsVitest(p)
        ? ([
            ["SCREENS_SHARD", p.shard ?? ""],
            ["SPLIT", p.split ?? ""],
          ] as const)
        : []),
    ];
    for (const [name, value] of wanted) {
      const was = [...(given.get(name) ?? [])];
      if (was.length !== 1 || was[0] !== value)
        return `${p.job}'s log says ${name} was ${was.map((w) => `"${w}"`).join(" and ") || "nothing"}, not "${value}"`;
    }
  }
  return jobs.length === plan.length ? undefined : `it ran ${jobs.length} jobs, not ${plan.length}`;
};

/**
 * Run `run`, with its `jobs` once it ended, as a row of the record: its id
 * stands for Forgejo's run number.  `tree` is the release's, which the run
 * tested.
 *
 * Green only when the run passed, was started on a commit with that tree too,
 * so that the plan's own workflow and scripts ran it, and `unproved` finds
 * nothing.  A failed job makes it red, on Linux and Windows both, whatever
 * else it ran: the whole run is what our own runners then repeat.  So does a
 * job past its first attempt, as in `judge.ts`.  One cancelled with no
 * failure, or that passed without all of the plan, gives no verdict and is
 * passed over.
 */
export const judgeHosted = (
  run: HostedRun,
  jobs: ReadonlyArray<HostedJob>,
  plan: ReadonlyArray<Planned>,
  tree: string,
): Judged<GateRun> => {
  const ended = run.status === "completed";
  const status = ended ? (run.conclusion ?? "unknown") : run.status;
  const base = {
    run: {
      id: run.id,
      index_in_repo: run.id,
      status,
      workflow_id: HOSTED_CHECK,
      html_url: run.html_url,
      prettyref: "-",
      trigger_event: "workflow_dispatch",
      // A re-run is as new as its last attempt, so no run of ours from before it sets it aside.
      created: run.run_attempt > 1 ? run.run_started_at : run.created_at,
      commit_sha: run.tested,
    },
    rule: "strict" as const,
    systems: SUITE.map(([system]) => system),
  };
  const at = `${run.html_url} of ${run.tested}`;
  if (!ended) return { ...base, verdict: "going", why: status };
  if (run.run_attempt > 1)
    return {
      ...base,
      verdict: "red",
      why: `GitHub ran it ${run.run_attempt} times (re-run): ${at}`,
    };
  const failed = jobs.filter(
    (j) => !["success", "skipped", "cancelled"].includes(j.conclusion ?? ""),
  );
  if (failed.length > 0)
    return {
      ...base,
      verdict: "red",
      why: `${failed.map((j) => j.name).join(", ")} failed: ${at}`,
    };
  if (status === "cancelled")
    return {
      ...base,
      systems: [],
      verdict: "passed_over",
      why: `cancelled with no failure: ${at}`,
    };
  if (status !== "success") return { ...base, verdict: "red", why: `${status}: ${at}` };
  const why =
    run.headTree === tree
      ? unproved(jobs, plan, run.tested)
      : "it was started on a commit with another tree, whose workflow it ran";
  if (why !== undefined)
    return {
      ...base,
      systems: [],
      verdict: "passed_over",
      why: `not the whole suite, ${why}: ${at}`,
    };
  return {
    ...base,
    ...coverageOf(plan),
    verdict: "green",
    why: `all ${plan.length} planned jobs passed: ${at}`,
  };
};
