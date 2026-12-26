// pnpm land's review gate and docsOrTest, which it decides by.  The fake Forgejo
// is land.fake.ts.

import { describe, expect, it } from "vitest";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { git } from "./git.ts";
import { land, LANDED, REFUSED, reviewTrailers, status } from "./land.ts";
import {
  branchWith,
  branchWithFiles,
  commitOnNext,
  fake,
  main,
  remoteRef,
  repos,
  root,
} from "./land.fake.ts";
import { publicScan } from "./queue/public-scan.ts";
import { readState } from "./queue/store.ts";
repos();

describe("pnpm land: the review gate", () => {
  /** A branch of `files`, one commit per message, each message's commit changing its own file. */
  const branchOf = (name: string, ...messages: ReadonlyArray<string>): string => {
    const dir = join(root, name);
    git(["worktree", "add", "-q", "-b", name, dir, "forgejo/next"], main);
    messages.forEach((message, i) => {
      writeFileSync(join(dir, `${name}-${i}.ts`), `${i}`);
      git(["add", "."], dir);
      git(["commit", "-qm", message], dir);
    });
    git(["push", "-q", "forgejo", name], dir);
    return dir;
  };
  const unreviewed = () => {
    const f = fake();
    f.reviews = () => [];
    return f;
  };

  it("a branch with a Reviewed trailer in any one of its commits lands, a trailer anywhere else in a message or under another key counting for nothing", async () => {
    const f = fake();
    f.reviews = reviewTrailers;
    const refused = [
      "",
      "Reviewed-by: someone",
      "Reviewed: ",
      "\nnot a trailer: Reviewed: x",
      "Reviewed: above a paragraph\n\nTests removed:\n- a: b",
    ];
    for (const [i, trailer] of refused.entries()) {
      const dir = branchOf(
        `no${i}`,
        `fix: a change\n\nreads like a review.${trailer === "" ? "" : `\n\n${trailer}`}`,
      );
      expect(await land(`no${i}`, { hold: true, keep: true }, dir, f.deps), trailer).toBe(REFUSED);
    }

    const dir = branchOf(
      "yes",
      "fix: one\n\nReviewed: a fresh review of 3f7721b19, thread abc",
      "fix: two",
    );
    expect(await land("yes", { hold: true, keep: false }, dir, f.deps)).toBe(LANDED);
  });

  it("a branch that changes only docs and tests lands with no trailer, and one that changes a source file too is refused", async () => {
    const f = unreviewed();
    commitOnNext("old.ts", "export {};\n");
    const docs = branchWithFiles("docs", {
      "README.md": "words",
      [["docs", "adr", "0009-x.md"].join("/")]: "why",
      "scripts/x.test.ts": "export {};\n",
      "packages/core/test/helpers.ts": "export {};\n",
      "scripts/land.fake.ts": "export {};\n",
    });
    expect(await land("docs", { hold: true, keep: false }, docs, f.deps)).toBe(LANDED);

    const mixed = branchWithFiles("mixed", {
      "README.md": "words",
      "scripts/real.ts": "export {};\n",
    });
    expect(await land("mixed", { hold: true, keep: false }, mixed, f.deps)).toBe(REFUSED);
    expect(f.errors.join("\n")).toContain('no commit of mixed has a "Reviewed: <the review>"');
    // A test deleted or renamed away from source counts by both its names.
    const moved = join(root, "moved");
    git(["worktree", "add", "-q", "-b", "moved", moved, "forgejo/next"], main);
    git(["mv", "old.ts", "old.test.ts"], moved);
    git(["commit", "-qm", "rename"], moved);
    git(["push", "-q", "forgejo", "moved"], moved);
    expect(await land("moved", { hold: true, keep: false }, moved, f.deps)).toBe(REFUSED);
    expect(f.errors.join("\n")).toContain('no commit of moved has a "Reviewed: <the review>"');
  });

  it("a branch built on a parent that has landed as a copy needs a review of its own: the parent's doesn't pass for it, its own does with its translations and release note committed after it, and docs alone need none", async () => {
    const f = fake();
    f.reviews = reviewTrailers;
    const parent = branchOf("p", "fix: p\n\nReviewed: a fresh review of p", "fix: p, more");
    const childOf = (name: string, file: string, message: string) => {
      const dir = join(root, name);
      git(["worktree", "add", "-q", "-b", name, dir, "p"], main);
      writeFileSync(join(dir, file), name);
      git(["add", "."], dir);
      git(["commit", "-qm", message], dir);
      git(["push", "-q", "forgejo", name], dir);
      return dir;
    };
    const bare = childOf("bare", "bare.ts", "fix: bare");
    const docs = childOf("docs", "docs.md", "docs: docs");
    const reviewed = childOf("own", "own.ts", "fix: own\n\nReviewed: a fresh review of own");
    mkdirSync(join(reviewed, "locales"));
    writeFileSync(join(reviewed, "locales", "pt-BR.json"), "{}");
    git(["add", "."], reviewed);
    git(["commit", "-qm", "chore(i18n): own"], reviewed);
    mkdirSync(join(reviewed, "release-notes"));
    writeFileSync(join(reviewed, "release-notes", "own.fix.txt"), "own");
    git(["add", "."], reviewed);
    git(["commit", "-qm", "docs(release): own"], reviewed);
    git(["push", "-q", "forgejo", "own"], reviewed);
    // So the parent lands as a copy.
    commitOnNext("n.txt", "n");
    expect(await land("p", { hold: true, keep: true }, parent, f.deps)).toBe(LANDED);

    expect(await land("bare", { hold: true, keep: true }, bare, f.deps)).toBe(REFUSED);
    expect(f.errors.join("\n")).toContain('no commit of bare has a "Reviewed: <the review>"');
    expect(await land("docs", { hold: true, keep: true }, docs, f.deps)).toBe(LANDED);
    expect(await land("own", { hold: true, keep: true }, reviewed, f.deps)).toBe(LANDED);
  });

  it("code amended into a commit that landed without needing a review needs one", async () => {
    const f = fake();
    f.reviews = reviewTrailers;
    const dir = branchWithFiles("words", { "words.md": "words" });
    commitOnNext("n.txt", "n");
    expect(await land("words", { hold: true, keep: false }, dir, f.deps)).toBe(LANDED);
    const again = join(root, "again");
    git(["worktree", "add", "-q", "-b", "words", again, "forgejo/next~1"], main);
    writeFileSync(join(again, "words.md"), "words");
    writeFileSync(join(again, "more.ts"), "more");
    git(["add", "."], again);
    git(["commit", "-q", "-C", "forgejo/next"], again);
    git(["push", "-q", "-f", "forgejo", "words"], again);

    expect(await land("words", { hold: true, keep: false }, again, f.deps)).toBe(REFUSED);
    expect(f.errors.join("\n")).toContain('no commit of words has a "Reviewed: <the review>"');
  });

  it("--status lists each branch that joined without a review in the last day, with its reason", async () => {
    const f = unreviewed();
    expect(
      await land(
        "part",
        { hold: true, keep: false, unreviewed: "hotfix" },
        branchWith("part"),
        f.deps,
      ),
    ).toBe(LANDED);

    const look = f.caller(3);
    expect(await status(main, look.deps)).toBe(0);

    expect(look.lines.join("\n")).toMatch(
      /^unreviewed landings, last day:\n {2}.+ UTC unreviewed part at [0-9a-f]{10}: hotfix$/m,
    );
  });
});

