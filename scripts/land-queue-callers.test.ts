// pnpm land's queue, from the callers' side: callers that go away or give up.
// A caller that waits long, a stack with no verdict and a landing whose caller
// is gone are in land-queue-wait.test.ts and land-queue-resume.test.ts; stacks,
// searches and --status in land-queue*.test.ts.  The fake Forgejo is land.fake.ts.

import { describe, expect, it } from "vitest";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { git } from "./git.ts";
import { drive, land, LANDED, NO_VERDICT, REFUSED, status, withdrawLanding } from "./land.ts";
import {
  after,
  branchWith,
  commit,
  Crash,
  type Fake,
  fake,
  fulfilled,
  link,
  main,
  MINUTE,
  nextLog,
  remoteRef,
  repos,
  RUN_MS,
} from "./land.fake.ts";
import { readState, STATE_REF, transact } from "./queue/store.ts";
repos();
describe("pnpm land: callers that go away", () => {
  it("landing a branch again with --front once its entry is in a stack refuses (3) saying --front can't move it, changes nothing, and the stack still lands the entry", async () => {
    const dir = branchWith("part");
    const f = fake();
    f.kill = (pid, point) => pid === 1 && point === "after pushing queue";
    await expect(land("part", { keep: false }, dir, f.deps)).rejects.toThrow(Crash);
    f.kill = undefined;
    const before = readState(main).state.entries;

    const again = f.caller(2);
    expect(await land("part", { keep: false, front: true }, dir, again.deps)).toBe(REFUSED);
    expect(again.errors.join("\n")).toContain(
      "part's entry is in a stack already, so --front can't move it",
    );
    expect(readState(main).state.entries).toEqual(before);

    const wait = f.caller(3);
    expect(await land("part", { keep: false }, dir, wait.deps)).toBe(LANDED);
    // The stack's one run, which the killed caller pushed.
    expect(f.queue()).toHaveLength(1);
    expect(f.violations()).toEqual([]);
  });

  it("a record of a landing waiting for its branch's own run, left by an older pnpm land, from when a landing waited for that run, is named by --status and doesn't hold a landing: pnpm land <branch> lands it and leaves no record", async () => {
    const dir = branchWith("part");
    const sha = git(["rev-parse", "HEAD"], dir).trim();
    const f = fake();
    const gone = { pid: 1, start: "Fri Nov 13 09:00:00 2026" };
    f.dead.add(1);
    await transact(main, f.deps.now, f.deps.sleep, (s) => ({
      state: {
        ...s,
        starting: [{ branch: "part", commit: sha, caller: gone, since: f.deps.now() }],
      },
      lines: ["starting part"],
      result: undefined,
    }));

    const look = f.caller(9);
    await status(main, look.deps);
    expect(look.lines.join("\n")).toMatch(
      /^starting:\n {2}part [0-9a-f]{10}, waiting for its own run since .*, caller 1 gone: pnpm land part resumes it$/m,
    );

    const again = f.caller(2);
    expect(await land("part", { keep: false }, dir, again.deps)).toBe(LANDED);
    expect(readState(main).state.starting).toEqual([]);
    expect(nextLog()).toEqual(["part.txt: part", "base.txt: base"]);
    expect(f.violations()).toEqual([]);
  });

  it("a caller whose moves of the queue keep breaking withdraws its own unstacked entry and exits 2, and the state's log says the moves kept breaking", async () => {
    const dir = branchWith("part");
    const f = fake();
    const c = f.caller(2);
    let broken = false;
    const deps = {
      ...c.deps,
      trace: (point: string) => {
        if (point === "wrote the state: joined") broken = true;
      },
      forgejo: {
        ...c.deps.forgejo,
        runs: async (sha: string) => {
          if (broken) throw new Error("git went wrong");
          return c.deps.forgejo.runs(sha);
        },
      },
    };

    expect(await land("part", { keep: false }, dir, deps)).toBe(NO_VERDICT);

    expect(c.errors.join("\n")).toContain(
      "part's entry is withdrawn, so it can't hold up the queue",
    );
    expect(readState(main).state.entries[0]?.outcome).toMatchObject({
      kind: "withdrawn",
      by: "broken",
    });
    expect(git(["log", "--format=%B", STATE_REF], main)).toContain(
      "withdrawn part: its moves kept breaking",
    );
  });

  it("pnpm land --withdraw withdraws a waiting entry no stack holds, which --status then lists in the last day, and refuses one in a stack and a branch nothing waits for with 3, changing nothing", async () => {
    const f = fake();
    const q = branchWith("q");
    const part = branchWith("part");
    f.kill = (pid, point) =>
      (pid === 1 && point === "after pushing queue") ||
      (pid === 3 && point === "wrote the state: joined");
    await expect(land("q", { keep: false }, q, f.deps)).rejects.toThrow(Crash);
    await expect(land("part", { keep: false }, part, f.caller(3).deps)).rejects.toThrow(Crash);

    const refused = f.caller(9);
    const before = git(["rev-parse", STATE_REF], main).trim();
    expect(await withdrawLanding(main, "q", refused.deps)).toBe(REFUSED);
    expect(refused.errors).toEqual([
      "refused: q's entry is in a stack under test: it lands or is ejected with it",
    ]);
    expect(git(["rev-parse", STATE_REF], main).trim()).toBe(before);

    const w = f.caller(9);
    expect(await withdrawLanding(main, "part", w.deps)).toBe(LANDED);
    expect(readState(main).state.entries.map((e) => [e.branch, e.outcome?.kind])).toEqual([
      ["q", undefined],
      ["part", "withdrawn"],
    ]);
    const look = f.caller(9);
    await status(main, look.deps);
    expect(look.lines.join("\n")).toMatch(/^last day:\n.* withdrawn part by land --withdraw$/m);

    expect(await withdrawLanding(main, "part", f.caller(9).deps)).toBe(REFUSED);
  });

  it("a caller gone once its entry was in a stack: pnpm land with no branch lands it, and landing the branch again exits 0 with its link and cleans up", async () => {
    const dir = branchWith("part");
    const sha = git(["rev-parse", "HEAD"], dir).trim();
    const f = fake();
    f.kill = (pid, point) => pid === 1 && point === "after pushing queue";

    await expect(land("part", { keep: false }, dir, f.deps)).rejects.toThrow(Crash);
    expect(await drive(main, f.caller(9).deps)).toBe(LANDED);
    expect(remoteRef("refs/heads/next")).toBe(sha);
    expect(existsSync(dir)).toBe(true);

    const again = f.caller(2);
    expect(await land("part", { keep: false }, dir, again.deps)).toBe(LANDED);
    expect(again.lines.at(-1)).toBe(`landed ${sha}: ${link(f.queue()[0]?.id ?? 0)}`);
    expect(existsSync(dir)).toBe(false);
    expect(f.queue()).toHaveLength(1);
  });

  it("landing a waiting branch again takes its entry over", async () => {
    const dir = branchWith("part");
    const sha = git(["rev-parse", "HEAD"], dir).trim();
    const f = fake();
    f.kill = (pid, point) => pid === 1 && point === "wrote the state: joined";
    await expect(land("part", { keep: false }, dir, f.deps)).rejects.toThrow(Crash);

    const again = f.caller(2);
    expect(await land("part", { keep: false }, dir, again.deps)).toBe(LANDED);
    expect(remoteRef("refs/heads/next")).toBe(sha);
  });

  it.each([
    ["", false],
    [", and --keep prints the rebase for them instead of resetting it", true],
  ])(
    "a newer commit of a branch whose entry is in a stack follows that stack, and the branch keeps the newer commit, here and on forgejo%s",
    async (_n, keep) => {
      const dir = branchWith("part");
      const vetted = git(["rev-parse", "HEAD"], dir).trim();
      const f = fake();
      f.kill = (pid, point) => pid === 1 && point === "after pushing queue";
      await expect(land("part", { keep }, dir, f.deps)).rejects.toThrow(Crash);
      const newer = commit(dir, "later.txt", "later");
      git(["push", "-q", "forgejo", "part"], dir);

      const again = f.caller(2);
      expect(await land("part", { keep }, dir, again.deps)).toBe(LANDED);

      expect(again.lines.join("\n")).toContain("follows the stack");
      expect(remoteRef("refs/heads/next")).toBe(vetted);
      expect(git(["rev-parse", "refs/heads/part"], main).trim()).toBe(newer);
      expect(git(["branch", "--show-current"], dir).trim()).toBe("part");
      expect(git(["status", "--porcelain"], dir).trim()).toBe("");
      expect(remoteRef("refs/heads/part")).toBe(newer);
      if (keep) expect(again.lines.join("\n")).toContain(`rebase --onto ${vetted} ${vetted} part`);
    },
  );

  it("a branch amended while its entry is in a stack: once that stack fails, the amended commit takes the entry's place and lands, rather than the older one being ejected", async () => {
    const dir = branchWith("part");
    const f = fake();
    f.breaks = [{ files: ["part.txt"], test: "part.test.ts" }];
    f.kill = (pid, point) => pid === 1 && point === "after pushing queue";
    await expect(land("part", { keep: false }, dir, f.deps)).rejects.toThrow(Crash);
    git(["rm", "-q", "part.txt"], dir);
    writeFileSync(join(dir, "fixed.txt"), "fixed");
    git(["add", "fixed.txt"], dir);
    git(["commit", "-q", "--amend", "-m", "fixed.txt: fixed"], dir);
    git(["push", "-q", "-f", "forgejo", "part"], dir);

    const again = f.caller(2);
    expect(await land("part", { keep: false }, dir, again.deps)).toBe(LANDED);
    expect(nextLog()).toEqual(["fixed.txt: fixed", "base.txt: base"]);
    expect(f.violations()).toEqual([]);
  });

  it("a newer commit landed while the branch's entry waits takes the entry's place, and the caller following the older commit gives up with 2", async () => {
    const f = fake();
    f.pollMs = RUN_MS;
    const z = branchWith("z");
    const dir = branchWith("part");
    let newer = "";
    let second: Promise<number> | undefined;
    // z's stack is going when part joins, so part's entry is in no stack yet.
    const replacer = f.caller(12);
    f.kill = (pid, point) => {
      if (pid === 11 && point === "wrote the state: joined" && newer === "") {
        newer = commit(dir, "later.txt", "later");
        git(["push", "-q", "forgejo", "part"], dir);
        f.clock.enter(1);
        second = land("part", { keep: false }, dir, replacer.deps).finally(() => f.clock.leave());
      }
      return false;
    };
    const older = f.caller(11);

    const results = fulfilled(
      await f.together([
        () => land("z", { keep: false }, z, f.caller(10).deps),
        () => after(older, RUN_MS / 2, () => land("part", { keep: false }, dir, older.deps)),
      ]),
    );

    expect(results).toEqual([LANDED, NO_VERDICT]);
    expect(older.errors.join("\n")).toContain(
      "put the branch's newer commit in this entry's place",
    );
    expect(await second).toBe(LANDED);
    expect(nextLog()).toEqual(["later.txt: later", "part.txt: part", "z.txt: z", "base.txt: base"]);
    expect(f.violations()).toEqual([]);
  });

  it("landing a branch again a day after it landed as its own commit, closing items, with its entry gone from the queue's state, exits 0 with its link and cleans up", async () => {
    const dir = branchWith("part");
    const sha = git(["rev-parse", "HEAD"], dir).trim();
    const f = fake();
    f.kill = (pid, point) => pid === 1 && point === "before cleaning up";
    await expect(land("part", { keep: false, closes: ["item-7"] }, dir, f.deps)).rejects.toThrow(
      Crash,
    );
    expect(git(["log", "--format=%B", STATE_REF], main)).toContain(`; closes item-7`);
    f.clock.now += 25 * 60 * MINUTE;
    const other = branchWith("other");
    expect(await land("other", { keep: false }, other, f.caller(2).deps)).toBe(LANDED);
    expect(readState(main).state.entries.map((e) => e.branch)).toEqual(["other"]);

    const again = f.caller(3);
    expect(await land("part", { keep: false }, dir, again.deps)).toBe(LANDED);

    expect(again.lines.at(-1)).toBe(`landed ${sha}: ${link(f.queue()[0]?.id ?? 0)}`);
    expect(existsSync(dir)).toBe(false);
    expect(remoteRef("refs/heads/part")).toBeUndefined();
  });
});

