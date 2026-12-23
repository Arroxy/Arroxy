import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { git } from "../git.ts";
import { replay } from "./replay.ts";

process.env["GIT_CONFIG_COUNT"] = "1";
process.env["GIT_CONFIG_KEY_0"] = "commit.gpgsign";
process.env["GIT_CONFIG_VALUE_0"] = "false";

let repo: string;

/** A commit on HEAD by `who` at `when` (unix seconds), with the message's exact bytes. */
const commit = (
  file: string,
  text: string,
  message = `${file}: ${text}`,
  who = "Ann",
  when = 1_700_000_000,
): string => {
  writeFileSync(join(repo, file), text);
  git(["add", file], repo);
  execFileSync("git", ["commit", "-q", "--cleanup=verbatim", "-F", "-"], {
    cwd: repo,
    input: message,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: who,
      GIT_AUTHOR_EMAIL: `${who.toLowerCase()}@example.com`,
      GIT_AUTHOR_DATE: `@${when} +0130`,
      GIT_COMMITTER_NAME: `${who} C`,
      GIT_COMMITTER_EMAIL: "c@example.com",
      GIT_COMMITTER_DATE: `@${when + 60} -0500`,
    },
  });
  return git(["rev-parse", "HEAD"], repo).trim();
};

beforeEach(() => {
  repo = realpathSync(mkdtempSync(join(tmpdir(), "replay-")));
  git(["init", "-q", "-b", "next", repo]);
  commit("base.txt", "base\n");
});

afterEach(() => rmSync(repo, { recursive: true, force: true }));

/** A branch from `from` with the given commits; its base and tip. */
const branch = (name: string, from: string, files: ReadonlyArray<[string, string]>) => {
  git(["checkout", "-q", "-b", name, from], repo);
  let vetted = from;
  for (const [f, t] of files) vetted = commit(f, t);
  git(["checkout", "-q", "next"], repo);
  return { base: from, vetted };
};

