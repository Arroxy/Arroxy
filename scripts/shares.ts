// How test files are shared out between machines that run side by side.

/**
 * How long the suite's longest test files take, in seconds: the longest seen in
 * two green runs on GitHub's Linux and Windows machines (2026-12-24).  A stale
 * or missing time leaves the shares uneven and nothing else, so correct one
 * when a job of the suite runs well past the others.
 */
const SECONDS: Readonly<Record<string, number>> = {
  "packages/dev/test/scenarios.test.ts": 354,
  "packages/core/test/lists.test.ts": 335,
  "packages/dev/test/scenarios.more.test.ts": 294,
  "packages/core/test/tasks.test.ts": 179,
  "scripts/gate/commands.test.ts": 164,
  "packages/cli/test/cli.test.ts": 143,
  "scripts/dev.test.ts": 103,
  "packages/shell/test/daemon.test.ts": 100,
  "packages/blackbox/test/cli.test.ts": 96,
  "packages/blackbox/test/mcp.test.ts": 77,
  "scripts/queue/join-tests.test.ts": 73,
  "packages/journey/test/journey.test.ts": 72,
  "packages/blackbox/test/lists.test.ts": 71,
  "packages/blackbox/test/upgrade.test.ts": 59,
  "scripts/land-queue-blame.test.ts": 57,
  "packages/blackbox/test/journeys.test.ts": 57,
  "scripts/land-prechecks.test.ts": 41,
  "packages/blackbox/test/harness.test.ts": 33,
  "scripts/i18n/screens.test.ts": 31,
  "packages/blackbox/test/startup.test.ts": 27,
  "packages/dev/test/reaper.test.ts": 27,
  "scripts/land-queue-wait.test.ts": 26,
  "scripts/queue/public-twin.test.ts": 25,
  "packages/core/test/sites.test.ts": 24,
  "packages/client/test/force-stop.test.ts": 23,
  "scripts/land-queue-resume.test.ts": 21,
  "packages/blackbox/test/questions.test.ts": 19,
  "packages/blackbox/test/pacing.test.ts": 18,
  "packages/blackbox/test/refused.test.ts": 18,
  "scripts/land-reach.test.ts": 18,
  "packages/blackbox/test/extras.test.ts": 18,
  "packages/mcp/test/replace.test.ts": 17,
  "packages/blackbox/test/signins.test.ts": 17,
  "packages/renderer/test/design-tokens.test.ts": 17,
  "packages/shell/test/bundle.test.ts": 17,
  "scripts/queue/replay.test.ts": 16,
};
/** What a file not listed takes on average. */
const OTHER = 1.3;

/** The seconds test file `file`, by its path from the root, is taken to need. */
export const secondsOf = (file: string): number => SECONDS[file] ?? OTHER;

/**
 * `files` shared out between as many jobs as `starts` has, each with its head
 * start, a part of the whole work.  Heaviest first, each goes to the job with
 * the least work so far.  The same files give the same shares in whatever
 * order they come, so each job works out its own.
 */
export const spread = (
  files: ReadonlyArray<string>,
  weight: (file: string) => number,
  starts: ReadonlyArray<number>,
): ReadonlyArray<ReadonlyArray<string>> => {
  const weights = new Map(files.map((f) => [f, weight(f)]));
  const w = (f: string) => weights.get(f) ?? 0;
  const all = files.reduce((t, f) => t + w(f), 0);
  const jobs = starts.map((start) => ({ work: start * all, files: [] as Array<string> }));
  for (const f of files.toSorted((x, y) => w(y) - w(x) || x.localeCompare(y))) {
    const least = jobs.reduce((l, j) => (j.work < l.work ? j : l));
    least.files.push(f);
    least.work += w(f);
  }
  return jobs.map((j) => j.files);
};
