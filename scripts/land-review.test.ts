// pnpm land's review gate and docsOrTest, which it decides by.  The fake Forgejo
// is land.fake.ts.

import { describe, expect, it } from "vitest";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { git } from "./git.ts";
import { docsOrTest, land, LANDED, REFUSED, reviewTrailers, status } from "./land.ts";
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
import { readState, STATE_REF } from "./queue/store.ts";
repos();

/** The queue's whole log: each state change's message, which the flow collector reads. */
const stateLog = (): string => git(["log", "--format=%B", STATE_REF], main);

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
  const queued = () => readState(main).state.entries.filter((e) => e.outcome === undefined);

  it("a branch no commit of which carries a Reviewed trailer is refused with 3 before any wait, saying how a review is recorded and how to land without one", async () => {
    const dir = branchWith("part");
    const f = unreviewed();
    const before = remoteRef("refs/heads/next");

    expect(await land("part", { keep: false }, dir, f.deps)).toBe(REFUSED);

    expect(f.errors.join("\n")).toMatch(/no commit of part has a "Reviewed: <the review>" trailer/);
    expect(f.errors.join("\n")).toContain('pnpm land part --unreviewed "<why>"');
    expect(f.asked).toEqual([]);
    expect(queued()).toEqual([]);
    expect(remoteRef("refs/heads/next")).toBe(before);
  });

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
      expect(await land(`no${i}`, { keep: true }, dir, f.deps), trailer).toBe(REFUSED);
    }

    const dir = branchOf(
      "yes",
      "fix: one\n\nReviewed: a fresh review of 3f7721b19, thread abc",
      "fix: two",
    );
    expect(await land("yes", { keep: false }, dir, f.deps)).toBe(LANDED);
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
    expect(await land("docs", { keep: false }, docs, f.deps)).toBe(LANDED);

    const mixed = branchWithFiles("mixed", {
      "README.md": "words",
      "scripts/real.ts": "export {};\n",
    });
    expect(await land("mixed", { keep: false }, mixed, f.deps)).toBe(REFUSED);
    expect(f.errors.join("\n")).toContain('no commit of mixed has a "Reviewed: <the review>"');
    // A test deleted or renamed away from source counts by both its names.
    const moved = join(root, "moved");
    git(["worktree", "add", "-q", "-b", "moved", moved, "forgejo/next"], main);
    git(["mv", "old.ts", "old.test.ts"], moved);
    git(["commit", "-qm", "rename"], moved);
    git(["push", "-q", "forgejo", "moved"], moved);
    expect(await land("moved", { keep: false }, moved, f.deps)).toBe(REFUSED);
    expect(f.errors.join("\n")).toContain('no commit of moved has a "Reviewed: <the review>"');
  });

  it("--unreviewed lands a branch with no review, writes its reason to the queue's log for the flow's digest, and says so; a branch that needs none writes nothing", async () => {
    const f = unreviewed();
    const dir = branchWith("part");
    expect(
      await land(
        "part",
        { keep: false, unreviewed: "the reviewer is gone,\nthe queue is red" },
        dir,
        f.deps,
      ),
    ).toBe(LANDED);

    const sha = git(["rev-parse", "--short=10", "forgejo/next"], main).trim();
    expect(stateLog()).toMatch(
      new RegExp(`^unreviewed part at ${sha}: the reviewer is gone, the queue is red$`, "m"),
    );
    expect(f.lines.join("\n")).toContain(
      "landing part unreviewed: the reviewer is gone, the queue is red",
    );

    const docs = branchWithFiles("docs", { "README.md": "words" });
    expect(await land("docs", { keep: false, unreviewed: "not needed" }, docs, f.deps)).toBe(
      LANDED,
    );
    expect(stateLog()).not.toContain("unreviewed docs");
    const reviewed = fake();
    expect(
      await land(
        "again",
        { keep: false, unreviewed: "not needed" },
        branchWith("again"),
        reviewed.deps,
      ),
    ).toBe(LANDED);
    expect(stateLog()).not.toContain("unreviewed again");
  });

  it("--front is no exception: it is refused without a trailer, and lands with --unreviewed, logged", async () => {
    const f = unreviewed();
    const dir = branchWith("fix");
    expect(await land("fix", { keep: false, front: true }, dir, f.deps)).toBe(REFUSED);
    expect(queued()).toEqual([]);
    expect(
      await land("fix", { keep: false, front: true, unreviewed: "quarantine" }, dir, f.deps),
    ).toBe(LANDED);
    expect(stateLog()).toMatch(/^unreviewed fix at [0-9a-f]{10}: quarantine$/m);
  });

  it("a branch landed --after a reviewed parent is judged on its own commits: the parent's review is not its", async () => {
    const f = fake();
    f.reviews = reviewTrailers;
    const parent = branchOf("p", "p\n\nReviewed: a fresh review of p");
    let crashed = false;
    f.kill = (_pid, point) => {
      const now = point === "wrote the state: joined" && !crashed;
      crashed ||= now;
      return now;
    };
    await expect(land("p", { keep: false }, parent, f.deps)).rejects.toThrow();
    f.kill = undefined;
    const child = join(root, "c");
    git(["worktree", "add", "-q", "-b", "c", child, "p"], main);
    writeFileSync(join(child, "c.ts"), "c");
    git(["add", "."], child);
    git(["commit", "-qm", "c"], child);
    git(["push", "-q", "forgejo", "c"], child);

    expect(await land("c", { keep: false, after: "p" }, child, f.deps)).toBe(REFUSED);

    expect(f.errors.join("\n")).toContain('no commit of c has a "Reviewed: <the review>" trailer');
  });

  it("running pnpm land again, with no flag, follows an entry that joined unreviewed and logs the bypass once", async () => {
    const f = unreviewed();
    const dir = branchWith("part");
    let crashed = false;
    f.kill = (_pid, point) => {
      const now = point === "wrote the state: joined" && !crashed;
      crashed ||= now;
      return now;
    };
    await expect(
      land("part", { keep: false, unreviewed: "hotfix" }, dir, f.deps),
    ).rejects.toThrow();
    expect(queued().map((e) => e.branch)).toEqual(["part"]);

    expect(await land("part", { keep: false }, dir, f.deps)).toBe(LANDED);

    expect(stateLog().match(/^unreviewed part at /gm)).toHaveLength(1);
  });

  it("--unreviewed on a branch that needs no bypass says so and logs nothing", async () => {
    const f = fake();
    expect(
      await land("part", { keep: false, unreviewed: "to be safe" }, branchWith("part"), f.deps),
    ).toBe(LANDED);
    expect(f.lines.join("\n")).toContain("--unreviewed isn't needed: part is reviewed");
    expect(stateLog()).not.toContain("unreviewed part");
  });

  it("--status lists each branch that joined without a review in the last day, with its reason", async () => {
    const f = unreviewed();
    expect(
      await land("part", { keep: false, unreviewed: "hotfix" }, branchWith("part"), f.deps),
    ).toBe(LANDED);

    const look = f.caller(3);
    expect(await status(main, look.deps)).toBe(0);

    expect(look.lines.join("\n")).toMatch(
      /^unreviewed landings, last day:\n {2}.+ UTC unreviewed part at [0-9a-f]{10}: hotfix$/m,
    );
  });
});

describe("docsOrTest", () => {
  it.each([
    ["README.md", true],
    [["docs", "adr", "0001-x.md"].join("/"), true],
    [["docs", "diagram.png"].join("/"), true],
    ["scripts/land.test.ts", true],
    ["packages/core/test/helpers.ts", true],
    ["packages/renderer/test/screens/pane.test.tsx", true],
    ["scripts/land.fake.ts", true],
    ["scripts/fixtures/vitest.log", true],
    ["scripts/land.ts", false],
    ["packages/core/src/test.ts", false],
    ["packages/core/src/contest/a.ts", false],
    ["vitest.config.ts", false],
    ["package.json", false],
    [".forgejo/workflows/check.yml", false],
  ])("%s is a doc or a test: %s", (path, expected) => {
    expect(docsOrTest(path)).toBe(expected);
  });
});
