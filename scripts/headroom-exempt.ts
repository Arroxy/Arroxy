// The tests the gate lets pass its headroom rule (`headroomFailures`) when a
// branch of a stack edits them: those that were past 40% of their limit in 3 of
// a job's latest 5 queue runs on 2026-11-27, each with what will make it fast.
// An entry is for one job, since the same test runs in the Linux and the
// Windows suites with its own times.  The commit that makes a test fast,
// splits it or removes it removes its entry.  No test joins: a new slow test is
// made fast or split, never listed (CONTRIBUTING.md, Tests).

/** A test a job's headroom rule lets pass, and what will make it fast. */
export interface Exempt {
  /** The gate job it runs in, as `JOB_NAME` has it: `windows suite`, `linux suite`, `windows journeys`, `linux journeys`. */
  readonly job: string;
  /** As `describeFlagged` names it: its file, its groups and its own name, joined by ` > `. */
  readonly test: string;
  /** What will make it fast, in words, such as `fewer git processes per queue look`. */
  readonly fix: string;
}

export const exempt: ReadonlyArray<Exempt> = [
  {
    job: "windows journeys",
    test: "packages/shell/test/packaged.package.test.ts > Install downloads the newer installer the feed lists, Quit drains the daemon, the installer runs silently over the install and the app starts again, and a WinGet install stays WinGet's",
    fix: "a headroom rule of their own for journeys that run a real installer: no split avoids this one's two silent installs and two app starts",
  },
  {
    job: "windows journeys",
    test: "packages/shell/test/packaged.package.test.ts > an install WinGet runs is WinGet's until an uninstall, and an install after that isn't",
    fix: "a headroom rule of their own for journeys that run a real installer: no split avoids this one's two silent installs and two app starts",
  },
];
