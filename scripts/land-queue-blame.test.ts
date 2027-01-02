// pnpm land's queue: whom a red stack's failing test points at (the files a
// branch changed, the code it imports), a branch landed --after its parent,
// and a conflict with one ahead.  The fake Forgejo is land.fake.ts.

import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { POLL_MS } from "./ci-wait.ts";
import { git, gitOk } from "./git.ts";
import {
  EJECTED,
  land,
  LANDED,
  NO_VERDICT,
  REFUSED,
  status,
  STILL_WAITING,
  verdictOf,
  withdrawLanding,
} from "./land.ts";
import {
  heldRun,
  after,
  branchWith,
  branchWithFiles,
  commit,
  commitFilesOnNext,
  type Fake,
  fake,
  fulfilled,
  main,
  nextLog,
  remote,
  repos,
  root,
  RUN_MS,
  whileRunGoes,
  writeStateNow,
} from "./land.fake.ts";
import { readState, STATE_REF } from "./queue/store.ts";
repos();

const stateLog = (): string => git(["log", "--format=%B", STATE_REF], main);

/** The stacks pushed to `queue` holding `branch` before the queue's log first says `until`. */
const stacksWith = (branch: string, until: RegExp): ReadonlyArray<string> => {
  const log = git(["log", "--reverse", "--format=%B", STATE_REF], main).split("\n");
  const end = log.findIndex((l) => until.test(l));
  const shas = (end < 0 ? log : log.slice(0, end)).flatMap((l) => {
    const m = /^push (\S+) to queue \((.*)\)$/.exec(l);
    return m !== null && (m[2] ?? "").split(", ").includes(branch) ? [m[1] ?? ""] : [];
  });
  return [...new Set(shas)];
};

/** x.test.ts imports a's and b's code, y.test.ts c's. */
const XY = {
  "scripts/x.test.ts": 'import "./a.ts";\nimport "./b.ts";\n',
  "scripts/y.test.ts": 'import "./c.ts";\n',
};
const scriptBranch = (n: string) =>
  branchWithFiles(n, { [`scripts/${n}.ts`]: `export const ${n} = 1;\n` });
/** The stacks pushed to queue, by their branches, in order, after the held run. */
const pushed = (): ReadonlyArray<string | undefined> =>
  [
    ...new Map(
      [
        ...git(["log", "--reverse", "--format=%B", STATE_REF], main).matchAll(
          /^push ([0-9a-f]{10}) to queue \((.+)\)$/gm,
        ),
      ].map((m) => [m[1], m[2]]),
    ).values(),
  ].slice(1);

