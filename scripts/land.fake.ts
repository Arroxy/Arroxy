// The fake Forgejo and the repositories that scripts/land*.test.ts share:
// the tests are split into files so that vitest runs them side by side.

import { afterEach, beforeEach, expect } from "vitest";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { POLL_MS, Refused, type OpenJob, type Run, type Status } from "./ci-wait.ts";
import { git, gitOk } from "./git.ts";
import {
  drive,
  ensureDriven,
  land,
  LANDED,
  type LandDeps,
  NO_VERDICT,
  onNextCheckout,
  REENSURE_MS,
} from "./land.ts";
import { OutOfReach } from "./queue/forgejo.ts";
import { readState, STATE_REF, type State, transact } from "./queue/store.ts";
import { readVerdict } from "./queue/verdicts.ts";

// A temporary repository with a bare remote standing in for `forgejo`, its
// main checkout on `next`, and a fake Forgejo that sees every push to the
// remote (from the remote's reflogs) as Forgejo would: a branch push
// gets no run, nor does one to `queue`, and a dispatch there a run whose
// verdict is a function of the pushed tree, red when every file of a
// `breaks` set is in it.  The fake records a violation when `next` moves to
// a commit with no passed run on `queue`, when a commit gets a second
// `queue` run after one that didn't end cancelled, and when a new stack's run
// cancels one going on `queue`.  Run and status shapes are
// hand-written, modeled on ci-wait.test.ts's captured ones.  Every caller
// shares one clock, which moves only when every running caller sleeps.

process.env["GIT_AUTHOR_NAME"] = process.env["GIT_COMMITTER_NAME"] = "t";
process.env["GIT_AUTHOR_EMAIL"] = process.env["GIT_COMMITTER_EMAIL"] = "t@example.com";
process.env["GIT_CONFIG_COUNT"] = "1";
process.env["GIT_CONFIG_KEY_0"] = "commit.gpgsign";
process.env["GIT_CONFIG_VALUE_0"] = "false";

export let root: string;
export let remote: string;
export let main: string;
/** `next` commits pushed by hand rather than by the queue, which the fake allows. */
export let outside: Set<string>;

export const T0 = Date.UTC(2026, 10, 13, 9, 0);
export const MINUTE = 60_000;
const WEEK_MS = 7 * 24 * 60 * MINUTE;
/** How long a run on `queue` takes. */
export const RUN_MS = MINUTE;

/** `text` written to `file` in `cwd`, its folders made as needed. */
const write = (cwd: string, file: string, text: string): void => {
  mkdirSync(dirname(join(cwd, file)), { recursive: true });
  writeFileSync(join(cwd, file), text);
};

export const commit = (cwd: string, file: string, text: string): string => {
  write(cwd, file, text);
  git(["add", file], cwd);
  git(["commit", "-qm", `${file}: ${text}`], cwd);
  return git(["rev-parse", "HEAD"], cwd).trim();
};

/** `files` (path to text) written and committed together in `cwd`: one commit, not one per file. */
export const commitFiles = (cwd: string, files: Readonly<Record<string, string>>): string => {
  for (const [file, text] of Object.entries(files)) write(cwd, file, text);
  git(["add", ...Object.keys(files)], cwd);
  git(["commit", "-qm", `${Object.keys(files).join(", ")}`], cwd);
  return git(["rev-parse", "HEAD"], cwd).trim();
};

/** A worktree on a new branch from `forgejo/next`, one commit ahead and pushed. */
export const branchWith = (name: string, file = `${name}.txt`, text = name): string => {
  const dir = join(root, name);
  git(["worktree", "add", "-q", "-b", name, dir, "forgejo/next"], main);
  commit(dir, file, text);
  git(["push", "-q", "forgejo", name], dir);
  return dir;
};

/** The commit another clone pushes to `forgejo`'s `next`, as an older land would. */
export const moveNext = (file: string, text: string): string => {
  const other = join(root, `other-${file}`);
  git(["clone", "-q", remote, other]);
  git(["checkout", "-q", "next"], other);
  const sha = commit(other, file, text);
  outside.add(sha);
  git(["push", "-q", "origin", "next"], other);
  return sha;
};

/** A worktree on a new branch from `forgejo/next` whose one commit changes all of `files`, pushed. */
export const branchWithFiles = (name: string, files: Readonly<Record<string, string>>): string => {
  const dir = join(root, name);
  git(["worktree", "add", "-q", "-b", name, dir, "forgejo/next"], main);
  commitFiles(dir, files);
  git(["push", "-q", "forgejo", name], dir);
  return dir;
};

/** One commit of `files` on the main checkout's `next`, pushed by hand and fetched. */
export const commitFilesOnNext = (files: Readonly<Record<string, string>>): void => {
  outside.add(commitFiles(main, files));
  git(["push", "-q", "forgejo", "next"], main);
  git(["fetch", "-q", "forgejo"], main);
};

/** A commit on the main checkout's `next`, pushed by hand and fetched. */
export const commitOnNext = (file: string, text: string): void => {
  outside.add(commit(main, file, text));
  git(["push", "-q", "forgejo", "next"], main);
  git(["fetch", "-q", "forgejo"], main);
};

export const remoteRef = (ref: string): string | undefined => {
  try {
    return git(["rev-parse", "--verify", "--quiet", ref], remote).trim();
  } catch {
    return undefined;
  }
};

export const nextLog = (): ReadonlyArray<string> =>
  git(["log", "--format=%s", "refs/heads/next"], remote).trim().split("\n");

/**
 * A shared clock: `sleep` parks a caller, and time moves once every caller is
 * parked, every driver a caller started (`Fake.drives`) among them.
 */
