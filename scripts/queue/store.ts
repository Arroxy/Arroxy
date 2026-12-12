// The landing queue's state: one JSON document in a commit at
// `refs/land-queue/state`, whose parent is the state before it.  The ref
// lives in the repository's shared git dir, so every worktree of this clone
// sees the same queue, and `git log -p refs/land-queue/state` is its history:
// each commit's message says what changed (a join, a push, a landing, an
// ejection), which is how whoever coordinates the batches hears of them.
//
// The state changes only by compare-and-swap (`transact`): a writer that
// lost a race reads the new state and decides again, so no writer waits on a
// lock and none undoes another's change.  It records only what can't be
// read again from git or Forgejo: the entries, the stacks pushed to `queue`
// and when, the run seen going on one and since when, and why the queue
// stopped.  "Landed" is never written before
// `next` shows it (decide.ts, `settle`).
//
// Callers are known by PID and start time, so a PID the system reuses for
// another process doesn't keep a gone caller's entry alive.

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
import { dirname, join, resolve } from "node:path";
import { deflateSync } from "node:zlib";
import { git } from "../git.ts";

export const STATE_REF = "refs/land-queue/state";

/**
 * The state's shape.  Bump it with any change a reader of the old shape
 * would misread: a `land.ts` that finds another version refuses, rather than
 * guess at a queue that other checkouts' scripts are moving.
 */
export const VERSION = 3;

/**
 * What a run alone of a slow test runs on (manual.yml's `runner`): Linux, the
 * Windows machine kept for hunts (the journeys' kind), or the one the gate's
 * Windows suite runs on.
 */
export type Runner = "docker" | "windows" | "windows-suite";

