// The full screens run on `next` (screens.yml): every screens test file, as
// the queue's run runs only those its stack calls for (queue/screens.ts).
// It blocks no landing; a red names the landings from the last green run to
// the first red one, and `pnpm land --status` shows it for an item to be
// filed.  The release gate's step 1 needs a green run at its candidate on
// Linux and Windows, and reads each job's verdict (scripts/gate/judge.ts),
// matching it to its run by the run's link (`runUrl`).
//
//   node scripts/screens-run.ts plan             writes the run's jobs to
//                                                GITHUB_OUTPUT as `include`
//                                                and `run`
//   node scripts/screens-run.ts verdict <log>... records the job's verdict on
//                                                the commit it ran, with the
//                                                blame of a red, and its tests
//                                                past 40% of their budget
//
// The timer fires hourly.  Linux runs at each firing when `next` moved
// since its last run, on `docker`, the Linux runner branches' pre-checks
// take and the queue's runs don't, and while no queue run is going, as the two
// share a host and the queue's suite ran minutes slower beside it, unless
// Linux last ran three hours ago or more (`yieldsToQueue`); Windows runs at the night's firing, on
// `windows-hunt`, the second Windows VM, as the queue's Windows suite holds
// the first.  The queue's Windows journeys and its runs of a test alone also
// take that VM: a night's run makes them wait for the first or for it, an
// accepted cost at the queue's quietest hour.  A commit whose verdict context holds any status, a run's
// `pending` included, is not run again by the timer; a dispatch runs it
// whatever it holds.

import { appendFileSync, readFileSync } from "node:fs";
import type { Status } from "./ci-wait.ts";
import { api, env } from "./ci-gate.ts";
import { git } from "./git.ts";
import type { PushedRun } from "./headroom-history.ts";
import {
  encodeSeen,
  flaggedTests,
  runConfig,
  seenContext,
  passingVerdict,
  vitestRead,
} from "./headroom.ts";

/** A job of the run: its name, where it runs, and its limits as check.yml's. */
export interface Row {
  readonly job: string;
  readonly runner: string;
  readonly timeout: number;
  readonly within: number;
}

// The whole set took 26 to 30 minutes and ran out of 30 on a loaded host:
// 60, a guard against a hang, as check.yml's screens jobs have.
export const LINUX: Row = { job: "screens linux", runner: "docker", timeout: 70, within: 60 };
export const WINDOWS: Row = {
  job: "screens windows",
  runner: "windows-hunt",
  timeout: 70,
  within: 60,
};

/** Every job a run can make. */
export const SCREENS_ROWS: ReadonlyArray<Row> = [LINUX, WINDOWS];

/** The UTC hour whose firing runs Windows: night in Kyiv, the queue's quietest. */
export const NIGHT_HOUR = 1;

const VERDICT = "screens on next / ";
/** The commit status context a job's verdict goes under. */
export const verdictContext = (job: string) => `${VERDICT}${job}`;
/** The job a verdict's context names; undefined for any other status. */
export const jobOfVerdict = (context: string): string | undefined =>
  context.startsWith(VERDICT) ? context.slice(VERDICT.length) : undefined;

/**
 * The jobs a run makes: a dispatch's asked ones (`linux`, `windows` or
 * `both`) whatever the commit holds; a timer's Linux unless the commit has
 * its verdict or it `yields` (`yieldsToQueue`), and Windows likewise at
 * `NIGHT_HOUR`, yielding to nothing.
 */
export const planRows = (o: {
  readonly event: string;
  readonly hour: number;
  readonly asked?: string | undefined;
  readonly done: ReadonlySet<string>;
  readonly yields?: boolean;
}): ReadonlyArray<Row> => {
  if (o.event === "workflow_dispatch")
    return o.asked === "windows" ? [WINDOWS] : o.asked === "both" ? [LINUX, WINDOWS] : [LINUX];
  return [
    ...(o.done.has(LINUX.job) || o.yields === true ? [] : [LINUX]),
    ...(o.hour === NIGHT_HOUR && !o.done.has(WINDOWS.job) ? [WINDOWS] : []),
  ];
};

