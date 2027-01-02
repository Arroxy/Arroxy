// What a release's candidate needs that a dry run's doesn't: the public cut
// (`record.ts`, `Cut`) found on GitHub's `main` and proved to hold the
// candidate's tree, and a parent cut GitHub has, proved to hold the
// candidate's parent's.  The git and GitHub
// reads come in as `io`, so `open` reaches the real ones.

import { parseArgs } from "node:util";
import type { StackVerdict } from "../queue/decide.ts";
import { type Cut, proveCut } from "./record.ts";

export const OPEN_USAGE =
  "open <commit> --version x.y.z --dry-run [--parent <sha>] | open <commit> --version x.y.z --cut <sha> --parent <sha> [--without-forgejo] [--branch release-<n>] [--despite <why>]";

/** What `gate open` was told. */
export interface OpenOptions {
  readonly commit: string;
  readonly version: string;
  readonly dryRun: boolean;
  /** A dry run's parent, when not the commit's own; a release's, always. */
  readonly parent?: string;
  readonly cut?: string;
  readonly leavesOut?: string;
  /** A release's branch on Forgejo whose tip is the candidate, when it isn't next's (`releaseBranchRefusal`). */
  readonly branch?: string;
  /** Why a release ships what is behind (`behind.ts`), on one line. */
  readonly despite?: string;
}

/**
 * `gate open`'s arguments, or the usage line when they are no combination
 * it takes: a dry run builds on Forgejo, so it takes no cut; a release's
 * build is GitHub's, so it needs its cut and a parent GitHub can build.
 */
export const openOptions = (
  args: ReadonlyArray<string>,
): OpenOptions | { readonly usage: string } => {
  const { values, positionals } = parseArgs({
    args: [...args],
    options: {
      version: { type: "string" },
      "dry-run": { type: "boolean" },
      cut: { type: "string" },
      parent: { type: "string" },
      "without-forgejo": { type: "boolean" },
      branch: { type: "string" },
      despite: { type: "string" },
    },
    allowPositionals: true,
  });
  const [commit, ...more] = positionals;
  const usage = { usage: OPEN_USAGE };
  const dryRun = values["dry-run"] === true;
  const { version, cut, parent } = values;
  if (commit === undefined || more.length > 0 || version === undefined) return usage;
  if (dryRun)
    return cut !== undefined ||
      values["without-forgejo"] === true ||
      values.branch !== undefined ||
      values.despite !== undefined
      ? usage
      : { commit, version, dryRun, ...(parent === undefined ? {} : { parent }) };
  if (cut === undefined || parent === undefined || !/^[0-9a-f]{40}$/.test(parent)) return usage;
  return {
    commit,
    version,
    dryRun,
    parent,
    cut,
    ...(values["without-forgejo"] === true ? { leavesOut: ".forgejo/" } : {}),
    ...(values.branch === undefined ? {} : { branch: values.branch }),
    ...(values.despite === undefined
      ? {}
      : { despite: values.despite.replaceAll(/\s+/g, " ").trim() }),
  };
};

/** The parts of check.yml's full suite, as its jobs' names carry them. */
const FULL_SUITE = [
  "linux suite",
  "linux journeys",
  "windows suite",
  "windows journeys",
  "windows packaged",
];

/**
 * Why `commit` can't be a release's candidate opened on branch `branch` of
 * Forgejo, or undefined when it can.  A release that takes chosen fixes
 * without next's newer work is made on a branch `release-<n>`; its candidate
 * is the branch's tip (`tip`, undefined when Forgejo has no such branch), and
 * a check.yml run of the branch at the commit that passed every part of the
 * full suite, on Linux and on Windows, each on its first attempt as the gate
 * judges a run (`judge.ts`), stands in for the queue's run a commit of next
 * has.  `runs` are the commit's check.yml runs, `jobs` their tasks, one per
 * attempt of each job.
 */
export const releaseBranchRefusal = (o: {
  readonly commit: string;
  readonly branch: string;
  readonly tip: string | undefined;
  readonly runs: ReadonlyArray<{
    readonly index_in_repo: number;
    readonly commit_sha: string;
    readonly prettyref: string;
    readonly status: string;
  }>;
  readonly jobs: ReadonlyArray<{
    readonly name: string;
    readonly run_number: number;
    readonly status: string;
  }>;
}): string | undefined => {
  if (!/^release-[0-9]+$/.test(o.branch))
    return `${o.branch}: a candidate off next is on a branch named release-<n>`;
  if (o.tip === undefined) return `Forgejo has no branch ${o.branch}`;
  if (o.tip !== o.commit) return `${o.commit} isn't ${o.branch}'s tip, ${o.tip}`;
  const green = o.runs.filter(
    (r) => r.commit_sha === o.commit && r.prettyref === o.branch && r.status === "success",
  );
  if (green.length === 0)
    return `${o.commit} has no green check.yml run on ${o.branch}: dispatch it there with system "linux and windows"`;
  // A part passes on one attempt that succeeded: a rerun is red to the gate.
  const missing = (n: number) =>
    FULL_SUITE.filter((part) => {
      const tries = o.jobs.filter((j) => j.run_number === n && j.name.includes(`, ${part},`));
      return !(tries.length === 1 && tries[0]!.status === "success");
    });
  const best = green.map((r) => missing(r.index_in_repo)).sort((a, b) => a.length - b.length)[0]!;
  return best.length === 0
    ? undefined
    : `${o.commit}'s green check.yml run on ${o.branch} didn't pass ${best.join(", ")}`;
};

