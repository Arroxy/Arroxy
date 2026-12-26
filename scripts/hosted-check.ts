// Tests a landing stack on GitHub's machines before it lands: the stack's
// twin (queue/public-twin.ts) goes to a branch of its own on the public
// repository, `.github/workflows/check.yml` runs there, and the branch goes
// away again.  It decides nothing: the queue's own run still does.
//
//   node scripts/hosted-check.ts <stack>             says what it would push,
//                                                    with the links it adds, for
//                                                    a person to read; changes
//                                                    nothing on GitHub
//   node scripts/hosted-check.ts <stack> --push      pushes, starts the run,
//                                                    waits for it, and deletes
//                                                    the branch
//     --jobs <file>   the run's jobs (check.yml's `jobs`), not its default
//     --minutes <n>   how long to wait for a verdict (default 60)
//   node scripts/hosted-check.ts --clean             ends what a killed wait
//                                                    left on GitHub
//
// It takes only a stack the landing queue holds (`publicTwin` says what else
// it refuses).  A pushed commit counts as published for good: a stack that
// fails there has been public too, and deleting its branch takes nothing back.
//
// Exit 0: every job passed.  Exit 1: a job failed.  Exit 2: no verdict
// (refused, a release on GitHub, GitHub or the home server slow or out of
// reach, stopped), so the project's own machines are the only ones to ask.
// Exit 64: usage.
//
// It pushes `queue/<the stack's hash>-<when>` and nothing else: no caller names
// a branch, and `main` can't be one.  The address is written out here because a
// checkout's own GitHub remote may have pushing turned off, which guards it
// against a push by hand.  `gh` holds the login.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import { git } from "./git.ts";
import { addedLinks } from "./queue/added-links.ts";
import { haveCommits } from "./queue/forgejo.ts";
import { publicTwin } from "./queue/public-twin.ts";
import { readState } from "./queue/store.ts";

const REPO = "Arroxy/Arroxy";
const WORKFLOW = "check.yml";
const PREFIX = "queue/";
const LOOK_MS = 60_000;
/** Long enough for Node to hear a signal that came while it was blocked. */
const HEAR_MS = 100;
/** Runs that build or publish what users get: no test may take a machine from one. */
const FIRST = ["release.yml", "publish.yml", "feed.yml"];

/** What the check asks of GitHub; each call throws when GitHub can't answer. */
export interface Hosted {
  /** The commit GitHub's `main` is at, which this repository then holds. */
  readonly main: () => string;
  /** The latest runs that haven't ended. */
  readonly going: () => ReadonlyArray<{
    readonly id: number;
    readonly workflow: string;
    readonly event: string;
    readonly branch: string;
  }>;
  /** The `queue/` branches there are. */
  readonly branches: () => ReadonlyArray<string>;
  readonly push: (tip: string, branch: string) => void;
  /** Starts the check on `branch`, and answers its run. */
  readonly start: (branch: string, jobs: string | undefined) => number;
  readonly run: (id: number) => HostedRun;
  readonly cancel: (id: number) => void;
  readonly remove: (branch: string) => void;
}

export interface HostedRun {
  readonly link: string;
  readonly ended: boolean;
  /** Whether every job passed; false while it goes. */
  readonly passed: boolean;
  /** Whether a job failed, whatever became of the others. */
  readonly failed: boolean;
}

export interface Asked {
  readonly stack: string;
  readonly push: boolean;
  readonly jobs?: string | undefined;
  readonly minutes: number;
}

/** The time as the check sees it. */
export interface Clock {
  readonly now: () => number;
  /** Throws once the check is to stop. */
  readonly sleep: (ms: number) => Promise<unknown>;
  /** Sleeps to its end though the check is to stop: for what must still be ended. */
  readonly rest: (ms: number) => Promise<unknown>;
}

