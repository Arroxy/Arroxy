// What a release's candidate needs that a dry run's doesn't: the public cut
// (`record.ts`, `Cut`) found on GitHub's `main` and proved to hold the
// candidate's tree, and a parent cut GitHub has, proved to hold the
// candidate's parent's.  The git and GitHub
// reads come in as `io`, so `open` reaches the real ones.

import { parseArgs } from "node:util";
import { type Cut, proveCut } from "./record.ts";

export const OPEN_USAGE =
  "open <commit> --version x.y.z --dry-run [--parent <sha>] | open <commit> --version x.y.z --cut <sha> --parent <sha> [--without-forgejo]";

/** What `gate open` was told. */
export interface OpenOptions {
  readonly commit: string;
  readonly version: string;
  readonly dryRun: boolean;
  /** A dry run's parent, when not the commit's own; a release's, always. */
  readonly parent?: string;
  readonly cut?: string;
  readonly leavesOut?: string;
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
    },
    allowPositionals: true,
  });
  const [commit, ...more] = positionals;
  const usage = { usage: OPEN_USAGE };
  const dryRun = values["dry-run"] === true;
  const { version, cut, parent } = values;
  if (commit === undefined || more.length > 0 || version === undefined) return usage;
  if (dryRun)
    return cut !== undefined || values["without-forgejo"] === true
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
  };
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
