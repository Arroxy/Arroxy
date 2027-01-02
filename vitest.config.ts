// Groups by what a test file runs.  Each group's time limit, per test and
// per hook, guards against a hang, well past what a loaded runner takes: 60 s
// in process, 120 s for a file that starts real processes, such as a daemon,
// a tool, a browser, PowerShell or taskkill, and 300 s for the packaged app,
// whose tests install it for real.  A limit fails a run only for a test that
// hangs; a slow one is measured against its group's budget (`budgets`) and
// fails nothing.  The limit belongs to the group, never to one test.

import os from "node:os";
import path from "node:path";
import { configDefaults, defineConfig } from "vitest/config";
import { BaseSequencer, type TestSpecification, type VitestPluginContext } from "vitest/node";
import { notRun, windowShut } from "./scripts/app-window.ts";
import { secondsOf, spread } from "./scripts/shares.ts";

// The test files that take longest on the gate's runners, longest first, by
// their median time in the queue's Windows jobs, the slower OS (2026-11-21).
// Vitest orders a run with no results cache, as every CI job is, by file
// size, so a small file that runs long starts late and ends its group:
// scenarios.test.ts started 125 s into Windows' suite and ended its group
// about 100 s after the rest.  These start first, each within its own group
// (`sequence.groupOrder`), and the rest keep Vitest's order after them.
// headroom.ts flags a file past 60 s that isn't here.
export const slowestFirst = [
  "packages/renderer/test/screens/pseudoXA.test.ts",
  "packages/renderer/test/screens/pseudoXB.test.ts",
  "scripts/land-queue-callers.test.ts",
  "scripts/land.test.ts",
  "scripts/land-queue.test.ts",
  "scripts/land-github.test.ts",
  "scripts/land-queue-blame.test.ts",
  "scripts/land-queue-next.test.ts",
  "packages/dev/test/scenarios.test.ts",
  "packages/dev/test/scenarios.more.test.ts",
  "packages/shell/test/packaged.package.test.ts",
  "packages/engine-ytdlp/test/fetch.tools.test.ts",
  "packages/blackbox/test/media.tools.test.ts",
  "packages/core/test/media.tools.test.ts",
  "packages/blackbox/test/extras.tools.test.ts",
  "packages/blackbox/test/media.partway.tools.test.ts",
  "packages/blackbox/test/media.misbehaving.tools.test.ts",
  "scripts/land-review.test.ts",
  "scripts/land-prechecks.test.ts",
  "scripts/land-queue-wait.test.ts",
  "packages/shell/test/app.journey.test.ts",
  "scripts/land-kill.test.ts",
  "scripts/land-kill-late.test.ts",
  "scripts/land-reach.test.ts",
  "scripts/land-refusals.test.ts",
  "scripts/land-queue-status.test.ts",
  "scripts/land-queue-resume.test.ts",
  "scripts/land-kill-no-run.test.ts",
  "packages/journey/test/journey.package.test.ts",
  "scripts/dev.test.ts",
  "scripts/gate/commands.test.ts",
  "packages/cli/test/cli.test.ts",
  "packages/core/test/lists.test.ts",
  "packages/core/test/tasks.test.ts",
];

type Spec = Pick<TestSpecification, "moduleId"> & {
  readonly project: {
    readonly config: Pick<TestSpecification["project"]["config"], "root" | "sequence">;
  };
};

const fileOf = (s: Spec) =>
  path.relative(s.project.config.root, s.moduleId).replaceAll("\\", "/");

/** `specs` with `list`'s files first, in its order, each kept within its group. */
export const listedFirst = <S extends Spec>(
  specs: ReadonlyArray<S>,
  list: ReadonlyArray<string>,
): Array<S> => {
  const rank = (s: S) => {
    const i = list.indexOf(fileOf(s));
    return i === -1 ? list.length : i;
  };
  return specs.toSorted(
    (a, b) =>
      a.project.config.sequence.groupOrder - b.project.config.sequence.groupOrder ||
      rank(a) - rank(b),
  );
};

/**
 * A run's files: `slowestFirst`'s first, and without those that open Arroxy's
 * window where it stays shut (scripts/app-window.ts).  Vitest hands over the
 * files the run's filters matched, so it holds however they were named.  A
 * `--shard` is an even share of their time (scripts/shares.ts), where
 * Vitest's own takes them by a hash of their names.
 */
class RunFiles extends BaseSequencer {
  override async shard(files: Array<TestSpecification>): Promise<Array<TestSpecification>> {
    const { index, count } = this.ctx.config.shard!;
    const all = [...new Set(files.map(fileOf))];
    const mine = new Set(spread(all, secondsOf, Array<number>(count).fill(0))[index - 1]);
    return files.filter((s) => mine.has(fileOf(s)));
  }

