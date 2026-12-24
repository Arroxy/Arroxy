// The full screens run of one commit (screens.yml): every screens test file,
// on Linux, on Windows or on both, started by hand or by the release gate,
// whose step 1 starts it at its candidate where no run of the full suite had
// them all (scripts/gate/record.ts, `screensToStart`) and reads each
// job's verdict (scripts/gate/judge.ts), matching it to its run by the run's
// link (`runUrl`).  The queue's own run has them on Linux alone.
//
//   node scripts/screens-run.ts plan             writes the run's jobs to
//                                                GITHUB_OUTPUT as `include`
//   node scripts/screens-run.ts verdict <log>... records the job's verdict on
//                                                the commit it ran, with the
//                                                files that failed

import { appendFileSync, readFileSync } from "node:fs";
import { api, env } from "./ci-gate.ts";
import { passingVerdict, vitestRead } from "./headroom.ts";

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

const VERDICT = "screens on next / ";
/** The commit status context a job's verdict goes under. */
export const verdictContext = (job: string) => `${VERDICT}${job}`;
/** The jobs a run makes: those asked, `linux`, `windows` or `both`. */
export const planRows = (asked: string | undefined): ReadonlyArray<Row> =>
  asked === "windows" ? [WINDOWS] : asked === "both" ? [LINUX, WINDOWS] : [LINUX];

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

/** A red verdict's text: the files that failed. */
export const redText = (failed: ReadonlyArray<string>): string =>
  failed.length === 0
    ? "failed: no failing test in its log: read the run"
    : `failed: ${failed.slice(0, MAX_FILES).join(", ")}${failed.length > MAX_FILES ? ` and ${failed.length - MAX_FILES} more` : ""}`;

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

/**
 * The `plan` verb: the jobs this run makes (`planRows`), as `include` in
 * GITHUB_OUTPUT, each marked `pending` on the commit, so a run that ends
 * before a job's verdict reads as one that gave none.
 */
const plan = async (): Promise<number> => {
  const sha = env("GITHUB_SHA");
  const rows = planRows(process.env["SYSTEM"]);
  console.log(`running ${rows.map((r) => r.job).join(" and ")} on ${sha}`);
  for (const r of rows)
    await post(sha, verdictContext(r.job), "pending", "running").catch((e: unknown) =>
      console.log(`${r.job} wasn't marked running: ${(e as Error).message}`),
    );
  appendFileSync(env("GITHUB_OUTPUT"), `include=${JSON.stringify(rows)}\n`);
  return 0;
};

/**
 * The `verdict` verb: records the job's verdict on its commit under
 * `verdictContext`, with `redText` when it failed, or `error` when its log
 * holds no vitest result, whatever ended it, as no test ran.  Fails when the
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
  // A run that died before vitest printed its files says nothing of the tests.
  const success = env("JOB_STATUS") === "success";
  const read = success ? texts.some(passingVerdict) : vitestRead(texts);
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
  const text = redText([...new Set(failed)]);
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
