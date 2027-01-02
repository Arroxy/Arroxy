// GitHub's side of the landing queue: its machines test a stack before it
// lands, and its `main` follows `next`.  The stack's twin (queue/public-twin.ts)
// goes to a branch of its own on the public repository, whose push starts
// `.github/workflows/check.yml` there.
//
//   node scripts/hosted-check.ts <stack>          says what it would push;
//                                                 changes nothing on GitHub
//   node scripts/hosted-check.ts <stack> --push   asks for the test and waits
//     --after <run>   one more run, after that one
//     --json          prints the last `Answer` alone
//   node scripts/hosted-check.ts <stack> --drop   ends the stack's runs and
//                                                 removes its branches
//
// Exit 0: passed.  Exit 1: red.  Exit 2: no verdict (GitHub may not have it,
// won't judge it, or is out of reach), so the project's own machines are the
// only ones to ask.  Exit 64: usage.
//
// A pushed commit counts as published for good: a stack that is red there has
// been public too, and deleting its branch takes nothing back.
//
// Nothing here waits or remembers, but for that command: a call asks GitHub,
// answers and ends, and finds a stack's run by its branch's name.  What must be
// remembered, such as which side decides a stack, is the queue's.  The address
// is written out because a checkout's own GitHub remote may have pushing turned
// off, which guards it against a push by hand.  `gh` holds the login.

import { execFile, execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs, promisify } from "node:util";
import { git } from "./git.ts";
import { haveCommits } from "./queue/forgejo.ts";
import { type HostedJob, judgeRun } from "./queue/hosted-run.ts";
import { nextTwin, publicTwin, type Twin } from "./queue/public-twin.ts";
import { readState } from "./queue/store.ts";

export { STACK_MOST } from "./queue/public-twin.ts";
export { newLinks } from "./queue/added-links.ts";

const REPO = "Arroxy/Arroxy";
const WORKFLOW = "check.yml";
const PREFIX = "queue/";
/** How long a stack may wait for GitHub's verdict, from its run's start. */
const SLOW_MS = 60 * 60_000;
/** How often one process asks GitHub about the same stack. */
const LOOK_MS = 60_000;
/**
 * How long one question to GitHub may take (they take one to three seconds),
 * and how long what carries files may: a queue's driver waits for each, and
 * can ask again.
 */
const ANSWER_MS = 10_000;
const LOGS_MS = 15_000;
const FILES_MS = 60_000;
/** Runs that build or publish what users get: no test takes a machine from one. */
const FIRST = ["release.yml", "publish.yml", "feed.yml"];
/**
 * Whether landings move GitHub's `main`.  Off, only the maintainer's own hand
 * does: turning it on makes every landing public within minutes.
 */
const MOVES_MAIN: boolean = false;

/** What GitHub says of a stack's test. */
export type Answer =
  /** It has no run: not asked, GitHub hasn't started one yet, or the queue tests another stack by now. */
  | { readonly answer: "none" }
  | { readonly answer: "going"; readonly run: number; readonly link: string }
  | { readonly answer: "passed"; readonly run: number; readonly link: string }
  /** Every job has ended; `failures` as home's jobs record them (ci-gate.ts, `report`). */
  | {
      readonly answer: "red";
      readonly run: number;
      readonly link: string;
      readonly failures: ReadonlyArray<string>;
    }
  /**
   * Final for this stack: GitHub won't judge it, which says nothing about it.
   * Without a `run` it is remembered by this process alone, so the queue keeps
   * it: asked by another, GitHub may take the stack after all.
   */
  | {
      readonly answer: "unjudged";
      readonly why: Why;
      readonly said: string;
      readonly run?: number;
      readonly link?: string;
    }
  /** GitHub is out of reach, or the home server for what a push needs: ask again. */
  | { readonly answer: "unknown"; readonly said: string };

export type Why =
  /** It holds what may not go public now (`publicTwin`). */
  | "private"
  /** It can't go out now for what landed before it, or since the check itself failed (`publicTwin`). */
  | "behind"
  /** It may go public, but isn't tested there: too long, unreviewed, a merge. */
  | "refused"
  /** A release has the machines.  One that starts later stops no test. */
  | "busy"
  /** Its run ended without judging the tests: a machine lost, a cancel, an install that failed. */
  | "broken"
  /** No verdict an hour after its run began. */
  | "slow";

/** What became of GitHub's `main`. */
export interface MainMove {
  /**
   * `off`: landings don't move it.  `held`: someone keeps it where it is.
   * `later`: GitHub is out of reach or `main` has just moved, so call again.
   * `needs a person`: calling again changes nothing.
   */
  readonly main: "moved" | "there" | "off" | "held" | "later" | "needs a person";
  readonly said: string;
}