class Clock {
  now = T0;
  private members = 0;
  private drivers = 0;
  private parked: Array<{
    readonly at: number;
    readonly go: () => void;
    readonly driver: boolean;
  }> = [];
  enter(n: number): void {
    this.members += n;
  }
  leave(): void {
    this.members--;
    this.tick();
  }
  /** A driver starts, or (-1) ends. */
  driving(n: 1 | -1): void {
    this.drivers += n;
    this.tick();
  }
  sleep(ms: number, driver = false): Promise<void> {
    // A wait that never ends would spin here for good, starving the test's own timeout.
    if (this.now - T0 > WEEK_MS)
      return Promise.reject(new Error("the fake clock ran a week: a wait never ends"));
    return new Promise((go) => {
      this.parked.push({ at: this.now + ms, go, driver });
      this.tick();
    });
  }
  private tick(): void {
    if (this.parked.length === 0) return;
    const drivers = this.parked.filter((p) => p.driver).length;
    const others = this.parked.length - drivers;
    // A caller not counted in (a test calling land itself) is the only one;
    // with drivers running, they are the ones.
    if (
      this.drivers === 0
        ? others < Math.max(this.members, 1)
        : drivers < this.drivers || others < this.members
    )
      return;
    this.now = Math.max(this.now, Math.min(...this.parked.map((p) => p.at)));
    const due = this.parked.filter((p) => p.at <= this.now);
    this.parked = this.parked.filter((p) => p.at > this.now);
    for (const p of due) p.go();
  }
}

type Ending = "success" | "failure" | "cancelled";

/**
 * What a failed run no test of its tree breaks records, naming no failing
 * test (`queueRuns`' "failure"): a test run cut short, hand-written on the
 * model of ci-gate.ts's `cutShort` line for a Windows suite stopped at its
 * step's limit.  An "outage" records nothing, as a job whose runner was lost
 * before its report step.
 */
const CUT_SHORT_RECORD =
  "cut short: check stopped at 14:31:07Z, 29.8 min after its first file started, with no summary: its step's limit, or a kill such as exit 137 (out of memory); still running: packages/renderer/test/screens/queue.test.ts (21.4 min)";

interface FakeRun {
  readonly id: number;
  readonly sha: string;
  readonly branch: string;
  readonly created: number;
  /** Absent: the run never ends. */
  readonly ends: number | undefined;
  /** While its later jobs wait for a runner after its first ran: no job runs. */
  readonly waits?: { readonly from: number; readonly to: number };
  readonly ending: () => Ending | "none";
  readonly test: string | undefined;
  /** How it failed with no `test`: cut short (`CUT_SHORT_RECORD`), or lost with no record. */
  readonly unnamed?: "failure" | "outage";
  /** The workflow it ran, when not `check.yml`: a dispatch of a test alone (`Fake.probes`). */
  readonly workflow?: string;
  /** The gate job that reported its failure (`breaks`' `job`). */
  readonly job?: string;
}

/** `run` after `caller` has slept `ms` on the shared clock: a landing that starts later than the others. */
export const after = async <T>(caller: Caller, ms: number, run: () => Promise<T>): Promise<T> => {
  if (ms > 0) await caller.deps.sleep(ms);
  return run();
};

/** A process killed at a point of its landing. */
export class Crash extends Error {}

export interface Caller {
  readonly deps: LandDeps;
  readonly lines: Array<string>;
  readonly errors: Array<string>;
}

