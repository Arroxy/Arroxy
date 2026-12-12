// pnpm land's queue: whom a red stack's failing test points at (the files a
// branch changed, the code it imports), a branch landed --after its parent,
// and a conflict with one ahead.  The fake Forgejo is land.fake.ts.

import { describe, expect, it } from "vitest";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { POLL_MS } from "./ci-wait.ts";
import { git } from "./git.ts";
import { CONFLICT, EJECTED, land, LANDED, NO_VERDICT, REFUSED } from "./land.ts";
import {
  after,
  branchWith,
  branchWithFiles,
  commit,
  commitFilesOnNext,
  fake,
  fulfilled,
  main,
  nextLog,
  repos,
  root,
  RUN_MS,
  whileRunGoes,
} from "./land.fake.ts";
import { STATE_REF } from "./queue/store.ts";
repos();
describe("pnpm land: the queue", () => {
  it("a red stack whose failing test one branch changed ejects that branch at once and says why, and the other lands on one more run", async () => {
    const f = fake();
    f.breaks = [{ files: ["c.test.ts"], test: "c.test.ts" }];
    const { results, callers } = await whileRunGoes(f, ["c", "d"]);

    expect(results).toEqual([EJECTED, LANDED]);
    // The held run, the stack of both, and d alone: halving would take c alone as well.
    expect(f.queue()).toHaveLength(3);
    expect(f.violations()).toEqual([]);
    expect(nextLog()).toEqual(["d.test.ts: d", "base.txt: base"]);
    const c = callers.find((x) => x.n === "c")?.c;
    const said = c?.errors.join("\n") ?? "";
    expect(said).toContain("ejected on blame, with no search");
    expect(said).toMatch(
      /failed in c\.test\.ts, and c is the only branch of that stack whose changes touch it/,
    );
    expect(said).toContain("land it again with pnpm land c");
    expect(git(["log", "--format=%B", STATE_REF], main)).toMatch(
      /^ejected c \(8\): stack [0-9a-f]{10} failed in c\.test\.ts, which only c changed of its entries, so c is ejected on blame/m,
    );
  });

  it("a red stack whose failing test, failed on Linux, no branch changed but imports code only one branch changed ejects that branch at once, saying it imports it, and the other lands on one more run", async () => {
    commitFilesOnNext({
      "dep.ts": "export const dep = 1;\n",
      "x.test.ts": 'import { dep } from "./dep.ts";\nvoid dep;\n',
    });
    const f = fake();
    f.breaks = [{ files: ["c.txt"], test: "x.test.ts", job: "linux suite" }];
    const { results, callers } = await whileRunGoes(f, ["c", "d"], false, (n) =>
      n === "c"
        ? branchWithFiles("c", { "c.txt": "c", "dep.ts": "export const dep = 2;\n" })
        : branchWith(n),
    );

    expect(results).toEqual([EJECTED, LANDED]);
    // The held run, the stack of both, and d alone: no search.
    expect(f.queue()).toHaveLength(3);
    expect(f.violations()).toEqual([]);
    const c = callers.find((x) => x.n === "c")?.c;
    expect(c?.errors.join("\n")).toContain(
      "c is the only branch of that stack whose changes it imports, directly or through other files",
    );
    expect(git(["log", "--format=%B", STATE_REF], main)).toMatch(
      /^ejected c \(8\): stack [0-9a-f]{10} failed in x\.test\.ts, which only c's changes reach, through what they import, of its entries/m,
    );
    expect(c?.errors.join("\n")).not.toContain("may be a flake");
  });

  it.each([
    ["fails alone on that branch's tip and passes on next's", "breaks"],
    ["passes alone on every tip, as a flake does", "flakes"],
    ["fails alone on next's tip too", "next"],
  ] as const)(
    "a red stack whose failing test only Windows failed, which no branch changed but imports code only one branch changed, runs that test alone on each tip and on next's on Windows before ejecting anyone: it %s",
    async (_, how) => {
      commitFilesOnNext({
        "dep.ts": "export const dep = 1;\n",
        "x.test.ts": 'import { dep } from "./dep.ts";\nvoid dep;\n',
      });
      const f = fake();
      f.probes = true;
      if (how === "flakes") f.flake = { test: "x.test.ts", when: ["c.txt"], times: 1 };
      else
        f.breaks = [
          { files: how === "breaks" ? ["c.txt"] : [], test: "x.test.ts", job: "windows suite" },
        ];
      const { results, callers } = await whileRunGoes(f, ["d", "c"], false, (n) =>
        n === "c"
          ? branchWithFiles("c", { "c.txt": "c", "dep.ts": "export const dep = 2;\n" })
          : branchWith(n),
      );

      // The stack's two tips and next's.
      expect(f.probeDispatches.map((d) => [d.file, d.runner])).toEqual(
        Array(3).fill(["x.test.ts", how === "flakes" ? "windows" : "windows-suite"]),
      );
      expect(f.violations()).toEqual([]);
      const said = git(["log", "--format=%B", STATE_REF], main);
      if (how === "breaks") {
        expect(results).toEqual([LANDED, EJECTED]);
        expect(said).toMatch(
          /^ejected c \(8\): stack [0-9a-f]{10} failed in x\.test\.ts, which fails alone on c's tip and passes alone on the tip before it/m,
        );
        const c = callers.find((x) => x.n === "c")?.c.errors.join("\n") ?? "";
        expect(c).toMatch(
          /failed in x\.test\.ts, which fails alone on c's tip and passes alone on the tip before it/,
        );
        expect(c).not.toContain("with no search");
      } else if (how === "flakes") {
        expect(results).toEqual([LANDED, LANDED]);
        expect(said).not.toMatch(/^ejected /m);
      } else {
        expect(results).toEqual([NO_VERDICT, NO_VERDICT]);
        expect(callers.map((x) => x.c.errors.join("\n")).join("\n")).toContain(
          "next itself is red",
        );
        expect(said).not.toMatch(/^ejected /m);
      }
    },
  );

  it("a red stack whose failing test, failed on Linux, is a screens file that imports no renderer source, when only one branch changed renderer source, ejects that branch at once, and the other lands on one more run", async () => {
    mkdirSync(join(main, "packages/renderer/src"), { recursive: true });
    mkdirSync(join(main, "packages/renderer/test/screens"), { recursive: true });
    commitFilesOnNext({
      "packages/renderer/src/panel.tsx": "export const Panel = 1;\n",
      "packages/renderer/test/screens/pane.test.ts": "export {};\n",
    });
    const f = fake();
    f.breaks = [
      { files: ["c.txt"], test: "packages/renderer/test/screens/pane.test.ts", job: "linux suite" },
    ];
    const { results, callers } = await whileRunGoes(f, ["c", "d"], false, (n) =>
      n === "c"
        ? branchWithFiles("c", {
            "c.txt": "c",
            "packages/renderer/src/panel.tsx": "export const Panel = 2;\n",
          })
        : branchWith(n),
    );

    expect(results).toEqual([EJECTED, LANDED]);
    // The held run, the stack of both, and d alone: no search.
    expect(f.queue()).toHaveLength(3);
    expect(f.violations()).toEqual([]);
    const c = callers.find((x) => x.n === "c")?.c;
    expect(c?.errors.join("\n")).toContain(
      "c is the only branch of that stack whose changes it imports, directly or through other files",
    );
    expect(c?.errors.join("\n")).not.toContain("may be a flake");
  });

  it("a red stack whose failing test, failed on Linux, scans the renderer's source from disk, when only one branch changed that source, ejects that branch at once and doesn't call it a flake, and the other lands on one more run", async () => {
    mkdirSync(join(main, "packages/renderer/src"), { recursive: true });
    mkdirSync(join(main, "packages/renderer/test"), { recursive: true });
    commitFilesOnNext({
      "packages/renderer/src/panel.tsx": "export const Panel = 1;\n",
      "packages/renderer/test/controls.test.ts": "export {};\n",
    });
    const f = fake();
    f.breaks = [
      { files: ["c.txt"], test: "packages/renderer/test/controls.test.ts", job: "linux suite" },
    ];
    const { results, callers } = await whileRunGoes(f, ["c", "d"], false, (n) =>
      n === "c"
        ? branchWithFiles("c", {
            "c.txt": "c",
            "packages/renderer/src/panel.tsx": "export const Panel = 2;\n",
          })
        : branchWith(n),
    );

    expect(results).toEqual([EJECTED, LANDED]);
    // The held run, the stack of both, and d alone: no search.
    expect(f.queue()).toHaveLength(3);
    expect(f.violations()).toEqual([]);
    const said = callers.find((x) => x.n === "c")?.c.errors.join("\n") ?? "";
    expect(said).toContain("c is the only branch of that stack whose changes it imports");
    expect(said).not.toContain("may be a flake");
    expect(git(["log", "--format=%B", STATE_REF], main)).not.toContain("maybe a flake");
  });

  it("a red stack whose failing test imports a harness that every test of its folder imports, which one branch changed, is halved, since any of those tests would name that branch", async () => {
    const importing = 'import { h } from "./harness.ts";\nvoid h;\n';
    commitFilesOnNext({
      "harness.ts": "export const h = 1;\n",
      "x.test.ts": importing,
      "t1.test.ts": importing,
      "t2.test.ts": importing,
      "t3.test.ts": importing,
    });
    const f = fake();
    f.breaks = [{ files: ["c.txt"], test: "x.test.ts" }];
    const { results } = await whileRunGoes(f, ["c", "d"], false, (n) =>
      n === "c"
        ? branchWithFiles("c", { "c.txt": "c", "harness.ts": "export const h = 2;\n" })
        : branchWith(n),
    );

    expect(results).toEqual([EJECTED, LANDED]);
    // The held run, the stack of both, c alone, then d alone: blame would have skipped c alone.
    expect(f.queue()).toHaveLength(4);
    expect(f.violations()).toEqual([]);
  });

  it("a branch landed --after its parent joins at once, lands in a stack behind it, and is ejected with it when the parent's stack fails", async () => {
    const f = fake();
    f.breaks = [{ files: ["p.test.ts"], test: "p.test.ts" }];
    git(["push", "-q", "forgejo", "next:queue"], main);
    f.pollMs = RUN_MS;
    const parent = branchWith("p", "p.test.ts", "p");
    const child = branchWith("c", "c.test.ts", "c");
    const [pc, cc] = [f.caller(10), f.caller(11)];

    const [p, c] = fulfilled(
      await f.together([
        () => land("p", { keep: true }, parent, pc.deps),
        // One look later, so p's entry is the one it joins behind.
        () => after(cc, POLL_MS, () => land("c", { keep: true, after: "p" }, child, cc.deps)),
      ]),
    );

    expect([p, c]).toEqual([EJECTED, EJECTED]);
    expect(f.violations()).toEqual([]);
    expect(nextLog()).toEqual(["base.txt: base"]);
    expect(cc.errors.join("\n")).toContain("c was landed after p, whose entry left the queue");
    expect(git(["log", "--format=%B", STATE_REF], main)).toMatch(
      /^ejected c \(8\): its parent p, which it was joined after, left the queue without landing/m,
    );
  });

  it("a branch landed --after its parent that lands goes in once the parent has, rebased onto the new next, with the parent's commits landed once", async () => {
    const f = fake();
    git(["push", "-q", "forgejo", "next:queue"], main);
    f.pollMs = RUN_MS;
    const parent = branchWith("p");
    const child = join(root, "c");
    git(["worktree", "add", "-q", "-b", "c", child, "p"], main);
    commit(child, "c.txt", "c");
    git(["push", "-q", "forgejo", "c"], child);
    const [pc, cc] = [f.caller(10), f.caller(11)];

    const results = fulfilled(
      await f.together([
        () => land("p", { keep: true }, parent, pc.deps),
        () => after(cc, POLL_MS, () => land("c", { keep: true, after: "p" }, child, cc.deps)),
      ]),
    );

    expect(results).toEqual([LANDED, LANDED]);
    expect(f.violations()).toEqual([]);
    expect(nextLog().slice(0, 3)).toEqual(["c.txt: c", "p.txt: p", "base.txt: base"]);
    // The child checks only its own change.
    expect(f.relatedCalls).toEqual([["p.txt"], ["c.txt"]]);
  });

  it("a branch landed --after a parent nothing waits for says so and lands as any branch does", async () => {
    const dir = branchWith("a");
    const f = fake();

    expect(await land("a", { keep: false, after: "ghost" }, dir, f.deps)).toBe(LANDED);
    expect(f.lines.join("\n")).toContain("nothing waits for ghost, so a joins as any branch does");
    expect(await land("b", { keep: false, after: "b" }, branchWith("b"), f.deps)).toBe(REFUSED);
    expect(f.errors.join("\n")).toContain("b can't be landed after itself");
  });

  it("a branch that conflicts with one ahead of it waits for that one to land, then is ejected with 4", async () => {
    const f = fake();
    const dirs = ["a", "b"].map((n) => branchWith(n, "clash.txt", n));
    const callers = [f.caller(10), f.caller(11)];

    const results = fulfilled(
      await f.together(
        ["a", "b"].map((n, i) => () => land(n, { keep: true }, dirs[i] ?? "", callers[i]!.deps)),
      ),
    );

    expect(results).toEqual([LANDED, CONFLICT]);
    expect(nextLog()[0]).toBe("clash.txt: a");
    expect(f.violations()).toEqual([]);
    const said = git(["log", "--reverse", "--format=%B", STATE_REF], main).split("\n");
    const at = (start: string) => said.findIndex((l) => l.startsWith(start));
    expect(at("landed a ")).toBeGreaterThan(-1);
    expect(at("conflict b ")).toBeGreaterThan(at("landed a "));
  });

  it("an ejected branch that changes none of the failing tests' files is told it may be a flake, and landing the same tree again on an unmoved next is ejected at once, with no new run", async () => {
    const dir = branchWith("part");
    const f = fake();
    f.breaks = [{ files: ["part.txt"], test: "packages/core/test/clock.test.ts" }];

    expect(await land("part", { keep: false }, dir, f.deps)).toBe(EJECTED);

    const said = f.errors.join("\n");
    expect(said).toContain("may be a flake");
    expect(said).toContain("  packages/core/test/clock.test.ts: part changes none of it");
    expect(said).toContain("never repeated");
    expect(said).toContain("manual.yml");
    expect(f.queue()).toHaveLength(1);

    const again = f.caller(2);
    expect(await land("part", { keep: false }, dir, again.deps)).toBe(EJECTED);
    expect(f.queue()).toHaveLength(1);
    expect(f.violations()).toEqual([]);
  });
  it("a test a branch breaks through code it doesn't change, failing in every red stack holding that branch, points at that branch once those stacks aren't one search's halves, and its ejection isn't called a flake", async () => {
    const f = fake();
    // a breaks a test of its own, so it is ejected midway: the stacks after
    // it, w's, are of a different makeup from those before.
    f.breaks = [
      { files: ["w.test.ts"], test: "packages/core/test/clock.test.ts" },
      { files: ["a.test.ts"], test: "a.test.ts" },
    ];
    const { results, callers } = await whileRunGoes(f, ["a", "w"], true);

    expect(results).toEqual([EJECTED, EJECTED]);
    expect(git(["log", "--format=%B", STATE_REF], main)).toMatch(
      /^ {2}packages\/core\/test\/clock\.test\.ts: fails in every red stack holding w, \d of them/m,
    );
    const w = callers.find((c) => c.n === "w")?.c;
    expect(w?.errors.join("\n")).toContain("packages/core/test/clock.test.ts > breaks");
    expect(w?.errors.join("\n")).not.toContain("may be a flake");
    expect(f.violations()).toEqual([]);
  });
});