interface Run {
  readonly id: number;
  readonly link: string;
  readonly status: string;
  readonly conclusion: string | null;
  /** When it was asked for and when it last changed, its end once it has ended; in ms, by GitHub's clock. */
  readonly created: number;
  readonly updated: number;
}

/** What this module asks of GitHub; each call throws when GitHub can't answer. */
export interface GitHub {
  /** The commit `main` is at, which this repository then holds. */
  readonly main: () => string;
  /** The latest runs that hold a machine or wait for one, not those that wait for a person's approval. */
  readonly going: () => ReadonlyArray<{
    readonly id: number;
    readonly workflow: string;
    readonly event: string;
    readonly branch: string;
  }>;
  /** check.yml's runs on `branch`, newest first, those of a branch that is gone too. */
  readonly runs: (branch: string) => ReadonlyArray<Run>;
  readonly jobs: (run: number) => ReadonlyArray<HostedJob>;
  /** The logs job `job` of `run` kept, by name without `.log`; undefined when it kept none. */
  readonly logs: (run: number, job: string) => Promise<ReadonlyMap<string, string> | undefined>;
  /** The `queue/` branches there are. */
  readonly branches: () => ReadonlyArray<string>;
  /** Makes `branch` at `tip`; false when there is one of that name already. */
  readonly push: (tip: string, branch: string) => boolean;
  /** Moves `main` from `from` to `tip`, a commit after it; false when it isn't at `from` any more. */
  readonly forward: (from: string, tip: string) => boolean;
  readonly cancel: (run: number) => void;
  readonly remove: (branch: string) => void;
}

/** What the queue holds, for a check of what may go public. */
export interface Queue {
  /** Whether `stack` is what the queue tests now, not one it has gone on from. */
  readonly tests: (stack: string) => boolean;
  readonly stack: (stack: string, main: string) => Twin;
  readonly next: (main: string) => Twin;
  /** Why `main` is kept where it is, when it is. */
  readonly mainHeld: () => string | undefined;
}

/** Why `e` was thrown, in one line: a command's own words before Node's. */
const said = (e: unknown): string => {
  const { message, stderr } = e as Error & { readonly stderr?: string };
  return (
    stderr
      ?.trim()
      .split(/\s*\n\s*/)
      .join("; ") || message.split("\n")[0]!
  );
};

/** The start of the names of `stack`'s branches; what follows is the run it was asked after. */
const branchesOf = (stack: string): string => {
  if (!/^[0-9a-f]{40}$/.test(stack)) throw new Error(`${stack} is no full commit hash`);
  return `${PREFIX}${stack.slice(0, 12)}-`;
};

