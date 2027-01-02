// Mutation reports, by hand and never in the gate: `pnpm mutants` makes
// small wrong edits to the pure logic below and lists each one no test
// catches.  One file, which a change writing its tests may run:
// `pnpm mutants --mutate packages/core/src/verbs.ts`.  The whole scope runs
// about once a month, on a CI runner (.forgejo/workflows/mutants.yml), or for
// an open item about its findings.  A rerun after a small change:
// `pnpm mutants --incremental`.  The report is `reports/mutants/index.html`;
// the whole scope took 31 minutes on the Mac (2026-11-11).
//
// Only code that runs no process, makes no request and needs no tool is
// mutated, and only the two packages' in-process tests judge it, the core's
// judging the contract's mutants too (vitest.stryker.config.ts).
/** @type {import("@stryker-mutator/api/core").PartialStrykerOptions} */
export default {
  testRunner: "vitest",
  vitest: { configFile: "vitest.stryker.config.ts" },
  plugins: ["@stryker-mutator/vitest-runner"],
  coverageAnalysis: "perTest",
  // One test process per core loaded the whole machine; this leaves room for
  // other work on it.
  concurrency: 6,
  mutate: [
    "packages/core/src/planner.ts",
    "packages/core/src/ranking.ts",
    "packages/core/src/names.ts",
    "packages/core/src/settings.ts",
    "packages/core/src/verbs.ts",
    "packages/contract/src/codec.ts",
    "packages/contract/src/decode.ts",
  ],
  // The sandbox holds only what the run needs: the two packages and the
  // tests that judge them, and the setup files Vitest's config loads.  A
  // test left out of it doesn't exist there, so Vitest's related mode can't
  // pick it.  (Stryker's own `testFiles` turns every mutant that runs while
  // a module loads into one tested only after loading, so most of the
  // contract's mutants would wrongly survive.)
  ignorePatterns: [
    "/*",
    "!/package.json",
    "!/tsconfig.base.json",
    "!/vitest.config.ts",
    "!/vitest.stryker.config.ts",
    "!/scripts",
    "/scripts/*",
    "!/scripts/app-window.ts",
    "!/scripts/heavy.ts",
    "!/scripts/heavy.setup.ts",
    "!/scripts/launch.ts",
    "!/scripts/shares.ts",
    "!/packages",
    "/packages/*",
    "!/packages/core",
    "!/packages/contract",
    "/packages/*/test/*.test.ts",
    "!/packages/core/test/planner.test.ts",
    "!/packages/core/test/names.test.ts",
    "!/packages/core/test/settings.test.ts",
    "!/packages/core/test/library.test.ts",
    "!/packages/core/test/tasks.test.ts",
    "!/packages/contract/test/contract.test.ts",
  ],
  reporters: ["clear-text", "progress", "html", "json"],
  htmlReporter: { fileName: "reports/mutants/index.html" },
  jsonReporter: { fileName: "reports/mutants/mutants.json" },
  incrementalFile: "reports/mutants/incremental.json",
  clearTextReporter: { allowColor: false, logTests: false, maxTestsToLog: 0 },
  thresholds: { high: 80, low: 60, break: null },
};
