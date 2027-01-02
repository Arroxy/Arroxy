// The landing queue's state: one JSON document in a commit at
// `refs/land-queue/state`, whose parent is the state before it.  Its home is
// that ref on Forgejo, so every machine's landings share one queue: two
// queues would each push `queue` and `next` over the other's stacks.  Each
// clone keeps a copy in its shared git dir, so every worktree sees it, and
// `git log -p refs/land-queue/state` is its history: each commit's message
// says what changed (a join, a push, a landing, an ejection), which is how
// whoever coordinates the batches hears of them, and ends with who wrote it
// (`writerLine`).  A clone with no `forgejo`
// remote, as a test's, keeps its state to itself.
//
// The state changes only by compare-and-swap (`transact`): on Forgejo a push
// leased on the commit it was read from, in a clone alone a ref update.  A
// writer that lost a race reads the new state and decides again, so no
// writer waits on a lock and none undoes another's change.  It records only what can't be
// read again from git or Forgejo: the entries, the stacks pushed to `queue`
// and when, the run seen going on one and since when, and why the queue
// stopped.  "Landed" is never written before
// `next` shows it (decide.ts, `settle`).
//
// Callers are known by machine, PID and start time, so a PID the system
// reuses for another process doesn't keep a gone caller's entry alive.  Only
// a caller's own machine can tell it gone.

import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeSync,
  writeFileSync,
} from "node:fs";
import { hostname } from "node:os";
import { dirname, join, resolve } from "node:path";
import { deflateSync } from "node:zlib";
import { git } from "../git.ts";
import { forgejoGit, OutOfReach, REMOTE } from "./forgejo.ts";

export const STATE_REF = "refs/land-queue/state";

/**
 * The state's shape.  Bump it with any change a reader of the old shape
 * would misread: a `land.ts` that finds another version refuses, rather than
 * guess at a queue that other checkouts' scripts are moving.
 */
export const VERSION = 4;

/**
 * What a run alone of a failing test runs on (manual.yml's `runner`): Linux,
 * the Windows machine work branches' runs take (the journeys' kind), or the one the
 * gate's Windows suite runs on.
 */
export type Runner = "docker" | "windows" | "windows-suite";

/**
 * Whether ejection `o` points at the entry's own changes: a failing test
 * file is among them, or they reach one through what it imports (`through`).
 * Otherwise the queue says the failure may be a flake.
 */
export const ownEjection = (o: Outcome | undefined): boolean =>
  o?.kind === "ejected" && (!o.flake || o.through === true);

/**
 * This machine, as a caller's `host` names it: the id the OS keeps for it
 * (systemd's machine-id, the Mac's platform UUID), which, unlike its host
 * name, no network change renames; the host name where there is none.
 */
export const HOST = ((): string => {
  try {
    const id = readFileSync("/etc/machine-id", "utf8").trim();
    if (id !== "") return id;
  } catch {
    // Not systemd's Linux.
  }
  if (process.platform === "darwin")
    try {
      const out = execFileSync("ioreg", ["-rd1", "-c", "IOPlatformExpertDevice"], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      });
      const uuid = /"IOPlatformUUID" = "([^"]+)"/.exec(out)?.[1];
      if (uuid !== undefined) return uuid;
    } catch {
      // No ioreg: the host name serves.
    }
  return hostname();
})();

/**
 * The runner label a run alone asks `manual.yml` for.  `docker`, the kind,
 * means Linux; as a label it is the one Linux runner branches' pre-checks
 * take, and the queue's own Linux runners have `queue`, so a run alone of a
 * red stack never waits behind the pre-checks of branches that joined
 * meanwhile.  Windows' kinds are their own labels.
 */
export const probeLabel = (runner: Runner): string => (runner === "docker" ? "queue" : runner);

/** A process waiting on the queue. */
export interface Caller {
  /** The machine it runs on; absent in a record from before the state was shared, which only one machine wrote. */
  readonly host?: string;
  readonly pid: number;
  /**
   * When it started, as `ps -o lstart=` prints it in UTC (`psStart`; a
   * record from before had local time); null when that couldn't be read.
   */
  readonly start: string | null;
}

/** How an entry left the queue.  `at` is when the state recorded it, in ms. */
export type Outcome =
  /** Its stack `next` is on `next`, with its own commits ending at `tip`. */
  | {
      readonly kind: "landed";
      readonly at: number;
      readonly next: string;
      readonly tip: string;
      /** The `queue` run that passed `next`. */
      readonly link: string;
    }
  /** None of its changes was left once replayed onto `next`: they were there already. */
  | { readonly kind: "on-next"; readonly at: number }
  /** It conflicts with `next` itself in `files`. */
  | { readonly kind: "conflict"; readonly at: number; readonly files: ReadonlyArray<string> }
  /** The stack `sha`, of which it was the first, or on `blame` the only culprit, failed in the run `link`. */
  | {
      readonly kind: "ejected";
      readonly at: number;
      readonly sha: string;
      readonly link: string;
      /** What the failed jobs recorded, one line each. */
      readonly failures: ReadonlyArray<string>;
      /** None of the failing tests' files is among its changes. */
      readonly flake: boolean;
      /**
       * Ejected from a larger stack on blame, with no search: these are the
       * stack's failing test files, or those still running in two runs cut short (decide.ts, `View.hung`), and this entry is the only one of its
       * entries whose changes touch any of them.  The others stay.
       */
      readonly blame?: ReadonlyArray<string>;
      /** On blame, no failing test file is among its changes: its changes reach them through what they import. */
      readonly through?: true;
      /** On blame, found by running the failing test alone on the tips of the stack's prefixes (`Stack.probe`), not by whose files changed. */
      readonly alone?: true;
      /**
       * Ejected with its parent, the branch it was joined `--after`, which left
       * the queue without landing.  Only an older land.ts wrote it: such an
       * entry now waits for its parent to join again (decide.ts,
       * `leftParent`).  Kept so its state still reads.
       */
      readonly parent?: string;
      /**
       * Ejected as its parent (`Entry.after`) waits at `at`, a commit that
       * doesn't hold `on`, the one this entry was built on (`Entry.on`): it
       * carries the parent's old commits.
       */
      readonly rewritten?: { readonly parent: string; readonly at: string; readonly on: string };
      /**
       * Written only by an older land.ts, which ejected an entry for its
       * related tests failing on Windows while it waited: `sha` is the
       * entry's own commit, not a stack's, and `link` names no `queue` run.
       */
      readonly windows?: true;
    }
  /**
   * Taken out of the queue, before it was in any stack or while the queue
   * was stopped: `by` "request" is `land --withdraw`,
   * "broken" its own caller, whose moves of the queue kept failing, and
   * "check" its own caller, whose real-tool check failed (decide.ts,
   * `toolsVerdict`).  A version 1 state's withdrawn outcome reads as "request" (`upgraded`).
   * `why`, for "broken", is the error the moves kept hitting; for "check", the run that failed.
   */
  | {
      readonly kind: "withdrawn";
      readonly at: number;
      readonly by: "request" | "broken" | "check";
      readonly why?: string;
    };