/** GitHub's side of a landing queue whose commits `queue` checks, at the time `now` tells. */
export const hostedCheck = (
  github: GitHub,
  queue: Queue,
  now: () => number = Date.now,
  movesMain = MOVES_MAIN,
) => {
  /** The last answer about each branch, and when; `asked` when a run of it is on its way. */
  const last = new Map<
    string,
    { readonly at: number; readonly answer: Answer; readonly asked?: true }
  >();

  /** The branches whose run was seen going and the others' runs ended then. */
  const alone = new Set<string>();

  /** `find`'s answer; what GitHub's silence throws is `unknown`. */
  const orUnknown = async (find: () => Answer | Promise<Answer>): Promise<Answer> => {
    try {
      return await find();
    } catch (e) {
      return { answer: "unknown", said: said(e) };
    }
  };

  const seen = async (branch: string): Promise<Answer> => {
    const run = github.runs(branch)[0];
    if (run === undefined) return { answer: "none" };
    const at = { run: run.id, link: run.link };
    const ended = run.status === "completed";
    // By the run's own times once it has ended, so every caller says the same.
    if ((ended ? run.updated : now()) - run.created >= SLOW_MS)
      return { answer: "unjudged", why: "slow", said: "no verdict in an hour", ...at };
    if (!ended) return { answer: "going", ...at };
    const jobs = run.conclusion === "success" ? [] : github.jobs(run.id);
    return { ...(await judgeRun(run.conclusion, jobs, (j) => github.logs(run.id, j.name))), ...at };
  };

  const look = async (stack: string, { after = 0 }: Ask = {}): Promise<Answer> => {
    const branch = `${branchesOf(stack)}${after}`;
    const kept = last.get(branch);
    // An ended run says the same for good.
    if (
      kept !== undefined &&
      (now() - kept.at < LOOK_MS || ["passed", "red", "unjudged"].includes(kept.answer.answer))
    )
      return kept.answer;
    const answer = await orUnknown(() => seen(branch));
    last.set(branch, { at: now(), answer });
    return answer;
  };

  /**
   * Ends the runs of the `queue/` branches `which` picks, those whose branch is
   * gone too, and removes the branches; throws what it couldn't, once all are
   * tried.
   */
  const end = (which: (branch: string) => boolean): void => {
    const left: Array<string> = [];
    const each = (what: string, undo: () => void) => {
      try {
        undo();
      } catch (e) {
        left.push(`${what}: ${said(e)}`);
      }
    };
    // The branches first: they are what is public.
    each("queue branches", () => {
      for (const b of github.branches().filter(which)) each(b, () => github.remove(b));
    });
    each("runs", () => {
      for (const r of github.going())
        if (r.workflow === WORKFLOW && r.event === "push")
          if (r.branch.startsWith(PREFIX) && which(r.branch))
            each(`run ${r.id}`, () => github.cancel(r.id));
    });
    for (const b of last.keys()) if (which(b)) last.delete(b);
    if (left.length > 0) throw new Error(`left on GitHub: ${left.join("; ")}`);
  };

  return {
    /**
     * What GitHub says of `stack` now, changing nothing there: of the run
     * asked for with the same `after`.  Free to call on every turn: it asks
     * GitHub once a minute at most and answers from the last time in between.
     */
    look,

    /**
     * Has GitHub test `stack`, which must be what the queue tests now (else it
     * does nothing and answers `none`) and which the queue's record must name.
     * Starts nothing where a run of it is there, or, with `after`, one asked for
     * after that run: the push of a branch named for both is the claim, so two
     * callers at once start one.  Ends the runs of other stacks.
     * A run it starts shows as `none` until GitHub lists it.
     */
    ask: async (stack: string, how: Ask = {}): Promise<Answer> => {
      const there = await look(stack, how);
      const branch = `${branchesOf(stack)}${how.after ?? 0}`;
      if (there.answer === "going" && !alone.has(branch)) {
        // Once more, for a run of another stack that GitHub listed only after
        // this one had cleaned up.
        return orUnknown(() => {
          if (queue.tests(stack)) end((b) => b !== branch);
          alone.add(branch);
          return there;
        });
      }
      if (there.answer !== "none" || last.get(branch)?.asked === true) return there;
      return orUnknown(() => {
        const asked = () => {
          last.set(branch, { at: now(), answer: { answer: "none" }, asked: true });
          return { answer: "none" } as const;
        };
        if (github.branches().includes(branch)) return asked();
        const final = (why: Why, reason: string): Answer => {
          const answer = { answer: "unjudged", why, said: reason } as const;
          last.set(branch, { at: now(), answer });
          return answer;
        };
        const twin = queue.stack(stack, github.main());
        // The check took a while: the queue may have gone on to the next stack,
        // whose run this one must not end, and a stack it has left is judged by
        // no one.
        if (!queue.tests(stack)) return { answer: "none" };
        // Before a release's: `private` holds the stack's landing back too.
        if ("refused" in twin) return final(twin.why, twin.refused);
        const first = github
          .going()
          .flatMap((r) => (FIRST.includes(r.workflow) ? [r.workflow] : []));
        if (first.length > 0)
          return final("busy", `GitHub's machines go to ${[...new Set(first)].join(", ")} first`);
        end((b) => b !== branch);
        github.push(twin.tip, branch);
        return asked();
      });
    },

    /** Ends `stack`'s runs and removes its branches; nothing to end is fine.  Throws what it couldn't. */
    drop: async (stack: string): Promise<void> => {
      const mine = branchesOf(stack);
      end((b) => b.startsWith(mine));
    },

    /**
     * Moves GitHub's `main` to the twin of `next`'s tip, forward only.  Safe to
     * call at any time and again; it never throws, and no landing waits for it:
     * the next stack's twin takes along what `main` still lacks.
     */
    moveMain: async (): Promise<MainMove> => {
      if (!movesMain) return { main: "off", said: "landings don't move GitHub's main" };
      try {
        const from = github.main();
        const twin = queue.next(from);
        // Last, as the check takes a while and someone may hold it meanwhile.
        const why = queue.mainHeld();
        if (why !== undefined) return { main: "held", said: why };
        if ("refused" in twin) return { main: "needs a person", said: twin.refused };
        if (twin.commits === 0) return { main: "there", said: `main is at ${from}` };
        return github.forward(from, twin.tip)
          ? { main: "moved", said: `main ${from.slice(0, 10)} -> ${twin.tip}` }
          : { main: "later", said: "main has just moved" };
      } catch (e) {
        // GitHub's own rules for `main` say no the same way each time.
        const main = /rule violations|protected branch/.test(said(e)) ? "needs a person" : "later";
        return { main, said: said(e) };
      }
    },
  };
};

