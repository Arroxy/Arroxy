// The landing queue's commits as GitHub may hold them, so its machines can test
// a stack before it lands, and its `main` can follow `next`.  GitHub's `main`
// has `next`'s commits under other hashes: each commit's tree, message and
// author, in a history of its own that shares no commit with `next`'s.  A
// twin is the home server's commits made again that way.
//
// It stands on the newest commit of `main` whose files `next` has had, however
// far back in `next` that is, and takes along whatever landed since.  So a landing never
// keeps the next stack from GitHub, but for one that may not go public yet
// (`heldBack`).
//
// Everything here is local: hosted-check.ts pushes.

import { git, gitOk } from "../git.ts";
import { commitsOf, lacksReview } from "../land.ts";
import { newLinks } from "./added-links.ts";
import { NOT_PUBLIC_FILE, notPublic } from "./not-public.ts";
import { PRIVATE_PATTERN_FILE, publicScan } from "./public-scan.ts";
import type { Entry, Landing, Stack as Recorded } from "./store.ts";

/**
 * Why there is no twin to push, the first that holds.  `private`: it holds what
 * may not go public now.  `behind`: nothing was found
 * against it, but it can't go out now: what landed before it may not, or the
 * check itself failed.  `refused`: it may go public, but GitHub doesn't test
 * it: a stack too long, a merge, an unreviewed branch.
 */
export interface Refusal {
  readonly why: "private" | "behind" | "refused";
  readonly refused: string;
}

/** The twin's tip, the commit of `main` it stands on and how many commits a push sends. */
export type Twin =
  | { readonly tip: string; readonly onto: string; readonly commits: number }
  | Refusal;

/** The landing queue's record of its stacks, their branches and `next`'s moves (store.ts, `State`). */
export interface QueueRecord {
  readonly stacks: ReadonlyArray<Pick<Recorded, "sha" | "ids">>;
  readonly entries: ReadonlyArray<
    Pick<
      Entry,
      | "id"
      | "branch"
      | "base"
      | "vetted"
      | "after"
      | "on"
      | "newer"
      | "outcome"
      | "links"
      | "notPublic"
    >
  >;
  readonly landings?: ReadonlyArray<Landing>;
}

/** The commits a twin is made from and for, all in one repository. */
export interface Stack {
  readonly next: string;
  readonly stack: string;
  readonly record: QueueRecord;
  /** What the landing queue tests now. */
  readonly queue: string;
  /** GitHub's `main`. */
  readonly main: string;
}

/** The most commits of its own, counted from `next`, a stack may have for GitHub to test it. */
export const STACK_MOST = 100;

/** The lists outside the repository that say what may not go public. */
export interface PrivateFiles {
  /** public-scan.ts's. */
  readonly pattern: string;
  /** not-public.ts's. */
  readonly notPublic: string;
}

const PRIVATE_FILES: PrivateFiles = { pattern: PRIVATE_PATTERN_FILE, notPublic: NOT_PUBLIC_FILE };

const held = (refused: string): Refusal => ({ why: "private", refused });
const behind = (refused: string): Refusal => ({ why: "behind", refused });
const untested = (refused: string): Refusal => ({ why: "refused", refused });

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

/** Each commit of `base..tip` by what a rebase keeps of it (land.ts, `commitsOf`). */
const worksOf = (cwd: string, base: string, tip: string): ReadonlyArray<string> =>
  commitsOf(cwd, `${base}..${tip}`).map((c) => c.work);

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
): Refusal | undefined => {
  const within = (a: string, b: string) => gitOk(["merge-base", "--is-ancestor", a, b], cwd);
  const unknown = `the queue's record doesn't say which branches ${short(stack)} holds`;
  const ids = record.stacks.find((s) => s.sha === stack)?.ids ?? [];
  if (ids.length === 0) return held(unknown);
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
  // The first branch that is only `refused`: a later one may be `private`.
  let first: Refusal | undefined;
  for (const id of ids) {
    const e = record.entries.find((x) => x.id === id);
    if (e === undefined) return held(unknown);
    const from = e.on ?? e.base;
    if (e.outcome !== undefined && e.outcome.kind !== "landed")
      return held(`${e.branch} left the queue without landing`);
    // Joined again on a rewritten parent, it keeps the old commit until this
    // stack is through, whose range from the new one takes in the old parent's.
    if (!within(from, e.vetted))
      return held(`${e.branch} has joined again since, on another commit`);
    // The parent's commit it was built on is judged with the parent's entry,
    // unless the parent landed at an older one: then no entry holds it.
    if (
      e.on !== undefined &&
      !record.entries.some((p) => p.branch === e.after && judged(p) && within(from, p.vetted))
    )
      first ??= untested(
        `${e.branch} holds commits of ${e.after} that no entry of ${e.after} does`,
      );
    const own = { branch: e.branch, tip: e.vetted, from, after: e.after, on: e.on };
    if (unreviewed(own)) first ??= untested(`${e.branch} changes code unreviewed`);
    const parent = unreviewedParent(own);
    if (parent !== undefined)
      first ??= untested(`${e.branch} holds commits of ${parent}, which changes code unreviewed`);
  }
  return first;
};