/** Why `e` was thrown, in one line: a command's own words, or what stopped a wait, before Node's. */
const said = (e: unknown): string => {
  const { message, stderr, cause } = e as Error & { readonly stderr?: string };
  return (
    stderr
      ?.trim()
      .split(/\s*\n\s*/)
      .join("; ") || (cause instanceof Error ? cause.message : message.split("\n")[0]!)
  );
};

/**
 * The branch for a check of `stack` begun at `at`, in ms: its own, so ending
 * one check never ends another of the same stack.
 */
export const branchOf = (stack: string, at: number): string => {
  if (!/^[0-9a-f]{40}$/.test(stack)) throw new Error(`${stack} is no full commit hash`);
  return `${PREFIX}${stack.slice(0, 12)}-${at.toString(36)}`;
};

/**
 * Ends the checks of stacks on GitHub and removes their `queue/` branches,
 * telling `say` what it couldn't; answers whether nothing is left.  All of
 * them, or with `only` that branch's alone, whose `runs` still going are
 * looked up unless given: GitHub may not list a new one yet.
 */
export const clean = (
  hub: Hosted,
  say: (line: string) => void,
  only?: { readonly branch: string; readonly runs?: ReadonlyArray<number> },
): boolean => {
  let left = false;
  const each = (what: string, undo: () => void) => {
    try {
      undo();
    } catch (e) {
      left = true;
      say(`left on GitHub: ${what}: ${said(e)}`);
    }
  };
  const ours = (branch: string) =>
    only === undefined ? branch.startsWith(PREFIX) : branch === only.branch;
  // The branches first and whatever else fails: they are what is public.
  each("queue branches", () => {
    for (const b of hub.branches().filter(ours)) each(b, () => hub.remove(b));
  });
  each("runs", () => {
    const mine = (r: ReturnType<Hosted["going"]>[number]) =>
      r.workflow === WORKFLOW && r.event === "workflow_dispatch" && ours(r.branch);
    const ids = only?.runs ?? hub.going().flatMap((r) => (mine(r) ? [r.id] : []));
    for (const id of ids) each(`run ${id}`, () => hub.cancel(id));
  });
  return !left;
};

/**
 * Runs the check of `asked.stack`, telling `say` each step, and answers the
 * exit code.  `twinOf` makes the stack's twin for a `main`.  Before it pushes
 * it ends every older stack's check (`clean`): one stack is tested at a time,
 * and an older one's run is of no use once the queue has a newer.  After, it
 * ends its own alone, however the wait went, so the check that replaced it
 * goes on.  A killed process, or a GitHub that takes no word for a minute,
 * leaves something, for the next or `--clean`.
 */
export const hostedCheck = async (
  asked: Asked,
  twinOf: (main: string) => ReturnType<typeof publicTwin>,
  hub: Hosted,
  say: (line: string) => void,
  { now, sleep: wait, rest }: Clock,
): Promise<0 | 1 | 2> => {
  const branch = branchOf(asked.stack, now());
  const first = () => {
    const names = hub.going().flatMap((r) => (FIRST.includes(r.workflow) ? [r.workflow] : []));
    if (names.length > 0) say(`GitHub's machines go to ${[...new Set(names)].join(", ")} first`);
    return names.length > 0;
  };
  try {
    const twin = twinOf(hub.main());
    if ("refused" in twin) {
      say(`not on GitHub: ${twin.refused}`);
      return 2;
    }
    say(`${twin.commits} commits on main's ${twin.onto.slice(0, 10)}; nothing private found`);
    if (!asked.push) {
      say(`would push ${twin.tip} to ${branch} and start ${WORKFLOW} there; --push does it`);
      return 0;
    }
    if (first()) return 2;
    clean(hub, say);
    // All of the above blocks, so a signal that came meanwhile is heard only
    // here: the last moment a stack can still be kept from going public.
    await wait(HEAR_MS);
    let id: number | undefined;
    let ended = false;
    try {
      hub.push(twin.tip, branch);
      id = hub.start(branch, asked.jobs);
      const until = now() + asked.minutes * 60_000;
      say(`run ${id} on ${branch}`);
      while (now() < until) {
        await wait(LOOK_MS);
        try {
          const run = hub.run(id);
          ended = run.ended;
          if (run.ended) {
            say(`${run.passed ? "passed" : run.failed ? "failed" : "no verdict"}: ${run.link}`);
            return run.passed ? 0 : run.failed ? 1 : 2;
          }
          if (first()) return 2;
        } catch (e) {
          // An outage shorter than the wait costs nothing.
          say(`GitHub doesn't answer: ${said(e)}`);
        }
      }
      say(`no verdict in ${asked.minutes} minutes`);
      return 2;
    } finally {
      const mine = { branch, ...(id === undefined ? {} : { runs: ended ? [] : [id] }) };
      // Again after a minute when GitHub didn't take it, or when a push or a
      // start failed, which may still take effect.
      if (!clean(hub, say, mine) || id === undefined) {
        say("a minute until another look at what is left on GitHub");
        await rest(LOOK_MS);
        clean(hub, say, mine);
      }
    }
  } catch (e) {
    say(`no verdict: ${said(e)}`);
    return 2;
  }
};