  override async sort(files: Array<TestSpecification>): Promise<Array<TestSpecification>> {
    const shut = (s: TestSpecification) =>
      windowShut && [...packaged, ...journeys].some((g) => path.matchesGlob(fileOf(s), g));
    const left = files.filter(shut).map(fileOf).sort();
    if (left.length > 0) {
      const say = () => console.error(`\n${notRun(left)}`);
      // Last, whatever the reporter, where whoever reads only a run's end sees
      // it; a watch has no end to wait for.
      if (this.ctx.config.watch) say();
      else this.ctx.onClose(say);
      // A run of nothing else fails, so it never passes having run nothing.
      if (left.length === files.length)
        throw new Error("no test ran: every file this run was given is left out on this Mac");
    }
    return listedFirst(await super.sort(files.filter((s) => !shut(s))), slowestFirst);
  }
}

// Where the checkout's own tests live.  Only there: a copy elsewhere in the
// checkout, such as the sandbox a killed Stryker run leaves in
// `.stryker-tmp/`, is never the checkout's test.
const tests = ["packages/*/test/**/*.test.ts", "scripts/**/*.test.ts"];

const packaged = ["packages/*/test/**/*.package.test.ts"];
const journeys = ["packages/shell/test/**/*.journey.test.ts"];
const screens = "packages/renderer/test/screens/**/*.test.ts";
// The screens test files this job runs (scripts/queue/screens.ts), a JSON list
// check.yml sets; unset, all of them.  With none, as on Windows, the run has no
// screens project, so its global setup, which builds the renderer, doesn't run.
// It narrows only the run that reads it: taken out of the environment here,
// before any worker starts, so a vitest that one of the run's tests starts
// (suite.test.ts, the pre-check's `vitest related`) sees every screens file.
const screensPicked = ((): ReadonlyArray<string> | undefined => {
  const picked = process.env["ARROXY_SCREENS"];
  delete process.env["ARROXY_SCREENS"];
  if (picked === undefined || picked === "") return undefined;
  const list: unknown = JSON.parse(picked);
  if (!Array.isArray(list) || list.some((f) => typeof f !== "string"))
    throw new Error("ARROXY_SCREENS is not a JSON list of test files");
  return list as ReadonlyArray<string>;
})();
const realTools = "packages/*/test/**/*.tools.test.ts";
// The screens journeys that run the real tools: real-tools tests that need
// the screens project's renderer build and browser, a project of their own.
const screensTools = "packages/renderer/test/screens/**/*.tools.test.ts";
// Conversions on a real graphics card: named `.cards.ts`, never in the
// gate, whose machines have no card, so the checks would observe nothing;
// a manual run on a machine with one asks for them.
const realCards = "packages/*/test/**/*.cards.ts";
// Runs of the real engines for texts, from the folder `ARROXY_ENGINES` names
// (scripts/engines/build.ts): engines.yml's, which builds it.  No tools cache
// holds them until they are published, so the gate has nothing to run.
const textEngines =
  process.env["ARROXY_ENGINES"] === undefined ? [] : ["packages/*/test/**/*.engines.ts"];
// The real-tool journeys whose tests take past the 30 s budget the other
// groups that start processes have: a group of their own until each fits.
const realToolsAt120 = [
  "packages/blackbox/test/media.tools.test.ts",
  "packages/blackbox/test/media.partway.tools.test.ts",
  "packages/blackbox/test/media.misbehaving.tools.test.ts",
  "packages/core/test/media.tools.test.ts",
  "packages/core/test/minter.tools.test.ts",
  "packages/core/test/overlap.tools.test.ts",
  "packages/engine-gallerydl/test/gallerydl.tools.test.ts",
  "packages/engine-ytdlp/test/cookies.tools.test.ts",
  "packages/engine-ytdlp/test/fetch.tools.test.ts",
  "packages/engine-ytdlp/test/listing.tools.test.ts",
  "packages/engine-ytdlp/test/siteproof.tools.test.ts",
];

/**
 * Test files no run on Windows takes: `pnpm land`'s own, the queue's and the
 * release gate's, since those run on macOS and Linux, never on Windows.
 * There, where git and process starts are several times slower, they were a
 * large part of the suite's time.  Of the queue's, those of what a Windows job
 * runs too (ci-gate.ts) stay, and of the gate's, the one of how it drives a
 * Windows machine.  And the queue's whole stories: their clock stands still but
 * for the story, and there the core has Windows hide a folder by a program of
 * its own, which takes real time.
 */
