// The gate's own bookkeeping on Forgejo, run by check.yml's jobs:
//
//   node scripts/ci-gate.ts prior            sets `passed=true` in the step's
//                                            outputs when the pushed commit
//                                            already passed the gate on
//                                            `queue` or `next`
//   node scripts/ci-gate.ts screens          on `queue`, sets ARROXY_SCREENS for
//                                            the job's later steps to the
//                                            screens test files the stack calls
//                                            for (queue/screens.ts), those that
//                                            read a file it changed included,
//                                            which vitest.config.ts runs alone; never
//                                            fails: anywhere else, or when the
//                                            stack's files can't be read or
//                                            weighed, all run
//   node scripts/ci-gate.ts report <log>...  records a job's failures on its
//                                            commit, for `pnpm ci-wait`, from
//                                            the logs its failed checks left,
//                                            and its tests past 40% of
//                                            their budget and its slow files
//                                            that start late (headroom.ts),
//                                            from every check's log; it fails
//                                            only when a log's tests can't be
//                                            read; each queue run records its
//                                            tests past 40% on its commit as
//                                            `headroom seen / <job>`, which
//                                            `pnpm land --status` counts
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

import { appendFileSync, readFileSync, statSync } from "node:fs";
import { basename } from "node:path";
import type { Run } from "./ci-wait.ts";
import { commitRuns } from "./forgejo-pages.ts";
import { diffNames, git, nextBase } from "./git.ts";
import { readersIn } from "./queue/join-tests.ts";
import { readShows, screensFor, shareOf, weightIn } from "./queue/screens.ts";
import {
  encodeSeen,
  HEADROOM_FAILED,
  passingVerdict,
  headroomContext,
  headroomStatus,
  ON_ELECTRON,
  flaggedTests,
  runConfig,
  seenContext,
  someUnreadable,
  summaryLine,
  UNREADABLE,
  vitestRead,
} from "./headroom.ts";
import { CUT_SHORT, ENDED, STARTED, STILL_RUNNING } from "./vitest-progress.ts";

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

const minutes = (ms: number) => `${(ms / 60_000).toFixed(1)} min`;

/**
 * The one line for a test run cut short: its log has the files' start marks
 * (scripts/vitest-progress.ts) but not Vitest's closing summary, so it was
 * killed (its step's limit, exit 137) or crashed.  Names when it stopped
 * (`stop.at`, else its last mark), and each file it started and never ended,
 * with how long it had run: a hang is among them.  Undefined for any other
 * log.
 */
export const cutShort = (
  log: string,
  stop: { readonly check: string; readonly at?: number },
): string | undefined => {
  const text = log.replace(ansi, "");
  if (summaryLine.test(text)) return undefined;
  const started = new Map<string, number>();
  let first = Infinity;
  let last = -Infinity;
  for (const line of text.split(/\r?\n/)) {
    const mark = line.startsWith(STARTED) ? STARTED : line.startsWith(ENDED) ? ENDED : undefined;
    if (mark === undefined) continue;
    const [time = "", ...file] = line.slice(mark.length).split(" ");
    const at = Date.parse(time);
    if (Number.isNaN(at)) continue;
    first = Math.min(first, at);
    last = Math.max(last, at);
    if (mark === STARTED) started.set(file.join(" "), at);
    else started.delete(file.join(" "));
  }
  if (first === Infinity) return undefined;
  const at = stop.at ?? last;
  const running = [...started].map(([f, t]) => `${f} (${minutes(at - t)})`);
  return `${CUT_SHORT}${stop.check} stopped at ${new Date(at).toISOString().slice(11, 19)}Z, ${minutes(at - first)} after its first file started, with no summary: its step's limit, or a kill such as exit 137 (out of memory); ${running.length === 0 ? "no file was running" : `${STILL_RUNNING}${running.join(", ")}`}`;
};

