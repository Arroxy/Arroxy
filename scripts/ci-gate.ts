// The gate's own bookkeeping on Forgejo, run by check.yml's jobs:
//
//   node scripts/ci-gate.ts prior            sets `passed=true` in the step's
//                                            outputs when the pushed commit
//                                            already passed the gate on
//                                            `queue` or `next`
//   node scripts/ci-gate.ts alone <log>...  fails when a test of a run of test
//                                            files alone is past 40% of its
//                                            limit (manual.yml's headroom
//                                            input, the queue's confirmation
//                                            before it ejects a branch for a
//                                            slow test; the env var TESTS,
//                                            a JSON list of full test names,
//                                            narrows it to those)
//   node scripts/ci-gate.ts screens          on `queue`, sets ARROXY_SCREENS for
//                                            the job's later steps to the
//                                            screens test files the stack calls
//                                            for (queue/screens.ts), those that
//                                            read a file it changed included,
//                                            which vitest.config.ts runs alone; never
//                                            fails: anywhere else, or when the
//                                            stack's files can't be read, all run
//   node scripts/ci-gate.ts report <log>...  records a job's failures on its
//                                            commit, for `pnpm ci-wait`, from
//                                            the logs its failed checks left,
//                                            and its tests past 40% of
//                                            their limit and its slow files
//                                            that start late (headroom.ts),
//                                            from every check's log; on
//                                            `queue` it fails when a test
//                                            past 40% is one a branch of the
//                                            stack added or retitled and none
//                                            of the latest 5
//                                            queue runs saw past it (the
//                                            branch that wrote it is
//                                            blamed), or when a log's tests
//                                            can't be read; each queue run
//                                            records its tests past 40% on its
//                                            commit as `headroom seen / <job>`,
//                                            which `pnpm land --status` counts
//
// Landing moves `next` only to a commit whose run on `queue`, the landing
// stack, passed on Linux and Windows; `prior` lets `next`'s run report that
// verdict instead of running the suite again.  A work branch's push runs
// nothing.  `prior` never fails its job: anything it can't read means the
// suite runs.
//
// Forgejo has no API for a job's log, so `report` sends a job's failing
// tests, with their assertion lines, as a commit status whose link is the
// run: `ci-wait` prints them under a failed verdict.  The status is set on
// every run, success when the job passed, so an older run's failures never
// outlive a later pass.  Both read the job's API address and token from the
// environment Forgejo gives a job.

import { appendFileSync, readFileSync } from "node:fs";
import { basename } from "node:path";
import type { Run, Status } from "./ci-wait.ts";
import { diffNames, git, gitOk, nextBase } from "./git.ts";
import { type PushedRun, recentSeen } from "./headroom-history.ts";
import { readersIn } from "./queue/join-tests.ts";
import { readShows, screensFor } from "./queue/screens.ts";
import {
  aloneFailures,
  encodeSeen,
  fileOf,
  HEADROOM_FAILED,
  headroomContext,
  headroomFailures,
  headroomStatus,
  ON_ELECTRON,
  overLimit,
  RECENT_RUNS,
  runConfig,
  SHARE,
  seenContext,
  vitestRead,
} from "./headroom.ts";

/** The branches whose gate runs cover Windows. */
const LANDING_BRANCHES: ReadonlySet<string> = new Set(["queue", "next"]);

/**
 * A gate run of this commit that passed on Linux and Windows, other than the
 * running one: one a push to a landing branch started, or a dispatch on
 * `queue`, as `pnpm land` makes when a push showed no run, which check.yml
 * runs on Linux and Windows whatever it asks.  A dispatch anywhere else may
 * have asked for macOS alone (check.yml's `system`), so it doesn't count.
 */
export const passedRun = (runs: ReadonlyArray<Run>, workflow: string): Run | undefined =>
  runs.find(
    (r) =>
      r.workflow_id === workflow &&
      r.status === "success" &&
      LANDING_BRANCHES.has(r.prettyref) &&
      (r.trigger_event === "push" || r.prettyref === "queue"),
  );

/** The list of full test names a `TESTS` input holds; throws for anything else, which fails the run. */
const namesOf = (text: string): ReadonlyArray<string> => {
  const list: unknown = JSON.parse(text);
  if (!Array.isArray(list) || list.some((x) => typeof x !== "string"))
    throw new Error("TESTS is not a JSON list of test names");
  return list as ReadonlyArray<string>;
};

/** What `aloneCommand` says of a run that printed no vitest result. */
const ALONE_NOTHING = "no vitest result in the logs: nothing ran, or its output couldn't be read";