describe("replay", () => {
  it("a child's own commit alone goes onto a stack that holds its parent, however old the dates of the stack's later commits", () => {
    const base = commit("x.txt", "1\n2\n3\n");
    // Replayed commits keep their dates, so a parent may be newer than what lies on it.
    const parent = commit("x.txt", "1\ntwo\n3\n", "parent", "Ann", 1_800_000_000);
    const child = branch("child", parent, [["y.txt", "y\n"]]);
    commit("x.txt", "1\nTWO\n3\n");
    let onto = "";
    for (let i = 0; i < 12; i++) onto = commit("z.txt", `${i}\n`);

    const r = replay(onto, { base, vetted: child.vetted }, repo);
    expect(r.kind === "tip" && git(["rev-parse", `${r.sha}^`], repo).trim()).toBe(onto);
  });

  // A stack of two parts whose lower one landed as a replayed copy, after
  // which a later landing changed the same lines: the lower part conflicts
  // with its own landed copy, which `git rebase` skips.  Hand-written on
  // the model of the queue's `ownTools.ts` conflicts.
  describe("a commit that conflicts with its own landed copy", () => {
    /** next: x.txt "1 2 3", the stack's lower part (x line 2 → "two", landed as its own commit), a later change of that line. */
    const stacked = () => {
      const base = commit("x.txt", "1\n2\n3\n");
      const lower = branch("lower", base, [["x.txt", "1\ntwo\n3\n"]]);
      const upper = branch("upper", lower.vetted, [["y.txt", "y\n"]]);
      // The lower part landed: the same change, as a commit of its own on next.
      commit("x.txt", "1\ntwo\n3\n", "x.txt: 1 two 3 (replayed)", "Ann", 1_700_001_000);
      const landed = git(["rev-parse", "HEAD"], repo).trim();
      const later = commit("x.txt", "1\nTWO\n3\n");
      return { base, lower, upper, landed, later };
    };

    it("is skipped as git rebase would, and the part above it replays onto the tip", () => {
      const { base, upper, later } = stacked();
      const r = replay(later, { base, vetted: upper.vetted }, repo);
      expect(r.kind).toBe("tip");
      const sha = r.kind === "tip" ? r.sha : "";
      expect(
        git(["rev-list", `${later}..${sha}`], repo)
          .trim()
          .split("\n"),
      ).toHaveLength(1);
      expect(git(["show", `${sha}:x.txt`], repo)).toBe("1\nTWO\n3\n");
      expect(git(["show", `${sha}:y.txt`], repo)).toBe("y\n");
    });

    it("is still a conflict where its change never landed", () => {
      const { base, upper } = stacked();
      // A tip that never held the part's change, whose line 2 changed otherwise.
      git(["checkout", "-q", "-b", "unrelated", base], repo);
      const other = commit("x.txt", "1\nTWO\n3\n");
      git(["checkout", "-q", "next"], repo);
      expect(replay(other, { base, vetted: upper.vetted }, repo)).toEqual({
        kind: "conflict",
        files: ["x.txt"],
      });
    });
  });

  describe("a branch's commit that the tip already holds, built on by a branch joined after it", () => {
    /**
     * A parent commit adding `added`, a child on it, the parent's fix
     * deleting `deleted`, and the child replayed onto the parent's fixed
     * tip, itself replayed onto next, which `moved` moves first.
     */
    const childOnFix = (added: ReadonlyArray<string>, deleted: string, moved: boolean) => {
      const base = git(["rev-parse", "next"], repo).trim();
      const id = ["-c", "user.name=Ann", "-c", "user.email=ann@example.com"];
      git(["checkout", "-q", "-b", "a", base], repo);
      for (const f of added) writeFileSync(join(repo, f), `${f}\n`);
      git(["add", ...added], repo);
      git([...id, "commit", "-q", "-m", "a"], repo);
      const child = branch("e", "a", [["e.txt", "e\n"]]);
      git(["checkout", "-q", "a"], repo);
      git(["rm", "-q", deleted], repo);
      git([...id, "commit", "-q", "-m", "a: fixed"], repo);
      const fixed = git(["rev-parse", "HEAD"], repo).trim();
      git(["checkout", "-q", "next"], repo);
      const next = moved ? commit("other.txt", "other\n") : base;
      const a = replay(next, { base, vetted: fixed }, repo);
      if (a.kind !== "tip") throw new Error(`the parent replayed as ${a.kind}`);
      return replay(a.sha, { base, vetted: child.vetted }, repo);
    };

    it.each([
      ["reachable from it, next unmoved", ["a.txt", "a-bug.txt"], false],
      ["as a copy replayed onto a next that moved", ["a.txt", "a-bug.txt"], true],
      ["as a copy that a later commit there reverted outright", ["a-bug.txt"], true],
    ])(
      "is left out %s, so it can't bring back what a later commit there removed",
      (_, added, moved) => {
        const e = childOnFix(added, "a-bug.txt", moved);
        if (e.kind !== "tip") throw new Error(`the child replayed as ${e.kind}`);
        const files = git(["ls-tree", "--name-only", e.sha], repo).split("\n");
        expect(files).toContain("e.txt");
        expect(files).not.toContain("a-bug.txt");
      },
    );
  });

  // A git older than 2.40, whose merge-tree knows no --write-tree or
  // --merge-base (the queue needs 2.43, whose merge-tree takes
  // --attr-source): hand-written on the model of git's usage error for an
  // option it doesn't know.  The stand-in is a shell script, which Windows
  // can't run as `git`.
  it.skipIf(process.platform === "win32")(
    "a git that can't merge a commit onto another without a worktree says it is too old, rather than replaying wrongly",
    () => {
      const base = git(["rev-parse", "next"], repo).trim();
      const b = branch("a", base, [["a.txt", "a\n"]]);
      const moved = commit("other.txt", "other\n");
      const bin = join(repo, ".old-git");
      mkdirSync(bin);
      const real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
      writeFileSync(
        join(bin, "git"),
        `#!/bin/sh\nfor a; do if [ "$a" = merge-tree ]; then echo "error: unknown option \\\`merge-base=x'" >&2; echo "usage: git merge-tree [--write-tree] [<options>] <branch1> <branch2>" >&2; exit 129; fi; done\nexec '${real}' "$@"\n`,
      );
      chmodSync(join(bin, "git"), 0o755);
      const path = process.env["PATH"];
      process.env["PATH"] = `${bin}${delimiter}${path ?? ""}`;
      try {
        expect(() => replay(moved, b, repo)).toThrow(
          /needs git merge-tree --write-tree --merge-base with --attr-source \(git 2\.43 or newer\)/,
        );
      } finally {
        process.env["PATH"] = path;
      }
    },
  );
});
