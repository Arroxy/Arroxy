// Replays a branch's commits onto another commit, as `git rebase` would but
// with no worktree and deterministically: the same range replayed onto the
// same commit gives the same commits, whoever replays it and whenever.  So
// every caller of the landing queue computes the same stack, a stack tested
// once keeps its sha when it is built again, and a red stack rebuilt on an
// unmoved `next` is the same red commit, never run again.
//
// A commit whose parent is the commit it goes onto is kept as it is
// (rebase's rule), so a branch replayed onto the `next` it left is its own
// commits.  Any other commit is merged onto the tip with its parent as the
// merge base (`git merge-tree --write-tree --merge-base`) and committed with
// `git commit-tree`, keeping its author, committer, their dates and its
// message's exact bytes.  A commit whose changes are already in the tip
// replays empty and is dropped, unless it was empty on its branch too, as
// `git rebase` keeps one: it may carry only a message the queue's checks
// read, such as `Tests removed:` (a message on a commit dropped as already
// in the tip goes with it).  A range none of whose changes are left once
// replayed is empty, whatever empty commits it keeps.  A commit that
// conflicts is skipped when a commit with its patch-id (`git cherry`: it
// ignores whitespace and compares the context lines, so a copy landed
// beside different lines goes unmatched and stays a conflict) is on the
// tip's side, reachable from it but not from the range, and nothing there
// reverted it, as `git rebase` would: a branch stacked on parts that landed as replayed
// copies conflicts with its own landed copy once a later landing changed the
// same lines.  A part whose landed copy was reverted (a commit there with the
// patch-id of its reverse) stays a conflict, so it lands again.  Objects go into the repository's shared object database and no ref names them until a push does.

import { execFileSync, spawnSync } from "node:child_process";
import { git } from "../git.ts";

/** A branch's range: its commits after `base`, up to `vetted`, none of them a merge. */
export interface Range {
  readonly base: string;
  readonly vetted: string;
}

/** What replaying a range gives: its new tip, nothing (no change of its was left), or a conflict. */
export type Replayed =
  | { readonly kind: "tip"; readonly sha: string }
  | { readonly kind: "empty" }
  | { readonly kind: "conflict"; readonly files: ReadonlyArray<string> };

// Replay is deterministic, so a step done once in this process is never
// done again: keyed by repository, tip and commit.
const steps = new Map<string, string | { readonly files: ReadonlyArray<string> }>();
const ranges = new Map<string, ReadonlyArray<string>>();
const empties = new Map<string, boolean>();
const landedSets = new Map<string, ReadonlySet<string>>();

// The commits of the range `base..vetted` that a commit with their patch-id
// on `onto` (since `base`) already holds, and which no commit there reverted:
// `git cherry` marks the first `-`, and a reverted one is one whose reverse's
// patch-id a commit in `base..onto` has.  It depends on `onto` and the
// range's base, so it is kept apart from `steps`.
const landed = (onto: string, range: Range, cwd: string): ReadonlySet<string> => {
  const k = `${cwd}\0${onto}\0${range.base}..${range.vetted}`;
  let set = landedSets.get(k);
  if (set === undefined) {
    const copies = git(["cherry", onto, range.vetted, range.base], cwd)
      .split("\n")
      .flatMap((l) => (l.startsWith("- ") ? [l.slice(2).trim()] : []));
    // Computed only when some copy landed, so most replays never read the log.
    const since =
      copies.length === 0
        ? new Set<string>()
        : patchIds(git(["log", "-p", "--no-merges", `${range.base}..${onto}`], cwd), cwd);
    set = new Set(
      copies.filter(
        (c) =>
          !since.has(
            patchIds(git(["diff", c, `${c}^`], cwd), cwd)
              .values()
              .next().value ?? "",
          ),
      ),
    );
    landedSets.set(k, set);
  }
  return set;
};

// The patch-ids (`git patch-id --stable`) of the patches in `diff`, a diff or a log with patches.
const patchIds = (diff: string, cwd: string): Set<string> =>
  new Set(
    spawnSync("git", ["patch-id", "--stable"], {
      cwd,
      input: diff,
      encoding: "utf8",
      maxBuffer: 256 * 1024 * 1024,
    })
      .stdout.split("\n")
      .flatMap((l) => (l === "" ? [] : [l.split(" ")[0] ?? ""])),
  );

