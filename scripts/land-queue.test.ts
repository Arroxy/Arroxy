// pnpm land's queue: branches that join together, a red stack searched by
// halves and the ejection it ends with.  Who a red points at is in
// land-queue-blame.test.ts, a test that fails on next itself in
// land-queue-next.test.ts, --status in land-queue-status.test.ts, callers that
// go away or give up in land-queue-callers.test.ts, a caller that waits long and a
// stack with no verdict in land-queue-wait.test.ts.  The fake Forgejo is land.fake.ts.

import { describe, expect, it } from "vitest";
import { git } from "./git.ts";
import { drive, EJECTED, land, LANDED, NO_VERDICT, withdrawLanding } from "./land.ts";
import {
  branchWith,
  branchWithFiles,
  commitOnNext,
  fake,
  main,
  nextLog,
  remote,
  remoteRef,
  repos,
  RUN_MS,
  sharing,
  whileRunGoes,
} from "./land.fake.ts";
import { STATE_REF } from "./queue/store.ts";
repos();
describe("pnpm land: the queue", () => {
  it("branches that join while a run on queue is going are tested together in the next stack, with one run, and land together", async () => {
    const f = fake();
    // Not apart: both callers look on the same ticks and decide the same
    // moves at once, so one of each pair of writes loses the race to the
    // state and decides again.
    const { results } = await whileRunGoes(f, ["a", "b"]);

    expect(results).toEqual([LANDED, LANDED]);
    // The held run, then the stack of both.
    expect(f.queue()).toHaveLength(2);
    expect(remoteRef("refs/heads/next")).toBe(f.queue()[1]?.sha);
    expect(f.violations()).toEqual([]);
    expect(nextLog()).toEqual(["b.test.ts: b", "a.test.ts: a", "base.txt: base"]);
  });

  // The search's rule, a stack halved, is decide.test.ts's; this is land
  // carrying it out: the pushes, the ejection and what each caller says.
  it("a red stack of 2 is searched: the branch that breaks it is ejected with 8, its failures and the search said, and the rest land as a stack of their own", async () => {
    const f = fake();
    f.breaks = [{ files: ["a.test.ts"], test: "shared.test.ts" }];
    const { results, callers } = await whileRunGoes(f, ["a", "b"], true, sharing);

    expect(results).toEqual([EJECTED, LANDED]);
    // The held run, the stack's, its search's and b's own stack after a left.
    expect(f.queue()).toHaveLength(4);
    expect(f.violations()).toEqual([]);
    expect(nextLog()).not.toContain("a.test.ts: a");
    expect(nextLog()).toContain("b.test.ts: b");
    const a = callers.find((x) => x.n === "a")?.c;
    expect(a?.errors.join("\n")).toContain("FAIL  |in process| shared.test.ts > breaks");
    // Its place, its stack, the stack's run link and each step of the search.
    const said = a?.lines.join("\n") ?? "";
    expect(said).toMatch(/^place \d of \d: /m);
    expect(said).toMatch(
      /waiting for the run of [0-9a-f]{10} \(a, b\) on queue: https:\/\/forgejo\.example\/run\/\d+$/m,
    );
    expect(said).toMatch(
      /[0-9a-f]{10} \(a\) on queue(: https:\/\/forgejo\.example\/run\/\d+)?; [0-9a-f]{10}, the first 2, failed: searching$/m,
    );
  });

  it("a red stack no one entry's files explain runs its failing test alone on each tip, ejects the first entry to fail it with 8 and no halving, and the rest land as a stack of their own", async () => {
    const f = fake();
    f.probes = true;
    // a and b both change the test the stack fails in, so the red points at both.
    f.breaks = [{ files: ["a.test.ts"], test: "shared.test.ts" }];
    const { results, callers } = await whileRunGoes(f, ["a", "b"], true, sharing);

    expect(results).toEqual([EJECTED, LANDED]);
    // The held run, the stack of both, and b's own: no half of it was tried.
    expect(f.queue()).toHaveLength(3);
    expect(f.probeDispatches.map((d) => d.file)).toEqual(Array(2).fill("shared.test.ts"));
    expect(f.violations()).toEqual([]);
    const landed = nextLog();
    expect(landed).toContain("b.test.ts: b");
    expect(landed).not.toContain("a.test.ts: a");
    const said = git(["log", "--reverse", "--format=%B", STATE_REF], main);
    expect(said).toMatch(
      /ejected a \(8\): stack [0-9a-f]{10} failed in shared\.test\.ts, which fails alone on a's tip and passes alone on the tip before it/,
    );
    expect(callers.find((x) => x.n === "a")?.c.errors.join("\n")).toContain(
      "FAIL  |in process| shared.test.ts > breaks",
    );
    // The branches the probes ran on are gone.
    expect(git(["branch", "--list", "probe/*"], remote).trim()).toBe("");
  });

  it.each([
    ["windows suite", "windows-suite", "electron"],
    ["linux suite", "docker", ""],
  ])(
    "a red stack's failing test runs alone on the runner kind of the job that failed it: a %s job, on %s",
    async (job, runner, runtime) => {
      const f = fake();
      f.probes = true;
      f.breaks = [{ files: ["b.test.ts"], test: "shared.test.ts", job }];
      const { results } = await whileRunGoes(f, ["a", "b"], true, sharing);

      expect(results).toEqual([LANDED, EJECTED]);
      expect(f.probeDispatches.map((d) => [d.runner, d.runtime])).toEqual(
        Array(2).fill([runner, runtime]),
      );
      // The whole stack's tip is the first dispatched, as it decides and a Windows
      // runner takes the tips in turn.
      const said = git(["log", "--reverse", "--format=%B", STATE_REF], main);
      const whole = /alone[^\n]* on each of the 2 tips of ([0-9a-f]{10})'s stack/.exec(said)?.[1];
      expect(f.probeDispatches[0]?.branch).toContain(`probe/${whole}`);
    },
  );

  it("a red stack whose failing file can't run alone, a packaged journey, gets no probe: the halving finds the entry that breaks it, which is ejected", async () => {
    const f = fake();
    f.probes = true;
    f.breaks = [{ files: ["b.test.ts"], test: "shared.package.test.ts" }];
    // a and b both change the journey the stack fails in, so the red points at both.
    const { results } = await whileRunGoes(f, ["a", "b"], true, (n) =>
      branchWithFiles(n, { [`${n}.test.ts`]: n, "shared.package.test.ts": "shared" }),
    );

    expect(results).toEqual([LANDED, EJECTED]);
    expect(f.probeDispatches).toEqual([]);
  });

  it("a red stack whose failing test passes alone on every tip, as a flake does, gets one more run of its own: when that passes both land, and the log files the flake with the red run and the green one", async () => {
    const f = fake();
    f.probes = true;
    f.flake = { test: "shared.test.ts", when: ["a.test.ts", "b.test.ts"], times: 1 };
    const { results } = await whileRunGoes(f, ["a", "b"], true, sharing);

    expect(results).toEqual([LANDED, LANDED]);
    expect(f.probeDispatches).toHaveLength(2);
    // The held run, the stack's red one and the one more it was given.
    expect(f.queue()).toHaveLength(3);
    expect(f.violations()).toEqual([]);
    const said = git(["log", "--reverse", "--format=%B", STATE_REF], main);
    expect(said).toMatch(
      /^run check\.yml on queue again for [0-9a-f]{10} \(a, b\): shared\.test\.ts passed alone on its stack's own tip/m,
    );
    expect(said).toMatch(
      /^flake in [^\n:]+: shared\.test\.ts > [^\n]+: red https:\/\/forgejo\.example\/run\/\d+; green https:\/\/forgejo\.example\/run\/\d+$/m,
    );
    expect(said).not.toMatch(/^ejected /m);
  });

  it("a red stack whose failing test passes alone on every tip and fails its second run too is halved after the probes, with no third run: the half that passes lands, and the one left is ejected by elimination, and no flake is filed", async () => {
    const f = fake();
    f.probes = true;
    f.flake = { test: "shared.test.ts", when: ["a.test.ts", "b.test.ts"], times: 2 };
    const { results } = await whileRunGoes(f, ["a", "b"], true, sharing);

    expect(results).toEqual([LANDED, EJECTED]);
    expect(f.probeDispatches).toHaveLength(2);
    expect(f.violations()).toEqual([]);
    const said = git(["log", "--reverse", "--format=%B", STATE_REF], main);
    // The held run, the red one, the one more and a's half: no third run of the stack.
    expect(f.queue()).toHaveLength(4);
    expect(said.match(/^run check\.yml on queue again for /gm)).toHaveLength(1);
    expect(said).not.toMatch(/^flake in /m);
  });

  it("while the queue is stopped, the branch that causes the stop after all is withdrawn by its owner from the stopped stack, and the other lands without it", async () => {
    const f = fake();
    // b makes z.test.ts fail, which no branch changes: with e's ejection for
    // it since next moved, it looks like a test that fails on next itself, so
    // the queue stops rather than point at b.
    f.pollMs = RUN_MS;
    commitOnNext("z.test.ts", "z");
    f.breaks = [
      { files: ["e.txt"], test: "z.test.ts" },
      { files: ["b.txt"], test: "z.test.ts" },
    ];
    expect(await land("e", { keep: true }, branchWith("e"), f.caller(9).deps)).toBe(EJECTED);
    // The held run of whileRunGoes, on a queue e's stack left behind next.
    git(["push", "-q", "--force", "forgejo", "next:queue"], main);
    const { results, callers } = await whileRunGoes(f, ["a", "b"], false, (n) => branchWith(n));
    expect(results).toEqual([NO_VERDICT, NO_VERDICT]);

    const owner = f.caller(30);
    expect(await withdrawLanding(main, "b", owner.deps)).toBe(LANDED);
    expect(owner.lines.join("\n")).toContain("from its stack, as the queue is stopped");
    expect(callers[0]?.c.errors.join("\n")).toContain(
      "while it is stopped pnpm land --withdraw <branch> takes a branch known to cause it out of its stack",
    );
    expect(await drive(main, f.caller(31).deps)).toBe(LANDED);

    expect(nextLog()).toContain("a.txt: a");
    expect(nextLog()).not.toContain("b.txt: b");
    expect(git(["log", "--format=%B", STATE_REF], main)).toMatch(
      /^withdrawn b by land --withdraw$/m,
    );
    expect(f.violations()).toEqual([]);
  });

  it("two branches that break only together: the later one is ejected without a run of its own, and the earlier lands", async () => {
    const f = fake();
    f.breaks = [{ files: ["a.test.ts", "b.test.ts"], test: "b.test.ts" }];
    const { results } = await whileRunGoes(f, ["a", "b"]);

    expect(results).toEqual([LANDED, EJECTED]);
    // The held run, the stack of both, and a alone; b alone on a is the stack of both.
    expect(f.queue()).toHaveLength(3);
    expect(git(["log", "--format=%B", STATE_REF], main)).toMatch(
      /^push [0-9a-f]+ to queue \(a, b\)/m,
    );
    expect(f.violations()).toEqual([]);
    expect(nextLog()).toContain("a.test.ts: a");
    expect(nextLog()).not.toContain("b.test.ts: b");
  });
});
