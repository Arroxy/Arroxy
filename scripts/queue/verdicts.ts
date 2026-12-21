// How each landing ended, for whoever asks later: `pnpm land <branch>`
// returns once its branch joins, and whoever finishes the entry (the driver,
// or a `--hold` caller) writes its verdict here, which `--verdict` and
// `--wait` read without touching the queue.
//
// One file per branch, `land-queue/verdicts/<branch>.json` in the git folder
// of the clone the branch joined from (`Entry.clone`), when that clone is on
// the machine that finishes the entry and is still there; otherwise in the
// finisher's own clone, which is the only one it can reach.  Written whole
// through a rename, so a reader never sees half of one; a newer join of the
// branch removes the old one, and its verdict, carrying the newer entry's id,
// replaces it.

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { git } from "../git.ts";
import { type Entry, HOST } from "./store.ts";

/** One landing's end, as its finisher printed it. */
export interface Verdict {
  /** The entry's id: a waiter for a later entry of the branch skips an older verdict. */
  readonly id: number;
  readonly branch: string;
  /** How the entry left the queue (store.ts, `Outcome`). */
  readonly outcome: string;
  /** `pnpm land`'s exit code for it: 0 landed, 4 conflict, 8 ejected, and so on (land.ts). */
  readonly code: number;
  /** The commit that joined. */
  readonly sha: string;
  /** For a landing: `next`'s commit that holds it, and the run that passed it. */
  readonly next?: string;
  readonly link?: string;
  /** What finishing it printed, in order. */
  readonly lines: ReadonlyArray<string>;
  /** When it was written, ms. */
  readonly at: number;
}

/** The clone's `land-queue` folder, in the git folder its worktrees share. */
export const queueFolder = (main: string): string =>
  join(resolve(main, git(["rev-parse", "--git-common-dir"], main).trim()), "land-queue");

/**
 * The main checkout whose clone `e`'s verdict and clean-up belong to: the
 * clone it joined from, when that one is on this machine and still there;
 * else undefined, and the finisher's own clone holds the verdict.
 */
export const homeOf = (e: Entry): string | undefined =>
  e.clone !== undefined && e.clone.host === HOST && existsSync(e.clone.main)
    ? e.clone.main
    : undefined;

/** Where `branch`'s verdict is in the clone of main checkout `main`. */
const verdictFile = (main: string, branch: string): string =>
  join(queueFolder(main), "verdicts", `${branch}.json`);

/** `branch`'s verdict in `main`'s clone; undefined when there is none, or it can't be read. */
export const readVerdict = (main: string, branch: string): Verdict | undefined => {
  try {
    return JSON.parse(readFileSync(verdictFile(main, branch), "utf8")) as Verdict;
  } catch {
    return undefined;
  }
};

/** Writes `v` as its branch's verdict in `main`'s clone, replacing any; returns the file. */
export const writeVerdict = (main: string, v: Verdict): string => {
  const file = verdictFile(main, v.branch);
  mkdirSync(dirname(file), { recursive: true });
  const part = `${file}.${process.pid}`;
  writeFileSync(part, `${JSON.stringify(v, null, 1)}\n`);
  renameSync(part, file);
  return file;
};

/** Removes `branch`'s verdict from `main`'s clone, as a newer join of it does. */
export const dropVerdict = (main: string, branch: string): void => {
  rmSync(verdictFile(main, branch), { force: true });
};