/** One branch in the queue. */
export interface Entry {
  /** Unique in the state; a new commit for the same branch gets a new id. */
  readonly id: number;
  readonly branch: string;
  /** Where the branch left `next` when it joined: its range is `base..vetted`. */
  readonly base: string;
  /** The commit the entry lands: the one the branch was at when it joined. */
  readonly vetted: string;
  readonly caller: Caller;
  readonly joined: number;
  /**
   * It joined to go first (`land --front`), as a fix or quarantine of a test
   * that fails whoever is in a stack does: decide.ts, `ahead`, says where it
   * goes and how long it keeps the mark.
   */
  readonly front?: true;
  /**
   * It joined with `land --keep`: whoever finishes the landing, a driver or
   * its `--hold` caller, leaves the worktree and resets the branch instead of
   * deleting them.
   */
  readonly keep?: true;
  /**
   * The branch this one is stacked on (`land <branch> --after <parent>`): it
   * sits right behind it in the queue, goes into a stack only after its
   * parent's entry in that stack, and waits in no stack while its parent's
   * newest entry is out of the queue unlanded (decide.ts, `leftParent`).
   * Gone, with `on`, once an entry of the parent that holds `on` has landed:
   * the entry's `base` becomes `on` (decide.ts, `settle`).
   */
  readonly after?: string;
  /**
   * With `after`, the parent's commit this branch was built on and checked
   * from: a waiting parent entry whose commit doesn't hold it, such as one
   * rewritten and joined again, ejects this one (decide.ts, `settle`).  Absent
   * in an entry an older land.ts wrote, which follows its parent whatever its
   * commit.
   */
  readonly on?: string;
  /**
   * A newer commit of the branch that joined while
   * this entry was in a stack: it takes the entry's place once no stack
   * holding `vetted` can still land (decide.ts, `renew`).
   */
  readonly newer?: {
    readonly vetted: string;
    readonly base: string;
    /** It may go public, though `vetted` may not (`notPublic`). */
    readonly public?: true;
  };
  /**
   * The entry whose place it took with a newer commit (`renew`): a new id,
   * in no stack yet, which the callers following that entry follow.
   */
  readonly took?: number;
  /**
   * Set when a stack that held it and others failed in tests no branch of
   * that stack changed (a flake, as far as anyone can tell), the others
   * landed, and it was the first entry left, so
   * the red verdict of the commit `sha` would have ejected it with no run of
   * its own: it waits instead, skipped by every stack that would replay it
   * to that same commit, and is tried the first time it replays to another
   * (decide.ts, `park`).
   */
  readonly parked?: {
    readonly sha: string;
    readonly at: number;
    readonly files: ReadonlyArray<string>;
  };
  /**
   * Written by an older `land.ts` while its caller's real-tool check on
   * Windows ran, which kept the entry out of stacks until `until` (ms).
   * Nothing writes it now and nothing reads it.  Needs no
   * `VERSION` bump either way: a state that carries it reads as one without
   * it, and an older `land.ts` reading a state without it stacks the entry
   * as it did any entry whose check had ended.
   */
  readonly checking?: { readonly until: number };
  /**
   * What the real-tool check of `vetted`, which its `land` runs beside the
   * queue, ended with: `passed`, or `none`, a check that gave no verdict or
   * failed only where `next` does.  A red is no value of it: it takes the
   * entry out (decide.ts, `toolsVerdict`).  Absent while the check runs, when
   * its `land` died, or when none ran, and in an older `land.ts`'s entry: it
   * holds the entry back from no stack, so nothing waits for it.
   */
  readonly tools?: "passed" | "none";
  /**
   * The tracker items it finishes (`land --closes`), as given: the state's
   * log line for its landing names them (decide.ts, `outcomeLine`), which is
   * where whoever keeps the tracker reads what to close.
   */
  readonly closes?: ReadonlyArray<string>;
  /** The links its commits add, each with why it may be public, as a person said at its join (added-links.ts). */
  readonly links?: ReadonlyArray<{ readonly link: string; readonly why: string }>;
  /**
   * Why it may not go public yet, such as a security hole it fixes: GitHub
   * never tests a stack that holds it, or commits of it (public-twin.ts).  It
   * tells those by author, date and message, so a branch that joins with its
   * commits made anew must be given the mark at its own join.
   */
  readonly notPublic?: string;
  /**
   * The clone it joined from: its machine (`HOST`) and main checkout.  Its
   * verdict and clean-up belong there (queue/verdicts.ts, `homeOf`).  Absent
   * in an entry an older `land.ts` joined, which no driver finishes.
   */
  readonly clone?: { readonly host: string; readonly main: string };
  /** Absent while it waits. */
  readonly outcome?: Outcome;
}