describe("pnpm land: the queue", () => {
  it.each([
    ["fails alone on that branch's tip and passes on next's", "breaks"],
    ["passes alone on every tip, as a flake does", "flakes"],
    ["fails alone on next's tip too", "next"],
    [
      "fails alone on that branch's tip, though another test of its file fails alone on every tip and on next's, as a flake hitting the runs alone does",
      "others",
    ],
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
          {
            files: how === "next" ? [] : ["c.txt"],
            test: "x.test.ts",
            job: "windows suite",
          },
          ...(how === "others"
            ? [{ files: [], test: "x.test.ts > other", aloneOnly: true as const }]
            : []),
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
      if (how === "breaks" || how === "others") {
        expect(results).toEqual([LANDED, EJECTED]);
        expect(said).toMatch(
          /^ejected c \(8\): stack [0-9a-f]{10} failed in x\.test\.ts, whose failing test fails alone on c's tip and passes alone on the tip before it/m,
        );
        const c = callers.find((x) => x.n === "c")?.c.errors.join("\n") ?? "";
        expect(c).toMatch(
          /failed in x\.test\.ts, whose failing test fails alone on c's tip and passes alone on the tip before it/,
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

  it("a red stack cut short twice with no failing test named, while running a test file only one branch changed both times, ejects that branch and says so, and the other lands on one more run", async () => {
    const f = fake();
    // The held run's is the first queue run; the stack of both is cut short in
    // its run and its run again, both times while running the queue's screens
    // test (land.fake.ts, `CUT_SHORT_RECORD`).
    let runs = 0;
    f.queueRuns = () => {
      runs += 1;
      return runs === 2 || runs === 3 ? "failure" : undefined;
    };
    const { results, callers } = await whileRunGoes(f, ["c", "d"], false, (n) =>
      n === "c"
        ? branchWithFiles("c", { "packages/renderer/test/screens/queue.test.ts": "c" })
        : branchWith(n),
    );

    expect(results).toEqual([EJECTED, LANDED]);
    // The held run, the stack of both and its run again, and d alone: no search.
    expect(f.queue()).toHaveLength(4);
    expect(f.violations()).toEqual([]);
    const c = callers.find((x) => x.n === "c")?.c;
    expect(c?.errors.join("\n")).toContain(
      "was cut short twice, naming no failing test, with packages/renderer/test/screens/queue.test.ts still running both times, and c is the only branch of that stack whose changes touch it",
    );
    expect(git(["log", "--format=%B", STATE_REF], main)).toMatch(
      /^ejected c \(8\): stack [0-9a-f]{10} was cut short twice, naming no failing test, with packages\/renderer\/test\/screens\/queue\.test\.ts still running both times, which only c changed of its entries/m,
    );
  });

  it("a red stack cut short, whose run again fails in a test only Windows failed, which imports code only one branch changed, runs that test alone on each tip and on next's before ejecting that branch", async () => {
    commitFilesOnNext({
      "dep.ts": "export const dep = 1;\n",
      "x.test.ts": 'import { dep } from "./dep.ts";\nvoid dep;\n',
    });
    const f = fake();
    f.probes = true;
    f.breaks = [{ files: ["c.txt"], test: "x.test.ts", job: "windows suite" }];
    // The held run's is the first queue run; the stack of both's is cut short (land.fake.ts, `CUT_SHORT_RECORD`).
    let runs = 0;
    f.queueRuns = () => {
      runs += 1;
      return runs === 2 ? "failure" : undefined;
    };
    const { results } = await whileRunGoes(f, ["d", "c"], false, (n) =>
      n === "c"
        ? branchWithFiles("c", { "c.txt": "c", "dep.ts": "export const dep = 2;\n" })
        : branchWith(n),
    );

    expect(results).toEqual([LANDED, EJECTED]);
    // The stack's two tips and next's.
    expect(f.probeDispatches.map((d) => [d.file, d.runner])).toEqual(
      Array(3).fill(["x.test.ts", "windows-suite"]),
    );
    expect(f.violations()).toEqual([]);
    expect(git(["log", "--format=%B", STATE_REF], main)).toMatch(
      /^ejected c \(8\): stack [0-9a-f]{10} failed in x\.test\.ts, whose failing test fails alone on c's tip and passes alone on the tip before it/m,
    );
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

  it("two branches of a red stack that each broke a test of their own are both ejected on that one run, and the third lands on one more", async () => {
    const f = fake();
    f.breaks = [
      { files: ["a.test.ts", "c.test.ts"], test: "a.test.ts\nc.test.ts" },
      { files: ["a.test.ts"], test: "a.test.ts" },
      { files: ["c.test.ts"], test: "c.test.ts" },
    ];
    const { results } = await whileRunGoes(f, ["a", "b", "c"]);

    expect(results).toEqual([EJECTED, LANDED, EJECTED]);
    // The held run, the stack of three, and b alone.
    expect(f.queue()).toHaveLength(3);
    expect(f.violations()).toEqual([]);
  });

  it("a red stack's branch that neither changed nor reaches its failing test leaves the search at once: the halves are made of the branches that reach it, and it lands as any other once the search ends", async () => {
    commitFilesOnNext(XY);
    const f = fake();
    f.breaks = [{ files: ["scripts/b.ts"], test: "scripts/x.test.ts", job: "linux suite" }];
    const { results } = await whileRunGoes(f, ["c", "a", "b"], false, (n) =>
      branchWithFiles(n, { [`scripts/${n}.ts`]: `export const ${n} = 1;\n` }),
    );

    expect(results).toEqual([LANDED, LANDED, EJECTED]);
    expect(f.violations()).toEqual([]);
    const log = git(["log", "--reverse", "--format=%B", STATE_REF], main);
    expect(log).toMatch(
      /^ {2}cleared c from the search: no failing test file \(scripts\/x\.test\.ts\) is among its changes or reaches them, so it waits outside the search until it ends$/m,
    );
    // After the red stack, the held run aside: a alone, the half of the suspects a and b, not c,
    // its first entry; then c waits as any entry.
    const pushes = new Map(
      [...log.matchAll(/^push ([0-9a-f]{10}) to queue \((.+)\)$/gm)].map((m) => [m[1], m[2]]),
    );
    expect([...pushes.values()].slice(1, 4)).toEqual(["c, a, b", "a", "c, b"]);
  });

  it("a red stack's branch behind the others that neither changed nor reaches its failing test is never the one a run of that test alone names: the branch that broke it is ejected, and the cleared one lands", async () => {
    commitFilesOnNext(XY);
    const f = fake();
    f.probes = true;
    f.breaks = [{ files: ["scripts/b.ts"], test: "scripts/x.test.ts", job: "linux suite" }];
    const { results } = await whileRunGoes(f, ["a", "b", "c"], false, (n) =>
      branchWithFiles(n, { [`scripts/${n}.ts`]: `export const ${n} = 1;\n` }),
    );

    expect(results).toEqual([LANDED, EJECTED, LANDED]);
    expect(f.violations()).toEqual([]);
    expect(git(["log", "--format=%B", STATE_REF], main)).toMatch(
      /^ejected b \(\d+\): stack [0-9a-f]{10} failed in scripts\/x\.test\.ts, whose failing test fails alone on b's tip/m,
    );
  });

  it.each([
    ["adds a file vitest.config.ts runs as a setup", { "scripts/setup.ts": "export {};\n" }],
    ["renames a file no failing test imports", "rename"],
  ] as const)(
    "a red stack's branch that %s stays in the search, as what may fail any test, and is ejected when it breaks the stack",
    async (_, change) => {
      commitFilesOnNext({
        ...XY,
        "scripts/old.ts": "export const old = 1;\n",
        "scripts/y.test.ts": 'import "./c.ts";\nimport "./d.ts";\n',
        "vitest.config.ts": 'export default { test: { globalSetup: ["scripts/setup.ts"] } };\n',
      });
      const f = fake();
      const marker = change === "rename" ? "scripts/c.ts" : "scripts/setup.ts";
      f.breaks = [{ files: [marker], test: "scripts/x.test.ts", job: "linux suite" }];
      const { results } = await whileRunGoes(f, ["c", "a", "b"], false, (n) => {
        if (n !== "c") return scriptBranch(n);
        if (change !== "rename") return branchWithFiles(n, change);
        const dir = branchWithFiles(n, { "scripts/d.ts": "export const d = 1;\n" });
        git(["mv", "scripts/old.ts", "scripts/c.ts"], dir);
        git(["commit", "-qm", "rename"], dir);
        git(["push", "-q", "forgejo", n], dir);
        return dir;
      });

      expect(results).toEqual([EJECTED, LANDED, LANDED]);
      expect(f.violations()).toEqual([]);
      expect(git(["log", "--format=%B", STATE_REF], main)).not.toMatch(/^ {2}cleared /m);
      // The halving's first half is c, the first entry, not a.
      expect(pushed()[1]).toBe("c");
    },
  );

  it("a stop while a red stack's search runs ends the search: the fix landed --front to clear it stacks first, and the cleared branch lands too", async () => {
    commitFilesOnNext(XY);
    const f = fake();
    f.probes = true;
    // x.test.ts fails on next itself, so the run alone on next's tip fails too, and the queue stops.
    f.breaks = [{ files: [], test: "scripts/x.test.ts", job: "linux suite" }];
    const { results } = await whileRunGoes(f, ["c", "a", "b"], false, scriptBranch);
    expect(results).toEqual([NO_VERDICT, NO_VERDICT, NO_VERDICT]);
    expect(git(["log", "--format=%B", STATE_REF], main)).toMatch(/^ {2}cleared c from the search/m);

    // The fix quarantines the test.
    f.breaks = [];
    const fix = f.caller(20);
    expect(
      await land("fix", { hold: true, keep: true, front: true }, branchWith("fix"), fix.deps),
    ).toBe(LANDED);
    expect(pushed().at(-1)).toBe("fix, c, a, b");
    expect(f.violations()).toEqual([]);
  });

  it("a branch landed --after its parent joins at once, and waits, out of stacks, when the parent's stack fails and the parent is ejected, which --status says with the command, until the parent joins again and lands, then lands behind it", async () => {
    const f = fake();
    f.breaks = [{ files: ["p.test.ts"], test: "p.test.ts" }];
    await heldRun(f);
    f.pollMs = RUN_MS;
    const parent = branchWith("p", "p.test.ts", "p");
    const child = branchWith("c", "c.test.ts", "c");
    const [pc, cc, look] = [f.caller(10), f.caller(11), f.caller(12)];

    const [p, c] = fulfilled(
      await f.together<number | ReadonlyArray<number>>([
        async () => {
          const first = await land("p", { hold: true, keep: true }, parent, pc.deps);
          await status(main, look.deps);
          f.breaks = [];
          commit(parent, "p.test.ts", "p, fixed");
          git(["push", "-q", "forgejo", "p"], parent);
          return [first, await land("p", { hold: true, keep: true }, parent, pc.deps)];
        },
        // One look later, so p's entry is the one it joins behind.
        () =>
          after(cc, POLL_MS, () =>
            land("c", { hold: true, keep: true, after: "p" }, child, cc.deps),
          ),
      ]),
    );

    expect([p, c]).toEqual([[EJECTED, LANDED], LANDED]);
    expect(f.violations()).toEqual([]);
    expect(look.lines.join("\n")).toMatch(
      /^ {2}\d+\. c [0-9a-f]{10}, joined .*, after p, out of stacks until p joins again: p's entry left the queue without landing \(ejected\); pnpm land p lands it again$/m,
    );
    expect(nextLog()).toEqual([
      "c.test.ts: c",
      "p.test.ts: p, fixed",
      "p.test.ts: p",
      "base.txt: base",
    ]);
    expect(git(["log", "--format=%B", STATE_REF], main)).not.toMatch(/^ejected c /m);
  });

  it("a branch landed --after its parent that lands records the parent commit it was built on, and goes in once the parent has, rebased onto the new next, with the parent's commits landed once", async () => {
    const f = fake();
    await heldRun(f);
    f.pollMs = RUN_MS;
    const parent = branchWith("p");
    const builtOn = git(["rev-parse", "p"], main).trim();
    const child = join(root, "c");
    git(["worktree", "add", "-q", "-b", "c", child, "p"], main);
    commit(child, "c.txt", "c");
    git(["push", "-q", "forgejo", "c"], child);
    const [pc, cc] = [f.caller(10), f.caller(11)];

    const results = fulfilled(
      await f.together([
        () => land("p", { hold: true, keep: true }, parent, pc.deps),
        () =>
          after(cc, POLL_MS, () =>
            land("c", { hold: true, keep: true, after: "p" }, child, cc.deps),
          ),
      ]),
    );

    expect(results).toEqual([LANDED, LANDED]);
    expect(f.violations()).toEqual([]);
    expect(nextLog().slice(0, 3)).toEqual(["c.txt: c", "p.txt: p", "base.txt: base"]);
    // The child checks only its own change.
    expect(f.relatedCalls).toEqual([["p.txt"], ["c.txt"]]);
    // What a parent joining again at a rewritten commit is checked against.
    expect(readState(main).state.entries.find((e) => e.branch === "c")?.on).toBe(builtOn);
  });

  describe("--after a parent still in its checks", () => {
    /** `p` from next, and `c` on it with one commit, both pushed: the parent's commit and the child's folders. */
    const chain = () => {
      const parent = branchWith("p");
      const child = join(root, "c");
      git(["worktree", "add", "-q", "-b", "c", child, "p"], main);
      commit(child, "c.txt", "c");
      git(["push", "-q", "forgejo", "c"], child);
      return { parent, child, sha: git(["rev-parse", "HEAD"], parent).trim() };
    };
    /** `p` joins as caller `pid`, which dies on joining, and is withdrawn: its entry leaves unlanded; the withdrawal's code. */
    const withdrawn = async (f: Fake, parent: string, pid: number): Promise<number> => {
      const pc = f.caller(pid);
      f.kill = (k, point) => k === pid && point === "wrote the state: joined";
      await expect(land("p", { hold: true, keep: true }, parent, pc.deps)).rejects.toThrow();
      f.kill = undefined;
      return withdrawLanding(main, "p", pc.deps);
    };
    const started = async () => {
      const f = fake();
      await heldRun(f);
      f.pollMs = RUN_MS;
      return f;
    };

    it("is refused with 3 when its parent leaves the queue unlanded while it waits", async () => {
      const f = await started();
      const { parent, child } = chain();
      const cc = f.caller(11);
      const results = fulfilled(
        await f.together([
          () => land("c", { hold: true, keep: true, after: "p" }, child, cc.deps),
          () => after(f.caller(10), POLL_MS, () => withdrawn(f, parent, 10)),
        ]),
      );
      expect(results).toEqual([REFUSED, LANDED]);
      expect(cc.errors.join("\n")).toContain("p left the queue without landing (withdrawn)");
    });

    it("is refused with 3 by its landing's own deadline, not later, when its parent never joins", async () => {
      const f = await started();
      const { child } = chain();
      const start = f.clock.now;
      const cc = f.caller(11);
      const deps = { ...cc.deps, until: start + 20 * RUN_MS };
      expect(await land("c", { hold: true, keep: true, after: "p" }, child, deps)).toBe(REFUSED);
      expect(cc.errors.join("\n")).toContain(
        "p hadn't joined the queue by the end of this landing's wait",
      );
      expect(f.clock.now - start).toBeLessThanOrEqual(21 * RUN_MS);
    });

    it("never counts an entry its parent left before it started, and joins behind the parent's new one", async () => {
      const f = await started();
      const { parent, child } = chain();
      expect(await withdrawn(f, parent, 9)).toBe(LANDED);
      const [pc, cc] = [f.caller(10), f.caller(11)];
      const results = fulfilled(
        await f.together([
          () => land("c", { hold: true, keep: true, after: "p" }, child, cc.deps),
          () => after(pc, POLL_MS, () => land("p", { hold: true, keep: true }, parent, pc.deps)),
        ]),
      );
      expect(results).toEqual([LANDED, LANDED]);
      expect(nextLog().slice(0, 2)).toEqual(["c.txt: c", "p.txt: p"]);
    });

    // What judges a stack before GitHub may see it (public-twin.ts) reads the
    // range an entry joined with: with the parent's commits in it, the
    // parent's review passed for an unreviewed child's.
    it("joins with its own commits alone when its parent landed while it was checked", async () => {
      const f = await started();
      const { parent, child } = chain();
      const [pc, cc] = [f.caller(10), f.caller(11)];
      // It looks again only once the parent has landed.
      const deps = { ...cc.deps, pollMs: 20 * RUN_MS };
      const results = fulfilled(
        await f.together([
          () => land("c", { hold: true, keep: true, after: "p" }, child, deps),
          () => after(pc, POLL_MS, () => land("p", { hold: true, keep: true }, parent, pc.deps)),
        ]),
      );
      expect(results).toEqual([LANDED, LANDED]);
      expect(cc.lines.join("\n")).toContain("p landed while c was checked");
      const c = readState(main).state.entries.find((e) => e.branch === "c");
      expect(git(["log", "--format=%s", `${c?.base}..${c?.vetted}`], main).trim()).toBe("c.txt: c");
    });

    it("is refused with 3 when its parent joins at a rewritten commit that doesn't hold the one it was checked from", async () => {
      const f = await started();
      const { parent, child } = chain();
      const [pc, cc] = [f.caller(10), f.caller(11)];
      const rewritten = async () => {
        git(["reset", "-q", "--hard", "forgejo/next"], parent);
        commit(parent, "p2.txt", "p2");
        git(["push", "-q", "-f", "forgejo", "p"], parent);
        return land("p", { hold: true, keep: true }, parent, pc.deps);
      };
      const [code] = fulfilled(
        await f.together([
          () => land("c", { hold: true, keep: true, after: "p" }, child, cc.deps),
          () => after(pc, POLL_MS, rewritten),
        ]),
      );
      expect(code).toBe(REFUSED);
      expect(cc.errors.join("\n")).toMatch(/p joined at [0-9a-f]{10}, which doesn't hold/);
    });

    it.each([
      [
        "rebased onto a newer next",
        (parent: string) => {
          commitFilesOnNext({ "n.txt": "n" });
          git(["rebase", "-q", "forgejo/next"], parent);
        },
      ],
      [
        "amended, so no commit of it keeps its patch",
        (parent: string) => {
          writeFileSync(join(parent, "p.txt"), "p, changed");
          git(["commit", "-q", "-a", "--amend", "--no-edit"], parent);
        },
      ],
    ])(
      "is refused with 3, before any check, when its parent is out of the queue and %s past the commits it carries; a branch that carries none of the parent's commits joins as any branch",
      async (_how, rewrite) => {
        const f = fake();
        const { parent, child } = chain();
        // Pushed as it was, then rewritten and pushed again; it hasn't joined since.
        git(["push", "-q", "forgejo", "p"], parent);
        rewrite(parent);
        git(["push", "-q", "-f", "forgejo", "p"], parent);
        f.toolsTests = () => ["packages/core/test/media.tools.test.ts"];
        const cc = f.caller(11);

        expect(await land("c", { hold: true, keep: true, after: "p" }, child, cc.deps)).toBe(
          REFUSED,
        );

        expect(cc.errors.join("\n")).toMatch(
          /c carries an older p than forgejo's [0-9a-f]{10}, and p isn't in the queue.*Rebase it on p/,
        );
        expect(f.relatedCalls).toEqual([]);
        expect(f.toolsCalls).toEqual([]);
        expect(readState(main).state.entries.filter((e) => e.branch === "c")).toEqual([]);

        const other = branchWith("o");
        const oc = f.caller(12);
        expect(await land("o", { hold: true, keep: false, after: "p" }, other, oc.deps)).toBe(
          LANDED,
        );
        expect(oc.lines.join("\n")).toContain("nothing waits for p, so o joins as any branch does");
      },
    );

    it("is refused with 3, before any check, when its parent waits in the queue at a rewritten commit past the ones it carries", async () => {
      const f = fake();
      const { parent, child } = chain();
      git(["push", "-q", "forgejo", "p"], parent);
      writeFileSync(join(parent, "p.txt"), "p, changed");
      git(["commit", "-q", "-a", "--amend", "--no-edit"], parent);
      git(["push", "-q", "-f", "forgejo", "p"], parent);
      f.kill = (k, point) => k === 10 && point === "wrote the state: joined";
      await expect(
        land("p", { hold: true, keep: true }, parent, f.caller(10).deps),
      ).rejects.toThrow();
      f.kill = undefined;
      f.relatedCalls.length = 0;
      const cc = f.caller(11);

      expect(await land("c", { hold: true, keep: true, after: "p" }, child, cc.deps)).toBe(REFUSED);

      expect(cc.errors.join("\n")).toMatch(
        new RegExp(
          `c carries an older p than the queue's ${git(["rev-parse", "--short=10", "forgejo/p"], main).trim()}, which waits.*Rebase it on p`,
        ),
      );
      expect(f.relatedCalls).toEqual([]);
      expect(readState(main).state.entries.filter((e) => e.branch === "c")).toEqual([]);
    });

    it("joins at once, as any branch, when its parent landed as copies and its branch on forgejo moved on since", async () => {
      const f = fake();
      const { parent, child } = chain();
      commitFilesOnNext({ "n.txt": "n" });
      expect(await land("p", { hold: true, keep: true }, parent, f.deps)).toBe(LANDED);
      commit(parent, "p2.txt", "p2");
      git(["push", "-q", "forgejo", "p"], parent);
      const cc = f.caller(11);
      expect(await land("c", { hold: true, keep: false, after: "p" }, child, cc.deps)).toBe(LANDED);
      expect(cc.errors.join("\n")).not.toContain("carries an older p");
      expect(cc.lines.join("\n")).not.toContain("hasn't joined the queue yet");
    });

    it("joins at once, as any branch, when its parent landed as copies whose context next had changed first, and its branch on forgejo moved on since", async () => {
      const f = fake();
      const lines = (change: Record<number, string>) =>
        Array.from({ length: 10 }, (_, i) => change[i + 1] ?? `line ${i + 1}`).join("\n") + "\n";
      commitFilesOnNext({ "s.txt": lines({}) });
      const parent = branchWithFiles("p", { "s.txt": lines({ 6: "p" }) });
      const sha = git(["rev-parse", "HEAD"], parent).trim();
      const child = join(root, "c");
      git(["worktree", "add", "-q", "-b", "c", child, "p"], main);
      commit(child, "c.txt", "c");
      git(["push", "-q", "forgejo", "c"], child);
      commitFilesOnNext({ "s.txt": lines({ 3: "next" }) });
      expect(await land("p", { hold: true, keep: false }, parent, f.deps)).toBe(LANDED);
      // Pushed again on its landed commit, as a later part of its batch.
      const again = join(root, "p-again");
      git(["worktree", "add", "-q", "--detach", again, sha], main);
      commit(again, "p2.txt", "p2");
      git(["push", "-q", "forgejo", "HEAD:refs/heads/p"], again);
      const cc = f.caller(11);
      expect(await land("c", { hold: true, keep: false, after: "p" }, child, cc.deps)).toBe(LANDED);
      expect(cc.errors.join("\n")).not.toContain("carries an older p");
    });

    it("is refused with 3, before any check, when it carries a parent's commit that landed and one after it that didn't, or an amend of the one that landed", async () => {
      const f = fake();
      const { parent, child: _ } = chain();
      const landedAt = git(["rev-parse", "HEAD"], parent).trim();
      commitFilesOnNext({ "n.txt": "n" });
      expect(await land("p", { hold: true, keep: false }, parent, f.deps)).toBe(LANDED);
      /** A child of the parent's commits `base` plus one of its own, with forgejo's p one commit past them. */
      const carrying = (name: string, make: (dir: string) => void) => {
        const dir = join(root, name);
        git(["worktree", "add", "-q", "--detach", dir, landedAt], main);
        make(dir);
        commit(dir, "p3.txt", name);
        git(["push", "-q", "-f", "forgejo", "HEAD:refs/heads/p"], dir);
        git(["checkout", "-q", "-b", name, "HEAD~1"], dir);
        commit(dir, `${name}.txt`, name);
        git(["push", "-q", "forgejo", name], dir);
        return dir;
      };
      const cases: ReadonlyArray<[string, (dir: string) => void]> = [
        ["later", (dir) => commit(dir, "p2.txt", "p2")],
        [
          "amended",
          (dir) => {
            writeFileSync(join(dir, "p.txt"), "p, changed");
            spawnSync("git", ["commit", "-q", "-a", "--amend", "--no-edit"], {
              cwd: dir,
              env: { ...process.env, GIT_COMMITTER_DATE: "2030-01-01T00:00:00Z" },
            });
          },
        ],
      ];
      for (const [name, make] of cases) {
        const dir = carrying(name, make);
        const cc = f.caller(20);
        expect(await land(name, { hold: true, keep: true, after: "p" }, dir, cc.deps)).toBe(
          REFUSED,
        );
        expect(cc.errors.join("\n")).toContain(`${name} carries an older p than forgejo's`);
      }
    });

    it("joins behind its parent built on the commit the parent's stack lands, while a newer commit of the parent waits on that stack", async () => {
      const f = fake();
      const { parent, child, sha } = chain();
      f.kill = (k, point) => k === 10 && point === "wrote the state: joined";
      await expect(
        land("p", { hold: true, keep: true }, parent, f.caller(10).deps),
      ).rejects.toThrow();
      f.kill = undefined;
      commit(parent, "p2.txt", "p2");
      git(["push", "-q", "forgejo", "p"], parent);
      const newer = git(["rev-parse", "HEAD"], parent).trim();
      writeStateNow(
        (s) => ({
          ...s,
          entries: s.entries.map((e) =>
            e.branch === "p" ? { ...e, newer: { vetted: newer, base: e.base } } : e,
          ),
          stacks: [
            { sha: "0".repeat(40), ids: s.entries.map((e) => e.id), tips: [sha], pushed: 0 },
          ],
        }),
        "p's stack runs; its newer commit waits",
      );
      f.relatedCalls.length = 0;
      f.kill = (k, point) => k === 11 && point === "wrote the state: joined";
      await expect(
        land("c", { hold: true, keep: true, after: "p" }, child, f.caller(11).deps),
      ).rejects.toThrow();
      expect(readState(main).state.entries.filter((e) => e.branch === "c")).toHaveLength(1);
    });
  });

  it.each([
    [
      "joined --after it while its stack's run went, so the queue's order no longer makes that stack",
      true,
    ],
    [
      "joined --after it before its stack was made, so that stack holds a branch carrying its commits",
      false,
    ],
  ])(
    "a branch a red stack blames for a test it changed is ejected, never stacked again at the commit that failed, when a branch %s; a newer commit of it stacks again, and the branch joined after it lands behind it without what the newer commit deleted",
    async (_, late) => {
      const f = fake();
      f.probes = true;
      f.breaks = [{ files: ["a.test.ts", "a-bug.txt"], test: "a.test.ts" }];
      const a = branchWithFiles("a", { "a.test.ts": "a", "a-bug.txt": "bug" });
      const child = join(root, "e");
      git(["worktree", "add", "-q", "-b", "e", child, "a"], main);
      commit(child, "e.test.ts", "e");
      git(["push", "-q", "forgejo", "e"], child);
      const others = ["b", "c", "d"].map((n) => ({ n, dir: branchWith(n, `${n}.test.ts`, n) }));
      await heldRun(f);
      f.pollMs = RUN_MS;
      const ac = f.caller(10);
      const ec = f.caller(11);
      const results = fulfilled(
        await f.together([
          () => land("a", { hold: true, keep: true }, a, ac.deps),
          () =>
            after(ec, late ? 2 * RUN_MS : POLL_MS, () =>
              land("e", { keep: true, after: "a" }, child, ec.deps),
            ),
          ...others.map(({ n, dir }, i) => {
            const c = f.caller(12 + i);
            return () =>
              after(c, 2 * POLL_MS, () => land(n, { hold: true, keep: true }, dir, c.deps));
          }),
        ]),
      );

      // e's landing returns once joined; e carries a's commits, so it waits out of stacks until a joins again.
      expect(results).toEqual([EJECTED, LANDED, LANDED, LANDED, LANDED]);
      expect(verdictOf("e", main, ec.deps)).toBe(STILL_WAITING);
      expect(stacksWith("a", /^ejected a \(8\)/)).toHaveLength(1);
      expect(stateLog()).toMatch(/^ejected a \(8\).*a\.test\.ts/m);
      expect(f.probeDispatches).toEqual([]);

      git(["rm", "-q", "a-bug.txt"], a);
      git(["commit", "-qm", "a: fixed"], a);
      git(["push", "-q", "forgejo", "a"], a);
      // e waits for a, so it goes right behind a's new entry and lands with it.
      expect(await land("a", { hold: true, keep: true }, a, ac.deps)).toBe(LANDED);
      expect(verdictOf("e", main, ec.deps)).toBe(LANDED);
      expect(gitOk(["cat-file", "-e", "next:e.test.ts"], remote)).toBe(true);
      expect(gitOk(["cat-file", "-e", "next:a-bug.txt"], remote)).toBe(false);
      expect(f.violations()).toEqual([]);
    },
  );

  it("a branch landed --after a parent nothing waits for says so and lands as any branch does", async () => {
    const dir = branchWith("a");
    const f = fake();

    expect(await land("a", { hold: true, keep: false, after: "ghost" }, dir, f.deps)).toBe(LANDED);
    expect(f.lines.join("\n")).toContain("nothing waits for ghost, so a joins as any branch does");
    expect(await land("b", { hold: true, keep: false, after: "b" }, branchWith("b"), f.deps)).toBe(
      REFUSED,
    );
    expect(f.errors.join("\n")).toContain("b can't be landed after itself");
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
