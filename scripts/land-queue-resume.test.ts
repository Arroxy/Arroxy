// pnpm land --wait and --resume-gone: a landing whose caller is gone.  The fake
// Forgejo is land.fake.ts.

import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { git } from "./git.ts";
import { EJECTED, land, LANDED, NO_VERDICT, resumeGoneEntries, waitFor } from "./land.ts";
import {
  branchWith,
  Crash,
  type Fake,
  fake,
  main,
  MINUTE,
  T0,
  nextLog,
  remoteRef,
  repos,
} from "./land.fake.ts";
import { readState, STATE_REF } from "./queue/store.ts";
repos();
describe("pnpm land --wait and --resume-gone: a landing whose caller is gone", () => {
  /** `branch` joined by pid 1, killed right after the state recorded it. */
  const orphan = async (f: Fake, branch: string, dir: string, keep = false) => {
    f.kill = (pid, point) => pid === f.deps.self.pid && point === "wrote the state: joined";
    await expect(land(branch, { keep }, dir, f.deps)).rejects.toThrow(Crash);
    f.kill = undefined;
  };

  it("--wait follows an entry whose caller is gone to its landing, deleting the branch and its worktree as the caller would, and joins and withdraws nothing", async () => {
    const dir = branchWith("part");
    const f = fake();
    await orphan(f, "part", dir);
    f.dead.add(f.deps.self.pid);
    const before = readState(main).state.entries;

    const waiter = f.caller(2);
    expect(await waitFor("part", main, waiter.deps)).toBe(LANDED);

    expect(before).toHaveLength(1);
    expect(nextLog()).toEqual(["part.txt: part", "base.txt: base"]);
    expect(existsSync(dir)).toBe(false);
    expect(remoteRef("refs/heads/part")).toBeUndefined();
    expect(waiter.lines.join("\n")).toMatch(/landed [0-9a-f]{40}: /);
    expect(f.violations()).toEqual([]);
  });

  it("--wait for a branch that landed and was cleaned up says so and exits 0 without a branch to clean; for an ejected one it gives the ejection's exit code, and for one the queue never saw it exits 2", async () => {
    const dir = branchWith("part");
    const f = fake();
    await orphan(f, "part", dir);
    f.dead.add(f.deps.self.pid);
    await waitFor("part", main, f.caller(2).deps);

    const again = f.caller(3);
    expect(await waitFor("part", main, again.deps)).toBe(LANDED);
    expect(again.lines.join("\n")).toMatch(/next has part in /);

    const none = f.caller(4);
    expect(await waitFor("never-joined", main, none.deps)).toBe(NO_VERDICT);
    expect(none.errors.join("\n")).toContain("no landing of never-joined");

    const bad = branchWith("bad");
    const g = fake();
    g.breaks = [{ files: ["bad.txt"], test: "bad.test.ts" }];
    await orphan(g, "bad", bad);
    g.dead.add(g.deps.self.pid);
    const w = g.caller(2);
    expect(await waitFor("bad", main, w.deps)).toBe(EJECTED);
    expect(w.errors.join("\n")).toContain("ejected: the stack");
  });

  // Git names a Windows folder with forward slashes; the test's own paths use backslashes.
  const slashed = (text: string) => text.replaceAll("\\", "/");

  it("--wait run from the branch's worktree, after --resume-gone finished the landing and left that worktree detached for a running process, removes it, or names the command while a process still runs from it", async () => {
    const dir = branchWith("part");
    const other = join(dirname(dir), "arroxy-land-watch");
    const f = fake();
    await orphan(f, "part", dir);
    f.dead.add(f.deps.self.pid);
    // The land watch's worktree, detached at the same commit, is no one's leftover.
    git(["worktree", "add", "-q", "--detach", other, "part"], main);
    f.busy = true;
    expect(await resumeGoneEntries(main, f.caller(2).deps)).toBe(LANDED);
    expect(existsSync(dir)).toBe(true);
    expect(git(["branch", "--list", "part"], main).trim()).toBe("");

    const stays = f.caller(3);
    expect(await waitFor("part", dir, stays.deps)).toBe(LANDED);
    expect(existsSync(dir)).toBe(true);
    expect(slashed(stays.lines.join("\n"))).toContain(`run git worktree remove ${slashed(dir)}`);

    f.busy = false;
    const removes = f.caller(4);
    expect(await waitFor("part", dir, removes.deps)).toBe(LANDED);
    expect(existsSync(dir)).toBe(false);
    expect(slashed(removes.lines.join("\n"))).toContain(`removed ${slashed(dir)}`);
    expect(await waitFor("part", other, f.caller(5).deps)).toBe(LANDED);
    expect(existsSync(other)).toBe(true);
    expect(f.violations()).toEqual([]);
  });

  it("--resume-gone takes over every entry whose caller is gone and lands them in join order, each finished as its own caller would (--keep's branch kept), while an entry whose caller runs is left alone", async () => {
    const a = branchWith("a");
    const b = branchWith("b");
    const c = branchWith("c");
    const f = fake();
    // a and b joined and their callers died; b with --keep.  c's caller runs.
    f.kill = (pid, point) => pid === 1 && point === "wrote the state: joined";
    await expect(land("a", { keep: false }, a, f.deps)).rejects.toThrow(Crash);
    const second = f.caller(2);
    f.kill = (pid, point) => pid === 2 && point === "wrote the state: joined";
    await expect(land("b", { keep: true }, b, second.deps)).rejects.toThrow(Crash);
    f.kill = undefined;
    f.dead.add(1);
    f.dead.add(2);
    const live = f.caller(3);
    const alive = land("c", { keep: false }, c, live.deps);

    const keeper = f.caller(4);
    expect(await resumeGoneEntries(main, keeper.deps)).toBe(LANDED);
    expect(await alive).toBe(LANDED);

    expect(keeper.lines.join("\n")).toContain("resuming a, b: their callers are gone");
    expect(nextLog().slice(0, 3).sort()).toEqual(["a.txt: a", "b.txt: b", "c.txt: c"]);
    expect(existsSync(a)).toBe(false);
    expect(remoteRef("refs/heads/a")).toBeUndefined();
    expect(existsSync(b)).toBe(true);
    expect(git(["branch", "--list", "b"], main).trim()).not.toBe("");
    expect(remoteRef("refs/heads/b")).toBeUndefined();
    expect(f.violations()).toEqual([]);
  });

  it("--resume-gone with no waiting entry whose caller is gone says so, exits 0 and changes nothing", async () => {
    const f = fake();
    const stateRef = () => {
      try {
        return git(["rev-parse", "--verify", "--quiet", STATE_REF], main).trim();
      } catch {
        return undefined;
      }
    };
    const before = stateRef();
    const keeper = f.caller(2);

    expect(await resumeGoneEntries(main, keeper.deps)).toBe(LANDED);

    expect(keeper.lines.join("\n")).toContain("no waiting entry's caller is gone");
    expect(stateRef()).toBe(before);
  });

  it("--resume-gone exits with the first ejection's code when a resumed entry is ejected, and still lands the others", async () => {
    const bad = branchWith("bad");
    const ok = branchWith("ok");
    const f = fake();
    f.breaks = [{ files: ["bad.txt"], test: "bad.test.ts" }];
    f.kill = (pid, point) => pid === 1 && point === "wrote the state: joined";
    await expect(land("bad", { keep: false }, bad, f.deps)).rejects.toThrow(Crash);
    const second = f.caller(2);
    f.kill = (pid, point) => pid === 2 && point === "wrote the state: joined";
    await expect(land("ok", { keep: false }, ok, second.deps)).rejects.toThrow(Crash);
    f.kill = undefined;
    f.dead.add(1);
    f.dead.add(2);

    const keeper = f.caller(3);
    expect(await resumeGoneEntries(main, keeper.deps)).toBe(EJECTED);

    expect(nextLog()).toEqual(["ok.txt: ok", "base.txt: base"]);
    expect(existsSync(ok)).toBe(false);
    expect(existsSync(bad)).toBe(true);
  });

  it("a checkout whose pnpm land is older than next's runs next's in its place and ends with that run's exit code, joining nothing itself", async () => {
    const dir = branchWith("part");
    const f = fake();
    f.stale = "1a2b3c4d5 fix(scripts): a newer rule for the queue";
    const ran: Array<string> = [];
    f.rerun = (next, stale, until) => {
      ran.push(`${next.length === 40} ${stale} ${(until - T0) / MINUTE}`);
      return 5;
    };

    expect(await land("part", { keep: false }, dir, f.deps)).toBe(5);

    // Next's land stops following when this one would have.
    expect(ran).toEqual(["true 1a2b3c4d5 fix(scripts): a newer rule for the queue 110"]);
    expect(readState(main).state.entries).toEqual([]);
    expect(f.queue()).toEqual([]);
  });
});