export interface Fake extends Caller {
  readonly clock: Clock;
  /** Commits whose runs were asked about, in order. */
  readonly asked: Array<string>;
  /**
   * A stack fails when every file of a set is in its tree; `test` is what fails (a file, whose
   * test `breaks` fails, or `<file> > <test>`).
   */
  breaks: Array<{
    readonly files: ReadonlyArray<string>;
    /** The test that fails, or several, one a line. */
    readonly test: string;
    /** The gate job that reports it (`failures / <job>`); absent: `windows`. */
    readonly job?: string;
    /** It breaks only this many runs on `queue`, as a loaded runner's slowness does; absent: every run. */
    times?: number;
    /** Forgejo calls the run on `queue` a success, though the job recorded the failure. */
    readonly saidSuccess?: true;
    /** A run of its test alone passes, as a flake's does: it fails only runs on `queue`. */
    readonly queueOnly?: true;
    /** It fails only runs of its file alone, as a flake that hits only a probe does. */
    readonly aloneOnly?: true;
  }>;
  /**
   * The next `times` runs on `queue` of a tree holding every file of `when` fail in `test`: a
   * flake, which no branch changed.
   */
  flake: { readonly test: string; readonly when: ReadonlyArray<string>; times: number } | undefined;
  /**
   * How the run of the `n`th push or dispatch of `sha` on `queue` goes, instead of by its tree:
   * "never" starts none, "hang" never ends, "between" waits 90 minutes for a runner after its
   * first job, then runs to its ending; "failure" fails cut short (`CUT_SHORT_RECORD`) and
   * "outage" fails as CI went down, recording nothing.
   */
  queueRuns:
    | ((sha: string, n: number) => Ending | "outage" | "never" | "hang" | "between" | undefined)
    | undefined;
  /**
   * Whether `manual.yml` takes a dispatch, as the queue's probes make: a run of one test file
   * alone that fails when a `breaks` entry for that file has all its files in the tree.  Off,
   * Forgejo refuses it and the search halves.  `probeDispatches` records each one's file.
   */
  probes: boolean;
  /** How long a run of `manual.yml` takes, ms; absent: one run of `RUN_MS`. */
  aloneMs: number | undefined;
  readonly probeDispatches: Array<{
    branch: string;
    file: string;
    runner: string;
    runtime: string;
    like: string;
  }>;
  /** Runs once, the first time a commit's runs are asked about. */
  onFirstAsk: ((sha: string) => void) | undefined;
  /** Runs each time a caller wakes from a sleep. */
  onSleep: (() => void) | undefined;
  /** How long callers wait between looks at Forgejo: production's unless a test waits long. */
  pollMs: number;
  /** Forgejo's API refuses every call, as it does a token it no longer takes. */
  refuse: boolean;
  /** Cancels every `queue` run still going, as a person does in Forgejo. */
  readonly cancel: () => void;
  busy: boolean;
  /** The jobs that wait or run, as Forgejo lists them. */
  openJobs: ReadonlyArray<OpenJob>;
  /** What `staleBy` answers: the commit on next this checkout's land lacks, or the error it throws when git can't tell. */
  stale: string | Error | undefined;
  /** What `rerun` answers; undefined, as when next's land can't be set up, unless a test sets one. */
  rerun: LandDeps["rerun"] | undefined;
  /** The main checkout of each driver a caller started (`LandDeps.startDriver`). */
  readonly started: Array<string>;
  /**
   * Whether a driver a caller starts runs, in this process, on the shared
   * clock, as part of that caller's process: its pid and lines, so a kill of
   * the one is a kill of both, and what it prints is the caller's; off, a
   * test drives with `drive` itself.  On unless a test turns it off.
   */
  drives: boolean;
  /** Each driver callers started, in order: its exit code, -1 when it threw. */
  readonly driven: Array<Promise<number>>;
  /** The exit code of the last driver `c` started, once it ends; 0 when it started none. */
  readonly driverOf: (c: Caller) => Promise<number>;
  /**
   * `land` by `c`, and then what a person at its terminal learns: the
   * entry's verdict, printed as `land --hold` prints it and making sure a
   * driver runs as it does, or the code a driver gave up with (a stopped queue,
   * Forgejo out of reach, a refused push), whichever comes first.  A kill of
   * `c`'s driver rejects it with `Crash`, as the process dies.
   */
  readonly landed: (
    branch: string,
    opts: Parameters<typeof land>[1],
    dir: string,
    c: Caller,
  ) => Promise<number>;
  /** The removed-test guard; passes unless a test sets the real one. */
  guard: LandDeps["testsRemoved"];
  /** The `Reviewed:` trailers of a branch's commits; one by default, as a reviewed branch has. */
  reviews: LandDeps["reviews"];
  /** What a branch's commits would publish that may not go public; nothing unless a test sets the real scan. */
  privateHits: LandDeps["privateHits"];
  /** `pnpm check:static`; passes unless a test sets another. */
  staticCheck: LandDeps["staticCheck"];
  heavySlot: LandDeps["heavySlot"];
  /** The related in-process tests; pass unless a test sets another.  `relatedCalls` records the files each run was asked about. */
  relatedTests: LandDeps["relatedTests"];
  readonly relatedCalls: Array<ReadonlyArray<string>>;
  /** The folder each related run was given. */
  readonly relatedFolders: Array<string>;
  /** The branch merged onto next for the related tests; the real one unless a test sets another. */
  onNext: LandDeps["onNext"];
  /** The real-tool test files a branch's changes reach (default: none). */
  toolsTests: LandDeps["toolsTests"];
  /** The quarantines a branch lifts (default: none). */
  lifts: LandDeps["lifts"];
  /** The screens test files a branch's changes call for on Linux (default: none). */
  screensTests: LandDeps["screensTests"];
  readingTests: LandDeps["readingTests"];
  reached: LandDeps["reached"];
  /** The check of those files on Linux (default: passes); what it was asked is in `toolsCalls`. */
  toolsCheck: LandDeps["toolsCheck"];
  readonly toolsCalls: Array<Parameters<LandDeps["toolsCheck"]>[0]>;
  /** Each commit's headroom statuses, by job: the lines a job's report records (headroom.ts). */
  readonly headroom: Map<string, ReadonlyMap<string, string>>;
  /** Each commit's records of the tests its queue run saw past 40%, by job (headroom.ts `encodeSeen`). */
  readonly headroomSeen: Map<string, ReadonlyMap<string, string>>;
  /** Each commit's other statuses, such as a manual run's. */
  readonly statuses: Map<string, ReadonlyArray<Status>>;
  /** GitHub's side; its runs never end unless a test sets another, so home's decide. */
  github: LandDeps["github"];
  /** Called at each point a caller traces; true kills that caller there. */
  kill: ((pid: number, point: string) => boolean) | undefined;
  /**
   * Called at each `between: ` point (land.ts, `LandDeps.trace`), a window another caller's write
   * can fall in, with no kill there: the write goes in it, synchronously (`writeStateNow`).
   */
  between: ((point: string) => void) | undefined;
  readonly dead: Set<number>;
  readonly dispatches: Array<string>;
  /** Minutes on the shared clock since the test began. */
  readonly minutes: () => number;
  /** Takes `forgejo` out of reach, git's and the API's, from now for `minutes`. */
  readonly outage: (minutes: number) => void;
  /** A caller with process id `pid`. */
  readonly caller: (pid: number) => Caller;
  /** Runs callers at once on the shared clock, each to its end. */
  readonly together: <T>(
    calls: ReadonlyArray<() => Promise<T>>,
  ) => Promise<Array<PromiseSettledResult<T>>>;
  /** Every `queue` run so far. */
  readonly queue: () => ReadonlyArray<FakeRun>;
  /** What broke the fake's rules so far. */
  readonly violations: () => ReadonlyArray<string>;
}