/** Where a stack is tested: on the home server's runners, or on GitHub's (queue/stack-test.ts). */
export type Side = "home" | "github";

/** What is kept of a stack's test; read by queue/stack-test.ts alone. */
export interface StackTest {
  /** The side that decides it. */
  readonly by: Side;
  /** Why GitHub gives no verdict on it: hosted-check.ts's `Why`, or that it showed no run or was out of reach. */
  readonly unjudged?: { readonly why: string; readonly said: string };
  /** GitHub's last whole run of it that the log tells of. */
  readonly told?: { readonly run: number; readonly answer: "passed" | "red" };
  /** Since when, in ms, GitHub has said nothing of it, while it decides. */
  readonly silent?: number;
}

/** A stack the queue tested or moved `next` to: its first entries replayed onto `next`. */
export interface Stack {
  /** Its tip. */
  readonly sha: string;
  /** Its entries, in order. */
  readonly ids: ReadonlyArray<number>;
  /** Each entry's own last commit in it, in the same order. */
  readonly tips: ReadonlyArray<string>;
  /** When it was last pushed to `queue`, in ms; absent if never. */
  readonly pushed?: number;
  /** When `check.yml` was dispatched on `queue` for it, in ms; at most once. */
  readonly dispatched?: number;
  /**
   * The `queue` run last seen going for it and when the queue first saw it,
   * in ms; with, while a job of it runs, when the queue saw a runner take it
   * up (`started`), or, once it waits for a runner again between jobs or in a
   * rerun, when it began waiting (`waiting`, else `seen`).  A run's deadline
   * (`DEADLINE_MS`) counts from `started`, so a run waiting for a runner isn't
   * timed out and a run a person starts by hand gets its own; its 6 hours
   * with no runner count from when it began waiting.  All are the queue's
   * own observations, not Forgejo's clock, which may differ from this Mac's.
   */
  readonly going?: {
    readonly run: number;
    readonly seen: number;
    readonly started?: number;
    readonly waiting?: number;
  };
  /** Its test, from its push on; absent for a stack an older `land.ts` pushed, which home alone tests. */
  readonly test?: StackTest;
  /** The `queue` run that passed it, once `next` is to move to it. */
  readonly link?: string;
  /** Its red `queue` run and what that run's jobs recorded, from the first move that saw it red. */
  readonly failed?: {
    readonly link: string;
    readonly failures: ReadonlyArray<string>;
    /** The red run's id; a run dispatched again (`probe.rerun`) is red on its own account. */
    readonly run?: number;
  };
  /**
   * The entries its red run cleared from its search, for reaching none of
   * its failing test files (decide.ts, `noteRed`): while the others, its
   * suspects, all wait, the search is made of them alone (`searchOf`).
   * Needs no `VERSION` bump: a `land.ts` older than this field searches
   * the whole stack, as every search did before it.
   */
  readonly cleared?: ReadonlyArray<number>;
  /**
   * Its failing test `file` run alone (`manual.yml`): on its prefixes' tips,
   * `tips[j - 1]` the tip of its first `j` entries, started at `at` (ms), on
   * the runner kind of the job that failed it (`runner`, Linux's when absent),
   * to name the entry that breaks it when no entry's changes do (`probed`).
   * `file` is one file, or several, one a line, run in the one run; empty,
   * with no `tips`, for a `noVerdict` probe.
   */
  readonly probe?: {
    readonly file: string;
    readonly at: number;
    readonly tips: ReadonlyArray<string>;
    /**
     * The prefixes, by their count, whose tips it was run on so far: a search
     * goes in rounds (decide.ts, `probeRound`).  Absent in a probe an older
     * `land` started, which ran it on every tip at once.
     */
    readonly asked?: ReadonlyArray<number>;
    /** The round after the first: when it started, in ms, and how many runs it has. */
    readonly round?: { readonly at: number; readonly runs: number };
    /**
     * The control: `next`'s own tip when the probe started, which `file` ran
     * alone on too.  A file that fails there fails with no entry's changes,
     * so the tips' runs name no entry (`probed`).  Absent in a probe an older
     * `land` started.  A lone entry's probe has this alone, no `tips`.
     */
    readonly base?: string;
    /**
     * Not a search: an older `land.ts` ran `file`, a slow test, alone on the
     * red tip to see whether it was slow there.  Nothing writes one now; a
     * search takes its place, and no search reads it as its own.
     */
    readonly confirm?: true;
    readonly runner?: Runner;
    /**
     * Once a search found the test passing on the whole stack's tip: when the
     * stack's red run was run again, in ms, and the id of the red run that
     * rerun replaces, which is still the newest until the new one shows.
     */
    readonly rerun?: { readonly at: number; readonly run?: number };
    /**
     * Not a search: nothing ran alone, and the probe records only the `rerun`
     * of a red whose record said nothing of its code (decide.ts,
     * `namesNoTest`), and that record, which the rerun's is compared with.
     */
    readonly noVerdict?: { readonly failures: ReadonlyArray<string> };
  };
}

/**
 * A landing waiting for its branch's own run before it joins: what an older
 * `land` wrote.  Nothing writes one now; the state keeps the field so
 * such a `land` still running reads it, and `joinTakingOver` and `withdraw`
 * end any that remains.
 */