// Whether commit `c` changes nothing on its own branch.
const emptyOnBranch = (c: string, cwd: string) => {
  const k = `${cwd}\0${c}`;
  let e = empties.get(k);
  if (e === undefined) {
    const [own, parent] = git(["rev-parse", `${c}^{tree}`, `${c}^^{tree}`], cwd)
      .trim()
      .split("\n");
    e = own === parent;
    empties.set(k, e);
  }
  return e;
};

/** Replays `range` onto the commit `onto` in the repository at `cwd`. */
export const replay = (onto: string, range: Range, cwd: string): Replayed => {
  const key = `${cwd}\0${range.base}..${range.vetted}`;
  let commits = ranges.get(key);
  if (commits === undefined) {
    commits = git(["rev-list", "--reverse", `${range.base}..${range.vetted}`], cwd)
      .split("\n")
      .filter((c) => c !== "");
    ranges.set(key, commits);
  }
  let tip = onto;
  let changed = false;
  for (const c of commits) {
    const k = `${cwd}\0${tip}\0${c}`;
    let r = steps.get(k);
    if (r === undefined) {
      r = step(tip, c, cwd);
      steps.set(k, r);
    }
    if (typeof r !== "string") {
      if (!landed(onto, range, cwd).has(c)) return { kind: "conflict", files: r.files };
      continue;
    }
    if (r !== tip && !emptyOnBranch(c, cwd)) changed = true;
    tip = r;
  }
  return changed ? { kind: "tip", sha: tip } : { kind: "empty" };
};

/** `c` replayed onto `tip`: the new tip (`tip` itself when `c` replays empty), or the conflicted files. */
const step = (
  tip: string,
  c: string,
  cwd: string,
): string | { readonly files: ReadonlyArray<string> } => {
  const raw = execFileSync("git", ["cat-file", "commit", c], { cwd, maxBuffer: 64 * 1024 * 1024 });
  const split = raw.indexOf("\n\n");
  const headers = raw.subarray(0, split).toString("utf8");
  const parent = /^parent ([0-9a-f]+)$/m.exec(headers)?.[1];
  if (parent === undefined) throw new Error(`can't replay ${c}: it has no parent`);
  if (parent === tip) return c;

  const merged = spawnSync(
    "git",
    [
      "merge-tree",
      "--write-tree",
      "--name-only",
      "--no-messages",
      `--merge-base=${parent}`,
      tip,
      c,
    ],
    { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  const lines = (merged.stdout ?? "").split("\n").filter((l) => l !== "");
  if (merged.status === 1) return { files: [...new Set(lines.slice(1))] };
  if (merged.status !== 0) {
    if (/unknown option|usage: git merge-tree/.test(merged.stderr ?? ""))
      throw new Error(
        `this git can't replay branches: the landing queue needs git merge-tree --write-tree --merge-base (git 2.40 or newer): ${git(["--version"], cwd).trim()}`,
      );
    throw new Error(`git merge-tree failed: ${(merged.stderr ?? "").trim()}`);
  }
  const tree = lines[0] ?? "";
  // Dropped when it replays empty, unless it was empty on its branch too.
  if (tree === git(["rev-parse", `${tip}^{tree}`], cwd).trim() && !emptyOnBranch(c, cwd))
    return tip;

  const who = (role: "author" | "committer") => {
    const m = new RegExp(`^${role} (.*) <(.*)> (\\d+) ([+-]\\d{4})$`, "m").exec(headers);
    if (m === null) throw new Error(`can't read the ${role} of ${c}`);
    return { name: m[1] ?? "", email: m[2] ?? "", date: `@${m[3]} ${m[4]}` };
  };
  const author = who("author");
  const committer = who("committer");
  const encoding = /^encoding (.*)$/m.exec(headers)?.[1];
  return execFileSync(
    "git",
    [
      ...(encoding === undefined ? [] : ["-c", `i18n.commitEncoding=${encoding}`]),
      "commit-tree",
      "--no-gpg-sign",
      tree,
      "-p",
      tip,
      "-F",
      "-",
    ],
    {
      cwd,
      input: raw.subarray(split + 2),
      encoding: "utf8",
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: author.name,
        GIT_AUTHOR_EMAIL: author.email,
        GIT_AUTHOR_DATE: author.date,
        GIT_COMMITTER_NAME: committer.name,
        GIT_COMMITTER_EMAIL: committer.email,
        GIT_COMMITTER_DATE: committer.date,
      },
    },
  ).trim();
};