/**
 * Why `commit`, which isn't on `next`, can't be a candidate while it lands, or
 * undefined when it can: it must be the tip of Forgejo's `queue` (`tip`),
 * with a run of its own there (`verdict`) that may still pass.  A job that
 * already failed (`failed`, by name) makes it red, though the run goes on
 * until its other jobs end.
 */
export const queueTipRefusal = (o: {
  readonly commit: string;
  readonly tip: string | undefined;
  readonly verdict: StackVerdict;
  readonly failed: ReadonlyArray<string>;
}): string | undefined => {
  if (o.commit !== o.tip)
    return `${o.commit} isn't on next, nor is it the queue's tip (${o.tip ?? "none"})`;
  if (o.verdict === "none")
    return `${o.commit} has no run of its own on queue yet, and gets none if GitHub decides it: pnpm land --decides home goes before a candidate's push`;
  if (o.verdict === "cancelled") return `${o.commit}'s run on queue was cancelled`;
  return o.verdict === "red" || o.failed.length > 0
    ? `${o.commit}'s run on queue is red${o.failed.length === 0 ? "" : ` (${o.failed.join(", ")})`}`
    : undefined;
};

/**
 * What a candidate's landing still lacks, or undefined once it landed: it is
 * on `next`, and its own newest run on `queue` (`verdict`) passed.  GitHub's
 * run of the suite stands in for neither.  One opened on a release's branch
 * (`onRelease`, from its record: such a branch may hold a queue's candidate
 * too) needn't land on `next`, and `releaseBranchRefusal` has judged its run.
 */
export const landingLacks = (o: {
  readonly onNext: boolean;
  readonly onRelease: boolean;
  readonly verdict: StackVerdict;
}): string | undefined => {
  if (o.onRelease) return undefined;
  const run = {
    none: "it has no run of its own on queue, as one pushed while GitHub decides (pnpm land --decides home goes before a candidate's push)",
    going: "its run on queue is still going",
    cancelled: "its run on queue was cancelled",
    red: "its run on queue is red",
    passed: "its run on queue passed",
  }[o.verdict];
  if (o.onNext && o.verdict === "passed") return undefined;
  return `${o.onNext ? "it is on next" : "it isn't on next"}, and ${run}`;
};

/** The reads `openCut`, `openParentCut` and `checkParent` make, fetches included. */
export interface CutIo {
  /** `git <args>` in the gate's checkout; stdout, throwing on a non-zero exit. */
  readonly git: (args: ReadonlyArray<string>) => string;
  /** Whether `git <args>` exits zero. */
  readonly gitOk: (args: ReadonlyArray<string>) => boolean;
  /** Whether GitHub's repository has commit `sha`. */
  readonly onGitHub: (sha: string) => Promise<boolean>;
}

/**
 * The cut `given` names: a commit on GitHub's `main` (fetched first), whose
 * tree is `commit`'s, or `commit`'s less the `leavesOut` folder.  Throws,
 * saying why, when it isn't.
 */
export const openCut = (io: CutIo, commit: string, given: string, leavesOut?: string): Cut => {
  io.git(["fetch", "-q", "origin", "main"]);
  const cut = io.git(["rev-parse", "--verify", `${given}^{commit}`]).trim();
  if (!io.gitOk(["merge-base", "--is-ancestor", cut, "origin/main"]))
    throw new Error(
      `the cut ${cut} isn't on GitHub's main: the push of the cut comes before the gate opens`,
    );
  const tree = proveTree(io, commit, cut, leavesOut, "cut", "candidate");
  return { commit: cut, tree, ...(leavesOut === undefined ? {} : { leavesOut }) };
};

/**
 * Throws unless `cut`'s tree is `base`'s, or `base`'s less the whole
 * `leavesOut` folder (`proveCut`); answers the cut's tree.
 */
const proveTree = (
  io: CutIo,
  base: string,
  cut: string,
  leavesOut: string | undefined,
  name: string,
  baseName: string,
): string => {
  const tree = (c: string) => io.git(["rev-parse", `${c}^{tree}`]).trim();
  const trees = { candidate: tree(base), cut: tree(cut) };
  const changes = io
    .git(["diff", "--name-status", "--no-renames", base, cut])
    .split("\n")
    .filter((l) => l !== "")
    .map((l) => {
      const [status = "", path = ""] = l.split("\t");
      return { status, path };
    });
  const kept =
    leavesOut === undefined
      ? []
      : io
          .git(["ls-tree", "-r", "--name-only", cut, "--", leavesOut])
          .split("\n")
          .filter((l) => l !== "");
  const problem = proveCut(trees, changes, leavesOut, kept, name, baseName);
  if (problem !== undefined) throw new Error(problem);
  return trees.cut;
};

/**
 * The tree of the parent cut `given`, which GitHub has and is fetched by its
 * sha: the candidate's parent's tree, or its less the `leavesOut` folder.
 * Throws, saying why, when it isn't.
 */
export const openParentCut = async (
  io: CutIo,
  commit: string,
  given: string,
  leavesOut?: string,
): Promise<{ readonly tree: string }> => {
  await checkParent(io, given);
  io.git(["fetch", "-q", "origin", given]);
  const cut = io.git(["rev-parse", "--verify", `${given}^{commit}`]).trim();
  const parent = io.git(["rev-parse", "--verify", `${commit}^`]).trim();
  return { tree: proveTree(io, parent, cut, leavesOut, "parent cut", "candidate's parent") };
};

/** Throws unless GitHub has `parent`, the commit a release's update step builds as its source. */
export const checkParent = async (io: CutIo, parent: string): Promise<void> => {
  if (!(await io.onGitHub(parent)))
    throw new Error(
      `GitHub's repository has no commit ${parent}: a release's parent is built there, so it must be pushed (--parent <sha>)`,
    );
};
