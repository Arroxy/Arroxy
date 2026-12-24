import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { publicTwin, type Stack } from "./public-twin.ts";

/** A branch in the queue's record of a stack: its commits as it joined. */
type Branch = Omit<Stack["record"]["entries"][number], "id">;

let dir: string | undefined;
afterEach(() => {
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

/**
 * A repository whose `next` and `main` hold the same two trees under other
 * hashes, as GitHub's `main` and the home server's `next` do, and a pattern
 * file that names one private host.
 */
const repo = () => {
  dir = mkdtempSync(join(tmpdir(), "public-twin-"));
  const root = dir;
  // Each commit a day after the one before, long past, so a time taken from
  // the clock shows.
  let day = 0;
  // Its author and its committer apart, so one taken for the other shows too.
  const by = { GIT_AUTHOR_EMAIL: "jo@example.com", GIT_COMMITTER_EMAIL: "vi@example.com" };
  const git = (...args: ReadonlyArray<string>) => {
    const at = `${1_600_000_000 + day * 86_400} +0200`;
    if (args[0] === "commit" || args[0] === "merge") day += 1;
    return execFileSync("git", ["-C", root, ...args], {
      encoding: "utf8",
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "Jo",
        GIT_COMMITTER_NAME: "Vi",
        ...by,
        GIT_AUTHOR_DATE: at,
        GIT_COMMITTER_DATE: at.replace("+0200", "+0300"),
      },
    }).trimEnd();
  };
  git("init", "-q", "-b", "next");
  /** A commit with `message` as it is; `commit` adds the review a branch needs. */
  const bare = (file: string, text: string, message: string) => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
    git("add", file);
    git("commit", "-q", "-m", message);
    return git("rev-parse", "HEAD");
  };
  const commit = (file: string, text: string, message: string) =>
    bare(file, text, `${message}\n\nReviewed: a fresh review found nothing.`);
  commit("a.txt", "one\n", "feat: one");
  const older = git("rev-parse", "HEAD^{tree}");
  const next = commit("a.txt", "two\n", "feat: two");
  const first = git("commit-tree", older, "-m", "feat: one");
  const main = git("commit-tree", `${next}^{tree}`, "-p", first, "-m", "feat: two");
  writeFileSync(join(root, "pattern"), "home-box\\.lan\n");
  /** The twin of `stack`, built of `branches`: of one, all its commits, unless given. */
  const twin = (
    stack: string,
    on = main,
    queue = stack,
    branches: ReadonlyArray<Branch> = [{ branch: "feat/all", base: next, vetted: stack }],
    { next: at = next, ids = branches.map((_, id) => id) } = {},
  ) => {
    const record = {
      stacks: [{ sha: stack, ids }],
      entries: branches.map((b, id) => ({ ...b, id })),
    };
    return publicTwin(root, { next: at, stack, record, queue, main: on }, join(root, "pattern"));
  };
  /** Commit `c` made again on HEAD with its author, dates and message, as the queue replays it. */
  const copy = (c: string) => {
    const [ad, cd] = git("show", "-s", "--date=raw", "--format=%ad%x00%cd", c).split("\0");
    git("cherry-pick", "--no-commit", c);
    execFileSync("git", ["-C", root, "commit", "-q", "-C", c], {
      env: {
        ...process.env,
        GIT_COMMITTER_NAME: "Vi",
        GIT_COMMITTER_EMAIL: by.GIT_COMMITTER_EMAIL,
        GIT_COMMITTER_DATE: cd,
        GIT_AUTHOR_DATE: ad,
      },
    });
    return git("rev-parse", "HEAD");
  };
  return { git, bare, commit, copy, by, next, main, first, twin };
};