export interface Starting {
  readonly branch: string;
  /** The commit whose own run it waits for. */
  readonly commit: string;
  readonly caller: Caller;
  /** When it was recorded, in ms. */
  readonly since: number;
}

/**
 * One move of `next`, from `from` to `next`, and whether what it landed may go
 * public: `held` says why not.  One with no record counts as held
 * (public-twin.ts), so each move writes one.  `links` are those its entries
 * were answered for (`Entry.links`), kept here as the entries go after a day.
 */
export type Landing = {
  readonly from: string;
  readonly next: string;
  readonly at: number;
  readonly links?: ReadonlyArray<string>;
} & ({ readonly open: true } | { readonly held: string });

export interface State {
  readonly version: number;
  /** The last entry id handed out. */
  readonly seq: number;
  /**
   * The waiting entries in queue order, ahead of those that left: a later
   * id, not a later place, is the later join (`newest`).
   */
  readonly entries: ReadonlyArray<Entry>;
  readonly stacks: ReadonlyArray<Stack>;
  /**
   * The drivers moving the queue (`land --drive`), each named by its
   * machine, PID and start; one per machine is enough, and two are safe.
   */
  readonly drivers: ReadonlyArray<Caller>;
  /** Legacy, see `Starting`: one per branch, until a `land` of the branch joins or `land --withdraw` ends it. */
  readonly starting: ReadonlyArray<Starting>;
  /**
   * Why the queue can't move on its own, until its next move clears it; or,
   * `held`, why it moves nothing at all until `land --go` clears it: a
   * person asked (`land --stop`), or `queue` holds a run this state never
   * pushed (decide.ts, `held`).  `sha` is empty when no stack is concerned.
   */
  readonly stopped?: {
    readonly at: number;
    readonly sha: string;
    readonly why: string;
    readonly held?: true;
  };
  /**
   * The entries a held queue was opened for (`land --group`), and why it was
   * held: only they go into stacks (decide.ts, `takes`), and once none of
   * them can the queue is held for `why` again.  Absent while the queue is
   * open to every entry, or held.  Needs no `VERSION` bump: every machine's
   * driver runs next's copy.
   */
  readonly group?: { readonly ids: ReadonlyArray<number>; readonly why: string };
  /** The latest moves of `next`, far enough back to reach what GitHub's `main` has. */
  readonly landings?: ReadonlyArray<Landing>;
  /** The side that decides the stacks pushed from now on (`land --decides`); home's when absent. */
  readonly decides?: Side;
  /** What the last call to move GitHub's `main` said, but for a move. */
  readonly mainSaid?: string;
  /** Who keeps GitHub's `main` where it is and why; stacks are tested there all the same. */
  readonly mainHeld?: { readonly at: number; readonly why: string };
}

export const emptyState: State = {
  version: VERSION,
  seq: 0,
  entries: [],
  stacks: [],
  drivers: [],
  starting: [],
};

/** The state was written by a `land.ts` of another version. */
export class VersionMismatch extends Error {
  constructor(found: unknown) {
    super(
      `the landing queue's state is version ${String(found)}, and this land.ts reads version ${VERSION}: run land from a checkout whose scripts match (git rebase on forgejo/next)`,
    );
  }
}

/**
 * The shared git dir of the repository `cwd` is in, told without git: a
 * checkout's `.git` folder, a linked worktree's (its `.git` file names its own
 * git dir, whose `commondir` names the shared one) or a bare repository.
 * Undefined for any other layout.
 */
const sharedGitDir = (cwd: string): string | undefined => {
  try {
    const dot = join(cwd, ".git");
    if (statSync(dot, { throwIfNoEntry: false })?.isDirectory() === true) return dot;
    if (statSync(dot, { throwIfNoEntry: false })?.isFile() === true) {
      const own = /^gitdir: (.+)$/m.exec(readFileSync(dot, "utf8"))?.[1]?.trim();
      if (own === undefined) return undefined;
      const dir = resolve(cwd, own);
      const common = readFileSync(join(dir, "commondir"), "utf8").trim();
      return resolve(dir, common);
    }
    if (existsSync(join(cwd, "HEAD")) && existsSync(join(cwd, "objects"))) return cwd;
  } catch {
    // Not a layout it knows.
  }
  return undefined;
};

/**
 * The shared git dir of `cwd`'s repository when this module may read and
 * write the state's objects and ref itself, as git does: a layout
 * `sharedGitDir` knows, sha1 objects, files-backed refs, and no git
 * environment variable moving either.  Undefined otherwise: git does it.
 */
const ownGitDir = (cwd: string): string | undefined => {
  if (OVERRIDES.some((k) => process.env[k] !== undefined)) return undefined;
  const dir = sharedGitDir(cwd);
  if (dir === undefined) return undefined;
  try {
    if (/^\s*(objectformat|refstorage)\s*=/im.test(readFileSync(join(dir, "config"), "utf8")))
      return undefined;
  } catch {
    return undefined;
  }
  return dir;
};
const OVERRIDES = [
  "GIT_DIR",
  "GIT_COMMON_DIR",
  "GIT_OBJECT_DIRECTORY",
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_NAMESPACE",
];

/**
 * The commit the state ref names when it is a loose ref, as git writes it on
 * every update, read from the file; undefined when it isn't (it may be packed,
 * or not exist), which only git can tell.
 */
const looseStateOid = (cwd: string): string | undefined => {
  const dir = ownGitDir(cwd);
  if (dir === undefined) return undefined;
  try {
    const text = readFileSync(join(dir, STATE_REF), "utf8").trim();
    return /^[0-9a-f]{40}$/.test(text) ? text : undefined;
  } catch {
    return undefined;
  }
};

