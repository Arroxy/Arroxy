// pnpm land's queue and the gate's headroom rule: a stack whose run failed
// only because a test is past 40% of its limit has the test run alone on a
// quiet runner before anyone is ejected for it, unless an entry of the stack
// changed its file, which is ejected at once.  The fake Forgejo is land.fake.ts.

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { git } from "./git.ts";
import { EJECTED, land, LANDED } from "./land.ts";
import {
  after,
  branchWith,
  branchWithFiles,
  commitOnNext,
  fake,
  fulfilled,
  main,
  MINUTE,
  nextLog,
  remote,
  repos,
  RUN_MS,
  whileRunGoes,
  writeStateNow,
} from "./land.fake.ts";
import { probeBranch } from "./queue/forgejo.ts";
import { readState, STATE_REF } from "./queue/store.ts";
import { checkBranch } from "./queue/tools-check.ts";
repos();

const stateLog = (): string => git(["log", "--format=%B", STATE_REF], main);

describe("pnpm land: a slow test the stack wrote", () => {
  it("in a file that can't run alone, a packaged journey, is not run alone: its branch is ejected as for any failing test", async () => {
    const f = fake();
    f.probes = true;
    f.pollMs = RUN_MS;
    commitOnNext("slow.package.test.ts", "slow");
    // No branch changed the journey, so only its kind keeps the run alone from it.
    f.breaks = [{ files: ["a.txt"], test: "slow.package.test.ts", headroom: true }];
    const c = f.caller(10);
    expect(await land("a", { keep: true }, branchWith("a"), c.deps)).toBe(EJECTED);

    expect(f.probeDispatches).toEqual([]);
  });

  it("in a file one entry changed is that entry's to make fast under a queue run's load: it is ejected at once, with no run alone on a quiet runner", async () => {
    const f = fake();
    f.probes = true;
    f.quietAlone = true;
    f.pollMs = RUN_MS;
    commitOnNext("slow.test.ts", "slow");
    f.breaks = [{ files: ["slow.test.ts"], test: "slow.test.ts", headroom: true }];
    const c = f.caller(10);
    expect(await land("a", { keep: true }, branchWith("a", "slow.test.ts", "slower"), c.deps)).toBe(
      EJECTED,
    );

    expect(f.probeDispatches).toEqual([]);
    expect(c.lines.join("\n")).not.toContain("running it alone");
    expect(stateLog()).toMatch(/^ejected a \(/m);
    // Only the red run: no run of the stack again.
    expect(f.queue()).toHaveLength(1);
  });

  it("is run alone, on the runner it was slow on, before anyone is ejected for it: still past 40% there, its branch is ejected as for any failing test", async () => {
    const f = fake();
    f.probes = true;
    f.pollMs = RUN_MS;
    commitOnNext("slow.test.ts", "slow");
    f.breaks = [{ files: ["a.txt"], test: "slow.test.ts", headroom: true }];
    const c = f.caller(10);
    expect(await land("a", { keep: true }, branchWith("a"), c.deps)).toBe(EJECTED);

    expect(f.probeDispatches).toEqual([
      {
        branch: expect.stringMatching(/^probe\//),
        file: "slow.test.ts",
        runner: "windows",
        alone: true,
        tests: JSON.stringify(["slow.test.ts > is slow"]),
        runtime: "electron",
      },
    ]);
    expect(c.lines.join("\n")).toContain(
      "failed only on the headroom rule, in slow.test.ts: running it alone on windows to see whether it is still past 40% of its limit there before ejecting anyone",
    );
    expect(c.lines.join("\n")).toContain("slow.test.ts: changed by no branch in the stack");
    expect(git(["branch", "--list", "probe/*"], remote).trim()).toBe("");
  });

  it.each([
    ["windows suite", false, "windows-suite", "electron"],
    ["windows journeys", false, "windows", "electron"],
    ["linux suite", false, "docker", "node"],
    ["linux journeys", false, "docker", "node"],
    ["linux journeys", true, "docker", "electron"],
  ])(
    "slow in the gate's %s (on Electron: %s) is run alone on a %s runner, the daemon on %s, the kind it was slow on",
    async (job, onElectron, runner, runtime) => {
      const f = fake();
      f.probes = true;
      f.pollMs = RUN_MS;
      commitOnNext("slow.test.ts", "slow");
      f.breaks = [
        {
          files: ["a.txt"],
          test: "slow.test.ts",
          headroom: true,
          job,
          ...(onElectron ? { electron: true as const } : {}),
        },
      ];
      const c = f.caller(10);
      await land("a", { keep: true }, branchWith("a"), c.deps);

      expect(f.probeDispatches.map((d) => [d.runner, d.runtime])).toEqual([[runner, runtime]]);
    },
  );

  it("is dispatched only with inputs manual.yml declares and a runner it offers, as Forgejo takes a dispatch", async () => {
    const f = fake();
    f.probes = true;
    git(["push", "-q", "forgejo", "next:probe/x"], main);
    const dispatch = (inputs: Record<string, string>) =>
      f.deps.forgejo.dispatch("manual.yml", "probe/x", inputs);

    await expect(dispatch({ runner: "windows-suite", file: "a.test.ts" })).resolves.toBeUndefined();
    await expect(dispatch({ runner: "nonesuch" })).rejects.toThrow("422");
    await expect(dispatch({ file: "a.test.ts", surprise: "1" })).rejects.toThrow("422");
    await expect(dispatch({ headroom: "maybe" })).rejects.toThrow("422");
    expect(f.probeDispatches.map((d) => d.runner)).toEqual(["windows-suite"]);
  });

  it("that is under 40% alone was slow on a loaded runner: nobody is ejected, the stack gets one more run of its own, and lands when that passes", async () => {
    const f = fake();
    f.probes = true;
    f.quietAlone = true;
    f.pollMs = RUN_MS;
    commitOnNext("slow.test.ts", "slow");
    f.breaks = [{ files: ["a.txt"], test: "slow.test.ts", headroom: true, times: 1 }];
    const c = f.caller(10);
    expect(await land("a", { keep: false }, branchWith("a"), c.deps)).toBe(LANDED);

    expect(f.probeDispatches).toHaveLength(1);
    expect(stateLog()).toMatch(/^run check\.yml on queue again for [0-9a-f]{10} \(a\): /m);
    expect(stateLog()).not.toMatch(/^ejected /m);
    expect(f.violations()).toEqual([]);
  });

  it("that is slow again in the stack's second run after a quiet one alone is blamed as any red, with no second run alone", async () => {
    const f = fake();
    f.probes = true;
    f.quietAlone = true;
    f.pollMs = RUN_MS;
    commitOnNext("slow.test.ts", "slow");
    f.breaks = [{ files: ["a.txt"], test: "slow.test.ts", headroom: true }];
    const c = f.caller(10);
    expect(await land("a", { keep: true }, branchWith("a"), c.deps)).toBe(EJECTED);

    expect(f.probeDispatches).toHaveLength(1);
    // The red run, and the one more run it was given, which was red too.
    expect(f.queue()).toHaveLength(2);
    expect(stateLog()).toMatch(/^run check\.yml on queue again for /m);
    expect(stateLog()).toMatch(/^ejected a \(8\)/m);
  });

  it("whose second run fails in a test no branch changed is searched by the tips of its stack, as any red is, though a run alone came before", async () => {
    const f = fake();
    f.probes = true;
    f.quietAlone = true;
    commitOnNext("slow.test.ts", "slow");
    f.breaks = [
      { files: ["c.test.ts", "d.test.ts"], test: "slow.test.ts", headroom: true, times: 1 },
      { files: ["d.test.ts"], test: "packages/core/test/clock.test.ts" },
    ];
    const { results } = await whileRunGoes(f, ["c", "d"], true);

    expect(results).toEqual([LANDED, EJECTED]);
    // The slow test alone once, then the clock test alone on next's tip and on each tip of the stack.
    expect(f.probeDispatches.map((d) => d.file)).toEqual([
      "slow.test.ts",
      ...Array(3).fill("packages/core/test/clock.test.ts"),
    ]);
    expect(stateLog()).toMatch(/^ejected d \(8\)/m);
    expect(f.violations()).toEqual([]);
  });

  it("that a search replaced while its run alone was still going leaves no branch behind", async () => {
    const f = fake();
    f.probes = true;
    f.quietAlone = true;
    f.aloneMs = 10 * MINUTE;
    commitOnNext("slow.test.ts", "slow");
    f.breaks = [
      { files: ["c.test.ts", "d.test.ts"], test: "slow.test.ts", headroom: true, times: 1 },
      { files: ["d.test.ts"], test: "packages/core/test/clock.test.ts" },
    ];
    // The stack's check.yml is dispatched on queue again while the run alone goes, and fails elsewhere.
    let rerun = false;
    f.onSleep = () => {
      if (rerun || f.probeDispatches.length === 0) return;
      rerun = true;
      void f.deps.forgejo.dispatch("check.yml", "queue");
    };
    const { results } = await whileRunGoes(f, ["c", "d"], true);

    expect(results).toEqual([LANDED, EJECTED]);
    expect(f.probeDispatches.map((d) => d.file)).toContain("packages/core/test/clock.test.ts");
    expect(git(["branch", "--list", "probe/*"], remote).trim()).toBe("");
  });

  it("whose entry a newer commit of its branch renewed while its run alone went leaves no branch behind: the stack that asked is dropped", async () => {
    const f = fake();
    f.probes = true;
    f.quietAlone = true;
    f.aloneMs = 10 * MINUTE;
    f.pollMs = RUN_MS;
    commitOnNext("slow.test.ts", "slow");
    f.breaks = [{ files: ["a.txt"], test: "slow.test.ts", headroom: true, times: 1 }];
    const dir = branchWith("a");
    const first = f.caller(10);
    const second = f.caller(11);
    const results = await f.together([
      () => land("a", { keep: true }, dir, first.deps),
      () =>
        after(second, 3 * RUN_MS, () => {
          writeFileSync(join(dir, "a2.txt"), "newer");
          git(["add", "."], dir);
          git(["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "a2"], dir);
          git(["push", "-q", "forgejo", "a"], dir);
          return land("a", { keep: true }, dir, second.deps);
        }),
    ]);
    expect(fulfilled(results)).toEqual([LANDED, LANDED]);
    // The renewal came while the run alone went, and the run alone was the only one started.
    expect(stateLog()).toMatch(/^renew a: /m);
    expect(f.probeDispatches).toHaveLength(1);
    expect(git(["branch", "--list", "probe/*"], remote).trim()).toBe("");
    expect(f.violations()).toEqual([]);
  });

  it("that left its branch behind (a deletion that failed, a stack a withdrawal dropped) has it swept by the next move, which leaves every branch not named as a probe's", async () => {
    const f = fake();
    git(["push", "-q", "forgejo", "next:probe/0123456789ab-zz"], main);
    git(["push", "-q", "forgejo", "next:probe/hand-made"], main);
    const c = f.caller(10);
    expect(await land("a", { keep: true }, branchWith("a"), c.deps)).toBe(LANDED);

    expect(git(["branch", "--list", "probe/*"], remote).trim()).toBe("probe/hand-made");
  });

  it("that another caller recorded between a move's read of the state and its listing of the branches stays: the move that listed it names it from the state it reads after", async () => {
    const f = fake();
    const tip = git(["rev-parse", "forgejo/next"], main).trim();
    const name = probeBranch(tip, 1);
    let injected = false;
    const there: Array<string> = [];
    f.between = (point) => {
      if (point !== "between: the state read and the probe listing") return;
      if (injected) {
        there.push(git(["branch", "--list", "probe/*"], remote).trim());
        return;
      }
      // A move that writes nothing, once the stack's run is going: its state is no newer than its read.
      if (!readState(main).state.stacks.some((st) => st.going !== undefined)) return;
      injected = true;
      git(["push", "-q", "forgejo", `next:${name}`], main);
      writeStateNow(
        (s) => ({
          ...s,
          stacks: [
            ...s.stacks,
            { sha: tip, ids: [999], tips: [tip], probe: { file: "x.test.ts", at: 1, tips: [tip] } },
          ],
        }),
        "a probe another caller recorded",
      );
    };
    const c = f.caller(10);
    expect(await land("a", { keep: false }, branchWith("a"), c.deps)).toBe(LANDED);

    expect(injected).toBe(true);
    expect(there[0]).toBe(name);
  });

  it("that a real-tool check's caller left behind is swept by the next move once it is hours old, and a live check's branch stays", async () => {
    const f = fake();
    const old = checkBranch("0123456789ab", f.clock.now - 4 * 60 * MINUTE);
    const live = checkBranch("0123456789ab", f.clock.now - 20 * MINUTE);
    git(["push", "-q", "forgejo", `next:${old}`], main);
    git(["push", "-q", "forgejo", `next:${live}`], main);
    const c = f.caller(10);
    expect(await land("a", { keep: true }, branchWith("a"), c.deps)).toBe(LANDED);

    expect(git(["branch", "--list", "check/*"], remote).trim()).toBe(live);
  });

  it("is waited for as long as its run alone takes within 45 minutes, and its branch stays while the run is going", async () => {
    const f = fake();
    f.probes = true;
    f.quietAlone = true;
    f.aloneMs = 20 * MINUTE;
    f.pollMs = RUN_MS;
    commitOnNext("slow.test.ts", "slow");
    f.breaks = [{ files: ["a.txt"], test: "slow.test.ts", headroom: true, times: 1 }];
    let started: number | undefined;
    const goneWhileGoing: Array<number> = [];
    f.onSleep = () => {
      if (f.probeDispatches.length === 0) return;
      started ??= f.clock.now;
      const there = git(["branch", "--list", "probe/*"], remote).trim() !== "";
      if (!there && f.clock.now - started < 19 * MINUTE) goneWhileGoing.push(f.clock.now - started);
    };
    const c = f.caller(10);
    expect(await land("a", { keep: false }, branchWith("a"), c.deps)).toBe(LANDED);

    expect(goneWhileGoing).toEqual([]);
    expect(stateLog()).not.toMatch(/^ejected /m);
  });

  it("whose run again never shows stops the queue with nobody ejected, and notes the red run once: its failures are not written back while it is still the newest", async () => {
    const f = fake();
    f.probes = true;
    f.quietAlone = true;
    f.pollMs = RUN_MS;
    f.queueRuns = (_sha, n) => (n === 1 ? "never" : undefined);
    commitOnNext("slow.test.ts", "slow");
    f.breaks = [{ files: ["a.txt"], test: "slow.test.ts", headroom: true }];
    const c = f.caller(10);
    const result = await land("a", { keep: true }, branchWith("a"), c.deps);

    expect(result).not.toBe(EJECTED);
    expect(stateLog()).not.toMatch(/^ejected /m);
    expect(stateLog().match(/^red [0-9a-f]{10} \(a\)/gm)).toHaveLength(1);
    expect(stateLog()).toMatch(/^stopped: no new run of [0-9a-f]{10} showed/m);
  });

  it("in a file two entries of a stack changed is run alone as for any file no one entry explains: still past 40% there, the stack is halved", async () => {
    const f = fake();
    f.probes = true;
    f.pollMs = RUN_MS;
    f.breaks = [{ files: ["c.test.ts", "d.test.ts"], test: "slow.test.ts", headroom: true }];
    const { results } = await whileRunGoes(f, ["c", "d"], true, (n) =>
      branchWithFiles(n, { [`${n}.test.ts`]: n, "slow.test.ts": "slower" }),
    );

    expect(results).toEqual([LANDED, EJECTED]);
    expect(f.probeDispatches.map((d) => d.file)).toEqual(["slow.test.ts"]);
  });

  it("in a stack of several, ejects the one branch that wrote it at once, with no run alone, and the rest land", async () => {
    const f = fake();
    f.probes = true;
    f.breaks = [{ files: ["c.test.ts"], test: "c.test.ts", headroom: true }];
    const { results } = await whileRunGoes(f, ["c", "d"]);

    expect(results).toEqual([EJECTED, LANDED]);
    // The held run, the stack of both, and d alone: no halving and no run alone.
    expect(f.queue()).toHaveLength(3);
    expect(f.probeDispatches).toEqual([]);
    expect(nextLog()).not.toContain("c.test.ts: c");
    expect(nextLog()).toContain("d.test.ts: d");
  });
});
