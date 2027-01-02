// pnpm land's queue: branches that join together, a red stack searched by
// halves and the ejection it ends with.  Who a red points at is in
// land-queue-blame.test.ts, a test that fails on next itself in
// land-queue-next.test.ts, --status in land-queue-status.test.ts, callers that
// go away or give up in land-queue-callers.test.ts, a caller that waits long and a
// stack with no verdict in land-queue-wait.test.ts.  The fake Forgejo is land.fake.ts.

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { POLL_MS } from "./ci-wait.ts";
import { git, gitOk } from "./git.ts";
import { drive, EJECTED, land, LANDED, NO_VERDICT, withdrawLanding } from "./land.ts";
import {
  after,
  branchWith,
  branchWithFiles,
  commitOnNext,
  fake,
  fulfilled,
  heldRun,
  main,
  MINUTE,
  nextLog,
  remote,
  remoteRef,
  repos,
  RUN_MS,
  sharing,
  whileRunGoes,
  writeStateNow,
} from "./land.fake.ts";
import { readState, STATE_REF } from "./queue/store.ts";
import { checkBranch } from "./queue/tools-check.ts";
repos();
describe("pnpm land: the queue", () => {
  it("a stack whose run is going lands when that run passes, though its entries' order in the queue changed meanwhile, and no other stack goes", async () => {
    const f = fake();
    let swapped = false;
    // Once the stack of both is pushed, its entries change order, as one whose
    // check on Windows ended does, keeping its place ahead of them.
    f.onSleep = () => {
      const { state } = readState(main);
      if (swapped || !state.stacks.some((st) => st.ids.length === 2 && st.pushed !== undefined))
        return;
      swapped = true;
      writeStateNow((s) => ({ ...s, entries: s.entries.toReversed() }), "entries swapped");
    };
    const { results } = await whileRunGoes(f, ["a", "b"]);

    expect(results).toEqual([LANDED, LANDED]);
    expect(swapped).toBe(true);
    // The held run, then the stack of both, once.
    expect(f.queue()).toHaveLength(2);
    expect(remoteRef("refs/heads/next")).toBe(f.queue()[1]?.sha);
  });

  it("a run Forgejo calls a success while a job of it recorded a failure lands nothing: it is red, and its only entry is ejected with 8", async () => {
    // As run 9869 of 2026-12-16 was, whose Linux screens job had failed.
    const f = fake();
    f.breaks = [{ files: ["a.txt"], test: "a.test.ts", saidSuccess: true }];
    const before = remoteRef("refs/heads/next");
    const a = f.caller(10);
    expect(await f.landed("a", { keep: true }, branchWith("a"), a)).toBe(EJECTED);
    expect(a.errors.join("\n")).toContain("a.test.ts");
    expect(remoteRef("refs/heads/next")).toBe(before);
  });

  it("a push that leaves behind a stack whose run passed, its entries still waiting, says so in the queue's log", async () => {
    const f = fake();
    let moved = false;
    // An entry of the pushed stack takes another commit, which nothing does
    // to a stacked entry: what the line is for.
    f.onSleep = () => {
      const { state } = readState(main);
      const st = state.stacks.find((x) => x.ids.length === 2 && x.pushed !== undefined);
      if (moved || st === undefined) return;
      moved = true;
      const dir = branchWithFiles("b2", { "b2.txt": "b2" });
      const sha = git(["rev-parse", "HEAD"], dir).trim();
      writeStateNow(
        (s) => ({
          ...s,
          entries: s.entries.map((e) => (e.id === st.ids[1] ? { ...e, vetted: sha } : e)),
        }),
        "an entry takes another commit",
      );
    };
    const { results } = await whileRunGoes(f, ["a", "b"]);
    expect(results.every((r) => r === LANDED)).toBe(true);
    const log = git(["log", "--format=%B", STATE_REF], main);
    expect(log).toMatch(
      /[0-9a-f]{10} \(a, b\) passed on queue, but its entries no longer make a prefix of the waiting ones \(a, b\), so next doesn't move to it: \S+/,
    );
    expect(log.match(/passed on queue, but/g)).toHaveLength(1);
  });

  it("a stack pushed after the one before it landed leaves no passed run behind in the queue's log", async () => {
    const f = fake();
    const { results } = await whileRunGoes(f, ["a", "b"]);
    expect(results).toEqual([LANDED, LANDED]);
    const caller = f.caller(30);
    expect(await land("c", { hold: true, keep: false }, branchWith("c"), caller.deps)).toBe(LANDED);
    expect(f.queue()).toHaveLength(3);
    expect(git(["log", "--format=%B", STATE_REF], main)).not.toContain("passed on queue, but");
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
      /ejected a \(8\): stack [0-9a-f]{10} failed in shared\.test\.ts, whose failing test fails alone on a's tip and passes alone on the tip before it/,
    );
    expect(callers.find((x) => x.n === "a")?.c.errors.join("\n")).toContain(
      "FAIL  |in process| shared.test.ts > breaks",
    );
    // The branches the probes ran on are gone.
    expect(git(["branch", "--list", "probe/*"], remote).trim()).toBe("");
  });

  it.each([
    ["windows suite", "windows-suite", "electron", "suite"],
    ["linux suite", "queue", "", "suite"],
    ["linux screens 2", "queue", "", "suite"],
    ["linux journeys", "queue", "", ""],
  ])(
    "a red stack's failing test runs alone as the job that failed it ran it: a %s job's failure, on %s, asking for runtime '%s' and like '%s'",
    async (job, runner, runtime, like) => {
      const f = fake();
      f.probes = true;
      f.breaks = [
        {
          files: ["b.test.ts"],
          test: "shared.test.ts",
          job,
        },
      ];
      const { results } = await whileRunGoes(f, ["a", "b"], true, sharing);

      expect(results).toEqual([LANDED, EJECTED]);
      expect(f.probeDispatches.map((d) => [d.runner, d.runtime, d.like])).toEqual(
        Array(2).fill([runner, runtime, like]),
      );
      // The whole stack's tip is the first dispatched, as it decides and a Windows
      // runner takes the tips in turn.
      const said = git(["log", "--reverse", "--format=%B", STATE_REF], main);
      const whole = /alone[^\n]* on each of the 2 tips of ([0-9a-f]{10})'s stack/.exec(said)?.[1];
      expect(f.probeDispatches[0]?.branch).toContain(`probe/${whole}`);
    },
  );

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
    expect(await land("e", { hold: true, keep: true }, branchWith("e"), f.caller(9).deps)).toBe(
      EJECTED,
    );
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

  it("dispatches a probe only with inputs manual.yml declares and a runner it offers, as Forgejo takes a dispatch", async () => {
    const f = fake();
    f.probes = true;
    git(["push", "-q", "forgejo", "next:probe/x"], main);
    const dispatch = (inputs: Record<string, string>) =>
      f.deps.forgejo.dispatch("manual.yml", "probe/x", inputs);

    await expect(dispatch({ runner: "windows-suite", file: "a.test.ts" })).resolves.toBeUndefined();
    await expect(dispatch({ runner: "nonesuch" })).rejects.toThrow("422");
    await expect(dispatch({ file: "a.test.ts", surprise: "1" })).rejects.toThrow("422");
    await expect(dispatch({ headroom: "alone" })).rejects.toThrow("422");
    await expect(dispatch({ tests: "a.test.ts" })).rejects.toThrow("422");
    expect(f.probeDispatches.map((d) => d.runner)).toEqual(["windows-suite"]);
  });

  it.each([
    [
      "of a lone entry, which only tells whether next is red, takes the newer commit's place at once, and the newer commit lands",
      [] as ReadonlyArray<string>,
      true,
    ],
    [
      "on the tips of a stack of two, which may still clear it, waits while the cleared stack's run of its own lands the older commit, and the newer one stays on the branch for its next landing",
      ["b"],
      false,
    ],
  ])(
    "a newer commit of an entry's branch while a run alone of its red stack goes %s, and no probe branch is left behind",
    async (_, others, newerLands) => {
      const f = fake();
      f.probes = true;
      f.aloneMs = 10 * MINUTE;
      f.pollMs = RUN_MS;
      commitOnNext("probe.test.ts", "slow");
      f.breaks = [{ files: ["a.txt"], test: "probe.test.ts", times: 1, queueOnly: true }];
      const dir = branchWith("a");
      const first = f.caller(10);
      const second = f.caller(11);
      const rest = others.map((n, i) => ({ n, dir: branchWith(n), c: f.caller(12 + i) }));
      // Every entry joins while this run goes, so they make one stack.
      await heldRun(f);
      const results = await f.together([
        () => land("a", { hold: true, keep: true }, dir, first.deps),
        ...rest.map(
          ({ n, dir: d, c }) =>
            () =>
              after(c, POLL_MS, () => land(n, { hold: true, keep: true }, d, c.deps)),
        ),
        () =>
          after(second, 5 * RUN_MS, () => {
            writeFileSync(join(dir, "a2.txt"), "newer");
            git(["add", "."], dir);
            git(["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "a2"], dir);
            git(["push", "-q", "forgejo", "a"], dir);
            return land("a", { hold: true, keep: true }, dir, second.deps);
          }),
      ]);
      expect(fulfilled(results)).toEqual(Array(2 + others.length).fill(LANDED));
      const log = git(["log", "--format=%B", STATE_REF], main);
      expect(log).toMatch(/^run probe\.test\.ts alone /m);
      expect(/^renew a: /m.test(log)).toBe(newerLands);
      expect(gitOk(["cat-file", "-e", "next:a2.txt"], remote)).toBe(newerLands);
      expect(git(["branch", "--list", "probe/*"], remote).trim()).toBe("");
      expect(f.violations()).toEqual([]);
    },
  );

  it("sweeps an abandoned real-tool check branch after hours and keeps a live one", async () => {
    const f = fake();
    const old = checkBranch("0123456789ab", f.clock.now - 4 * 60 * MINUTE);
    const live = checkBranch("0123456789ab", f.clock.now - 20 * MINUTE);
    git(["push", "-q", "forgejo", `next:${old}`], main);
    git(["push", "-q", "forgejo", `next:${live}`], main);
    const c = f.caller(10);
    expect(await land("a", { hold: true, keep: true }, branchWith("a"), c.deps)).toBe(LANDED);

    expect(git(["branch", "--list", "check/*"], remote).trim()).toBe(live);
  });
});