/** The commit holding the state; none before the first write. */
const stateOid = (cwd: string): string | undefined => {
  const loose = looseStateOid(cwd);
  if (loose !== undefined) return loose;
  try {
    return git(["rev-parse", "--verify", "--quiet", STATE_REF], cwd).trim();
  } catch {
    return undefined;
  }
};

// The states read, by the commit that held them: a commit never changes, so a
// poll that finds the ref where it was has the state without a git process.
// A few are enough: callers read the newest.
const read = new Map<string, State>();
const READ_KEPT = 8;
/** `state` is what the commit `oid` holds, as reading it back gives it: through JSON. */
const remember = (oid: string, state: State): void => {
  // A state written as another version reads upgraded, or refused: reading says which.
  if (state.version !== VERSION) return;
  read.set(oid, JSON.parse(JSON.stringify(state)) as State);
  if (read.size > READ_KEPT) read.delete(read.keys().next().value ?? "");
};

/**
 * `written` as version 4: a version 2 or 3 state reads as it is (version 4
 * added each caller's `host`, whose absence an older `land.ts` would misread
 * on another machine as a gone caller; version 3, what a confirmation of a
 * slow test records on a stack's probe, which an older `land.ts` would
 * misread as a search for an entry); a version 1 state has no `starting`,
 * and its entries may carry `kept`, which every entry now is.  Any other
 * version throws `VersionMismatch`.
 */
const upgraded = (written: State): State => {
  if (written.version === VERSION) return written;
  if (written.version !== 1 && written.version !== 2 && written.version !== 3)
    throw new VersionMismatch(written.version);
  // Before version 4 only this clone wrote its state: its callers are this machine's.
  const here = (c: Caller): Caller => ({ ...c, host: HOST });
  const local: State = {
    ...written,
    version: VERSION,
    entries: written.entries.map((e) => ({ ...e, caller: here(e.caller) })),
    drivers: written.drivers.map(here),
    starting: (written.starting ?? []).map((x) => ({ ...x, caller: here(x.caller) })),
  };
  if (written.version !== 1) return local;
  return {
    ...local,
    starting: [],
    entries: local.entries.map((e) => {
      const { kept: _kept, ...rest } = e as Entry & { kept?: true };
      return rest.outcome?.kind === "withdrawn" && rest.outcome.by === undefined
        ? { ...rest, outcome: { ...rest.outcome, by: "request" } }
        : rest;
    }),
  };
};

/** How long a copy one process of this clone fetched serves the others before they fetch again. */
const FRESH_MS = 5_000;

const homes = new Map<string, boolean>();
/** Whether `cwd`'s clone has a `forgejo` remote, which then holds the state. */
const onForgejo = (cwd: string): boolean => {
  let has = homes.get(cwd);
  if (has === undefined) {
    try {
      git(["config", "--get", `remote.${REMOTE}.url`], cwd);
      has = true;
    } catch {
      has = false;
    }
    homes.set(cwd, has);
  }
  return has;
};

// The clones whose Forgejo, when last asked, held no state yet: the first
// write there starts it from this clone's own history.
const unstarted = new Set<string>();

/**
 * Copies the state Forgejo holds into this clone's ref, over whatever it
 * held, unless a process of this clone did so within `FRESH_MS`; `force`
 * fetches regardless.  A copy a few seconds old only makes a write lose its
 * lease and decide again.  Forgejo out of reach, or holding no state yet,
 * leaves the copy as it was: reads go on from it, and a write finds out.
 */
