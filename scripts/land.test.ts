// pnpm land, one branch at a time: what CI decides, a next that moves,
// Forgejo refusing a push, the removed-test guard, and what happens while it
// waits and after it lands.  What it refuses before joining is in
// land-refusals.test.ts and land-prechecks.test.ts, the review gate in
// land-review.test.ts, Forgejo out of reach and the checkout's own files in
// land-reach.test.ts; the queue's own behavior is in land-queue*.test.ts, the
// crash sweeps in land-kill*.test.ts.  The fake Forgejo they share is
// land.fake.ts.

import { describe, expect, it } from "vitest";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { git, gitOk } from "./git.ts";
import {
  CONFLICT,
  EJECTED,
  land,
  LANDED,
  PUSH_REFUSED,
  removedTestGuard,
  status,
  TESTS_REMOVED,
} from "./land.ts";
import {
  branchWith,
  commit,
  commitOnNext,
  type Fake,
  fake,
  link,
  main,
  moveNext,
  nextLog,
  outside,
  remote,
  remoteRef,
  repos,
  root,
} from "./land.fake.ts";
repos();

/** Runs `act` once, as the landing has joined the queue and before it looks at next again. */
const whenJoined = (f: Fake, act: () => void) => {
  let done = false;
  f.kill = (_pid, point) => {
    if (point === "wrote the state: joined" && !done) {
      done = true;
      act();
    }
    return false;
  };
};
describe("pnpm land: CI decides", () => {
  it("a lone branch on the next it left lands as its own commit once its run on queue passed, leaves the local next, removes the branch and its worktree, and prints the commit and its run link last", async () => {
    const dir = branchWith("part");
    const sha = git(["rev-parse", "HEAD"], dir).trim();
    const localNext = git(["rev-parse", "next"], main).trim();
    const f = fake();

    expect(await land("part", { keep: false }, dir, f.deps)).toBe(LANDED);

    expect(remoteRef("refs/heads/next")).toBe(sha);
    expect(f.queue().map((r) => r.sha)).toEqual([sha]);
    expect(f.violations()).toEqual([]);
    expect(git(["rev-parse", "next"], main).trim()).toBe(localNext);
    expect(remoteRef("refs/heads/part")).toBeUndefined();
    expect(gitOk(["rev-parse", "--verify", "--quiet", "refs/heads/part"], main)).toBe(false);
    expect(existsSync(dir)).toBe(false);
    expect(f.lines.at(-1)).toBe(`landed ${sha}: ${link(f.queue()[0]?.id ?? 0)}`);
  });

  it("a worktree with a process running from it stays, detached, while the branch goes", async () => {
    const dir = branchWith("part");
    const f = fake();
    f.busy = true;

    expect(await land("part", { keep: false }, dir, f.deps)).toBe(LANDED);

    expect(existsSync(dir)).toBe(true);
    expect(gitOk(["symbolic-ref", "-q", "HEAD"], dir)).toBe(false);
    expect(remoteRef("refs/heads/part")).toBeUndefined();
    expect(gitOk(["rev-parse", "--verify", "--quiet", "refs/heads/part"], main)).toBe(false);
    expect(f.lines.join("\n")).toContain("git worktree remove");
  });

  it("git failing while it cleans up is printed, and the landing still exits 0 with the landed commit last", async () => {
    const dir = branchWith("part");
    const sha = git(["rev-parse", "HEAD"], dir).trim();
    const f = fake();
    const config = join(main, ".git", "config");
    const good = readFileSync(config, "utf8");
    // A busy worktree stays, so land asks git which worktrees hold the branch; by then git can't read its config.
    const deps = {
      ...f.deps,
      busy: () => {
        writeFileSync(config, `${good}\n[broken\n`);
        return true;
      },
    };

    try {
      expect(await land("part", { keep: false }, dir, deps)).toBe(LANDED);
    } finally {
      writeFileSync(config, good);
    }

    expect(remoteRef("refs/heads/next")).toBe(sha);
    expect(f.errors.join("\n")).toMatch(/^detaching the worktree failed: .*\n.*bad config/m);
    expect(f.lines.at(-1)).toMatch(new RegExp(`^landed ${sha}: `));
  });

  it("--keep lands the commit, leaves the branch and its worktree, and deletes its copy on forgejo", async () => {
    const dir = branchWith("part");
    const sha = git(["rev-parse", "HEAD"], dir).trim();
    const f = fake();

    expect(await land("part", { keep: true }, dir, f.deps)).toBe(LANDED);

    expect(remoteRef("refs/heads/next")).toBe(sha);
    expect(remoteRef("refs/heads/part")).toBeUndefined();
    expect(git(["branch", "--show-current"], dir).trim()).toBe("part");
    expect(git(["rev-parse", "HEAD"], dir).trim()).toBe(sha);
  });

  it("--keep resets a branch that was replayed onto a moved next to its landed commit, in its worktree", async () => {
    const dir = branchWith("part");
    moveNext("other.txt", "other");
    const f = fake();

    expect(await land("part", { keep: true }, dir, f.deps)).toBe(LANDED);

    const landed = remoteRef("refs/heads/next");
    expect(git(["rev-parse", "HEAD"], dir).trim()).toBe(landed);
    expect(git(["branch", "--show-current"], dir).trim()).toBe("part");
    expect(git(["status", "--porcelain"], dir).trim()).toBe("");
  });
});

