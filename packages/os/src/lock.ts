// A data folder's lock, and a turn between processes (`inTurn`).  Each is an
// exclusive transaction on a SQLite database of its own; the lock's, a daemon
// holds for its process's life (ARCHITECTURE.md, Daemon, "The daemon owns its
// uniqueness").  Why: the OS releases it when the process dies, so a crash
// never leaves it stale.

import * as fs from "node:fs";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";

const lockFile = (dataFolder: string) => path.join(dataFolder, "lock.db");

// Takes the lock for this process, or says another holds it.  Only SQLite's
// "busy" means another holds it; any other error, such as a folder it can't
// write, is `failed`.  A reader's look (`lockHeld`, which a client waiting
// for a core takes every 100 ms) also answers busy for an instant, so a busy
// take reads the lock: a daemon's lock refuses that read too, and the take
// says `taken` at once, as before; a read that goes through, or that can't
// be made (a file antivirus holds for a moment), means no daemon was seen,
// and the take tries again, every `READER_STEP_MS`, until `READER_WAIT_MS`
// have passed.  Why that long: a reader holds its lock for one
// SELECT of an empty database, under a millisecond on a quiet disk and
// tens of milliseconds where antivirus scans each open; a quarter second
// outlasts that and still spans two of a waiting client's looks, while a
// second daemon beside a running one is refused without waiting.  `pause` and
// `now` are for a test.
export const READER_WAIT_MS = 250;
export const READER_STEP_MS = 10;
export const takeLock = (
  dataFolder: string,
  {
    pause = sleep,
    now = () => performance.now(),
  }: { readonly pause?: (ms: number) => void; readonly now?: () => number } = {},
):
  | { readonly _tag: "held" }
  | { readonly _tag: "taken" }
  | { readonly _tag: "failed"; readonly cause: unknown } => {
  const until = now() + READER_WAIT_MS;
  for (;;) {
    let db: DatabaseSync;
    try {
      db = new DatabaseSync(lockFile(dataFolder), { timeout: 0 });
    } catch (cause) {
      return { _tag: "failed", cause };
    }
    try {
      db.exec("BEGIN EXCLUSIVE");
    } catch (cause) {
      db.close();
      if (!isBusy(cause)) return { _tag: "failed", cause };
      // A daemon's lock refuses a read too; a reader's doesn't.
      if (lockHeld(dataFolder) === true || now() >= until) return { _tag: "taken" };
      pause(READER_STEP_MS);
      continue;
    }
    locks.push(db); // never closed: the process's exit releases it
    return { _tag: "held" };
  }
};
const sleep = (ms: number): void =>
  void Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const locks: Array<DatabaseSync> = [];

// Whether some process holds the lock, read without writing to the folder.
//  - `true`: another process holds it (SQLite says busy).
//  - `false`: the read was made and no one holds it: the lock file isn't
//    there, or it opened and read.
//  - `undefined`: the read failed for any other reason, such as a folder it
//    can't open or a file the daemon has just opened or closed.  It says
//    nothing of whether anyone holds the lock, and is never "free": only
//    `false` is.  A caller that must act on an unreadable lock reads again
//    first, while the failure may be transient (`lockHeldSettled`, or
//    `lockSettled` in an Effect, in `@arroxy/client/node/connect`), then
//    chooses its own action and says the lock couldn't be read.
// The read takes a shared lock for an instant, which a daemon starting at
// that instant waits out (`takeLock`).
export const lockHeld = (dataFolder: string): boolean | undefined => {
  let db: DatabaseSync | undefined;
  try {
    // Only a lock file that isn't there is free: a stat that fails otherwise,
    // such as a folder that can't be entered, is no answer.
    if (fs.statSync(lockFile(dataFolder), { throwIfNoEntry: false }) === undefined) return false;
    db = new DatabaseSync(lockFile(dataFolder), { readOnly: true, timeout: 0 });
    db.prepare("SELECT count(*) FROM sqlite_master").get();
    return false;
  } catch (cause) {
    return isBusy(cause) ? true : undefined;
  } finally {
    db?.close();
  }
};

/** How often, and how many times, a lock that can't be read is read again. */
export const LOCK_LOOK_MS = 100;
export const LOCK_LOOKS = 10;

/**
 * The data folder's lock, read again while it can't be read (`lockHeld` says
 * `undefined`), for as long as such a read may be transient, perhaps while the
 * daemon opens its files: `true` or `false` once it reads, `undefined` once it
 * stays unreadable.  Waits only while it can't read, a second at most, and
 * blocks the thread while it does: for a caller that is not in an Effect.
 * What the caller does on `undefined` is for it to say, but never what it
 * does on `false`: nothing holds the lock.  `read` and the looks are for a
 * test.
 */
export const lockHeldSettled = (
  dataFolder: string,
  { looks = LOCK_LOOKS, ms = LOCK_LOOK_MS, read = lockHeld } = {},
): boolean | undefined => {
  for (let i = 1; ; i++) {
    const now = read(dataFolder);
    if (now !== undefined || i >= looks) return now;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  }
};

/**
 * Runs `f` while no other process runs one in the turn `file` keeps.  A
 * process that ends lets its turn go.  Blocks the thread until its turn comes;
 * where that takes over `waitMs`, or `file` can't be opened, `f` runs without
 * it.
 */
export const inTurn = <A>(file: string, waitMs: number, f: () => A): A => {
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(file, { timeout: waitMs });
    db.exec("BEGIN EXCLUSIVE");
  } catch {
    // Without it.
  }
  try {
    return f();
  } finally {
    db?.close();
  }
};

// SQLite's result code anywhere in an error's chain of causes, such as a
// node:sqlite error inside the SQL client's.
export const sqliteCode = (e: unknown): number | undefined => {
  for (let x = e, depth = 0; typeof x === "object" && x !== null && depth < 8; depth++) {
    const code = (x as { errcode?: unknown }).errcode;
    if (typeof code === "number") return code & 0xff;
    x = (x as { cause?: unknown }).cause;
  }
  return undefined;
};

// Whether SQLite answered that another connection holds a lock it needs.
export const isBusy = (e: unknown) => sqliteCode(e) === 5;

/** Whether SQLite answered that the drive it was writing to is full. */
export const isFull = (e: unknown) => sqliteCode(e) === 13;
