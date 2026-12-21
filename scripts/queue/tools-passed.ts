// What a branch's last passed real-tool check covered on each runner kind,
// so a rejoin skips the tests nothing changed since reaches.  A branch the
// queue ejects for a conflict, or one pushed again, joins again, and its
// check ran the same files in full each time, minutes on Linux and more on
// Windows, though the rebase that forced the rejoin seldom reaches them.
//
// A pass is the commit the check ran at (the branch merged onto `next`, or
// the branch) and the test files it ran.  A rejoin's check keeps a file of
// that pass when what changed between that commit and its own reaches it in
// none of the ways the join's pre-check counts (join-tests.ts, `reachedBy`):
// the file itself, its imports, a program it starts (the daemon, the
// command, the dev site), what the renderer draws for a screens test, the
// screens a changed screen folder shows, and a test that reads it from
// disk.  Only a module or the JSON it
// imports, in a package's source or tests or among the scripts, is traced
// that way; any other change (the tools' pins and build, a fixture, a
// config, a manifest or lockfile, a workflow) or a deleted file reaches
// every file, so the check runs in full, as it does when the pass's commit
// is gone or a change can't be read.  What changed on the runners
// themselves (their image, a browser) shows in no diff: the queue's run
// finds it.  The queue's run tests
// everything whatever the check skipped: a wrong skip costs a stack its run,
// never a red landing.
//
// The records are one file in the clone's `land-queue` folder, read and
// written whole; two lands writing at once may lose one's record, which
// only costs that branch a full check next time.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { git } from "../git.ts";
import { traced } from "./join-tests.ts";
import type { ToolsRunner } from "./tools-check.ts";

/** A passed check: the commit it ran at, the test files it covered, and when (ms). */
export interface Pass {
  readonly sha: string;
  readonly files: ReadonlyArray<string>;
  readonly at: number;
}

type Records = Record<string, Partial<Record<ToolsRunner, Pass>>>;

/** How long a record is kept: one older is dropped when the next pass is written. */
export const KEPT_MS = 7 * 24 * 3600_000;

const recordsFile = (main: string) =>
  join(
    resolve(main, git(["rev-parse", "--git-common-dir"], main).trim()),
    "land-queue",
    "tools-passed.json",
  );

const read = (file: string): Records => {
  try {
    return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Records) : {};
  } catch {
    return {};
  }
};

/** The last pass of `branch`'s check on `runner` recorded in the clone at `main`. */
export const lastPass = (main: string, branch: string, runner: ToolsRunner): Pass | undefined =>
  read(recordsFile(main))[branch]?.[runner];

/** Records `pass` as `branch`'s last on `runner`, dropping records older than `KEPT_MS`; never throws. */
export const recordPass = (main: string, branch: string, runner: ToolsRunner, pass: Pass) => {
  try {
    const file = recordsFile(main);
    const all = read(file);
    const kept: Records = {};
    for (const [b, r] of Object.entries(all)) {
      const fresh = Object.fromEntries(
        Object.entries(r).filter(([, p]) => p !== undefined && pass.at - p.at < KEPT_MS),
      );
      if (Object.keys(fresh).length > 0) kept[b] = fresh;
    }
    kept[branch] = { ...kept[branch], [runner]: pass };
    mkdirSync(join(file, ".."), { recursive: true });
    const part = `${file}.${process.pid}`;
    writeFileSync(part, `${JSON.stringify(kept, null, 2)}\n`);
    renameSync(part, file);
  } catch {
    // A lost record only costs the branch a full check next time.
  }
};

/**
 * Which of `files`, the test files a check would run now at `sha`, `pass`
 * still covers: those it ran that nothing changed between its commit and
 * `sha` reaches.  `reached` gives the test files that changes to `paths`
 * reach (join-tests.ts, `reachedBy`), undefined when that can't be told.
 * Changes to prose (`.md`) reach nothing.
 */
export const stillCovered = (a: {
  readonly pass: Pass;
  readonly files: ReadonlyArray<string>;
  readonly sha: string;
  readonly main: string;
  readonly reached: (paths: ReadonlyArray<string>) => ReadonlyArray<string> | undefined;
}): ReadonlyArray<string> => {
  const candidates = a.files.filter((f) => a.pass.files.includes(f));
  if (candidates.length === 0) return [];
  let changes: ReadonlyArray<{ readonly status: string; readonly path: string }>;
  try {
    changes = git(["diff", "--name-status", "--no-renames", "-z", a.pass.sha, a.sha], a.main)
      .split("\0")
      .filter((s) => s !== "")
      .flatMap((s, i, all) =>
        i % 2 === 0 ? [{ status: s.slice(0, 1), path: all[i + 1] ?? "" }] : [],
      )
      .filter((c) => !c.path.endsWith(".md"));
  } catch {
    return [];
  }
  if (changes.length === 0) return candidates;
  if (changes.some((c) => c.status === "D" || !traced(c.path))) return [];
  const paths = changes.map((c) => c.path);
  const hit = a.reached(paths);
  if (hit === undefined) return [];
  const reached = new Set([...paths, ...hit]);
  return candidates.filter((f) => !reached.has(f));
};
