// Git as the scripts in this folder need it: plain `git` calls, and where a
// branch left `next`.

import { execFileSync } from "node:child_process";

/** Runs git in `cwd` and returns its stdout; throws on a non-zero exit. */
export const git = (
  args: ReadonlyArray<string>,
  cwd = process.cwd(),
  env: NodeJS.ProcessEnv = process.env,
): string =>
  execFileSync("git", args, {
    cwd,
    env,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });

/**
 * The files `git diff --name-status -M <revs>` lists, with renames followed:
 * each file's status letter, its path, and, renamed, the path it had.  `revs`
 * is a base and a head, or a base alone for the working tree as `env`'s
 * index sees it.
 */
export const diffNames = (
  revs: ReadonlyArray<string>,
  cwd = process.cwd(),
  env: NodeJS.ProcessEnv = process.env,
): Array<{ readonly status: string; readonly path: string; readonly from?: string }> => {
  const raw = git(["diff", "--name-status", "-z", "-M", ...revs], cwd, env).split("\0");
  const out: Array<{ readonly status: string; readonly path: string; readonly from?: string }> = [];
  for (let i = 0; i < raw.length - 1;) {
    const status = raw[i] ?? "";
    if (status.startsWith("R")) {
      out.push({ status: "R", from: raw[i + 1] ?? "", path: raw[i + 2] ?? "" });
      i += 3;
    } else {
      out.push({ status: status.slice(0, 1), path: raw[i + 1] ?? "" });
      i += 2;
    }
  }
  return out;
};

/** Whether git exits 0, for the questions git answers by exit code. */
export const gitOk = (args: ReadonlyArray<string>, cwd = process.cwd()): boolean => {
  try {
    git(args, cwd);
    return true;
  } catch {
    return false;
  }
};

/**
 * The newest of `refs` by `isAncestor(older, newer)`, a remote's first: a
 * local `next` that is behind or equal to a remote's `next` must not win.
 * Diverged copies resolve to the first remote's.  Undefined when empty.
 */
export const pickNext = (
  refs: ReadonlyArray<string>,
  isAncestor: (older: string, newer: string) => boolean,
): string | undefined => {
  const ordered = [...refs].sort(
    (a, b) => Number(!a.startsWith("refs/remotes/")) - Number(!b.startsWith("refs/remotes/")),
  );
  return ordered.find((r) => ordered.every((s) => s === r || isAncestor(s, r))) ?? ordered[0];
};

/** The newest `next` this clone knows, local or a remote's (`pickNext`). */
export const newestNext = (cwd = process.cwd()): string | undefined =>
  pickNext(
    git(["for-each-ref", "--format=%(refname)", "refs/remotes/*/next", "refs/heads/next"], cwd)
      .split("\n")
      .filter((r) => r !== ""),
    (s, r) => gitOk(["merge-base", "--is-ancestor", s, r], cwd),
  );

/** Where `head` left `next`: the merge base with the newest `next`. */
export const nextBase = (head: string, cwd = process.cwd()): string => {
  const next = newestNext(cwd);
  if (next === undefined)
    throw new Error("no `next` branch here, local or remote, to compare with");
  return git(["merge-base", next, head], cwd).trim();
};