/**
 * What a reader needs from a failed step's log: for a test run cut short,
 * the one line `cutShort` gives (`stop` names the check, and when its log
 * was last written); else each failing test's header,
 * its error and the line it points at, as Vitest prints them under "Failed
 * Tests"; for anything else (typecheck, lint, the format or contract check,
 * a crash) the log's last lines, where a stopped `&&` chain leaves its
 * failure.  Cut to fit a status.
 */
export const failureSummary = (
  log: string,
  stop: { readonly check: string; readonly at?: number } = { check: "the run" },
): string => {
  const cut = cutShort(log, stop);
  if (cut !== undefined) return cut.length <= MAX_CHARS ? cut : `${cut.slice(0, MAX_CHARS - 1)}…`;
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
    const runs = await commitRuns(env("GITHUB_SHA"), async (path) => {
      const res = await api(path);
      if (!res.ok) throw new Error(`Forgejo answered ${res.status}`);
      return ((await res.json()) as { workflow_runs: ReadonlyArray<Run> | null }).workflow_runs;
    });
    passed = passedRun(runs, "check.yml");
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

// Keep a failing check’s own evidence even if its log is incomplete.
const report = async (logs: ReadonlyArray<string>, unread: string | undefined): Promise<void> => {
  const failed = env("JOB_STATUS") !== "success";
  // The black-box suite's Electron pass last, after `ON_ELECTRON`: what follows
  // that line ran on Electron, which a run of its tests alone asks for too.
  const electron = (f: string) => basename(f).startsWith("electron.");
  const summary = failed
    ? [...logs.filter((f) => !electron(f)), ...logs.filter(electron)]
        .map((f) => {
          try {
            const text = failureSummary(readFileSync(f, "utf8"), {
              check: basename(f, ".log"),
              at: statSync(f).mtimeMs,
            });
            return electron(f) && text !== "" ? `${ON_ELECTRON}\n${text}` : text;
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
      state: failed || unread !== undefined ? "failure" : "success",
      context: reportContext(job),
      target_url: run,
      description: failed
        ? summary || "no check's log shows the failure: read the run's log"
        : (unread ?? "none"),
    }),
  });
  if (!res.ok) throw new Error(`Forgejo answered ${res.status}`);
};

/**
 * Where the commit under test left `next`, and the files it added or changed
 * since: those of the stack a queue run tests, which are the branches' own.
 * Fetches `next` and the history it needs when the checkout is shallow, as the
 * removed-test guard's step does.  Nothing for any other ref: a run on `next`
 * tests no stack.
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
 * Each check's log, failed (`<name>.log`) or passed (`<name>.passed.log`), as
 * text; one that isn't there says nothing.  The black-box suite's Electron
 * pass (`electron.log`) says it ran on Electron (`ON_ELECTRON`).
 */
const logTexts = (logs: ReadonlyArray<string>): Map<string, string> => {
  const texts = new Map<string, string>();
  for (const path of logs) {
    for (const f of [path, path.replace(/\.log$/, ".passed.log")]) {
      try {
        const text = readFileSync(f, "utf8");
        const name = basename(f);
        texts.set(name, name.startsWith("electron.") ? `${ON_ELECTRON}\n${text}` : text);
      } catch {
        // Only scheduled tests must leave a log. Check those below.
      }
    }
  }
  return texts;
};

// check.yml records the expected Vitest logs alongside the checks that
// don't run tests (packaging, the removed-test guard, an empty screen shard).
const missingVerdict = (texts: ReadonlyMap<string, string>): string | undefined => {
  const list = process.env["CHECKS_RAN"];
  if (!list || env("JOB_STATUS") !== "success") return undefined;
  for (const name of readFileSync(list, "utf8").split(/\r?\n/)) {
    if (!name.endsWith(".passed.log")) continue;
    const log = texts.get(name);
    if (log === undefined || !passingVerdict(log)) return `no passing verdict in ${name}`;
  }
  return undefined;
};

