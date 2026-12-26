// The queue's driver (`land --drive`), which lands every entry and finishes
// it, and the verdicts it leaves: `--verdict`, `--wait`, `--resume-gone`.
// The fake Forgejo is land.fake.ts.

import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { git } from "./git.ts";
import {
  drive,
  EJECTED,
  holdQueue,
  land,
  LANDED,
  NO_VERDICT,
  runCommand,
  STILL_WAITING,
  status,
  verdictOf,
  waitFor,
  withdrawLanding,
} from "./land.ts";
import {
  after,
  branchWith,
  commit,
  Crash,
  type Fake,
  fake,
  main,
  MINUTE,
  moveNext,
  T0,
  nextLog,
  remoteRef,
  repos,
  RUN_MS,
  writeStateNow,
} from "./land.fake.ts";
import { readState, type State, STATE_REF, transact } from "./queue/store.ts";
repos();
describe("the queue's driver and the verdicts it writes", () => {
  /** `branch` joined by pid 1, killed right after the state recorded it. */
  const orphan = async (f: Fake, branch: string, dir: string, keep = false) => {
    f.kill = (pid, point) => pid === f.deps.self.pid && point === "wrote the state: joined";
    await expect(land(branch, { hold: true, keep }, dir, f.deps)).rejects.toThrow(Crash);
    f.kill = undefined;
  };
  const verdictFile = (branch: string) =>
    join(main, ".git", "land-queue", "verdicts", `${branch}.json`);

  it("a driver lands an entry whose caller is gone, deleting the branch and its worktree as the caller would, and --wait then exits with its verdict, joining and withdrawing nothing", async () => {
    const dir = branchWith("part");
    const f = fake();
    f.drives = false;
    await orphan(f, "part", dir);
    f.dead.add(f.deps.self.pid);
    const before = readState(main).state.entries;

    expect(await drive(main, f.caller(9).deps)).toBe(LANDED);
    const waiter = f.caller(2);
    expect(await waitFor("part", main, waiter.deps)).toBe(LANDED);

    expect(before).toHaveLength(1);
    expect(nextLog()).toEqual(["part.txt: part", "base.txt: base"]);
    expect(existsSync(dir)).toBe(false);
    expect(remoteRef("refs/heads/part")).toBeUndefined();
    expect(waiter.lines.join("\n")).toMatch(/landed [0-9a-f]{40}: /);
    expect(f.violations()).toEqual([]);
  });

  it("a driver passes over an entry held for its parent, saying so, ends, and leaves it waiting", async () => {
    const f = fake();
    f.drives = false;
    const dir = branchWith("c");
    const next = git(["rev-parse", "forgejo/next"], main).trim();
    const vetted = git(["rev-parse", "HEAD"], dir).trim();
    const gone = { pid: 1, start: null };
    f.dead.add(1);
    await transact(main, f.deps.now, f.deps.sleep, (s) => ({
      state: {
        ...s,
        seq: 2,
        entries: [
          { id: 2, branch: "c", base: next, vetted, caller: gone, joined: T0, after: "p" },
          {
            id: 1,
            branch: "p",
            base: next,
            vetted: next,
            caller: gone,
            joined: T0,
            outcome: { kind: "withdrawn", at: T0, by: "request" },
          },
        ],
      },
      lines: ["c waits for p"],
      result: undefined,
    }));

    const keeper = f.caller(2);
    expect(await drive(main, keeper.deps)).toBe(LANDED);

    expect(keeper.lines.join("\n")).toMatch(
      /^no entry the queue can stack waits: c is out of stacks until p joins again: .*pnpm land p lands it again$/m,
    );
    expect(readState(main).state.entries.find((e) => e.id === 2)?.outcome).toBeUndefined();
  });

  it("--wait for a branch that landed and was cleaned up says so and exits 0 without a branch to clean; for an ejected one it gives the ejection's exit code, and for one the queue never saw it exits 2", async () => {
    const dir = branchWith("part");
    const f = fake();
    f.drives = false;
    await orphan(f, "part", dir);
    f.dead.add(f.deps.self.pid);
    await drive(main, f.caller(2).deps);

    const again = f.caller(3);
    expect(await waitFor("part", main, again.deps)).toBe(LANDED);
    expect(again.lines.join("\n")).toMatch(/next has part in /);

    const none = f.caller(4);
    expect(await waitFor("never-joined", main, none.deps)).toBe(NO_VERDICT);
    expect(none.errors.join("\n")).toContain("no landing of never-joined");

    const bad = branchWith("bad");
    const g = fake();
    g.drives = false;
    g.breaks = [{ files: ["bad.txt"], test: "bad.test.ts" }];
    await orphan(g, "bad", bad);
    g.dead.add(g.deps.self.pid);
    await drive(main, g.caller(9).deps);
    const w = g.caller(2);
    expect(await waitFor("bad", main, w.deps)).toBe(EJECTED);
    expect(w.errors.join("\n")).toContain("ejected: the stack");
  });

  it("a driver that finds a worktree busy leaves it, detached, with the command to remove it, and --wait from it gives the verdict", async () => {
    const dir = branchWith("part");
    const f = fake();
    f.drives = false;
    await orphan(f, "part", dir);
    f.dead.add(f.deps.self.pid);
    f.busy = true;
    const driver = f.caller(2);
    expect(await drive(main, driver.deps)).toBe(LANDED);
    expect(existsSync(dir)).toBe(true);
    expect(git(["branch", "--list", "part"], main).trim()).toBe("");
    // Git names a Windows folder with forward slashes; the test's own paths use backslashes.
    expect(driver.lines.join("\n").replaceAll("\\", "/")).toContain(
      `run git worktree remove ${dir.replaceAll("\\", "/")}`,
    );

    const stays = f.caller(3);
    expect(await waitFor("part", dir, stays.deps)).toBe(LANDED);
    expect(stays.lines.join("\n")).toContain("next has part in ");
    expect(f.violations()).toEqual([]);
  });

  it("a driver lands every entry whose caller is gone, in join order, each finished as its own caller would (--keep's branch kept), and a --hold caller gets its own entry's verdict", async () => {
    const a = branchWith("a");
    const b = branchWith("b");
    const c = branchWith("c");
    const f = fake();
    f.drives = false;
    // a and b joined and their callers died; b with --keep.  c's caller holds on.
    f.kill = (pid, point) => pid === 1 && point === "wrote the state: joined";
    await expect(land("a", { hold: true, keep: false }, a, f.deps)).rejects.toThrow(Crash);
    const second = f.caller(2);
    f.kill = (pid, point) => pid === 2 && point === "wrote the state: joined";
    await expect(land("b", { hold: true, keep: true }, b, second.deps)).rejects.toThrow(Crash);
    f.kill = undefined;
    f.dead.add(1);
    f.dead.add(2);
    const live = f.caller(3);
    const keeper = f.caller(4);

    const [held, driven] = await f.together([
      () => land("c", { hold: true, keep: false }, c, live.deps),
      () => drive(main, keeper.deps),
    ]);
    expect(held).toEqual({ status: "fulfilled", value: LANDED });
    expect(driven).toEqual({ status: "fulfilled", value: LANDED });

    expect(nextLog().slice(0, 3).sort()).toEqual(["a.txt: a", "b.txt: b", "c.txt: c"]);
    expect(existsSync(a)).toBe(false);
    expect(remoteRef("refs/heads/a")).toBeUndefined();
    expect(existsSync(b)).toBe(true);
    expect(git(["branch", "--list", "b"], main).trim()).not.toBe("");
    expect(remoteRef("refs/heads/b")).toBeUndefined();
    expect(keeper.lines.join("\n")).toContain("next has c in");
    expect(live.lines.join("\n")).toContain("next has c in");
    expect(f.violations()).toEqual([]);
  });

  it("--resume-gone returns at once, starting a driver for an entry whose caller is gone, and starts none when no entry waits", async () => {
    const f = fake();
    const idle = f.caller(2);
    expect(await runCommand({ kind: "ensure" }, main, idle.deps)).toBe(LANDED);
    expect(f.started).toEqual([]);

    const dir = branchWith("part");
    await orphan(f, "part", dir);
    f.dead.add(f.deps.self.pid);
    const stateBefore = git(["rev-parse", STATE_REF], main).trim();
    f.started.length = 0;
    const keeper = f.caller(3);

    expect(await runCommand({ kind: "ensure" }, main, keeper.deps)).toBe(LANDED);

    expect(f.minutes()).toBe(0);
    expect(f.started).toEqual([main]);
    expect(keeper.lines.join("\n")).toContain("started a driver for the queue; its log: ");
    expect(git(["rev-parse", STATE_REF], main).trim()).toBe(stateBefore);
  });

  it("a driver ejects one entry and lands the other: --verdict gives the ejection's 8 with its lines, and 0 for the landing", async () => {
    const bad = branchWith("bad");
    const ok = branchWith("ok");
    const f = fake();
    f.drives = false;
    f.breaks = [{ files: ["bad.txt"], test: "bad.test.ts" }];
    f.kill = (pid, point) => pid === 1 && point === "wrote the state: joined";
    await expect(land("bad", { hold: true, keep: false }, bad, f.deps)).rejects.toThrow(Crash);
    const second = f.caller(2);
    f.kill = (pid, point) => pid === 2 && point === "wrote the state: joined";
    await expect(land("ok", { hold: true, keep: false }, ok, second.deps)).rejects.toThrow(Crash);
    f.kill = undefined;
    f.dead.add(1);
    f.dead.add(2);

    expect(await drive(main, f.caller(3).deps)).toBe(LANDED);

    expect(nextLog()).toEqual(["ok.txt: ok", "base.txt: base"]);
    expect(existsSync(ok)).toBe(false);
    expect(existsSync(bad)).toBe(true);
    const ejected = f.caller(4);
    expect(await verdictOf("bad", main, ejected.deps)).toBe(EJECTED);
    expect(ejected.errors.join("\n")).toMatch(/^ejected: /m);
    expect(ejected.errors.join("\n")).toContain("bad.test.ts");
    expect(JSON.parse(readFileSync(verdictFile("bad"), "utf8"))).toMatchObject({
      branch: "bad",
      outcome: "ejected",
      code: EJECTED,
    });
    expect(await verdictOf("ok", main, f.caller(5).deps)).toBe(LANDED);
  });

  it("--verdict gives 6 while the entry waits, saying its place and to run --wait or --verdict again, and 2 for a branch the queue never saw", async () => {
    const dir = branchWith("part");
    const f = fake();
    expect(await land("part", { keep: false }, dir, f.deps)).toBe(LANDED);
    const look = f.caller(2);

    expect(await verdictOf("part", main, look.deps)).toBe(STILL_WAITING);

    expect(look.errors).toEqual([
      "still waiting: part at " +
        git(["rev-parse", "--short=10", "part"], main).trim() +
        " is place 1 of 1 in the queue: run pnpm land --wait part or pnpm land --verdict part again",
    ]);
    expect(await verdictOf("never-joined", main, f.caller(3).deps)).toBe(NO_VERDICT);
  });

  it("--wait exits with the verdict once a driver writes it, and with 6 at its limit, saying to run it again", async () => {
    const dir = branchWith("part");
    const f = fake();
    f.drives = false;
    f.pollMs = RUN_MS;
    expect(await land("part", { keep: false }, dir, f.deps)).toBe(LANDED);
    const early = f.caller(2);
    expect(await waitFor("part", main, { ...early.deps, until: T0 + 10 * MINUTE })).toBe(
      STILL_WAITING,
    );
    expect(early.errors.join("\n")).toContain("still waiting, run pnpm land --wait part again");
    expect(f.queue()).toEqual([]);

    const waiter = f.caller(3);
    const results = await f.together([
      () => waitFor("part", main, waiter.deps),
      () => drive(main, f.caller(9).deps),
    ]);

    expect(results.map((r) => (r.status === "fulfilled" ? r.value : r.reason))).toEqual([
      LANDED,
      LANDED,
    ]);
    expect(waiter.lines.join("\n")).toMatch(/landed [0-9a-f]{40}: /);
  });

  it("a killed driver is restarted by the next --status, and the entry lands", async () => {
    const dir = branchWith("part");
    const f = fake();
    f.drives = false;
    expect(await land("part", { keep: false }, dir, f.deps)).toBe(LANDED);
    f.kill = (pid, point) => pid === 9 && point === "after pushing queue";
    await expect(drive(main, f.caller(9).deps)).rejects.toThrow(Crash);
    f.kill = undefined;
    f.started.length = 0;
    const look = f.caller(2);

    expect(await status(main, look.deps)).toBe(0);

    expect(look.lines.join("\n")).toMatch(/^drivers:\n {2}\S+ pid 9, started .*: gone$/m);
    expect(f.started).toEqual([main]);
    expect(await drive(main, f.caller(10).deps)).toBe(LANDED);
    expect(await verdictOf("part", main, f.caller(3).deps)).toBe(LANDED);
    expect(f.violations()).toEqual([]);
  });

  it("a driver leaves between moves once next's pnpm land files move past its own, starting a fresh one, which lands the entry", async () => {
    const dir = branchWith("part");
    const f = fake();
    f.drives = false;
    expect(await land("part", { keep: false }, dir, f.deps)).toBe(LANDED);
    f.onSleep = () => {
      if (f.queue().length > 0) f.stale = "1a2b3c4d5 fix(scripts): a newer rule for the queue";
    };
    f.started.length = 0;
    const old = f.caller(9);

    expect(await drive(main, old.deps)).toBe(LANDED);

    expect(old.lines.join("\n")).toContain(
      "next's pnpm land has moved on (1a2b3c4d5 fix(scripts): a newer rule for the queue): this driver leaves to a fresh one",
    );
    expect(readState(main).state.drivers).toEqual([]);
    expect(f.started).toEqual([main]);
    expect(remoteRef("refs/heads/next")).not.toBe(git(["rev-parse", "part"], main).trim());
    f.onSleep = undefined;
    f.stale = undefined;
    expect(await drive(main, f.caller(10).deps)).toBe(LANDED);
    expect(await verdictOf("part", main, f.caller(3).deps)).toBe(LANDED);
  });

  it("--keep is honoured by the driver: the branch is reset to its landed commit and its worktree stays", async () => {
    const a = branchWith("a");
    const f = fake();
    f.drives = false;
    moveNext("aside.txt", "aside");
    expect(await land("a", { keep: true }, a, f.deps)).toBe(LANDED);

    expect(await drive(main, f.caller(9).deps)).toBe(LANDED);

    const landed = remoteRef("refs/heads/next");
    expect(existsSync(a)).toBe(true);
    expect(git(["rev-parse", "a"], main).trim()).toBe(landed);
    expect(remoteRef("refs/heads/a")).toBeUndefined();
  });

  it("each state write's message ends with its writer: host, pid and a short hash of its land files", async () => {
    const dir = branchWith("part");
    const f = fake();
    f.drives = false;
    f.dead.add(1);
    expect(await land("part", { keep: false }, dir, f.deps)).toBe(LANDED);
    expect(await drive(main, f.caller(9).deps)).toBe(LANDED);

    const messages = git(["log", "--format=%B%x00", STATE_REF], main)
      .split("\0")
      .map((m) => m.trim())
      .filter((m) => m !== "");
    expect(messages.length).toBeGreaterThan(3);
    for (const m of messages)
      expect(m.split("\n").at(-1)).toMatch(/^by \S+ pid \d+ land [0-9a-f]{10}$/);
  });

  it("a driver whose moves break with one entry first in line withdraws that entry after 3 such moves, their errors differing only in paths, shas and numbers, its verdict saying why, and goes on to land the next", async () => {
    const a = branchWith("a");
    const b = branchWith("b");
    const f = fake();
    f.drives = false;
    expect(await land("a", { keep: false }, a, f.deps)).toBe(LANDED);
    expect(await land("b", { keep: false }, b, f.caller(2).deps)).toBe(LANDED);
    const c = f.caller(9);
    let broke = 0;
    const deps = {
      ...c.deps,
      forgejo: {
        ...c.deps.forgejo,
        runs: async (sha: string) => {
          // The error is a's: it breaks every move while a waits.
          if (
            readState(main).state.entries.some((e) => e.branch === "a" && e.outcome === undefined)
          ) {
            broke++;
            // Each try has its own temporary folder, pid and object.
            throw new Error(
              `git went wrong: cannot lock /tmp/land-${broke}x/index.lock, pid ${4000 + broke}, at ${sha}`,
            );
          }
          return c.deps.forgejo.runs(sha);
        },
      },
    };

    expect(await drive(main, deps)).toBe(LANDED);

    expect(broke).toBe(3);
    expect(nextLog()).toEqual(["b.txt: b", "base.txt: base"]);
    const look = f.caller(3);
    expect(await verdictOf("a", main, look.deps)).toBe(NO_VERDICT);
    expect(look.errors.join("\n")).toContain(
      "a's entry was withdrawn because its moves of the queue kept breaking: git went wrong: cannot lock /tmp/land-3x/index.lock, pid 4003, at",
    );
    expect(git(["log", "--format=%B", STATE_REF], main)).toContain(
      "withdrawn a: its moves kept breaking: git went wrong: cannot lock /tmp/land-3x/index.lock, pid 4003, at",
    );
    expect(await verdictOf("b", main, f.caller(4).deps)).toBe(LANDED);
  });

  it.each([
    ["the driver withdrawing the first entry, which doesn't clear it", ["a"]],
    ["the first entry's owner withdrawing it after one broken move, before the driver would", []],
  ] as const)(
    "a driver whose moves break with an error that is no entry's holds the queue, saying why, once the error outlasts %s, and withdraws no more entries",
    async (how, byDriver) => {
      const f = fake();
      f.drives = false;
      for (const [i, name] of ["a", "b", "c"].entries())
        expect(await land(name, { keep: false }, branchWith(name), f.caller(i + 2).deps)).toBe(
          LANDED,
        );
      const c = f.caller(9);
      let fixed = false;
      let broke = 0;
      const deps = {
        ...c.deps,
        forgejo: {
          ...c.deps.forgejo,
          runs: async (sha: string) => {
            if (!fixed) {
              broke++;
              if (byDriver.length === 0 && broke === 2)
                expect(await withdrawLanding(main, "a", f.caller(5).deps)).toBe(LANDED);
              throw new Error("the disk is full");
            }
            return c.deps.forgejo.runs(sha);
          },
        },
      };
      let held: string | undefined;
      let withdrawn: Array<string> = [];
      f.onSleep = () => {
        const s = readState(main).state;
        if (held !== undefined || s.stopped?.held !== true) return;
        held = s.stopped.why;
        withdrawn = s.entries
          .filter((e) => e.outcome?.kind === "withdrawn" && e.outcome.by === "broken")
          .map((e) => e.branch);
        // A person frees the disk and lets the queue go.
        fixed = true;
        void holdQueue(main, undefined, f.caller(7).deps);
      };

      expect(await drive(main, deps), how).toBe(LANDED);

      expect(held).toBe(
        "moves of the queue keep breaking whichever entry is first in line, so no entry is withdrawn for it: the disk is full",
      );
      expect(withdrawn).toEqual(byDriver);
      expect(c.errors.join("\n")).toContain(
        "the error outlasted a change of the entry first in line, so it is no entry's, so the queue is held until a person fixes it and runs pnpm land --go",
      );
      expect(await verdictOf("b", main, f.caller(4).deps)).toBe(LANDED);
      expect(await verdictOf("c", main, f.caller(4).deps)).toBe(LANDED);
    },
  );

  it("a driver whose moves break 5 times in a row, each with another error, holds the queue, saying why, withdrawing no entry, and lands them once a person lets it go", async () => {
    const f = fake();
    f.drives = false;
    for (const [i, name] of ["a", "b"].entries())
      expect(await land(name, { keep: false }, branchWith(name), f.caller(i + 2).deps)).toBe(
        LANDED,
      );
    const c = f.caller(9);
    const errors = [
      "cannot lock ref",
      "bad object",
      "index is corrupt",
      "out of memory",
      "early EOF",
    ];
    let fixed = false;
    let broke = 0;
    const deps = {
      ...c.deps,
      forgejo: {
        ...c.deps.forgejo,
        runs: async (sha: string) => {
          if (!fixed) throw new Error(errors[broke++ % errors.length]);
          return c.deps.forgejo.runs(sha);
        },
      },
    };
    let held: string | undefined;
    let withdrawn = -1;
    f.onSleep = () => {
      const s = readState(main).state;
      if (held !== undefined || s.stopped?.held !== true) return;
      held = s.stopped.why;
      withdrawn = s.entries.filter((e) => e.outcome?.kind === "withdrawn").length;
      fixed = true;
      void holdQueue(main, undefined, f.caller(7).deps);
    };

    expect(await drive(main, deps)).toBe(LANDED);

    expect(broke).toBe(5);
    expect(held).toBe(
      "moves of the queue broke 5 times in a row, with errors that differ, the last: early EOF",
    );
    expect(withdrawn).toBe(0);
    expect(await verdictOf("a", main, f.caller(4).deps)).toBe(LANDED);
    expect(await verdictOf("b", main, f.caller(4).deps)).toBe(LANDED);
  });

  it("a driver whose move breaks while the entry first in line is in a stack holds the queue, saying why, and lands it once a person lets it go", async () => {
    const dir = branchWith("part");
    const sha = git(["rev-parse", "HEAD"], dir).trim();
    const f = fake();
    f.drives = false;
    expect(await land("part", { keep: false }, dir, f.deps)).toBe(LANDED);
    f.kill = (pid, point) => pid === 8 && point === "after pushing queue";
    await expect(drive(main, f.caller(8).deps)).rejects.toThrow(Crash);
    f.kill = undefined;
    const c = f.caller(9);
    let breaks = 3;
    const deps = {
      ...c.deps,
      forgejo: {
        ...c.deps.forgejo,
        runs: async (sha: string) => {
          if (breaks-- > 0) throw new Error("git went wrong");
          return c.deps.forgejo.runs(sha);
        },
      },
    };
    let held: string | undefined;
    f.onSleep = () => {
      const why = readState(main).state.stopped;
      if (held !== undefined || why?.held !== true) return;
      held = why.why;
      // A person reads why and lets the queue go.
      void holdQueue(main, undefined, f.caller(7).deps);
    };

    expect(await drive(main, deps)).toBe(LANDED);
    expect(held).toBe(
      "moves of the queue keep breaking, and part, first in line, is in a stack: git went wrong",
    );
    expect(c.errors.join("\n")).toContain(
      "part's entry is in a stack, so the queue is held until a person fixes it and runs pnpm land --go",
    );
    expect(remoteRef("refs/heads/next")).toBe(sha);
  });

  // A command that finds a driver recorded starts none, so work it brings
  // while that driver is ending would wait with no one moving it.
  it("a driver that found nothing more to do goes on with a queue opened for a branch before its record is out", async () => {
    const dir = branchWith("part");
    const f = fake();
    f.drives = false;
    await holdQueue(main, "landing in groups", f.caller(2).deps);
    expect(await land("part", { keep: false }, dir, f.deps)).toBe(LANDED);
    const [part] = readState(main).state.entries;
    const openFor = (...ids: ReadonlyArray<number>) =>
      writeStateNow((s) => {
        const { stopped, ...open }: State = s;
        expect(stopped).toMatchObject({ held: true });
        return { ...open, group: { ids, why: "landing in groups" } };
      }, "the queue opens for a group");
    openFor();
    const driver = f.caller(9);
    let found: string | undefined;
    const deps = {
      ...driver.deps,
      out: (line: string) => {
        driver.deps.out(line);
        if (found !== undefined || !/held again/.test(line)) return;
        found = readState(main)
          .state.drivers.map((c) => String(c.pid))
          .join();
        openFor(part!.id);
      },
    };

    expect(await drive(main, deps)).toBe(LANDED);

    expect(found).toBe("9");
    expect(nextLog()).toEqual(["part.txt: part", "base.txt: base"]);
    expect(readState(main).state.drivers).toEqual([]);
  });

  it("--go and --withdraw start a driver where the last one ends as they change the queue", async () => {
    const dir = branchWith("part");
    const f = fake();
    f.drives = false;
    expect(await land("part", { keep: true }, dir, f.deps)).toBe(LANDED);
    for (const [command, done] of [
      [{ kind: "hold", stop: undefined }, (s: State) => s.stopped === undefined],
      [
        { kind: "withdraw", branch: "part" },
        (s: State) => s.entries[0]?.outcome?.kind === "withdrawn",
      ],
    ] as const) {
      await holdQueue(main, "landing in groups", f.caller(2).deps);
      const ending = f.caller(9).deps.self;
      writeStateNow((s) => ({ ...s, drivers: [ending] }), "a driver that is ending");
      f.started.length = 0;
      const { deps } = f.caller(3);

      await runCommand(command, main, {
        ...deps,
        alive: (c) => (c.pid === ending.pid ? !done(readState(main).state) : deps.alive(c)),
      });

      expect(f.started).toEqual([main]);
    }
  });

  it("a second driver on the same machine leaves the queue to the live one at once", async () => {
    const dir = branchWith("part");
    const f = fake();
    f.drives = false;
    expect(await land("part", { keep: false }, dir, f.deps)).toBe(LANDED);
    const first = f.caller(9);
    const second = f.caller(10);

    const [one, two] = await f.together([
      () => drive(main, first.deps),
      () => after(second, RUN_MS / 2, () => drive(main, second.deps)),
    ]);

    expect([one, two]).toEqual([
      { status: "fulfilled", value: LANDED },
      { status: "fulfilled", value: LANDED },
    ]);
    expect(second.lines).toContain(
      "driver 9 of this machine moves the queue: leaving it to that one",
    );
    expect(second.lines.join("\n")).not.toContain("testing ");
    expect(f.queue()).toHaveLength(1);
  });

  it("a rejoin of a landed branch makes --verdict give 6 while the new entry waits, not the old landing's 0", async () => {
    const dir = branchWith("part");
    const f = fake();
    f.drives = false;
    expect(await land("part", { keep: true }, dir, f.deps)).toBe(LANDED);
    expect(await drive(main, f.caller(9).deps)).toBe(LANDED);
    expect(await verdictOf("part", main, f.caller(2).deps)).toBe(LANDED);
    commit(dir, "more.txt", "more");
    git(["push", "-q", "forgejo", "part"], dir);

    expect(await land("part", { keep: true }, dir, f.caller(3).deps)).toBe(LANDED);

    expect(await verdictOf("part", main, f.caller(4).deps)).toBe(STILL_WAITING);
  });
});