describe("pnpm land: a next that moves", () => {
  it("a next that moved after the branch joined gets the branch's commits replayed onto it, landing once their run on queue passed", async () => {
    const dir = branchWith("part");
    const first = git(["rev-parse", "HEAD"], dir).trim();
    const f = fake();
    whenJoined(f, () => moveNext("other.txt", "other"));
    const localNext = git(["rev-parse", "next"], main).trim();

    // From the main checkout: the header promises any folder of the repo.
    expect(await land("part", { keep: true }, main, f.deps)).toBe(LANDED);

    const landed = remoteRef("refs/heads/next") ?? "";
    expect(landed).not.toBe(first);
    expect(f.queue().map((r) => r.sha)).toEqual([landed]);
    expect(f.violations()).toEqual([]);
    expect(git(["rev-parse", "next"], main).trim()).toBe(localNext);
    expect(nextLog()).toEqual(["part.txt: part", "other.txt: other", "base.txt: base"]);
  });

  it("a next that moves just before the queue's push to it gets the stack rebuilt on it, landing after that stack's run", async () => {
    branchWith("part");
    const f = fake();
    const other = join(root, "other-late");
    git(["clone", "-q", remote, other]);
    git(["checkout", "-q", "next"], other);
    outside.add(commit(other, "late.txt", "late"));
    const marker = join(root, "moved");
    const hook = join(main, ".git", "hooks", "pre-push");
    writeFileSync(
      hook,
      `#!/bin/sh\nunset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE\nwhile read l ls r rs; do [ "$r" = refs/heads/next ] && [ ! -e '${marker}' ] && { : > '${marker}'; git -C '${other}' push -q origin next; }; done\nexit 0\n`,
    );
    chmodSync(hook, 0o755);

    expect(await land("part", { keep: false }, main, f.deps)).toBe(LANDED);

    expect(f.queue()).toHaveLength(2);
    expect(remoteRef("refs/heads/next")).toBe(f.queue()[1]?.sha);
    expect(f.violations()).toEqual([]);
    expect(nextLog()).toEqual(["part.txt: part", "late.txt: late", "base.txt: base"]);
  });

  it("a stack whose run on queue fails ejects its branch with 8, the run's link and failing tests, and leaves next, the branch and its worktree", async () => {
    const dir = branchWith("part", "part.test.ts", "x");
    const sha = git(["rev-parse", "HEAD"], dir).trim();
    const before = remoteRef("refs/heads/next");
    const f = fake();
    f.breaks = [{ files: ["part.test.ts"], test: "part.test.ts" }];

    expect(await land("part", { keep: false }, dir, f.deps)).toBe(EJECTED);

    const run = f.queue()[0];
    const said = f.errors.join("\n");
    expect(said).toContain(link(run?.id ?? 0));
    expect(said).toContain("FAIL  |in process| part.test.ts > breaks");
    expect(said).toContain("  part.test.ts: part changes it");
    expect(said).not.toContain("flake");
    expect(remoteRef("refs/heads/next")).toBe(before);
    expect(remoteRef("refs/heads/part")).toBe(sha);
    expect(git(["branch", "--show-current"], dir).trim()).toBe("part");
  });

  it("a branch that conflicts with next exits 4, as it was, with next unmoved and no run on queue", async () => {
    const dir = branchWith("part", "clash.txt", "mine");
    const first = git(["rev-parse", "HEAD"], dir).trim();
    const f = fake();
    whenJoined(f, () => moveNext("clash.txt", "theirs"));

    expect(await land("part", { keep: false }, dir, f.deps)).toBe(CONFLICT);

    expect(f.errors.join("\n")).toContain("clash.txt");
    expect(git(["rev-parse", "HEAD"], dir).trim()).toBe(first);
    expect(git(["branch", "--show-current"], dir).trim()).toBe("part");
    expect(remoteRef("refs/heads/part")).toBe(first);
    expect(git(["log", "--format=%s", "-1", "next"], remote).trim()).toBe("clash.txt: theirs");
    expect(f.queue()).toEqual([]);
  });

  it("a branch whose changes reached next another way exits 0 saying so, with no run on queue, and its branch and worktree go", async () => {
    const dir = branchWith("part", "same.txt", "same");
    const f = fake();
    whenJoined(f, () => moveNext("same.txt", "same"));

    expect(await land("part", { keep: false }, dir, f.deps)).toBe(LANDED);

    expect(f.lines.join("\n")).toContain("already on next");
    expect(f.queue()).toEqual([]);
    expect(existsSync(dir)).toBe(false);
    expect(gitOk(["rev-parse", "--verify", "--quiet", "refs/heads/part"], main)).toBe(false);
    expect(remoteRef("refs/heads/part")).toBeUndefined();
  });

  it("--keep on a branch whose changes reached next another way keeps it and its worktree, deletes its copy on forgejo, and says to rebase it", async () => {
    const dir = branchWith("part", "same.txt", "same");
    const sha = git(["rev-parse", "HEAD"], dir).trim();
    const f = fake();
    whenJoined(f, () => moveNext("same.txt", "same"));

    expect(await land("part", { keep: true }, dir, f.deps)).toBe(LANDED);

    expect(f.lines.join("\n")).toContain("rebase it on forgejo/next");
    expect(git(["rev-parse", "HEAD"], dir).trim()).toBe(sha);
    expect(git(["branch", "--show-current"], dir).trim()).toBe("part");
    expect(remoteRef("refs/heads/part")).toBeUndefined();
  });
});