/** The first line `aloneCommand` prints when a test is still slow alone. */
export const ALONE_SLOW = `still past ${SHARE * 100}% of its limit run alone, or its log couldn't be read:`;

const REPORT = "failures / ";
/** The commit status context a job's report goes under. */
export const reportContext = (job: string) => `${REPORT}${job}`;
/** The job a report's context names; undefined for any other status. */
export const jobOfReport = (context: string): string | undefined =>
  context.startsWith(REPORT) ? context.slice(REPORT.length) : undefined;

const MAX_CHARS = 3_000;
const TAIL_LINES = 40;

// eslint-disable-next-line no-control-regex -- the escape is what it strips
const ansi = /\u001b\[[0-9;]*m/g;

/**
 * What a reader needs from a failed step's log: each failing test's header,
 * its error and the line it points at, as Vitest prints them under "Failed
 * Tests"; for anything else (typecheck, lint, the format or contract check,
 * a crash) the log's last lines, where a stopped `&&` chain leaves its
 * failure.  Cut to fit a status.
 */
export const failureSummary = (log: string): string => {
  const lines = log.replace(ansi, "").split(/\r?\n/);
  const out: Array<string> = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (!/^\s*FAIL\s/.test(line)) continue;
    out.push(line.trim());
    // The error runs to the first blank line; then Vitest prints a diff and
    // the location, `❯ file:line:col`.
    let j = i + 1;
    for (; j < lines.length && (lines[j] ?? "").trim() !== ""; j++)
      out.push(`  ${lines[j]?.trim()}`);
    for (; j < lines.length && !/^\s*FAIL\s|⎯/.test(lines[j] ?? ""); j++) {
      const at = /^\s*❯\s+(\S+:\d+:\d+)/.exec(lines[j] ?? "");
      if (at !== null) {
        out.push(`  at ${at[1]}`);
        break;
      }
    }
  }
  const text = (
    out.length > 0
      ? out
      : lines
          .filter((l) => l.trim() !== "")
          .slice(-TAIL_LINES)
          .map((l) => l.trimEnd())
  ).join("\n");
  return text.length <= MAX_CHARS ? text : `${text.slice(0, MAX_CHARS - 2)}\n…`;
};

export const env = (name: string): string => {
  const v = process.env[name];
  if (v === undefined || v === "") throw new Error(`${name} is not set: run this in a Forgejo job`);
  return v;
};

export const api = (path: string, init?: RequestInit): Promise<Response> =>
  fetch(`${env("GITHUB_SERVER_URL")}/api/v1/repos/${env("GITHUB_REPOSITORY")}${path}`, {
    ...init,
    headers: {
      Authorization: `token ${env("GITHUB_TOKEN")}`,
      Accept: "application/json",
      "Content-Type": "application/json",
    },
  });

const prior = async (): Promise<void> => {
  let passed: Run | undefined;
  try {
    const res = await api(`/actions/runs?head_sha=${env("GITHUB_SHA")}&limit=50`);
    if (!res.ok) throw new Error(`Forgejo answered ${res.status}`);
    const { workflow_runs } = (await res.json()) as { workflow_runs: ReadonlyArray<Run> | null };
    passed = passedRun(workflow_runs ?? [], "check.yml");
  } catch (e) {
    console.log(
      `can't tell whether this commit passed before (${(e as Error).message}): running the suite`,
    );
  }
  if (passed === undefined) {
    console.log("no gate run of this commit passed on queue or next yet: running the suite");
    return;
  }
  console.log(`this commit passed the gate in ${passed.html_url}: not running the suite again`);
  appendFileSync(env("GITHUB_OUTPUT"), "passed=true\n");
};

// Records the job's failures; never fails its job, whose checks decide that.
const report = async (logs: ReadonlyArray<string>): Promise<void> => {
  const failed = env("JOB_STATUS") !== "success";
  const summary = failed
    ? logs
        .map((f) => {
          try {
            return failureSummary(readFileSync(f, "utf8"));
          } catch {
            // A check that passed, or never ran, left no log.
            return "";
          }
        })
        .filter((s) => s !== "")
        .join("\n")
    : "";
  const run = `${env("GITHUB_SERVER_URL")}/${env("GITHUB_REPOSITORY")}/actions/runs/${env("GITHUB_RUN_NUMBER")}`;
  const job = env("JOB_NAME");
  const res = await api(`/statuses/${env("GITHUB_SHA")}`, {
    method: "POST",
    body: JSON.stringify({
      state: failed ? "failure" : "success",
      context: reportContext(job),
      target_url: run,
      description: failed
        ? summary || "no check's log shows the failure: read the run's log"
        : "none",
    }),
  });
  if (!res.ok) throw new Error(`Forgejo answered ${res.status}`);
};

