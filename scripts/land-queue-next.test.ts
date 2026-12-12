// pnpm land's queue when a red no branch of the stack explains parks the
// stack, and when a test fails on next itself.  The fake Forgejo is land.fake.ts.

import { describe, expect, it } from "vitest";
import { join } from "node:path";
import { git } from "./git.ts";
import { EJECTED, land, LANDED, NO_VERDICT, status } from "./land.ts";
import {
  after,
  branchWith,
  commitOnNext,
  type Fake,
  fake,
  fulfilled,
  main,
  nextLog,
  remote,
  repos,
  root,
  RUN_MS,
  sharing,
  whileRunGoes,
} from "./land.fake.ts";
import { STATE_REF } from "./queue/store.ts";
repos();
describe("pnpm land: the queue", () => {
  describe("a red that no branch of the stack explains", () => {
    /**
     * `names` land at once while a run held by hand keeps queue busy; a and b's
     * stack fails in a flake.  Nothing moves while a parked branch waits, so
     * the callers look every `looksEvery`.
     */
    const parkedAfterFlake = async (names: ReadonlyArray<string>, looksEvery = RUN_MS) => {
      const f = fake();
      const flaky = "packages/core/test/clock.test.ts";
      f.flake = { test: flaky, when: ["a.txt", "b.txt"], times: 1 };
      f.pollMs = looksEvery;
      const dirs = new Map(names.map((n) => [n, branchWith(n)]));
      git(["push", "-q", "forgejo", "next:queue"], main);
      const callers = new Map(["a", "b", "c", "q"].map((n, i) => [n, f.caller(10 + i)]));
      const go = (n: string, front = false, delay = 0) => {
        const c = callers.get(n)!;
        return () =>
          after(c, delay, () =>
            land(n, { keep: true, front }, dirs.get(n) ?? branchWith(n), c.deps),
          );
      };
      return { f, flaky, dirs, callers, go };
    };

    it("with nothing else to move next waits 30 minutes, then stops saying to quarantine the test", async () => {
      const { f, flaky, callers, go } = await parkedAfterFlake(["a", "b"], 10 * RUN_MS);

      const [a, b] = fulfilled(await f.together([go("a"), go("b")]));

      expect(a).toBe(LANDED);
      expect(b).toBe(NO_VERDICT);
      const said = callers.get("b")?.errors.join("\n") ?? "";
      expect(said).toContain(flaky);
      expect(said).toContain("quarantine");
      expect(said).toContain("b's entry stays in the queue");
      expect(f.minutes()).toBeGreaterThanOrEqual(30);
      const look = f.caller(9);
      await status(main, look.deps);
      expect(look.lines.join("\n")).toMatch(
        /1\. b [0-9a-f]{10}, joined .*, parked since .* until next moves: [0-9a-f]{10} failed in packages\/core\/test\/clock\.test\.ts, which no branch of its stack changed, caller/,
      );
      expect(f.violations()).toEqual([]);
    });
  });
});