const notOnWindows = [
  "packages/core/test/bad-answers.test.ts",
  "packages/core/test/simulation/simulation.test.ts",
  "scripts/land*.test.ts",
  "scripts/gate/{answer,behind,carried,commands,config,cut,gate,github,hosted,judge,macos,race,record,vault}.test.ts",
  "scripts/queue/{added-links,decide,forgejo,public-scan,public-twin,quarantine-lift,rejoin,replay,store,tools-check,tools-passed,wake}.test.ts",
];

/**
 * Test files only a run on Linux takes: the checks of yt-dlp's and gallery-dl's
 * signed checksums, which run gpgv, in a Linux job alone (tools.yml).  Neither
 * macOS nor its runner has gpgv.
 */
const onlyOnLinux = ["scripts/tools/gallerydl.test.ts", "scripts/tools/ytdlp.test.ts"];

/** Test files a run on this computer's system leaves out. */
export const leftOut = [
  ...(process.platform === "win32" ? notOnWindows : []),
  ...(process.platform === "linux" ? [] : onlyOnLinux),
];

// The black-box suite and each in-process file that starts a process of
// its own.
const startsProcesses = [
  "packages/blackbox/test/**/*.test.ts",
  "packages/answers/test/programs.test.ts",
  "packages/core/test/spawner.test.ts",
  "packages/core/test/exit.test.ts",
  "packages/core/test/host-search.test.ts",
  "packages/core/test/host-windows.test.ts",
  "packages/core/test/recycle.test.ts",
  "packages/core/test/update.test.ts",
  "packages/client/test/force-stop.test.ts",
  "packages/client/test/open-app.test.ts",
  "packages/cli/test/pipe.test.ts",
  "packages/dev/test/**/*.test.ts",
  "packages/engine-ytdlp/test/capture.test.ts",
  "packages/journey/test/journey.test.ts",
  "packages/mcp/test/replace.test.ts",
  "packages/os/test/commandLine.test.ts",
  "packages/os/test/launch.test.ts",
  "packages/os/test/os.test.ts",
  "packages/shell/test/bundle.test.ts",
  "packages/shell/test/command.test.ts",
  "packages/shell/test/packaging.test.ts",
  "packages/shell/test/relay.test.ts",
  "packages/shell/test/daemon.test.ts",
  "packages/shell/test/install.test.ts",
  "packages/shell/test/installTerminal.test.ts",
  "scripts/release-build.load.test.ts",
  "scripts/tools/build.test.ts",
  "scripts/tools/gallerydl.test.ts",
  "scripts/tools/ytdlp.test.ts",
  "scripts/app-window.test.ts",
  "scripts/ci-artifact.test.ts",
  "scripts/ci-evidence.test.ts",
  "scripts/ci-retry.test.ts",
  "scripts/ci-wait.test.ts",
  "scripts/dev.test.ts",
  "scripts/gate/commands.test.ts",
  "scripts/gate/machine.test.ts",
  "scripts/gate/vault.test.ts",
  "scripts/heavy-run.test.ts",
  "scripts/install.test.ts",
  "scripts/land*.test.ts",
  "scripts/queue/replay.test.ts",
  "scripts/queue/store.test.ts",
  "scripts/queue/join-tests.test.ts",
  "scripts/red-run.test.ts",
  "scripts/vitest-titles.test.ts",
];

/**
 * Keeps every module that calls `import.meta.glob` out of Vitest's file cache
 * of transformed modules, which keys a module by its source alone, while what
 * a glob matches changes with no edit to the module that holds it. Vitest
 * leaves out only a call written with no type argument: one with a type
 * argument, such as the window's catalog loader's
 * (`packages/renderer/src/lib/i18n.ts`), would be read from the cache and miss
 * a catalog added after it was written. Every project extends the root
 * config, so each gets it.
 */
export const globsUncached = {
  name: "arroxy:globs-uncached",
  configureVitest: ({ defineCacheKeyGenerator }: VitestPluginContext) =>
    defineCacheKeyGenerator(({ sourceCode }) =>
      /\bimport\.meta\.glob\b/.test(sourceCode) ? false : undefined,
    ),
};

/**
 * The Mac's heavy-work limit (scripts/heavy.ts): a run waits for a slot
 * before its first file.  The root's global setups run after every
 * project's, so a project with setups of its own (a package build, a
 * renderer build) lists it first: they are heavy work too.
 */
const HEAVY = "scripts/heavy.setup.ts";
const PROGRAMS = "packages/dev/test/programs.setup.ts";
const PROGRESS = "./scripts/vitest-progress.ts";