/** What `headroomFailures` judges a queue run's stack by. */
export interface Stack {
  /** The full names of the tests its branches added or edited. */
  readonly authored: ReadonlySet<string>;
  /** The `seenKey`s of the tests a queue run of the latest `RECENT_RUNS` flagged: not its doing. */
  readonly slow: ReadonlySet<string>;
}

/**
 * Where the commit under test left `next`, and the files it added or changed
 * since: those of the stack a queue run tests, which are the branches' own.
 * Fetches `next` and the history it needs when the checkout is shallow, as the
 * removed-test guard's step does.  Nothing for any other ref: a run on `next`
 * has no branch to blame.
 */
export const stackFiles = (
  cwd = process.cwd(),
): { readonly base: string; readonly files: ReadonlyArray<string> } | undefined => {
  if (env("GITHUB_REF_NAME") !== "queue") return undefined;
  const header = `Authorization: Basic ${Buffer.from(`x:${env("GITHUB_TOKEN")}`).toString("base64")}`;
  const shallow = git(["rev-parse", "--is-shallow-repository"], cwd).trim() === "true";
  git(
    [
      "-c",
      `http.extraHeader=${header}`,
      "fetch",
      "--quiet",
      ...(shallow ? ["--unshallow"] : []),
      "origin",
      env("GITHUB_SHA"),
      "+refs/heads/next:refs/remotes/origin/next",
    ],
    cwd,
  );
  const base = nextBase("HEAD", cwd);
  return { base, files: diffNames([base, "HEAD"], cwd).map((n) => n.path) };
};

/**
 * Which of the flagged `tests` the stack authored: a test in a file new since
 * `base`, or whose title, as a quoted literal, is in the lines the stack
 * added (a retitled test counts, one whose body alone changed does not), and
 * whose title no other test file spelled at `base`: a test moved between
 * files is not written by whoever moved it.  A test whose name its file
 * doesn't spell, such as a table's row, is nobody's here: a branch is blamed
 * for what it can be shown to have written.
 */
export const authoredTests = (
  tests: ReadonlyArray<string>,
  base: string,
  cwd = process.cwd(),
  head = "HEAD",
): ReadonlySet<string> => {
  const show = (file: string): string | undefined => {
    try {
      return git(["show", `${base}:${file}`], cwd);
    } catch {
      return undefined;
    }
  };
  const spelledElsewhere = (literals: ReadonlyArray<string>, file: string): boolean => {
    try {
      return git(
        ["grep", "-lF", ...literals.flatMap((s) => ["-e", s]), base, "--", "*.test.ts"],
        cwd,
      )
        .split("\n")
        .some((l) => l !== "" && l.slice(base.length + 1) !== file);
    } catch (e) {
      // git grep exits 1 when nothing matches; any other failure is the gate's.
      if ((e as { status?: number }).status === 1) return false;
      throw e;
    }
  };
  const authored = new Set<string>();
  for (const file of new Set(tests.map(fileOf))) {
    // A file new in the stack has every test in it authored.
    const isNew = show(file) === undefined;
    const added = git(["diff", "--no-color", "--no-ext-diff", "-U0", base, head, "--", file], cwd)
      .split("\n")
      .filter((l) => l.startsWith("+") && !l.startsWith("+++"))
      .join("\n");
    for (const test of tests.filter((t) => fileOf(t) === file)) {
      const title = test.split(" > ").at(-1) ?? "";
      // The title as a literal of the test's call, in any of the quotes.
      const spellings = [JSON.stringify(title), `'${title.replace(/'/g, "\\'")}'`, `\`${title}\``];
      if (!isNew && !spellings.some((s) => added.includes(s))) continue;
      // A title another test file spelled at the base was moved here, not written.
      if (!spelledElsewhere(spellings, file)) authored.add(test);
    }
  }
  return authored;
};

/**
 * The `seenKey`s of the tests the latest queue runs before this one that are
 * in `base`'s history recorded as past 40% for this job (`recentSeen`, at most
 * `RECENT_RUNS`): a test one of them flagged was slow before this stack.  Only a push's runs are read, and
 * only they record (`headroom`).
 */
