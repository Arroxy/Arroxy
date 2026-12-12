// pnpm land's queue, from the callers' side: a caller that waits 110 minutes,
// and a stack with no verdict.  The fake Forgejo is land.fake.ts.

import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { git } from "./git.ts";
import { land, LANDED, NO_VERDICT, STILL_WAITING, status, waitFor } from "./land.ts";
import {
  after,
  branchWith,
  fake,
  fulfilled,
  main,
  MINUTE,
  T0,
  nextLog,
  remoteRef,
  repos,
  RUN_MS,
} from "./land.fake.ts";
import { readState } from "./queue/store.ts";
repos();
describe("pnpm land: a long wait", () => {
  it("a land or --wait still waiting 110 minutes after it started exits 6, saying to follow on with --wait, and the entry stays and lands for the --wait that follows it", async () => {
    const f = fake();
    const a = branchWith("a");
    const b = branchWith("b");
    // Looks 10 minutes apart: each look is a round of git processes.
    f.pollMs = 10 * MINUTE;
    // Every run waits 90 minutes for a runner after its first job, so b,
    // behind a's stack, is still waiting at 110 minutes.
    f.queueRuns = () => "between";
    const first = f.caller(10);
    const behind = f.caller(11);
    const watcher = f.caller(12);

    const results = fulfilled(
      await f.together([
        () => land("a", { keep: false }, a, first.deps),
        () => after(behind, RUN_MS / 2, () => land("b", { keep: false }, b, behind.deps)),
        () => after(watcher, RUN_MS, () => waitFor("b", main, watcher.deps)),
      ]),
    );

    expect(results).toEqual([LANDED, STILL_WAITING, STILL_WAITING]);
    expect(f.minutes()).toBeGreaterThanOrEqual(110);
    expect(f.minutes()).toBeLessThan(120);
    expect(behind.errors.join("\n")).toContain(
      "still waiting in the queue: follow it with pnpm land --wait b",
    );
    expect(watcher.errors.join("\n")).toContain(
      "still waiting in the queue: follow it with pnpm land --wait b",
    );
    expect(readState(main).state.entries.find((e) => e.branch === "b")?.outcome).toBeUndefined();

    f.dead.add(behind.deps.self.pid);
    // Nothing is asserted until b lands, about 75 minutes on.
    f.pollMs = 30 * MINUTE;
    const waiter = f.caller(13);
    expect(await waitFor("b", main, waiter.deps)).toBe(LANDED);
    expect(nextLog()).toEqual(["b.txt: b", "a.txt: a", "base.txt: base"]);
    expect(existsSync(b)).toBe(false);
    expect(f.violations()).toEqual([]);
  });
});

