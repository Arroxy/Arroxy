// A landing stack as GitHub may hold it, so its machines can test it before
// it lands.  GitHub's `main` has `next`'s commits under other hashes: each
// commit's tree, message and author, in a history of its own that shares no
// commit with `next`'s.  A stack's twin is its commits made again that way,
// on the commit of `main` that stands for the one the stack was built on.
//
// Everything here is local: hosted-check.ts pushes.

import { git, gitOk } from "../git.ts";
import { commitsOf, lacksReview } from "../land.ts";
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
      Pick<Entry, "id" | "branch" | "base" | "vetted" | "after" | "on" | "newer" | "outcome">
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
 * or a parent's reviewed one be made again among a child's.  `base`: the
 * commit of `next` the stack is built on.
 */
const unfit = (
  cwd: string,
  { stack, record }: Pick<Stack, "stack" | "record">,
  base: string,
): string | undefined => {
  const within = (a: string, b: string) => gitOk(["merge-base", "--is-ancestor", a, b], cwd);
  const unknown = `the queue's record doesn't say which branches ${short(stack)} holds`;
  const ids = record.stacks.find((s) => s.sha === stack)?.ids ?? [];
  if (ids.length === 0) return unknown;
  /** Whether `p` is in the stack, where it is judged itself, or on `next` already. */
  const judged = (p: (typeof record.entries)[number]) =>
    ids.includes(p.id) || p.outcome?.kind === "landed" || p.outcome?.kind === "on-next";
  // Every branch on record at each of its commits, to tell whose a branch
  // holds.  One that isn't here to read could be anyone's.
  const tips = record.entries.flatMap((e) =>
    [e, ...(e.newer === undefined ? [] : [e.newer])].map((at) => ({
      branch: e.branch,
      tip: at.vetted,
      // Behind a parent, its own commits start at the one it joined on.
      from: e.on !== undefined && within(e.on, at.vetted) ? e.on : at.base,
      after: e.after,
      on: e.on,
      judged: at === e && judged(e),
    })),
  );
  const here = tips.filter(({ tip }) => gitOk(["cat-file", "-e", `${tip}^{commit}`], cwd));
  const missing = here.length < tips.length;
  const recorded = here.map((t) => ({ ...t, commits: commitsOf(cwd, t.tip, `^${base}`) }));
  type At = Pick<(typeof tips)[number], "branch" | "tip" | "from" | "after" | "on">;
  /** The branches on record that `b` isn't in: those it may hold commits of. */
  const others = (b: At) =>
    recorded.filter((o) => o.branch !== b.branch && !o.commits.some((c) => c.sha === b.tip));
  const unreviewed = (b: At): boolean => {
    const foreign = new Set(others(b).flatMap((o) => o.commits.map((c) => c.work)));
    // Behind a parent, no commit of it on record: built beside it, or on one
    // made anew since.
    const mixed = missing || (b.after !== undefined && b.from !== b.on);
    return lacksReview(cwd, { base: b.from, tip: b.tip, next: base }, { foreign, mixed });
  };
  /**
   * An unreviewed branch out of the stack whose commits `b` holds, if any:
   * `b`'s own review may have read its last commit alone.  A commit passes
   * when that branch also has an entry that holds it and is reviewed or
   * `judged`.  The record can't tell whose a commit two branches share is, so
   * `b` is also refused for an unreviewed branch built on the same parent, or
   * on `b` before it was made anew.
   */
  const unreviewedParent = (b: At): string | undefined => {
    const held = new Set(commitsOf(cwd, `${b.from}..${b.tip}`).map((c) => c.work));
    const holding = others(b).flatMap((o) => {
      const works = commitsOf(cwd, `${o.from}..${o.tip}`).flatMap((c) =>
        held.has(c.work) ? [c.work] : [],
      );
      return works.length === 0 ? [] : [{ ...o, works, fit: o.judged || !unreviewed(o) }];
    });
    return holding.find(
      (o) =>
        !o.fit &&
        o.works.some(
          (w) => !holding.some((x) => x.fit && x.branch === o.branch && x.works.includes(w)),
        ),
    )?.branch;
  };
  for (const id of ids) {
    const e = record.entries.find((x) => x.id === id);
    if (e === undefined) return unknown;
    const from = e.on ?? e.base;
    if (e.outcome !== undefined && e.outcome.kind !== "landed")
      return `${e.branch} left the queue without landing`;
    // Joined again on a rewritten parent, it keeps the old commit until this
    // stack is through, whose range from the new one takes in the old parent's.
    if (!within(from, e.vetted)) return `${e.branch} has joined again since, on another commit`;
    // The parent's commit it was built on is judged with the parent's entry,
    // unless the parent landed at an older one: then no entry holds it.
    if (
      e.on !== undefined &&
      !record.entries.some((p) => p.branch === e.after && judged(p) && within(from, p.vetted))
    )
      return `${e.branch} holds commits of ${e.after} that no entry of ${e.after} does`;
    const own = { branch: e.branch, tip: e.vetted, from, after: e.after, on: e.on };
    if (unreviewed(own)) return `${e.branch} changes code unreviewed`;
    const parent = unreviewedParent(own);
    if (parent !== undefined)
      return `${e.branch} holds commits of ${parent}, which changes code unreviewed`;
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
 *   `Reviewed:` line of its own, as `pnpm land --unreviewed` lets it join, or
 *   holds a parent's commit that no entry is judged by, or an unreviewed
 *   branch's, such as a parent's that was thrown out;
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
  const why = unfit(cwd, { stack, record }, base);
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