export const link = (id: number) => `https://forgejo.example/run/${id}`;

export const fake = (): Fake => {
  const clock = new Clock();
  const asked: Array<string> = [];
  const runs: Array<FakeRun> = [];
  const violations: Array<string> = [];
  const dead = new Set<number>();
  const dispatches: Array<string> = [];
  const headroom = new Map<string, ReadonlyMap<string, string>>();
  const headroomSeen = new Map<string, ReadonlyMap<string, string>>();
  const statuses = new Map<string, ReadonlyArray<Status>>();
  let ids = 100;
  // Each watched ref's reflog in the remote as last read: its first line, which
  // tells a ref deleted and made again (a new reflog), and how many were read.
  const seen = { next: { first: "", read: 0 } };
  /** How many times each commit was pushed to or dispatched on `queue`. */
  const starts = new Map<string, number>();
  let backAt: number | undefined;
  // An address nothing listens on, which git meets as a real outage.
  const unreachable = "http://127.0.0.1:1/forgejo.git";
  const reconnect = () => {
    if (backAt !== undefined && clock.now >= backAt) {
      git(["remote", "set-url", "forgejo", remote], main);
      backAt = undefined;
    }
  };

  const cancelled = new Set<number>();
  const statusOf = (r: FakeRun): string => {
    if (cancelled.has(r.id)) return "cancelled";
    if (r.waits !== undefined && clock.now >= r.waits.from && clock.now < r.waits.to)
      return "waiting";
    if (r.ends === undefined || clock.now < r.ends) return "running";
    return r.ending();
  };
  const files = (sha: string) => git(["ls-tree", "-r", "--name-only", sha], remote).split("\n");
  const startQueueRun = (sha: string, dispatched = false) => {
    const before = runs.filter((r) => r.branch === "queue" && r.sha === sha);
    // A commit gets a second run only from a dispatch, after a red one.
    if (
      before.some((r) => statusOf(r) !== "cancelled" && !(dispatched && statusOf(r) === "failure"))
    )
      violations.push(`a second queue run of ${sha.slice(0, 10)}`);
    const n = starts.get(sha) ?? 0;
    starts.set(sha, n + 1);
    const how = f.queueRuns?.(sha, n);
    if (how === "never") return;
    const tree = files(sha);
    const flaked =
      f.flake !== undefined && f.flake.times > 0 && f.flake.when.every((x) => tree.includes(x));
    if (f.flake !== undefined && flaked) f.flake.times -= 1;
    const hit = f.breaks.find(
      (b) =>
        b.aloneOnly !== true &&
        b.files.every((x) => tree.includes(x)) &&
        (b.times === undefined || b.times > 0),
    );
    if (!flaked && hit?.times !== undefined) hit.times -= 1;
    const broken = flaked ? { files: [], test: f.flake?.test ?? "" } : hit;
    const ending: Ending =
      how === "hang" || how === "between" || how === undefined
        ? broken
          ? "failure"
          : "success"
        : how === "outage"
          ? "failure"
          : how;
    const unnamed = how === "failure" || how === "outage" ? how : undefined;
    const waits =
      how === "between" ? { from: clock.now + RUN_MS, to: clock.now + 90 * MINUTE } : undefined;
    runs.push({
      id: ++ids,
      sha,
      branch: "queue",
      created: clock.now,
      ...(waits === undefined ? {} : { waits }),
      ends: how === "hang" ? undefined : (waits?.to ?? clock.now) + RUN_MS,
      ending: () =>
        ending === "failure" && !flaked && hit?.saidSuccess === true ? "success" : ending,
      test: ending === "failure" && unnamed === undefined ? broken?.test : undefined,
      ...(unnamed === undefined ? {} : { unnamed }),
      ...(ending === "failure" &&
      broken !== undefined &&
      "job" in broken &&
      broken.job !== undefined
        ? { job: broken.job }
        : {}),
    });
  };
  // Each commit a push moved `branch` to since the last look, read from the
  // remote's reflog: git writes it itself, where a hook would start a shell for
  // every push, slow on Windows.
  const moves = (branch: "next"): ReadonlyArray<string> => {
    let log = "";
    try {
      log = readFileSync(join(remote, "logs", "refs", "heads", branch), "utf8");
    } catch {
      return [];
    }
    const lines = log.split("\n").filter((l) => l !== "");
    const was = seen[branch];
    const fresh = lines.slice(lines[0] === was.first ? was.read : 0);
    seen[branch] = { first: lines[0] ?? "", read: lines.length };
    return fresh.map((l) => l.split(" ")[1] ?? "").filter((sha) => !/^0+$/.test(sha));
  };
  const sync = () => {
    for (const sha of moves("next")) {
      const passed = runs.some(
        (r) => r.branch === "queue" && r.sha === sha && statusOf(r) === "success",
      );
      if (!passed && !outside.has(sha))
        violations.push(`next moved to ${sha.slice(0, 10)} with no passed queue run`);
    }
  };
  const asRun = (r: FakeRun): Run => ({
    id: r.id,
    index_in_repo: r.id,
    status: statusOf(r),
    workflow_id: r.workflow ?? "check.yml",
    html_url: link(r.id),
    prettyref: r.branch,
    trigger_event: "workflow_dispatch",
    created: new Date(r.created).toISOString(),
    // Each fake run's first job starts as it is created, and Forgejo keeps
    // this set while later jobs wait.
    started: new Date(r.created).toISOString(),
  });
  const down = () => {
    if (backAt !== undefined) throw new OutOfReach("fetch failed");
    if (f.refuse) throw new Refused("Forgejo answered 401 for /actions/runs");
  };

  /** Whether a process was killed: shared by a caller and the driver it started. */
  interface Life {
    killed: boolean;
  }
  const lives = new WeakMap<Array<string>, Life>();
  const drivenBy = new Map<number, Promise<number>>();
  const gaveUp: Array<{ readonly at: number; readonly code: number }> = [];
  /**
   * A caller with process id `pid`; with `of`, the driver that caller
   * started, which runs as part of its process: the same pid, writing to
   * the same lines.
   */
  const caller = (pid: number, of?: Caller): Caller => {
    const driver = of !== undefined;
    // A new process starts after the time already gone by: an outage that ended is over.
    reconnect();
    const lines: Array<string> = of?.lines ?? [];
    const errors: Array<string> = of?.errors ?? [];
    // A caller's own steps start afresh each time a test calls with it; a
    // driver it started dies with it.
    const life: Life = driver ? (lives.get(lines) ?? { killed: false }) : { killed: false };
    if (!driver) lives.set(lines, life);
    return {
      lines,
      errors,
      deps: {
        github: {
          ask: (...a) => f.github.ask(...a),
          look: (...a) => f.github.look(...a),
          moveMain: () => f.github.moveMain(),
        },
        forgejo: {
          runs: async (sha) => {
            down();
            sync();
            if (!asked.includes(sha)) {
              asked.push(sha);
              f.onFirstAsk?.(sha);
            }
            return runs.filter((r) => r.sha === sha && r.ending() !== "none").map(asRun);
          },
          queueRuns: async (page) => {
            down();
            sync();
            return page === 1
              ? runs.toReversed().map((r) => ({ ...asRun(r), commit_sha: r.sha }))
              : [];
          },
          jobs: async () => [],
          openJobs: async () => f.openJobs,
          statuses: async (sha) => {
            down();
            sync();
            return [
              ...runs
                .filter(
                  (r) =>
                    r.sha === sha &&
                    (statusOf(r) === "failure" ||
                      (statusOf(r) === "success" && r.test !== undefined)) &&
                    r.unnamed !== "outage",
                )
                .map((r): Status => ({
                  context: `failures / ${r.job ?? "windows"}`,
                  status: "failure",
                  target_url: link(r.id),
                  description:
                    r.unnamed !== undefined
                      ? CUT_SHORT_RECORD
                      : (r.test ?? "undefined")
                          .split("\n")
                          .map(
                            (t) =>
                              `FAIL  |in process| ${t.includes(" > ") ? t : `${t} > breaks`}\n  AssertionError: red`,
                          )
                          .join("\n"),
                })),
              ...[...(headroom.get(sha) ?? [])].map(([job, description]): Status => ({
                context: `headroom / ${job}`,
                status: "success",
                target_url: link(0),
                description,
              })),
              ...[...(headroomSeen.get(sha) ?? [])].map(([job, description]): Status => ({
                context: `headroom seen / ${job}`,
                status: "success",
                target_url: link(0),
                description,
              })),
              ...(statuses.get(sha) ?? []),
            ];
          },
          dispatch: async (workflow, branch, inputs) => {
            down();
            sync();
            if (workflow === "manual.yml") {
              if (!f.probes) throw new Refused("Forgejo answered 404 for manual.yml");
              for (const [name, value] of Object.entries(inputs ?? {})) {
                const options = MANUAL_INPUTS.get(name);
                if (!MANUAL_INPUTS.has(name))
                  throw new Refused(`Forgejo answered 422: manual.yml declares no input ${name}`);
                if (options !== undefined && !options.includes(value))
                  throw new Refused(
                    `Forgejo answered 422: ${value} is not one of ${name}'s options (${options.join(", ")})`,
                  );
              }
              const sha = remoteRef(`refs/heads/${branch}`) ?? "";
              const file = inputs?.["file"] ?? "";
              f.probeDispatches.push({
                branch,
                file,
                runner: inputs?.["runner"] ?? "",
                runtime: inputs?.["runtime"] ?? "",
                like: inputs?.["like"] ?? "",
              });
              const tree = files(sha);
              const broken = f.breaks.filter(
                (b) =>
                  b.queueOnly !== true &&
                  b.test.split(" > ")[0] === file &&
                  b.files.every((x) => tree.includes(x)),
              );
              runs.push({
                id: ++ids,
                sha,
                branch,
                workflow,
                created: clock.now,
                ends: clock.now + (f.aloneMs ?? RUN_MS),
                ending: () => (broken.length === 0 ? "success" : "failure"),
                test: broken.length === 0 ? undefined : broken.map((b) => b.test).join("\n"),
              });
              return;
            }
            const landing = inputs?.["landing"] === "true";
            dispatches.push(`${workflow} on ${branch}${landing ? "" : " again"}`);
            if (landing && runs.some((r) => r.branch === "queue" && statusOf(r) === "running"))
              violations.push(`a new stack's run cancelled a going one`);
            startQueueRun(remoteRef(`refs/heads/${branch}`) ?? "", !landing);
          },
        },
        busy: () => f.busy,
        testsRemoved: (folder, branch, base) => f.guard(folder, branch, base),
        reviews: (folder, base, tip) => f.reviews(folder, base, tip),
        privateHits: (folder, base, tip) => f.privateHits(folder, base, tip),
        staticCheck: (folder) => f.staticCheck(folder),
        heavySlot: (label) => f.heavySlot(label),
        relatedTests: (folder, files) => {
          f.relatedCalls.push(files);
          f.relatedFolders.push(folder);
          return f.relatedTests(folder, files);
        },
        onNext: (main, local, next) => f.onNext(main, local, next),
        toolsTests: (folder, files) => f.toolsTests(folder, files),
        screensTests: (folder, files) => f.screensTests(folder, files),
        readingTests: (folder, files) => f.readingTests(folder, files),
        reached: (folder, files) => f.reached(folder, files),
        lifts: (main, from, local) => f.lifts(main, from, local),
        toolsCheck: async (a) => {
          f.toolsCalls.push(a);
          return f.toolsCheck(a);
        },
        staleBy: () => {
          if (f.stale instanceof Error) throw f.stale;
          return f.stale;
        },
        rerun: (next, stale, until) => f.rerun?.(next, stale, until),
        startDriver: (main) => {
          f.started.push(main);
          if (f.drives) {
            life.killed = false;
            const c = caller(pid, { lines, errors, deps: undefined as unknown as LandDeps });
            clock.driving(1);
            // Started once the caller's own step ends, as a process starts.
            const run = Promise.resolve()
              .then(() => drive(main, c.deps))
              .then((code) => {
                if (code !== LANDED) gaveUp.push({ at: clock.now, code });
                return code;
              })
              .catch((e: unknown) => {
                if (e instanceof Crash) return -1;
                errors.push(`the driver threw: ${String(e)}`);
                threw.push(String(e));
                return -1;
              })
              .finally(() => {
                clock.driving(-1);
                running.delete(run);
              });
            running.add(run);
            f.driven.push(run);
            drivenBy.set(pid, run);
          }
          return join(main, ".git", "land-queue", "driver.log");
        },
        self: { pid, start: "Fri Nov 13 09:00:00 2026" },
        alive: (c) => !dead.has(c.pid),
        trace: (point) => {
          if (point.startsWith("between: ")) {
            f.between?.(point);
            return;
          }
          // A killed process does nothing more: its driver, which may catch
          // what a step throws and go on, meets the kill again at every point.
          if (driver && life.killed) throw new Crash(`killed before ${point}`);
          if (f.kill?.(pid, point)) {
            dead.add(pid);
            if (driver) life.killed = true;
            throw new Crash(`killed at ${point}`);
          }
        },
        now: () => clock.now,
        get pollMs() {
          return f.pollMs;
        },
        sleep: async (ms) => {
          await clock.sleep(ms, driver);
          if (life.killed) throw new Crash("killed with its driver");
          reconnect();
          f.onSleep?.();
        },
        out: (line) => lines.push(line),
        err: (line) => errors.push(line),
      },
    };
  };

  const first = caller(1);
  const f: Fake = {
    ...first,
    clock,
    asked,
    breaks: [],
    flake: undefined,
    queueRuns: undefined,
    onFirstAsk: undefined,
    onSleep: undefined,
    pollMs: POLL_MS,
    refuse: false,
    cancel: () => {
      sync();
      for (const r of runs)
        if (r.branch === "queue" && statusOf(r) === "running") cancelled.add(r.id);
    },
    busy: false,
    openJobs: [],
    probes: false,
    aloneMs: undefined,
    probeDispatches: [],
    stale: undefined,
    rerun: undefined,
    started: [],
    drives: true,
    driven: [],
    driverOf: (c) => drivenBy.get(c.deps.self.pid) ?? Promise.resolve(0),
    landed: async (branch, opts, dir, c) => {
      const from = clock.now;
      const joined = await land(branch, { ...opts, hold: false }, dir, c.deps);
      if (joined !== LANDED) return joined;
      const id = readState(main).state.entries.findLast((e) => e.branch === branch)?.id ?? 0;
      // As `land --hold` does, it makes sure a driver runs every few minutes.
      let ensured = clock.now;
      for (;;) {
        if (clock.now - ensured >= REENSURE_MS) {
          ensured = clock.now;
          ensureDriven(main, c.deps);
        }
        const v = readVerdict(main, branch);
        if (v !== undefined && v.id >= id) {
          // As `land --hold` prints it.
          for (const l of v.lines) (v.code === LANDED ? c.lines : c.errors).push(l);
          return v.code;
        }
        const gave = gaveUp.find((g) => g.at >= from);
        if (gave !== undefined) return gave.code;
        await c.deps.sleep(f.pollMs);
      }
    },
    guard: () => ({ ok: true, text: "" }),
    reviews: () => ["a fresh reviewer's thread"],
    privateHits: () => ({ hits: [] }),
    staticCheck: () => ({ ok: true, text: "" }),
    heavySlot: async () => () => {},
    github: {
      ask: async () => ({ answer: "going", run: 1, link: "https://github.example/run/1" }),
      look: async () => ({ answer: "going", run: 1, link: "https://github.example/run/1" }),
      moveMain: async () => ({ main: "off", said: "no landing moves it" }),
    },
    relatedTests: () => ({ ok: true, text: "" }),
    relatedCalls: [],
    relatedFolders: [],
    onNext: onNextCheckout,
    toolsTests: () => [],
    screensTests: () => ({ run: [], left: 0 }),
    readingTests: () => [],
    reached: () => undefined,
    lifts: () => [],
    toolsCheck: async () => ({ kind: "passed", ms: 60_000, link: link(0) }),
    toolsCalls: [],
    headroom,
    headroomSeen,
    statuses,
    kill: undefined,
    between: undefined,
    dead,
    dispatches,
    minutes: () => (clock.now - T0) / MINUTE,
    outage: (minutes) => {
      git(["remote", "set-url", "forgejo", unreachable], main);
      backAt = clock.now + minutes * MINUTE;
    },
    caller,
    together: (calls) => {
      clock.enter(calls.length);
      return Promise.allSettled(calls.map((c) => c().finally(() => clock.leave())));
    },
    queue: () => {
      sync();
      return runs.filter((r) => r.branch === "queue");
    },
    violations: () => {
      sync();
      return violations;
    },
  };
  return f;
};

