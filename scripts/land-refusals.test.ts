// pnpm land's refusals before a branch joins: the setups that refuse at once,
// and the related in-process tests.  The runs on gate runners before the join
// are in land-prechecks.test.ts.  The fake Forgejo is land.fake.ts.

import { describe, expect, it } from "vitest";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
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
import { readState, STATE_REF } from "./queue/store.ts";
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

    expect(await land("part", { keep: false }, dir, f.deps)).toBe(REFUSED);

    expect(f.errors.join("\n")).toContain(why);
    expect(f.asked).toEqual([]);
    expect(remoteRef("refs/heads/next")).toBe(before);
  });

  it.each(["main", "queue"])(
    "%s is not a branch to land, even in a worktree of its own, ahead of next and pushed",
    async (name) => {
      const dir = join(root, `${name}-wt`);
      git(["worktree", "add", "-q", "-b", name, dir, "forgejo/next"], main);
      commit(dir, "a.txt", "a");
      git(["push", "-q", "forgejo", name], dir);
      const f = fake();

      expect(await land(name, { keep: false }, dir, f.deps)).toBe(REFUSED);

      expect(f.errors.join("\n")).toContain("not a branch to land");
      expect(f.asked).toEqual([]);
    },
  );

  it("a branch whose related in-process tests fail is refused with 3 and the failures, and never joins the queue; the tests are asked about the files it changed, not those it deleted", async () => {
    const dir = branchWith("part");
    commit(dir, "two.txt", "2");
    git(["rm", "-q", "base.txt"], dir);
    git(["commit", "-q", "-m", "drop base"], dir);
    git(["push", "-q", "forgejo", "part"], dir);
    const f = fake();
    f.relatedTests = () => ({
      ok: false,
      text: "FAIL  |in process| packages/core/test/tasks.test.ts > a task starts\nAssertionError: expected 1 to be 2\n",
    });

    expect(await land("part", { keep: false }, dir, f.deps)).toBe(REFUSED);

    expect(f.relatedCalls).toEqual([["part.txt", "two.txt"]]);
    expect(f.errors.join("\n")).toContain("part fails tests related to its changes");
    expect(f.errors.join("\n")).toContain(
      "FAIL  |in process| packages/core/test/tasks.test.ts > a task starts",
    );
    expect(readState(main).state.entries).toEqual([]);
    expect(f.queue()).toEqual([]);
  });

  it("a branch's related tests also ask for the tests that scan the renderer's source, which no import names, and the one that scans fails the branch", async () => {
    const scan = "packages/renderer/test/controls.test.ts";
    const dir = branchWith("part");
    const f = fake();
    f.readingTests = (_folder, files) => (files.includes("part.txt") ? [scan] : []);
    f.relatedTests = (_folder, files) =>
      files.includes(scan)
        ? {
            ok: false,
            text: `FAIL  |in process| ${scan} > no screen draws a raw button, input, select, textarea or label outside components/ui`,
          }
        : { ok: true, text: "" };

    expect(await land("part", { keep: false }, dir, f.deps)).toBe(REFUSED);

    expect(f.relatedCalls).toEqual([["part.txt", scan]]);
    expect(f.errors.join("\n")).toContain("part fails tests related to its changes");
    expect(f.errors.join("\n")).toContain(`${scan} > no screen draws a raw button`);
    expect(readState(main).state.entries).toEqual([]);
  });

  it("a branch that deletes a test file also runs the tests of vitest.config.ts's lists, which a missing file breaks, though no test is related to a deleted file", async () => {
    commitFilesOnNext({ "gone.test.ts": "export {};\n" });
    const dir = branchWith("part");
    git(["rm", "-q", "gone.test.ts"], dir);
    git(["commit", "-q", "-m", "drop gone.test.ts"], dir);
    git(["push", "-q", "forgejo", "part"], dir);
    const f = fake();

    expect(await land("part", { keep: false }, dir, f.deps)).toBe(LANDED);

    expect(f.relatedCalls).toEqual([
      ["part.txt", "scripts/slowest-first.test.ts", "scripts/headroom.test.ts"],
    ]);
  });

  it("a branch that renames a test file runs them too, and one that only edits a test file doesn't", async () => {
    commitFilesOnNext({ "old.test.ts": "export {};\n", "same.test.ts": "export {};\n" });
    const dir = branchWith("part");
    git(["mv", "old.test.ts", "new.test.ts"], dir);
    git(["commit", "-q", "-m", "rename old.test.ts"], dir);
    git(["push", "-q", "forgejo", "part"], dir);
    const f = fake();
    expect(await land("part", { keep: false }, dir, f.deps)).toBe(LANDED);
    expect(f.relatedCalls).toEqual([
      ["new.test.ts", "part.txt", "scripts/slowest-first.test.ts", "scripts/headroom.test.ts"],
    ]);

    const edit = branchWith("edit");
    commit(edit, "same.test.ts", "export const a = 1;\n");
    git(["push", "-q", "forgejo", "edit"], edit);
    f.relatedCalls.length = 0;
    expect(await land("edit", { keep: false }, edit, f.deps)).toBe(LANDED);
    expect(f.relatedCalls).toEqual([["edit.txt", "same.test.ts"]]);
  });

  it("a branch whose related in-process tests pass joins, with the tree they ran on in the queue's log, and a branch with no change asks for none", async () => {
    const dir = branchWith("part");
    const sha = git(["rev-parse", "HEAD"], dir).trim();
    const next = git(["rev-parse", "forgejo/next"], main).trim();
    const f = fake();

    expect(await land("part", { keep: false }, dir, f.deps)).toBe(LANDED);

    expect(f.relatedCalls).toEqual([["part.txt"]]);
    expect(stateLog()).toContain(
      `related tests part at ${sha.slice(0, 10)}: passed on its own tree, which starts at next ${next.slice(0, 10)}`,
    );
  });

  it("a branch whose base next has moved past runs its related tests on itself merged onto next, which holds what next gained since, that checkout goes after, and the queue's log names that tree", async () => {
    const dir = branchWith("part");
    const sha = git(["rev-parse", "HEAD"], dir).trim();
    const next = moveNext("gained.test.ts", "a test next gained");
    const f = fake();
    const held: Array<ReadonlyArray<string>> = [];
    f.relatedTests = (folder) => {
      held.push(readdirSync(folder).filter((n) => !n.startsWith(".")));
      return { ok: true, text: "" };
    };

    expect(await land("part", { keep: false }, dir, f.deps)).toBe(LANDED);

    expect(held).toEqual([expect.arrayContaining(["gained.test.ts", "part.txt"])]);
    expect(f.relatedFolders[0]).not.toBe(dir);
    expect(existsSync(f.relatedFolders[0]!)).toBe(false);
    expect(stateLog()).toContain(
      `related tests part at ${sha.slice(0, 10)}: passed on part merged onto next ${next.slice(0, 10)}`,
    );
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

    expect(await land("part", { keep: false }, dir, f.deps)).toBe(CONFLICT);

    expect(held).toEqual(["the branch's line"]);
    expect(stateLog()).toContain(
      `related tests part at ${sha.slice(0, 10)}: passed on its own tree, as it doesn't merge onto next ${next.slice(0, 10)} or that checkout couldn't be set up`,
    );
  });
});