describe("pnpm land: Forgejo refuses a push", () => {
  it.each(["next", "queue"])(
    "a refused push of %s is reported with 5, not mistaken for a moved branch, and the entry stays",
    async (refused) => {
      const dir = branchWith("part");
      const hook = join(remote, "hooks", "pre-receive");
      writeFileSync(
        hook,
        `#!/bin/sh\nwhile read o n ref; do [ "$ref" = refs/heads/${refused} ] && exit 1; done\nexit 0\n`,
      );
      chmodSync(hook, 0o755);
      const before = remoteRef("refs/heads/next");
      const f = fake();

      expect(await land("part", { keep: false }, dir, f.deps)).toBe(PUSH_REFUSED);

      expect(remoteRef("refs/heads/next")).toBe(before);
      expect(f.errors.join("\n")).toContain(`refused the push to ${refused}`);
      expect(f.errors.join("\n")).toContain("part's entry stays in the queue");
      expect(existsSync(dir)).toBe(true);
      f.dead.add(1);
      const look = f.caller(2);
      await status(main, look.deps);
      expect(look.lines.join("\n")).toMatch(
        /1\. part [0-9a-f]{10}, joined .*, caller 1 gone: pnpm land part resumes it/,
      );
    },
  );
});

describe("pnpm land: the removed-test guard", () => {
  it("a branch that takes a test away unnamed stops with 7 before any wait, naming the test", async () => {
    commitOnNext("a.test.ts", 'import { it } from "vitest";\nit("keeps its promise", () => {});\n');
    const dir = join(root, "part");
    git(["worktree", "add", "-q", "-b", "part", dir, "forgejo/next"], main);
    git(["rm", "-q", "a.test.ts"], dir);
    git(["commit", "-qm", "drop a test"], dir);
    git(["push", "-q", "forgejo", "part"], dir);
    const before = remoteRef("refs/heads/next");
    const f = fake();
    f.guard = removedTestGuard;

    expect(await land("part", { keep: false }, dir, f.deps)).toBe(TESTS_REMOVED);

    expect(f.asked).toEqual([]);
    expect(f.errors.join("\n")).toContain("keeps its promise");
    expect(remoteRef("refs/heads/next")).toBe(before);
  });

  it("a branch whose commit message names the test it takes away lands", async () => {
    commitOnNext("a.test.ts", 'import { it } from "vitest";\nit("keeps its promise", () => {});\n');
    const dir = join(root, "part");
    git(["worktree", "add", "-q", "-b", "part", dir, "forgejo/next"], main);
    git(["rm", "-q", "a.test.ts"], dir);
    git(
      [
        "commit",
        "-qm",
        'drop a test\n\nTests removed:\n- a.test.ts: "keeps its promise" no longer applies',
      ],
      dir,
    );
    git(["push", "-q", "forgejo", "part"], dir);
    const sha = git(["rev-parse", "HEAD"], dir).trim();
    const f = fake();
    f.guard = removedTestGuard;

    expect(await land("part", { keep: true }, dir, f.deps)).toBe(LANDED);

    expect(remoteRef("refs/heads/next")).toBe(sha);
  });
});