const refresh = (cwd: string, force = false): void => {
  if (!onForgejo(cwd)) return;
  const dir = sharedGitDir(cwd);
  const stamp = dir === undefined ? undefined : join(dir, "land-queue-fetched");
  if (!force && stamp !== undefined) {
    const at = statSync(stamp, { throwIfNoEntry: false })?.mtimeMs;
    if (at !== undefined && Date.now() - at < FRESH_MS) return;
  }
  try {
    forgejoGit(
      [
        "fetch",
        "--quiet",
        "--no-tags",
        "--no-write-fetch-head",
        REMOTE,
        `+${STATE_REF}:${STATE_REF}`,
      ],
      cwd,
    );
    unstarted.delete(cwd);
  } catch (e) {
    // Any other failure, such as a ref another process held locked, leaves
    // the copy too: a write leased on a stale copy loses and fetches again.
    // An outage is stamped like a fetch, so the reads of one move don't each
    // wait for it to fail.
    if (e instanceof OutOfReach) {
      if (stamp !== undefined) writeFileSync(stamp, "");
      return;
    }
    if (!/couldn't find remote ref/i.test((e as Error).message)) return;
    unstarted.add(cwd);
  }
  if (stamp !== undefined) writeFileSync(stamp, "");
};

/**
 * Puts `commit`, made on `old`, on Forgejo with a lease on `old` (on no
 * state at all when Forgejo holds none yet), then in this clone's copy when
 * the copy is still at `old`; a copy another process moved meanwhile is the
 * next fetch's.  Throws `OutOfReach`, or git's refusal of a lease lost.
 */
const publish = (cwd: string, commit: string, old: string | undefined): void => {
  const expect = unstarted.has(cwd) ? "" : (old ?? "");
  forgejoGit(
    [
      "push",
      "--quiet",
      `--force-with-lease=${STATE_REF}:${expect}`,
      REMOTE,
      `${commit}:${STATE_REF}`,
    ],
    cwd,
  );
  unstarted.delete(cwd);
  try {
    moveRef(cwd, commit, old);
  } catch {
    // Moved or locked by another process of this clone: the next read fetches.
  }
};

/** The state and the commit holding it; no commit before the first write. */
export const readState = (
  cwd: string,
): { readonly oid: string | undefined; readonly state: State } => {
  refresh(cwd);
  const loose = looseStateOid(cwd);
  const kept = loose === undefined ? undefined : read.get(loose);
  if (loose !== undefined && kept !== undefined)
    return { oid: loose, state: structuredClone(kept) };
  // One git process for both, as every caller reads the state at each move.
  // The blob is read second: if the ref moved in between, it is newer than
  // `oid`, and a write expecting `oid` fails and reads again.
  const out = execFileSync("git", ["cat-file", "--batch"], {
    cwd,
    input: `${STATE_REF}\n${STATE_REF}:state.json\n`,
    maxBuffer: 64 * 1024 * 1024,
  });
  let at = 0;
  const object = (): { readonly oid: string; readonly body: Buffer } | undefined => {
    const end = out.indexOf(10, at);
    const [oid = "", type = "", size = "0"] = out.subarray(at, end).toString("utf8").split(" ");
    at = end + 1;
    if (type === "missing") return undefined;
    const body = out.subarray(at, at + Number(size));
    at += Number(size) + 1;
    return { oid, body };
  };
  const commit = object();
  const blob = object();
  if (commit === undefined || blob === undefined) return { oid: undefined, state: emptyState };
  const state = upgraded(JSON.parse(blob.body.toString("utf8")) as State);
  remember(commit.oid, state);
  return { oid: commit.oid, state };
};

const DAY_MS = 24 * 60 * 60_000;
/** Longer than a fix waits for its release: a branch built on it may join until then. */
const MARKED_MS = 90 * DAY_MS;

/**
 * What a write keeps: an entry that left the queue more than a day ago goes
 * (the log still has it), after 90 for one that may not go public
 * (`Entry.notPublic`), unless it is the newest of a branch a waiting
 * entry joined `--after`, which says whether that entry waits for its parent
 * to join again (decide.ts, `leftParent`); and so does every stack none of
 * the remaining waiting entries is in, but the last one pushed, whose push
 * time the next decision needs.
 */
const pruned = (s: State, now: number): State => {
  const followed = new Set(
    s.entries.flatMap((e) => (e.outcome === undefined && e.after !== undefined ? [e.after] : [])),
  );
  // Each followed branch's newest entry: the one last given an id.
  const parents = new Set(
    [...followed].map((b) => Math.max(...s.entries.filter((e) => e.branch === b).map((e) => e.id))),
  );
  const entries = s.entries.filter(
    (e) =>
      e.outcome === undefined ||
      now - e.outcome.at < (e.notPublic === undefined ? DAY_MS : MARKED_MS) ||
      parents.has(e.id),
  );
  const waiting = new Set(entries.filter((e) => e.outcome === undefined).map((e) => e.id));
  const last = s.stacks.reduce<Stack | undefined>(
    (l, st) => (st.pushed !== undefined && (l?.pushed ?? -1) <= st.pushed ? st : l),
    undefined,
  );
  return {
    ...s,
    entries,
    stacks: s.stacks.filter((st) => st === last || st.ids.some((id) => waiting.has(id))),
  };
};

/** What `writeObjects` and `moveRef` throw for a layout they don't handle: git does it. */
class Unsupported extends Error {}

/**
 * Writes one loose object, as git does: deflated, under `objects/xx/`, put in
 * place by a rename so a reader never sees it half written; an object that is
 * already there stays.  Returns its id.
 */
const looseObject = (dir: string, type: string, body: Buffer): string => {
  const data = Buffer.concat([Buffer.from(`${type} ${body.length}\0`), body]);
  const oid = createHash("sha1").update(data).digest("hex");
  const path = join(dir, "objects", oid.slice(0, 2), oid.slice(2));
  if (existsSync(path)) return oid;
  mkdirSync(dirname(path), { recursive: true });
  const tmp = join(dir, "objects", `tmp_obj_${randomBytes(6).toString("hex")}`);
  writeFileSync(tmp, deflateSync(data), { mode: 0o444 });
  try {
    renameSync(tmp, path);
  } catch (e) {
    // Another writer put the same object there first (Windows won't rename over it).
    unlinkSync(tmp);
    if (!existsSync(path)) throw e;
  }
  return oid;
};

/**
 * The commit holding `state` on top of `parent`, written but on no ref yet.
 * Written as loose objects by this process when `ownGitDir` allows, else in
 * one git process rather than one per object: fast-import's `reset` leaves
 * its own branch unwritten, and its few objects land loose, not as a pack per
 * write.  Either way the same three objects: a caller moves the ref with
 * `moveRef`, whose old value makes the compare-and-swap exact, even against a
 * writer that made the very same commit.
 */
const stateCommit = (
  cwd: string,
  parent: string | undefined,
  state: State,
  message: string,
  now: number,
): string => {
  const who = `pnpm land <land@localhost> ${Math.floor(now / 1000)} +0000`;
  const own = ownGitDir(cwd);
  if (own !== undefined) {
    try {
      const blob = looseObject(own, "blob", Buffer.from(`${JSON.stringify(state, null, 1)}\n`));
      const tree = looseObject(
        own,
        "tree",
        Buffer.concat([Buffer.from("100644 state.json\0"), Buffer.from(blob, "hex")]),
      );
      const head = `tree ${tree}\n${parent === undefined ? "" : `parent ${parent}\n`}`;
      return looseObject(
        own,
        "commit",
        Buffer.from(`${head}author ${who}\ncommitter ${who}\n\n${message}\n`),
      );
    } catch {
      // The folder isn't one it can write to: git can say why.
    }
  }
  const data = (text: string) => `data ${Buffer.byteLength(text)}\n${text}\n`;
  const scratch = "refs/land-queue/writing";
  return execFileSync("git", ["fast-import", "--quiet", "--done"], {
    cwd,
    input: [
      "blob\nmark :1\n",
      data(`${JSON.stringify(state, null, 1)}\n`),
      `commit ${scratch}\nmark :2\nauthor ${who}\ncommitter ${who}\n`,
      data(`${message}\n`),
      parent === undefined ? "" : `from ${parent}\n`,
      `deleteall\nM 100644 :1 state.json\nget-mark :2\nreset ${scratch}\ndone\n`,
    ].join(""),
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
  }).trim();
};

/** The commit the state ref holds in `dir`, loose or packed; undefined when it holds none. */
const currentRef = (dir: string): string | undefined => {
  const path = join(dir, STATE_REF);
  if (existsSync(path)) {
    const text = readFileSync(path, "utf8").trim();
    if (!/^[0-9a-f]{40}$/.test(text)) throw new Unsupported(`${STATE_REF} holds ${text}`);
    return text;
  }
  const packed = join(dir, "packed-refs");
  if (!existsSync(packed)) return undefined;
  for (const line of readFileSync(packed, "utf8").split("\n"))
    if (line.endsWith(` ${STATE_REF}`)) return line.slice(0, 40);
  return undefined;
};

/**
 * Moves the state ref from `old` (none: it doesn't exist) to `commit` as
 * `git update-ref` does, holding the ref's lock file, which every git honours
 * (an older `land.ts`'s included): the move fails, with git's own wording for
 * `transact`'s retry, when the ref isn't at `old` or is locked.
 */
const moveRef = (cwd: string, commit: string, old: string | undefined): void => {
  const dir = ownGitDir(cwd);
  if (dir === undefined) {
    git(["update-ref", STATE_REF, commit, old ?? ""], cwd);
    return;
  }
  const ref = join(dir, STATE_REF);
  const lock = `${ref}.lock`;
  let fd: number;
  try {
    mkdirSync(dirname(ref), { recursive: true });
    fd = openSync(lock, "wx");
  } catch (e) {
    if ((e as { code?: string }).code === "EEXIST")
      throw new Error(`cannot lock ref '${STATE_REF}': Unable to create '${lock}': File exists.`);
    git(["update-ref", STATE_REF, commit, old ?? ""], cwd);
    return;
  }
  let placed = false;
  try {
    const at = currentRef(dir);
    if (at !== old)
      throw new Error(
        `cannot lock ref '${STATE_REF}': is at ${at ?? "nothing"} but expected ${old ?? "nothing"}`,
      );
    writeSync(fd, `${commit}\n`);
    closeSync(fd);
    fd = -1;
    renameSync(lock, ref);
    placed = true;
  } catch (e) {
    if (e instanceof Unsupported) {
      closeSync(fd);
      fd = -1;
      unlinkSync(lock);
      placed = true; // The lock is released: no one else's is to be removed below.
      git(["update-ref", STATE_REF, commit, old ?? ""], cwd);
      return;
    }
    throw e;
  } finally {
    if (!placed) {
      if (fd !== -1)
        try {
          closeSync(fd);
        } catch {
          // Closed already.
        }
      try {
        unlinkSync(lock);
      } catch {
        // Gone already.
      }
    }
  }
};

/** A change to the state: the new state, the lines its commit message says, and what the caller wants back. */
export interface Change<T> {
  readonly state: State;
  /** None means nothing changed, and nothing is written. */
  readonly lines: ReadonlyArray<string>;
  readonly result: T;
}

let landVersion = "unknown";

/**
 * Names the `pnpm land` files this process runs, by a short hash of them,
 * in the line that ends each state write's message (`transact`):
 * `by <host> pid <pid> land <hash>`, so the log shows which copy wrote what.
 */
export const writtenBy = (land: string): void => {
  landVersion = land;
};

const WRITER = /^by (\S+) pid \d+ land \S+$/;

/** The last line of every state write's message: its machine, process and `pnpm land` files. */
const writerLine = (): string => `by ${HOST} pid ${process.pid} land ${landVersion}`;

/** How many failed writes in a row, with the ref unmoved, before `transact` gives up. */
const STUCK_WRITES = 300;
const RETRY_MS = 100;

/**
 * Applies `change` to the current state and writes the result with
 * compare-and-swap, calling `change` again on the newer state whenever
 * another writer got there first or git couldn't lock the ref; returns the
 * state written (or read, when nothing changed), `change`'s result from the
 * call that counted, and whether it wrote.  The commit's message is
 * `change`'s lines and then, after a blank line, `writerLine`.  `change` may observe the world (git, Forgejo) and
 * may throw, which ends the transaction with nothing written.  Throws
 * `VersionMismatch` for a state of another version, `OutOfReach` when
 * Forgejo, the state's home, is, and git's message after `STUCK_WRITES`
 * failed writes in a row on an unmoved state.
 */
export const transact = async <T>(
  cwd: string,
  now: () => number,
  pause: (ms: number) => Promise<void>,
  change: (state: State) => Promise<Change<T>> | Change<T>,
): Promise<{ readonly state: State; readonly result: T; readonly written: boolean }> => {
  let stuck = 0;
  for (;;) {
    const { oid, state } = readState(cwd);
    const c = await change(state);
    if (c.lines.length === 0) return { state, result: c.result, written: false };
    // Callers wake together and decide the same move, each looking at
    // Forgejo meanwhile: one whose ref moved decides again on the newer
    // state, before it spends two git processes on a commit that loses.
    if (stateOid(cwd) !== oid) continue;
    const at = now();
    const next = pruned(c.state, at);
    const commit = stateCommit(cwd, oid, next, `${c.lines.join("\n")}\n\n${writerLine()}`, at);
    const unknownStart = !unstarted.has(cwd);
    try {
      if (onForgejo(cwd)) publish(cwd, commit, oid);
      else moveRef(cwd, commit, oid);
      remember(commit, next);
      return { state: next, result: c.result, written: true };
    } catch (e) {
      if (e instanceof OutOfReach) throw e;
      // Another writer moved the state: decide again on its state at once.
      // Unmoved, git couldn't lock it ("cannot lock ref"): try again shortly.
      if (onForgejo(cwd)) refresh(cwd, true);
      if (readState(cwd).oid !== oid) continue;
      // A Forgejo with no state yet refused a lease on this clone's own:
      // the next try asks for none.
      if (onForgejo(cwd) && unknownStart && unstarted.has(cwd)) continue;
      if (++stuck >= STUCK_WRITES) throw e;
      await pause(RETRY_MS);
    }
  }
};

/**
 * Each change of the last `ms` before `now`, newest first: when, its message's
 * lines, but its writer's, and the machine that wrote it, as `HOST` names one
 * (absent when the message doesn't say).
 */
export const history = (
  cwd: string,
  now: number,
  ms: number,
): ReadonlyArray<{
  readonly at: number;
  readonly lines: ReadonlyArray<string>;
  readonly host?: string;
}> => {
  refresh(cwd);
  let log: string;
  try {
    log = git(["log", "-n", "1000", "--format=%ct%x00%B%x01", STATE_REF], cwd);
  } catch {
    return [];
  }
  return log
    .split("\x01")
    .map((c) => c.replace(/^\n/, ""))
    .filter((c) => c !== "")
    .map((c) => {
      const [time = "0", body = ""] = c.split("\0");
      const lines = body.split("\n").filter((l) => l !== "");
      const host = lines.map((l) => WRITER.exec(l)?.[1]).find((h) => h !== undefined);
      return {
        at: Number(time) * 1000,
        lines: lines.filter((l) => !WRITER.test(l)),
        ...(host === undefined ? {} : { host }),
      };
    })
    .filter((c) => now - c.at <= ms);
};

/** What ends a start time `psStart` read in UTC: a record without it is an older one's, in local time. */
const UTC = " UTC";

/** `ps -o stat=,lstart=` of `pid` under time zone `tz`; undefined when it can't tell, `null` when no process. */
const psLine = (pid: number, tz: string | undefined): string | undefined | null => {
  let line: string;
  try {
    line = execFileSync("ps", ["-o", "stat=,lstart=", "-p", String(pid)], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      ...(tz === undefined ? {} : { env: { ...process.env, TZ: tz } }),
    }).trim();
  } catch (e) {
    const x = e as { status?: number; stdout?: string; stderr?: string };
    return x.status === 1 && `${x.stdout ?? ""}${x.stderr ?? ""}`.trim() === "" ? null : undefined;
  }
  const m = /^(\S+)\s+(.+)$/s.exec(line);
  if (m === null) return undefined;
  // A zombie has ended, though where nothing reaps orphans, as in a container
  // whose PID 1 is `tail`, it stays listed.
  return m[1]?.startsWith("Z") ? null : m[2];
};