/** How long the timer's Linux run yields to queue runs at most: past it, it runs beside one. */
export const MAX_YIELD_MS = 3 * 60 * 60_000;

/**
 * Whether a firing's Linux run waits for a later firing: while a queue run
 * is going, the full screens run shares the Linux runners' host with it and
 * slows its suite by minutes, so it yields, unless the last Linux run it
 * made started `MAX_YIELD_MS` ago or longer, or that start is unknown, so a
 * busy queue can't hold it off for good.
 */
export const yieldsToQueue = (o: {
  readonly queueBusy: boolean;
  /** Since the last timer or dispatch run's Linux job started, in ms; undefined when none was found. */
  readonly sinceLinux: number | undefined;
}): boolean => o.queueBusy && o.sinceLinux !== undefined && o.sinceLinux < MAX_YIELD_MS;

/** A commit of `next`'s first-parent history, newest first, with its verdict for the job, if any. */
export interface Landed {
  readonly sha: string;
  readonly subject: string;
  readonly state?: string;
}

/** Who a red is blamed on: the landings from the last green run to the first red one. */
export interface Blame {
  /** The last commit the job passed on; undefined when none within the history read. */
  readonly green?: string;
  /** The oldest red run's commit since `green`: this streak's first. */
  readonly firstRed: string;
  /** The landings after `green` up to `firstRed`, the oldest first: one of them broke the run. */
  readonly suspects: ReadonlyArray<Landed>;
  /** How many landings came after `firstRed`, up to this run's commit: they broke nothing the first red shows. */
  readonly since: number;
}

/**
 * The blame of a red run on `history[0]`, from `next`'s first-parent
 * history newest first, read back to the last commit whose verdict passed:
 * the landings after it up to the oldest that failed, as the first red's
 * run already failed.  A commit with no verdict, or one still running or
 * that gave none, says nothing.
 */
export const blameOf = (history: ReadonlyArray<Landed>): Blame => {
  const at = history.findIndex((c, i) => i > 0 && c.state === "success");
  const after = at === -1 ? history : history.slice(0, at);
  const red = after.findLastIndex((c, i) => i === 0 || c.state === "failure");
  const green = at === -1 ? undefined : history[at]?.sha;
  return {
    ...(green === undefined ? {} : { green }),
    firstRed: after[red]?.sha ?? "",
    suspects: after.slice(red).toReversed(),
    since: red,
  };
};

/** How many landings back the blame reads when no green run is found. */
export const LOOK_BACK = 300;

const MAX_CHARS = 3_000;
/** How many failing files a verdict names; a run whose every file failed names this many. */
const MAX_FILES = 12;