describe("pnpm land: the 110 minutes end", () => {
  it("on the move that brings next to the caller's commit: the caller follows on and lands, rather than say it still waits", async () => {
    const f = fake();
    const a = branchWith("a");
    const b = branchWith("b");
    // Looks 20 minutes apart put the look that advances next to b, after
    // a's long run and b's own, at 120 minutes.
    f.pollMs = 20 * MINUTE;
    // Only the first stack's run is long.
    let long = true;
    f.queueRuns = () => {
      if (!long) return undefined;
      long = false;
      return "between";
    };
    const first = f.caller(10);
    const behind = f.caller(11);

    const results = fulfilled(
      await f.together([
        () => land("a", { keep: false }, a, first.deps),
        () => after(behind, RUN_MS / 2, () => land("b", { keep: false }, b, behind.deps)),
      ]),
    );

    expect(results).toEqual([LANDED, LANDED]);
    expect(f.minutes()).toBeGreaterThan(110);
    expect(nextLog()).toEqual(["b.txt: b", "a.txt: a", "base.txt: base"]);
    expect(f.violations()).toEqual([]);
  });

  it("when an older checkout's land handed over the time it stops by: land and --wait both stop then", async () => {
    const f = fake();
    const a = branchWith("a");
    f.pollMs = 5 * MINUTE;
    f.queueRuns = () => "between";

    expect(await land("a", { keep: false }, a, { ...f.deps, until: T0 + 20 * MINUTE })).toBe(
      STILL_WAITING,
    );
    expect(f.minutes()).toBeLessThan(30);
    const until = T0 + (f.minutes() + 20) * MINUTE;
    const waiter = f.caller(2);
    expect(await waitFor("a", main, { ...waiter.deps, until })).toBe(STILL_WAITING);
    expect(f.minutes()).toBeLessThan(50);
  });

  it("while Forgejo is out of reach: the caller still exits 6 on time, its entry staying", async () => {
    const f = fake();
    const a = branchWith("a");
    const b = branchWith("b");
    f.pollMs = 5 * MINUTE;
    f.queueRuns = () => "between";
    let down = false;
    f.onSleep = () => {
      if (!down && f.minutes() >= 102) {
        down = true;
        f.outage(29);
      }
    };
    const first = f.caller(10);
    const behind = f.caller(11);

    const results = fulfilled(
      await f.together([
        () => land("a", { keep: false }, a, first.deps),
        () => after(behind, RUN_MS / 2, () => land("b", { keep: false }, b, behind.deps)),
      ]),
    );

    expect(results[1]).toBe(STILL_WAITING);
    expect(f.minutes()).toBeLessThan(120);
    expect(behind.errors.join("\n")).toContain("Forgejo is out of reach");
    expect(readState(main).state.entries.find((e) => e.branch === "b")?.outcome).toBeUndefined();
  });
});

describe("pnpm land: a stack with no verdict", () => {
  it.each([
    ["whose run never shows", "never"],
    ["whose run was cancelled with no failure", "cancelled"],
  ] as const)("a stack %s gets one dispatch, whose run lands it", async (_n, first) => {
    const dir = branchWith("part");
    const sha = git(["rev-parse", "HEAD"], dir).trim();
    const f = fake();
    f.queueRuns = (_sha, n) => (n === 0 ? first : undefined);

    expect(await land("part", { keep: false }, dir, f.deps)).toBe(LANDED);

    expect(f.dispatches).toEqual(["check.yml on queue"]);
    expect(remoteRef("refs/heads/next")).toBe(sha);
    expect(f.violations()).toEqual([]);
  });

  it("a stack with no run after a push and a dispatch stops the queue: exit 2 says the entry stays, and --status says why", async () => {
    const dir = branchWith("part");
    const before = remoteRef("refs/heads/next");
    const f = fake();
    f.queueRuns = () => "never";

    expect(await land("part", { keep: false }, dir, f.deps)).toBe(NO_VERDICT);

    expect(f.dispatches).toHaveLength(1);
    expect(f.errors.join("\n")).toContain("part's entry stays in the queue");
    expect(remoteRef("refs/heads/next")).toBe(before);
    const look = f.caller(2);
    await status(main, look.deps);
    expect(look.lines.join("\n")).toMatch(/stopped: no run of .* after a push and a dispatch/);
  });

  it("a run still going an hour after its push stops the queue with 2, and the entry stays", async () => {
    const dir = branchWith("part");
    const f = fake();
    f.queueRuns = () => "hang";
    f.pollMs = 5 * MINUTE;

    expect(await land("part", { keep: false }, dir, f.deps)).toBe(NO_VERDICT);

    expect(f.minutes()).toBeGreaterThan(60);
    expect(f.errors.join("\n")).toContain("still going 60 minutes");
    expect(readState(main).state.entries[0]?.outcome).toBeUndefined();
  });

  it("a run whose later jobs wait 90 minutes for a runner after its first ran is waited for, and lands", async () => {
    const dir = branchWith("part");
    const sha = git(["rev-parse", "HEAD"], dir).trim();
    const f = fake();
    f.queueRuns = () => "between";
    f.pollMs = 5 * MINUTE;

    expect(await land("part", { keep: false }, dir, f.deps)).toBe(LANDED);

    expect(f.minutes()).toBeGreaterThan(90);
    expect(remoteRef("refs/heads/next")).toBe(sha);
    expect(f.violations()).toEqual([]);
  });
});