/** Whether a process `pid` runs, for where `ps` can't say, as on Windows: its start isn't known. */
const runs = (pid: number): string | undefined => {
  try {
    process.kill(pid, 0);
    return "";
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "ESRCH" ? undefined : "";
  }
};

/**
 * When process `pid` started, as `ps -o lstart=` prints it in UTC, which no
 * daylight-saving change moves; undefined when no such process runs, a
 * zombie included.  Where `ps` can't say (no `ps`, or one that refuses the
 * flags, as the MSYS `ps` Git for Windows puts on the PATH does) the
 * answer is whether the PID runs, with an empty start: its start is unknown.
 */
export const psStart = (pid: number): string | undefined => {
  const line = psLine(pid, "UTC");
  if (line === undefined) return runs(pid);
  return line === null ? undefined : `${line}${UTC}`;
};

/** `psStart` as older code read it, in local time: how records without UTC's mark were written. */
export const psLocalStart = (pid: number): string | undefined => {
  const line = psLine(pid, undefined);
  return line === undefined ? runs(pid) : (line ?? undefined);
};

/** Process `pid` as the state names it; its start time is null when `probe` fails. */
export const callerOf = (pid: number, probe: (pid: number) => string | undefined): Caller => {
  try {
    return { host: HOST, pid, start: probe(pid) || null };
  } catch {
    return { host: HOST, pid, start: null };
  }
};

/**
 * Whether `caller` still runs: its PID runs, started when it did.  A caller
 * on another machine is alive, as only its own machine can tell (its own
 * driver finishes that machine's entries).  A probe that fails answers yes, never no: a caller wrongly taken for gone loses
 * its place, one wrongly taken for alive only keeps it.  A start recorded
 * in local time (an older record) is read by `legacy`, which `probe`
 * stands in for where it says the same.
 */
export const isAlive = (
  caller: Caller,
  probe: (pid: number) => string | undefined,
  legacy: (pid: number) => string | undefined = probe,
): boolean => {
  if (caller.host !== undefined && caller.host !== HOST) return true;
  let start: string | undefined;
  try {
    start = (caller.start !== null && !caller.start.endsWith(UTC) ? legacy : probe)(caller.pid);
  } catch {
    return true;
  }
  return start !== undefined && (caller.start === null || start === "" || caller.start === start);
};