interface Ask {
  /** One more run of a stack: the number of the run it comes after. */
  readonly after?: number | undefined;
}

/** `gh`'s answer to a REST call. */
type Gh = (args: ReadonlyArray<string>) => string;

const gh: Gh = (args) =>
  execFileSync("gh", ["api", ...args], {
    encoding: "utf8",
    timeout: ANSWER_MS,
    maxBuffer: 64 * 2 ** 20,
    stdio: ["ignore", "pipe", "pipe"],
  });

/** git against a server: never a prompt no one would see, never a wait without end. */
const remote = (args: ReadonlyArray<string>, cwd = process.cwd(), timeout = FILES_MS): string =>
  execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    timeout,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" },
    stdio: ["ignore", "pipe", "pipe"],
  });

/**
 * The commit branch `name` of `url` is at, fetched.  Asked by name and
 * fetched by hash: `FETCH_HEAD` is every git process's in the checkout, and
 * another's fetch would pass for this one's answer.
 */
const headOf = (url: string, name: string, cwd?: string): string => {
  const sha = remote(["ls-remote", url, `refs/heads/${name}`], cwd, ANSWER_MS).split("\t")[0] ?? "";
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error(`${url} has no branch ${name}`);
  remote(["fetch", "-q", "--no-tags", "--no-write-fetch-head", url, sha], cwd);
  return sha;
};