/**
 * The inputs `manual.yml` declares, each with the options of a choice, as
 * Forgejo checks them on a dispatch: it refuses an input the file doesn't
 * declare and a choice it doesn't offer.  Hand-written, modeled on the
 * workflow's `inputs:` block; the workflows stay out of the public tree, so
 * the fake can't read them.
 */
const MANUAL_INPUTS: ReadonlyMap<string, ReadonlyArray<string> | undefined> = new Map([
  ["runner", ["docker", "queue", "windows", "windows-suite", "macos"]],
  ["file", undefined],
  ["name", undefined],
  ["repeat", undefined],
  ["minutes", undefined],
  ["deadline", undefined],
  ["runtime", ["node", "electron"]],
  ["like", ["journeys", "suite"]],
]);

/** The drivers callers started that still run: a test may end before its last one does. */
const running = new Set<Promise<number>>();
/** What the drivers callers started threw this test, other than a kill's `Crash`. */
let threw: Array<string> = [];

/** Gives each test of the calling file a fresh repository, removed after it and after the drivers its callers started end. */
export const repos = (): void => {
  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "land-")));
    remote = join(root, "forgejo.git");
    main = join(root, "main");
    outside = new Set();
    git(["init", "-q", "--bare", "-b", "next", remote]);
    git(["init", "-q", "-b", "next", main]);
    // No automatic upkeep: git starts it as a process of its own after each
    // commit, fetch and push, on both ends, and these repos live for one test.
    // The remote keeps a reflog of every ref, which the fake reads its pushes
    // from.  Written to the files, as a `git config` is a process too.
    appendFileSync(
      join(remote, "config"),
      "[core]\n\tlogAllRefUpdates = always\n[maintenance]\n\tauto = false\n[gc]\n\tauto = 0\n[receive]\n\tautogc = false\n",
    );
    appendFileSync(
      join(main, ".git", "config"),
      "[maintenance]\n\tauto = false\n[gc]\n\tauto = 0\n",
    );
    git(["remote", "add", "forgejo", remote], main);
    outside.add(commit(main, "base.txt", "base"));
    git(["push", "-q", "forgejo", "next"], main);
    git(["fetch", "-q", "forgejo"], main);
    // The fake reads pushes from reflog files, which a remote of another ref
    // backend (reftable) doesn't keep: refuse to run rather than see none.
    if (!existsSync(join(remote, "logs", "refs", "heads", "next")))
      throw new Error("the fake Forgejo needs the remote's reflog files (git's files ref backend)");
  });

  afterEach(async () => {
    await Promise.all(running);
    rmSync(root, { recursive: true, force: true });
    const said = threw;
    threw = [];
    // A driver that throws once the test's checks are done fails it too.
    if (said.length > 0) throw new Error(`a driver threw: ${said.join("; ")}`);
  });
};