describe("pnpm land: what may not go public", () => {
  // A pattern file of the test's own, as the maintainer's names a private host.
  const patternFile = () => {
    const file = join(root, "private-pattern");
    writeFileSync(file, "# hosts\nsecret-host\n");
    return file;
  };
  const scanning = (file = patternFile()) => {
    const f = fake();
    f.privateHits = (folder, base, tip) => publicScan(folder, base, tip, file);
    return f;
  };
  const queued = () => readState(main).state.entries.filter((e) => e.outcome === undefined);
  /** Commits `(file, text, message)` on `branch`, from `from`, pushed; their short shas. */
  const commits = (
    branch: string,
    from: string,
    ...each: ReadonlyArray<readonly [string, string, string]>
  ): { readonly dir: string; readonly shas: ReadonlyArray<string> } => {
    const dir = join(root, branch);
    git(["worktree", "add", "-q", "-b", branch, dir, from], main);
    const shas = each.map(([file, text, message]) => {
      writeFileSync(join(dir, file), text);
      git(["add", "."], dir);
      git(["commit", "-qm", message], dir);
      return git(["rev-parse", "--short=10", "HEAD"], dir).trim();
    });
    git(["push", "-q", "forgejo", branch], dir);
    return { dir, shas };
  };

  it("a branch whose commits would publish a private name is refused with 3 before it joins, naming each commit and where; --unreviewed and --front don't pass it", async () => {
    const f = scanning();
    f.reviews = reviewTrailers;
    const { dir, shas } = commits(
      "leaky",
      "forgejo/next",
      ["a.ts", "export const a = 1;\n", "fix: a\n\nfound on secret-host"],
      ["b.ts", "export const b = 'secret-host';\n", "fix: b"],
    );
    const before = remoteRef("refs/heads/next");

    for (const opts of [
      { keep: true },
      { keep: true, unreviewed: "the reviewer is gone" },
      { keep: true, front: true },
    ]) {
      f.errors.length = 0;
      f.lines.length = 0;
      expect(await land("leaky", opts, dir, f.deps), JSON.stringify(opts)).toBe(REFUSED);
      const said = f.errors.join("\n");
      expect(said).toContain(`${shas[0]} its message: secret-host`);
      expect(said).toContain(`${shas[1]} b.ts: secret-host`);
      expect(said).toContain("amend or reword");
      // Checked before the review gate, so an unreviewed branch isn't said to land.
      expect(f.lines.join("\n")).not.toContain("unreviewed");
    }
    expect(f.asked).toEqual([]);
    expect(queued()).toEqual([]);
    expect(remoteRef("refs/heads/next")).toBe(before);
  });

  it("once amended to name nothing private, a branch the check refused lands", async () => {
    const f = scanning();
    const { dir } = commits("amended", "forgejo/next", [
      "a.ts",
      "export const a = 1;\n",
      "fix: a\n\nfound on secret-host",
    ]);
    expect(await land("amended", { keep: true }, dir, f.deps)).toBe(REFUSED);
    expect(f.errors.join("\n")).toContain("may not go public");

    git(["commit", "-q", "--amend", "-m", "fix: a\n\nfound on the host it runs on"], dir);
    git(["push", "-q", "-f", "forgejo", "amended"], dir);
    expect(await land("amended", { keep: false }, dir, f.deps)).toBe(LANDED);
  });

  it("with no private pattern to check with, every branch is refused, saying the pattern is missing rather than to amend", async () => {
    const f = scanning(join(root, "no-such-pattern"));
    const { dir } = commits("clean", "forgejo/next", ["c.ts", "export {};\n", "fix: c"]);

    expect(await land("clean", { keep: true }, dir, f.deps)).toBe(REFUSED);

    const said = f.errors.join("\n");
    expect(said).toContain("clean can't be checked for what may not go public");
    expect(said).toContain("no-such-pattern");
    expect(said).not.toContain("amend or reword");
    expect(queued()).toEqual([]);
  });

  it("behind a waiting parent only the branch's own commits are checked, and an entry already waiting at its commit isn't checked again", async () => {
    // The parent joins before any pattern names its host, as an entry from before the check did.
    const f = fake();
    const parent = commits("p", "forgejo/next", ["p.ts", "export {};\n", "fix: p on secret-host"]);
    let crashed = false;
    f.kill = (_pid, point) => {
      const now = point === "wrote the state: joined" && !crashed;
      crashed ||= now;
      return now;
    };
    await expect(land("p", { keep: false }, parent.dir, f.deps)).rejects.toThrow();
    const file = patternFile();
    f.privateHits = (folder, base, tip) => publicScan(folder, base, tip, file);

    const child = commits("c", "p", ["c.ts", "export {};\n", "fix: c"]);
    crashed = false;
    await expect(land("c", { keep: false, after: "p" }, child.dir, f.deps)).rejects.toThrow();
    expect(queued().map((e) => e.branch)).toEqual(["p", "c"]);

    // The parent again, at the commit it waits at: followed, not refused.
    f.errors.length = 0;
    f.kill = () => true;
    await expect(land("p", { keep: false }, parent.dir, f.deps)).rejects.toThrow();
    expect(f.errors.join("\n")).not.toContain("may not go public");
    f.kill = undefined;

    // A newer commit of the child that names the host is its own, and refused.
    writeFileSync(join(child.dir, "c.ts"), "export const c = 'secret-host';\n");
    git(["commit", "-qam", "fix: c again"], child.dir);
    git(["push", "-q", "forgejo", "c"], child.dir);
    const newer = git(["rev-parse", "--short=10", "HEAD"], child.dir).trim();
    expect(await land("c", { keep: false, after: "p" }, child.dir, f.deps)).toBe(REFUSED);
    const said = f.errors.join("\n");
    expect(said).toContain(`${newer} c.ts: secret-host`);
    expect(said).not.toContain(parent.shas[0]);
  });
});
