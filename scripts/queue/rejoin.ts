// A branch the queue ejected for a failing test joins again only once that
// test's file passes REJOIN_PASSES times in a row on the runner kind that
// failed it, which `pnpm land` runs through manual.yml before the join
// (queue/tools-check.ts).  A fix proven once, or on a Mac, joined the next
// stack and took it down with the same failure again: one branch was in four
// red queue runs in a night, each taking other branches with it.  A file a
// branch was ejected for twice runs on Linux and on Windows both, as the
// failure moved between them.

import { failingFiles, newest, probeEnv, probeRunner, runsAlone } from "./decide.ts";
import { type Entry, ownEjection, type Runner } from "./store.ts";
import type { ToolsRunner } from "./tools-check.ts";

/** How many times in a row a test file a branch was ejected for must pass before the branch joins again. */
export const REJOIN_PASSES = 5;

/** Files a rejoin runs together, on one runner kind, as the queue's run failed them. */
interface RejoinProof {
  readonly files: ReadonlyArray<string>;
  readonly runner: ToolsRunner;
  /** They failed only in a suite job (check.yml's check step), not the journeys. */
  readonly suite?: true;
  /** The daemon runs on Electron in Node mode, as the job that failed them ran it. */
  readonly runtime?: "electron";
}

/** What `branch`'s join needs before it joins (`rejoinProofs`). */
export interface Rejoin {
  /** The red run that last ejected it. */
  readonly link: string;
  readonly proofs: ReadonlyArray<RejoinProof>;
  /** Failing files no runner kind it failed on runs alone (`runsAlone`), so no repeat proves them. */
  readonly unproven: ReadonlyArray<string>;
}

/**
 * What `branch`'s join needs, from the queue's entries: nothing unless its
 * newest entry that left the queue (`newest`), but for those its own real-tool
 * check took out, which prove nothing of an earlier ejection, was ejected for its own
 * changes (`ownEjection`), in test files its record names (one that names
 * none, as an older queue's ejection for slow tests alone did, asks for
 * nothing, since repeats judge only failures); then each failing
 * file on the runner kind that failed it, or on Linux and Windows both for a
 * file an earlier such ejection of the branch also named, the files that
 * share a runner and its setup in one proof.  The state keeps an entry a day
 * after it leaves, so an ejection older than that asks for nothing.
 */
export const rejoinProofs = (entries: ReadonlyArray<Entry>, branch: string): Rejoin | undefined => {
  const left = entries.filter(
    (e) =>
      e.branch === branch &&
      e.outcome !== undefined &&
      !(e.outcome.kind === "withdrawn" && e.outcome.by === "check"),
  );
  const lastEntry = newest(left, () => true);
  const last = lastEntry?.outcome;
  if (last?.kind !== "ejected" || !ownEjection(last)) return undefined;
  const files = failingFiles(last.failures);
  if (files.length === 0) return undefined;
  const before = left
    .filter((e) => e !== lastEntry)
    .flatMap((e) =>
      e.outcome?.kind === "ejected" && ownEjection(e.outcome)
        ? failingFiles(e.outcome.failures)
        : [],
    );
  const groups = new Map<string, { proof: RejoinProof; files: Array<string> }>();
  const unproven: Array<string> = [];
  for (const file of files) {
    const failed = probeRunner(last.failures, file);
    const kinds: ReadonlyArray<Runner> = before.includes(file)
      ? ["docker", failed === "docker" ? "windows" : failed]
      : [failed];
    const runs = kinds.filter((k) => runsAlone(file, k));
    if (runs.length === 0) unproven.push(file);
    for (const k of runs) {
      const env = probeEnv(last.failures, [file], k);
      const proof: RejoinProof = {
        files: [],
        runner: k === "docker" ? "docker" : "windows",
        ...(env.suite === true ? { suite: true as const } : {}),
        ...(env.runtime === undefined ? {} : { runtime: env.runtime }),
      };
      const key = `${proof.runner} ${proof.suite === true} ${proof.runtime ?? ""}`;
      const g = groups.get(key) ?? { proof, files: [] };
      g.files.push(file);
      groups.set(key, g);
    }
  }
  return {
    link: last.link,
    proofs: [...groups.values()].map((g) => ({ ...g.proof, files: g.files })),
    unproven,
  };
};