/** The logs in the artifact `name` of `run`, by file name without `.log`. */
const logsOf = async (
  run: number,
  name: string,
): Promise<ReadonlyMap<string, string> | undefined> => {
  const dir = mkdtempSync(join(tmpdir(), "hosted-logs-"));
  try {
    await promisify(execFile)(
      "gh",
      ["run", "download", String(run), "-R", REPO, "-n", name, "-D", dir],
      { timeout: LOGS_MS },
    );
    return new Map(
      readdirSync(dir)
        .filter((f) => f.endsWith(".log"))
        .map((f) => [f.slice(0, -".log".length), readFileSync(join(dir, f), "utf8")]),
    );
  } catch (e) {
    // gh's words for an artifact that isn't there, and for a run with none.
    if (/no (valid )?artifacts? /.test((e as { readonly stderr?: string }).stderr ?? ""))
      return undefined;
    throw e;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

/** GitHub itself, its git at `url`, from the repository at `cwd`. */
export const gitHub = (url = `https://github.com/${REPO}.git`, cwd?: string, call = gh): GitHub => {
  const actions = `repos/${REPO}/actions`;
  /** Pushes `spec` when the branch it names is at `expected` (empty: when there is none); false when it isn't. */
  const send = (spec: string, branch: string, expected?: string): boolean => {
    const ref = `refs/heads/${branch}`;
    const lease = expected === undefined ? [] : [`--force-with-lease=${ref}:${expected}`];
    try {
      remote(["push", "-q", "--no-follow-tags", ...lease, url, `${spec}:${ref}`], cwd);
      return true;
    } catch (e) {
      if (expected !== undefined && /\[rejected\]|cannot lock ref/.test(said(e))) return false;
      throw e;
    }
  };
  const own = (branch: string): string => {
    if (!branch.startsWith(PREFIX)) throw new Error(`${branch} is no ${PREFIX} branch`);
    return branch;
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
        // `waiting` is for an approval, as a release's publishing does.
        .filter((r) => r.status !== "completed" && r.status !== "waiting")
        .map((r) => ({
          id: r.id,
          workflow: r.path.replace(/@.*$/, "").split("/").at(-1) ?? "",
          event: r.event,
          branch: r.head_branch ?? "",
        })),
    runs: (branch) =>
      (
        JSON.parse(
          call([
            `${actions}/workflows/${WORKFLOW}/runs?per_page=20&branch=${encodeURIComponent(branch)}`,
          ]),
        ) as {
          readonly workflow_runs: ReadonlyArray<{
            readonly id: number;
            readonly html_url: string;
            readonly status: string;
            readonly conclusion: string | null;
            readonly created_at: string;
            readonly updated_at: string;
            readonly event: string;
          }>;
        }
      ).workflow_runs
        // A fork's pull request may come from a branch of the same name.
        .filter((r) => r.event === "push")
        .map((r) => ({
          id: r.id,
          link: r.html_url,
          status: r.status,
          conclusion: r.conclusion,
          created: Date.parse(r.created_at),
          updated: Date.parse(r.updated_at),
        })),
    jobs: (run) =>
      (
        JSON.parse(call([`${actions}/runs/${run}/jobs?per_page=100`])) as {
          readonly jobs: ReadonlyArray<HostedJob>;
        }
      ).jobs,
    logs: (run, job) => logsOf(run, `logs ${job}`),
    branches: () =>
      remote(["ls-remote", url, `refs/heads/${PREFIX}*`], cwd, ANSWER_MS)
        .split("\n")
        .filter((l) => l !== "")
        .map((l) => l.replace(/^.*\trefs\/heads\//, "")),
    push: (tip, branch) => send(tip, own(branch), ""),
    forward: (from, tip) => {
      if (git(["merge-base", from, tip], cwd).trim() !== from)
        throw new Error(`${tip} doesn't follow main's ${from}`);
      return send(tip, "main", from);
    },
    cancel: (run) => void call(["-X", "POST", `${actions}/runs/${run}/cancel`]),
    remove: (branch) => void send("", own(branch)),
  };
};

/** The landing queue as this checkout reads it: its state, and `next` and `queue` on the home server. */
export const landingQueue = (cwd = process.cwd()): Queue => ({
  tests: (stack) => headOf("forgejo", "queue", cwd) === stack,
  stack: (stack, main) => {
    const next = headOf("forgejo", "next", cwd);
    const queue = headOf("forgejo", "queue", cwd);
    const { state: record } = readState(cwd);
    const ids = record.stacks.find((s) => s.sha === stack)?.ids ?? [];
    haveCommits(
      cwd,
      record.entries.flatMap((e) => (ids.includes(e.id) ? [e.on ?? e.base, e.vetted] : [])),
      // Every other branch's, to tell whose commits one holds.
      record.entries.flatMap((e) => [e.vetted, ...(e.newer === undefined ? [] : [e.newer.vetted])]),
    );
    return publicTwin(cwd, { next, stack, record, queue, main });
  },
  next: (main) =>
    nextTwin(cwd, { next: headOf("forgejo", "next", cwd), main, record: readState(cwd).state }),
  mainHeld: () => readState(cwd).state.mainHeld?.why,
});

const usage = (): never => {
  console.error(
    "usage: node scripts/hosted-check.ts <stack> [--push [--after <run>] [--json] | --drop]",
  );
  process.exit(64);
};

const EXIT = { none: 2, going: 2, passed: 0, red: 1, unjudged: 2, unknown: 2 } as const;

const main = async (): Promise<number> => {
  const options = {
    push: { type: "boolean", default: false },
    drop: { type: "boolean", default: false },
    after: { type: "string" },
    json: { type: "boolean", default: false },
  } as const;
  let args;
  try {
    args = parseArgs({ allowPositionals: true, options });
  } catch {
    return usage();
  }
  const { values, positionals } = args;
  const after = values.after === undefined ? undefined : Number(values.after);
  if (positionals.length !== 1 || (values.push && values.drop)) return usage();
  if (after !== undefined && !(values.push && Number.isInteger(after) && after > 0)) return usage();
  try {
    const stack = git(["rev-parse", "--verify", `${positionals[0]}^{commit}`]).trim();
    const github = gitHub();
    const queue = landingQueue();
    if (!values.push && !values.drop) {
      const twin = queue.stack(stack, github.main());
      console.log(
        "refused" in twin
          ? `not on GitHub (${twin.why}): ${twin.refused}`
          : `would push ${twin.tip}, ${twin.commits} commits on main's ${twin.onto.slice(0, 10)}; --push does it`,
      );
      return "refused" in twin ? 2 : 0;
    }
    const check = hostedCheck(github, queue);
    if (values.drop) {
      await check.drop(stack);
      return 0;
    }
    let shown = "";
    // GitHub lists a run within seconds; silence this long is no verdict.
    for (let silent = 0; silent < 10;) {
      const answer = await check.ask(stack, { after });
      const line = JSON.stringify(answer);
      if (!values.json && line !== shown) console.log(line);
      shown = line;
      if (["passed", "red", "unjudged"].includes(answer.answer)) {
        if (values.json) console.log(line);
        return EXIT[answer.answer];
      }
      silent = answer.answer === "going" ? 0 : silent + 1;
      await sleep(LOOK_MS);
    }
    await check.drop(stack);
    if (values.json) console.log(shown);
    return 2;
  } catch (e) {
    console.log(`no verdict: ${said(e)}`);
    return 2;
  }
};

if (import.meta.main) process.exitCode = await main();