describe("pnpm land: a test that fails on next itself", () => {
  // Callers wait together only where a journey needs a stack of several:
  // each one waiting spends the test on git processes, which Windows starts
  // slowly.

  /** Lands `n` alone from `dir`, kept for a later call; its result and caller. */
  const alone = async (f: Fake, n: string, pid: number, dir = branchWith(n)) => {
    const caller = f.caller(pid);
    return { result: await land(n, { keep: true }, dir, caller.deps), caller, dir };
  };

  it("an ejection for a test that fails on next counts toward stopping the queue only until next moves again", async () => {
    const f = fake();
    f.pollMs = RUN_MS;
    commitOnNext("z.test.ts", "z");
    f.breaks = [{ files: ["z.test.ts"], test: "z.test.ts" }];
    expect((await alone(f, "x", 10)).result).toBe(EJECTED);
    commitOnNext("w.txt", "w");
    // Had x's ejection still counted, a's would stop the queue.
    expect((await alone(f, "a", 12)).result).toBe(EJECTED);
    expect(f.violations()).toEqual([]);
  });

  it("while a test that fails on next stops the queue, named by its commit when the log holds no landing before it, the fix landed with --front goes first and the stopped stack lands behind it", async () => {
    const f = fake();
    f.pollMs = RUN_MS;
    // z's is on next with no landing in the log, so the one that brought the
    // test may be older.
    commitOnNext("z.test.ts", "z");
    f.breaks = [{ files: ["z.test.ts"], test: "z.test.ts" }];
    // a's ejection is the one since z moved next, so b's red run stops the queue.
    const a = await alone(f, "a", 10);
    expect(a.result).toBe(EJECTED);
    const toldA = a.caller.lines.find((l) => l.startsWith("  z.test.ts: "));
    expect(toldA).toContain("changed by no branch in the stack: it fails on next itself, flaked");
    const b = await alone(f, "b", 11);
    expect(b.result).toBe(NO_VERDICT);
    const toldB = b.caller.lines.find((l) => l.startsWith("  z.test.ts: "));
    expect(toldB).toMatch(/last changed on next in [0-9a-f]+ "z\.test\.ts: z"/);
    expect(toldB).toContain(
      "fails on next itself, or flakes that often: it failed too in a stack of a, which shares no branch with this one",
    );
    expect(b.caller.errors.join("\n")).toMatch(
      /fail on next itself.*z\.test\.ts \(last changed on next in [0-9a-f]{10} "z\.test\.ts: z"\).*pnpm land <branch> --front/,
    );
    // A branch of the stack may break it after all: its owner can take it out.
    expect(b.caller.errors.join("\n")).toContain(
      "if a branch of the stack breaks them after all, its owner takes it out with pnpm land --withdraw <branch>",
    );

    git(["fetch", "-q", "forgejo"], main);
    const qDir = join(root, "q");
    git(["worktree", "add", "-q", "-b", "q", qDir, "forgejo/next"], main);
    git(["rm", "-q", "z.test.ts"], qDir);
    git(["commit", "-qm", "quarantine z.test.ts"], qDir);
    git(["push", "-q", "forgejo", "q"], qDir);
    // A q that never passes the stopped stack fails here rather than waiting forever.
    const start = f.minutes();
    f.onSleep = () => {
      if (f.minutes() - start > 60) throw new Error("q still waits an hour after it joined");
    };
    expect(await land("q", { keep: false, front: true }, qDir, f.caller(20).deps)).toBe(LANDED);

    expect(nextLog().slice(0, 2)).toEqual(["b.txt: b", "quarantine z.test.ts"]);
    expect(f.violations()).toEqual([]);
  });

  it("a branch landed with --front while a stack's run is going waits for that run, then goes ahead of the branch that joined before it", async () => {
    const f = fake();
    const dirs = new Map(["z", "a", "q"].map((n) => [n, branchWith(n)]));
    // a joins while z's run is going, and q after it.
    const joinsAt = (branch: string) =>
      branch === "z" ? 0 : branch === "q" ? RUN_MS / 2 : RUN_MS / 4;
    f.pollMs = RUN_MS;
    const results = fulfilled(
      await f.together(
        [...dirs].map(([n, dir], i) => {
          const c = f.caller(10 + i);
          return () =>
            after(c, joinsAt(n), () => land(n, { keep: true, front: n === "q" }, dir, c.deps));
        }),
      ),
    );

    expect(results).toEqual([LANDED, LANDED, LANDED]);
    // z's alone, which lands, then q and a in one.
    expect(f.queue()).toHaveLength(2);
    expect(nextLog()).toEqual(["a.txt: a", "q.txt: q", "z.txt: z", "base.txt: base"]);
    expect(f.violations()).toEqual([]);
  });

  it("a branch landed with --front while the queue searches a red stack goes first only once the branch that breaks the stack is ejected", async () => {
    const f = fake();
    f.breaks = [{ files: ["b.test.ts"], test: "shared.test.ts" }];
    // a and b both change the test their stack fails in, so the red points
    // at both and the stack is searched.
    const dirs = new Map(["a", "b", "q"].map((n) => [n, n === "q" ? branchWith(n) : sharing(n)]));
    // A run of next held by hand keeps the queue busy while a and b join; q
    // joins while their stack's run is going.
    git(["push", "-q", "forgejo", "next:queue"], main);
    const joinsAt = (branch: string) =>
      branch === "q" ? (RUN_MS * 3) / 2 : branch === "a" ? RUN_MS / 4 : (RUN_MS * 3) / 8;
    f.pollMs = RUN_MS;
    // a's or b's caller that pushes a stack to queue dies once it has: the
    // stack's run goes on, and q's caller carries their entries through the
    // search, which is all the journey needs of them, with fewer git
    // processes.
    f.kill = (pid, point) => pid !== 12 && point === "after pushing queue";
    const results = fulfilled(
      await f.together(
        [...dirs].map(([n, dir], i) => {
          const c = f.caller(10 + i);
          return () =>
            after(c, joinsAt(n), () => land(n, { keep: true, front: n === "q" }, dir, c.deps));
        }),
      ),
    );

    expect(results[2]).toBe(LANDED);
    // a and b, red; a, which lands and ejects b with no run of its own;
    // then q.  Moved first while a and b's stack was red, q would have gone
    // into a new stack with b, which the search then halves again.
    expect(f.queue()).toHaveLength(4);
    expect(nextLog()).toEqual(["q.txt: q", "a.test.ts: a", "base.txt: base"]);
    const said = git(["log", "--reverse", "--format=%B", STATE_REF], main).split("\n");
    const at = (start: string) => said.findIndex((l) => l.startsWith(start));
    expect(at("ejected b ")).toBeGreaterThan(-1);
    expect(at("front q")).toBeGreaterThan(at("ejected b "));
    expect(f.violations()).toEqual([]);
  });

  // Queue runs 6198 (a lone entry, fix/profile-back-row) and 6066 (a stack of three) of
  // 2026-12-02 ejected an entry for tests no entry changed, which next itself failed.
  describe("when the failing tests, which no entry changed, fail alone on next's tip too", () => {
    it("a lone entry is not ejected: the queue stops, saying next itself is red and who last changed the tests, and the entry stays", async () => {
      const f = fake();
      f.probes = true;
      commitOnNext("z.test.ts", "z");
      f.breaks = [{ files: ["z.test.ts"], test: "z.test.ts" }];
      const a = await alone(f, "a", 10);

      expect(a.result).toBe(NO_VERDICT);
      const said = a.caller.errors.join("\n");
      expect(said).toContain("next itself is red");
      expect(said).toMatch(/z\.test\.ts \(last changed on next in [0-9a-f]{10} "z\.test\.ts: z"\)/);
      expect(said).toContain("a's entry stays in the queue");
      // One run alone, on next's own tip, and the branch it ran on is gone.
      expect(f.probeDispatches.map((d) => d.file)).toEqual(["z.test.ts"]);
      expect(f.probeDispatches[0]?.branch).toContain(
        `probe/${git(["rev-parse", "forgejo/next"], main).trim().slice(0, 12)}`,
      );
      expect(git(["branch", "--list", "probe/*"], remote).trim()).toBe("");
      const log = git(["log", "--reverse", "--format=%B", STATE_REF], main);
      expect(log).toMatch(
        /^run z\.test\.ts alone( on \S+)? on next's tip [0-9a-f]{10}, to tell whether next itself is red/m,
      );
      expect(log).not.toMatch(/^ejected /m);
      expect(f.violations()).toEqual([]);
    });

    it("a stack of two is not searched either: its first entry is not ejected for tests that fail on every tip", async () => {
      const f = fake();
      f.probes = true;
      commitOnNext("z.test.ts", "z");
      f.breaks = [{ files: ["z.test.ts"], test: "z.test.ts" }];
      const { results, callers } = await whileRunGoes(f, ["a", "b"], true);

      expect(results).toEqual([NO_VERDICT, NO_VERDICT]);
      expect(callers.map((c) => c.c.errors.join("\n")).join("\n")).toContain("next itself is red");
      // The two tips of the stack and next's: three runs alone, none ejecting anyone.
      expect(f.probeDispatches).toHaveLength(3);
      const log = git(["log", "--reverse", "--format=%B", STATE_REF], main);
      expect(log).not.toMatch(/^ejected /m);
      expect(f.violations()).toEqual([]);
    });

    it("a lone entry whose tests pass alone on next's tip is ejected as before, after the one run alone", async () => {
      const f = fake();
      f.probes = true;
      f.flake = { test: "clock.test.ts", when: ["a.txt"], times: 1 };
      const a = await alone(f, "a", 10);

      expect(a.result).toBe(EJECTED);
      expect(f.probeDispatches).toHaveLength(1);
      expect(f.violations()).toEqual([]);
    });
  });
});
