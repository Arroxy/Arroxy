// The gate's own bookkeeping on Forgejo, run by check.yml's jobs:
//
//   node scripts/ci-gate.ts short            on `queue`, sets `short=true` in the
//                                            step's outputs when the app can
//                                            read no file the stack changed
//                                            (queue/short.ts), saying why
//                                            either way; never fails: when the
//                                            stack's files can't be read, the
//                                            full suite runs
//   node scripts/ci-gate.ts readers          prints the test files that read a
//                                            file such a stack changed, one a
//                                            line; fails for any other stack
//   node scripts/ci-gate.ts screens          sets ARROXY_SCREENS for the job's
//                                            later steps to its share of the
//                                            screens test files (SCREENS_SHARD,
//                                            queue/screens.ts), which
//                                            vitest.config.ts runs alone; never
//                                            fails: with no share, or files
//                                            that can't be weighed, all run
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
// stack, passed; nothing runs on `next`, nor on a work branch's push.
//
// Forgejo has no API for a job's log, so `report` sends a job's failing
// tests, with their assertion lines, as a commit status whose link is the
// run: `ci-wait` prints them under a failed verdict.  The status is set on
// every run, success when the job passed, so an older run's failures never
// outlive a later pass.  Both read the job's API address and token from the
// environment Forgejo gives a job.