// Only queue pushes count toward the slow-test history. An incomplete
// report must not count as a run with no slow tests.
const headroom = async (all: ReadonlyArray<string>): Promise<void> => {
  const config = await runConfig();
  const run = `${env("GITHUB_SERVER_URL")}/${env("GITHUB_REPOSITORY")}/actions/runs/${env("GITHUB_RUN_NUMBER")}`;
  const post = async (context: string, description: string) => {
    try {
      const res = await api(`/statuses/${env("GITHUB_SHA")}`, {
        method: "POST",
        body: JSON.stringify({ state: "success", context, target_url: run, description }),
      });
      if (!res.ok) throw new Error(`Forgejo answered ${res.status}`);
    } catch (e) {
      console.error(`${context} wasn't recorded: ${(e as Error).message}`);
    }
  };
  await post(headroomContext(env("JOB_NAME")), headroomStatus(all, config, MAX_CHARS));
  if (env("GITHUB_REF_NAME") === "queue" && env("GITHUB_EVENT_NAME") === "push" && vitestRead(all))
    await post(
      seenContext(env("JOB_NAME")),
      encodeSeen(flaggedTests(all, config.budgets), MAX_CHARS),
    );
};

/** A missing or unreadable verdict fails the job even when posting the status fails. */
export const reportCommand = async (logs: ReadonlyArray<string>): Promise<number> => {
  const texts = logTexts(logs);
  const all = [...texts.values()];
  const problem = missingVerdict(texts) ?? (someUnreadable(all) ? UNREADABLE : undefined);
  const unread = problem === undefined ? undefined : `${HEADROOM_FAILED}\n${problem}`;
  if (unread !== undefined) console.error(unread);
  await report(logs, unread).catch((e: unknown) => {
    console.error(`ci-wait can't show this job's failures: ${(e as Error).message}`);
  });
  if (unread !== undefined) return 1;
  await headroom(all).catch((e: unknown) => {
    console.error(`this job's headroom wasn't recorded: ${(e as Error).message}`);
  });
  return 0;
};

/**
 * The `screens` verb: on `queue`, sets ARROXY_SCREENS in the job's
 * environment file to the screens test files the stack's changes call for
 * (queue/screens.ts), saying which and why; anywhere else every one.  In a
 * job that runs one of a run's two shares of them (`SCREENS_SHARD`,
 * check.yml), only that share, by each file's weight (`weightIn`); when the
 * stack's files can't be read, or a file can't be weighed, every one whatever
 * the share (`shareOf`).  Never fails its job.
 */
export const screensCommand = (cwd = process.cwd()): number => {
  const shard = process.env["SCREENS_SHARD"] || undefined;
  let every: ReadonlyArray<string> = [];
  const chosen = ((): ReadonlyArray<string> | undefined => {
    try {
      const shows = readShows(cwd);
      every = [...shows.keys()];
      const where = stackFiles(cwd);
      const choice =
        where === undefined
          ? { files: every, why: "every one: this run tests no stack" }
          : screensFor(where.files, shows, readersIn(cwd, where.files));
      console.log(`screens tests: ${choice.why}`);
      return choice.files;
    } catch (e) {
      console.log(
        `every screens test runs: the stack's files can't be read (${(e as Error).message})`,
      );
      return undefined;
    }
  })();
  try {
    const mine = shareOf(chosen, shard, weightIn(cwd), every);
    if (mine === undefined) {
      if (chosen !== undefined) console.log("every screens test runs: its files can't be weighed");
      return 0;
    }
    if (shard !== undefined)
      console.log(`this job's share (${shard}): ${mine.length} of ${chosen?.length}`);
    for (const f of mine) console.log(`  ${f}`);
    appendFileSync(env("GITHUB_ENV"), `ARROXY_SCREENS=${JSON.stringify(mine)}\n`);
  } catch (e) {
    // The environment file can't be written: nothing set, every screens test runs.
    console.log(`every screens test runs: this job's share can't be set (${(e as Error).message})`);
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
        : verb === "report"
          ? reportCommand(rest)
          : Promise.reject(new Error("usage: ci-gate.ts prior | screens | report <log>..."));
  done.then(
    (code) => process.exit(code),
    (e: unknown) => {
      console.error((e as Error).message);
      process.exit(1);
    },
  );
}
