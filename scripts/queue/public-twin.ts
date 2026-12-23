// A landing stack as GitHub may hold it, so its machines can test it before
// it lands.  GitHub's `main` has `next`'s commits under other hashes: each
// commit's tree, message and author, in a history of its own that shares no
// commit with `next`'s.  A stack's twin is its commits made again that way,
// on the commit of `main` that stands for the one the stack was built on.
//
// Everything here is local: hosted-check.ts pushes.

import { diffNames, git, gitOk } from "../git.ts";
import { docsOrTest, reviewTrailers } from "../land.ts";
import { PRIVATE_PATTERN_FILE, publicScan } from "./public-scan.ts";
import type { Entry, Stack as Recorded } from "./store.ts";

/** The twin's tip and the commit of `main` it stands on, or why there is none to push. */
export type Twin =
  | { readonly tip: string; readonly onto: string; readonly commits: number }
  | { readonly refused: string };

/** The commits a twin is made from and for, all in one repository. */
export interface Stack {
  readonly next: string;
  readonly stack: string;
  /** The landing queue's record of its stacks and their branches (store.ts, `State`). */
  readonly record: {
    readonly stacks: ReadonlyArray<Pick<Recorded, "sha" | "ids">>;
    readonly entries: ReadonlyArray<
      Pick<Entry, "id" | "branch" | "base" | "vetted" | "after" | "on" | "outcome">
    >;
  };
  /** What the landing queue tests now. */
  readonly queue: string;
  /** GitHub's `main`. */
  readonly main: string;
}

/** The most commits a stack may have: far over any group's, far under a history's. */
const MOST = 100;

const lines = (s: string): ReadonlyArray<string> => s.split("\n").filter((l) => l !== "");
const short = (sha: string) => sha.slice(0, 10);

/** Commit `sha`'s message exactly as stored: `%B` would add a newline. */
const messageOf = (cwd: string, sha: string): string => {
  const raw = git(["cat-file", "commit", sha], cwd);
  return raw.slice(raw.indexOf("\n\n") + 2);
};

/** Every name and address the commits of `revs` were written or committed by. */
const people = (cwd: string, revs: string): ReadonlySet<string> =>
  new Set(lines(git(["log", "--format=%an <%ae>%n%cn <%ce>", revs], cwd)));

/**
 * Why the branches `stack` was built of keep it off GitHub, if they do.  Each
 * is judged by its commits as it joined, as `pnpm land` judged it: replayed
 * into the stack, a commit may be left out, and its `Reviewed:` line with it,
 * or a parent's reviewed one be made again among a child's.
 */
const unfit = (cwd: string, stack: string, record: Stack["record"]): string | undefined => {
  const unknown = `the queue's record doesn't say which branches ${short(stack)} holds`;
  const ids = record.stacks.find((s) => s.sha === stack)?.ids ?? [];
  if (ids.length === 0) return unknown;
  for (const id of ids) {
    const e = record.entries.find((x) => x.id === id);
    // Behind a parent, its own commits start at the one it joined on.
    const from = e?.after === undefined ? e?.base : e.on;
    if (e === undefined || from === undefined) return unknown;
    if (e.outcome !== undefined && e.outcome.kind !== "landed")
      return `${e.branch} left the queue without landing`;
    // Joined again on a rewritten parent, it keeps the old commit until this
    // stack is through, whose range from the new one takes in the old parent's.
    if (!gitOk(["merge-base", "--is-ancestor", from, e.vetted], cwd))
      return `${e.branch} has joined again since, on another commit`;
    const paths = diffNames([from, e.vetted], cwd).flatMap((n) => [
      n.path,
      ...(n.from === undefined ? [] : [n.from]),
    ]);
    if (reviewTrailers(cwd, from, e.vetted).length === 0 && !paths.every(docsOrTest))
      return `${e.branch} changes code unreviewed`;
  }
  return undefined;
};