describe("pnpm land: the branch changes during the wait", () => {
  it("a commit made after the run began is not landed, and its branch and worktree stay", async () => {
    const dir = branchWith("part");
    const vetted = git(["rev-parse", "HEAD"], dir).trim();
    const f = fake();
    f.onFirstAsk = () => {
      commit(dir, "later.txt", "later");
    };

    expect(await land("part", { keep: false }, dir, f.deps)).toBe(LANDED);

    expect(remoteRef("refs/heads/next")).toBe(vetted);
    expect(existsSync(join(dir, "later.txt"))).toBe(true);
    expect(git(["branch", "--show-current"], dir).trim()).toBe("part");
    expect(remoteRef("refs/heads/part")).toBe(vetted);
  });
});

describe("pnpm land: trouble after the landing", () => {
  it("a branch Forgejo won't delete is reported, and the landing still exits 0", async () => {
    const dir = branchWith("part");
    const sha = git(["rev-parse", "HEAD"], dir).trim();
    const hook = join(remote, "hooks", "pre-receive");
    writeFileSync(
      hook,
      '#!/bin/sh\nwhile read o n ref; do [ "$ref" = refs/heads/part ] && [ "$n" = 0000000000000000000000000000000000000000 ] && exit 1; done\nexit 0\n',
    );
    chmodSync(hook, 0o755);
    const f = fake();

    expect(await land("part", { keep: false }, dir, f.deps)).toBe(LANDED);

    expect(remoteRef("refs/heads/next")).toBe(sha);
    expect(f.errors.join("\n")).toContain("deleting forgejo/part failed");
  });
});
