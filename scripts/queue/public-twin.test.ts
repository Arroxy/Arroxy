import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Entry, Landing } from "./store.ts";
import { landingOf, nextTwin, publicTwin, type QueueRecord } from "./public-twin.ts";

/** A branch in the queue's record of a stack: its commits as it joined. */
type Branch = Omit<QueueRecord["entries"][number], "id">;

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
  const files = { pattern: join(root, "pattern"), notPublic: join(root, "not-public") };
  writeFileSync(files.pattern, "home-box\\.lan\n");
  /** Lists what may not go public yet, in place of what was listed. */
  const list = (...entries: ReadonlyArray<string>) =>
    writeFileSync(files.notPublic, `# why\n${entries.join("\n")}\n`);
  list("nothing");
  /** The twin of `stack`, built of `branches`: of one, all its commits, unless given. */
  const twin = (
    stack: string,
    on = main,
    queue = stack,
    branches: ReadonlyArray<Branch> = [{ branch: "feat/all", base: next, vetted: stack }],
    {
      next: at = next,
      ids = branches.map((_, id) => id),
      landings = [],
    }: {
      readonly next?: string;
      readonly ids?: ReadonlyArray<number>;
      readonly landings?: ReadonlyArray<Landing>;
    } = {},
  ) => {
    const record = {
      stacks: [{ sha: stack, ids }],
      entries: branches.map((b, id) => ({ ...b, id })),
      landings,
    };
    return publicTwin(root, { next: at, stack, record, queue, main: on }, files);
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
  /** The twin of `next`'s own tip `at`, for `main` to move to from `on`. */
  const follow = (at: string, landings: ReadonlyArray<Landing>, on = main) =>
    nextTwin(root, { next: at, main: on, record: { stacks: [], entries: [], landings } }, files);
  return { git, list, files, bare, commit, copy, by, next, main, first, twin, follow };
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
    expect(r.twin(stack)).toMatchObject({
      refused: expect.stringContaining("b.txt: home-box.lan"),
    });
  });

  it("is private while it holds a fix listed as not public yet: the commit itself, one built on it, a copy of it under another subject, in parts or in another file, or a message, file name or line that tells of it, though a later commit takes it out, and while the list can't be told", () => {
    const r = repo();
    const may = (stack: string) => "tip" in r.twin(stack);
    const fix =
      "if (host.endsWith('.local')) return refuse(host);\nreturn resolve(host, limits);\n";
    r.git("checkout", "-q", "-b", "held");
    const original = r.commit("src/net.ts", fix, "fix: names of the local network are refused");
    r.git("checkout", "-q", "next");
    const other = r.commit(
      "src/other.ts",
      "export const other = 'nothing of it';\n",
      "feat: other",
    );
    r.git("checkout", "-q", "-b", "copied", other);
    const copied = r.commit("src/net.ts", fix, "chore: tidy up");
    const told = r.commit(
      "src/note.ts",
      "// before this, a page could reach the router\n",
      "docs: why",
    );

    for (const stack of [original, other, copied, told]) expect(may(stack)).toBe(true);
    r.list("fix: names of the local network are refused");
    expect([original, other, copied].map(may)).toEqual([false, true, false]);
    r.list("fix: names of the local network are refused", `cleared ${copied}`);
    expect([original, copied].map(may)).toEqual([false, true]);
    r.list(`commit ${other}`);
    expect([original, other, told].map(may)).toEqual([true, false, false]);
    r.list("words reach the router");
    expect([copied, told].map(may)).toEqual([true, false]);
    const gone = r.commit("src/note.ts", "// nothing to see\n", "docs: shorter");
    const named = r.commit("src/reach the router.ts", "", "feat: an empty file");
    r.git("checkout", "-q", "-b", "said", r.next);
    const said = r.commit("b.txt", "b\n", "feat: b\n\nNo page can reach the router now.");
    expect([gone, named, said].map(may)).toEqual([false, false, false]);

    // Squashed, its title is a line of the message.
    r.list("fix: names of the local network are refused");
    r.git("checkout", "-q", "-b", "squashed", r.next);
    const squash = "feat: both\n\n* fix: names of the local network are refused";
    expect(may(r.commit("b.txt", "b\n", squash))).toBe(false);
    r.git("checkout", "-q", "-b", "parts", r.next);
    const [first = "", second = ""] = fix.split("\n");
    r.commit("src/net.ts", `${first}\n`, "feat: first");
    r.commit("src/net.ts", "\n", "feat: none");
    const parts = r.commit("src/net.ts", `${second}\n`, "feat: second");
    expect(may(parts)).toBe(false);

    // Wrapped, as an editor does; moved to a file of another name.
    const wrapped = "chore: names\n\nrevert: fix: names of the local\nnetwork are refused";
    r.git("checkout", "-q", "-b", "wrapped", r.next);
    expect(may(r.commit("b.txt", "b\n", wrapped))).toBe(false);
    const more = `${fix}export const limits = { names: 4, hosts: 2 };\n`;
    r.git("checkout", "-q", "-b", "limits", r.next);
    r.commit("src/net.ts", more, "fix: limits on names");
    r.list("fix: limits on names");
    r.git("checkout", "-q", "-b", "moved", r.next);
    const moved = r.commit("src/names.ts", more, "feat: names");
    expect(may(moved)).toBe(false);
    r.list("fix: limits on names", `cleared ${moved}`);
    expect(may(moved)).toBe(true);
    r.list("fix: limits on names");
    // Nor once the original is gone, when a copy can't be told any more.
    r.git("branch", "-q", "-D", "limits");
    expect(may(moved)).toBe(false);

    for (const entry of ["commit abc", `commit ${"1".repeat(40)}`, "a hole in names", "word x"]) {
      r.list(entry);
      expect(may(other)).toBe(false);
    }
    r.list();
    expect(may(other)).toBe(false);
    rmSync(r.files.notPublic);
    expect(may(other)).toBe(false);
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
    expect(r.twin(stack, r.next)).toMatchObject({
      refused: expect.stringContaining("isn't GitHub's"),
    });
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
        r.git("merge", "-q", "-m", "merge", stack);
        return [r.git("rev-parse", "HEAD")];
      },
    ],
  ] as ReadonlyArray<[string, string, (r: ReturnType<typeof repo>) => readonly [string, string?]]>)(
    "is refused for a stack that %s",
    (_, said, made) => {
      const r = repo();
      const [stack, queue] = made(r);
      expect(r.twin(stack, r.main, queue)).toEqual({
        // Of these, only these two may go public.
        why: /^(holds a|already)/.test(said) ? "refused" : "private",
        refused: expect.stringContaining(said),
      });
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
    expect(r.twin(last, r.main, last, [...reviewed, { ...child, on: docs }, d])).toMatchObject({
      refused: "feat/c changes code unreviewed",
    });
    // Whose commits begin where isn't on record: the review among them is its parent's.
    expect(r.twin(last, r.main, last, [...reviewed, child, d])).toMatchObject({
      refused: "feat/c changes code unreviewed",
    });
    expect(r.twin(docs, r.main, docs, [])).toMatchObject({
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
    expect(r.twin(joined, r.main, joined, [{ ...branch, vetted: lost }])).toMatchObject({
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
    ).toMatchObject({ refused: "feat/c has joined again since, on another commit" });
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
    expect(judged(parent, unreviewed)).toMatchObject({ refused: "feat/c changes code unreviewed" });
    expect(judged(unreviewedParent, reviewed)).toMatchObject({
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
    expect(r.twin(child, r.main, child, [parent(older), c])).toMatchObject({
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
    expect(r.twin(child, r.main, child, [b, c])).toMatchObject(unreviewed);
    expect(r.twin(child, r.main, child, [b, c], { ids: [1] })).toMatchObject(unreviewed);
    const older = { ...b, vetted: first, newer: { vetted: parent, base: r.next } };
    expect(r.twin(child, r.main, child, [older, c])).toMatchObject(unreviewed);
    // A commit of the record that isn't here may be the one the branch holds.
    const gone = { ...b, vetted: "1".repeat(40) };
    expect(r.twin(child, r.main, child, [gone, c], { ids: [1] })).toMatchObject(unreviewed);

    r.git("checkout", "-q", "--detach", parent);
    const newer = r.commit("b3.ts", "b3\n", "feat: b, and more");
    const both = r.copy(child);
    expect(r.twin(both, r.main, both, [{ ...b, vetted: newer }, c])).toMatchObject(unreviewed);

    r.git("checkout", "-q", "--detach", r.next);
    r.git("cherry-pick", first, parent);
    const next = r.git("rev-parse", "HEAD");
    const main = r.git("commit-tree", `${next}^{tree}`, "-p", r.main, "-m", "feat: b");
    const alone = r.copy(child);
    expect(r.twin(alone, main, alone, [c], { next })).toMatchObject(unreviewed);
  });

  // The child's reviewer may have read its own commit alone.
  it("is refused when a reviewed branch holds commits of one that left the queue unreviewed, until that one joins again reviewed", () => {
    const r = repo();
    const parent = r.bare("b.ts", "b\n", "feat: b");
    const child = r.commit("c.ts", "c\n", "feat: c");
    const outcome = { kind: "withdrawn", at: 0, by: "request" } as const;
    const b = { branch: "feat/b", base: r.next, vetted: parent, outcome };
    const c = { branch: "feat/c", base: r.next, vetted: child };
    expect(r.twin(child, r.main, child, [b, c], { ids: [1] })).toMatchObject({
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
    expect(r.twin(vetted, r.main, vetted, [{ ...b, outcome: red }])).toMatchObject({
      refused: "feat/b left the queue without landing",
    });
  });

  // Before, every landing kept the next stack off GitHub until main had moved.
  it("takes along what has landed since main's latest commit, but not past a landing that may not go public yet or has no record", () => {
    const r = repo();
    const b = r.commit("b.txt", "b\n", "feat: b");
    const c = r.commit("c.txt", "c\n", "feat: c");
    const stack = r.commit("d.txt", "d\n", "feat: d");
    const branches = [{ branch: "feat/d", base: c, vetted: stack }];
    const at = (from: string, next: string) => ({ from, next, at: 0 });
    const open = [
      { ...at(r.next, b), open: true },
      { ...at(b, c), open: true },
    ] as const;
    const on = (landings: ReadonlyArray<Landing>) =>
      r.twin(stack, r.main, stack, branches, { next: c, landings });
    expect(on(open)).toMatchObject({ onto: r.main, commits: 3 });
    expect(r.follow(c, open)).toMatchObject({ onto: r.main, commits: 2 });

    const hole = "it closes a hole no release has closed yet";
    const back = { why: "behind", refused: expect.stringContaining(hole) };
    expect(on([{ ...at(r.next, b), held: hole }, open[1]])).toEqual(back);
    expect(r.follow(c, [{ ...at(r.next, b), held: hole }, open[1]])).toEqual(back);
    const unknown = { why: "behind", refused: expect.stringContaining("no record says") };
    expect(on([open[1]])).toEqual(unknown);
    // What JSON makes of one held for a reason that was undefined.
    expect(on([at(r.next, b) as Landing, open[1]])).toEqual(unknown);
    expect(on([])).toEqual(unknown);
    // What it holds itself is told first, since that holds its own landing back.
    r.list("feat: d");
    expect(on([])).toMatchObject({ why: "private" });
    r.list("feat: c");
    expect(on(open)).toMatchObject({ why: "behind", refused: expect.stringContaining("feat: c") });
    r.list("nothing");

    // Once main is past it, moved by hand, it holds back nothing.
    const past = r.git("commit-tree", `${b}^{tree}`, "-p", r.main, "-m", "feat: b");
    expect(r.twin(stack, past, stack, branches, { next: c, landings: [open[1]] })).toMatchObject({
      onto: past,
      commits: 2,
    });
    expect(r.follow(b, [], past)).toMatchObject({ tip: past, commits: 0 });
  });

  it("is private for a branch that joined as not public yet, though it is unreviewed too, and for one that holds its commits, though it has left the queue", () => {
    const r = repo();
    const vetted = r.bare("b.ts", "b\n", "fix: b");
    const marked = { branch: "fix/b", base: r.next, vetted, notPublic: "a hole" };
    expect(r.twin(vetted, r.main, vetted, [marked])).toEqual({
      why: "private",
      refused: "fix/b may not go public yet: a hole",
    });
    const child = r.commit("c.ts", "c\n", "feat: c");
    const outcome = { kind: "withdrawn", at: 0, by: "request" } as const;
    const c = { branch: "feat/c", base: r.next, vetted: child };
    expect(r.twin(child, r.main, child, [{ ...marked, outcome }, c], { ids: [1] })).toEqual({
      why: "private",
      refused: "fix/b, whose commits feat/c holds, may not go public yet: a hole",
    });
    // Home may land it with GitHub out of reach, so the landing's record says it too.
    const entries = [{ ...marked, outcome }, c].map((e, id) => ({ ...e, id }) as Entry);
    expect(
      landingOf(dir!, { sha: child, ids: [1] }, entries, { from: r.next, at: 0, found: undefined }),
    ).toMatchObject({ next: child, held: expect.stringContaining("a hole") });
  });

  // `private` holds the stack's landing back too, and `refused` doesn't.
  it("is private when it is both, whichever branch or commit is which", () => {
    const r = repo();
    const b = r.bare("b.ts", "b\n", "feat: b");
    const c = r.commit("c.ts", "c\n", "feat: c");
    const outcome = { kind: "withdrawn", at: 0, by: "request" } as const;
    expect(
      r.twin(c, r.main, c, [
        { branch: "feat/b", base: r.next, vetted: b },
        { branch: "feat/c", base: b, vetted: c, outcome },
      ]),
    ).toEqual({ why: "private", refused: "feat/c left the queue without landing" });
    r.git("checkout", "-q", "-b", "side", r.next);
    r.commit("d.txt", "home-box.lan\n", "feat: d");
    r.git("merge", "-q", "-m", "merge", c);
    const merge = r.git("rev-parse", "HEAD");
    expect(r.twin(merge, r.main, merge)).toMatchObject({
      why: "private",
      refused: expect.stringContaining("home-box.lan"),
    });
  });

  it("follows main after a revert that gave next the files of an older commit again", () => {
    const r = repo();
    const back = r.commit("a.txt", "one\n", "revert: two");
    const open = [{ from: r.next, next: back, at: 0, open: true }] as const;
    expect(r.follow(back, open)).toMatchObject({ onto: r.main, commits: 1 });
    // A commit someone made on main itself.
    r.git("checkout", "-q", "--detach", r.main);
    const own = r.commit("e.txt", "e\n", "feat: e");
    expect(r.follow(back, open, own)).toEqual({
      why: "behind",
      refused: expect.stringContaining("has files next never had"),
    });
  });

  it("is private for a link no one answered for at the join, and for someone's own post whatever they answered", () => {
    const r = repo();
    const site = "https://photos.site/p/1";
    const vetted = r.commit("b.txt", `${site}\n`, "feat: b");
    const branch = { branch: "feat/b", base: r.next, vetted };
    const twin = (...links: ReadonlyArray<string>) =>
      r.twin(vetted, r.main, vetted, [
        { ...branch, links: links.map((link) => ({ link, why: "made up" })) },
      ]);
    expect(twin()).toEqual({
      why: "private",
      refused: `no one answered for ${site} (b.txt:1)`,
    });
    expect(twin(site)).toMatchObject({ commits: 1 });

    // Landed at home while GitHub was out of reach, so nothing here saw it.
    const open = [{ from: r.next, next: vetted, at: 0, open: true }] as const;
    expect(r.follow(vetted, open)).toEqual({
      why: "behind",
      refused: expect.stringContaining(`no one answered for ${site} (b.txt:1)`),
    });
    // Its entry is gone from the queue's record a day after.
    expect(r.follow(vetted, [{ ...open[0], links: [site] }])).toMatchObject({ commits: 1 });

    // Made up here, in a real post's shape, so in pieces: this file goes public too.
    const post = ["https://www.instagram.com", "p", "Made0Up1234", ""].join("/");
    const other = r.commit("c.txt", `${post}\n`, "feat: c");
    expect(
      r.twin(other, r.main, other, [
        { ...branch, vetted: other, links: [site, post].map((link) => ({ link, why: "mine" })) },
      ]),
    ).toEqual({ why: "private", refused: `${post} (c.txt:1) is someone's own post or page` });
  });

  it("sends nothing out when the check itself can't run", () => {
    const r = repo();
    const stack = r.commit("b.txt", "b\n", "feat: b");
    expect(r.twin(stack, "0".repeat(40))).toEqual({
      why: "behind",
      refused: expect.stringContaining("the check of what may go public failed"),
    });
  });
});