export const slowBefore = async (
  base: string,
  cwd = process.cwd(),
): Promise<ReadonlySet<string>> => {
  const seen = await recentSeen(
    env("JOB_NAME"),
    {
      pushRuns: async (page) => {
        const res = await api(`/actions/runs?event=push&limit=50&page=${page}`);
        if (!res.ok) throw new Error(`Forgejo answered ${res.status}`);
        return (
          ((await res.json()) as { workflow_runs: ReadonlyArray<PushedRun> | null })
            .workflow_runs ?? []
        );
      },
      statuses: async (sha) => {
        const res = await api(`/commits/${sha}/status?limit=100`);
        if (!res.ok) throw new Error(`Forgejo answered ${res.status}`);
        return ((await res.json()) as { statuses: ReadonlyArray<Status> | null }).statuses ?? [];
      },
    },
    {
      count: RECENT_RUNS,
      skip: new Set([env("GITHUB_SHA")]),
      before: Number(env("GITHUB_RUN_NUMBER")),
      // Only runs of what landed: a run of a stack that held this stack's own
      // branch, ejected and queued again, would say its test was slow before it.
      accept: (sha) => gitOk(["merge-base", "--is-ancestor", sha, base], cwd),
      failed: (what) => console.error(what),
    },
  );
  return new Set(seen.flatMap((s) => [...s.keys]));
};

/** What `headroomFailures` judges a queue run's stack by: its authored tests among the `flagged`, and `slowBefore`; none off `queue`. */
export const stackOf = async (flagged: ReadonlyArray<string>): Promise<Stack> => {
  const where = stackFiles();
  if (where === undefined) return { authored: new Set(), slow: new Set() };
  const files = new Set(where.files);
  const authored = authoredTests(
    flagged.filter((t) => files.has(fileOf(t))),
    where.base,
  );
  return { authored, slow: authored.size === 0 ? new Set() : await slowBefore(where.base) };
};

/**
 * Each check's log, failed (`<name>.log`) or passed (`<name>.passed.log`), as
 * text; one that isn't there says nothing.  The black-box suite's Electron
 * pass (`electron.log`) says it ran on Electron (`ON_ELECTRON`).
 */
const logTexts = (logs: ReadonlyArray<string>): ReadonlyArray<string> => {
  const read = (f: string) => {
    try {
      const text = readFileSync(f, "utf8");
      return [basename(f).startsWith("electron.") ? `${ON_ELECTRON}\n${text}` : text];
    } catch {
      return [];
    }
  };
  return logs.flatMap((f) => [...read(f), ...read(f.replace(/\.log$/, ".passed.log"))]);
};

// Records the job's tests past 40% of their limit and its slow files that
// start late (headroom.ts).  A push to `queue` whose logs held vitest's files also records
// which tests it saw past 40%, for `land --status` to count: a job that died
// before vitest ran, or whose log couldn't be read, says nothing, rather than
// that no test was slow.  Returns what fails the job (`headroomFailures`),
// which a status that couldn't be posted doesn't hide.
const headroom = async (
  logs: ReadonlyArray<string>,
  stack: (flagged: ReadonlyArray<string>) => Promise<Stack>,
): Promise<ReadonlyArray<string>> => {
  const all = logTexts(logs);
  const config = await runConfig();
  const run = `${env("GITHUB_SERVER_URL")}/${env("GITHUB_REPOSITORY")}/actions/runs/${env("GITHUB_RUN_NUMBER")}`;
  const post = async (context: string, state: string, description: string) => {
    const res = await api(`/statuses/${env("GITHUB_SHA")}`, {
      method: "POST",
      body: JSON.stringify({ state, context, target_url: run, description }),
    });
    if (!res.ok) throw new Error(`Forgejo answered ${res.status}`);
  };
  try {
    await post(headroomContext(env("JOB_NAME")), "success", headroomStatus(all, config, MAX_CHARS));
  } catch (e) {
    console.error(`this job's headroom wasn't recorded: ${(e as Error).message}`);
  }
  if (env("GITHUB_REF_NAME") === "queue" && env("GITHUB_EVENT_NAME") === "push" && vitestRead(all))
    await post(
      seenContext(env("JOB_NAME")),
      "success",
      encodeSeen(overLimit(all, config.limits), MAX_CHARS),
    ).catch((e: unknown) =>
      console.error(`this job's tests past 40% weren't recorded: ${(e as Error).message}`),
    );
  // Only a slow test needs the stack: the fetch is for those runs alone.
  const flagged = overLimit(all, config.limits).map((f) => f.test);
  const where: Stack =
    flagged.length === 0
      ? { authored: new Set(), slow: new Set() }
      : await stack(flagged).catch((e: unknown) => {
          console.error(
            `what this stack wrote can't be read, so no test is blamed on it: ${(e as Error).message}`,
          );
          return { authored: new Set<string>(), slow: new Set<string>() };
        });
  const failures = headroomFailures(all, config, where.authored, where.slow, env("JOB_NAME"));
  if (failures.length > 0) {
    const text = `${HEADROOM_FAILED}\n${failures.join("\n")}`;
    console.error(text);
    // In the job's report, where `ci-wait` and `land` read what failed; a job
    // that failed on its checks keeps its own failures there.
    if (env("JOB_STATUS") === "success") {
      await post(
        reportContext(env("JOB_NAME")),
        "failure",
        text.length <= MAX_CHARS ? text : `${text.slice(0, MAX_CHARS - 2)}\n…`,
      ).catch((e: unknown) =>
        console.error(`ci-wait can't show this job's headroom: ${(e as Error).message}`),
      );
    }
  }
  return failures;
};

