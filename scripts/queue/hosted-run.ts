// What an ended run of check.yml on GitHub says of the stack it tested, in the
// words the project's own runs record on a commit (ci-gate.ts, `report`), so
// the queue reads either side's failures alike.

import { readFileSync } from "node:fs";
import { failureSummary, STRAY } from "../ci-gate.ts";
import { passingVerdict } from "../headroom.ts";
import { CUT_SHORT } from "../vitest-progress.ts";

export interface HostedJob {
  readonly id: number;
  readonly name: string;
  readonly conclusion: string | null;
  readonly steps: ReadonlyArray<{
    readonly name: string;
    readonly conclusion: string | null;
    readonly completed_at?: string | null;
  }>;
}

export type Judged =
  | { readonly answer: "passed" }
  | { readonly answer: "red"; readonly failures: ReadonlyArray<string> }
  /** It ended without judging the tests. */
  | { readonly answer: "unjudged"; readonly why: "broken"; readonly said: string };

/**
 * check.yml's steps that judge the code, each with the log it leaves and
 * whether it runs tests.  Any other step that fails, or a job that ends
 * without one of these failing, is GitHub's trouble: a machine lost, a
 * download, the job's own limit.  So is one that fails to build the package,
 * which downloads too, and whose log can't be told apart from a code's fault:
 * the project's own machines build it then.
 */
const CHECKS: Readonly<Record<string, { readonly log: string; readonly tests: boolean }>> = {
  "static checks": { log: "static", tests: false },
  check: { log: "check", tests: true },
  "real tools": { log: "tools", tests: true },
  "packaged journeys": { log: "package", tests: true },
  "shell journeys": { log: "shell", tests: true },
};

/**
 * Whether a failed step's `log`, with its `summary` (`failureSummary`), says
 * anything of the code.  One that runs tests may have failed before the first,
 * as when its display or its network guard didn't start.
 */
const judges = (tests: boolean, log: string, summary: string): boolean =>
  !tests ||
  summary.startsWith(CUT_SHORT) ||
  /^FAIL\s/m.test(summary) ||
  (summary.startsWith(STRAY) && passingVerdict(log));

/** A job as check.yml takes one (its `jobs` input says what each field is). */
export interface PlannedJob {
  readonly job: string;
  readonly runner: string;
  readonly part: string;
  readonly checks: number;
  readonly shard?: string;
  readonly split?: string;
  readonly [field: string]: unknown;
}

/**
 * The jobs of check.yml's whole run, from that file's `text`, this checkout's
 * unless given: the one place that lists them.  Throws when it finds none.
 */
export const wholeRun = (
  text: string = readFileSync(
    new URL("../../.github/workflows/check.yml", import.meta.url),
    "utf8",
  ),
): ReadonlyArray<PlannedJob> => {
  const list = /'(\[\{"job":[^']*\])'/.exec(text)?.[1];
  if (list === undefined) throw new Error("GitHub's check.yml lists no jobs as this reads them");
  return JSON.parse(list) as ReadonlyArray<PlannedJob>;
};

/** A job's name at home, where fewer machines share its files: `windows suite 2` is `windows suite`. */
const homeName = (job: string) => job.replace(/ \d+$/, "");

const indented = (text: string) => text.split("\n").map((l) => `  ${l}`);

/**
 * The verdict of an ended run from its jobs.  Red when a check of any job
 * failed and its log says so of the code, whatever became of the others; a
 * check cut off at its step's limit is one of those, with its cut-short line.  `logs` answers the logs a job
 * kept, by name without `.log`, undefined when it kept none; what it throws
 * passes through, for a caller to ask again.
 */
export const judgeRun = async (
  conclusion: string | null,
  jobs: ReadonlyArray<HostedJob>,
  logs: (job: HostedJob) => Promise<ReadonlyMap<string, string> | undefined>,
): Promise<Judged> => {
  if (conclusion === "success") return { answer: "passed" };
  const failures = new Map<string, Array<string>>();
  const red = jobs.flatMap((job) => {
    const failed = job.steps.filter((s) => s.conclusion === "failure" && s.name in CHECKS);
    return failed.length === 0 ? [] : [{ job, failed }];
  });
  // Side by side: a queue's driver waits for them.
  const all = await Promise.all(red.map(({ job }) => logs(job)));
  for (const [i, { job, failed }] of red.entries()) {
    const kept = all[i];
    const lines = failed.flatMap((s) => {
      const { log: check, tests } = CHECKS[s.name]!;
      const log = kept?.get(check);
      if (log === undefined) return [];
      const at = Date.parse(s.completed_at ?? "");
      const summary = failureSummary(log, { check, ...(Number.isNaN(at) ? {} : { at }) });
      return judges(tests, log, summary) ? indented(summary) : [];
    });
    if (lines.length === 0) continue;
    const name = homeName(job.name);
    failures.set(name, [...(failures.get(name) ?? []), ...lines]);
  }
  if (failures.size > 0)
    return {
      answer: "red",
      failures: [...failures].flatMap(([job, lines]) => [`${job} failed:`, ...lines]),
    };
  const broken = jobs
    .filter((j) => j.conclusion !== "success")
    .map((j) => {
      const step = j.steps.find((s) => s.conclusion !== "success" && s.conclusion !== "skipped");
      return `${j.name} ${j.conclusion ?? "never ended"}${step === undefined ? "" : ` in its step ${step.name}`}`;
    });
  return {
    answer: "unjudged",
    why: "broken",
    said: broken.join("; ") || `the run ended as ${conclusion ?? "nothing"} with no job to read`,
  };
};