/** A process waiting on the queue. */
export interface Caller {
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
       * stack's failing test files, and this entry is the only one of its
       * entries whose changes touch any of them.  The others stay.
       */
      readonly blame?: ReadonlyArray<string>;
      /** On blame, no failing test file is among its changes: its changes reach them through what they import. */
      readonly through?: true;
      /** On blame, found by running the failing test alone on each tip of the stack's prefixes (`Stack.probe`), not by whose files changed. */
      readonly alone?: true;
      /** Ejected with its parent, the branch it was joined `--after`, which left the queue without landing. */
      readonly parent?: string;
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
   * "broken" its own caller, whose moves of the queue kept failing.  A version
   * 1 state's withdrawn outcome reads as "request" (`upgraded`).
   */
  | { readonly kind: "withdrawn"; readonly at: number; readonly by: "request" | "broken" };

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
   * that fails whoever is in a stack does: it moves ahead of the other
   * waiting entries once no stack's run is under way (decide.ts, `ahead`).
   */
  readonly front?: true;
  /**
   * It joined with `land --keep`: whoever finishes the landing, the caller or
   * `--wait` and `--resume-gone` for a caller that is gone, leaves the
   * worktree and resets the branch instead of deleting them.
   */
  readonly keep?: true;
  /**
   * The branch this one is stacked on (`land <branch> --after <parent>`): it
   * sits right behind it in the queue, goes into a stack only after its
   * parent's entry in that stack, and is ejected when its parent's entry
   * leaves the queue without landing.  Gone from the rules once the parent
   * has landed.
   */
  readonly after?: string;
  /**
   * A newer commit of the branch that joined while
   * this entry was in a stack: it takes the entry's place once no stack
   * holding `vetted` can still land (decide.ts, `renew`).
   */
  readonly newer?: { readonly vetted: string; readonly base: string };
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
   * The tracker items it finishes (`land --closes`), as given: the state's
   * log line for its landing names them (decide.ts, `outcomeLine`), which is
   * where whoever keeps the tracker reads what to close.
   */
  readonly closes?: ReadonlyArray<string>;
  /** Absent while it waits. */
  readonly outcome?: Outcome;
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
   * rerun, when it began waiting (`waiting`, else `seen`).  A run's hour
   * limit counts from `started`, so a run waiting for a runner isn't timed
   * out and a run a person starts by hand gets its own hour; its 6 hours
   * with no runner count from when it began waiting.  All are the queue's
   * own observations, not Forgejo's clock, which may differ from this Mac's.
   */
  readonly going?: {
    readonly run: number;
    readonly seen: number;
    readonly started?: number;
    readonly waiting?: number;
  };
  /** The `queue` run that passed it, once `next` is to move to it. */
  readonly link?: string;
  /** Its red `queue` run and what that run's jobs recorded, from the first move that saw it red. */
  readonly failed?: {
    readonly link: string;
    readonly failures: ReadonlyArray<string>;
    /** The red run's id; a run dispatched again after a confirmation (`probe.rerun`) is red on its own account. */
    readonly run?: number;
  };
  /**
   * Its failing test `file` run alone (`manual.yml`): on each prefix's tip,
   * `tips[j - 1]` the tip of its first `j` entries, started at `at` (ms), on
   * the runner kind of the job that failed it (`runner`, Linux's when absent),
   * to name the entry that breaks it when no entry's changes do (`probed`); or,
   * with `confirm`, once on the red tip only.  A search takes the place of a
   * confirmation that ended, never the other way round.  `file` is one file,
   * or several, one a line, run in the one run.
   */
  readonly probe?: {
    readonly file: string;
    readonly at: number;
    readonly tips: ReadonlyArray<string>;
    /**
     * The control: `next`'s own tip when the probe started, which `file` ran
     * alone on too.  A file that fails there fails with no entry's changes,
     * so the tips' runs name no entry (`probed`).  Absent in a probe an older
     * `land` started.  A lone entry's probe has this alone, no `tips`.
     */
    readonly base?: string;
    /**
     * A confirmation, not a search: `file` is the slow test a headroom-only
     * red named, run alone on `runner` on the red prefix's tip, the only one
     * in `tips`, to see whether it is still past 40% of its limit there
     * (`View.confirm`).
     */
    readonly confirm?: true;
    readonly runner?: Runner;
    /**
     * Once the run alone found the test quiet, or a search found it passing on
     * the whole stack's tip: when the stack's red run was run again, in ms, and the id of
     * the red run that rerun replaces, which is still the newest until the new
     * one shows.
     */
    readonly rerun?: { readonly at: number; readonly run?: number };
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

export interface State {
  readonly version: number;
  /** The last entry id handed out. */
  readonly seq: number;
  /** In join order. */
  readonly entries: ReadonlyArray<Entry>;
  readonly stacks: ReadonlyArray<Stack>;
  /** The processes running `pnpm land` with no branch. */
  readonly drivers: ReadonlyArray<Caller>;
  /** Legacy, see `Starting`: one per branch, until a `land` of the branch joins or `land --withdraw` ends it. */
  readonly starting: ReadonlyArray<Starting>;
  /** Why the queue can't move on its own, until its next move clears it. */
  readonly stopped?: { readonly at: number; readonly sha: string; readonly why: string };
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
 * `written` as version 3: a version 2 state reads as it is (version 3 added
 * what a confirmation of a slow test records on a stack's probe, which an
 * older `land.ts` would misread as a search for an entry); a version 1 state
 * has no `starting`, and its entries may carry `kept`, which every entry now
 * is.  Any other version throws `VersionMismatch`.
 */
const upgraded = (written: State): State => {
  if (written.version === VERSION) return written;
  if (written.version === 2) return { ...written, version: VERSION };
  if (written.version !== 1) throw new VersionMismatch(written.version);
  return {
    ...written,
    version: VERSION,
    starting: [],
    entries: written.entries.map((e) => {
      const { kept: _kept, ...rest } = e as Entry & { kept?: true };
      return rest.outcome?.kind === "withdrawn" && rest.outcome.by === undefined
        ? { ...rest, outcome: { ...rest.outcome, by: "request" } }
        : rest;
    }),
  };
};

/** The state and the commit holding it; no commit before the first write. */
export const readState = (
  cwd: string,
): { readonly oid: string | undefined; readonly state: State } => {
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

/**
 * What a write keeps: an entry that left the queue more than a day ago goes
 * (the log still has it), and so does every stack none of the remaining
 * waiting entries is in, but the last one pushed, whose push time the next
 * decision needs.
 */
const pruned = (s: State, now: number): State => {
  const entries = s.entries.filter((e) => e.outcome === undefined || now - e.outcome.at < DAY_MS);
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

/** How many failed writes in a row, with the ref unmoved, before `transact` gives up. */
const STUCK_WRITES = 300;
const RETRY_MS = 100;

/**
 * Applies `change` to the current state and writes the result with
 * compare-and-swap, calling `change` again on the newer state whenever
 * another writer got there first or git couldn't lock the ref; returns the
 * state written (or read, when nothing changed), `change`'s result from the
 * call that counted, and whether it wrote.  `change` may observe the world (git, Forgejo) and
 * may throw, which ends the transaction with nothing written.  Throws
 * `VersionMismatch` for a state of another version, and git's message after
 * `STUCK_WRITES` failed writes in a row on an unmoved ref.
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
    const commit = stateCommit(cwd, oid, next, c.lines.join("\n"), at);
    try {
      moveRef(cwd, commit, oid);
      remember(commit, next);
      return { state: next, result: c.result, written: true };
    } catch (e) {
      // Another writer moved the ref: decide again on its state at once.
      // Unmoved, git couldn't lock it ("cannot lock ref"): try again shortly.
      if (readState(cwd).oid !== oid) continue;
      if (++stuck >= STUCK_WRITES) throw e;
      await pause(RETRY_MS);
    }
  }
};

/** Each change of the last `ms` before `now`, newest first: when, and its message's lines. */
export const history = (
  cwd: string,
  now: number,
  ms: number,
): ReadonlyArray<{ readonly at: number; readonly lines: ReadonlyArray<string> }> => {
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
      return { at: Number(time) * 1000, lines: body.split("\n").filter((l) => l !== "") };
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
    return { pid, start: probe(pid) || null };
  } catch {
    return { pid, start: null };
  }
};

/**
 * Whether `caller` still runs: its PID runs, started when it did.  A probe
 * that fails answers yes, never no: a caller wrongly taken for gone loses
 * its place, one wrongly taken for alive only keeps it.  A start recorded
 * in local time (an older record) is read by `legacy`, which `probe`
 * stands in for where it says the same.
 */
export const isAlive = (
  caller: Caller,
  probe: (pid: number) => string | undefined,
  legacy: (pid: number) => string | undefined = probe,
): boolean => {
  let start: string | undefined;
  try {
    start = (caller.start !== null && !caller.start.endsWith(UTC) ? legacy : probe)(caller.pid);
  } catch {
    return true;
  }
  return start !== undefined && (caller.start === null || start === "" || caller.start === start);
};
