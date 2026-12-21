// pnpm land's queue, from the callers' side: a caller that waits 110 minutes,
// and a stack with no verdict.  The fake Forgejo is land.fake.ts.

import { describe, expect, it } from "vitest";
import { holdQueue, land, LANDED, STILL_WAITING, status, waitFor } from "./land.ts";
import {
  after,
  branchWith,
  fake,
  fulfilled,
  main,
  MINUTE,
  T0,
  remoteRef,
  repos,
  RUN_MS,
} from "./land.fake.ts";
import { readState } from "./queue/store.ts";
repos();

describe("pnpm land: the 110 minutes end", () => {
  it("a queue held by hand pushes no stack while its caller waits, and lands it once let go", async () => {
    const f = fake();
    const a = branchWith("a");
    const holder = f.caller(2);
    expect(await holdQueue(main, "next is replaced", holder.deps)).toBe(LANDED);
    expect(holder.lines).toEqual([
      "the queue is held: by hand: next is replaced; pnpm land --go moves it again",
    ]);

    const caller = f.caller(3);
    expect(await land("a", { keep: false }, a, caller.deps)).toBe(LANDED);
    expect(await waitFor("a", main, { ...f.caller(5).deps, until: T0 + 20 * MINUTE })).toBe(
      STILL_WAITING,
    );
    expect(f.queue()).toEqual([]);
    expect(caller.lines.join("\n")).toContain("the queue is held: by hand: next is replaced");

    expect(await holdQueue(main, undefined, f.caller(4).deps)).toBe(LANDED);
    expect(await waitFor("a", main, f.caller(6).deps)).toBe(LANDED);
    expect(f.queue()).toHaveLength(1);
  });

  it("while Forgejo is out of reach: --wait still exits 6 on time, the entry staying", async () => {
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
        () => after(behind, RUN_MS, () => waitFor("b", main, f.caller(12).deps)),
      ]),
    );

    expect(results[2]).toBe(STILL_WAITING);
    expect(f.minutes()).toBeLessThan(120);
    expect(first.errors.join("\n")).toContain("Forgejo is out of reach");
    expect(readState(main).state.entries.find((e) => e.branch === "b")?.outcome).toBeUndefined();
  });
});

describe("pnpm land: a stack with no verdict", () => {
  it("a stack whose run says nothing of its code twice, in different ways, holds the queue, ejecting no one; --status says why and to run --go, and --go runs it again, which lands it", async () => {
    const dir = branchWith("part");
    const before = remoteRef("refs/heads/next");
    const f = fake();
    f.queueRuns = (_sha, n) => (n === 0 ? "failure" : n === 1 ? "outage" : undefined);

    expect(await land("part", { keep: false }, dir, f.caller(3).deps)).toBe(LANDED);
    expect(await waitFor("part", main, { ...f.caller(7).deps, until: T0 + 60 * MINUTE })).toBe(
      STILL_WAITING,
    );
    expect(f.dispatches).toEqual(["check.yml on queue"]);
    expect(remoteRef("refs/heads/next")).toBe(before);
    expect(readState(main).state.entries[0]?.outcome).toBeUndefined();
    const look = f.caller(4);
    await status(main, look.deps);
    expect(look.lines.join("\n")).toMatch(
      /held: .* failed twice naming no failing test, cut short or its runners lost in different ways, so no branch is blamed .*: see to CI, then pnpm land --go runs the stack again/,
    );

    expect(await holdQueue(main, undefined, f.caller(5).deps)).toBe(LANDED);
    expect(await waitFor("part", main, f.caller(6).deps)).toBe(LANDED);
    expect(f.dispatches).toEqual(["check.yml on queue", "check.yml on queue"]);
    expect(f.violations()).toEqual([]);
  });
});
