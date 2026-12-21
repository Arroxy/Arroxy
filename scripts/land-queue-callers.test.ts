// pnpm land's queue, from the callers' side: callers that go away or give up.
// A caller that waits long, a stack with no verdict and a landing whose caller
// is gone are in land-queue-wait.test.ts and land-queue-resume.test.ts; stacks,
// searches and --status in land-queue*.test.ts.  The fake Forgejo is land.fake.ts.

import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { git } from "./git.ts";
import {
  drive,
  land,
  LANDED,
  NO_VERDICT,
  REFUSED,
  runCommand,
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
  fulfilled,
  link,
  main,
  MINUTE,
  nextLog,
  remoteRef,
  repos,
  RUN_MS,
  writeStateNow,
} from "./land.fake.ts";
import { readState, STATE_REF, transact } from "./queue/store.ts";
import { dropVerdict } from "./queue/verdicts.ts";
repos();
describe("pnpm land <branch>: joining, and --hold", () => {
  it("land returns 0 once its branch joins, before the entry lands, and a driver it never started lands it: the verdict file and --verdict then give 0", async () => {
    const dir = branchWith("part");
    const sha = git(["rev-parse", "HEAD"], dir).trim();
    const before = remoteRef("refs/heads/next");
    const f = fake();
    f.drives = false;

    expect(await land("part", { keep: false }, dir, f.deps)).toBe(LANDED);

    expect(f.lines.at(-1)).toMatch(
      /^joined part at [0-9a-f]{10}, place 1 of 1; its verdict: pnpm land --verdict part$/,
    );
    expect(remoteRef("refs/heads/next")).toBe(before);
    expect(f.queue()).toEqual([]);
    expect(await drive(main, f.caller(9).deps)).toBe(LANDED);
    expect(remoteRef("refs/heads/next")).toBe(sha);
    expect(
      JSON.parse(readFileSync(join(main, ".git", "land-queue", "verdicts", "part.json"), "utf8")),
    ).toMatchObject({ branch: "part", outcome: "landed", code: LANDED, sha });
    const look = f.caller(2);
    expect(await runCommand({ kind: "verdict", branch: "part" }, main, look.deps)).toBe(LANDED);
    expect(look.lines.at(-1)).toBe(`landed ${sha}: ${link(f.queue()[0]?.id ?? 0)}`);
  });

  it("land --hold follows its entry to its landing and exits with the verdict, cleaning up as it lands, and writes the verdict --verdict gives", async () => {
    const dir = branchWith("part");
    const sha = git(["rev-parse", "HEAD"], dir).trim();
    const f = fake();

    expect(await land("part", { hold: true, keep: false }, dir, f.deps)).toBe(LANDED);

    expect(remoteRef("refs/heads/next")).toBe(sha);
    expect(existsSync(dir)).toBe(false);
    expect(f.lines.at(-1)).toBe(`landed ${sha}: ${link(f.queue()[0]?.id ?? 0)}`);
    expect(await verdictOf("part", main, f.caller(2).deps)).toBe(LANDED);
  });
});