/** `gh`'s answer to a REST call, `body` sent as JSON. */
type Gh = (args: ReadonlyArray<string>, body?: unknown) => string;

const gh: Gh = (args, body) =>
  execFileSync("gh", ["api", ...args, ...(body === undefined ? [] : ["--input", "-"])], {
    encoding: "utf8",
    timeout: 60_000,
    maxBuffer: 64 * 2 ** 20,
    ...(body === undefined ? {} : { input: JSON.stringify(body) }),
    stdio: ["pipe", "pipe", "pipe"],
  });

/** git against a server: never a prompt no one would see, never a wait without end. */
const remote = (args: ReadonlyArray<string>, cwd = process.cwd()): string =>
  execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    timeout: 180_000,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    stdio: ["ignore", "pipe", "pipe"],
  });

/**
 * The commit branch `name` of `url` is at, fetched.  Asked by name and
 * fetched by hash: `FETCH_HEAD` is every git process's in the checkout, and
 * another's fetch would pass for this one's answer.
 */
const headOf = (url: string, name: string, cwd?: string): string => {
  const sha = remote(["ls-remote", url, `refs/heads/${name}`], cwd).split("\t")[0] ?? "";
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error(`${url} has no branch ${name}`);
  remote(["fetch", "-q", "--no-tags", "--no-write-fetch-head", url, sha], cwd);
  return sha;
};