export const fulfilled = <T>(
  r: ReadonlyArray<PromiseSettledResult<T>>,
): ReadonlyArray<T | string> =>
  r.map((x) => (x.status === "fulfilled" ? x.value : `rejected: ${String(x.reason)}`));

// Two callers landing at once: each point either traces (the state
// written, a run on queue first seen going included, the pushes, a
// dispatch, the cleanup), in order.  Killing one
// there, then running `pnpm land` and landing again any branch still
// there, as the session would, lands each branch exactly once.  A
// dispatch is recorded before it is sent, so a kill between the two stops
// the queue until a person runs the dispatch by hand.  `kill` is the point's
// place in a clean landing's trace, or its name, for the first time it traces.
// A run on queue ends RUN_MS after its push, so polling that far apart sees
// the same moves as polling more often, with fewer git calls.
/**
 * A queue a stopped run left, not idle, so a branch joining it gets the
 * checks an idle queue skips and branches landing at once stack together; the first
 * branch's own move clears the stop.
 */
export const notIdle = () =>
  transact(
    main,
    Date.now,
    async () => {},
    (s) => ({
      state: { ...s, stopped: { at: 0, sha: "0".repeat(40), why: "a test's busy queue" } },
      lines: ["stopped: a test's busy queue"],
      result: undefined,
    }),
  );

