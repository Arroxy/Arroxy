// The release records as files in the notes (`record.ts` is their rules):
// each one written, and each row appended, as a commit of that file alone
// in the notes' own history.  Appends take a lock and read the note again
// first, so two commands running side by side never write the same key,
// and refuse a note that differs from its last commit: a hand edit, even
// one in the runner's format, stops the gate rather than passing as a row.

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import type { Config } from "./config.ts";
import {
  append,
  fileName,
  type Header,
  newRecord,
  parseRecord,
  type Record,
  type Row,
  title,
} from "./record.ts";

/** Every commit of a record starts so; any other is a hand edit. */
const GATE = "release gate: ";

const NAME = /^\d+\.\d+\.\d+ (candidate|dry run) \d+\.md$/;

/** How long a git command waits for another's `index.lock` to go. */
const INDEX_WAIT_MS = 120_000;

const pause = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// The notes' index is shared with everyone who commits notes, so another
// agent's commit may hold `index.lock` for a moment: a command that meets it
// waits and tries again, rather than failing between a journey and its row.
// A lock still there after INDEX_WAIT_MS is likely a crashed git's, left for
// a person to judge.
const git = (c: Config, args: ReadonlyArray<string>): string => {
  const until = Date.now() + INDEX_WAIT_MS;
  let said = false;
  for (;;) {
    try {
      return execFileSync(
        "git",
        ["--git-dir", c.vault.gitDir, "--work-tree", c.vault.workTree, ...args],
        { cwd: c.vault.workTree, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
      );
    } catch (e) {
      const stderr = String((e as { stderr?: unknown }).stderr ?? "");
      if (!stderr.includes("index.lock': File exists") || Date.now() > until) throw e;
      if (!said) {
        process.stderr.write(
          `gate: waiting for ${path.join(c.vault.gitDir, "index.lock")}, held by another git command\n`,
        );
        said = true;
      }
      pause(200);
    }
  }
};

// The files' content reaches the index only inside `commit --only`, under
// its one lock: staged by a separate `add`, another agent's plain commit
// could take it in between under its own message.  A new file is marked
// intent-to-add first, which `--only` needs and a plain commit skips.
const commit = (c: Config, files: ReadonlyArray<string>, message: string) => {
  git(c, ["add", "-N", "--", ...files]);
  git(c, ["commit", "-q", "-m", message, "--only", "--", ...files]);
};

/** Takes `files` back out of the index to their last commit, keeping `e` as what failed. */
const unstage = (c: Config, files: ReadonlyArray<string>, e: unknown): never => {
  try {
    git(c, ["reset", "-q", "--", ...files]);
  } catch (f) {
    throw new Error(
      `${(e as Error).message}; and then taking it back out of the index failed: ${(f as Error).message}`,
    );
  }
  throw e;
};

/** Every record, each with its file. */
export const records = (c: Config): ReadonlyArray<Record & { readonly file: string }> =>
  fs
    .readdirSync(c.records)
    .filter((f) => NAME.test(f))
    .map((f) => {
      const file = path.join(c.records, f);
      return { ...parseRecord(fs.readFileSync(file, "utf8")), file };
    });

/** The one record with no final row, if any. */
export const openRecord = (c: Config) =>
  records(c).find((r) => !r.rows.some((row) => row.phase === "final"));

/** Writes and commits a new record; `admit` has said it may open. */
export const create = (c: Config, header: Header): string => {
  const file = path.join(c.records, fileName(header));
  fs.writeFileSync(file, newRecord(header), { flag: "wx" });
  try {
    commit(c, [file], `${GATE}open ${title(header)}`);
  } catch (e) {
    // Uncommitted, it would read as a hand edit and stop every command.
    fs.rmSync(file);
    unstage(c, [file], e);
  }
  return file;
};

/** The pid a lock folder holds, if it holds one yet. */
const holderOf = (lock: string): number | undefined => {
  try {
    const pid = Number(fs.readFileSync(path.join(lock, "pid"), "utf8"));
    return pid > 0 ? pid : undefined;
  } catch {
    return undefined;
  }
};

/** Whether process `pid` still runs. */
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
};

// The lock is a folder holding its holder's pid, so a waiter removes it
// only once that process is gone.  A waiter that read a dead holder's pid
// moves the folder aside and checks it moved that one; if another waiter
// took the lock in between, the folder goes back, unless a third took it
// meanwhile: commands crashing inside an append while two more wait, which
// the runner's few side-by-side commands leave out.
const locked = <T>(c: Config, fn: () => T): T => {
  const lock = path.join(c.store, "record.lock");
  for (;;) {
    try {
      fs.mkdirSync(lock);
      fs.writeFileSync(path.join(lock, "pid"), String(process.pid));
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      const pid = holderOf(lock);
      const age =
        Date.now() - (fs.statSync(lock, { throwIfNoEntry: false })?.mtimeMs ?? Date.now());
      // No pid a minute on: its holder died between making it and writing one.
      if (pid === undefined ? age > 60_000 : !alive(pid)) {
        const aside = `${lock}.gone-${process.pid}`;
        try {
          fs.renameSync(lock, aside);
          if (holderOf(aside) === pid) fs.rmSync(aside, { recursive: true, force: true });
          else fs.renameSync(aside, lock);
        } catch {
          // Another waiter moved it first.
        }
      } else pause(100);
    }
  }
  try {
    return fn();
  } finally {
    fs.rmSync(lock, { recursive: true, force: true });
  }
};

/**
 * Appends `row` to the record in `file` and commits it, with `also`
 * (files beside the note the row names, such as the build's sums); throws
 * with the rules' refusal, or when the note differs from the runner's
 * last commit of it.  A failed commit takes the line back out.
 */
export const appendRow = (
  c: Config,
  file: string,
  row: Row,
  also: ReadonlyArray<string> = [],
): void =>
  locked(c, () => {
    if (
      git(c, ["status", "--porcelain", "--", file]) !== "" ||
      !git(c, ["log", "-1", "--format=%s", "--", file]).startsWith(GATE)
    )
      throw new Error(
        `${file} differs from the runner's last commit of it: someone edited the record by hand`,
      );
    const text = fs.readFileSync(file, "utf8");
    const out = append(parseRecord(text), row);
    if ("refused" in out)
      throw new Error(`the record refuses ${row.key} ${row.phase}: ${out.refused}`);
    fs.appendFileSync(file, `${out.line}\n`);
    try {
      commit(
        c,
        [file, ...also],
        `${GATE}${path.basename(file, ".md")}: ${row.key} ${row.phase} ${row.verdict}`,
      );
    } catch (e) {
      // Out of the file, then out of the index, or the next append reads it
      // as a hand edit; the file first, so it goes even if the index can't.
      fs.writeFileSync(file, text);
      unstage(c, [file, ...also], e);
    }
  });
