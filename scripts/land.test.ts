// pnpm land, one branch at a time: what CI decides, a next that moves,
// Forgejo refusing a push, the removed-test guard, and what happens while it
// waits and after it lands.  What it refuses before joining is in
// land-refusals.test.ts and land-prechecks.test.ts, the review gate in
// land-review.test.ts, Forgejo out of reach and the checkout's own files in
// land-reach.test.ts; the queue's own behavior is in land-queue*.test.ts, the
// crash sweeps in land-kill*.test.ts.  The fake Forgejo they share is
// land.fake.ts.

import { describe, expect, it } from "vitest";
import { chmodSync, existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { git } from "./git.ts";
import { land, LANDED, PUSH_REFUSED, removedTestGuard, status, TESTS_REMOVED } from "./land.ts";
import {
  branchWith,
  commit,
  commitOnNext,
  type Fake,
  fake,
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

describe("pnpm land: a next that moves", () => {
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

    expect(await land("part", { hold: true, keep: false }, main, f.deps)).toBe(LANDED);

    expect(f.queue()).toHaveLength(2);
    expect(remoteRef("refs/heads/next")).toBe(f.queue()[1]?.sha);
    expect(f.violations()).toEqual([]);
    expect(nextLog()).toEqual(["part.txt: part", "late.txt: late", "base.txt: base"]);
  });

  it("--keep on a branch whose changes reached next another way keeps it and its worktree, deletes its copy on forgejo, and says to rebase it", async () => {
    const dir = branchWith("part", "same.txt", "same");
    const sha = git(["rev-parse", "HEAD"], dir).trim();
    const f = fake();
    whenJoined(f, () => moveNext("same.txt", "same"));

    expect(await land("part", { hold: true, keep: true }, dir, f.deps)).toBe(LANDED);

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

      expect(await land("part", { keep: false }, dir, f.deps)).toBe(LANDED);
      expect(await f.driverOf(f)).toBe(PUSH_REFUSED);

      expect(remoteRef("refs/heads/next")).toBe(before);
      expect(f.errors.join("\n")).toContain(`refused the push to ${refused}`);
      expect(f.errors.join("\n")).toContain("the waiting entries stay in the queue");
      expect(existsSync(dir)).toBe(true);
      f.dead.add(1);
      const look = f.caller(2);
      await status(main, look.deps);
      expect(look.lines.join("\n")).toMatch(
        /^ {2}1\. part [0-9a-f]{10}, joined [^\n]*$[\s\S]*^started a driver for the queue; its log: /m,
      );
    },
  );
});

describe("pnpm land: the removed-test guard behind a waiting parent", () => {
  /** `p`, one commit on next with `message`, joined and left waiting: its caller died on joining. */
  const waitingParent = async (files: Record<string, string>, message: string) => {
    const dir = join(root, "p");
    git(["worktree", "add", "-q", "-b", "p", dir, "forgejo/next"], main);
    for (const [file, text] of Object.entries(files)) writeFileSync(join(dir, file), text);
    git(["add", "."], dir);
    git(["commit", "-qm", message], dir);
    git(["push", "-q", "forgejo", "p"], dir);
    const f = fake();
    let crashed = false;
    f.kill = (_pid, point) => {
      const now = point === "wrote the state: joined" && !crashed;
      crashed ||= now;
      return now;
    };
    await expect(land("p", { hold: true, keep: false }, dir, f.deps)).rejects.toThrow();
  };

  /** `c` on `p`, one commit writing `file` with `message`, landed --after p with the real guard. */
  const childLands = async (file: string, text: string, message: string) => {
    const child = join(root, "c");
    git(["worktree", "add", "-q", "-b", "c", child, "p"], main);
    writeFileSync(join(child, file), text);
    git(["add", "."], child);
    git(["commit", "-qm", message], child);
    git(["push", "-q", "forgejo", "c"], child);
    const f = fake();
    f.guard = removedTestGuard;
    return { code: await land("c", { hold: true, keep: false, after: "p" }, child, f.deps), f };
  };

  const test = (title: string) => `import { it } from "vitest";\nit("${title}", () => {});\n`;

  it("a branch whose removal only its parent's commit message names stops with 7 at its join", async () => {
    commitOnNext("b.test.ts", test("holds"));
    await waitingParent(
      { "p.txt": "p" },
      'p\n\nTests removed:\n- b.test.ts: "holds" goes with the child',
    );

    const { code, f } = await childLands("b.test.ts", "", "drop holds");

    expect(code).toBe(TESTS_REMOVED);
    expect(f.errors.join("\n")).toContain("holds");
  });
});