/**
 * A Linux machine with under 12 GB, as the CI's Linux runners (8 GB), where
 * the suite runs fewer files at a time so its peaks fit (the root's and the
 * screens project's `maxWorkers`).  Windows' runners have 8 GB too but never
 * ran out, and their suite step is the tighter on time.
 */
const tightLinux = process.platform === "linux" && os.totalmem() < 12 * 2 ** 30;

/** A hang guard for a group whose tests start processes, browsers or the real tools. */
const STARTS = 120_000;

/**
 * Each project's budget for one test, by the name its runs print: what a
 * test should take at most on the gate's slowest runner, far under its hang
 * guard.  `pnpm land --status` names each test past 40% of its budget
 * (scripts/headroom.ts), which fails no run.  A project without one is
 * measured against its limit.
 */
export const budgets: Readonly<Record<string, number>> = {
  "in process": 5_000,
  processes: 30_000,
  "real tools": 30_000,
  "real tools, 120 s": 120_000,
  packages: 120_000,
  "shell journeys": 30_000,
  screens: 45_000,
  "screens, real tools": 45_000,
};

export default defineConfig({
  plugins: [globsUncached],
  test: {
    // Outside CI, at most six files at a time, as a developer's machine runs
    // other work beside: on an 18-core Mac six took the core's tests 3.3 GB in
    // place of 5.9, and no longer (2026-12-24).
    // In CI, five files at a time on a tight Linux machine, else vitest's default:
    // at seven, the default on the runners' eight cores, the first minute of
    // the groups before the screens took the guest to 7.8 of its 8 GB, and
    // four runs were killed there (exit 137, 2026-12-09).  Summed over the
    // run's processes (an 18-core Mac, screens three at a time, 2026-12-10),
    // that minute peaked 0.5 GB lower at six and 0.8 GB lower at five, which
    // took under a minute more: five left the guest about 1 GB then.
    ...(tightLinux
      ? { maxWorkers: 5 }
      : process.env["CI"] === "true"
        ? {}
        : { maxWorkers: Math.min(6, Math.max(1, os.availableParallelism() - 1)) }),
    // A worker's heap for what lasts, in MB, Buffers not counted.  With memory
    // to spare Node leaves garbage lying, and a runner has none: files that need
    // 0.6 GB took 2 to 3 GB, and four side by side killed a worker on a runner
    // with 8 GB (2026-12-26).  The five largest files pass at half of it, so one
    // that meets it keeps what it should let go of.  Its worker then ends as one
    // killed from outside, and the run's log names the file.
    execArgv: ["--max-old-space-size=1536"],
    testTimeout: 60_000,
    hookTimeout: 60_000,
    // A title keeps the whole of a row's `$name`: vitest cuts it at 40
    // characters by default, so a pattern written from the row's full value
    // (`-t`, a flake check's) matched no test, and rows that differ after their
    // 40th character shared one title.
    taskTitleValueFormatTruncate: 0,
    // The run's end waits this long for global teardowns, then exits: the
    // screens' teardown stops the journeys' leftover dev daemons, each
    // draining up to `DRAIN_MS` (60 s, @arroxy/dev) before its fixture
    // site ends.
    teardownTimeout: 75_000,
    globalSetup: [HEAVY],
    sequence: { sequencer: RunFiles },
    // In CI, each file's start and end are marked in the log, so a run killed
    // midway still names the files it was running (scripts/vitest-progress.ts).
    reporters: process.env["CI"] === "true" ? ["default", PROGRESS] : ["default"],
    projects: [
      {
        extends: true,
        test: {
          name: "in process",
          include: tests,
          exclude: [
            ...configDefaults.exclude,
            ...startsProcesses,
            realTools,
            ...packaged,
            ...journeys,
            screens,
            ...leftOut,
          ],
        },
      },
      {
        extends: true,
        test: {
          name: "processes",
          include: [...startsProcesses, `!${realTools}`, ...leftOut.map((f) => `!${f}`)],
          globalSetup: [HEAVY, PROGRAMS],
          testTimeout: STARTS,
          hookTimeout: STARTS,
        },
      },
      // The journeys that run the real tools, such as yt-dlp merging with
      // FFmpeg.  The first hook to set a tool up downloads and unpacks it
      // (about 85 MB for the daemon's), which on a loaded Windows runner takes
      // more than 30 s.
      {
        extends: true,
        test: {
          name: "real tools",
          // Negated, here and in "processes", rather than in `exclude`, which
          // in a project replaces the root's, and with it the CLI's
          // `--exclude` (test:local's).
          include: [realTools, ...realToolsAt120.map((f) => `!${f}`), `!${screensTools}`],
          globalSetup: [HEAVY, PROGRAMS],
          testTimeout: STARTS,
          hookTimeout: STARTS,
        },
      },
      {
        extends: true,
        test: {
          name: "real tools, 120 s",
          include: realToolsAt120,
          globalSetup: [HEAVY, PROGRAMS],
          testTimeout: STARTS,
          hookTimeout: STARTS,
        },
      },
      {
        extends: true,
        test: {
          name: "text engines",
          include: textEngines,
          testTimeout: STARTS,
          hookTimeout: STARTS,
        },
      },
      // A package installs, runs and updates itself: slower than a process,
      // its slowest test 80 s on a loaded Windows runner.
      // One file at a time: on Windows a packaged app reaches the real
      // user's PATH, Run key and default data folder whatever home a test
      // gives it, since Electron finds AppData through the OS.
      // On macOS only in CI or when asked for (`windowShut`).
      {
        extends: true,
        test: {
          name: "packages",
          include: packaged,
          testTimeout: 300_000,
          hookTimeout: 300_000,
          fileParallelism: false,
        },
      },
      // The shell as an app: Electron on its own files, on a dev scenario's
      // data folder; the renderer is built once for all of them.  On macOS
      // only in CI or when asked for (`windowShut`).
      {
        extends: true,
        test: {
          name: "shell journeys",
          include: journeys,
          // Vitest runs a project's setups before it orders the files, so a
          // run that leaves these out must not build the renderer for them.
          ...(windowShut
            ? {}
            : { globalSetup: [HEAVY, PROGRAMS, "packages/shell/test/journey.setup.ts"] }),
          fileParallelism: false,
          testTimeout: STARTS,
          hookTimeout: STARTS,
        },
      },
      // The renderer's screen checks and journeys: one build served to
      // every file (serve.ts), each driving a browser; a journey also runs
      // a dev daemon of its own in a folder of its own (journey.ts), so
      // files share only the build; each browser keeps its clipboard to
      // itself.  Four at a time, or three on Linux with under 12 GB, in a
      // group of their own after the files that run side by side
      // (vitest runs a project with a worker limit of its own only in a
      // group of its own): each file's browser and daemons are heavy, and
      // one at a time added the project's whole time to a run.  At four,
      // this group was the run's peak and ran the 8 GB Linux runners out of
      // memory mid-run (killed, exit 137, 2026-12-09).  Summed over the
      // run's processes, with seven workers before it as vitest then gave the
      // runners' eight cores (an 18-core Mac, 2026-12-10), four peaked at
      // 8.2 GB against 6.5 GB before this group; three at 6.9 GB, 2.7
      // minutes slower; with two the run's peak came before it, 7.6 minutes
      // slower.  A test's budget is 45 s, not the 30 s of the groups above:
      // each journey starts a daemon, a fixture site and a browser context
      // before it acts, about 7 s on a loaded Windows runner.
      ...(screensPicked?.length === 0
        ? []
        : [
            {
              extends: true as const,
              test: {
                name: "screens",
                include: [...(screensPicked ?? [screens]), `!${screensTools}`],
                globalSetup: [
                  HEAVY,
                  PROGRAMS,
                  "packages/renderer/test/screens/serve.ts",
                  "packages/renderer/test/screens/journeys.setup.ts",
                ],
                maxWorkers: tightLinux ? 3 : 4,
                sequence: { groupOrder: 1 },
                testTimeout: STARTS,
                hookTimeout: STARTS,
              },
            },
          ]),
      // The screens journeys on the real tools: the screens project's build
      // and browser, a tool's first unpacking in a hook, and one file at a
      // time in a group of their own.  CI runs them in Linux's journeys job
      // alone (check.yml), whose runner has Chromium.
      {
        extends: true,
        test: {
          name: "screens, real tools",
          include: [screensTools],
          globalSetup: [
            HEAVY,
            PROGRAMS,
            "packages/renderer/test/screens/serve.ts",
            "packages/renderer/test/screens/journeys.setup.ts",
          ],
          maxWorkers: 1,
          sequence: { groupOrder: 2 },
          testTimeout: STARTS,
          hookTimeout: STARTS,
        },
      },
      ...(process.env["ARROXY_REAL_CARDS"] === "1"
        ? [
            {
              extends: true as const,
              test: {
                name: "real cards",
                include: [realCards],
                testTimeout: 120_000,
                hookTimeout: 120_000,
              },
            },
          ]
        : []),
    ],
  },
});
