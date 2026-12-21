// pnpm land's refusals before a branch joins: the setups that refuse at once,
// and the related in-process tests.  The runs on gate runners before the join
// are in land-prechecks.test.ts.  The fake Forgejo is land.fake.ts.

import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { git } from "./git.ts";
import { CONFLICT, land, LANDED, REFUSED } from "./land.ts";
import {
  branchWith,
  commit,
  commitFilesOnNext,
  fake,
  main,
  moveNext,
  remoteRef,
  repos,
  root,
} from "./land.fake.ts";
import { STATE_REF } from "./queue/store.ts";
repos();

/** The queue's whole log: each state change's message, which the flow collector reads. */
const stateLog = (): string => git(["log", "--format=%B", STATE_REF], main);

describe("pnpm land: refusals", () => {
  const setups: ReadonlyArray<readonly [string, string, () => string]> = [
    [
      "a branch not pushed",
      "not pushed",
      () => {
        const dir = join(root, "part");
        git(["worktree", "add", "-q", "-b", "part", dir, "forgejo/next"], main);
        commit(dir, "a.txt", "a");
        return dir;
      },
    ],
    [
      "a local commit beyond the pushed branch",
      "differ",
      () => {
        const dir = branchWith("part");
        commit(dir, "more.txt", "more");
        return dir;
      },
    ],
    [
      "uncommitted changes in its worktree",
      "uncommitted",
      () => {
        const dir = branchWith("part");
        writeFileSync(join(dir, "wip.txt"), "wip");
        return dir;
      },
    ],
    [
      "a merge commit in the branch",
      "merge commit",
      () => {
        const dir = branchWith("part");
        git(["checkout", "-q", "-b", "side", "HEAD~1"], dir);
        commit(dir, "side.txt", "side");
        git(["checkout", "-q", "part"], dir);
        git(["merge", "-q", "--no-edit", "side"], dir);
        git(["push", "-q", "forgejo", "part"], dir);
        return dir;
      },
    ],
    [
      "a branch with no commit beyond next",
      "nothing beyond",
      () => {
        const dir = join(root, "part");
        git(["worktree", "add", "-q", "-b", "part", dir, "forgejo/next"], main);
        git(["push", "-q", "forgejo", "part"], dir);
        return dir;
      },
    ],
    [
      "a branch held by no worktree",
      "worktree of its own",
      () => {
        const dir = branchWith("part");
        git(["checkout", "-q", "--detach"], dir);
        return dir;
      },
    ],
    [
      "the main checkout's branch",
      "worktree of its own",
      () => {
        git(["checkout", "-q", "-b", "part"], main);
        commit(main, "a.txt", "a");
        git(["push", "-q", "forgejo", "part"], main);
        return main;
      },
    ],
  ];

  it.each(setups)("%s", async (_n, why, setup) => {
    const dir = setup();
    const before = remoteRef("refs/heads/next");
    const f = fake();

    expect(await land("part", { hold: true, keep: false }, dir, f.deps)).toBe(REFUSED);

    expect(f.errors.join("\n")).toContain(why);
    expect(f.asked).toEqual([]);
    expect(remoteRef("refs/heads/next")).toBe(before);
  });

  it("a branch on the history next had before it was joined onto a new root is refused with the rebase that moves it, and lands once it ran", async () => {
    // Two commits, the first landed as a copy before the join, from a commit of next older than its tip.
    commitFilesOnNext({ "old.txt": "old" });
    const dir = join(root, "part");
    git(["worktree", "add", "-q", "-b", "part", dir, "forgejo/next~1"], main);
    commit(dir, "landed.txt", "landed");
    commitFilesOnNext({ "landed.txt": "landed" });
    commit(dir, "part.txt", "part");
    git(["push", "-q", "forgejo", "part"], dir);
    // The join: next becomes a commit of next's tree on a new root; the old next is archived.
    const old = git(["rev-parse", "forgejo/next"], main).trim();
    git(["push", "-q", "forgejo", `${old}:refs/heads/archive/pre-release-1`], main);
    const root2 = git(["commit-tree", "-m", "the new root", `${old}^{tree}`], main).trim();
    const joined = git(["commit-tree", "-p", root2, "-m", "join", `${old}^{tree}`], main).trim();
    git(["push", "-q", "-f", "forgejo", `${joined}:refs/heads/next`], main);
    const f = fake();

    expect(await land("part", { hold: true, keep: false }, dir, f.deps)).toBe(REFUSED);

    const said = f.errors.join("\n");
    const rebase =
      "git fetch forgejo && git rebase --onto forgejo/next forgejo/archive/pre-release-1";
    const push = "git push --force-with-lease forgejo HEAD:part";
    expect(said).toContain(`${rebase}, then ${push}`);
    expect(said).toContain("never a plain git rebase forgejo/next");
    expect(f.asked).toEqual([]);

    // What it says to run, run in the branch's worktree, lands it.
    for (const cmd of [rebase, push])
      expect(spawnSync("sh", ["-c", cmd], { cwd: dir }).status).toBe(0);
    expect(git(["log", "--format=%s", "forgejo/next..part"], main).trim().split("\n")).toHaveLength(
      1,
    );
    expect(await land("part", { hold: true, keep: false }, dir, f.deps)).toBe(LANDED);
  });

  it("a branch that doesn't merge onto next as it is now runs its related tests on its own tree, and the queue's log says so", async () => {
    const dir = branchWith("part", "shared.txt", "the branch's line");
    const sha = git(["rev-parse", "HEAD"], dir).trim();
    const next = moveNext("shared.txt", "next's line");
    const f = fake();
    const held: Array<string> = [];
    f.relatedTests = (folder) => {
      held.push(readFileSync(join(folder, "shared.txt"), "utf8"));
      return { ok: true, text: "" };
    };

    expect(await land("part", { hold: true, keep: false }, dir, f.deps)).toBe(CONFLICT);

    expect(held).toEqual(["the branch's line"]);
    expect(stateLog()).toContain(
      `related tests part at ${sha.slice(0, 10)}: passed on its own tree, as it doesn't merge onto next ${next.slice(0, 10)} or that checkout couldn't be set up`,
    );
  });
});