/** The failing test files a vitest log names, once each, in its order. */
export const failingFiles = (log: string): ReadonlyArray<string> => {
  const out = new Set<string>();
  // eslint-disable-next-line no-control-regex -- the escape is what it strips
  for (const line of log.replace(/\u001b\[[0-9;]*m/g, "").split(/\r?\n/)) {
    const m = /^\s*(?:FAIL|×)\s.*?(\S+\.test\.ts)(?:\s|$)/.exec(line);
    if (m?.[1] !== undefined) out.add(m[1]);
  }
  return [...out];
};

/**
 * A red verdict's text: what failed, since when, and the landings from the
 * last green run to the first red one, the oldest first; those that don't
 * fit a status are left to the `git log` it names.  With no blame, which
 * couldn't be read, it names no one and says so.
 */
export const redText = (failed: ReadonlyArray<string>, b: Blame | undefined): string => {
  const short = (s: string) => s.slice(0, 10);
  const what =
    failed.length === 0
      ? "failed: no failing test in its log: read the run"
      : `failed: ${failed.slice(0, MAX_FILES).join(", ")}${failed.length > MAX_FILES ? ` and ${failed.length - MAX_FILES} more` : ""}`;
  if (b === undefined)
    return `${what}\nred: the landings to blame couldn't be read: read the run's log`;
  const range = `${b.green === undefined ? "" : `${short(b.green)}..`}${short(b.firstRed)}`;
  const lines = [
    what,
    `red since ${short(b.firstRed)}${b.since === 0 ? "" : `, ${b.since} landings after it not blamed`}`,
    b.green === undefined
      ? `landings: no green run in the ${b.suspects.length} read back to the first red, the oldest first:`
      : `landings from the last green run, ${short(b.green)}, to the first red, the oldest first:`,
  ];
  for (const [i, l] of b.suspects.entries()) {
    const line = `  ${short(l.sha)} ${l.subject}`;
    const more = `  and ${b.suspects.length - i} more: git log --first-parent --oneline ${range}`;
    if ([...lines, line, more].join("\n").length > MAX_CHARS) {
      lines.push(more);
      break;
    }
    lines.push(line);
  }
  return lines.join("\n");
};

const statusesOf = async (sha: string): Promise<ReadonlyArray<Status>> => {
  const res = await api(`/commits/${sha}/status?limit=100`);
  if (!res.ok) throw new Error(`Forgejo answered ${res.status}`);
  return ((await res.json()) as { statuses: ReadonlyArray<Status> | null }).statuses ?? [];
};

const post = async (sha: string, context: string, state: string, description: string) => {
  const res = await api(`/statuses/${sha}`, {
    method: "POST",
    body: JSON.stringify({ state, context, target_url: runUrl(), description }),
  });
  if (!res.ok) throw new Error(`Forgejo answered ${res.status}`);
};

/** This run's page: the release gate matches a verdict to its run by its `/runs/<number>` ending. */
const runUrl = () =>
  `${env("GITHUB_SERVER_URL")}/${env("GITHUB_REPOSITORY")}/actions/runs/${env("GITHUB_RUN_NUMBER")}`;

/** A job as Forgejo's task list gives it. */
interface Task {
  readonly name: string;
  readonly status: string;
  readonly workflow_id: string;
  readonly created_at: string;
}

/** How many pages of 50 jobs `queueLoad` reads back for the last Linux run. */
const TASK_PAGES = 6;

/**
 * `yieldsToQueue`'s inputs: whether a `check.yml` run on `queue` is going or
 * waits for a runner, and how long ago the newest Linux job of this workflow
 * that wasn't skipped started.  The run list ignores `limit`, so it is read
 * by status, which it honours.  The job is found by the name Forgejo gives a
 * matrix row, `screens (<LINUX's values in order>)`: should that naming
 * change, none is found and Linux never waits, as before it yielded.
 */
const queueLoad = async (): Promise<{ queueBusy: boolean; sinceLinux: number | undefined }> => {
  let queueBusy = false;
  for (const status of ["running", "waiting"]) {
    const res = await api(`/actions/runs?workflow_id=check.yml&status=${status}`);
    if (!res.ok) throw new Error(`Forgejo answered ${res.status}`);
    const runs =
      ((await res.json()) as { workflow_runs: ReadonlyArray<PushedRun> | null }).workflow_runs ??
      [];
    queueBusy ||= runs.some((r) => r.prettyref === "queue");
  }
  const linux = `screens (${LINUX.job},`;
  for (let page = 1; page <= TASK_PAGES; page++) {
    const res = await api(`/actions/tasks?limit=50&page=${page}`);
    if (!res.ok) throw new Error(`Forgejo answered ${res.status}`);
    const tasks =
      ((await res.json()) as { workflow_runs: ReadonlyArray<Task> | null }).workflow_runs ?? [];
    const last = tasks.find(
      (t) => t.workflow_id === "screens.yml" && t.name.startsWith(linux) && t.status !== "skipped",
    );
    if (last !== undefined)
      return { queueBusy, sinceLinux: Date.now() - Date.parse(last.created_at) };
    if (tasks.length < 50) break;
  }
  return { queueBusy, sinceLinux: undefined };
};

/**
 * The `plan` verb: the jobs this run makes (`planRows`), as `include` in
 * GITHUB_OUTPUT, each marked `pending` on the commit so the next firing
 * leaves it, and `run`, false when there are none, as `include` then holds
 * one row to skip; a commit whose statuses can't be read is run.
 */
const plan = async (): Promise<number> => {
  const sha = env("GITHUB_SHA");
  const done = await statusesOf(sha).then(
    (all) => new Set(all.flatMap((s) => jobOfVerdict(s.context) ?? [])),
    (e: unknown) => {
      console.log(`can't read ${sha}'s statuses (${(e as Error).message}): running`);
      return new Set<string>();
    },
  );
  const event = env("GITHUB_EVENT_NAME");
  const yields =
    event !== "workflow_dispatch" &&
    !done.has(LINUX.job) &&
    yieldsToQueue(await queueLoad().catch(() => ({ queueBusy: false, sinceLinux: undefined })));
  if (yields) console.log("a queue run is going: Linux waits for a later firing");
  const rows = planRows({
    event,
    hour: new Date().getUTCHours(),
    asked: process.env["SYSTEM"],
    done,
    yields,
  });
  console.log(
    rows.length === 0
      ? `nothing to run: ${sha} already has its verdicts`
      : `running ${rows.map((r) => r.job).join(" and ")} on ${sha}`,
  );
  for (const r of rows)
    await post(sha, verdictContext(r.job), "pending", "running").catch((e: unknown) =>
      console.log(`${r.job} wasn't marked running: ${(e as Error).message}`),
    );
  appendFileSync(
    env("GITHUB_OUTPUT"),
    `include=${JSON.stringify(rows.length === 0 ? [LINUX] : rows)}\nrun=${String(rows.length > 0)}\n`,
  );
  return 0;
};

/** How many pages of 50 timer runs the blame reads for the last green run: about two weeks. */
const RUN_PAGES = 8;

/**
 * The job's verdict on each commit of next a full run ran it on (the
 * timer's or a dispatch there), the newest first,
 * read back to the first that passed (or `RUN_PAGES` of runs): the commits
 * the job ran, not every landing, as most landings get no run of their own.
 * What Forgejo can't answer is left out, so the blame reads further back.
 */
export const verdicts = async (job: string): Promise<ReadonlyMap<string, string>> => {
  const out = new Map<string, string>();
  const asked = new Set([env("GITHUB_SHA")]);
  const self = Number(env("GITHUB_RUN_NUMBER"));
  for (let page = 1; page <= RUN_PAGES; page++) {
    let runs: ReadonlyArray<PushedRun>;
    try {
      // By workflow: Forgejo 15 lists no run for `event=schedule`.
      const res = await api(`/actions/runs?workflow_id=screens.yml&limit=50&page=${page}`);
      if (!res.ok) throw new Error(`Forgejo answered ${res.status}`);
      runs =
        ((await res.json()) as { workflow_runs: ReadonlyArray<PushedRun> | null }).workflow_runs ??
        [];
    } catch (e) {
      console.error(
        `the earlier runs can't be listed past page ${page - 1}: ${(e as Error).message}`,
      );
      return out;
    }
    if (runs.length === 0) break;
    for (const r of runs) {
      // A newer run's commit may be past this checkout's.
      if (
        r.workflow_id !== "screens.yml" ||
        r.prettyref !== "next" ||
        r.index_in_repo >= self ||
        asked.has(r.commit_sha)
      )
        continue;
      asked.add(r.commit_sha);
      const state = (await statusesOf(r.commit_sha).catch(() => [])).find(
        (st) => st.context === verdictContext(job),
      )?.status;
      if (state === undefined) continue;
      out.set(r.commit_sha, state);
      if (state === "success") return out;
    }
  }
  return out;
};

/**
 * `next`'s first-parent history from the job's commit, newest first, back to
 * the last commit the job passed on, each with the job's verdict there;
 * `LOOK_BACK` landings when none passed.  Fetches the history the shallow
 * checkout lacks.
 */
const history = async (job: string): Promise<ReadonlyArray<Landed>> => {
  const states = await verdicts(job);
  const header = `Authorization: Basic ${Buffer.from(`x:${env("GITHUB_TOKEN")}`).toString("base64")}`;
  if (git(["rev-parse", "--is-shallow-repository"]).trim() === "true")
    git([
      "-c",
      `http.extraHeader=${header}`,
      "fetch",
      "--quiet",
      "--unshallow",
      "origin",
      env("GITHUB_SHA"),
    ]);
  const green = [...states].find(([, st]) => st === "success")?.[0];
  const log = git([
    "log",
    "--first-parent",
    "--format=%H%x09%s",
    ...(green === undefined ? [`-n${LOOK_BACK}`, "HEAD"] : [`${green}^..HEAD`]),
  ]);
  return log
    .split("\n")
    .filter((l) => l !== "")
    .map((line, i) => {
      const [sha = "", subject = ""] = line.split("\t");
      const state = i === 0 ? undefined : states.get(sha);
      return { sha, subject, ...(state === undefined ? {} : { state }) };
    });
};

/**
 * The `verdict` verb: records the job's verdict on its commit under
 * `verdictContext`, with `redText` when it failed, or `error` when its log
 * holds no vitest result, whatever ended it, as no test ran to blame anyone
 * for; and the tests it saw past 40% of their budget under `seenContext`,
 * which `land --status` counts as it counts the queue's.  Fails when the
 * verdict is missing or cannot be posted.
 */
const verdict = async (logs: ReadonlyArray<string>): Promise<number> => {
  const job = env("JOB_NAME");
  const sha = env("GITHUB_SHA");
  const texts = logs.flatMap((f) => {
    for (const name of [f, f.replace(/\.log$/, ".passed.log")])
      try {
        return [readFileSync(name, "utf8")];
      } catch {
        // A check that passed left only its `.passed.log`; one that never ran, neither.
      }
    return [];
  });
  // A run that died before vitest printed its files says nothing of speed, nor of the tests.
  const success = env("JOB_STATUS") === "success";
  const read = success ? texts.some(passingVerdict) : vitestRead(texts);
  if (read)
    try {
      await post(
        sha,
        seenContext(job),
        "success",
        encodeSeen(flaggedTests(texts, (await runConfig()).budgets), MAX_CHARS),
      );
    } catch (e) {
      console.error(`this run's tests past 40% weren't recorded: ${(e as Error).message}`);
    }
  if (success && read) {
    await post(sha, verdictContext(job), "success", "passed");
    console.log(`${job} passed on ${sha}`);
    return 0;
  }
  if (!read) {
    const why = "no verdict: missing or incomplete Vitest results; read the run";
    console.log(why);
    await post(sha, verdictContext(job), "error", why);
    return 1;
  }
  const failed = texts.flatMap(failingFiles);
  // Whatever the blame can't read, the red is still posted, naming no one.
  const blame = await history(job).then(blameOf, (e: unknown) => {
    console.error(`the landings to blame can't be read: ${(e as Error).message}`);
    return undefined;
  });
  const text = redText([...new Set(failed)], blame);
  console.log(text);
  await post(sha, verdictContext(job), "failure", text);
  return 0;
};

if (import.meta.main) {
  const [verb, ...rest] = process.argv.slice(2);
  const done =
    verb === "plan"
      ? plan()
      : verb === "verdict"
        ? verdict(rest)
        : Promise.reject(new Error("usage: screens-run.ts plan | verdict <log>..."));
  done.then(
    (code) => process.exit(code),
    (e: unknown) => {
      console.error((e as Error).message);
      process.exit(1);
    },
  );
}
