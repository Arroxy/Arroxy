// A red CI run whose only fault may be a test's own race: which test files
// failed it, and the passes alone that say so (gate.ts, `repeat --cause
// race`).  A race is on the candidate's own commit, so no fix can land for it
// without making another candidate; instead each failed file runs
// `RACE_PASSES` more times in a row, alone, on the same commit and each
// system it failed on.  One more failure is a break.  Passing never shows
// that Arroxy is right, since a race of its own passes too: the record then
// waits for someone to read the failure (record.ts, `unsteady/`).

import { STRAY } from "../ci-gate.ts";
import type { Job } from "../ci-wait.ts";
import { failingFiles, runsAlone } from "../queue/decide.ts";
import { KEPT_MARK } from "../queue/kept-journeys.ts";
import { CUT_SHORT } from "../vitest-progress.ts";

/** How many times in a row each failed file must pass. */
const RACE_PASSES = 3;

/** More failed files than this are a break, not a race. */
const RACE_FILES = 3;

/** How many runs alone of one file may say nothing before the gate starts no more of them. */
export const RACE_TRIES = 3;

const SYSTEMS = ["linux", "windows", "macos"] as const;

/** Each failed job of a run's record (`failuresOf`: a line naming the job, its lines indented). */
const jobsOf = (failures: ReadonlyArray<string>) => {
  const jobs: Array<{ readonly name: string; readonly lines: Array<string> }> = [];
  for (const l of failures)
    if (!/^\s/.test(l)) jobs.push({ name: l.replace(/ failed:?\s*$/, "").trim(), lines: [] });
    else jobs.at(-1)?.lines.push(l);
  return jobs;
};

/**
 * Whether failed tests are all a job's lines tell of: each check's part starts
 * at the first indent, a failed test's with FAIL and its error deeper
 * (`failureSummary`), so any other line there is another check's failure, an
 * error outside every test, a run cut short, or a record too long to keep whole.
 */
const onlyTests = (lines: ReadonlyArray<string>): boolean =>
  failingFiles(lines).length > 0 &&
  lines.every((l) => /^ {2}(FAIL\s|\s)/.test(l) || l.startsWith(`  ${KEPT_MARK}`));

/** Whether a job was run again, from `tasks`, every attempt of a run's jobs. */
export const ranAgain = (tasks: ReadonlyArray<Job>) =>
  new Set(tasks.map((t) => t.name)).size < tasks.length;

/**
 * What ended run `status` of one file alone showed, from its report and every
 * attempt of its jobs: `failed` when a test failed, or the tests began and
 * crashed or were cut off, in any attempt, or when it didn't pass and another
 * run `replaced` its report, so none can say; `passed` when its first attempt
 * did; `none` when nothing says a test failed, as in a run cancelled or
 * stopped before them, or one that left no report.
 */
export const showed = (
  status: string,
  report: ReadonlyArray<string>,
  tasks: ReadonlyArray<Job>,
  replaced = false,
): "passed" | "failed" | "none" => {
  const judged =
    failingFiles(report).length > 0 ||
    report.some((l) => l.includes(CUT_SHORT) || l.includes(STRAY)) ||
    (replaced && status !== "success");
  if (judged || (ranAgain(tasks) && tasks.some((t) => t.status === "failure"))) return "failed";
  return status === "success" && !ranAgain(tasks) ? "passed" : "none";
};

/**
 * `manual.yml`'s inputs for each run that can show a red run failed for a race, one a failed file and
 * system, set up as the jobs that failed it there; or why none can.
 * `failures` is the red run's record and `tasks` its jobs.  Refused when a
 * job was run again or didn't end by itself, failed for anything but a
 * test (a static check, a build, a job cut off at its limit) or has no
 * record, when more than `RACE_FILES` files failed, and when one can't run
 * alone where it failed.
 */
export const passesFor = (
  failures: ReadonlyArray<string>,
  tasks: ReadonlyArray<Job>,
):
  | { readonly passes: ReadonlyArray<Readonly<Record<string, string>>> }
  | { readonly refused: string } => {
  if (ranAgain(tasks)) return { refused: "a job of it was run again" };
  const open = tasks.find((t) => t.status !== "success" && t.status !== "failure");
  if (open !== undefined) return { refused: `its job ${open.name} ended ${open.status}` };
  const failed = tasks.filter((t) => t.status === "failure");
  const jobs = jobsOf(failures);
  if (jobs.length < failed.length)
    return {
      refused: `${failed.length} of its jobs failed and Forgejo holds the reports of ${jobs.length}: a job wrote none, or a later run of the commit replaced it`,
    };
  const other = jobs.filter((j) => !onlyTests(j.lines)).map((j) => j.name);
  if (other.length > 0)
    return { refused: `only a failed test repeats, and ${other.join(", ")} failed for more` };
  const files = failingFiles(failures);
  if (files.length > RACE_FILES)
    return { refused: `${files.length} test files failed, and more than ${RACE_FILES} is a break` };
  const passes: Array<Readonly<Record<string, string>>> = [];
  for (const file of files) {
    const on = jobs.filter((j) => failingFiles(j.lines).includes(file));
    for (const system of SYSTEMS) {
      const own = on.filter((j) => j.name.split(" ").includes(system));
      if (own.length === 0) continue;
      // The queue's own Windows runner is another machine than the rest's; a job's name lists its runner.
      const suiteRunner = failed.some((t) => {
        const values = t.name.replace(/^[^(]*\(|\)\s*$/g, "").split(", ");
        return values.includes("windows-suite") && own.some((j) => values.includes(j.name));
      });
      const runner =
        system === "linux"
          ? "docker"
          : system === "macos"
            ? "macos"
            : suiteRunner
              ? "windows-suite"
              : "windows";
      if (!runsAlone(file, runner === "macos" ? "windows" : runner))
        return { refused: `${file} can't run alone on ${system}` };
      passes.push({
        runner,
        file,
        repeat: String(RACE_PASSES),
        runtime: system === "linux" ? "node" : "electron",
        // The suite's and the screens' steps have no real tools set up and no virtual display.  One
        // macOS job runs every step, so there the file's name says which was its.
        like: (
          system === "macos"
            ? !/\.(tools|journey)\.test\./.test(file)
            : own.every((j) => /\b(suite|screens)\b/.test(j.name))
        )
          ? "suite"
          : "journeys",
      });
    }
    if (!passes.some((p) => p["file"] === file))
      return { refused: `no failed job's name says on which system ${file} failed` };
  }
  return { passes };
};
