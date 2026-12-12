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
  it("a branch replayed onto the commit it left is its own commits", () => {
    const base = git(["rev-parse", "next"], repo).trim();
    const b = branch("a", base, [
      ["a.txt", "a\n"],
      ["a2.txt", "a2\n"],
    ]);
    expect(replay(base, b, repo)).toEqual({ kind: "tip", sha: b.vetted });
  });

  it("onto a commit that moved on, each commit keeps its author, committer, dates and message bytes, and the same replay gives the same commit", () => {
    const base = git(["rev-parse", "next"], repo).trim();
    git(["checkout", "-q", "-b", "a", base], repo);
    const message = "a: odd spacing  \n\n\nbody\t \n# not a comment\n\n";
    const mine = commit("a.txt", "a\n", message, "Bea", 1_700_000_500);
    git(["checkout", "-q", "next"], repo);
    const moved = commit("other.txt", "other\n");

    const r = replay(moved, { base, vetted: mine }, repo);

    expect(r.kind).toBe("tip");
    const sha = r.kind === "tip" ? r.sha : "";
    expect(sha).not.toBe(mine);
    const headers = (c: string) =>
      git(["cat-file", "commit", c], repo)
        .split("\n")
        .filter((l) => /^(author|committer) /.test(l));
    expect(headers(sha)).toEqual(headers(mine));
    const body = (c: string) => {
      const raw = execFileSync("git", ["cat-file", "commit", c], { cwd: repo });
      return raw.subarray(raw.indexOf("\n\n") + 2).toString("hex");
    };
    expect(body(sha)).toBe(body(mine));
    expect(git(["rev-parse", `${sha}^`], repo).trim()).toBe(moved);
    expect(git(["ls-tree", "-r", "--name-only", sha], repo).split("\n").filter(Boolean)).toEqual([
      "a.txt",
      "base.txt",
      "other.txt",
    ]);
    // Another path to the same repository, so this replay is done afresh.
    expect(replay(moved, { base, vetted: mine }, `${repo}/.`)).toEqual(r);
  });

  it("a conflict with the commit it goes onto names the conflicting file", () => {
    const base = git(["rev-parse", "next"], repo).trim();
    const b = branch("a", base, [["clash.txt", "mine\n"]]);
    const moved = commit("clash.txt", "theirs\n");
    expect(replay(moved, b, repo)).toEqual({ kind: "conflict", files: ["clash.txt"] });
  });

  it("a commit whose changes are already there is dropped, and a range of only such commits is empty", () => {
    const base = git(["rev-parse", "next"], repo).trim();
    const b = branch("a", base, [
      ["same.txt", "same\n"],
      ["own.txt", "own\n"],
    ]);
    const moved = commit("same.txt", "same\n");

    const r = replay(moved, b, repo);
    const sha = r.kind === "tip" ? r.sha : "";
    expect(git(["log", "--format=%s", `${moved}..${sha}`], repo).trim()).toBe("own.txt: own");

    const only = branch("b", base, [["same.txt", "same\n"]]);
    expect(replay(moved, only, repo)).toEqual({ kind: "empty" });
  });

  // As `git rebase` keeps a commit that starts empty: such a commit may
  // carry a message the queue's checks read, such as `Tests removed:`.
  it("a commit empty on its own branch is kept, with its message, onto a commit that moved on, though a range with no other change left is empty", () => {
    const message = 'test: name a renamed test\n\nTests removed:\n- a.test.ts: "old" renamed\n';
    const named = (from: string, file: string, text: string) => {
      git(["checkout", "-q", "-b", file, from], repo);
      commit(file, text);
      git(
        [
          "-c",
          "user.name=Ann",
          "-c",
          "user.email=ann@example.com",
          "commit",
          "-q",
          "--allow-empty",
          "--cleanup=verbatim",
          "-m",
          message,
        ],
        repo,
      );
      const vetted = git(["rev-parse", "HEAD"], repo).trim();
      git(["checkout", "-q", "next"], repo);
      return { base: from, vetted };
    };
    const base = git(["rev-parse", "next"], repo).trim();
    const b = named(base, "a.txt", "a\n");
    const already = named(base, "same.txt", "same\n");
    commit("other.txt", "other\n");
    const moved = commit("same.txt", "same\n");

    const r = replay(moved, b, repo);
    const sha = r.kind === "tip" ? r.sha : "";
    expect({
      subjects: git(["log", "--format=%s", `${moved}..${sha}`], repo)
        .trim()
        .split("\n"),
      message: git(["log", "-1", "--format=%B", sha], repo),
      already: replay(moved, already, repo),
    }).toEqual({
      subjects: ["test: name a renamed test", "a.txt: a"],
      message: `${message}\n`,
      already: { kind: "empty" },
    });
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

    it("is still a conflict where its landed copy was reverted, so the part lands again", () => {
      const base = commit("x.txt", "1\n2\n3\n");
      const lower = branch("lower", base, [["x.txt", "1\ntwo\n3\n"]]);
      const upper = branch("upper", lower.vetted, [["y.txt", "y\n"]]);
      commit("x.txt", "1\ntwo\n3\n", "x.txt: 1 two 3 (replayed)", "Ann", 1_700_001_000);
      commit("x.txt", "1\n2\n3\n", "Revert x.txt: 1 two 3", "Ann", 1_700_002_000);
      const later = commit("x.txt", "1\nTWO\n3\n");
      expect(replay(later, { base, vetted: upper.vetted }, repo)).toEqual({
        kind: "conflict",
        files: ["x.txt"],
      });
    });

    it("is still a conflict where only part of it landed", () => {
      const base = commit("x.txt", "1\n2\n3\n");
      git(["checkout", "-q", "-b", "lower", base], repo);
      writeFileSync(join(repo, "x.txt"), "1\ntwo\n3\n");
      git(["add", "x.txt"], repo);
      const vetted = commit("z.txt", "z\n", "x and z");
      git(["checkout", "-q", "next"], repo);
      // Only x's change landed.
      commit("x.txt", "1\ntwo\n3\n", "x.txt: 1 two 3 (replayed)", "Ann", 1_700_001_000);
      const later = commit("x.txt", "1\nTWO\n3\n");
      expect(replay(later, { base, vetted }, repo).kind).toBe("conflict");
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

  // A git older than 2.40, whose merge-tree knows no --write-tree or
  // --merge-base: hand-written on the model of git's usage error for an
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
        `#!/bin/sh\nif [ "$1" = merge-tree ]; then echo "error: unknown option \\\`merge-base=x'" >&2; echo "usage: git merge-tree [--write-tree] [<options>] <branch1> <branch2>" >&2; exit 129; fi\nexec '${real}' "$@"\n`,
      );
      chmodSync(join(bin, "git"), 0o755);
      const path = process.env["PATH"];
      process.env["PATH"] = `${bin}${delimiter}${path ?? ""}`;
      try {
        expect(() => replay(moved, b, repo)).toThrow(
          /needs git merge-tree --write-tree --merge-base \(git 2\.40 or newer\)/,
        );
      } finally {
        process.env["PATH"] = path;
      }
    },
  );
});