describe("pnpm land: callers that go away", () => {
  it("landing a branch again with --front once its entry is in a stack refuses (3) saying --front can't move it, before any check, or after them when a stack took the entry while they ran, changes nothing, and the stack still lands the entry", async () => {
    const dir = branchWith("part");
    const f = fake();
    f.kill = (pid, point) => pid === 1 && point === "after pushing queue";
    await expect(land("part", { hold: true, keep: false }, dir, f.deps)).rejects.toThrow(Crash);
    f.kill = undefined;
    const before = readState(main).state.entries;
    const stacks = readState(main).state.stacks;

    // The state read at the start shows the entry in no stack, and a stack takes it while check:static runs.
    const raced = f.caller(4);
    writeStateNow((s) => ({ ...s, stacks: [] }), "the stack not seen yet");
    f.heavySlot = async () => {
      writeStateNow((s) => ({ ...s, stacks }), "a stack takes the entry");
      return () => {};
    };
    expect(await land("part", { keep: false, front: true }, dir, raced.deps)).toBe(REFUSED);
    expect(raced.errors.join("\n")).toContain(
      "part's entry is in a stack already, so --front can't move it",
    );
    expect(readState(main).state.entries).toEqual(before);

    const again = f.caller(2);
    // No check runs: none waits for a heavy-work slot, which check:static and the related tests take.
    const slots: string[] = [];
    f.heavySlot = async (label) => {
      slots.push(label);
      return () => {};
    };
    const checked = f.relatedCalls.length;
    expect(await land("part", { hold: true, keep: false, front: true }, dir, again.deps)).toBe(
      REFUSED,
    );
    expect(slots).toEqual([]);
    expect(f.relatedCalls).toHaveLength(checked);
    expect(again.errors.join("\n")).toContain(
      "part's entry is in a stack already, so --front can't move it",
    );
    expect(readState(main).state.entries).toEqual(before);

    const wait = f.caller(3);
    expect(await land("part", { hold: true, keep: false }, dir, wait.deps)).toBe(LANDED);
    // The stack's one run, which the killed caller pushed.
    expect(f.queue()).toHaveLength(1);
    expect(f.violations()).toEqual([]);
  });

  it("landing a branch again with --front once only a red stack holds its entry marks it to go first and lands it", async () => {
    const a = branchWith("a");
    const dir = branchWith("part");
    const f = fake();
    f.kill = (pid, point) => (pid === 1 || pid === 2) && point === "wrote the state: joined";
    await expect(land("a", { keep: false }, a, f.deps)).rejects.toThrow(Crash);
    await expect(land("part", { keep: false }, dir, f.caller(2).deps)).rejects.toThrow(Crash);
    f.kill = undefined;
    const tip = git(["rev-parse", "HEAD"], dir).trim();
    await transact(main, f.deps.now, f.deps.sleep, (s) => ({
      state: {
        ...s,
        stacks: [
          {
            sha: tip,
            ids: s.entries.map((e) => e.id),
            tips: s.entries.map(() => tip),
            pushed: f.deps.now(),
            failed: { link: link(1), failures: [], run: 1 },
          },
        ],
      },
      lines: [`red ${tip.slice(0, 10)}`],
      result: undefined,
    }));

    const again = f.caller(3);
    expect(await land("part", { keep: false, front: true }, dir, again.deps)).toBe(LANDED);
    expect(again.errors.join("\n")).not.toContain("in a stack already");
    expect(git(["log", "--format=%B", STATE_REF], main)).toMatch(
      /^part waits to go first, asked by /m,
    );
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
    expect(await land("part", { hold: true, keep: false }, dir, again.deps)).toBe(LANDED);
    expect(readState(main).state.starting).toEqual([]);
    expect(nextLog()).toEqual(["part.txt: part", "base.txt: base"]);
    expect(f.violations()).toEqual([]);
  });

  it("pnpm land --withdraw withdraws a waiting entry no stack holds, which --status then lists in the last day, and refuses one in a stack and a branch nothing waits for with 3, changing nothing", async () => {
    const f = fake();
    const q = branchWith("q");
    const part = branchWith("part");
    f.kill = (pid, point) =>
      (pid === 1 && point === "after pushing queue") ||
      (pid === 3 && point === "wrote the state: joined");
    await expect(land("q", { hold: true, keep: false }, q, f.deps)).rejects.toThrow(Crash);
    await expect(land("part", { hold: true, keep: false }, part, f.caller(3).deps)).rejects.toThrow(
      Crash,
    );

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

    // An older land.ts withdrew an entry whose check on Windows failed, with no clone
    // recorded and no verdict written: --wait still reads it, and refuses with 3.
    await transact(main, f.deps.now, f.deps.sleep, (s) => ({
      state: {
        ...s,
        entries: s.entries.map((e) => {
          if (e.branch !== "part" || e.outcome?.kind !== "withdrawn") return e;
          const { clone: _, ...older } = e;
          return { ...older, outcome: { ...e.outcome, by: "check" as const } };
        }),
      },
      lines: ["as an older land.ts wrote it"],
      result: undefined,
    }));
    dropVerdict(main, "part");
    const old = f.caller(9);
    expect(await waitFor("part", part, old.deps)).toBe(REFUSED);
    expect(old.errors.join("\n")).toContain(
      "part's entry was withdrawn before any stack took it: its real-tool tests on Windows refused it",
    );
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
      await expect(land("part", { hold: true, keep }, dir, f.deps)).rejects.toThrow(Crash);
      const newer = commit(dir, "later.txt", "later");
      git(["push", "-q", "forgejo", "part"], dir);

      const again = f.caller(2);
      expect(await land("part", { hold: true, keep }, dir, again.deps)).toBe(LANDED);

      expect(again.lines.join("\n")).toContain("follows the stack");
      expect(remoteRef("refs/heads/next")).toBe(vetted);
      expect(git(["rev-parse", "refs/heads/part"], main).trim()).toBe(newer);
      expect(git(["branch", "--show-current"], dir).trim()).toBe("part");
      expect(git(["status", "--porcelain"], dir).trim()).toBe("");
      expect(remoteRef("refs/heads/part")).toBe(newer);
      if (keep) expect(again.lines.join("\n")).toContain(`rebase --onto ${vetted} ${vetted} part`);
    },
  );

  it("a newer commit landed while the branch's entry waits takes the entry's place, and the caller waiting on the older commit gets the newer one's verdict", async () => {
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
        second = land("part", { hold: true, keep: false }, dir, replacer.deps).finally(() =>
          f.clock.leave(),
        );
      }
      return false;
    };
    const older = f.caller(11);

    const results = fulfilled(
      await f.together([
        () => land("z", { hold: true, keep: false }, z, f.caller(10).deps),
        () =>
          after(older, RUN_MS / 2, () =>
            land("part", { hold: true, keep: false }, dir, older.deps),
          ),
      ]),
    );

    expect(results).toEqual([LANDED, LANDED]);
    expect(older.lines.join("\n")).toContain("next has part in ");
    expect(await second).toBe(LANDED);
    expect(nextLog()).toEqual(["later.txt: later", "part.txt: part", "z.txt: z", "base.txt: base"]);
    expect(f.violations()).toEqual([]);
  });

  it("landing a branch again a day after it landed as its own commit, closing items, with its entry gone from the queue's state, exits 0 with its link, cleaning nothing up itself", async () => {
    const dir = branchWith("part");
    const sha = git(["rev-parse", "HEAD"], dir).trim();
    const f = fake();
    f.kill = (pid, point) => pid === 1 && point === "before cleaning up";
    await expect(
      land("part", { hold: true, keep: false, closes: ["item-7"] }, dir, f.deps),
    ).rejects.toThrow(Crash);
    expect(git(["log", "--format=%B", STATE_REF], main)).toContain(`; closes item-7`);
    f.clock.now += 25 * 60 * MINUTE;
    const other = branchWith("other");
    expect(await land("other", { hold: true, keep: false }, other, f.caller(2).deps)).toBe(LANDED);
    expect(readState(main).state.entries.map((e) => e.branch)).toEqual(["other"]);

    const again = f.caller(3);
    expect(await land("part", { hold: true, keep: false }, dir, again.deps)).toBe(LANDED);

    expect(again.lines.at(-1)).toBe(`landed ${sha}: ${link(f.queue()[0]?.id ?? 0)}`);
    // Only a driver finishes an entry, and the state no longer holds this one.
    expect(existsSync(dir)).toBe(true);
    expect(remoteRef("refs/heads/part")).toBe(sha);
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

      expect(await land("part", { keep: false }, dir, f.deps)).toBe(LANDED);
      expect(await f.driverOf(f)).toBe(NO_VERDICT);
      expect(f.errors.join("\n")).toContain("the waiting entries stay in the queue");
      expect(f.queue()).toEqual([]);

      f.refuse = false;
      f.dead.add(1);
      expect(await drive(main, f.caller(9).deps)).toBe(LANDED);
      expect(remoteRef("refs/heads/next")).toBe(sha);
    },
  );

  it("a run hung past the run's deadline stops the queue, its driver saying to cancel it, and both branches land with the next driver once a person cancels the run; the queue's log names the hung run by its link", async () => {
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
        () => f.landed("a", { keep: false }, a, first),
        () => after(behind, RUN_MS / 2, () => f.landed("b", { keep: false }, b, behind)),
      ]),
    );

    expect(results).toEqual([NO_VERDICT, NO_VERDICT]);
    expect(first.errors.join("\n")).toMatch(
      /the queue stopped: .*had a job running for 80 minutes/,
    );
    expect(first.errors.join("\n")).toContain("cancel it in Forgejo, then run pnpm land");
    expect(first.errors.join("\n")).toContain("the waiting entries stay in the queue");
    expect(behind.lines.join("\n")).toContain("joined b at ");
    f.cancel();
    expect(await waitFor("b", main, f.caller(12).deps)).toBe(LANDED);
    expect(git(["log", "--format=%B", STATE_REF], main)).toMatch(
      /^the run of [0-9a-f]{10} on queue is going: https:\/\/forgejo\.example\/run\/\d+$/m,
    );
    expect(nextLog()).toEqual(["b.txt: b", "a.txt: a", "base.txt: base"]);
    expect(f.violations()).toEqual([]);
  });
});
