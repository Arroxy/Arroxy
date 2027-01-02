// pnpm land's queue when a red no branch of the stack explains parks the
// stack, and when a test fails on next itself.  The fake Forgejo is land.fake.ts.

import { describe, expect, it } from "vitest";
import { join } from "node:path";
import { git } from "./git.ts";
import { EJECTED, land, LANDED, NO_VERDICT, status } from "./land.ts";
import {
  heldRun,
  after,
  branchWith,
  commitOnNext,
  type Fake,
  fake,
  fulfilled,
  main,
  nextLog,
  repos,
  root,
  RUN_MS,
} from "./land.fake.ts";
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
      await heldRun(f);
      const callers = new Map(["a", "b", "c", "q"].map((n, i) => [n, f.caller(10 + i)]));
      const go = (n: string, front = false, delay = 0) => {
        const c = callers.get(n)!;
        return () =>
          after(c, delay, () =>
            f.landed(n, { keep: true, front }, dirs.get(n) ?? branchWith(n), c),
          );
      };
      return { f, flaky, dirs, callers, go };
    };

    it("with nothing else to move next waits 30 minutes, then stops saying to quarantine the test", async () => {
      const { f, flaky, callers, go } = await parkedAfterFlake(["a", "b"], 10 * RUN_MS);

      const [a, b] = fulfilled(await f.together([go("a"), go("b")]));

      expect(a).toBe(LANDED);
      expect(b).toBe(NO_VERDICT);
      // The queue's driver ran in whichever process started it.
      const said = [...callers.values()].map((c) => c.errors.join("\n")).join("\n");
      expect(said).toContain(flaky);
      expect(said).toContain("quarantine");
      expect(said).toContain("the waiting entries stay in the queue");
      expect(f.minutes()).toBeGreaterThanOrEqual(30);
      const look = f.caller(9);
      await status(main, look.deps);
      expect(look.lines.join("\n")).toMatch(
        /1\. b [0-9a-f]{10}, joined .*, parked since .* until next moves: [0-9a-f]{10} failed in packages\/core\/test\/clock\.test\.ts, which no branch of its stack changed$/m,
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
    return { result: await f.landed(n, { keep: true }, dir, caller), caller, dir };
  };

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
    expect(await land("q", { hold: true, keep: false, front: true }, qDir, f.caller(20).deps)).toBe(
      LANDED,
    );

    expect(nextLog().slice(0, 2)).toEqual(["b.txt: b", "quarantine z.test.ts"]);
    expect(f.violations()).toEqual([]);
  });
});