/**
 * The twin of `stack`, a stack built on `next`.  It is refused, and nothing
 * may be pushed, when
 * - `queue` doesn't hold the stack: only branches that joined to land get
 *   there, and work in progress is no one's to publish;
 * - one of its branches has left the queue without landing, as after a red
 *   run, or joined it again on a parent made anew;
 * - one of its branches changes more than docs and tests with no
 *   `Reviewed:` line, as `pnpm land --unreviewed` lets it join;
 * - `main` has no commit with the tree the stack was built on (it is behind);
 * - the stack has more than `MOST` commits, or holds a merge;
 * - it changes `.github/`: a branch's own workflows run with the rights they
 *   ask for themselves;
 * - a commit's author or committer is no one `main` already names;
 * - the twin shares a commit with `next`: `main` wasn't GitHub's, and a push
 *   would publish the private history whole;
 * - `main` lacks other commits of the twin than the stack's own: a push
 *   sends what `main` lacks;
 * - `publicScan` finds what may not go public, or can't tell.
 *
 * The same stack on the same `main` gives the same twin.  Making it writes
 * commits no ref names, and nothing else.
 */
export const publicTwin = (
  cwd: string,
  { next, stack, record, queue, main }: Stack,
  pattern = PRIVATE_PATTERN_FILE,
): Twin => {
  if (git(["rev-list", "-1", stack, `^${queue}`], cwd) !== "")
    return { refused: `the landing queue doesn't hold ${short(stack)}` };
  const base = git(["merge-base", next, stack], cwd).trim();
  const range = `${base}..${stack}`;
  const commits = lines(git(["rev-list", "--reverse", range], cwd));
  if (commits.length === 0) return { refused: `next already holds ${short(stack)}` };
  if (commits.length > MOST)
    return { refused: `${short(stack)} is ${commits.length} commits, over ${MOST}` };
  const why = unfit(cwd, stack, record);
  if (why !== undefined) return { refused: why };
  if (git(["rev-list", "--merges", range], cwd) !== "")
    return { refused: `${short(stack)} holds a merge` };
  if (git(["log", "--format=%h", range, "--", ":/.github"], cwd) !== "")
    return { refused: `${short(stack)} changes .github/, which only our own machines test` };
  const known = people(cwd, main);
  const strangers = [...people(cwd, range)].filter((p) => !known.has(p));
  if (strangers.length > 0) return { refused: `main names no ${strangers.join(", ")}` };
  const tree = git(["rev-parse", `${base}^{tree}`], cwd).trim();
  const onto = lines(git(["log", "--first-parent", "--format=%H %T", main], cwd))
    .find((l) => l.endsWith(` ${tree}`))
    ?.split(" ")[0];
  if (onto === undefined)
    return { refused: `GitHub's main has no commit like ${short(base)}, which the stack is on` };
  let tip = onto;
  for (const c of commits) {
    const [an, ae, ad, cn, ce, cd] = git(
      ["show", "-s", "--date=raw", "--format=%an%x00%ae%x00%ad%x00%cn%x00%ce%x00%cd", c],
      cwd,
    )
      .trimEnd()
      .split("\0");
    tip = git(["commit-tree", `${c}^{tree}`, "-p", tip, "-m", messageOf(cwd, c)], cwd, {
      ...process.env,
      GIT_AUTHOR_NAME: an,
      GIT_AUTHOR_EMAIL: ae,
      GIT_AUTHOR_DATE: ad,
      GIT_COMMITTER_NAME: cn,
      GIT_COMMITTER_EMAIL: ce,
      GIT_COMMITTER_DATE: cd,
    }).trim();
  }
  const count = (...revs: ReadonlyArray<string>) =>
    git(["rev-list", "--count", ...revs], cwd).trim();
  if (count(tip) !== count(tip, `^${next}`))
    return { refused: "the twin shares a commit with next: that main isn't GitHub's" };
  const sent = Number(count(tip, `^${main}`));
  if (sent !== commits.length)
    return { refused: `a push would send ${sent} commits, for a stack of ${commits.length}` };
  if (!gitOk(["diff", "--quiet", stack, tip], cwd))
    throw new Error(`the twin ${tip} isn't ${stack}'s tree`);
  const scan = publicScan(cwd, onto, tip, pattern);
  if ("unchecked" in scan) return { refused: scan.unchecked };
  if (scan.hits.length > 0) return { refused: `it may not go public:\n${scan.hits.join("\n")}` };
  return { tip, onto, commits: commits.length };
};