describe("pnpm land: callers that give up", () => {
  it.each([
    ["out of reach for 45 minutes", (f: Fake) => f.outage(45)],
    [
      "refusing the token",
      (f: Fake) => {
        f.refuse = true;
      },
    ],
  ] as const)(
    "Forgejo %s just after a branch joined gives 2 saying its entry stays, and the entry lands with the next pnpm land",
    async (_n, when) => {
      const dir = branchWith("part");
      const sha = git(["rev-parse", "HEAD"], dir).trim();
      const f = fake();
      f.pollMs = 5 * MINUTE;
      f.kill = (pid, point) => {
        if (pid === 1 && point === "wrote the state: joined") when(f);
        return false;
      };

      expect(await land("part", { keep: false }, dir, f.deps)).toBe(NO_VERDICT);
      expect(f.errors.join("\n")).toContain("part's entry stays in the queue");
      expect(f.queue()).toEqual([]);

      f.refuse = false;
      f.dead.add(1);
      expect(await drive(main, f.caller(9).deps)).toBe(LANDED);
      expect(remoteRef("refs/heads/next")).toBe(sha);
    },
  );

  it("a run hung past the hour stops the queue for its stack's callers only: a branch behind it waits on, and lands once a person cancels the run; the queue's log names the hung run by its link", async () => {
    const f = fake();
    const a = branchWith("a");
    const b = branchWith("b");
    f.pollMs = 5 * MINUTE;
    // The first stack's run hangs; any later one runs as usual.
    let hung = false;
    f.queueRuns = () => {
      if (hung) return undefined;
      hung = true;
      return "hang";
    };
    const first = f.caller(10);
    const behind = f.caller(11);

    const results = fulfilled(
      await f.together([
        async () => {
          const code = await land("a", { keep: false }, a, first.deps);
          f.cancel();
          return code;
        },
        () => after(behind, RUN_MS / 2, () => land("b", { keep: false }, b, behind.deps)),
      ]),
    );

    expect(results).toEqual([NO_VERDICT, LANDED]);
    expect(first.errors.join("\n")).toMatch(/the queue stopped: .*still going 60 minutes/);
    expect(first.errors.join("\n")).toContain("cancel it in Forgejo, then run pnpm land");
    expect(first.errors.join("\n")).toContain("a's entry stays in the queue");
    expect(behind.errors.join("\n")).not.toContain("stopped");
    expect(git(["log", "--format=%B", STATE_REF], main)).toMatch(
      /^the run of [0-9a-f]{10} on queue is going: https:\/\/forgejo\.example\/run\/\d+$/m,
    );
    expect(nextLog()).toEqual(["b.txt: b", "a.txt: a", "base.txt: base"]);
    expect(f.violations()).toEqual([]);
  });
});