/**
 * Why what landed from `start` to `base`, both on `next`, may not go public
 * yet: one of its landings is recorded as held, or has no record.
 */
const heldBack = (
  cwd: string,
  start: string,
  base: string,
  landings: ReadonlyArray<Landing> = [],
): Refusal | undefined => {
  for (let at = base; !gitOk(["merge-base", "--is-ancestor", at, start], cwd);) {
    const l = landings.findLast((x) => x.next === at);
    if (l !== undefined && "held" in l)
      return behind(`what landed as ${short(at)} may not go public yet: ${l.held}`);
    // One another version wrote may say neither, or not lead back from here.
    if (
      l?.open !== true ||
      l.from === at ||
      !gitOk(["merge-base", "--is-ancestor", l.from, at], cwd)
    )
      return behind(`no record says whether what landed as ${short(at)} may go public`);
    at = l.from;
  }
  return undefined;
};

/**
 * `onto`, the newest commit of `main` whose files `next` has had by `base`,
 * and `start`, the newest commit of `next` with those files.  `main`'s side
 * decides: a revert gives `next` the files of an older commit again, and a
 * twin on that one would not follow `main`.
 */
const startOf = (cwd: string, base: string, main: string) => {
  const trees = (rev: string) =>
    lines(git(["log", "--first-parent", "--format=%T %H", rev], cwd)).map(
      (l) => l.split(" ") as [string, string],
    );
  const there = new Map(trees(base).toReversed());
  for (const [tree, onto] of trees(main)) {
    const start = there.get(tree);
    if (start !== undefined) return { start, onto };
  }
  return undefined;
};