describe("a stack's twin for GitHub", () => {
  it("holds each of the stack's commits in order on main's own commit, with the same files, message, author and dates, and is the same twin each time", () => {
    const r = repo();
    r.commit("b.txt", "b\n", "feat: b\n\nWhy b,\n  with a second line.");
    const stack = r.commit("a.txt", "three\n", "fix: a");
    const twin = r.twin(stack);
    if ("refused" in twin) throw new Error(twin.refused);
    const log = (range: string) => r.git("log", "--format=%T%n%an <%ae> %ad %cn %cd%n%B", range);
    expect(twin).toMatchObject({ onto: r.main, commits: 2 });
    expect(log(`${r.main}..${twin.tip}`)).toBe(log(`${r.next}..${stack}`));
    expect(r.git("merge-base", r.main, twin.tip)).toBe(r.main);
    expect(r.twin(stack)).toEqual(twin);
  });

  it("is refused when a commit of the stack names a private host, though a later one takes it out", () => {
    const r = repo();
    r.commit("b.txt", "see home-box.lan\n", "feat: b");
    const stack = r.commit("b.txt", "see the site\n", "fix: b");
    expect(r.twin(stack)).toEqual({ refused: expect.stringContaining("b.txt: home-box.lan") });
  });

  it("stands on the commit of main the stack was built on, though main has gone on since", () => {
    const r = repo();
    const stack = r.commit("b.txt", "b\n", "feat: b");
    r.git("checkout", "-q", "--detach", r.main);
    const ahead = r.commit("c.txt", "c\n", "feat: c");
    expect(r.twin(stack, ahead)).toMatchObject({ onto: r.main, commits: 1 });
  });

  // Seen in a trial: with `next` taken for GitHub's main the twin was the
  // stack itself, and a push would have sent the whole private history.
  it("is refused when main is next's own history, whose push would publish it whole", () => {
    const r = repo();
    const stack = r.commit("b.txt", "b\n", "feat: b");
    expect(r.twin(stack, r.next)).toEqual({ refused: expect.stringContaining("isn't GitHub's") });
  });

  it.each([
    ["the landing queue doesn't hold", "doesn't hold", (r) => [r.commit("b", "b", "b"), r.next]],
    ["next already holds", "already holds", (r) => [r.next]],
    ["changes a workflow", "changes .github/", (r) => [r.commit(".github/a.yml", "b", "b")]],
    [
      "holds a commit whose author main doesn't name",
      "names no Jo <jo@home>",
      (r) => {
        r.by.GIT_AUTHOR_EMAIL = "jo@home";
        return [r.commit("b", "b", "b")];
      },
    ],
    [
      "holds a commit whose committer main doesn't name",
      "names no Vi <vi@home>",
      (r) => {
        r.by.GIT_COMMITTER_EMAIL = "vi@home";
        return [r.commit("b", "b", "b")];
      },
    ],
    [
      "holds a merge",
      "holds a merge",
      (r) => {
        const stack = r.commit("b", "b", "b");
        r.git("checkout", "-q", "-b", "side", r.next);
        r.commit("c", "c", "c");
        r.git("merge", "-q", "--no-edit", stack);
        return [r.git("rev-parse", "HEAD")];
      },
    ],
    [
      "has more commits than a group ever does",
      "is 101 commits",
      (r) => {
        // In one git process: a hundred would take seconds.
        const commits = Array.from(
          { length: 101 },
          (_, i) => `commit refs/heads/long\ncommitter Vi <vi@example.com> ${i} +0000\ndata 1\nb\n`,
        );
        execFileSync("git", ["-C", dir!, "fast-import", "--quiet"], {
          input: `reset refs/heads/long\nfrom ${r.next}\n\n${commits.join("")}`,
        });
        return [r.git("rev-parse", "long")];
      },
    ],
  ] as ReadonlyArray<[string, string, (r: ReturnType<typeof repo>) => readonly [string, string?]]>)(
    "is refused for a stack that %s",
    (_, why, made) => {
      const r = repo();
      const [stack, queue] = made(r);
      expect(r.twin(stack, r.main, queue)).toEqual({ refused: expect.stringContaining(why) });
    },
  );

  it("is refused when one of its branches changes code unreviewed, though the others are reviewed; one of docs and tests alone needs no review", () => {
    const r = repo();
    const parent = r.commit("b.ts", "b\n", "feat: b");
    r.bare("docs/b.md", "b\n", "docs: b");
    const docs = r.bare("b.test.ts", "b\n", "test: b");
    const reviewed = [
      { branch: "feat/b", base: r.next, vetted: parent },
      { branch: "docs/b", base: r.next, after: "feat/b", on: parent, vetted: docs },
    ];
    expect(r.twin(docs, r.main, docs, reviewed)).toMatchObject({ commits: 3 });
    const code = r.bare("c.ts", "c\n", "feat: c");
    const child = { branch: "feat/c", base: r.next, after: "docs/b", vetted: code };
    const last = r.commit("d.ts", "d\n", "feat: d");
    const d = { branch: "feat/d", base: code, vetted: last };
    expect(r.twin(last, r.main, last, [...reviewed, { ...child, on: docs }, d])).toEqual({
      refused: "feat/c changes code unreviewed",
    });
    // Whose commits begin where isn't on record: the review among them is its parent's.
    expect(r.twin(last, r.main, last, [...reviewed, child, d])).toEqual({
      refused: "feat/c changes code unreviewed",
    });
    expect(r.twin(docs, r.main, docs, [])).toEqual({
      refused: expect.stringContaining("doesn't say which branches"),
    });
  });

  // Replayed, a branch can lose the commit that carries its review, or gain
  // its parent's.
  it("judges a branch by its commits as it joined, not as the stack holds them", () => {
    const r = repo();
    const joined = r.commit("b.ts", "b\n", "feat: b");
    r.git("checkout", "-q", "--detach", r.next);
    const lost = r.bare("b.ts", "b\n", "feat: b");
    const branch = { branch: "feat/b", base: r.next };
    expect(r.twin(lost, r.main, lost, [{ ...branch, vetted: joined }])).toMatchObject({
      commits: 1,
    });
    expect(r.twin(joined, r.main, joined, [{ ...branch, vetted: lost }])).toEqual({
      refused: "feat/b changes code unreviewed",
    });
  });

  // The queue's record then holds the new parent commit beside the branch's
  // old one, whose commits since the two parted include the old parent's.
  it("doesn't take a rewritten parent's review for its child's", () => {
    const r = repo();
    const parent = r.commit("b.ts", "b\n", "feat: b");
    const child = r.bare("c.ts", "c\n", "feat: c");
    r.git("checkout", "-q", "--detach", r.next);
    const anew = r.commit("b.ts", "b, better\n", "feat: b");
    expect(
      r.twin(child, r.main, child, [
        { branch: "feat/b", base: r.next, vetted: parent },
        { branch: "feat/c", base: r.next, after: "feat/b", on: anew, vetted: child },
      ]),
    ).toEqual({ refused: "feat/c has joined again since, on another commit" });
  });

  // The queue then records no commit of the parent.
  it("takes a branch built beside the parent it waits behind when it is reviewed itself, and refuses it for a parent that isn't", () => {
    const r = repo();
    const on = (start: string) => r.git("checkout", "-q", "--detach", start);
    const beside = { branch: "feat/c", base: r.next, after: "feat/b" };
    const judged = (parent: string, child: string) => {
      on(parent);
      r.git("cherry-pick", `${r.next}..${child}`);
      const stack = r.git("rev-parse", "HEAD");
      return r.twin(stack, r.main, stack, [
        { branch: "feat/b", base: r.next, vetted: parent },
        { ...beside, vetted: child },
      ]);
    };
    const parent = r.commit("b.ts", "b\n", "feat: b");
    on(r.next);
    const unreviewedParent = r.bare("b.ts", "b\n", "feat: b");
    on(r.next);
    const unreviewed = r.bare("c.ts", "c\n", "feat: c");
    on(r.next);
    r.bare("c.ts", "c\n", "feat: c");
    r.commit("d.ts", "d\n", "feat: d");
    const reviewed = r.bare("d.test.ts", "d\n", "test: d");

    expect(judged(parent, reviewed)).toMatchObject({ commits: 4 });
    expect(judged(parent, unreviewed)).toEqual({ refused: "feat/c changes code unreviewed" });
    expect(judged(unreviewedParent, reviewed)).toEqual({
      refused: "feat/b changes code unreviewed",
    });
  });

  // The child was built on the parent's newer commit, which lands with the
  // child's own and which no entry of the parent is judged by.
  it("is refused when a branch holds a commit of its parent newer than the one the parent landed", () => {
    const r = repo();
    const older = r.commit("b.ts", "b\n", "feat: b");
    const newer = r.bare("b2.ts", "b2\n", "feat: b, more");
    const child = r.commit("c.ts", "c\n", "feat: c");
    const parent = (vetted: string) => ({ branch: "feat/b", base: r.next, vetted });
    const c = { branch: "feat/c", base: r.next, after: "feat/b", on: newer, vetted: child };
    expect(r.twin(child, r.main, child, [parent(older), c])).toEqual({
      refused: "feat/c holds commits of feat/b that no entry of feat/b does",
    });
    expect(r.twin(child, r.main, child, [parent(newer), c])).toMatchObject({ commits: 3 });
  });

  it("doesn't take a branch's review for one built on it that joined without saying so, whether the first is in the stack, there at an older or a newer commit, out of it, or landed after a rebase", () => {
    const r = repo();
    const first = r.commit("b.ts", "b\n", "feat: b");
    const parent = r.bare("b2.ts", "b2\n", "feat: b, more");
    const child = r.bare("c.ts", "c\n", "feat: c");
    const b = { branch: "feat/b", base: r.next, vetted: parent };
    const c = { branch: "feat/c", base: r.next, vetted: child };
    const unreviewed = { refused: "feat/c changes code unreviewed" };
    expect(r.twin(child, r.main, child, [b, c])).toEqual(unreviewed);
    expect(r.twin(child, r.main, child, [b, c], { ids: [1] })).toEqual(unreviewed);
    const older = { ...b, vetted: first, newer: { vetted: parent, base: r.next } };
    expect(r.twin(child, r.main, child, [older, c])).toEqual(unreviewed);
    // A commit of the record that isn't here may be the one the branch holds.
    const gone = { ...b, vetted: "1".repeat(40) };
    expect(r.twin(child, r.main, child, [gone, c], { ids: [1] })).toEqual(unreviewed);

    r.git("checkout", "-q", "--detach", parent);
    const newer = r.commit("b3.ts", "b3\n", "feat: b, and more");
    const both = r.copy(child);
    expect(r.twin(both, r.main, both, [{ ...b, vetted: newer }, c])).toEqual(unreviewed);

    r.git("checkout", "-q", "--detach", r.next);
    r.git("cherry-pick", first, parent);
    const next = r.git("rev-parse", "HEAD");
    const main = r.git("commit-tree", `${next}^{tree}`, "-p", r.main, "-m", "feat: b");
    const alone = r.copy(child);
    expect(r.twin(alone, main, alone, [c], { next })).toEqual(unreviewed);
  });

  // The child's reviewer may have read its own commit alone.
  it("is refused when a reviewed branch holds commits of one that left the queue unreviewed, until that one joins again reviewed", () => {
    const r = repo();
    const parent = r.bare("b.ts", "b\n", "feat: b");
    const child = r.commit("c.ts", "c\n", "feat: c");
    const outcome = { kind: "withdrawn", at: 0, by: "request" } as const;
    const b = { branch: "feat/b", base: r.next, vetted: parent, outcome };
    const c = { branch: "feat/c", base: r.next, vetted: child };
    expect(r.twin(child, r.main, child, [b, c], { ids: [1] })).toEqual({
      refused: "feat/c holds commits of feat/b, which changes code unreviewed",
    });
    r.git("checkout", "-q", "--detach", parent);
    const again = { ...c, branch: "feat/b", vetted: r.commit("b.ts", "b2\n", "fix: b") };
    expect(r.twin(child, r.main, child, [b, c, again], { ids: [1] })).toMatchObject({
      commits: 2,
    });
  });

  it("is refused once one of its branches has left the queue without landing", () => {
    const r = repo();
    const vetted = r.commit("b.ts", "b\n", "feat: b");
    const b = { branch: "feat/b", base: r.next, vetted };
    const red = {
      kind: "ejected",
      at: 0,
      sha: vetted,
      link: "",
      failures: [],
      flake: false,
    } as const;
    expect(r.twin(vetted, r.main, vetted, [{ ...b, outcome: red }])).toEqual({
      refused: "feat/b left the queue without landing",
    });
  });

  it("is refused while GitHub's main hasn't the commit the stack is built on", () => {
    const r = repo();
    const stack = r.commit("b.txt", "b\n", "feat: b");
    expect(r.twin(stack, r.first)).toEqual({ refused: expect.stringContaining("no commit like") });
  });
});