/** GitHub itself, its git at `url`, from the repository at `cwd`. */
export const hosted = (url = `https://github.com/${REPO}.git`, cwd?: string, call = gh): Hosted => {
  const actions = `repos/${REPO}/actions`;
  // The one place that writes to the repository: a commit, or nothing, to a
  // queue branch, and no tag along with it.
  const send = (tip: string, branch: string): void => {
    if (!branch.startsWith(PREFIX)) throw new Error(`${branch} is no ${PREFIX} branch`);
    remote(["push", "-q", "--no-follow-tags", url, `${tip}:refs/heads/${branch}`], cwd);
  };
  return {
    main: () => headOf(url, "main", cwd),
    going: () =>
      (
        JSON.parse(call([`${actions}/runs?per_page=100`])) as {
          readonly workflow_runs: ReadonlyArray<{
            readonly id: number;
            readonly path: string;
            readonly event: string;
            readonly status: string;
            readonly head_branch: string | null;
          }>;
        }
      ).workflow_runs
        .filter((r) => r.status !== "completed")
        .map((r) => ({
          id: r.id,
          workflow: r.path.replace(/@.*$/, "").split("/").at(-1) ?? "",
          event: r.event,
          branch: r.head_branch ?? "",
        })),
    branches: () =>
      remote(["ls-remote", url, `refs/heads/${PREFIX}*`], cwd)
        .split("\n")
        .filter((l) => l !== "")
        .map((l) => l.replace(/^.*\trefs\/heads\//, "")),
    push: (tip, branch) => send(tip, branch),
    start: (branch, jobs) =>
      (
        JSON.parse(
          call(
            [
              "-H",
              "X-GitHub-Api-Version: 2026-03-10",
              "-X",
              "POST",
              `${actions}/workflows/${WORKFLOW}/dispatches`,
            ],
            { ref: branch, inputs: jobs === undefined ? {} : { jobs } },
          ),
        ) as { readonly workflow_run_id: number }
      ).workflow_run_id,
    run: (id) => {
      const r = JSON.parse(call([`${actions}/runs/${id}`])) as {
        readonly html_url: string;
        readonly status: string;
        readonly conclusion: string | null;
      };
      const ended = r.status === "completed";
      const passed = ended && r.conclusion === "success";
      const jobs =
        !ended || passed
          ? []
          : (
              JSON.parse(call([`${actions}/runs/${id}/jobs?per_page=100`])) as {
                readonly jobs: ReadonlyArray<{ readonly conclusion: string | null }>;
              }
            ).jobs;
      return {
        link: r.html_url,
        ended,
        passed,
        failed: jobs.some((j) => j.conclusion === "failure" || j.conclusion === "timed_out"),
      };
    },
    cancel: (id) => void call(["-X", "POST", `${actions}/runs/${id}/cancel`]),
    remove: (branch) => send("", branch),
  };
};

const usage = (): never => {
  console.error(
    "usage: node scripts/hosted-check.ts <stack> [--push] [--jobs <file>] [--minutes <n>]\n" +
      "       node scripts/hosted-check.ts --clean",
  );
  process.exit(64);
};

const main = async (): Promise<number> => {
  const options = {
    push: { type: "boolean", default: false },
    clean: { type: "boolean", default: false },
    jobs: { type: "string" },
    minutes: { type: "string", default: "60" },
  } as const;
  let args;
  try {
    args = parseArgs({ allowPositionals: true, options });
  } catch {
    return usage();
  }
  const { values, positionals } = args;
  const minutes = Number(values.minutes);
  if (positionals.length !== (values.clean ? 0 : 1) || !(minutes > 0)) return usage();
  if (values.clean) return clean(hosted(), console.log) ? 0 : 2;
  try {
    const next = headOf("forgejo", "next");
    const queue = headOf("forgejo", "queue");
    const stack = git(["rev-parse", "--verify", `${positionals[0]}^{commit}`]).trim();
    const { state: record } = readState(process.cwd());
    const ids = record.stacks.find((s) => s.sha === stack)?.ids ?? [];
    haveCommits(
      process.cwd(),
      record.entries.flatMap((e) => (ids.includes(e.id) ? [e.on ?? e.base, e.vetted] : [])),
      // Every other branch's, to tell whose commits one holds.
      record.entries.flatMap((e) => [e.vetted, ...(e.newer === undefined ? [] : [e.newer.vetted])]),
    );
    const stop = new AbortController();
    for (const s of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
      process.on(s, () => stop.abort(new Error(`stopped by ${s}`)));
    return await hostedCheck(
      {
        stack,
        push: values.push,
        jobs: values.jobs === undefined ? undefined : readFileSync(values.jobs, "utf8"),
        minutes,
      },
      (at) => {
        const twin = publicTwin(process.cwd(), { next, stack, record, queue, main: at });
        if (!values.push && !("refused" in twin)) {
          const links = addedLinks(process.cwd(), twin.onto, twin.tip);
          console.log(
            links.length === 0
              ? "it adds no link that main lacks, but to example hosts"
              : `read the links it adds; each must be made up or public already:\n  ${links.join("\n  ")}`,
          );
        }
        return twin;
      },
      hosted(),
      console.log,
      {
        now: Date.now,
        sleep: (ms) => sleep(ms, undefined, { signal: stop.signal }),
        rest: (ms) => sleep(ms),
      },
    );
  } catch (e) {
    console.log(`no verdict: ${said(e)}`);
    return 2;
  }
};

if (import.meta.main) process.exitCode = await main();