/**
 * Rewrites the queue's state at once, as another caller's write does between
 * two looks of the caller under test; with `between`.  On Forgejo, where the
 * state lives, then in this clone's copy: a write to the copy alone is lost
 * at the next fetch.  As the store writes (store.ts, `refresh` and
 * `publish`), so a change there changes this too.
 */
export const writeStateNow = (change: (s: State) => State, message: string): void => {
  // Forgejo holds no state before the first write: the change starts it.
  let started = true;
  try {
    git(["fetch", "--quiet", "--no-tags", "forgejo", `+${STATE_REF}:${STATE_REF}`], main);
  } catch (e) {
    if (!/couldn't find remote ref/i.test((e as Error).message)) throw e;
    started = false;
  }
  const { oid, state } = readState(main);
  const run = (args: ReadonlyArray<string>, input?: string) =>
    spawnSync("git", args, { cwd: main, input, encoding: "utf8" }).stdout.trim();
  const blob = run(["hash-object", "-w", "--stdin"], `${JSON.stringify(change(state), null, 1)}\n`);
  const tree = run(["mktree"], `100644 blob ${blob}\tstate.json\n`);
  const commit = run([
    "commit-tree",
    tree,
    ...(oid === undefined ? [] : ["-p", oid]),
    "-m",
    message,
  ]);
  git(
    [
      "push",
      "--quiet",
      `--force-with-lease=${STATE_REF}:${started ? (oid ?? "") : ""}`,
      "forgejo",
      `${commit}:${STATE_REF}`,
    ],
    main,
  );
  git(["update-ref", STATE_REF, commit, ...(oid === undefined ? [] : [oid])], main);
};

export const landTwo = async (kill: number | string | undefined, firstRun: "never" | undefined) => {
  await notIdle();
  const f = fake();
  if (firstRun !== undefined) f.queueRuns = (_sha, n) => (n === 0 ? firstRun : undefined);
  f.pollMs = RUN_MS;
  const dirs = ["a", "b"].map((x) => branchWith(x));
  let points = 0;
  let killed = false;
  f.kill = (_pid, point) => {
    points++;
    if (killed || (typeof kill === "number" ? points !== kill : point !== kill)) return false;
    return (killed = true);
  };
  const callers = [f.caller(10), f.caller(11)];

  await f.together(
    ["a", "b"].map((x, i) => () => f.landed(x, { keep: false }, dirs[i] ?? "", callers[i]!)),
  );
  const traced = points;
  f.kill = undefined;
  const driver = f.caller(20);
  const { state } = readState(main);
  const nothingWaits =
    state.entries.every((e) => e.outcome !== undefined) && state.starting.length === 0;
  const driven = await drive(main, driver.deps);
  if (nothingWaits) {
    // Both landed: a driver has nothing to move and says so.
    expect(driven).toBe(LANDED);
    expect(driver.lines.join("\n")).toContain("no entry waits in the queue");
  } else if (driven === NO_VERDICT) {
    // Killed between recording a dispatch and sending it: the queue stops
    // and says to run check.yml on queue by hand, as a person then does.
    expect(driver.errors.join("\n")).toContain("or the dispatch never reached Forgejo");
    await driver.deps.forgejo.dispatch("check.yml", "queue");
    expect(await drive(main, f.caller(21).deps)).toBe(LANDED);
  } else expect(driven).toBe(LANDED);
  for (const [i, x] of ["a", "b"].entries())
    if (
      gitOk(["rev-parse", "--verify", "--quiet", `refs/heads/${x}`], main) &&
      existsSync(dirs[i] ?? "")
    )
      expect(await land(x, { keep: false }, dirs[i] ?? "", f.caller(30 + i).deps)).toBe(LANDED);

  const log = nextLog();
  expect(log.filter((l) => l === "a.txt: a")).toHaveLength(1);
  expect(log.filter((l) => l === "b.txt: b")).toHaveLength(1);
  expect(f.violations()).toEqual([]);
  return { f, traced };
};

/**
 * A branch whose one commit changes its own `<name>.test.ts` and `shared.test.ts`
 * (the same text on every branch, which replays cleanly): a failure in the
 * shared file points at every such branch and no one alone, so the search
 * can't blame one by its files.  One commit, not one per file: every commit is a replay step and a
 * set of git processes, slow on Windows.
 */
export const sharing = (name: string): string => {
  const dir = join(root, name);
  git(["worktree", "add", "-q", "-b", name, dir, "forgejo/next"], main);
  write(dir, `${name}.test.ts`, name);
  write(dir, "shared.test.ts", "shared");
  git(["add", `${name}.test.ts`, "shared.test.ts"], dir);
  git(["commit", "-qm", `${name}.test.ts: ${name}`], dir);
  git(["push", "-q", "forgejo", name], dir);
  return dir;
};

/** Starts the run on `queue` that a driver asks for once it has pushed a stack there. */
export const startRun = (f: Fake): Promise<void> =>
  f.deps.forgejo.dispatch("check.yml", "queue", { landing: "true" });

/**
 * Puts `next` on `queue` as the queue's own earlier stack, whose run the fake
 * holds going: every run on queue is one of the queue's stacks, and one the
 * state never recorded is another driver's, which holds the queue.
 */
export const heldRun = async (f: Fake): Promise<void> => {
  git(["push", "-q", "--force", "forgejo", "next:queue"], main);
  await startRun(f);
  const held = git(["rev-parse", "next"], main).trim();
  await transact(
    main,
    () => T0,
    async () => {},
    (s) => ({
      state: { ...s, stacks: [...s.stacks, { sha: held, ids: [], tips: [], pushed: T0 }] },
      lines: [`push ${held.slice(0, 10)} to queue (an earlier stack)`],
      result: undefined,
    }),
  );
};

/**
 * Lands `names` at once on the shared clock, each from its own worktree,
 * while a run of next held by hand keeps queue busy.  With `apart`, each
 * joins one look at the queue (`POLL_MS`) after the one before, so no two
 * callers look at the queue on one tick: fewer git processes.  At most two
 * `names` apart, so both join before the held run ends.
 */
export const whileRunGoes = async (
  f: Fake,
  names: ReadonlyArray<string>,
  apart = false,
  make: (name: string) => string = (n) => branchWith(n, `${n}.test.ts`, n),
) => {
  const dirs = new Map(names.map((n) => [n, make(n)]));
  await heldRun(f);
  // They join before the held run ends, so they join while it is going.
  // One look per run: every caller looking four times a run spends the
  // test on git processes, not on what the queue decides.
  f.pollMs = RUN_MS;
  const callers = names.map((n, i) => ({ n, c: f.caller(10 + i) }));
  const results = await f.together(
    callers.map(
      ({ n, c }, i) =>
        () =>
          after(c, apart ? i * POLL_MS : 0, () =>
            f.landed(n, { keep: true }, dirs.get(n) ?? "", c),
          ),
    ),
  );
  return { results: fulfilled(results), callers };
};