import { appendFileSync, readFileSync, statSync } from "node:fs";
import { basename } from "node:path";
import { diffNames, git, nextBase } from "./git.ts";
import { readersIn } from "./queue/join-tests.ts";
import { keptLine } from "./queue/kept-journeys.ts";
import { readShows, shareOf, weightIn } from "./queue/screens.ts";
import { shortFor } from "./queue/short.ts";
import {
  encodeSeen,
  HEADROOM_FAILED,
  passingVerdict,
  headroomContext,
  headroomStatus,
  flaggedTests,
  runConfig,
  seenContext,
  someUnreadable,
  summaryLine,
  UNREADABLE,
  vitestRead,
} from "./headroom.ts";
import { CUT_SHORT, ENDED, STARTED, STILL_RUNNING } from "./vitest-progress.ts";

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
 * (scripts/vitest-progress.ts) but not Vitest's closing summary after them, so it was
 * killed (its step's limit, exit 137) or crashed.  Names when it stopped
 * (`stop.at`, else its last mark), and each file it started and never ended,
 * with how long it had run: a hang is among them.  Undefined for any other
 * log.
 */
export const cutShort = (
  log: string,
  stop: { readonly check: string; readonly at?: number },
): string | undefined => {
  const lines = log.replace(ansi, "").split(/\r?\n/);
  // A log of several rounds ends each before the last with its summary.
  const round = lines.slice(lines.findLastIndex((l) => summaryLine.test(l)) + 1);
  const started = new Map<string, number>();
  let first = Infinity;
  let last = -Infinity;
  for (const line of round) {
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

/** A report's first line, which no cut takes, when Vitest told of errors outside every test, such as a worker's crash or a teardown that failed. */
export const STRAY = "Errors outside every test too: read the run's log";

/**
 * What a reader needs from a failed step's log: for a test run cut short,
 * the one line `cutShort` gives (`stop` names the check, and when its log
 * was last written); else each failing test's header,
 * its error and the line it points at, as Vitest prints them under "Failed
 * Tests"; for anything else (typecheck, lint, the format or contract check,
 * a crash) the log's last lines, where a stopped `&&` chain leaves its
 * failure.  Failing window journeys are led by what the kept ones would have
 * missed of them (`keptLine`).  `STRAY` leads it where it holds.  Cut to fit a status.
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
  // Vitest prints an error outside every test, such as a worker's crash, with no FAIL line.
  const stray = lines.some((l) => /⎯ (Unhandled|Source) Errors ⎯|^error during close/.test(l));
  const kept = keptLine(lines.join("\n"));
  const text = [
    ...(stray ? [STRAY] : []),
    ...(out.length > 0
      ? // First, so a long list of failures never cuts it.
        [...(kept === undefined ? [] : [kept]), ...out]
      : lines
          .filter((l) => l.trim() !== "")
          .slice(-TAIL_LINES)
          .map((l) => l.trimEnd())),
  ].join("\n");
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

// Keep a failing check’s own evidence even if its log is incomplete.
const report = async (logs: ReadonlyArray<string>, unread: string | undefined): Promise<void> => {
  const failed = env("JOB_STATUS") !== "success";
  const summary = failed
    ? logs
        .map((f) => {
          try {
            return failureSummary(readFileSync(f, "utf8"), {
              check: basename(f, ".log"),
              at: statSync(f).mtimeMs,
            });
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
        ? [summary, unread].filter(Boolean).join("\n") ||
          "no check's log shows the failure: read the run's log"
        : (unread ?? "none"),
    }),
  });
  if (!res.ok) throw new Error(`Forgejo answered ${res.status}`);
};

/**
 * Where the commit under test left `next`, and the files it added, changed or
 * removed since, a renamed one under both its paths: those of the stack a
 * queue run tests, which are the branches' own.
 * Fetches `next` and the history it needs when the checkout is shallow, as the
 * removed-test guard's step does.  Nothing for any other ref, whose
 * run tests no stack.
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
  return {
    base,
    files: diffNames([base, "HEAD"], cwd).flatMap((n) =>
      n.from === undefined ? [n.path] : [n.from, n.path],
    ),
  };
};

/**
 * Each check's log, failed (`<name>.log`) or passed (`<name>.passed.log`), as
 * text; one that isn't there says nothing.
 */
const logTexts = (logs: ReadonlyArray<string>): Map<string, string> => {
  const texts = new Map<string, string>();
  for (const path of logs) {
    for (const f of [path, path.replace(/\.log$/, ".passed.log")]) {
      try {
        texts.set(basename(f), readFileSync(f, "utf8"));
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
 * The `short` verb: on `queue`, whether the stack's changes can't reach the
 * app (queue/short.ts), said with why, and set as the step's output `short`
 * when so.  Never fails its job: files it can't read mean the full suite.
 */
export const shortCommand = (cwd = process.cwd()): number => {
  try {
    const where = stackFiles(cwd);
    const said =
      where === undefined
        ? { short: false, why: "the full suite runs: this run tests no stack" }
        : shortFor(where.files);
    console.log(said.why);
    if (said.short) appendFileSync(env("GITHUB_OUTPUT"), "short=true\n");
  } catch (e) {
    console.log(`the full suite runs: the stack's files can't be read (${(e as Error).message})`);
  }
  return 0;
};

/**
 * The `readers` verb: prints the test files that read a file the stack
 * changed, for the short check to run.  Throws unless the stack's changes
 * can't reach the app, so a short check of any other stack fails.
 */
export const readersCommand = (cwd = process.cwd()): number => {
  const files = stackFiles(cwd)?.files ?? [];
  const { short, why } = shortFor(files);
  if (!short) throw new Error(`the short check can't judge this run: ${why}`);
  for (const f of [...readersIn(cwd, files)].toSorted()) console.log(f);
  return 0;
};

/**
 * The `screens` verb: sets ARROXY_SCREENS in the job's environment file to
 * the job's share of the screens test files (`SCREENS_SHARD`, check.yml,
 * `shareOf`), by each file's weight (`weightIn`), and says which.  Sets
 * nothing, so every one runs, in a job with no share or when a file can't be
 * weighed.  Never fails its job.
 */
export const screensCommand = (cwd = process.cwd()): number => {
  const shard = process.env["SCREENS_SHARD"] || undefined;
  try {
    const every = [...readShows(cwd).keys()];
    const mine = shareOf(every, shard, weightIn(cwd));
    if (mine === undefined) {
      console.log(`every screens test runs: ${every.length} files`);
      return 0;
    }
    console.log(
      `this job's share (${shard}) of the screens tests: ${mine.length} of ${every.length} files`,
    );
    for (const f of mine) console.log(`  ${f}`);
    appendFileSync(env("GITHUB_ENV"), `ARROXY_SCREENS=${JSON.stringify(mine)}\n`);
  } catch (e) {
    console.log(`every screens test runs: this job's share can't be set (${(e as Error).message})`);
  }
  return 0;
};

if (import.meta.main) {
  const [verb, ...rest] = process.argv.slice(2);
  const run = (): Promise<number> | number =>
    verb === "short"
      ? shortCommand()
      : verb === "readers"
        ? readersCommand()
        : verb === "screens"
          ? screensCommand()
          : verb === "report"
            ? reportCommand(rest)
            : Promise.reject(
                new Error("usage: ci-gate.ts short | readers | screens | report <log>..."),
              );
  const done = Promise.resolve().then(run);
  done.then(
    (code) => process.exit(code),
    (e: unknown) => {
      console.error((e as Error).message);
      process.exit(1);
    },
  );
}
