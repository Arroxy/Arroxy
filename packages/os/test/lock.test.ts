// What a read of a data folder's lock says (`lockHeld`): held, free, or
// neither; and what a take of it (`takeLock`) does beside a reader or a holder.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, expect, it } from "vitest";
import {
  lockHeld,
  lockHeldSettled,
  READER_STEP_MS,
  READER_WAIT_MS,
  takeLock,
} from "../src/lock.ts";

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const c of cleanups.splice(0).reverse()) c();
});
const folder = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-lock-"));
  cleanups.push(() => {
    fs.chmodSync(dir, 0o755);
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // A lock `takeLock` took stays open for the process's life, and
      // Windows deletes no open file: the temporary folder stays.
    }
  });
  return dir;
};

it("a folder with no lock file, or with one no process holds, reads free", () => {
  const dir = folder();
  expect(lockHeld(dir)).toBe(false);
  new DatabaseSync(path.join(dir, "lock.db")).close();
  expect(lockHeld(dir)).toBe(false);
});

it("a lock another connection holds reads held", () => {
  const dir = folder();
  const holder = new DatabaseSync(path.join(dir, "lock.db"));
  cleanups.push(() => holder.close());
  holder.exec("BEGIN EXCLUSIVE");
  expect(lockHeld(dir)).toBe(true);
});

it("a lock that can't be read, because the file can't be opened as a database or the folder can't be entered, says nothing: never free", () => {
  const dir = folder();
  // A folder where the file should be: opening it fails, and not as a busy lock.
  fs.mkdirSync(path.join(dir, "lock.db"));
  expect(lockHeld(dir)).toBeUndefined();
  fs.rmdirSync(path.join(dir, "lock.db"));

  // No mode keeps a user out of their own folder on Windows, and root enters any.
  if (process.platform === "win32" || process.getuid?.() === 0) return;
  fs.writeFileSync(path.join(dir, "lock.db"), "");
  fs.chmodSync(dir, 0o000);
  expect(lockHeld(dir)).toBeUndefined();
});

it("a lock read again settles on what it reads once it reads, and stays unreadable only when every look is", () => {
  const dir = folder();
  const reads = (...answers: ReadonlyArray<boolean | undefined>) => {
    let n = 0;
    return { read: () => answers[Math.min(n++, answers.length - 1)], looks: () => n };
  };
  const once = reads(undefined, undefined, true);
  expect(lockHeldSettled(dir, { looks: 5, ms: 1, read: once.read })).toBe(true);
  expect(once.looks()).toBe(3);
  const never = reads(undefined);
  expect(lockHeldSettled(dir, { looks: 4, ms: 1, read: never.read })).toBeUndefined();
  expect(never.looks()).toBe(4);
  // A lock that reads free is not read again.
  const free = reads(false);
  expect(lockHeldSettled(dir, { looks: 4, ms: 1, read: free.read })).toBe(false);
  expect(free.looks()).toBe(1);
});

it.each([
  {
    name: "a take while a reader looks at the lock, as a client waiting for a core does, waits the look out and takes the lock",
    holder: "reader" as const,
    leaves: true,
    expected: { tag: "held", pauses: 1 },
  },
  {
    name: "a take while another daemon holds the lock is refused at once, without waiting",
    holder: "daemon" as const,
    leaves: false,
    expected: { tag: "taken", pauses: 0 },
  },
  {
    name: "a take while a reader keeps looking is refused once it has waited a quarter second",
    holder: "reader" as const,
    leaves: false,
    expected: { tag: "taken", pauses: READER_WAIT_MS / READER_STEP_MS },
  },
])("$name", ({ holder, leaves, expected }) => {
  const dir = folder();
  const other = new DatabaseSync(path.join(dir, "lock.db"));
  cleanups.push(() => other.isOpen && other.close());
  if (holder === "daemon") other.exec("BEGIN EXCLUSIVE");
  else {
    // A read transaction keeps its shared lock until it ends.
    other.exec("BEGIN");
    other.prepare("SELECT count(*) FROM sqlite_master").get();
  }
  // A clock that moves only when the take pauses, by what it asked.
  let pauses = 0;
  let clock = 0;
  const took = takeLock(dir, {
    now: () => clock,
    pause: (ms) => {
      pauses++;
      clock += ms;
      if (leaves) other.close();
    },
  });
  expect({ tag: took._tag, pauses }).toEqual(expected);
});
