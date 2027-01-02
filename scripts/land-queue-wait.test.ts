// pnpm land's queue, from the callers' side: a caller that waits 110 minutes,
// and a stack with no verdict.  The fake Forgejo is land.fake.ts.

import { describe, expect, it } from "vitest";
import {
  groupQueue,
  holdQueue,
  land,
  LANDED,
  STILL_WAITING,
  status,
  waitFor,
  withdrawLanding,
} from "./land.ts";
import {
  after,
  branchWith,
  branchWithFiles,
  commitFilesOnNext,
  fake,
  fulfilled,
  main,
  MINUTE,
  T0,
  remoteRef,
  repos,
  RUN_MS,
  sharing,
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

  it("a held queue opened for a group lands what waits as one stack, holds itself again for the same reason, and leaves a branch that joined meanwhile waiting", async () => {
    const f = fake();
    const [a, b, late] = [branchWith("a"), branchWith("b"), branchWith("late")];
    await holdQueue(main, "landing in groups", f.caller(2).deps);
    for (const [n, dir] of [
      ["a", a],
      ["b", b],
    ] as const)
      expect(await land(n, { keep: false }, dir, f.caller(3).deps)).toBe(LANDED);
    const opener = f.caller(4);
    expect(await groupQueue(main, undefined, opener.deps)).toBe(LANDED);
    expect(opener.lines.join("\n")).toContain("the queue opens for a, b");
    expect(await land("late", { keep: false }, late, f.caller(5).deps)).toBe(LANDED);

    expect(await waitFor("b", main, f.caller(6).deps)).toBe(LANDED);
    expect(
      await waitFor("late", main, { ...f.caller(7).deps, until: f.clock.now + 6 * MINUTE }),
    ).toBe(STILL_WAITING);
    expect(f.queue()).toHaveLength(1);
    const { state } = readState(main);
    expect(state.stopped).toMatchObject({ held: true, why: "by hand: landing in groups" });
    expect(state.entries.find((e) => e.branch === "late")?.outcome).toBeUndefined();

    // The next group takes it.
    expect(await groupQueue(main, undefined, f.caller(8).deps)).toBe(LANDED);
    expect(await waitFor("late", main, f.caller(9).deps)).toBe(LANDED);
    expect(f.queue()).toHaveLength(2);
  });

  it("a group of more branches than one round runs its failing test alone on finds the one that breaks it in a second, running only the tips between, and the rest land on one more run", async () => {
    const f = fake();
    f.probes = true;
    f.breaks = [{ files: ["c.test.ts"], test: "shared.test.ts" }];
    const names = ["a", "b", "c", "d", "e", "f", "g"];
    await holdQueue(main, "landing in groups", f.caller(2).deps);
    for (const n of names)
      expect(await land(n, { keep: false }, sharing(n), f.caller(3).deps)).toBe(LANDED);
    await groupQueue(main, undefined, f.caller(4).deps);

    expect(await waitFor("g", main, f.caller(5).deps)).toBe(LANDED);
    // The tips of 1, 3, 4, 6 and 7 branches, then the one of 2.
    expect(f.probeDispatches).toHaveLength(6);
    expect(f.queue()).toHaveLength(2);
    expect(f.violations()).toEqual([]);
    const left = readState(main).state.entries.map((e) => [e.branch, e.outcome?.kind]);
    expect(left.toSorted()).toEqual(names.map((n) => [n, n === "c" ? "ejected" : "landed"]));
  });

  it.each([
    ["a fix that joined since", "fix", ["a", "b", "c"]],
    ["one of the search's branches and its parent", "b", ["c"]],
  ])(
    "a queue held in the middle of a red stack's search and opened for %s lands no other branch, not even one the search had cleared",
    async (_, opened, wait) => {
      commitFilesOnNext({
        "scripts/x.test.ts": 'import "./a.ts";\nimport "./b.ts";\n',
        "scripts/a.ts": "export const a = 0;\n",
        "scripts/b.ts": "export const b = 0;\n",
        "scripts/y.test.ts": 'import "./c.ts";\n',
        "scripts/c.ts": "export const c = 0;\n",
      });
      const f = fake();
      f.probes = true;
      f.flake = { test: "scripts/x.test.ts", when: ["scripts/c.ts", "scripts/new.ts"], times: 1 };
      const make = (n: string, files: Record<string, string> = {}) =>
        branchWithFiles(n, { [`scripts/${n}.ts`]: `export const ${n} = 1;\n`, ...files });
      const [a, b, c] = [make("a"), make("b", { "scripts/new.ts": "" }), make("c")];
      await holdQueue(main, "landing in groups", f.caller(2).deps);
      expect(await land("a", { keep: false }, a, f.caller(3).deps)).toBe(LANDED);
      expect(await land("b", { keep: false, after: "a" }, b, f.caller(3).deps)).toBe(LANDED);
      expect(await land("c", { keep: false }, c, f.caller(3).deps)).toBe(LANDED);
      // Held again as soon as the red stack's search has begun.
      let stopped = false;
      f.onSleep = () => {
        if (stopped || !readState(main).state.stacks.some((s) => s.cleared !== undefined)) return;
        stopped = true;
        void holdQueue(main, "a fix goes first", f.caller(4).deps);
      };
      await groupQueue(main, undefined, f.caller(5).deps);
      const until = f.clock.now + 2 * RUN_MS;
      expect(await waitFor("b", main, { ...f.caller(6).deps, until })).toBe(STILL_WAITING);
      expect(stopped).toBe(true);

      if (opened === "fix")
        expect(await land("fix", { keep: false }, branchWith("fix"), f.caller(7).deps)).toBe(
          LANDED,
        );
      expect(await groupQueue(main, opened, f.caller(8).deps)).toBe(LANDED);
      expect(await waitFor(opened, main, f.caller(9).deps)).toBe(LANDED);
      const waits = readState(main).state.entries.filter((e) => e.outcome === undefined);
      expect(waits.map((e) => e.branch)).toEqual(wait);

      // So the held queue's driver ends with the test.
      for (const n of wait) await withdrawLanding(main, n, f.caller(10).deps);
      await holdQueue(main, undefined, f.caller(11).deps);
    },
  );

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
    const twice = ["check.yml on queue", "check.yml on queue again"];
    expect(f.dispatches).toEqual(twice);
    expect(remoteRef("refs/heads/next")).toBe(before);
    expect(readState(main).state.entries[0]?.outcome).toBeUndefined();
    const look = f.caller(4);
    await status(main, look.deps);
    expect(look.lines.join("\n")).toMatch(
      /held: .* failed twice naming no failing test, cut short or its runners lost in different ways, so no branch is blamed .*: see to CI, then pnpm land --go runs the stack again/,
    );

    expect(await holdQueue(main, undefined, f.caller(5).deps)).toBe(LANDED);
    expect(await waitFor("part", main, f.caller(6).deps)).toBe(LANDED);
    expect(f.dispatches).toHaveLength(twice.length + 1);
    expect(f.violations()).toEqual([]);
  });
});