/** Commits `range` made again on `onto`, each with its files, message, people and dates; answers the last. */
const replayed = (cwd: string, range: string, onto: string): string => {
  let tip = onto;
  for (const c of lines(git(["rev-list", "--reverse", range], cwd))) {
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
  return tip;
};

/** What `contentOf` judges the commits by, beside themselves. */
interface By {
  readonly main: string;
  readonly record: QueueRecord;
  readonly files: PrivateFiles;
}

/** Why what the commits `base..tip` hold may not go public, if it may not, but for what `scanOf` finds. */
const contentOf = (
  cwd: string,
  base: string,
  tip: string,
  { main, record, files }: By,
): string | undefined => {
  const listed = notPublic(cwd, { base, tip, main }, files.notPublic);
  if (listed !== undefined) return `it may not go public yet: ${listed}`;
  const range = `${base}..${tip}`;
  if (git(["log", "--format=%h", range, "--", ":/.github"], cwd) !== "")
    return `${short(tip)} changes .github/, which only our own machines test`;
  const known = people(cwd, main);
  const strangers = [...people(cwd, range)].filter((p) => !known.has(p));
  if (strangers.length > 0) return `main names no ${strangers.join(", ")}`;
  const answered = new Set([
    ...record.entries.flatMap((e) => (e.links ?? []).map((l) => l.link)),
    ...(record.landings ?? []).flatMap((l) => l.links ?? []),
  ]);
  const link = newLinks(cwd, base, tip).find((l) => l.never === true || !answered.has(l.link));
  if (link !== undefined)
    return link.never === true
      ? `${link.link} (${link.where}) is someone's own post or page`
      : `no one answered for ${link.link} (${link.where})`;
  return undefined;
};

/** What `publicScan` finds in `base..tip`, if anything; throws when it can't tell.  A message may cite a commit `base` has. */
const scanOf = (cwd: string, base: string, tip: string, files: PrivateFiles) => {
  const scan = publicScan(cwd, base, tip, files.pattern);
  if ("unchecked" in scan) throw new Error(scan.unchecked);
  return scan.hits.length === 0 ? undefined : `it may not go public:\n${scan.hits.join("\n")}`;
};

/**
 * The twin of `tip`, which stands on `base` of `next` or is it.  The commits
 * of its own are checked first, then all a push would send, those of `next`
 * that `main` lacks among them, as it would be sent: home may have landed a
 * stack this never checked.  Never `refused`.
 */
const twinOf = (
  cwd: string,
  {
    next,
    main,
    base,
    tip: of,
    record,
  }: Omit<Stack, "queue" | "stack"> & Readonly<Record<"base" | "tip", string>>,
  files: PrivateFiles,
): Twin => {
  const by: By = { main, record, files };
  const from = startOf(cwd, base, main);
  /** Nothing landed since: all a push would send is its own. */
  const alone = from?.start === base;
  const own = contentOf(cwd, base, of, by) ?? (alone ? undefined : scanOf(cwd, base, of, files));
  if (own !== undefined) return held(own);
  if (from === undefined) return behind(`GitHub's main has no commit like any of next's`);
  const { start, onto } = from;
  const back = heldBack(cwd, start, base, record.landings);
  if (back !== undefined) return back;
  if (git(["rev-list", "--merges", `${start}..${base}`], cwd) !== "")
    return behind(`a merge landed between ${short(start)} and ${short(base)}`);
  const landed = (why: string) => behind(`with what landed since ${short(start)}, ${why}`);
  const all = alone ? undefined : contentOf(cwd, start, of, by);
  if (all !== undefined) return landed(all);
  const range = `${start}..${of}`;
  const tip = replayed(cwd, range, onto);
  const count = (...revs: ReadonlyArray<string>) =>
    Number(git(["rev-list", "--count", ...revs], cwd).trim());
  if (count(tip) !== count(tip, `^${next}`))
    return behind("the twin shares a commit with next: that main isn't GitHub's");
  const commits = count(range);
  const sent = count(tip, `^${main}`);
  if (sent !== commits)
    return behind(`a push would send ${sent} commits, for the ${commits} after ${short(start)}`);
  if (!gitOk(["diff", "--quiet", of, tip], cwd))
    throw new Error(`the twin ${tip} isn't ${of}'s tree`);
  // Only here do the messages cite the commits `main` has, not `next`'s.
  const scan = scanOf(cwd, onto, tip, files);
  if (scan !== undefined) return alone ? held(scan) : landed(scan);
  return { tip, onto, commits };
};

/**
 * Why one of `own` may not go public yet: its own mark, or that of another
 * branch on record whose commits it holds, wherever that one is by now.
 */
const markedIn = (
  cwd: string,
  own: QueueRecord["entries"],
  entries: QueueRecord["entries"],
): Refusal | undefined => {
  const marks = entries.flatMap((e) =>
    e.notPublic === undefined
      ? []
      : [
          {
            e,
            works: [
              e,
              ...(e.newer === undefined || e.newer.public === true ? [] : [e.newer]),
            ].flatMap((at) => worksOf(cwd, e.on ?? at.base, at.vetted)),
          },
        ],
  );
  if (marks.length === 0) return undefined;
  for (const e of own) {
    // From where it left `next`, so a parent's commits count too.
    const mine = new Set(worksOf(cwd, e.base, e.vetted));
    const m = marks.find((x) => x.e.id === e.id || x.works.some((w) => mine.has(w)))?.e;
    if (m !== undefined)
      return held(
        `${m.branch}${m.branch === e.branch ? "" : `, whose commits ${e.branch} holds,`} may not go public yet: ${m.notPublic}`,
      );
  }
  return undefined;
};

/**
 * The record of `next`'s move to stack `st`'s tip, `entries` being all on
 * record: held back from the public when one it landed is marked or holds a
 * marked one's commits, when `found` says what GitHub's check found, or when
 * that can't be told.
 */
export const landingOf = (
  cwd: string,
  st: Pick<Recorded, "sha" | "ids">,
  entries: ReadonlyArray<Entry>,
  { from, at, found }: { from: string; at: number; found: string | undefined },
): Landing => {
  const own = entries.filter((e) => st.ids.includes(e.id));
  const links = own.flatMap((e) => (e.links ?? []).map((l) => l.link));
  let why = found;
  try {
    why ??= markedIn(cwd, own, entries)?.refused;
  } catch (e) {
    why = `whether it may go public couldn't be told: ${(e as Error).message.trim()}`;
  }
  return {
    from,
    next: st.sha,
    at,
    ...(links.length === 0 ? {} : { links: [...new Set(links)] }),
    ...(why === undefined ? { open: true } : { held: why }),
  };
};

/**
 * What `check` answers, or `behind` when it throws: a check that can't run lets
 * nothing out.  It holds nothing back for good either, since the next stack's
 * check reads again whatever landed, by lists that know no less: an entry that
 * can no longer be looked for fails that check too (not-public.ts).
 */
const orHeld = (check: () => Twin): Twin => {
  try {
    return check();
  } catch (e) {
    return behind(`the check of what may go public failed: ${(e as Error).message.trim()}`);
  }
};

/**
 * The twin of `stack`, a stack built on `next`.  It is `private` when
 * - one of its branches joined as not public yet, or holds commits of one on
 *   record that did;
 * - it adds a link no one answered for at a join, or one to someone's own post
 *   (added-links.ts);
 * - it is or carries what is listed as not public yet (not-public.ts);
 * - a commit changes `.github/`: a branch's own workflows run with the rights
 *   they ask for themselves;
 * - a commit's author or committer is no one `main` already names;
 * - `publicScan` finds what may not go public;
 * - `queue` doesn't hold the stack, or one of its branches has left the queue
 *   without landing or joined it again on a parent made anew: work in progress
 *   is no one's to publish.
 *
 * Else it is `behind` when
 * - any of this can't be told;
 * - what landed since the commit of `next` it starts at is recorded as held
 *   back, isn't on record, holds a merge, or is any of the above;
 * - the twin shares a commit with `next`: `main` wasn't GitHub's, and a push
 *   would publish the private history whole;
 * - a push would send other commits than those.
 *
 * Else it is `refused` when
 * - it has more than `STACK_MOST` commits of its own, holds a merge, or is on
 *   `next` already;
 * - one of its branches changes more than docs and tests with no `Reviewed:`
 *   line of its own, as `pnpm land --unreviewed` lets it join, or holds a
 *   parent's commit that no entry is judged by, or an unreviewed branch's,
 *   such as a parent's that was thrown out.
 *
 * Only `private` holds the stack's landing back too (`landingOf`, `found`), and
 * with it every stack after it until `main` is past it.  The same stack on
 * the same `main` gives the same twin.  Making it writes commits no ref names,
 * and nothing else.
 */
export const publicTwin = (
  cwd: string,
  { next, stack, record, queue, main }: Stack,
  files: PrivateFiles = PRIVATE_FILES,
): Twin =>
  orHeld(() => {
    if (git(["rev-list", "-1", stack, `^${queue}`], cwd) !== "")
      return held(`the landing queue doesn't hold ${short(stack)}`);
    const base = git(["merge-base", next, stack], cwd).trim();
    if (base === stack) return untested(`next already holds ${short(stack)}`);
    const ids = record.stacks.find((s) => s.sha === stack)?.ids ?? [];
    const own = record.entries.filter((e) => ids.includes(e.id));
    const marked = markedIn(cwd, own, record.entries);
    if (marked !== undefined) return marked;
    const why = unfit(cwd, { stack, record }, base);
    if (why?.why === "private") return why;
    const twin = twinOf(cwd, { next, main, base, tip: stack, record }, files);
    if ("refused" in twin) return twin;
    const commits = Number(git(["rev-list", "--count", `${base}..${stack}`], cwd).trim());
    if (commits > STACK_MOST)
      return untested(`${short(stack)} is ${commits} commits, over ${STACK_MOST}`);
    if (git(["rev-list", "--merges", `${base}..${stack}`], cwd) !== "")
      return untested(`${short(stack)} holds a merge`);
    return why ?? twin;
  });

/**
 * The twin of `next`'s own tip, for `main` to move to; `commits` is 0 when it
 * is there.  `behind` for what holds back any landed commit (`publicTwin`), and
 * when `main` has files `next` never had, which no twin of `next` follows.
 */
export const nextTwin = (
  cwd: string,
  { next, main, record }: Pick<Stack, "next" | "main" | "record">,
  files: PrivateFiles = PRIVATE_FILES,
): Twin =>
  orHeld(() => {
    const twin = twinOf(cwd, { next, main, base: next, tip: next, record }, files);
    return "refused" in twin || twin.onto === main
      ? twin
      : behind(`GitHub's main ${short(main)} has files next never had`);
  });