/**
 * The `report` verb: records the job's failures, then its headroom, and gives
 * the exit code that fails the job: 1 when `headroomFailures` names a test or
 * an unreadable log, else 0, whatever could not be recorded or read.  `stack`
 * is `stackOf`.
 */
export const reportCommand = async (
  logs: ReadonlyArray<string>,
  stack: (flagged: ReadonlyArray<string>) => Promise<Stack> = stackOf,
): Promise<number> => {
  await report(logs).catch((e: unknown) => {
    console.error(`ci-wait can't show this job's failures: ${(e as Error).message}`);
  });
  return headroom(logs, stack).then(
    (failures) => (failures.length > 0 ? 1 : 0),
    (e: unknown) => {
      console.error(`this job's headroom wasn't checked: ${(e as Error).message}`);
      return 0;
    },
  );
};

/**
 * The `alone` verb: 1 when a test in the logs of a run of test files alone is
 * past 40% of its limit, or the logs' tests can't be read, else 0.  The queue
 * runs a test that was slow in a stack's run alone (manual.yml) before it
 * ejects the branch that wrote it, so a loaded runner never does.
 */
export const aloneCommand = async (logs: ReadonlyArray<string>): Promise<number> => {
  const texts = logTexts(logs);
  // The tests the queue asked about, as full names in a JSON list; none: all.
  const asked = process.env["TESTS"];
  const only = asked === undefined || asked === "" ? undefined : new Set<string>(namesOf(asked));
  // A run that printed no vitest result, such as one that found no test, says
  // nothing of speed, so it is not read as fast.
  const failures = vitestRead(texts)
    ? aloneFailures(texts, await runConfig(), only)
    : [ALONE_NOTHING];
  if (failures.length === 0) return 0;
  console.error(`${ALONE_SLOW}\n${failures.join("\n")}`);
  return 1;
};

/**
 * The `screens` verb: on `queue`, sets ARROXY_SCREENS in the job's
 * environment file to the screens test files the stack's changes call for
 * (queue/screens.ts), saying which and why; anywhere else, or when the
 * stack's files can't be read, sets nothing, so every one runs.  Never fails
 * its job.
 */
export const screensCommand = (cwd = process.cwd()): number => {
  try {
    const where = stackFiles(cwd);
    if (where === undefined) {
      console.log("every screens test runs: this run tests no stack");
      return 0;
    }
    const choice = screensFor(where.files, readShows(cwd), readersIn(cwd, where.files));
    console.log(`screens tests: ${choice.why}`);
    for (const f of choice.files) console.log(`  ${f}`);
    appendFileSync(env("GITHUB_ENV"), `ARROXY_SCREENS=${JSON.stringify(choice.files)}\n`);
  } catch (e) {
    console.log(
      `every screens test runs: the stack's files can't be read (${(e as Error).message})`,
    );
  }
  return 0;
};

if (import.meta.main) {
  const [verb, ...rest] = process.argv.slice(2);
  const done =
    verb === "prior"
      ? prior().then(() => 0)
      : verb === "screens"
        ? Promise.resolve(screensCommand())
        : verb === "alone"
          ? aloneCommand(rest)
          : verb === "report"
            ? reportCommand(rest)
            : Promise.reject(
                new Error("usage: ci-gate.ts prior | screens | report <log>... | alone <log>..."),
              );
  done.then(
    (code) => process.exit(code),
    (e: unknown) => {
      console.error((e as Error).message);
      process.exit(1);
    },
  );
}
